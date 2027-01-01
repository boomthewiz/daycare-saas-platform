"use client"
import { ContextTooltip } from "@/components/ContextHelp"
import { tooltipTimestamp } from "@/lib/context-tooltip-time"

import { Bell, X } from "lucide-react"
import Link from "next/link"
import DeepFocusLink from "@/components/DeepFocusLink"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"
import { useTaskAssignmentAlerts } from "@/components/useTaskAssignmentAlerts"
import { mealFocusToken, parseTaskDate, taskFocusToken } from "@/lib/deep-focus"
import styles from "./AdminDailyChecklist.module.css"
import handoffStyles from "./HandoffCenter.module.css"

const cues = {
  tasks: { caption: "Review outstanding tasks", href: "/tasks?queue=attention&focus=task-list" },
  attendance: { caption: "Review attendance or missing checkout", href: "/attendance?queue=attention&focus=attendance-filters" },
  meals: { caption: "Review food service or participation", href: "/meals?queue=attention&focus=meal-services" },
} as const
type Cue = keyof typeof cues
type Source = { kind: "task" | "meal"; id: string; title: string; state: "pending" | "plan_due" | "participation_review"; day: string; version: number; target?: { date: string; page: number } }
type SourcePreview = { organizationId: string; userId: string; classId: string; recipientId: string; cues: Cue[]; day: string;
  taskSourcesAvailable: boolean; moreTasks: boolean; moreMeals: boolean; items: Source[]; token: string }
type Row = {
  id: string; class_id: string; branch_id: string; class_name: string; branch_name: string; sender_name: string; recipient_name: string
  sourceSnapshot?: boolean; sourceCapturedAt?: string; sourceLinksUnavailable?: boolean; sources?: Source[]
  cues: Cue[]; published_at: string; acknowledged_at: string | null; local_date: string; timezone: string; incoming: boolean; outgoing: boolean; incoming_pending: boolean
}
type Choice = { id: string; name: string; branch_name: string; recipients: { id: string; name: string; cues: Cue[] }[] }
type Workspace = { organizationId: string; userId: string; canWrite: boolean; timezone: string | null; pending: number; sourceSnapshots?: boolean; rows: Row[]; choices: Choice[] }

function sourceHeading(source: Source) {
  return source.kind === "task" ? source.title : source.title.charAt(0).toUpperCase() + source.title.slice(1) + " service"
}
function sourceState(source: Source) {
  return source.state === "pending" ? "Pending task" : source.state === "plan_due" ? "Planned time reached; no service recorded" : "Participation needs review"
}
function sourceHref(source: Source, classroom: string) {
  const focus = source.kind === "task" ? taskFocusToken(source.id) : mealFocusToken(source.id)
  if (!focus || !source.target || !parseTaskDate(source.target.date) || !Number.isSafeInteger(source.target.page) || source.target.page < 0 || source.target.page > 100000) return null
  const params = new URLSearchParams({ date: source.target.date, page: String(source.target.page), focus })
  if (source.kind === "meal") {
    if (!taskFocusToken(classroom)) return null
    params.set("class", classroom)
  }
  return `/${source.kind === "task" ? "tasks" : "meals"}?${params}`
}

export default function HandoffCenter() {
  const { data } = useEffectiveCapabilities()
  // Older deployments do not have the migrations or RPCs; do not call them.
  return data?.handoffs === true ? <HandoffControl key={JSON.stringify([data.organizationId, data.userId])}
    organization={data.organizationId} user={data.userId} showAssignments={!data.owner} /> : null
}

function HandoffControl({ organization, user, showAssignments }: { organization: string; user: string; showAssignments: boolean }) {
  const assignments = useTaskAssignmentAlerts(organization, user, showAssignments)
  const assignmentDescription = useId()
  const [panelOpen, setPanelOpen] = useState(false)
  const id = useId(), title = useId(), classroomInput = useId(), recipientInput = useId()
  const panel = useRef<HTMLDialogElement>(null), heading = useRef<HTMLHeadingElement>(null), bell = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const generation = useRef(0), active = useRef(true), mutating = useRef(false), navigating = useRef(false)
  const known = useRef(new Set<string>())
  const publishOperation = useRef<string | null>(null), publishSourceToken = useRef<string | null>(null), uncertainOperation = useRef(false)
  const [data, setData] = useState<Workspace | null>(null), [failed, setFailed] = useState(false)
  const [toast, setToast] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState(""), [uncertain, setUncertain] = useState(false)
  const [classId, setClassId] = useState(""), [recipientId, setRecipientId] = useState(""), [selected, setSelected] = useState<Cue[]>([])
  const [includeSources, setIncludeSources] = useState(true), [preview, setPreview] = useState<SourcePreview | null>(null)
  const [previewError, setPreviewError] = useState(false), [previewRevision, setPreviewRevision] = useState(0)
  const sourceSnapshots = data?.sourceSnapshots === true
  const selectionKey = JSON.stringify([...selected].sort())
  const previewValid = !!preview && preview.classId === classId && preview.recipientId === recipientId && JSON.stringify([...preview.cues].sort()) === selectionKey
  const chosenClass = data?.choices.find(c => c.id === classId)
  const chosenRecipient = chosenClass?.recipients.find(staff => staff.id === recipientId)
  const selectionAuthorized = !!chosenRecipient && selected.every(cue => chosenRecipient.cues.includes(cue))

  const load = useCallback(async (options = false) => {
    if (!active.current || mutating.current || document.hidden) return
    const request = ++generation.current
    try {
      const result = await supabase.rpc("classroom_handoff_workspace", { p_org: organization, p_user: user, p_options: options })
      if (!active.current || request !== generation.current) return
      const incoming = result.data as Workspace | null
      if (result.error || !incoming || incoming.organizationId !== organization || incoming.userId !== user
        || !Number.isSafeInteger(incoming.pending) || incoming.pending < 0 || !Array.isArray(incoming.rows) || !Array.isArray(incoming.choices)) throw new Error("Unable to verify handoffs")
      // No popup contains child or staff record details. Fresh unread receipts
      // surface a nonmodal notification, leaving keyboard focus unchanged.
      const pending = incoming.rows.filter(row => row.incoming_pending)
      const newReceipt = pending.some(row => !known.current.has(row.id))
      known.current = new Set(pending.map(row => row.id))
      setData(previous => ({ ...incoming, choices: options ? incoming.choices : previous?.choices ?? [] }))
      setFailed(false)
      if (uncertainOperation.current && incoming.rows.some(row => row.outgoing && row.id === publishOperation.current)) {
        uncertainOperation.current = false; publishOperation.current = null; publishSourceToken.current = null; setUncertain(false); setSelected([]); setRecipientId(""); setNotice("Handoff receipt confirmed in recent history.")
      }
      if (!incoming.pending || panel.current?.open) setToast(false)
      else if (newReceipt) setToast(true)
    } catch {
      if (active.current && request === generation.current) {
        setData(null); setPreview(null); setFailed(true); setToast(false)
      }
    }
  }, [organization, user])

  useEffect(() => {
    active.current = true
    const refresh = () => { if (!document.hidden) void load(panel.current?.open === true) }
    const timer = window.setInterval(refresh, 15000)
    // A lock, signout, or scope change invalidates all previously-read details.
    const device = (event: Event) => {
      if ((event as CustomEvent<string>).detail === "unlocked") { active.current = true; refresh() }
      else { active.current = false; generation.current++; setData(null); setPreview(null); setToast(false); panel.current?.close() }
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session || session.user.id !== user) {
        active.current = false; generation.current++; setData(null); setPreview(null); setToast(false); panel.current?.close()
      }
    })
    const initial = window.setTimeout(refresh, 0)
    window.addEventListener("focus", refresh)
    window.addEventListener("rejoyce:capabilities-changed", refresh)
    window.addEventListener("rejoyce:device-state", device)
    document.addEventListener("visibilitychange", refresh)
    const dialog = panel.current, counter = generation
    return () => {
      active.current = false; counter.current++; dialog?.close(); window.clearTimeout(initial); window.clearInterval(timer)
      subscription.unsubscribe(); window.removeEventListener("focus", refresh); window.removeEventListener("rejoyce:capabilities-changed", refresh)
      window.removeEventListener("rejoyce:device-state", device); document.removeEventListener("visibilitychange", refresh)
    }
  }, [load, user])

  useEffect(() => {
    if (!sourceSnapshots || !includeSources || uncertain || !selectionAuthorized || !classId || !recipientId || selectionKey === "[]") return
    let current = true, serial = 0
    const refresh = () => {
      if (!active.current || mutating.current || !panel.current?.open || document.hidden) return
      const request = ++serial
      setPreviewError(false)
      void Promise.resolve(supabase.rpc("preview_classroom_handoff_sources", {
        p_org: organization, p_user: user, p_class: classId, p_recipient: recipientId, p_cues: JSON.parse(selectionKey),
      })).then(result => {
        if (!current || request !== serial || !active.current) return
        const value = result.data as SourcePreview | null
        if (result.error || !value || value.organizationId !== organization || value.userId !== user ||
          value.classId !== classId || value.recipientId !== recipientId || !Array.isArray(value.cues) ||
          JSON.stringify([...value.cues].sort()) !== selectionKey || !Array.isArray(value.items) || !/^[0-9a-f]{64}$/.test(value.token)) {
          setPreview(null); setPreviewError(true)
        } else setPreview(value)
      }).catch(() => { if (current && request === serial && active.current) { setPreview(null); setPreviewError(true) } })
    }
    const timer = window.setTimeout(refresh, 80)
    const interval = window.setInterval(refresh, 15000)
    return () => { current = false; window.clearTimeout(timer); window.clearInterval(interval) }
  }, [sourceSnapshots, includeSources, uncertain, selectionAuthorized, classId, recipientId, selectionKey, organization, user, previewRevision])

  // Closing the dialog or dismissing a toast never acknowledges a receipt.
  function open() {
    const dialog = panel.current
    if (!active.current || !dialog || dialog.open) return
    const focused = document.activeElement
    opener.current = focused instanceof HTMLElement && focused !== document.body ? focused : null
    setToast(false); assignments.recheck(); setNotice(""); setData(null); setPreview(null)
    dialog.showModal(); setPanelOpen(true); heading.current?.focus({ preventScroll: true }); void load(true)
  }

  // My Day can open the same verified panel rather than creating another inbox.
  useEffect(() => {
    const openFromMyDay = () => open()
    window.addEventListener("rejoyce:open-handoffs", openFromMyDay)
    return () => window.removeEventListener("rejoyce:open-handoffs", openFromMyDay)
  })

  function resetSelection() { publishOperation.current = null; publishSourceToken.current = null; setPreview(null); setPreviewError(false); setNotice(""); setSelected([]) }
  async function publish() {
    if (mutating.current || !data?.canWrite || !chosenRecipient || !chosenClass || !selected.length || selected.some(cue => !chosenRecipient.cues.includes(cue))) return
    if (!uncertain && sourceSnapshots && includeSources && !previewValid) return
    const operation = publishOperation.current ?? crypto.randomUUID()
    if (!publishOperation.current) publishSourceToken.current = sourceSnapshots && includeSources ? preview?.token ?? null : null
    publishOperation.current = operation
    const token = publishSourceToken.current
    mutating.current = true; const request = ++generation.current; setBusy(true); setNotice("")
    try {
      const result = await supabase.rpc(token ? "publish_classroom_handoff_with_sources" : "publish_classroom_handoff", {
        p_org: organization, p_user: user, p_id: operation, p_class: classId, p_recipient: recipientId, p_cues: selected,
        ...(token ? { p_token: token } : {}),
      })
      if (!active.current || request !== generation.current) return
      if (result.error?.code === "22023" && result.error.message === "Handoff source preview changed; refresh and review") {
        publishOperation.current = null; publishSourceToken.current = null; uncertainOperation.current = false; setUncertain(false)
        setPreview(null); setPreviewRevision(value => value + 1)
        setNotice("Shared source items changed. Review the refreshed preview before sending.")
        return
      }
      if (result.error || result.data?.id !== operation) throw new Error("Unconfirmed publish")
      setNotice("Handoff sent. The recipient still needs to acknowledge it.")
      setSelected([]); setRecipientId(""); publishOperation.current = null; publishSourceToken.current = null; setPreview(null); uncertainOperation.current = false; setUncertain(false)
    } catch { if (active.current && request === generation.current) { uncertainOperation.current = true; setUncertain(true); setNotice("Handoff not confirmed. Retry the same selection to check for a receipt. Do not send another copy before checking recent handoffs.") } }
    finally { mutating.current = false; if (active.current) { setBusy(false); void load(true) } }
  }
  async function acknowledge(row: Row) {
    if (mutating.current || !data?.canWrite || !row.incoming_pending) return
    mutating.current = true; const request = ++generation.current; setBusy(true); setNotice("")
    try {
      const result = await supabase.rpc("acknowledge_classroom_handoff", {
        p_org: organization, p_user: user, p_id: row.id, p_published_at: row.published_at,
      })
      if (!active.current || request !== generation.current) return
      if (result.error || result.data?.id !== row.id || !result.data?.acknowledged_at) throw new Error("Unconfirmed receipt")
      setNotice("Handoff acknowledged. The underlying work still needs to be reviewed or completed.")
    } catch { if (active.current && request === generation.current) setNotice("Acknowledgment was not confirmed. Reload the handoff and try again.") }
    finally { mutating.current = false; if (active.current) { setBusy(false); void load(true) } }
  }
  function closeForNavigation() { navigating.current = true; panel.current?.close() }

  const composer = !!data && data.choices.length > 0 && <details className="rj-card p-3 space-y-2">
            <summary className="font-semibold cursor-pointer min-h-11 flex items-center">Send a classroom handoff</summary>
            <fieldset className="space-y-3" disabled={busy || !data.canWrite || !data.timezone}>
              <div><label htmlFor={classroomInput} className="block">Classroom</label><select id={classroomInput} className="rj-input" disabled={uncertain} value={classId} onChange={e => { setClassId(e.target.value); setRecipientId(""); resetSelection() }}>
                <option value="">Choose a classroom</option>{data.choices.map(c => <option key={c.id} value={c.id}>{c.name} · {c.branch_name}</option>)}
              </select></div>
              <div><label htmlFor={recipientInput} className="block">Incoming staff</label><select id={recipientInput} className="rj-input" disabled={!chosenClass || uncertain} value={recipientId} onChange={e => { setRecipientId(e.target.value); resetSelection() }}>
                <option value="">Choose incoming staff</option>{chosenClass?.recipients.map(staff => <option key={staff.id} value={staff.id}>{staff.name}</option>)}
              </select></div>
              <fieldset className="space-y-2" disabled={!chosenRecipient || uncertain}><legend className="font-medium">Follow-ups to review</legend>
                {chosenRecipient?.cues.map(cue => <label key={cue} className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={selected.includes(cue)} onChange={e => { publishOperation.current = null; publishSourceToken.current = null; setPreview(null); setPreviewError(false); setSelected(current => e.target.checked ? [...current, cue] : current.filter(value => value !== cue)) }} />{cues[cue].caption}</label>)}
              </fieldset>
              {sourceSnapshots && selectionAuthorized && selected.length > 0 && <div className="rounded-xl border border-[var(--rj-border)] p-3 space-y-2">
                <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={includeSources} disabled={uncertain}
                  onChange={e => { setIncludeSources(e.target.checked); setPreview(null); setPreviewError(false); publishOperation.current = null; publishSourceToken.current = null }} />Include shared pending source items</label>
                {includeSources && !uncertain && <>
                  <div className="flex items-center gap-1"><p className="text-xs">Today’s linked tasks/meals only; no child or attendance records copied.</p><ContextTooltip label="About shared pending source items">Up to 20 per type.</ContextTooltip></div>
                  {previewError ? <p role="alert">Source items could not be verified. <button type="button" className="rj-button rj-button-secondary" onClick={() => { setPreviewError(false); setPreviewRevision(value => value + 1) }}>Retry preview</button></p>
                    : !previewValid ? <p role="status">Checking shared source items…</p> : <>
                      {selected.includes("tasks") && !preview?.taskSourcesAvailable && <p className="text-xs">Specific class task links are not supported in this workspace. The task review cue still applies.</p>}
                      {!preview?.items.length && <p>No eligible pending source items found. This is not proof all work is complete.</p>}
                      {(preview?.moreTasks || preview?.moreMeals) && <p>Additional eligible items exist; review the source workspace for the rest.</p>}
                      <ul className="space-y-1">{preview?.items.map(source => <li key={source.kind+source.id} className="text-sm break-words"><strong>{sourceHeading(source)}</strong> · {sourceState(source)}</li>)}</ul>
                    </>}
                </>}
              </div>}
              <p className="text-xs">Review cues and verified links only. No reassignment, completion, attendance/meal changes or filing. Do not duplicate source records.</p>
              <button type="button" className="rj-button rj-button-primary" disabled={!selectionAuthorized || !selected.length || (!uncertain && sourceSnapshots && includeSources && !previewValid)} onClick={() => void publish()}>{uncertain ? "Retry same handoff" : "Send handoff"}</button>
              {uncertain && <button type="button" className="rj-button rj-button-secondary" onClick={() => { uncertainOperation.current = false; setUncertain(false); resetSelection(); setRecipientId(""); setNotice("Draft cleared. If the earlier send was received, it remains in recent history.") }}>Clear draft after checking history</button>}
            </fieldset>
            {!data.timezone && <p>Set the organization reporting timezone before sending.</p>}
          </details>
  const renderReceipt = (row: Row) => <li key={row.id} className="space-y-2 rounded-2xl border border-[var(--rj-border)] bg-[var(--rj-surface-muted)] p-3">
            <h4 className="font-semibold break-words">{row.class_name} · {row.branch_name}</h4>
            <p className="text-sm break-words">{row.sender_name} → {row.recipient_name}</p>
            <p className="text-xs"><ContextTooltip text={"Sent "+new Date(row.published_at).toLocaleDateString(undefined,{timeZone:row.timezone})} label={"Sent "+new Date(row.published_at).toLocaleDateString(undefined,{timeZone:row.timezone})+" · time"}>{tooltipTimestamp(row.published_at,row.timezone)}</ContextTooltip></p>
            <p className="font-semibold text-sm">{row.acknowledged_at ? <ContextTooltip text="Acknowledged" label="Acknowledged · handoff time">{tooltipTimestamp(row.acknowledged_at,row.timezone)}</ContextTooltip> : "Awaiting acknowledgment"}</p>
            {row.incoming_pending && <button type="button" className="rj-button rj-button-primary" disabled={busy || !data?.canWrite} onClick={() => void acknowledge(row)}>Acknowledge receipt</button>}
            <p className="text-xs">Acknowledgment = receipt only, not completion.</p>
            <ul className="space-y-2">{row.cues.filter(cue => Object.hasOwn(cues, cue)).map(cue => <li key={cue}>
              <div className="flex flex-wrap items-center gap-1"><p className="font-medium text-sm">{cues[cue].caption}</p><ContextTooltip label={"About "+cue+" handoff"}>{cue==="tasks"?"Assignments and completion unchanged.":cue==="attendance"?"No attendance filed or corrected.":"No meal outcome or claim recorded."}</ContextTooltip></div>{cue==="attendance"&&<p className="text-xs">Missing checkout ≠ verified presence or absence.</p>}
              <Link className="rj-button rj-button-secondary mt-1" href={cues[cue].href} onNavigate={closeForNavigation}>Open {cue === "tasks" ? "tasks" : cue === "attendance" ? "attendance" : "meals"}</Link>
            </li>)}</ul>
            {row.sourceSnapshot && <section className="space-y-2 border-t border-[var(--rj-border)] pt-2">
              <p className="font-medium text-sm">{row.sourceCapturedAt?<ContextTooltip text="Specific source items at publication" label="Specific source items at publication · capture time">{tooltipTimestamp(row.sourceCapturedAt,row.timezone)}</ContextTooltip>:"Specific source items at publication"}</p>
              <p className="text-xs">Publication snapshot, not current completion or a complete shift.</p><ContextTooltip label="About linked source access">Only currently authorized links appear.</ContextTooltip>
              {row.sourceLinksUnavailable ? <p role="status" className="text-xs">Specific links could not be verified. Review the source workspace directly.</p>
                : !row.sources?.length && <p className="text-xs">No specific source links are available to you.</p>}
              <ul className="space-y-2">{row.sources?.map(source => {
                const href = sourceHref(source, row.class_id)
                const focus = source.kind === "task" ? taskFocusToken(source.id) : mealFocusToken(source.id)
                return <li key={source.kind+source.id} className="text-sm rounded-lg border border-[var(--rj-border)] p-2 break-words">
                  <p className="font-medium">{sourceHeading(source)}</p><p className="text-xs">{sourceState(source)} · {source.day}</p>
                  {href && focus && <DeepFocusLink className="rj-button rj-button-secondary mt-1" href={href} focus={focus} onNavigate={closeForNavigation}>Open linked {source.kind === "task" ? "task" : "meal service"}</DeepFocusLink>}
                </li>
              })}</ul>
            </section>}
          </li>

  const badgeCount = (data?.pending ?? 0) + assignments.unread.length
  return <>
    <span id={assignmentDescription} className="sr-only">{assignments.unread.length > 0 ? `${assignments.unread.length} task alerts to review` : ""}</span>
    <button ref={bell} type="button" title={showAssignments ? "Classroom handoffs and task assignments" : "Classroom handoffs"} aria-label={data?.pending ? `Classroom handoffs: ${data.pending} awaiting acknowledgment` : "Classroom handoffs"} aria-describedby={assignments.unread.length ? assignmentDescription : undefined}
      aria-haspopup="dialog" aria-controls={id} className={`${styles.entry} ${handoffStyles.bell} relative grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2`} onClick={open}>
      <Bell aria-hidden="true" size={19} />
      {badgeCount > 0 && <span aria-hidden="true" className={handoffStyles.badge}>{badgeCount > 99 ? "99+" : badgeCount}</span>}
    </button>
    {toast && !!data?.pending && <div className={`${styles.menu} ${handoffStyles.toast}`}>
      <div className="flex items-start justify-between gap-2">
        <p role="status" className="font-semibold">A classroom handoff is waiting for you.</p>
        <button type="button" aria-label="Dismiss handoff notification" className={`${styles.dismiss} grid size-11 shrink-0 place-items-center rounded-full`} onClick={() => setToast(false)}><X aria-hidden="true" size={18} /></button>
      </div>
      <p className="text-sm">Review it now or reopen Classroom handoffs from the bell.</p>
      <button type="button" className="rj-button rj-button-primary mt-2" onClick={open}>Review handoffs</button>
    </div>}
    {!(toast && data?.pending) && assignments.toast && assignments.unread.length > 0 && !panelOpen && <div className={`${styles.menu} ${handoffStyles.toast}`}>
      <div className="flex items-start justify-between gap-2">
        <p role="status" className="font-semibold">Assigned work is ready for you.</p>
        <button type="button" aria-label="Dismiss task notification" className={`${styles.dismiss} grid size-11 shrink-0 place-items-center rounded-full`} onClick={assignments.dismiss}><X aria-hidden="true" size={18} /></button>
      </div>
      <p className="text-sm">Review today’s personal tasks from the notification bell.</p>
      <button type="button" className="rj-button rj-button-primary mt-2" onClick={open}>Review assigned work</button>
    </div>}
    <dialog ref={panel} id={id} aria-labelledby={title} className={`${styles.panel} ${handoffStyles.panel}`} data-workspace-popup
      onClose={() => {
        if (panel.current?.open) return
        setPanelOpen(false); assignments.dismiss()
        if (!navigating.current && active.current && !document.hidden) {
          const target = opener.current
          if (target?.isConnected && target.getClientRects().length && !target.closest("[inert], [hidden], [aria-hidden=true]") && !target.matches(":disabled")) target.focus({ preventScroll: true })
          else bell.current?.focus({ preventScroll: true })
        }
        opener.current = null; navigating.current = false
      }}>
      <header className={`${styles.banner} rj-workspace-wash`}>
        <div className="min-w-0"><div className="flex items-center gap-1"><h2 ref={heading} id={title} tabIndex={-1} className="rj-heading-2">Classroom handoffs</h2><ContextTooltip label="About classroom handoffs">Dismissed alerts remain here.</ContextTooltip></div>
          <p className="text-sm">Receipt ≠ task completion.</p>
        </div>
        <button type="button" aria-label="Close handoffs" className={`${styles.dismiss} grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2`} onClick={() => panel.current?.close()}><X aria-hidden="true" size={19} /></button>
      </header>
      <div className={`${styles.body} space-y-4`}>
        {!data && !failed && <p role="status">Checking handoffs…</p>}
        {failed && <div role="alert" className="space-y-2"><p>Handoff access or connection could not be verified.</p><button className="rj-button rj-button-secondary" onClick={() => void load(true)}>Try again</button></div>}
        <p aria-live="polite" className="text-sm">{notice}</p>
        {data && <>
          <p className="font-semibold">{data.pending} awaiting your acknowledgment</p>
          {!data.canWrite && <p>Editing is currently unavailable. You can review authorized receipts but cannot send or acknowledge them.</p>}
          {data.pending > 0 && <><h3 className="rj-heading-3">Incoming handoffs</h3>
            <ul className="space-y-3">{data.rows.filter(row => row.incoming_pending).map(renderReceipt)}</ul></>}
        </>}
        {panelOpen && assignments.enabled && <section aria-label="Task assignment alerts" className="space-y-2">
          <div className="flex items-center gap-1"><h3 className="rj-heading-3">Assigned work today</h3><ContextTooltip label="About task alerts">Personal pending tasks only. Review status stays in this tab.</ContextTooltip></div>
          {assignments.failed ? <p role="alert">Task alerts could not be verified. <button type="button" className="rj-button rj-button-secondary" onClick={assignments.recheck}>Retry task alerts</button></p> : !assignments.data ? <p role="status">Checking task alerts…</p> : <>
            <p className="text-sm">{assignments.unread.length} to review · {assignments.data.items.length} pending{assignments.data.partial ? " in checked pages" : ""} · {assignments.data.date}</p>
            {assignments.data.partial && <Link className="rj-button rj-button-secondary" href={"/tasks?date=" + assignments.data.date + "&queue=attention"} onNavigate={closeForNavigation}>More tasks may be available</Link>}
            {!assignments.data.items.length && <p className="text-sm">No personal pending tasks found in this view.</p>}
            <ul className="space-y-2">{[...assignments.data.items].sort((a,b)=>Number(assignments.reviewed.has(a.key))-Number(assignments.reviewed.has(b.key))).map(item => <li key={item.key} className="rj-card space-y-2 p-2 break-words">
              <p className="font-medium">{item.title}</p>
              <p className="text-xs">{assignments.reviewed.has(item.key) ? "Reviewed on this tab" : "Needs review"}</p>
              <div className="flex flex-wrap gap-2">
                <DeepFocusLink className="rj-button rj-button-secondary" href={item.href} focus={item.focus} onNavigate={closeForNavigation}>Open assigned task</DeepFocusLink>
                {!assignments.reviewed.has(item.key) && <button type="button" className="rj-button rj-button-secondary" onClick={()=>assignments.markReviewed(item.key)}>Mark reviewed</button>}
              </div>
            </li>)}</ul>
          </>}
        </section>}
        {data && <>
          {composer}
          <h3 className="rj-heading-3">Recent handoffs</h3>
          {!data.rows.length && <p>No handoffs are available in your current classroom access.</p>}
          {data.rows.length === 100 && <p className="text-xs">Showing up to 100 authorized receipts, with your unacknowledged receipts first.</p>}
          <ul className="space-y-3">{data.rows.filter(row => !row.incoming_pending).map(renderReceipt)}</ul>
        </>}
      </div>
      <footer className={`${styles.footer} justify-end`}><button type="button" className="rj-button rj-button-secondary" onClick={() => panel.current?.close()}>Close</button></footer>
    </dialog>
  </>
}
