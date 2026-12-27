"use client"

import Link from "next/link"
import { ContextTooltip } from "@/components/ContextHelp"
import { ChevronDown, ChevronRight, ChevronUp, Clock3, History as HistoryIcon, Pencil, Plus, RefreshCw, Settings2, UserRound, Users } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { supabase } from "@/lib/supabase"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import type { EffectiveCapabilities } from "@/lib/effective-capabilities"
import { isDemoEnvironment } from "@/lib/demo-environment"

type Site = { id: string; version: number; label: string; reported_capacity: number | null; active: boolean }
type Observation = { id: string; version: number; room_version: number; site_version: number; observed_at: string; recorded_at: string; timezone: string; children_count: number | null; supervising_count: number | null; reason: string | null; actor_name: string }
type Room = Site & { site_id: string; site_version: number; site_label: string; site_active: boolean; branch_id: string; branch_name: string; class_id: string | null; class_name: string | null; mapping_active: boolean; latest: Observation | null }
type Choice = { id: string; name: string; branch_id?: string }
type History = Observation & { room_label: string; site_label: string; room_capacity: number | null; site_capacity: number | null; branch_name: string; class_name: string | null }
type Workspace = { organizationId: string; userId: string; asOf: string; timezone: string | null; canWrite: boolean; sites: Site[]; rooms: Room[]; branches: Choice[]; classes: Choice[]; history: History[]; historyHasMore: boolean; room: string | null; page: number }
type RosterKind = "children" | "staff"
type RosterSelection = { room: Room; kind: RosterKind }
type RosterResult = { status: "available" | "unlinked" | "inactive_mapping"; className: string | null; members: { id: string; name: string; role?: string }[]; truncated: boolean; asOf: string }
type Kind = "site" | "room" | "observation" | "correction"
type Form = { kind: Kind; id: string; version: number; label: string; capacity: string; active: boolean; site: string; siteVersion: number; branch: string; classroom: string; room: string; roomVersion: number; children: string; supervising: string; reason: string; confirmed: boolean; observedAt?: string; observedTimezone?: string }
const empty = (kind: Kind): Form => ({ kind, id: crypto.randomUUID(), version: 0, label: "", capacity: "", active: true, site: "", siteVersion: 0, branch: "", classroom: "", room: "", roomVersion: 0, children: "", supervising: "", reason: "", confirmed: false })
const count = (value: string) => value === "" ? null : /^\d{1,5}$/.test(value) && Number(value) <= 10000 ? Number(value) : NaN
const display = (value: number | null) => value === null ? "Unknown" : String(value)
const instant = (value: string, timezone?: string | null) => {
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long", timeZone: timezone || "UTC" }).format(new Date(value)) }
  catch { return value }
}
const civilDate = (value: string, timezone: string) => {
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: timezone }).format(new Date(value)) }
  catch { return value }
}
const earlierDay = (observedAt: string, asOf: string, timezone: string) => {
  try {
    const day = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: timezone })
    return day.format(new Date(observedAt)) !== day.format(new Date(asOf))
  } catch { return false }
}
const field = "mt-1 block min-h-11 w-full min-w-0 rounded border p-2"
const compactButton = "rj-button rj-button-action"
const tile = "min-w-0 rounded-[var(--rj-radius-md)] border border-[var(--rj-border)] bg-[var(--workspace-glass)] px-3 py-2 shadow-[inset_0_1px_var(--rj-glass-edge)]"
function ObservationFacts({observation,compact=false,select,roomLabel}: {observation: Observation | null; compact?: boolean; select?: (kind: RosterKind,trigger: HTMLButtonElement) => void; roomLabel?: string}) {
  const facts = [
    { kind: "children" as const, value: observation?.children_count, label: "Children", list: "assigned students", Icon: Users },
    { kind: "staff" as const, value: observation?.supervising_count, label: "Supervising staff", list: "assigned staff", Icon: UserRound },
  ]
  return <dl className="grid grid-cols-2 gap-2">{facts.map(({ kind,value,label,list,Icon }) =>
    <div key={kind} className={`${tile} relative ${select ? "transition-colors motion-reduce:transition-none hover:border-[var(--rj-teal-700)]" : ""}`}>
      <dt className={`flex items-center gap-1 text-xs font-semibold text-[var(--rj-text-secondary)] ${select ? "pr-3" : ""}`}><Icon size={15} aria-hidden="true" className="shrink-0" />{label}</dt>
      <dd className={`${compact || value === null ? "text-xl" : "text-3xl"} font-bold tabular-nums leading-tight`}>{observation ? display(value ?? null) : "—"}
        {select && <button type="button" className="absolute inset-0 rounded-[var(--rj-radius-md)] text-[var(--rj-text-primary)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--rj-teal-700)]" aria-label={`View ${list} for ${roomLabel}`} aria-haspopup="dialog" onClick={event => select(kind,event.currentTarget)}><ChevronRight size={15} className="absolute right-2 top-2.5" aria-hidden="true" /></button>}
      </dd>
    </div>
  )}</dl>
}
function CoverageRosterDialog({ selection, caps, close }: { selection: RosterSelection; caps: EffectiveCapabilities; close: () => void }) {
  const { room, kind } = selection
  const dialog = useRef<HTMLDialogElement>(null), heading = useRef<HTMLHeadingElement>(null)
  const [result, setResult] = useState<RosterResult | null>(null), [error,setError] = useState("")
  const [retry,setRetry] = useState(0)
  const students = kind === "children", label = students ? "Assigned students" : "Assigned staff"
  const observed = room.latest ? (students ? room.latest.children_count : room.latest.supervising_count) : null
  useEffect(() => {
    const node = dialog.current
    if (node && !node.open) { node.showModal(); heading.current?.focus({ preventScroll: true }) }
    return () => { if (node?.open) node.close() }
  }, [])
  useEffect(() => {
    let cancelled = false
    async function read() {
      try {
        const { data, error } = await supabase.rpc("coverage_assigned_roster", { p_org: caps.organizationId, p_user: caps.userId, p_room: room.id, p_room_version: room.version, p_site_version: room.site_version, p_class: room.class_id, p_kind: kind })
        if (cancelled) return
        const exact = data?.organizationId === caps.organizationId && data?.userId === caps.userId && data?.roomId === room.id && data?.roomVersion === room.version &&
          data?.siteVersion === room.site_version && data?.classId === room.class_id && data?.kind === kind &&
          ["available","unlinked","inactive_mapping"].includes(data?.status) && typeof data?.asOf === "string" &&
          Array.isArray(data?.members) && data.members.length <= (students ? 200 : 30) &&
          data.members.every((member: Record<string, unknown>) => typeof member.id === "string" && typeof member.name === "string" &&
            (students ? Object.keys(member).every(key => ["id","name"].includes(key)) : typeof member.role === "string" && ["teacher","educator","therapist","assistant","aide","caregiver","staff"].includes(member.role) && Object.keys(member).every(key => ["id","name","role"].includes(key)))) &&
          typeof data?.truncated === "boolean" && (data.status === "available" ? typeof data.className === "string" : data.members.length === 0 && data.className === null)
        if (error || !exact) { setResult(null); setError(error?.code === "40001" ? "Room mapping changed. Close this list and refresh the board." : "Assigned roster unavailable. Access may have changed.") }
        else setResult({ status: data.status, className: data.className, members: data.members, truncated: data.truncated, asOf: data.asOf })
      } catch {
        if (!cancelled) { setResult(null); setError("Unable to load assigned roster. Retry or refresh the board.") }
      }
    }
    void read()
    return () => { cancelled = true }
  }, [caps.organizationId,caps.userId,room.id,room.version,room.site_version,room.class_id,kind,students,retry])
  return <dialog ref={dialog} aria-labelledby="coverage-roster-title" aria-describedby="coverage-roster-note" className="fixed inset-0 m-auto w-[calc(100%-1.5rem)] max-w-lg max-h-[85dvh] overflow-y-auto rounded-[var(--rj-radius-lg)] border border-[var(--rj-border)] bg-[var(--rj-surface)] p-0 text-[var(--rj-text-primary)] shadow-lg backdrop:bg-black/40" onCancel={event => { event.preventDefault(); close() }}>
    <div className="space-y-3 p-4 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h2 id="coverage-roster-title" className="rj-heading-2 break-words" ref={heading} tabIndex={-1}>{label}</h2><p className="text-sm break-words">{room.label}</p></div><button type="button" className={`${compactButton} rj-button-secondary`} onClick={close}>Close</button></header>
      <div className="rounded-[var(--rj-radius-md)] border border-[var(--rj-border)] bg-[var(--workspace-glass)] p-3">
        <div className="text-xs font-semibold text-[var(--rj-text-secondary)]">{room.latest ? <ContextTooltip label={`Last observed ${students ? "children" : "supervising staff"} count time`} text={`Last observed ${students ? "children" : "supervising staff"} count`}>{`${instant(room.latest.observed_at,room.latest.timezone)} · ${room.latest.timezone}. This is a historical manual count, not current presence.`}</ContextTooltip> : `Last observed ${students ? "children" : "supervising staff"} count`}</div>
        <p className="text-2xl font-bold">{room.latest ? display(observed) : "Not recorded"}</p>
        {room.latest && ((result && earlierDay(room.latest.observed_at,result.asOf,room.latest.timezone)) || room.latest.room_version !== room.version || room.latest.site_version !== room.site_version) && <div className="flex flex-wrap gap-2 text-xs font-semibold">{result && earlierDay(room.latest.observed_at,result.asOf,room.latest.timezone) && <span>Earlier day</span>}{(room.latest.room_version !== room.version || room.latest.site_version !== room.site_version) && <span>Earlier configuration</span>}</div>}
      </div>
      <div className="flex items-center gap-1"><p id="coverage-roster-note" className="text-sm font-semibold">{students ? "Assigned only · not confirmed attendance" : "Assigned only · not confirmed supervision or eligibility"}</p><ContextTooltip label="About assigned roster counts">{students ? "Active members of the linked class, not the identities of people in the recorded count. Assignment does not confirm attendance; the numbers may differ." : "Active members of the linked class, not the identities of people in the recorded count. Assignment does not confirm direct supervision or eligibility; the numbers may differ."}</ContextTooltip></div>
      {!result && !error && <p role="status" className="text-sm">Loading assigned roster…</p>}
      {error && <div role="alert" className="space-y-2"><p>{error}</p><button type="button" className={`${compactButton} rj-button-secondary`} onClick={() => { setError(""); setResult(null); setRetry(n=>n+1) }}>Retry roster</button></div>}
      {result?.status === "unlinked" && <p className="text-sm font-semibold">Roster unavailable: no class linked to this room. Edit the room to link a class.</p>}
      {result?.status === "inactive_mapping" && <p className="text-sm font-semibold">Roster unavailable: the room, site, branch or class mapping needs review.</p>}
      {result?.status === "available" && <section aria-label={label} className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="rj-heading-3 break-words">{result.className}</h3><span className="rounded-full border border-[var(--rj-border)] px-2 py-1 text-xs font-semibold"><ContextTooltip label={`${result.members.length}${result.truncated ? "+" : ""} assigned; roster check time`} text={`${result.members.length}${result.truncated ? "+" : ""} assigned`}>{`Roster checked ${instant(result.asOf,caps.reportingTimezone)} · ${caps.reportingTimezone || "UTC"}.`}</ContextTooltip></span></div>
        {result.members.length === 0 ? <p className="text-sm">No active {students ? "students" : "staff"} assigned to this class.</p> : <ul className="divide-y divide-[var(--rj-border)] rounded-[var(--rj-radius-md)] border border-[var(--rj-border)]">{result.members.map(member => <li key={member.id} className="flex items-center gap-2 px-3 py-2.5 break-words"><span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--rj-surface-muted)]"><UserRound size={17}/></span><div className="min-w-0"><p className="font-semibold">{member.name}</p>{member.role && <p className="text-xs capitalize text-[var(--rj-text-secondary)]">{member.role}</p>}</div></li>)}</ul>}
        {result.truncated && <p className="text-xs">Only the first {result.members.length} active assignments are shown.</p>}
      </section>}
    </div>
  </dialog>
}
function revealHeading(heading: HTMLElement | null) {
  heading?.focus({ preventScroll: true })
  heading?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" })
}

export default function CoverageWorkspace() {
  const { data: caps, loading, error: accessError } = useEffectiveCapabilities()
  if (isDemoEnvironment) return <section className="rj-card p-5"><h1 className="rj-heading-2">Room coverage</h1><p>This owner pilot is not available in the public practice environment. It will not create temporary guest coverage records.</p><Link href="/reports">Back to reports</Link></section>
  if (loading) return <p role="status">Checking coverage access…</p>
  if (!caps?.owner || !caps.reports) return <section className="rj-card p-5"><h1 className="rj-heading-2">Room coverage</h1><p>{accessError || "An authorized center owner is required for this initial pilot."}</p><Link href="/reports">Back to reports</Link></section>
  return <CoverageOwnerWorkspace key={JSON.stringify(caps)} caps={caps} />
}
function CoverageOwnerWorkspace({ caps }: { caps: EffectiveCapabilities }) {
  const [loaded, setData] = useState<Workspace | null>(null)
  const [roomId, setRoomId] = useState<string | null>(null), [page, setPage] = useState(0)
  const [form, setForm] = useState<Form | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  const [roster, setRoster] = useState<RosterSelection | null>(null)
  const rosterReturn = useRef<HTMLElement | null>(null)
  const generation = useRef(0), attempt = useRef<{ key: string; op: string } | null>(null)
  const data = loaded?.room === roomId && loaded.page === page ? loaded : null
  const formHeading = useRef<HTMLHeadingElement>(null), historyHeading = useRef<HTMLHeadingElement>(null)
  const nextHistoryFocus = useRef(false), returnHistoryFocus = useRef<string | null>(null), formReturnFocus = useRef<HTMLElement | null>(null)
  const load = useCallback(async (selected = roomId, historyPage = page) => {
    const request = ++generation.current
    setData(null); setBusy(true); setError("")
    const result = await supabase.rpc("coverage_workspace", { p_org: caps.organizationId, p_user: caps.userId, p_room: selected, p_page: historyPage })
    if (request !== generation.current) return
    if (result.error || result.data?.organizationId !== caps.organizationId || result.data?.userId !== caps.userId || result.data?.room !== selected || result.data?.page !== historyPage ||
        !Array.isArray(result.data?.rooms) || !Array.isArray(result.data?.sites) || !Array.isArray(result.data?.history)) setError(result.error?.message || "Coverage access changed. Reload.")
    else setData(result.data as Workspace)
    setBusy(false)
  }, [caps, roomId, page])
  useEffect(() => {
    const counter = generation
    const timer = window.setTimeout(() => void load(), 0)
    const lock = (event: Event) => {
      if ((event as CustomEvent<string>).detail === "unlocked") void load()
      else { counter.current++; setData(null); setForm(null); attempt.current = null; formReturnFocus.current = null; nextHistoryFocus.current = false; returnHistoryFocus.current = null; setBusy(false); setNotice(""); setError(""); setManageOpen(false); setRoster(null); rosterReturn.current = null }
    }
    window.addEventListener("rejoyce:device-state", lock)
    return () => { clearTimeout(timer); counter.current++; window.removeEventListener("rejoyce:device-state", lock) }
  }, [load])
  const formId = form?.id
  useEffect(() => {
    if (!formId) return
    revealHeading(formHeading.current)
  }, [formId])
  useEffect(() => {
    if (!data) return
    if (roomId && nextHistoryFocus.current) { nextHistoryFocus.current = false; revealHeading(historyHeading.current) }
    else if (!roomId && returnHistoryFocus.current) {
      const id = returnHistoryFocus.current
      returnHistoryFocus.current = null
      document.getElementById(`coverage-history-${id}`)?.focus()
    }
  }, [data, roomId])
  const begin = (value: Form) => { formReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setForm(value); attempt.current = null; setError(""); setNotice("") }
  const cancelForm = () => { setForm(null); attempt.current = null; setError(""); formReturnFocus.current?.focus(); formReturnFocus.current = null }
  const editSite = (site: Site) => begin({ ...empty("site"), id: site.id, version: site.version, label: site.label, capacity: site.reported_capacity?.toString() ?? "", active: site.active })
  const editRoom = (room: Room) => begin({ ...empty("room"), id: room.id, version: room.version, label: room.label, capacity: room.reported_capacity?.toString() ?? "", active: room.active, site: room.site_id, siteVersion: room.site_version, branch: room.branch_id, classroom: room.class_id || "" })
  const set = (patch: Partial<Form>) => setForm(current => current ? { ...current, ...patch } : current)
  const choose = (id: string | null) => {
    if (id === roomId && id) { revealHeading(historyHeading.current); return }
    if (id) nextHistoryFocus.current = true
    else if (roomId) returnHistoryFocus.current = roomId
    setForm(null); attempt.current = null; setRoomId(id); setPage(0); setNotice("")
  }
  const writable = !!data?.canWrite && caps.canWrite
  const save = async () => {
    if (!form || !data || !caps || !writable || busy) return
    const capacity = count(form.capacity), children = count(form.children), supervising = count(form.supervising)
    if ([capacity, children, supervising].some(Number.isNaN)) { setError("Enter a whole number from 0 to 10000, or leave unknown."); return }
    let payload: object
    if (form.kind === "site") payload = { label: form.label.trim(), capacity, active: form.active }
    else if (form.kind === "room") payload = { label: form.label.trim(), capacity, active: form.active, site: form.site, siteVersion: form.siteVersion, branch: form.branch, class: form.classroom || null }
    else if (form.kind === "observation") payload = { room: form.room, roomVersion: form.roomVersion, siteVersion: form.siteVersion, children, supervising, confirmed: form.confirmed }
    else payload = { children, supervising, confirmed: form.confirmed, reason: form.reason }
    const request = ++generation.current
    const key = JSON.stringify([caps.organizationId, caps.userId, form.kind, form.id, form.version, payload])
    if (attempt.current?.key !== key) attempt.current = { key, op: crypto.randomUUID() }
    setBusy(true); setError(""); setNotice("")
    const result = await supabase.rpc("coverage_save", { p_org: caps.organizationId, p_user: caps.userId, p_op: attempt.current.op, p_kind: form.kind, p_id: form.id, p_expected: form.version, p_payload: payload })
    if (request !== generation.current) return
    if (result.error || result.data?.organizationId !== caps.organizationId || result.data?.userId !== caps.userId || result.data?.id !== form.id || result.data?.version !== form.version + 1) {
      if (result.error?.code === "42501") { setData(null); setForm(null); attempt.current = null }
      else if (form.kind === "observation") set({ confirmed: false })
      setError(result.error?.message || "Save not confirmed. For a new observation, re-confirm the counts are still current before retrying."); setBusy(false); return
    }
    setForm(null); attempt.current = null; setNotice("Saved. History preserved.")
    await load()
  }
  const openRoster = (selectedRoom: Room, kind: RosterKind, trigger: HTMLButtonElement) => {
    rosterReturn.current = trigger
    setRoster({ room: selectedRoom, kind })
  }
  const closeRoster = () => {
    const prior = rosterReturn.current
    rosterReturn.current = null
    setRoster(null)
    window.requestAnimationFrame(() => { if (prior?.isConnected) prior.focus({ preventScroll: true }) })
  }
  const room = data?.rooms.find(item => item.id === roomId)
  const hasActiveSite = data?.sites.some(site => site.active)
  const orderedRooms = data ? [...data.rooms].sort((a,b) => Number(b.active && b.site_active && b.mapping_active) - Number(a.active && a.site_active && a.mapping_active) || a.label.localeCompare(b.label)) : []
  return <div className="mx-auto max-w-5xl space-y-3 min-w-0">
    <header className="rj-workspace-banner space-y-1 !p-3 sm:!p-4">
      <div className="flex flex-wrap justify-between items-center gap-2"><div><Link href="/reports" className="underline text-xs">Back to reports</Link><div className="flex items-center gap-1"><h1 className="rj-heading-2">Room coverage</h1><ContextTooltip label="About room coverage">Physically count children and directly supervising staff; do not copy a roster, schedule or attendance total. Eligibility is not verified, counts are not combined across rooms, and no licensing or subsidy report is submitted.</ContextTooltip></div></div>
        <div className="flex items-center gap-1"><button className={`${compactButton} rj-button-secondary !px-3`} aria-label="Refresh" disabled={busy} onClick={() => { setForm(null); attempt.current = null; setNotice(""); void load() }}><RefreshCw size={16} aria-hidden="true" /><span className="hidden sm:inline">Refresh</span></button><ContextTooltip label="Last board refresh" symbol={<Clock3 size={17} />}>{data ? `Records loaded ${instant(data.asOf, data.timezone)} · ${data.timezone || "UTC display; reporting timezone not configured"}.` : "No coverage snapshot loaded."}</ContextTooltip></div>
      </div>
      <p className="text-sm font-semibold">Manually recorded counts · not live presence or a licensing ratio</p>
    </header>
    {error && !form && <p role="alert" className="rj-card p-3 break-words">{error}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {!data && busy && <p role="status" className="text-sm p-2">Loading recorded counts…</p>}
    {!data && !busy && !error && <p role="status">No coverage snapshot loaded.</p>}
    {roster && data && <CoverageRosterDialog key={`${roster.room.id}:${roster.kind}`} selection={roster} caps={caps} close={closeRoster} />}
    {data && <>
      {!writable && <p role="status" className="text-sm">Read-only access. Previous observations remain available.</p>}
      {form && <form aria-label="Coverage entry" className="rj-card p-4 space-y-3" onSubmit={event => { event.preventDefault(); void save() }}>
        <h2 className="rj-heading-3 scroll-mt-24" ref={formHeading} tabIndex={-1}>{form.kind === "site" ? "Physical site details" : form.kind === "room" ? "Physical room details" : form.kind === "observation" ? `Record count · ${form.label}` : "Correct original count"}</h2>
        {error && <p role="alert" className="break-words">{error}</p>}
        <fieldset disabled={busy || !writable} className="space-y-3 min-w-0">
          {form.kind === "site" || form.kind === "room" ? <>
            <label className="block text-sm font-semibold">Name<input className={field} value={form.label} maxLength={100} required onChange={event => set({ label: event.target.value })} /></label>
            <label className="block">Reported capacity (blank = unknown)<input className={field} inputMode="numeric" value={form.capacity} onChange={event => set({ capacity: event.target.value })} /></label>
            {form.kind === "room" && <>
              <label className="block">Physical site<select className={field} required disabled={form.version > 0} value={form.site} onChange={event => set({ site: event.target.value, siteVersion: data.sites.find(site => site.id === event.target.value)?.version ?? 0 })}><option value="">Select a site</option>{data.sites.filter(site => site.active || site.id === form.site).map(site => <option key={site.id} value={site.id}>{site.label}</option>)}</select></label>
              <label className="block">Organizational branch<select className={field} required disabled={form.version > 0} value={form.branch} onChange={event => set({ branch: event.target.value, classroom: "" })}><option value="">Select a branch</option>{data.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}{form.branch && !data.branches.some(b => b.id === form.branch) && <option value={form.branch}>Previously mapped branch</option>}</select></label>
              <label className="block">Optional linked class<select className={field} value={form.classroom} onChange={event => set({ classroom: event.target.value })}><option value="">No class linked</option>{data.classes.filter(c => c.branch_id === form.branch).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}{form.classroom && !data.classes.some(c => c.id === form.classroom && c.branch_id === form.branch) && <option value={form.classroom}>Previously mapped class</option>}</select></label>
              {(data.branches.length === 101 || data.classes.length === 101) && <p>Directory choices are bounded. An unlisted mapping cannot be selected here.</p>}
            </>}
            <label className="flex gap-2 items-start"><input type="checkbox" checked={form.active} onChange={event => set({ active: event.target.checked })} /> Active (uncheck to retire; does not confirm departure).</label>
          </> : <>
            <p className="text-sm">{form.kind === "observation" ? "Count children and staff directly supervising now. No estimates or scheduled counts." : "Correct the original instant, not today's count."}</p>
            {form.kind === "correction" && form.observedAt && <p className="text-xs font-semibold">Original observation: {instant(form.observedAt, form.observedTimezone)} · {form.observedTimezone}</p>}
            <div className="grid grid-cols-2 gap-3"><label className="block min-w-0 text-sm font-semibold">Children<input className={field} inputMode="numeric" value={form.children} placeholder="Unknown" onChange={event => set({ children: event.target.value })} /></label>
            <label className="block min-w-0 text-sm font-semibold">Supervising staff<input className={field} inputMode="numeric" value={form.supervising} placeholder="Unknown" onChange={event => set({ supervising: event.target.value })} /></label></div>
            <div className="flex items-center gap-1"><p className="text-xs text-[var(--rj-text-secondary)]">Blank = unknown. Enter 0 only when actually counted as zero.</p><ContextTooltip label="About recording count time">The server records the save time. An observation is a single instant, not a continuous monitoring record.</ContextTooltip></div>
            {form.kind === "correction" && <label className="block">Correction reason<select required className={field} value={form.reason} onChange={event => set({ reason: event.target.value })}><option value="">Select reason</option><option value="count_entry_error">Incorrect count entry</option><option value="unknown_status_error">Incorrect unknown status</option></select></label>}
            <label className="flex gap-2 items-start"><input type="checkbox" required checked={form.confirmed} onChange={event => set({ confirmed: event.target.checked })} /> I confirm the observed counts or unknown values.</label>
          </>}
          <div className="flex flex-wrap gap-2"><button className={`${compactButton} rj-button-primary`}>{busy ? "Saving…" : "Save record"}</button><button className={`${compactButton} rj-button-secondary`} type="button" onClick={cancelForm}>Cancel</button></div>
        </fieldset>
      </form>}

      <section aria-label="Room coverage board" className="space-y-2">
        {orderedRooms.length > 0 && <div className="flex items-center gap-1 text-xs text-[var(--rj-text-secondary)]"><span>Unknown ≠ 0</span><ContextTooltip label="About count tiles">Unknown is a recorded unknown value; a dash means no observation. Select a count tile for active linked class assignments, not who was observed.</ContextTooltip></div>}
        {orderedRooms.length === 0 ? <div className="rj-card p-4 space-y-2">
          <div className="flex items-center gap-1"><h2 className="rj-heading-3">{!hasActiveSite ? "Start with a physical site" : "Add your first room"}</h2><ContextTooltip label="About room setup">{!hasActiveSite ? "Create a site, then add rooms to record counts." : "Choose a site and branch, then start recording counts."}</ContextTooltip></div>
          <p className="text-xs text-[var(--rj-text-secondary)]">{data.sites.length === 0 ? "No sites configured." : "No rooms configured. No counts inferred."}</p>
          <button className={`${compactButton} rj-button-primary`} disabled={!writable || busy} onClick={() => begin(empty(hasActiveSite ? "room" : "site"))}><Plus size={16} aria-hidden="true" />{hasActiveSite ? "Add physical room" : "Add physical site"}</button>
        </div> : <div className="grid min-w-0 gap-3 md:grid-cols-2">
          {orderedRooms.map(item => {
            const available = item.active && item.site_active && item.mapping_active
            const earlier = !!item.latest && (item.latest.room_version !== item.version || item.latest.site_version !== item.site_version)
            const previousDay = !!item.latest && earlierDay(item.latest.observed_at, data.asOf, item.latest.timezone)
            return <article className="rj-card min-w-0 space-y-2 p-3 sm:p-4" key={item.id}>
              <div className="min-w-0"><h2 className="rj-heading-3 break-words">{item.label}</h2><p className="text-xs text-[var(--rj-text-secondary)] break-words">{item.site_label} · {item.branch_name}{item.class_name ? ` · ${item.class_name}` : ""}</p></div>
              <ObservationFacts observation={item.latest} select={(kind,trigger) => openRoster(item,kind,trigger)} roomLabel={item.label} />
              {item.latest ? <div className="flex flex-wrap items-center gap-1.5 text-xs min-w-0"><Clock3 size={15} className="shrink-0" aria-hidden="true" /><span className="font-semibold"><ContextTooltip label={`Last recorded time for ${item.label}`} text="Last recorded">{`${instant(item.latest.observed_at,item.latest.timezone)} · ${item.latest.timezone}. Historical observation, not current presence.${previousDay ? " Earlier day: different civil date in the original timezone." : ""}${earlier ? " Earlier configuration: site/room revised later." : ""}`}</ContextTooltip></span>{previousDay && <span className="rounded-full border border-[var(--rj-border)] px-2 py-0.5 font-semibold">Earlier day</span>}{earlier && <span className="rounded-full border border-[var(--rj-border)] px-2 py-0.5 font-semibold">Earlier configuration</span>}</div> : <p className="text-xs font-semibold">No observation recorded</p>}
              {!available && <p className="text-xs font-semibold">Retired or mapping needs review. No new counts.</p>}
              {!data.timezone && <p className="text-xs">Configure the reporting timezone before recording.</p>}
              <div className="flex flex-wrap gap-2">
                <button className={`${compactButton} rj-button-primary grow`} disabled={!writable || busy || !data.timezone || !available} onClick={() => begin({ ...empty("observation"), room: item.id, roomVersion: item.version, siteVersion: item.site_version, label: item.label })}><Plus size={16} aria-hidden="true" />Record count</button>
                <button id={`coverage-history-${item.id}`} className={`${compactButton} rj-button-secondary !px-2.5`} aria-expanded={roomId === item.id} aria-controls={roomId === item.id ? "coverage-history" : undefined} disabled={busy} onClick={() => choose(item.id)}><HistoryIcon size={15} aria-hidden="true" />History</button>
                <button className={`${compactButton} rj-button-secondary !px-2.5`} disabled={!writable || busy} onClick={() => editRoom(item)}><Pencil size={14} aria-hidden="true" />Edit</button>
              </div>
            </article>
          })}
        </div>}
      </section>
      {room && <section id="coverage-history" className="rj-card p-3 sm:p-4 space-y-3" aria-label="Room observation history">
        <div className="flex flex-wrap justify-between items-center gap-2"><h2 className="rj-heading-3 scroll-mt-24 break-words" ref={historyHeading} tabIndex={-1}>History · {room.label}</h2><button className={`${compactButton} rj-button-secondary`} onClick={() => choose(null)} disabled={busy}>Close history</button></div>
        <div className="text-xs text-[var(--rj-text-secondary)]"><ContextTooltip label={`Page ${page + 1} history details`} text={`Page ${page + 1}`}>Up to 30 revisions. Originals and corrections are preserved; not a continuous timeline.</ContextTooltip></div>
        {room.latest && <button type="button" className={`${compactButton} rj-button-secondary`} disabled={!writable || busy} onClick={() => begin({ ...empty("correction"), id: room.latest!.id, version: room.latest!.version, children: room.latest!.children_count?.toString() ?? "", supervising: room.latest!.supervising_count?.toString() ?? "", observedAt: room.latest!.observed_at, observedTimezone: room.latest!.timezone })}>Correct latest observation</button>}
        {data.history.length === 0 && <p className="text-sm">No history recorded.</p>}
        {data.history.map(item => <article key={`${item.id}-${item.version}`} className="rounded-[var(--rj-radius-md)] border border-[var(--rj-border)] p-2.5 space-y-2">
          <div className="flex flex-wrap justify-between items-baseline gap-1"><p className="text-sm font-semibold">{item.version === 1 ? "Original" : `Correction: ${item.reason?.replaceAll("_", " ")}`}</p><span className="text-xs">Revision {item.version}</span></div>
          <div className="text-xs"><ContextTooltip label={`Observed ${civilDate(item.observed_at,item.timezone)} · revision ${item.version} exact time`} text={`Observed ${civilDate(item.observed_at,item.timezone)}`}>{`${instant(item.observed_at,item.timezone)} · ${item.timezone}.`}</ContextTooltip></div>
          <ObservationFacts observation={item} compact />
          <details className="text-xs"><summary className="cursor-pointer py-2 font-semibold">Record details</summary><div className="space-y-1 break-words"><p>{item.room_label} · {item.site_label} · {item.branch_name}{item.class_name ? ` · ${item.class_name}` : ""}</p><p>Captured room capacity: {display(item.room_capacity)} · site capacity: {display(item.site_capacity)}</p><div><ContextTooltip label={`Recorded by ${item.actor_name} · revision ${item.version} time`} text={`Recorded by ${item.actor_name}`}>{`${instant(item.recorded_at,item.timezone)} · ${item.timezone}.`}</ContextTooltip></div></div></details>
        </article>)}
        <div className="flex flex-wrap gap-2"><button className={`${compactButton} rj-button-secondary`} disabled={busy || page === 0} onClick={() => { nextHistoryFocus.current = true; setPage(n => n - 1) }}>Previous page</button><button className={`${compactButton} rj-button-secondary`} disabled={busy || !data.historyHasMore} onClick={() => { nextHistoryFocus.current = true; setPage(n => n + 1) }}>Next page</button></div>
      </section>}
      <section className="rj-card p-3" aria-label="Manage sites and rooms">
        <button type="button" className="rj-button rj-button-action w-full !justify-between !bg-transparent !px-1 text-left" aria-expanded={manageOpen} aria-controls="coverage-manage" onClick={() => setManageOpen(open => !open)}>
          <span className="flex min-w-0 items-center gap-2"><Settings2 size={18} aria-hidden="true" /> <span>Manage sites &amp; rooms <span className="block text-xs font-normal text-[var(--rj-text-secondary)]">{data.sites.length} {data.sites.length === 1 ? "site" : "sites"} · {data.rooms.length} {data.rooms.length === 1 ? "room" : "rooms"}</span></span></span>{manageOpen ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
        </button>
        <div id="coverage-manage" hidden={!manageOpen} className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-1"><h2 className="rj-heading-3">Physical sites</h2><ContextTooltip label="About physical sites">Separate each physical facility. Capacity is owner-reported, not a verified permit limit. A branch is a grouping, not a licensed site.</ContextTooltip></div><button className={`${compactButton} rj-button-secondary`} disabled={!writable || busy} onClick={() => begin(empty("site"))}>Add physical site</button></div>
          <p className="text-xs">Do not enter permit numbers, personal information or documents.</p>
          {data.sites.length === 0 && <p className="text-sm">No sites configured.</p>}
          {data.sites.map(site => <div key={site.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rj-border)] pt-2"><div className="min-w-0 break-words"><strong>{site.label}</strong><div className="text-xs"><ContextTooltip label={`Reported capacity: ${display(site.reported_capacity)} for ${site.label}`} text={`Reported capacity: ${display(site.reported_capacity)}`}>{`Site version ${site.version}. Owner-reported, not a verified permit limit.`}</ContextTooltip>{site.active ? "" : " · retired"}</div></div><button className={`${compactButton} rj-button-secondary`} disabled={!writable || busy} onClick={() => editSite(site)}>Edit site</button></div>)}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rj-border)] pt-3"><div className="flex items-center gap-1"><h2 className="rj-heading-3">Physical rooms</h2><ContextTooltip label="About physical rooms">Map a room to its physical site and branch. A linked class is an administrative association only. Retiring or remapping does not confirm departure.</ContextTooltip></div><button className={`${compactButton} rj-button-secondary`} disabled={!writable || busy || !hasActiveSite} onClick={() => begin(empty("room"))}>Add physical room</button></div>
          {data.rooms.length === 0 && <p className="text-sm">No rooms configured.</p>}
          {data.rooms.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rj-border)] pt-2"><div className="min-w-0 break-words"><strong>{item.label}</strong><p className="text-xs">{item.site_label} · {item.branch_name}{item.class_name ? ` · ${item.class_name}` : ""}</p><div className="text-xs"><ContextTooltip label={`Reported capacity: ${display(item.reported_capacity)} for ${item.label}`} text={`Reported capacity: ${display(item.reported_capacity)}`}>{`Room version ${item.version}. Owner-reported, not a verified permit limit.`}</ContextTooltip>{!item.active || !item.site_active || !item.mapping_active ? " · Retired or mapping needs review" : ""}</div></div><button className={`${compactButton} rj-button-secondary`} disabled={!writable || busy} onClick={() => editRoom(item)}>Edit room</button></div>)}
        </div>
      </section>

    </>}
  </div>
}
