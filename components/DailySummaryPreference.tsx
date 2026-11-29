"use client"

import { useEffect, useState } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"

export default function DailySummaryPreference() {
  const { data } = useEffectiveCapabilities()
  if (!data?.adminDailySummary) return null
  return <Preference key={JSON.stringify([data.organizationId, data.userId])} />
}

function Preference() {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let current = true
    void supabase.rpc("daily_summary_preference").then(({ data, error }) => {
      if (!current) return
      if (error || typeof data !== "boolean") setError("Unable to load your daily summary setting.")
      else { setEnabled(data); setError("") }
    })
    return () => { current = false }
  }, [reload])

  async function save(next: boolean) {
    setSaving(true)
    setError("")
    try {
      const result = await supabase.rpc("daily_summary_preference", { p_enabled: next })
      if (result.error || typeof result.data !== "boolean") throw new Error()
      setEnabled(result.data)
    } catch {
      setError("Unable to save your daily summary setting. Try again.")
    } finally {
      setSaving(false)
    }
  }

  return <section className="rj-card mb-4 space-y-2 p-4 sm:p-5" aria-labelledby="daily-summary-setting">
    <h2 id="daily-summary-setting" className="rj-heading-2">Daily summary</h2>
    <p className="text-sm text-slate-700">Choose whether Today’s checklist opens automatically when you enter this organization. You can still open it from the workspace header.</p>
    {enabled === null ? error ?
      <button type="button" className="rj-button rj-button-secondary" onClick={() => setReload(value => value + 1)}>Retry setting</button> :
      <p role="status">Loading setting…</p> :
      <label className="flex min-h-12 w-fit cursor-pointer items-center gap-3 font-medium">
        <input type="checkbox" className="size-5 accent-teal-700" checked={enabled} disabled={saving}
          onChange={event => void save(event.currentTarget.checked)} />
        Show my daily summary automatically
      </label>}
    {saving && <p role="status">Saving setting…</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
