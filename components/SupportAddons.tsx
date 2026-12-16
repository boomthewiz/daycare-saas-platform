"use client"

import { useState, type FormEvent } from "react"
import { supabase } from "@/lib/supabase"

type Context = { organizationId: string; organizationName: string; enabled: boolean; manualOn: boolean; version: number; expiresAt: string | null }
type Change = { action: "grant" | "revoke"; days: number | null; reason: string; version: number }

export default function SupportAddons({ organizationId, ticket, workforceVersion }: {
  organizationId: string; ticket: string; workforceVersion: number
}) {
  const [summary, setSummary] = useState<Context | null>(null)
  const [action, setAction] = useState<Change["action"]>("grant")
  const [reason, setReason] = useState("pilot")
  const [days, setDays] = useState(30)
  const [review, setReview] = useState<Change | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const target = { p_org: organizationId, p_ticket: ticket, p_workforce_version: workforceVersion }

  async function load() {
    setBusy(true); setSummary(null); setReview(null); setMessage("")
    try {
      const { data, error } = await supabase.rpc("support_addon_context", target)
      if (error || data?.organizationId !== organizationId) throw new Error()
      setSummary(data); setAction("grant"); setReason("pilot")
    } catch { setMessage("Couldn’t verify add-on access. Check your support access and try again.") }
    finally { setBusy(false) }
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!summary || busy) return
    setReview({ action, days: action === "grant" ? days : null, reason, version: summary.version })
    setMessage("")
  }

  async function confirm() {
    if (!review || !summary || busy) return
    setBusy(true); setMessage("")
    try {
      const { data, error } = await supabase.rpc("set_support_addon_grant", {
        ...target, p_action: review.action, p_days: review.days, p_expected_version: review.version, p_reason: review.reason,
      })
      if (error || data?.organizationId !== organizationId) throw new Error()
      setSummary(data); setAction("grant"); setReason("pilot")
      setMessage(review.action === "grant" ? "ABA support access saved." : "ABA support grant revoked. Any separate access is unchanged.")
    } catch {
      setSummary(null)
      setMessage("The change couldn’t be confirmed. Reload add-on status before retrying.")
    } finally { setBusy(false); setReview(null) }
  }

  return <section className="rj-card space-y-4 p-5" aria-labelledby="support-aba-heading">
    <h2 id="support-aba-heading" className="rj-heading-2">ABA support access</h2>
    <p>Support grants last up to 90 days. They do not change staff permissions, billing, or existing enrollment.</p>
    <button type="button" disabled={busy} className="rj-button rj-button-secondary" onClick={() => void load()}>
      {summary ? "Refresh add-on status" : "Load add-on status"}
    </button>
    {summary && <div className="space-y-3">
      <p><strong>{summary.organizationName}</strong> ({organizationId}) · ticket {ticket}</p>
      <p>Center ABA access: {summary.enabled ? "Enabled" : "Disabled"}. Support grant: {summary.manualOn
        ? `Active until ${new Date(summary.expiresAt!).toLocaleString()}` : "Not active"}.</p>
      {review ? <div className="space-y-3">
        <p>{review.action === "grant" ? `Grant ABA access for ${review.days} days` : "Revoke only the ABA support grant"} for <strong>{summary.organizationName}</strong>?</p>
        <button type="button" className="rj-button rj-button-primary" disabled={busy} onClick={() => void confirm()}>Confirm {review.action}</button>{" "}
        <button type="button" className="rj-button rj-button-secondary" disabled={busy} onClick={() => setReview(null)}>Cancel review</button>
      </div> : <form onSubmit={prepare} className="space-y-3">
        <label className="block">Action
          <select className="rj-input" value={action} onChange={event => {
            const next = event.target.value === "revoke" ? "revoke" : "grant"
            setAction(next); setReason(next === "grant" ? "pilot" : "ended")
          }}>
            <option value="grant">{summary.manualOn ? "Replace current support grant" : "Grant support access"}</option>
            {summary.manualOn && <option value="revoke">Revoke support grant</option>}
          </select>
        </label>
        {action === "grant" && <label className="block">Duration in days
          <input className="rj-input" type="number" required min={1} max={90} step={1} value={days || ""} onChange={e => setDays(Number(e.target.value))}/>
        </label>}
        <label className="block">Reason
          <select className="rj-input" value={reason} onChange={e => setReason(e.target.value)}>
            {action === "grant" ? <><option value="pilot">Pilot</option><option value="courtesy">Courtesy access</option></>
              : <><option value="ended">Support access ended</option><option value="correction">Correct a support grant</option></>}
          </select>
        </label>
        <button className="rj-button rj-button-primary" disabled={busy}>Review change</button>
      </form>}
    </div>}
    <p role="status">{message}</p>
  </section>
}
