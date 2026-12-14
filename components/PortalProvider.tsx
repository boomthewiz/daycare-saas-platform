"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"
import { defaultTerms, normalizePortalAccent, normalizePortalTheme, normalizeTerms, portalAccentStyle, portalThemeTone, translatePortalText, type PersonalAppearance, type PortalTerms, type PortalTheme } from "@/lib/portal-presets"

const PortalContext = createContext({
  terms: defaultTerms,
  theme: "rejoyce" as PortalTheme,
  organizationTheme: "rejoyce" as PortalTheme,
  personalAppearance: null as PersonalAppearance | null,
  appearanceUnavailable: false,
  refresh: async () => {},
  refreshAppearance: async () => {},
  applyAppearance: (() => {}) as (userId: string, appearance: PersonalAppearance) => void,
})

export default function PortalProvider({ children }: { children: ReactNode }) {
  const verified = useEffectiveCapabilities().data
  const userId = verified?.userId
  const [terms, setTerms] = useState<PortalTerms>(defaultTerms)
  const [organizationTheme, setOrganizationTheme] = useState<PortalTheme>("rejoyce")
  const [personal, setPersonal] = useState<{ id: string; appearance: PersonalAppearance | null } | null>(null)
  const requests = useRef({ version: 0 })
  const appearanceVersion = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++requests.current.version
    try {
      const { data: org, error: orgError } = await supabase.rpc("current_organization_id")
      if (request !== requests.current.version) return
      if (orgError || !org) { setTerms(defaultTerms); setOrganizationTheme("rejoyce"); return }
      const { data, error } = await supabase.from("organization_terminology").select("*").eq("organization_id", org).maybeSingle()
      if (error || request !== requests.current.version) return
      setTerms(normalizeTerms(data))
      setOrganizationTheme(normalizePortalTheme(data?.portal_theme) ?? "rejoyce")
    } catch { /* Keep the last verified presentation on a connection interruption. */ }
  }, [])
  useEffect(() => {
    const counter = requests.current
    const reload = () => { void refresh() }
    reload()
    window.addEventListener("rejoyce:terminology-changed", reload)
    return () => { counter.version++; window.removeEventListener("rejoyce:terminology-changed", reload) }
  }, [refresh])

  const refreshAppearance = useCallback(async () => {
    const request = ++appearanceVersion.current
    if (!userId) return
    await supabase.from("users").select("profile_appearance(theme,accent)").eq("id", userId).single().then(({ data, error }) => {
      if (request !== appearanceVersion.current) return
      const relation = data?.profile_appearance
      const row = Array.isArray(relation) ? relation[0] : relation
      setPersonal({
        id: userId,
        appearance: error ? null : { theme: normalizePortalTheme(row?.theme), accent: normalizePortalAccent(row?.accent) },
      })
    })
  }, [userId])

  useEffect(() => {
    const counter = appearanceVersion
    void refreshAppearance()
    return () => { counter.current++ }
  }, [refreshAppearance])

  function applyAppearance(id: string, appearance: PersonalAppearance) {
    setPersonal(current => current?.id === id ? { id, appearance } : current)
  }

  const ownSettings = personal?.id === userId ? personal : null
  const personalAppearance = ownSettings?.appearance ?? null
  const theme = personalAppearance?.theme ?? organizationTheme
  const accent = personalAppearance?.accent ?? "default"
  return <PortalContext.Provider value={{ terms, theme, organizationTheme, personalAppearance, appearanceUnavailable: ownSettings !== null && personalAppearance === null, refresh, refreshAppearance, applyAppearance }}>
    <div className="rj-portal min-h-screen" data-portal-theme={theme} data-portal-tone={portalThemeTone(theme)} data-portal-accent={accent} style={portalAccentStyle(accent)}>{children}</div>
  </PortalContext.Provider>
}
export function usePortal(workflow?: "clinical" | "activity") {
  const portal = useContext(PortalContext)
  return { ...portal, t: (text: string) => translatePortalText(text, workflow === "clinical" ? { ...portal.terms, session_singular: "ABA Session", session_plural: "ABA Sessions" } : portal.terms) }
}
