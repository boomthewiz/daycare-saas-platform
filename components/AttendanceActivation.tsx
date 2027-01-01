"use client"
import { ContextTooltip } from "@/components/ContextHelp"
import DeepFocusLink from "@/components/DeepFocusLink"
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { supabase } from "@/lib/supabase"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { retainVerifiedSnapshot, transientReadFailure } from "@/lib/verified-snapshot"
type Activation = { organizationId: string; actorId: string; userId: string; name: string; owner: boolean; active: boolean; admin: boolean; timezone: string | null; canWrite: boolean; view: boolean; record: boolean; correct: boolean; ready: boolean; ownerReady: boolean | null; canSetTimezone: boolean; canManageClients: boolean; canManageBranches: boolean; branches: { id: string; name: string; active: boolean; assigned: boolean; hasChild: boolean }[]; staff: { id: string; name: string }[] }
export default function AttendanceActivation({ revision }: { revision: number }) {
  const { data: caps } = useEffectiveCapabilities()
  const [selected, setSelected] = useState("")
  const [data, setData] = useState<Activation | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [stale,setStale] = useState(false)
  const generation = useRef(0)
  const verified = useRef<Activation | null>(null)
  const scope = caps ? `${caps.organizationId}:${caps.userId}` : ""
  const previousScope = useRef(scope)
  const load = useCallback(async (explicit = false) => {
    const request = ++generation.current
    if (!scope) { verified.current = null; setData(null); setError(""); setBusy(false);setStale(false); return }
    const user = previousScope.current === scope ? selected : ""
    previousScope.current = scope
    if (user !== selected) setSelected("")
    const previous = verified.current
    const showProgress = explicit || !previous || previous.actorId !== caps?.userId || previous.organizationId !== caps?.organizationId
    if (showProgress) { setError(""); setBusy(true) }
    try {
      const result = await supabase.rpc("attendance_activation", { p_user: user || null })
      if (request !== generation.current) return
      if (!showProgress && result.error && transientReadFailure(result.status,result.error.code)) {setStale(true);setError("Last verified configuration shown; it may be outdated.");return}
      if (result.error || !result.data || !Array.isArray(result.data.branches) || typeof result.data.ready !== "boolean") throw new Error(result.error?.message || "Unable to verify readiness.")
      if (result.data.organizationId !== caps?.organizationId || result.data.actorId !== caps?.userId) throw new Error("Account changed. Refresh access.")
      const next = result.data as Activation
      verified.current=previous ? retainVerifiedSnapshot(previous,next):next
      setData(verified.current);setStale(false);setError("")
    } catch (cause) {
      if (request === generation.current) {
        verified.current = null
        setData(null);setStale(false)
        setError(cause instanceof Error ? cause.message : "Readiness unavailable.")
      }
    }
    finally { if (request === generation.current) setBusy(false) }
  }, [scope, selected, caps?.organizationId, caps?.userId])
  useEffect(() => {
    const counter = generation
    void load()
    const clear = () => { counter.current++; verified.current = null; setData(null); setBusy(false); setError("");setStale(false) }
    const device = (event: Event) => { if ((event as CustomEvent<string>).detail === "unlocked") void load(); else clear() }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return
      if (!session || session.user.id !== caps?.userId) { clear(); setSelected("") }
    })
    window.addEventListener("rejoyce:device-state", device)
    return () => { counter.current++; subscription.unsubscribe(); window.removeEventListener("rejoyce:device-state", device) }
  }, [caps?.userId, load, revision])
  return <section id="attendance-activation" aria-label="Attendance activation checklist" className="rj-card space-y-3 p-5" aria-busy={busy}>
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-1"><h2 className="rj-heading-2">Attendance activation checklist</h2><ContextTooltip label="About attendance activation">Read-only readiness check.</ContextTooltip></div>
      <button className="rj-button rj-button-secondary" disabled={busy} onClick={() => void load(true)}>Refresh readiness</button></div>
    {busy && <p role="status">Verifying configuration…</p>}{error && <p role="alert">Readiness unverified: {error} Retry after unlocking or reviewing access.</p>}
    {data && data.organizationId === caps?.organizationId && data.actorId === caps?.userId && <>
      {data.admin && <><p>Owner configuration: {data.ownerReady ? "Ready for an active owner to record visits" : "Not ready for new visits"}.</p><div className="flex items-center gap-1"><p>Review readiness per recorder and branch; not a rollout certification.</p><ContextTooltip label="About owner readiness">Owner-only organizations need no additional staff.</ContextTooltip></div>
        <label className="block">Recorder to check<select className="rj-input" value={selected} onChange={event => { generation.current++; verified.current = null; setData(null);setStale(false); setSelected(event.target.value) }}><option value="">My account</option>{data.staff.map(user => <option key={user.id} value={user.id}>{user.name || user.id}</option>)}</select></label></>}
      <p role="status"><strong>{stale?"Last verified — ":""}{data.userId === data.actorId ? "My recorder readiness" : `Selected recorder: ${data.name}`} — {data.ready ? "Ready for new visits in at least one eligible branch" : "Not ready for new visits"}</strong></p>
      <details open={data.admin || !data.ready} className="space-y-3"><summary className="cursor-pointer font-medium">Readiness details</summary>
      <ul className="list-disc space-y-2 pl-5">
        <li>{data.timezone ? `Configured IANA reporting timezone: ${data.timezone}` : "Missing: explicit organization reporting timezone."} {data.canSetTimezone ? <div className="mt-2"><Link className="rj-button rj-button-secondary rj-button-action" href="/reports">Configure timezone in Reports</Link></div> : !data.timezone ? "Ask an authorized scheduling administrator to configure it." : null}</li>
        <li>Account: {data.active ? "active" : "inactive"}. Editing subscription: {data.canWrite ? "available" : "unavailable — new visits cannot be recorded"}.</li>
        <li>Grants: View {data.view ? "yes" : "missing"}; Record {data.record ? "yes" : "missing"}; Correct {data.correct ? "yes" : "not granted (optional for recording)"}. Record and Correct never imply View. Correction requires View and appropriate attendance branches, and only owner/admin may change correction authority. {data.admin && <div className="mt-2"><Link className="rj-button rj-button-secondary rj-button-action" href={`/team-management/${data.userId}`}>Review account grants</Link></div>}</li>
        <li>{data.owner ? "Owner authority covers organization branches; separate staff scope is not required for the owner." : "Dedicated attendance branches must be assigned separately. Care-team membership and staff locations do not count."} {data.admin && <div className="mt-2"><a className="rj-button rj-button-secondary rj-button-action" href="#attendance-branch-access">Review attendance branches</a></div>}</li>
        <li>At least one active, authorized branch must have an active child member. <div className="mt-2 flex flex-wrap gap-2">{data.canManageBranches && <DeepFocusLink focus="preferences-locations" className="rj-button rj-button-secondary rj-button-action" href="/setup/preferences?tab=locations">Review branches</DeepFocusLink>} {data.canManageClients ? <DeepFocusLink focus="people-clients" className="rj-button rj-button-secondary rj-button-action" href="/team-management?tab=clients">Review child membership</DeepFocusLink> : !data.branches.some(branch=>branch.active&&branch.assigned&&branch.hasChild) ? <span>Ask an authorized child administrator to review missing membership.</span> : null}</div></li>
      </ul>
      {!data.branches.length && <p>No dedicated attendance branches available for this recorder.</p>}
      <ul className="space-y-1">{data.branches.map(branch => <li key={branch.id}>{branch.name}: {branch.active ? "active" : "inactive"}; {branch.assigned ? "authorized branch" : "attendance assignment missing"}; {branch.hasChild ? "active child membership available" : "active child membership missing"}.</li>)}</ul>
      <p className="text-sm">Readiness ≠ unlocked device or recorded visit. Access is rechecked on save.</p></details>
    </>}
  </section>
}
