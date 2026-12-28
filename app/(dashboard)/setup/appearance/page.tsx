"use client"
import { ContextTooltip } from "@/components/ContextHelp"

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePortal } from "@/components/PortalProvider"
import PersonalAppearanceSettings from "@/components/PersonalAppearanceSettings"
import SubscriptionWriteControls from "@/components/SubscriptionWriteControls"
import { defaultTerms, normalizeTerms, vocabularyPresets, type PortalTerms } from "@/lib/portal-presets"
import { useSetupAccess } from "@/lib/use-setup-access"
import { supabase } from "@/lib/supabase"

export default function AppearancePage() {
  const portal = usePortal(), access = useSetupAccess()
  const [terms, setTerms] = useState<PortalTerms>(defaultTerms)
  const [org, setOrg] = useState("")
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false)
  const [error, setError] = useState(""), [message, setMessage] = useState("")
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const organization = await supabase.rpc("current_organization_id")
        if (organization.error || !organization.data) throw new Error("Unable to load your business. Unlock your session and try again.")
        const result = await supabase.from("organization_terminology").select("*").eq("organization_id", organization.data).maybeSingle()
        if (result.error) throw new Error(result.error.message)
        if (!live) return
        setOrg(organization.data); setTerms(normalizeTerms(result.data))
      } catch (cause) { if (live) setError(cause instanceof Error ? cause.message : "Unable to load presets.") }
      finally { if (live) setLoading(false) }
    })()
    return () => { live = false }
  }, [])
  const allowed = !access.loading && !access.error && (access.clients || access.sessions)
  async function save() {
    setError(""); setMessage("")
    if (!allowed || !org) { setError("Management permission is required to save presets."); return }
    if (Object.values(terms).some(value => !value.trim() || value.trim().length > 60)) { setError("Enter 1–60 characters for every term."); return }
    setSaving(true)
    try {
      const values = Object.fromEntries(Object.entries(terms).map(([key, value]) => [key, value.trim()]))
      const result = await supabase.from("organization_terminology").upsert({ organization_id: org, ...values }, { onConflict: "organization_id" }).select("organization_id")
      if (result.error) throw new Error(result.error.message)
      if (!result.data?.length) throw new Error("The settings were not saved. Check your permissions and retry.")
      await portal.refresh(); setMessage("Business vocabulary saved.")
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save. Your preview has been kept.") }
    finally { setSaving(false) }
  }
  if (loading) return <p role="status">Loading portal presets…</p>
  return <div className="mx-auto max-w-5xl space-y-6">
    <Link href="/setup" className="rj-button rj-button-secondary rj-button-action">Back to Setup</Link>
    <header className="rj-workspace-banner"><div className="flex items-center gap-1"><h1 className="rj-heading-1">Portal appearance and vocabulary</h1><ContextTooltip label="About portal appearance">Personal colors and shared vocabulary.</ContextTooltip></div></header>
    {(error || access.error) && <p role="alert" className="rounded-xl bg-red-50 p-3">{error || access.error}</p>}
    {message && <p role="status">{message}</p>}
    {!allowed && <p>Manage clients or Manage sessions permission is required to save business vocabulary.</p>}
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <PersonalAppearanceSettings />
      <section className="rj-card space-y-4 p-5">
        <h2 className="rj-heading-3">Business vocabulary</h2>
        <label className="block">Start from a preset
          <select defaultValue="" className="rj-input mt-2 w-full" onChange={event => { const preset = vocabularyPresets.find(item => item.id === event.target.value); if (preset) { setTerms({ ...preset.terms }); setMessage("") } }}>
            <option value="" disabled>Choose a preset</option>{vocabularyPresets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </select>
        </label>
        <p className="text-sm">Presets replace preview terms only. Permissions stay unchanged.</p>
        {(["client", "frontline", "session", "target"] as const).map((group, index) => <fieldset key={group} className="grid grid-cols-2 gap-3"><legend className="mb-1 font-semibold">{["People receiving services", "People delivering services", "Scheduled services", "Goals and targets"][index]}</legend>
          {(["singular", "plural"] as const).map(number => { const key = `${group}_${number}` as keyof PortalTerms; return <label key={key} className="block text-sm">{number === "singular" ? "Singular" : "Plural"}<input className="rj-input mt-1 w-full" maxLength={60} value={terms[key]} onChange={event => { setTerms(current => ({ ...current, [key]: event.target.value })); setMessage("") }} /></label> })}
        </fieldset>)}
        <SubscriptionWriteControls><button className="rj-button rj-button-primary" disabled={!allowed || saving || !org} onClick={() => void save()}>{saving ? "Saving…" : "Save business vocabulary"}</button></SubscriptionWriteControls>
      </section>
    </div>
  </div>
}
