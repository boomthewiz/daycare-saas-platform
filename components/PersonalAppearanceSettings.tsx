"use client"
import { ContextTooltip } from "@/components/ContextHelp"

import { useState } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { usePortal } from "@/components/PortalProvider"
import { normalizePortalAccent, normalizePortalTheme, portalAccents, portalAccentStyle, portalThemeTone, themes, type PersonalAppearance } from "@/lib/portal-presets"
import { supabase } from "@/lib/supabase"

export default function PersonalAppearanceSettings() {
  const userId = useEffectiveCapabilities().data?.userId
  const { personalAppearance, appearanceUnavailable, refreshAppearance } = usePortal()
  if (appearanceUnavailable) return <section className="rj-card space-y-3 p-4" id="personal-appearance">
    <h2 className="rj-heading-2">Personal appearance</h2>
    <p>Appearance settings are temporarily unavailable.</p>
    <button type="button" className="rj-button rj-button-secondary rj-button-action" onClick={() => void refreshAppearance()}>Retry appearance settings</button>
  </section>
  if (!userId || !personalAppearance) return <p role="status">Loading personal appearance…</p>
  return <AppearanceEditor key={userId} userId={userId} initialAppearance={personalAppearance} />
}

function AppearanceEditor({ userId, initialAppearance }: { userId: string; initialAppearance: PersonalAppearance }) {
  const { organizationTheme, applyAppearance } = usePortal()
  const [draft, setDraft] = useState(initialAppearance)
  const [saved, setSaved] = useState(initialAppearance)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const theme = draft.theme ?? organizationTheme
  const choices = [
    { id: null, name: "Organization default", description: "Use your organization’s current template." },
    ...themes,
  ]
  const changed = draft.theme !== saved.theme || draft.accent !== saved.accent

  async function save() {
    setSaving(true)
    setError("")
    setMessage("")
    try {
      const result = await supabase.from("profile_appearance").upsert({
        user_id: userId, theme: draft.theme, accent: draft.accent,
      }, { onConflict: "user_id" }).select("user_id,theme,accent").single()
      if (result.error || result.data?.user_id !== userId) throw new Error("Appearance save could not be confirmed.")
      const appearance = { theme: normalizePortalTheme(result.data.theme), accent: normalizePortalAccent(result.data.accent) }
      setSaved(appearance)
      applyAppearance(userId, appearance)
      setMessage("Your appearance settings are saved.")
    } catch {
      setError("Your appearance could not be saved. Try again.")
    } finally {
      setSaving(false)
    }
  }

  return <section id="personal-appearance" className="min-w-0 space-y-4">
    <div>
      <div className="flex items-center gap-1"><h2 className="rj-heading-2">Personal appearance</h2><ContextTooltip label="About saved appearance">Follows your account across devices.</ContextTooltip></div>
    </div>
    <fieldset disabled={saving} className="rj-card grid min-w-0 gap-3 p-4">
      <legend className="rj-heading-3 px-1">Workspace color templates</legend>
      {choices.map(option => {
        const previewTheme = option.id ?? organizationTheme
        return <label key={option.id ?? "organization"} className="grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-xl border border-[var(--rj-border)] p-3 has-checked:border-[var(--rj-teal-700)]">
          <input type="radio" name="portal-theme" value={option.id ?? "organization"} checked={draft.theme === option.id} onChange={() => { setDraft(current => ({ ...current, theme: option.id })); setMessage("") }} className="mt-1 accent-[var(--rj-teal-700)]" />
          <span className="min-w-0">
            <strong>{option.name}</strong>
            <span className="block text-sm">{option.description}</span>
            <span data-portal-preview={previewTheme} data-portal-tone={portalThemeTone(previewTheme)} aria-hidden="true" className="mt-2 grid h-14 grid-cols-[1fr_2fr] gap-1.5 rounded-lg border border-[var(--rj-border)] bg-[var(--rj-background)] p-1.5">
              <span className="rounded bg-[var(--rj-mint-50)] p-1"><span className="block h-2 rounded bg-[var(--rj-portal-selection,var(--rj-lavender-100))]" /></span>
              <span className="rj-workspace-wash grid content-center rounded px-2"><span className="h-2 w-12 max-w-full rounded bg-[var(--rj-teal-700)]" /></span>
            </span>
          </span>
        </label>
      })}
    </fieldset>
    <fieldset disabled={saving} className="rj-card grid min-w-0 grid-cols-2 gap-2 p-4">
      <legend className="rj-heading-3 px-1">Optional ReJoyce accent</legend>
      {Object.entries(portalAccents).map(([id, color]) => (
        <label key={id} className="flex min-h-12 min-w-0 cursor-pointer items-center gap-2 rounded-xl border border-[var(--rj-border)] px-2 py-1.5 text-sm font-semibold has-checked:border-[var(--rj-teal-700)]">
          <input type="radio" name="portal-accent" value={id} checked={draft.accent === id} onChange={() => { setDraft(current => ({ ...current, accent: normalizePortalAccent(id) })); setMessage("") }} className="shrink-0 accent-[var(--rj-teal-700)]" />
          <span aria-hidden="true" className="size-5 shrink-0 rounded-full border border-black/10" style={{ background: color.swatch || "linear-gradient(135deg, #C2FFE1, #C5C4ED)" }} />
          <span className="min-w-0 wrap-anywhere">{color.name}</span>
        </label>
      ))}
    </fieldset>
    <div data-portal-preview={theme} data-portal-tone={portalThemeTone(theme)} data-portal-accent={draft.accent} style={portalAccentStyle(draft.accent)} className="space-y-3 rounded-[var(--rj-radius-xl)] border border-[var(--rj-border)] bg-[var(--rj-background)] p-4 text-[var(--rj-text-primary)]">
      <p className="text-sm font-semibold">Preview</p>
      <div className="rj-workspace-wash flex flex-wrap gap-2 rounded-xl p-3 text-sm font-semibold">
        <span className="rounded-lg bg-[var(--rj-portal-selection,var(--rj-lavender-100))] px-3 py-2">Selected menu item</span>
        <span className="rounded-lg bg-[var(--rj-teal-700)] px-3 py-2 text-[var(--rj-text-inverse)]">Primary action</span>
      </div>
    </div>
    {error && <p role="alert" className="rj-caption">{error}</p>}
    {message && <p role="status" className="rj-caption">{message}</p>}
    <button type="button" className="rj-button rj-button-primary" onClick={() => void save()} disabled={saving || !changed}>{saving ? "Saving…" : "Save my appearance"}</button>
  </section>
}
