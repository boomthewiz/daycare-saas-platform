"use client"

import Link from "next/link"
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
type Kind = "site" | "room" | "observation" | "correction"
type Form = { kind: Kind; id: string; version: number; label: string; capacity: string; active: boolean; site: string; siteVersion: number; branch: string; classroom: string; room: string; roomVersion: number; children: string; supervising: string; reason: string; confirmed: boolean }
const empty = (kind: Kind): Form => ({ kind, id: crypto.randomUUID(), version: 0, label: "", capacity: "", active: true, site: "", siteVersion: 0, branch: "", classroom: "", room: "", roomVersion: 0, children: "", supervising: "", reason: "", confirmed: false })
const count = (value: string) => value === "" ? null : /^\d{1,5}$/.test(value) && Number(value) <= 10000 ? Number(value) : NaN
const display = (value: number | null) => value === null ? "Unknown" : String(value)
const instant = (value: string, timezone?: string | null) => {
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long", timeZone: timezone || "UTC" }).format(new Date(value)) }
  catch { return value }
}
const field = "mt-1 block min-h-11 w-full min-w-0 rounded border p-2"
function observationFacts(o: Observation) {
  return <dl className="grid grid-cols-2 gap-2"><div><dt className="text-xs">Children observed</dt><dd className="text-lg font-semibold">{display(o.children_count)}</dd></div><div><dt className="text-xs">Directly supervising staff observed</dt><dd className="text-lg font-semibold">{display(o.supervising_count)}</dd></div></dl>
}

export default function CoverageWorkspace() {
  const { data: caps, loading, error: accessError } = useEffectiveCapabilities()
  if (isDemoEnvironment) return <section className="rj-card p-5"><h1 className="rj-heading-1">Room coverage observations</h1><p>This owner pilot is not available in the public practice environment. It will not create temporary guest coverage records.</p><Link href="/reports">Back to reports</Link></section>
  if (loading) return <p role="status">Checking coverage access…</p>
  if (!caps?.owner || !caps.reports) return <section className="rj-card p-5"><h1 className="rj-heading-1">Room coverage observations</h1><p>{accessError || "An authorized center owner is required for this initial pilot."}</p><Link href="/reports">Back to reports</Link></section>
  return <CoverageOwnerWorkspace key={JSON.stringify(caps)} caps={caps} />
}
function CoverageOwnerWorkspace({ caps }: { caps: EffectiveCapabilities }) {
  const [loaded, setData] = useState<Workspace | null>(null)
  const [roomId, setRoomId] = useState<string | null>(null), [page, setPage] = useState(0)
  const [form, setForm] = useState<Form | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const generation = useRef(0), attempt = useRef<{ key: string; op: string } | null>(null)
  const data = loaded?.room === roomId && loaded.page === page ? loaded : null
  const formHeading = useRef<HTMLHeadingElement>(null)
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
      else { counter.current++; setData(null); setForm(null); attempt.current = null; setBusy(false); setNotice(""); setError("") }
    }
    window.addEventListener("rejoyce:device-state", lock)
    return () => { clearTimeout(timer); counter.current++; window.removeEventListener("rejoyce:device-state", lock) }
  }, [load])
  const formId = form?.id
  useEffect(() => {
    if (!formId) return
    const heading = formHeading.current
    heading?.focus({ preventScroll: true })
    heading?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" })
  }, [formId])
  const begin = (value: Form) => { setForm(value); attempt.current = null; setError(""); setNotice("") }
  const editSite = (site: Site) => begin({ ...empty("site"), id: site.id, version: site.version, label: site.label, capacity: site.reported_capacity?.toString() ?? "", active: site.active })
  const editRoom = (room: Room) => begin({ ...empty("room"), id: room.id, version: room.version, label: room.label, capacity: room.reported_capacity?.toString() ?? "", active: room.active, site: room.site_id, siteVersion: room.site_version, branch: room.branch_id, classroom: room.class_id || "" })
  const set = (patch: Partial<Form>) => setForm(current => current ? { ...current, ...patch } : current)
  const choose = (id: string) => { setForm(null); attempt.current = null; setRoomId(id); setPage(0); setNotice("") }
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
    setForm(null); attempt.current = null; setNotice("Saved with server-recorded time. Previous records are preserved.")
    await load()
  }
  const room = data?.rooms.find(item => item.id === roomId)
  return <div className="mx-auto max-w-5xl space-y-4 min-w-0">
    <header className="rj-workspace-banner space-y-2"><Link href="/reports" className="underline text-sm">Back to reports</Link><h1 className="rj-heading-1">Room coverage observations</h1><p>Owner pilot · manually recorded room counts, not continuous monitoring or a licensing ratio assessment.</p></header>
    <section className="rj-card p-4 space-y-2"><p><strong>Manual observation only.</strong> Physically count children and directly supervising staff at the room. Do not copy the roster, staff schedule or attendance totals. Unknown is not zero.</p><p className="text-sm">Staff eligibility is not verified. No counts are combined across rooms, no ratio is calculated, and no licensing or subsidy report is submitted. Capacity is owner-reported, not a verified permit limit. A branch is a grouping, not a licensed site.</p><p className="text-sm">{data ? `Records loaded ${instant(data.asOf, data.timezone)} · ${data.timezone || "UTC display; reporting timezone not configured"}` : "No coverage snapshot loaded."}</p><button className="rj-button rj-button-secondary" disabled={busy} onClick={() => { setForm(null); attempt.current = null; void load() }}>Reload observations</button></section>
    {error && !form && <p role="alert" className="rj-card p-3 break-words">{error}</p>}{notice && <p role="status">{notice}</p>}
    {data && <>
      {!writable && <p role="status">Read-only access. Previous observations remain available.</p>}
      <section className="rj-card p-4 space-y-3"><h2 className="rj-heading-2">Physical sites</h2><p className="text-sm">Create a separate site for each physical facility. Do not enter permit numbers, personal information or documents.</p>
        <button className="rj-button rj-button-primary" disabled={!writable || busy} onClick={() => begin(empty("site"))}>Add physical site</button>
        {data.sites.length === 0 && <p>No sites configured.</p>}
        {data.sites.map(site => <div key={site.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2"><div className="min-w-0 break-words"><strong>{site.label}</strong><p className="text-sm">Reported capacity: {display(site.reported_capacity)} · version {site.version}{site.active ? "" : " · retired"}</p></div><button className="rj-button rj-button-secondary" disabled={!writable || busy} onClick={() => editSite(site)}>Edit site</button></div>)}
      </section>
      <section className="rj-card p-4 space-y-3"><h2 className="rj-heading-2">Physical rooms</h2><p className="text-sm">Map a room explicitly to its physical site and branch. An optional reusable class is an administrative association only.</p>
        <button className="rj-button rj-button-primary" disabled={!writable || busy || !data.sites.some(site => site.active)} onClick={() => begin(empty("room"))}>Add physical room</button>
        {data.rooms.length === 0 && <p>No rooms configured. No room headcount can be inferred.</p>}
        <div className="grid gap-3 md:grid-cols-2">{data.rooms.map(item => <article className="rj-card min-w-0 space-y-2 p-3" key={item.id}><h3 className="font-semibold break-words">{item.label}</h3><p className="text-sm break-words">{item.site_label} · {item.branch_name}{item.class_name ? ` · linked class: ${item.class_name}` : ""}</p><p className="text-sm">Reported room capacity: {display(item.reported_capacity)} · version {item.version}</p>
          {!item.active || !item.site_active || !item.mapping_active ? <p className="text-sm font-semibold">Retired or mapping needs review. No new observation.</p> : null}
          {item.latest ? <div className="space-y-2"><p className="text-sm font-semibold">Last recorded observation, not current presence</p>{observationFacts(item.latest)}<p className="text-xs">{instant(item.latest.observed_at, item.latest.timezone)} · {item.latest.timezone}{item.latest.room_version !== item.version || item.latest.site_version !== item.site_version ? " · earlier configuration" : ""}</p></div> : <p className="text-sm">No observation recorded. Children and staff: unknown.</p>}
          <div className="flex flex-wrap gap-2"><button className="rj-button rj-button-secondary" disabled={busy} onClick={() => choose(item.id)}>Observation history</button>
            <button className="rj-button rj-button-secondary" disabled={!writable || busy} onClick={() => editRoom(item)}>Edit room</button>
            <button className="rj-button rj-button-primary" disabled={!writable || busy || !data.timezone || !item.active || !item.site_active || !item.mapping_active} onClick={() => begin({ ...empty("observation"), room: item.id, roomVersion: item.version, siteVersion: item.site_version, label: item.label })}>Record now</button></div>
          {!data.timezone && <p className="text-xs">Configure the reporting timezone before recording.</p>}
        </article>)}</div>
      </section>
      {form && <form aria-label="Coverage entry" className="rj-card p-4 space-y-3" onSubmit={event => { event.preventDefault(); void save() }}>
        <h2 className="rj-heading-2 scroll-mt-24" ref={formHeading} tabIndex={-1}>{form.kind === "site" ? "Physical site details" : form.kind === "room" ? "Physical room details" : form.kind === "observation" ? `Record observation · ${form.label}` : "Correct the original observation"}</h2>
        {error && <p role="alert" className="break-words">{error}</p>}
        <fieldset disabled={busy || !writable} className="space-y-3 min-w-0">
          {form.kind === "site" || form.kind === "room" ? <>
            <label className="block">Name<input className={field} value={form.label} maxLength={100} required onChange={event => set({ label: event.target.value })} /></label>
            <label className="block">Reported capacity (leave blank if unknown)<input className={field} inputMode="numeric" value={form.capacity} onChange={event => set({ capacity: event.target.value })} /></label>
            {form.kind === "room" && <>
              <label className="block">Physical site<select className={field} required disabled={form.version > 0} value={form.site} onChange={event => set({ site: event.target.value, siteVersion: data.sites.find(site => site.id === event.target.value)?.version ?? 0 })}><option value="">Select a site</option>{data.sites.filter(site => site.active || site.id === form.site).map(site => <option key={site.id} value={site.id}>{site.label}</option>)}</select></label>
              <label className="block">Organizational branch<select className={field} required disabled={form.version > 0} value={form.branch} onChange={event => set({ branch: event.target.value, classroom: "" })}><option value="">Select a branch</option>{data.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}{form.branch && !data.branches.some(b => b.id === form.branch) && <option value={form.branch}>Previously mapped branch</option>}</select></label>
              <label className="block">Optional linked class<select className={field} value={form.classroom} onChange={event => set({ classroom: event.target.value })}><option value="">No class linked</option>{data.classes.filter(c => c.branch_id === form.branch).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}{form.classroom && !data.classes.some(c => c.id === form.classroom && c.branch_id === form.branch) && <option value={form.classroom}>Previously mapped class</option>}</select></label>
              {(data.branches.length === 101 || data.classes.length === 101) && <p>Directory choices are bounded. An unlisted mapping cannot be selected here.</p>}
            </>}
            <label className="flex gap-2 items-start"><input type="checkbox" checked={form.active} onChange={event => set({ active: event.target.checked })} /> Active configuration (uncheck to retire; not evidence of departure).</label>
          </> : <>
            <p className="text-sm">{form.kind === "observation" ? "Count people physically present now. Save time is recorded by the server. Do not enter estimated or scheduled counts." : "Correct a count entry from that original instant; do not enter today's count into an earlier observation."}</p>
            <label className="block">Children observed (blank = unknown)<input className={field} inputMode="numeric" value={form.children} onChange={event => set({ children: event.target.value })} /></label>
            <label className="block">Directly supervising staff observed (blank = unknown)<input className={field} inputMode="numeric" value={form.supervising} onChange={event => set({ supervising: event.target.value })} /></label>
            {form.kind === "correction" && <label className="block">Correction reason<select required className={field} value={form.reason} onChange={event => set({ reason: event.target.value })}><option value="">Select reason</option><option value="count_entry_error">Incorrect count entry</option><option value="unknown_status_error">Incorrect unknown status</option></select></label>}
            <label className="flex gap-2 items-start"><input type="checkbox" required checked={form.confirmed} onChange={event => set({ confirmed: event.target.checked })} /> I confirm these manually observed counts or explicitly unknown values.</label>
          </>}
          <div className="flex flex-wrap gap-2"><button className="rj-button rj-button-primary">{busy ? "Saving…" : "Save record"}</button><button className="rj-button rj-button-secondary" type="button" onClick={() => { setForm(null); attempt.current = null }}>Cancel</button></div>
        </fieldset>
      </form>}
      {room && <section className="rj-card p-4 space-y-3" aria-label="Room observation history"><h2 className="rj-heading-2 break-words">Observation history · {room.label}</h2><p className="text-sm">Page {page + 1} · 30 revision records per page. Each page is freshly checked; originals and corrections remain separate. Not a continuous timeline.</p>
        {room.latest && <button className="rj-button rj-button-secondary" disabled={!writable || busy} onClick={() => begin({ ...empty("correction"), id: room.latest!.id, version: room.latest!.version, children: room.latest!.children_count?.toString() ?? "", supervising: room.latest!.supervising_count?.toString() ?? "" })}>Correct latest observation</button>}
        {data.history.length === 0 && <p>No history recorded.</p>}
        {data.history.map(item => <article key={`${item.id}-${item.version}`} className="border-t pt-3 space-y-2"><p className="font-semibold break-words">{item.room_label} · {item.site_label}</p><p className="text-sm">Original observation {instant(item.observed_at, item.timezone)} · {item.timezone}</p>{observationFacts(item)}<p className="text-sm">Captured room capacity: {display(item.room_capacity)} · site capacity: {display(item.site_capacity)}</p><p className="text-xs break-words">{item.version === 1 ? "Original" : `Correction: ${item.reason?.replaceAll("_", " ")}`} · revision {item.version} · recorded {instant(item.recorded_at, item.timezone)} by {item.actor_name}</p></article>)}
        <div className="flex flex-wrap gap-2"><button className="rj-button rj-button-secondary" disabled={busy || page === 0} onClick={() => setPage(n => n - 1)}>Previous page</button><button className="rj-button rj-button-secondary" disabled={busy || !data.historyHasMore} onClick={() => setPage(n => n + 1)}>Next page</button></div>
      </section>}
    </>}
  </div>
}
