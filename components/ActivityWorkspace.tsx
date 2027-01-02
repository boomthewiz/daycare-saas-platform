"use client"

import { ContextTooltip } from "@/components/ContextHelp"
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { supabase } from "@/lib/supabase"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { useScheduleConflictReview } from "@/components/ScheduleConflictReview"
import ScheduleTimeReview from "@/components/ScheduleTimeReview"
import { useScheduleClock } from "@/components/SchedulingTimezoneProvider"
import { resolveCivil, zonedCivil, zonedLabel } from "@/lib/scheduling-timezone"
import SessionTags from "@/components/SessionTags"

type Activity = { id: string; child_name: string; provider_name: string | null; updated_at: string; workflow_intent: string; session_type: string; scheduled_start: string; scheduled_end: string; location: string | null; status: string; group_activity?: boolean; class_id?: string; class_name?: string; version?: number; children?: {id:string;name:string}[]; staff?: {id:string;name:string}[] }
type ActivityProps = { sessionId: string; editing?: boolean }
type ActivityCaps = ReturnType<typeof useEffectiveCapabilities>["data"]
type ActivityClock = ReturnType<typeof useScheduleClock>

export default function ActivityWorkspace(props: ActivityProps) {
  const { data: caps } = useEffectiveCapabilities()
  const scheduleClock = useScheduleClock()
  const [revision, setRevision] = useState(0), [locked, setLocked] = useState(false)
  const scope = caps && !locked && scheduleClock.valid && scheduleClock.clock
    ? JSON.stringify([caps.organizationId, caps.userId, caps.owner, caps.sessions, caps.clients, caps.canWrite,
      scheduleClock.clock.timezone, scheduleClock.clock.version]) : ""
  useEffect(() => {
    const invalidate = () => setRevision(value => value + 1)
    const device = (event: Event) => setLocked((event as CustomEvent<string>).detail !== "unlocked")
    window.addEventListener("rejoyce:capabilities-changed", invalidate)
    window.addEventListener("rejoyce:device-state", device)
    return () => { window.removeEventListener("rejoyce:capabilities-changed", invalidate); window.removeEventListener("rejoyce:device-state", device) }
  }, [])
  // Remount only on an explicit authority change, a route identity change, or
  // a changed grant/timezone fingerprint. This also disposes any open conflict
  // confirmation and its old pending write. Routine rechecks keep this key.
  return <ActivityControl key={JSON.stringify([scope, props.sessionId, props.editing, revision])}
    {...props} caps={caps} scheduleClock={scheduleClock} scope={scope} />
}

function ActivityControl({ sessionId, editing = false, caps, scheduleClock, scope }: ActivityProps & {
  caps: ActivityCaps; scheduleClock: ActivityClock; scope: string
}) {
  const [startOccurrence,setStartOccurrence]=useState("")
  const [endOccurrence,setEndOccurrence]=useState("")
  const conflictReview=useScheduleConflictReview()
  const [activitySnapshot, setActivitySnapshot] = useState<{ scope: string; sessionId: string; value: Activity } | null>(null)
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")
  const [location, setLocation] = useState("")
  const [status, setStatus] = useState("confirmed")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [draftStale, setDraftStale] = useState(false)
  const generation = useRef(0), allowed = useRef(true), writing = useRef(false)
  const verified = useRef<Activity | null>(null), staleDraft = useRef(false)
  const userId = caps?.userId
  const activity = activitySnapshot?.scope === scope && activitySnapshot.sessionId === sessionId ? activitySnapshot.value : null
  const clear = useCallback(() => {
    verified.current = null; staleDraft.current = false
    setActivitySnapshot(null); setDraftStale(false)
    setStart(""); setEnd(""); setStartOccurrence(""); setEndOccurrence(""); setLocation(""); setStatus("confirmed")
  }, [])
  const load = useCallback(async (resetDraft = false, mutationRequest?: number) => {
    if (!allowed.current || (writing.current && mutationRequest === undefined)) return false
    const request = mutationRequest ?? ++generation.current
    if (!scope || !scheduleClock.timezone) { clear(); return false }
    if (resetDraft) { setNotice(""); setError("") }
    try {
      const result = await supabase.rpc("activity_schedule", { p_session: sessionId })
      if (!allowed.current || request !== generation.current) return false
      const value = result.data as Activity | null
      if (result.error || !value || value.id !== sessionId || value.workflow_intent !== "activity"
        || !Number.isFinite(Date.parse(value.scheduled_start)) || !Number.isFinite(Date.parse(value.scheduled_end))
        || (value.group_activity ? !Number.isSafeInteger(value.version) : typeof value.updated_at !== "string")) throw new Error("Activity unavailable")
      const previous = verified.current
      const changed = JSON.stringify(previous) !== JSON.stringify(value)
      if (changed) {
        verified.current = value
        setActivitySnapshot({ scope, sessionId, value })
      }
      // An ordinary token renewal cannot reset an in-progress edit. A verified
      // source change displays the current details but requires explicit review
      // before the draft can be applied to a new schedule version.
      if (editing && previous && changed && !resetDraft) {
        staleDraft.current = true; setDraftStale(true); setNotice("")
      } else if (!previous || resetDraft || (!editing && changed)) {
        staleDraft.current = false; setDraftStale(false)
        setStartOccurrence(new Date(value.scheduled_start).toISOString()); setEndOccurrence(new Date(value.scheduled_end).toISOString())
        setStart(zonedCivil(value.scheduled_start,scheduleClock.timezone)); setEnd(zonedCivil(value.scheduled_end,scheduleClock.timezone))
        setLocation(value.location || ""); setStatus(value.status)
      }
      setError("")
      return true
    } catch {
      if (allowed.current && request === generation.current) {
        // Without independently verified access, neither sensitive details nor
        // old versioned saves remain on screen.
        clear(); setNotice(""); setError("Activity unavailable. Unlock your device and retry.")
      }
      return false
    }
  }, [clear, editing, scope, sessionId, scheduleClock.timezone])
  useEffect(() => {
    let live = true
    allowed.current = true; writing.current = false; setBusy(false)
    void load(true)
    const invalidate = () => {
      allowed.current = false; generation.current++; writing.current = false
      clear(); setBusy(false); setNotice(""); setError("")
    }
    const device = (event: Event) => {
      if ((event as CustomEvent<string>).detail === "unlocked") { allowed.current = true; void load(true) }
      else invalidate()
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session || session.user.id !== userId) { invalidate(); return }
      // The same identity's token refresh is not a workspace change. Keep the
      // existing view and form mounted until the server confirms a new version.
      window.setTimeout(() => { if (live && allowed.current && !document.hidden) void load() }, 0)
    })
    const recheck = () => { if (!document.hidden) void load() }
    window.addEventListener("rejoyce:device-state", device)
    window.addEventListener("rejoyce:capabilities-changed", invalidate)
    window.addEventListener("focus", recheck); document.addEventListener("visibilitychange", recheck)
    return () => {
      live = false; allowed.current = false; generation.current++; verified.current = null; staleDraft.current = false
      subscription.unsubscribe(); window.removeEventListener("rejoyce:device-state", device)
      window.removeEventListener("rejoyce:capabilities-changed", invalidate)
      window.removeEventListener("focus", recheck); document.removeEventListener("visibilitychange", recheck)
    }
  }, [clear, load, userId])
  return <section className="rj-card mx-auto max-w-2xl space-y-4 break-words p-5">
    {activity && conflictReview.dialog}
    <Link href={caps?.sessions ? "/schedule/activities" : "/my-sessions"} className="rj-button rj-button-secondary rj-button-action">Back to schedule</Link>
    <header className="rj-workspace-banner"><h1 className="rj-heading-1">{activity?.group_activity ? "Group activity" : "Ordinary activity"}</h1></header>
    {scheduleClock.error&&<p role="status">{scheduleClock.error}</p>}
    {error && <p role="alert">{error}</p>}{draftStale && <p role="status">Activity changed. Refresh activity to review the current schedule before saving.</p>}{notice && <p role="status" className="rj-feedback">{notice}</p>}
    <button className="rj-button rj-button-secondary rj-button-action" disabled={busy} onClick={() => void load(true)}>Refresh activity</button>
    {activity && <><h2 className="rj-heading-2">{activity.child_name}</h2><p>{activity.group_activity ? "Assigned staff" : "Assigned team member"}: {activity.provider_name || "Assigned staff"}</p><p>Activity scheduled · {activity.session_type.replaceAll("_", " ")} · {activity.status.replaceAll("_", " ")}</p>
      <p>{zonedLabel(activity.scheduled_start,scheduleClock.timezone)} – {zonedLabel(activity.scheduled_end,scheduleClock.timezone)} · {activity.location || "No location"}</p>
      <p>No treatment targets, clinical execution or clinical note required. This schedule does not record attendance or workforce hours.</p>
      {activity.group_activity && <section className="space-y-3"><p>Class: {activity.class_name} · {activity.children?.length} children</p><div className="flex items-center gap-1"><h3 className="font-semibold">Activity roster</h3><ContextTooltip label="About the activity roster">Reviewed at scheduling; later class edits do not change it.</ContextTooltip></div><p className="text-sm">Saved roster · not current class membership</p><ul>{activity.children?.map(child=><li key={child.id}>{child.name}</li>)}</ul>{caps?.clients && <Link className="rj-button rj-button-secondary rj-button-action" href="/classes">View classes</Link>}</section>}
      {caps?.sessions && !activity.group_activity && <SessionTags sessionId={sessionId} />}
      {!editing && caps?.sessions && <Link className="rj-button rj-button-secondary" href={activity.group_activity ? `/activity/${sessionId}?edit=1` : `/sessions/${sessionId}/edit`}>Edit activity schedule</Link>}
      {editing && caps?.sessions && <form className="space-y-3" onSubmit={async event => {
        event.preventDefault()
        if (!allowed.current || writing.current || staleDraft.current || verified.current !== activity || !caps.canWrite) return
        const request = ++generation.current; writing.current = true; setBusy(true); setError(""); setNotice("")
        let attempted = false
        try {
          if(!scheduleClock.valid)throw new Error(scheduleClock.error)
          const from = new Date(resolveCivil(start,scheduleClock.timezone,startOccurrence,activity.scheduled_start)), to = new Date(resolveCivil(end,scheduleClock.timezone,endOccurrence,activity.scheduled_end))
          if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from || to.getTime() - from.getTime() > 86400000) throw new Error("Choose valid times within 24 hours.")
          attempted = true
          const data = await conflictReview.save(activity.group_activity?"update_group":"update_session",activity.group_activity?{p_activity:sessionId,p_version:activity.version,p_start:from.toISOString(),p_end:to.toISOString(),p_location:location.trim()||null,p_status:status}:{p_session:sessionId,p_version:activity.updated_at,p_changes:{scheduled_start:from.toISOString(),scheduled_end:to.toISOString(),location:location.trim()||null,status}})
          if(!data)return
          if (request !== generation.current) return
          if (!data.id) throw new Error("Activity changed or access expired. Refresh and retry.")
          if (await load(true, request)) setNotice("Activity schedule saved.")
          if (request === generation.current) window.dispatchEvent(new Event("rejoyce:schedule-changed"))
        } catch (cause) {
          if (request === generation.current && (!attempted || await load(false, request)) && request === generation.current)
            setError(cause instanceof Error ? cause.message : "Unable to save activity.")
        }
        finally { if (request === generation.current) { writing.current = false; setBusy(false) } }
      }}>
        <ScheduleTimeReview start={start} end={end} startOccurrence={startOccurrence} endOccurrence={endOccurrence} onStartOccurrence={setStartOccurrence} onEndOccurrence={setEndOccurrence}/>
        <label className="block">Start (organization time)<input className="rj-input" required type="datetime-local" step="0.001" value={start} onChange={e => setStart(e.target.value)} /></label>
        <label className="block">End (organization time)<input className="rj-input" required type="datetime-local" step="0.001" value={end} onChange={e => setEnd(e.target.value)} /></label>
        <label className="block">Location<input className="rj-input" maxLength={120} value={location} onChange={e => setLocation(e.target.value)} /></label>
        <label className="block">Schedule status<select className="rj-input" value={status} onChange={e => setStatus(e.target.value)}>{["scheduled", "confirmed", "canceled"].map(value => <option key={value}>{value}</option>)}</select></label>
        <button className="rj-button rj-button-primary" disabled={busy || draftStale || !scheduleClock.valid || !caps.canWrite || !["scheduled", "confirmed"].includes(activity.status)}>Save activity schedule</button>
      </form>}
    </>}
  </section>
}
