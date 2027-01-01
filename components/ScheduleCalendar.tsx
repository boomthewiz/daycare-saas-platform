"use client"

import { ContextTooltip } from "@/components/ContextHelp"

import { deepFocusHref } from "@/lib/deep-focus"
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from "react"
import "@/styles/calendar.css"
import { useSchedulingTimezone } from "@/components/SchedulingTimezoneProvider"
import { civilDate, dayBoundary, nextCivilDate, addCivilMinutes, zonedCivil } from "@/lib/scheduling-timezone"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { useServiceModel } from "@/components/ServiceModelProvider"
import { matchesFocus, modelDefaults, scheduleKind, scheduleLabel, type CalendarFocus, type SchedulingKind } from "@/lib/schedule-intent"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight, LoaderCircle, Plus, RefreshCw, X, CalendarDays, ArrowUpRight } from "lucide-react"
import { usePortal } from "@/components/PortalProvider"
import { useBranches } from "@/components/BranchProvider"
import { useOrganizationWriteAccess } from "@/components/SubscriptionWriteControls"
import { supabase } from "@/lib/supabase"
import { addDays, localDate, parseLocalDate, placeEvents, weekStart } from "@/lib/calendar"
import { readCalendarSessions, type CalendarSession } from "@/lib/calendar-data"
import { isTransientWorkspaceRead, workspaceReadError } from "@/lib/background-workspace-read"

function subscribeMobile(callback: () => void) {
  const media = window.matchMedia("(max-width: 639px)")
  media.addEventListener("change", callback)
  return () => media.removeEventListener("change", callback)
}
const dateLabel = (date: Date) => date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
const timeLabel = (date: Date) => date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
const clientName = (session: CalendarSession) => session.activity_title || session.clients?.preferred_name || session.clients?.first_name || "Assigned client"
const terminalStatuses = ["canceled", "client_absent", "provider_absent", "no_show"]
const eventStatus = (event: CalendarSession) => event.status.replaceAll("_", " ")
const eventTone = (event: CalendarSession) => event.status === "completed" ? "complete" : terminalStatuses.includes(event.status) ? "inactive" : "active"
const eventKind = (event: CalendarSession) => scheduleKind(event) || "other"
const noSessions:CalendarSession[]=[]
type CalendarSnapshot={scope:string;rows:CalendarSession[]}
type CalendarReadState={scope:string;loading:boolean;error:string;stale:boolean}

export default function ScheduleCalendar({ page = "calendar" }: { page?: "calendar" | "staff" }) {
  const staffView = page === "staff"
  const [assignedStaff, setAssignedStaff] = useState("")
  const { t } = usePortal()
  const {data:caps}=useEffectiveCapabilities()
  const {data:clock,error:clockError,refresh:refreshClock}=useSchedulingTimezone()
  const timezone=clock?.timezone||""
  const zonedTime=(instant:string)=>new Date(instant).toLocaleTimeString(undefined,{timeZone:timezone,hour:"numeric",minute:"2-digit",timeZoneName:"shortOffset"})
  const { data: account, error: accountError, refresh: refreshAccount } = useServiceModel()
  const [returnTarget, setReturnTarget] = useState<{ date: string; event: string } | null>(null)
  const [preference, setPreference] = useState<{scope:string;focus:CalendarFocus}|null>(null)
  const [draft, setDraft] = useState<{scope:string;params:string}|null>(null)
  const router = useRouter()
  const branch = useBranches()
  const { allowed } = useOrganizationWriteAccess()
  const mobile = useSyncExternalStore(subscribeMobile, () => window.matchMedia("(max-width: 639px)").matches, () => false)
  const accountScope = account ? `${account.organizationId}:${account.userId}` : ""
  const defaults = modelDefaults(caps?.clinical ? account?.model || "unconfirmed" : "daycare")
  const chosenFocus = preference?.scope === accountScope ? preference.focus : staffView || returnTarget ? "all" : defaults.focus
  const focus = !caps?.clinical && chosenFocus === "sessions" ? "activities" : chosenFocus
  const setFocus = (value: CalendarFocus) => setPreference({scope:accountScope,focus:value})
  const [selection, setSelection] = useState<{ day: number; first: number; last: number } | null>(null)
  const suppressClick = useRef(false)
  const [mode, setMode] = useState<"auto" | "day" | "week" | "range" | "agenda">("auto")
  const [now, setNow] = useState(() => new Date().toISOString())
  const [eventSelection, setEventSelection] = useState<{ id: string; scope: string } | null>(null)
  const detailsDialog = useRef<HTMLDialogElement>(null)
  const calendarRoot = useRef<HTMLElement>(null)
  const returned = useRef("")
  const dateStrip = useRef<HTMLDivElement>(null)
  const [anchor, setAnchor] = useState(() => localDate(new Date()))
  const [rangeEnd, setRangeEnd] = useState(() => localDate(addDays(new Date(), 6)))
  const [snapshot,setSnapshot]=useState<CalendarSnapshot|null>(null)
  const lastSnapshot=useRef<CalendarSnapshot|null>(null)
  const readGeneration=useRef(0)
  const [readState,setReadState]=useState<CalendarReadState>({scope:"",loading:true,error:"",stale:false})
  const [permissions,setPermissions]=useState<{scope:string;allowed:boolean;error:string}|null>(null)
  const [types,setTypes]=useState<{scope:string;names:Record<string,string>}|null>(null)
  const [locked,setLocked]=useState(false)
  const [revision, setRevision] = useState(0)
  const [activeSlot, setActiveSlot] = useState({ day: 0, slot: 18 })
  const scroller = useRef<HTMLDivElement>(null)
  const view = mode === "agenda" ? (mobile ? "day" : "week") : mode === "auto" ? (defaults.day || mobile ? "day" : "week") : mode
  const selectedDate = parseLocalDate(anchor)
  const selectedEnd = parseLocalDate(rangeEnd)
  const start = selectedDate ? (view === "week" ? weekStart(selectedDate) : selectedDate) : null
  const last = start ? (view === "range" ? selectedEnd : addDays(start, view === "week" ? 6 : 0)) : null
  const dayCount = start && last ? Math.round((Date.UTC(last.getFullYear(), last.getMonth(), last.getDate()) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86400000) + 1 : 0
  const rangeError = !start || !last || dayCount < 1 || dayCount > 31 ? "Choose a valid date range of 1–31 days." : ""
  const startKey = start ? localDate(start) : ""
  const endKey = last ? localDate(addDays(last, 1)) : ""
  const days = useMemo(() => !rangeError && startKey ? Array.from({ length: dayCount }, (_, index) => addDays(parseLocalDate(startKey)!, index)) : [], [rangeError, startKey, dayCount])
  const orgId=caps?.organizationId,userId=caps?.userId
  const identityReady=!!caps&&!!account&&caps.organizationId===account.organizationId&&caps.userId===account.userId&&!locked
  const permissionScope=identityReady?JSON.stringify([caps!.organizationId,caps!.userId,caps!.owner,caps!.sessions,caps!.clients,caps!.clinical,account!.model]):""
  const branchReadAllowed=branch.status==="verified"
  const branchDisplayAllowed=branchReadAllowed||(branch.status==="stale"&&branch.selectedBranchName!==null)
  const {canUseBranches,listKey:branchListKey}=branch
  const readScope=permissionScope&&timezone&&!rangeError&&branchDisplayAllowed&&branchListKey?JSON.stringify([permissionScope,branchListKey,branch.selectedBranchId,startKey,endKey,timezone]):""
  const currentSnapshot=readScope&&snapshot?.scope===readScope?snapshot:null
  const sessions=currentSnapshot?.rows||noSessions
  const status=readScope&&readState.scope===readScope?readState:null
  const loading=branchReadAllowed&&!!readScope&&(!status||status.loading)
  const stale=status?.stale===true||branch.status==="stale"
  const error=status?.error||""
  const hasCalendarSnapshot=!!currentSnapshot
  const dataReady=hasCalendarSnapshot&&!stale&&!error
  const canSchedule=!!permissionScope&&permissions?.scope===permissionScope&&permissions.allowed&&caps?.sessions===true
  const permissionError=permissions?.scope===permissionScope?permissions.error:""
  const typeNames=types?.scope===permissionScope?types.names:{}

  const staffQuery = staffView ? assignedStaff.trim().toLocaleLowerCase() : ""
  const visibleSessions = useMemo(() => readScope ? sessions.filter(event =>
    (caps?.clinical||scheduleKind(event)!=="clinical")&&matchesFocus(event, focus) && (!staffQuery || [event.provider?.full_name, event.provider?.email]
      .some(value => value?.toLocaleLowerCase().includes(staffQuery)))) : [], [readScope,caps?.clinical,sessions,focus,staffQuery])
  const clockChange=useMemo(()=>!!timezone&&days.some(day=>{try{const date=localDate(day);return Date.parse(dayBoundary(nextCivilDate(date),timezone))-Date.parse(dayBoundary(date,timezone))!==86400000}catch{return true}}),[days, timezone])
  const agenda = mode === "agenda" || clockChange || dayCount > 7 || (mobile && dayCount > 1)
  const currentCivil = timezone ? zonedCivil(now, timezone) : ""
  const todayKey = currentCivil.slice(0, 10)
  const currentMinute = Number(currentCivil.slice(11, 13))*60 + Number(currentCivil.slice(14, 16))
  const detailScope = JSON.stringify([readScope,focus,staffQuery])
  const selectedEvent = eventSelection?.scope===detailScope&&currentSnapshot&&branchDisplayAllowed? visibleSessions.find(event => event.id === eventSelection.id) : undefined
  const placedDays = useMemo(() => timezone ? days.map(day => placeEvents(visibleSessions, day, timezone)) : [], [days, timezone, visibleSessions])
  const hourHeight = mobile ? 88 : 64
  const editable=!!timezone&&!!account&&canSchedule&&allowed&&dataReady&&!loading&&branchReadAllowed&&!permissionError

  useEffect(()=>{
    if(!permissionScope||!orgId)return
    let active=true
    const scope=permissionScope,org=orgId
    void supabase.rpc("can_manage_sessions").then(({data,error})=>{
      if(!active)return
      const next={scope,allowed:!error&&data===true,error:error?"Unable to check scheduling permissions. Try refreshing.":""}
      setPermissions(previous=>JSON.stringify(previous)===JSON.stringify(next)?previous:next)
    })
    void supabase.from("session_types").select("code,name").eq("organization_id",org).then(({data,error,status})=>{
      if(!active)return
      if(error&&isTransientWorkspaceRead(workspaceReadError(error,status)))return
      const next=error||!Array.isArray(data)?null:{scope,names:Object.fromEntries(data.map(type=>[type.code,type.name]))}
      setTypes(previous=>JSON.stringify(previous)===JSON.stringify(next)?previous:next)
    })
    return()=>{active=false}
  },[revision,permissionScope,orgId])

  useEffect(()=>{
    const request=++readGeneration.current
    let active=true
    if(!readScope||lastSnapshot.current?.scope!==readScope){
      lastSnapshot.current=null;setSnapshot(null)
      setReadState({scope:readScope,loading:!!readScope,error:"",stale:false})
    }
    if(!branchReadAllowed&&readScope&&lastSnapshot.current?.scope===readScope){
      // Retain the branch outage state through directory recovery until the
      // calendar itself has been successfully re-read in the verified scope.
      setReadState(previous=>previous.scope===readScope&&previous.stale?previous:{scope:readScope,loading:false,stale:true,error:"Last verified scheduled work shown. Recheck before opening work."})
    }
    if(!readScope||!orgId||!userId||!branchReadAllowed)return()=>{active=false}
    const org=orgId,user=userId
    void Promise.resolve().then(async()=>{
      const identity=await supabase.auth.getUser()
      if(identity.error)throw new Error("Unable to verify the current calendar account.")
      if(identity.data.user?.id!==user)throw Object.assign(new Error("Calendar account changed."),{status:401})
      if(!canUseBranches(branch.selectedBranchId?[branch.selectedBranchId]:[],true,branchListKey))throw new Error("Calendar branch access changed.")
      return readCalendarSessions(new Date(dayBoundary(startKey,timezone)),new Date(dayBoundary(endKey,timezone)),branch.selectedBranchId,org)
    }).then(rows=>{
      if(!active||request!==readGeneration.current||!canUseBranches(branch.selectedBranchId?[branch.selectedBranchId]:[],true,branchListKey))return
      const previous=lastSnapshot.current
      const next=previous?.scope===readScope&&JSON.stringify(previous.rows)===JSON.stringify(rows)?previous:{scope:readScope,rows}
      lastSnapshot.current=next;setSnapshot(next)
      setReadState(previous=>previous.scope===readScope&&!previous.loading&&!previous.error&&!previous.stale?previous:{scope:readScope,loading:false,error:"",stale:false})
    }).catch(cause=>{
      if(!active||request!==readGeneration.current)return
      const retained=lastSnapshot.current?.scope===readScope&&isTransientWorkspaceRead(cause)
      if(!retained){lastSnapshot.current=null;setSnapshot(null)}
      setReadState({scope:readScope,loading:false,stale:!!retained,error:retained?"Last verified scheduled work shown. Refresh failed; recheck before opening work.":"Unable to verify scheduled work. Try refreshing."})
    })
    return()=>{active=false}
  },[readScope,startKey,endKey,revision,timezone,branch.selectedBranchId,orgId,userId,branchReadAllowed,canUseBranches,branchListKey])

  useEffect(()=>{if(timezone){const today=civilDate(new Date().toISOString(),timezone);const parameters=new URLSearchParams(window.location.search);const date=parameters.get("date")||"",event=parameters.get("event")||"";const validDate=parseLocalDate(date);setAnchor(validDate?date:today);setRangeEnd(localDate(addDays(validDate||parseLocalDate(today)!,6)));if(validDate){setMode("day");if(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event))setReturnTarget({date,event})}}},[timezone])
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date().toISOString()), 30_000); return () => window.clearInterval(timer) }, [])
  useEffect(()=>{setSelection(null);setDraft(null)},[readScope])
  useEffect(() => {
    const dialog = detailsDialog.current
    if (selectedEvent && dialog && !dialog.open) dialog.showModal()
    else if (!selectedEvent && dialog?.open) dialog.close()
  }, [selectedEvent])
  useEffect(() => {
    const strip = dateStrip.current
    const selected = strip?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!strip || !selected) return
    const outer=strip.getBoundingClientRect(), inner=selected.getBoundingClientRect()
    if(inner.left<outer.left || inner.right>outer.right) strip.scrollLeft += inner.left-outer.left-(outer.width-inner.width)/2
  }, [anchor, mobile, view])
  useEffect(() => { if (!agenda && scroller.current) scroller.current.scrollTop = 7 * hourHeight }, [agenda, startKey, endKey, hourHeight,hasCalendarSnapshot])
  useEffect(() => {
    if (!returnTarget || loading || branch.loading || error || branch.error || anchor !== returnTarget.date) return
    const token = `${returnTarget.date}:${returnTarget.event}`
    if (returned.current === token) return
    const target = Array.from(calendarRoot.current?.querySelectorAll<HTMLElement>("[data-calendar-event]") || []).find(item=>item.dataset.calendarEvent===returnTarget.event)
    if (!target) return
    returned.current = token
    target.focus({preventScroll:true})
    target.scrollIntoView({block:"center", inline:"nearest",behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})
  },[returnTarget, loading, branch.loading, branch.error, error, anchor, placedDays, agenda])
  useEffect(()=>{
    let active=true
    const refresh=()=>{if(active)setRevision(value=>value+1)}
    const invalidate=()=>{
      readGeneration.current++;lastSnapshot.current=null;setSnapshot(null);setPermissions(null);setTypes(null)
      setReadState({scope:"",loading:true,error:"",stale:false});setEventSelection(null);setDraft(null);setSelection(null)
      refresh()
    }
    const device=(event:Event)=>{const isLocked=(event as CustomEvent<string>).detail!=="unlocked";setLocked(isLocked);if(isLocked)invalidate();else refresh()}
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
      if(!active)return
      if(event==="SIGNED_OUT"||!session||session.user.id!==userId)invalidate()
      else if(event!=="INITIAL_SESSION")window.setTimeout(refresh,0)
    })
    window.addEventListener("rejoyce:schedule-changed",refresh)
    window.addEventListener("rejoyce:capabilities-changed",invalidate)
    window.addEventListener("rejoyce:device-state",device)
    return()=>{active=false;readGeneration.current++;subscription.unsubscribe();window.removeEventListener("rejoyce:schedule-changed",refresh);window.removeEventListener("rejoyce:capabilities-changed",invalidate);window.removeEventListener("rejoyce:device-state",device)}
  },[userId])

  function createAt(day: Date, minutes: number, endMinutes?: number) {
    if (!editable||!canUseBranches(branch.selectedBranchId?[branch.selectedBranchId]:[],true,branchListKey)) return
    const params = new URLSearchParams({start:addCivilMinutes(localDate(day)+"T00:00",minutes),timezone})
    if(endMinutes!==undefined)params.set("end",addCivilMinutes(localDate(day)+"T00:00",endMinutes))
    const kind = focus === "classes" ? "group" : focus === "sessions" ? "clinical" : focus === "activities" ? null : defaults.kind
    if (kind) openDraft(params.toString(), kind)
    else setDraft({scope:readScope,params:params.toString()})
  }
  function openDraft(query: string, kind: SchedulingKind) {
    if (!editable||!canUseBranches(branch.selectedBranchId?[branch.selectedBranchId]:[],true,branchListKey)) return
    const params = new URLSearchParams(query)
    params.set("intent",kind === "clinical" ? "clinical" : "activity")
    if (kind === "group") params.set("group","1")
    setDraft(null)
    router.push(deepFocusHref(`${kind === "clinical" ? "/schedule/aba" : "/schedule/activities"}?${params}`, "schedule-form"), { scroll: false })
  }
  function slotAt(clientY: number, element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    return Math.max(0, Math.min(47, Math.floor((clientY - rect.top) / (hourHeight / 2))))
  }
  const eventHref = (event: CalendarSession) => event.group_activity ? `/activity/${event.id}` : canSchedule ? `/sessions/${event.id}` : event.workflow_intent === "activity" ? `/activity/${event.id}` : `/session/${event.id}`
  const serviceName = (session: CalendarSession) => typeNames[session.session_type] || session.session_type
  function previewEvent(click: MouseEvent<HTMLAnchorElement>, event: CalendarSession) {
    if(stale||!canUseBranches(branch.selectedBranchId?[branch.selectedBranchId]:[],true,branchListKey)){click.preventDefault();if(click.button===0&&!click.metaKey&&!click.ctrlKey&&!click.shiftKey&&!click.altKey)setEventSelection({id:event.id,scope:detailScope});return}
    if (click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return
    click.preventDefault()
    setEventSelection({ id: event.id, scope: detailScope })
  }
  const dateStripDays = selectedDate ? Array.from({ length: 7 }, (_, index) => addDays(weekStart(selectedDate), index)) : []
  function move(direction: number) {
    if (!start || !last || rangeError) return
    setAnchor(localDate(addDays(start, direction * dayCount)))
    if (view === "range") setRangeEnd(localDate(addDays(last, direction * dayCount)))
  }
  const refresh = () => { window.dispatchEvent(new Event("rejoyce:schedule-changed")); void branch.reload(); void refreshAccount(); void refreshClock() }
  const message = rangeError || branch.error || error || permissionError || accountError || clockError || (clock&&!timezone?"Confirm the organization scheduling timezone in Setup before using the calendar.":"") || (!identityReady?"Calendar access is not verified.":"")

  return <section ref={calendarRoot} aria-label={staffView ? "Staff schedule" : "Schedule calendar"} className="rj-calendar rj-calendar-refresh min-w-0 rounded-2xl">
    <div className="rj-calendar-toolbar flex flex-wrap items-center justify-between gap-3 border-b border-[var(--rj-border)] p-3 sm:p-4">
      <div className="rj-calendar-toolbar-group flex min-w-0 flex-wrap items-center gap-2">
        <h1 className="rj-calendar-title rj-heading-2 basis-full sm:mr-2 sm:basis-auto">{staffView ? "Staff schedules" : t("Calendar")}</h1>
        <button type="button" className="rj-calendar-today rj-calendar-control px-3 text-sm" onClick={() => { const today = timezone?parseLocalDate(civilDate(new Date().toISOString(),timezone))!:new Date(); setAnchor(localDate(today)); setRangeEnd(localDate(addDays(today, Math.max(0, dayCount - 1)))) }}>Today</button>
        <button type="button" aria-label="Previous date range" className="rj-calendar-prev rj-calendar-icon" onClick={() => move(-1)} disabled={!!rangeError}><ChevronLeft size={20} /></button>
        <button type="button" aria-label="Next date range" className="rj-calendar-next rj-calendar-icon" onClick={() => move(1)} disabled={!!rangeError}><ChevronRight size={20} /></button>
        <p aria-live="polite" className="rj-calendar-period-label text-sm font-semibold">{start && last ? `${dateLabel(start)}${dayCount > 1 ? ` – ${dateLabel(last)}` : ""}` : "Choose dates"}</p>
      </div>
      <div className="rj-calendar-toolbar-group flex min-w-0 flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="calendar-focus">Schedule focus</label>
        <select id="calendar-focus" className="rj-calendar-control min-w-0 max-w-full px-3 text-sm" value={focus} onChange={event => { setSelection(null); setFocus(event.target.value as typeof focus) }}>
          <option value="all">All scheduled work</option><option value="classes">Classes · daycare overview</option><option value="activities">Activities · individual and group</option>{caps?.clinical && <option value="sessions">ABA · clinical session detail</option>}
        </select>
        <label className="sr-only" htmlFor="calendar-view">Calendar view</label>
        <select id="calendar-view" className="rj-calendar-control min-w-0 max-w-full px-3 text-sm" value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
          <option value="auto">{mobile ? "Day (default)" : "Week (default)"}</option>
          <option value="day">Day</option><option value="week">Week</option><option value="range">Date range</option><option value="agenda">Agenda</option>
        </select>
        <button type="button" aria-label="Refresh calendar" onClick={refresh} disabled={loading} className="rj-calendar-refresh-button rj-calendar-icon">{loading ? <LoaderCircle size={18} className="animate-spin" /> : <RefreshCw size={18} />}</button>
        {canSchedule && allowed && <button type="button" disabled={!editable} onClick={() => selectedDate && createAt(selectedDate, 9 * 60)} aria-label="Schedule work" className="rj-calendar-new rj-calendar-primary"><Plus size={18} aria-hidden="true" /><span>Schedule<span className="rj-calendar-work-word"> work</span></span></button>}
      </div>
    </div>
    {mobile && view !== "range" && <div ref={dateStrip} role="group" aria-label="Calendar dates" className="rj-calendar-dates">
      {dateStripDays.map(day => { const key=localDate(day); return <button key={key} type="button" className="rj-calendar-date" aria-label={day.toLocaleDateString(undefined,{ weekday:"long", month:"long",day:"numeric",year:"numeric" })} aria-pressed={key===anchor} aria-current={key===todayKey ? "date" : undefined} onClick={()=>{setAnchor(key); if(mode!=="agenda")setMode("day")}}><span>{day.toLocaleDateString(undefined,{weekday:"short"})}</span><strong>{day.getDate()}</strong></button> })}
    </div>}
    <div className="rj-calendar-date-tools flex flex-wrap items-end justify-between gap-2 border-b border-[var(--rj-border)] px-3 py-2 sm:px-4">
      <div className="flex min-w-0 flex-wrap gap-3">
        <label className="text-xs text-[var(--rj-text-secondary)]">{view === "range" ? "From" : "Go to date"}<input aria-label={view === "range" ? "Range start" : "Go to date"} type="date" value={anchor} onChange={event => setAnchor(event.target.value)} className="rj-calendar-control ml-2 max-w-full px-2 text-sm" /></label>
        {view === "range" && <label className="text-xs text-[var(--rj-text-secondary)]">Through<input aria-label="Range end" type="date" value={rangeEnd} onChange={event => setRangeEnd(event.target.value)} className="rj-calendar-control ml-2 max-w-full px-2 text-sm" /></label>}
      </div>
      <div className="flex flex-wrap items-center gap-1 text-xs text-[var(--rj-text-secondary)]"><span>Times in {timezone || "Not confirmed"}</span><ContextTooltip label="Using the calendar">{editable ? "Drag or tap a time slot to schedule." : "Select scheduled work to view details."}</ContextTooltip></div>
    </div>
    {clockChange&&<p className="p-3 text-sm">Clock-change dates use an agenda so repeated or missing hours stay clear. Each event shows its timezone offset.</p>}
    {draft?.scope === readScope && editable && <div className="space-y-3 border-b border-[var(--rj-border)] p-4" role="region" aria-label="Choose scheduling type" data-checklist-block><p>Choose the type of scheduled work. Your selected start and end times will be kept.</p><div className="flex flex-wrap gap-2">{(caps?.clinical ? ["clinical","individual","group"] as const : ["individual","group"] as const).map(kind => <button type="button" className="rj-button rj-button-secondary" key={kind} onClick={() => openDraft(draft.params,kind)}>{kind === "clinical" ? "ABA session" : kind === "group" ? "Group Activity" : "Individual Activity"}</button>)}<button type="button" onClick={()=>setDraft(null)}>Cancel</button></div></div>}
    {staffView && <div className="border-b border-[var(--rj-border)] p-3 sm:p-4">
      <div className="flex items-center gap-1"><p className="rj-caption">Scheduled work · not shifts or timecards</p><ContextTooltip label="About staff schedules">Assigned activities and sessions.</ContextTooltip></div>
      <label className="mt-2 block max-w-sm text-sm font-semibold">Search assigned staff
        <input type="search" className="rj-input mt-1" value={assignedStaff}
          onChange={event => setAssignedStaff(event.target.value)} placeholder="Name or email" />
      </label>
    </div>}
    {message && <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm text-red-700">{message}{!rangeError && <button className="rj-button rj-button-secondary rj-button-action" onClick={refresh}>Try again</button>}</div>}
    {(loading || branch.loading) && <p role="status" className="px-4 py-2 text-sm text-[var(--rj-text-secondary)]">{"Loading scheduled work…"}</p>}
    {!message && dataReady && !loading && !branch.loading && visibleSessions.length === 0 && <p role="status" className="px-4 py-2 text-sm text-[var(--rj-text-secondary)]">{"No scheduled work in this view and date range."}{editable ? t(" Select a time slot to schedule one.") : ""}</p>}
    {!rangeError && currentSnapshot && (agenda ? <div key={`agenda-${startKey}-${endKey}`} className="rj-calendar-period max-h-[70dvh] overflow-y-auto" aria-label="Calendar agenda">
      {days.map((day, dayIndex) => {
        const events = [...(placedDays[dayIndex] || [])].sort((a,b)=>Date.parse(a.event.scheduled_start||"")-Date.parse(b.event.scheduled_start||""))
        return <section key={localDate(day)} className="border-b border-[var(--rj-border)] p-4 last:border-b-0">
          <div className="flex items-center justify-between gap-2"><h2 className="font-bold" aria-current={localDate(day)===todayKey?"date":undefined}>{day.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}{localDate(day)===todayKey&&<span className="ml-2 text-xs text-[var(--rj-text-secondary)]">Today</span>}</h2>{editable && <button aria-label={`Schedule on ${localDate(day)}`} onClick={() => createAt(day, 9 * 60)} className="rj-calendar-icon"><Plus size={18} /></button>}</div>
          {events.length ? <ul className="mt-2 space-y-2">{events.map(({ event }) => <li key={event.id}><Link href={stale?"#":eventHref(event)} onClick={click=>previewEvent(click,event)} aria-haspopup="dialog" data-calendar-event={event.id} data-calendar-returned={anchor===returnTarget?.date&&event.id===returnTarget.event ? "true" : undefined} data-event-kind={eventKind(event)} data-event-tone={eventTone(event)} className="rj-calendar-event block p-3 text-sm"><span className="font-bold">{clientName(event)}</span><span className="rj-calendar-event-status ml-2">{eventStatus(event)}</span><span className="block">{event.scheduled_start && zonedTime(event.scheduled_start)} – {event.scheduled_end && zonedTime(event.scheduled_end)}</span><span className="block text-[var(--rj-text-secondary)]">{event.group_activity ? `${event.child_count || 0} children · ` : ""}{event.provider?.full_name || "Assigned team member"} · {scheduleLabel(event)} · {serviceName(event)}</span></Link></li>)}</ul> : <p className="text-sm text-[var(--rj-text-secondary)]">{!currentSnapshot?"Scheduled work not verified.":stale?"No scheduled work in last verified view.":"No scheduled work"}</p>}
        </section>
      })}
    </div> : <div key={`grid-${startKey}-${endKey}`} ref={scroller} className="rj-calendar-period max-h-[70dvh] min-h-[360px] overflow-auto" tabIndex={0} aria-label="Calendar time grid">
      <div className="grid" style={{ gridTemplateColumns: `52px repeat(${days.length}, minmax(${days.length>1?92:0}px, 1fr))` }}>
        <div className="rj-calendar-grid-header sticky left-0 top-0 z-30 border-b" />
        {days.map(day => <div key={localDate(day)} aria-current={localDate(day)===todayKey?"date":undefined} className="rj-calendar-grid-header sticky top-0 z-20 border-b border-l px-1 py-3 text-center text-xs"><span className="block text-[var(--rj-text-secondary)]">{day.toLocaleDateString(undefined, { weekday: "short" })}</span><span className="rj-calendar-grid-date mx-auto mt-1 flex h-8 w-8 items-center justify-center rounded-full text-base font-semibold">{day.getDate()}</span></div>)}
        <div aria-hidden="true" className="rj-calendar-hours sticky left-0 z-10" style={{ height: 24 * hourHeight }}>{Array.from({ length: 24 }, (_, hour) => <span key={hour} className="absolute right-2 text-[11px] text-[var(--rj-text-secondary)]" style={{ top: hour * hourHeight + 4 }}>{timeLabel(new Date(2026, 0, 1, hour)).replace(":00", "")}</span>)}</div>
        {days.map((day, dayIndex) => <div key={localDate(day)} className="rj-calendar-day relative border-l" data-today={localDate(day)===todayKey} style={{ height: 24 * hourHeight }} onPointerDown={event => {
          if (!editable || event.button !== 0 || event.pointerType === "touch" || !(event.target instanceof HTMLElement) || !event.target.closest("button[data-slot]")) return
          const slot = slotAt(event.clientY, event.currentTarget)
          suppressClick.current = false
          event.currentTarget.setPointerCapture(event.pointerId)
          setSelection({ day: dayIndex, first: slot, last: slot })
        }} onPointerMove={event => {
          if (!selection || selection.day !== dayIndex || !event.currentTarget.hasPointerCapture(event.pointerId)) return
          const slot = slotAt(event.clientY, event.currentTarget)
          if (slot !== selection.first) suppressClick.current = true
          setSelection({ ...selection, last: slot })
        }} onPointerUp={event => {
          if (!selection || selection.day !== dayIndex) return
          const last = slotAt(event.clientY, event.currentTarget)
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
          setSelection(null)
          suppressClick.current = true
          createAt(day, Math.min(selection.first, last) * 30, (Math.max(selection.first, last) + 1) * 30)
        }} onLostPointerCapture={() => setSelection(null)} onPointerCancel={() => { setSelection(null); suppressClick.current = true }} onKeyDown={event => { if (event.key === "Escape") { setSelection(null); suppressClick.current = true } }}>
          {Array.from({ length: 48 }, (_, slot) => {
            const time = new Date(day); time.setHours(Math.floor(slot / 2), (slot % 2) * 30)
            const label = `Schedule work ${day.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })} ${timeLabel(time)}`
            return <button key={slot} type="button" disabled={!editable} aria-label={label} data-day={dayIndex} data-slot={slot} tabIndex={dayIndex === Math.min(activeSlot.day, days.length - 1) && slot === activeSlot.slot ? 0 : -1} onFocus={() => setActiveSlot({ day: dayIndex, slot })} onKeyDown={event => {
              const delta: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
              if (!delta[event.key]) return
              event.preventDefault()
              const [dayDelta, slotDelta] = delta[event.key]
              const nextDay = Math.max(0, Math.min(days.length - 1, dayIndex + dayDelta))
              const nextSlot = Math.max(0, Math.min(47, slot + slotDelta))
              scroller.current?.querySelector<HTMLButtonElement>(`button[data-day="${nextDay}"][data-slot="${nextSlot}"]`)?.focus()
            }} onClick={() => { if (suppressClick.current) { suppressClick.current = false; return } createAt(day, slot * 30) }} className={`rj-calendar-slot absolute left-0 w-full border-t text-left focus-visible:z-10 ${slot % 2 ? "border-dashed" : ""} ${editable ? "cursor-pointer" : "cursor-default"}`} style={{ top: slot * hourHeight / 2, height: hourHeight / 2 }} />
          })}
          {selection?.day === dayIndex && <div className="rj-calendar-selection pointer-events-none absolute left-0 z-20 w-full rounded-lg border-2" style={{ top: Math.min(selection.first, selection.last) * hourHeight / 2, height: (Math.abs(selection.last - selection.first) + 1) * hourHeight / 2 }} />}
          {(placedDays[dayIndex] || []).map(({ event, start, end, column, columns }) => <Link key={event.id} href={stale?"#":eventHref(event)} onClick={click=>previewEvent(click,event)} aria-haspopup="dialog" data-calendar-event={event.id} data-calendar-returned={anchor===returnTarget?.date&&event.id===returnTarget.event ? "true" : undefined} data-event-kind={eventKind(event)} data-event-tone={eventTone(event)} aria-label={`${clientName(event)}, ${event.scheduled_start && zonedTime(event.scheduled_start)}, ${event.status.replaceAll("_", " ")}`} className="rj-calendar-event absolute z-10 overflow-hidden p-1.5 text-xs leading-tight focus-visible:z-30 focus-visible:outline-2 focus-visible:outline-offset-1" style={{ top: start * hourHeight / 60, height: Math.max(mobile ? 44 : 22, (end - start) * hourHeight / 60 - 2), left: `calc(${column * 100 / columns}% + 2px)`, width: `calc(${100 / columns}% - 4px)` }}>
            <span className="block truncate font-bold">{clientName(event)}</span><span className="flex min-w-0 items-center gap-1"><span className="rj-calendar-event-status shrink-0">{eventStatus(event)}</span><span aria-hidden="true">·</span><span className="min-w-0 truncate">{scheduleLabel(event)}</span></span><span className="block truncate">{event.scheduled_start && zonedTime(event.scheduled_start)}</span><span className="block truncate">{event.provider?.full_name || "Assigned team member"}</span><span className="block truncate">{event.group_activity ? `${event.child_count || 0} children · ` : ""}{serviceName(event)}</span>
          </Link>)}
          {localDate(day)===todayKey && Number.isFinite(currentMinute) && <div aria-hidden="true" className="rj-calendar-now" data-calendar-now={currentCivil.slice(0,16)} style={{top: currentMinute*hourHeight/60}}><span /></div>}
        </div>)}
      </div>
    </div>)}
    <dialog ref={detailsDialog} className="rj-calendar-details" aria-labelledby="rj-calendar-detail-heading" onClose={()=>setEventSelection(null)} onClick={click=>{if(click.target===click.currentTarget){const bounds=click.currentTarget.getBoundingClientRect();if(click.clientX<bounds.left||click.clientX>bounds.right||click.clientY<bounds.top||click.clientY>bounds.bottom)click.currentTarget.close()}}}>
      {selectedEvent && <div className="space-y-4 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="rj-caption flex items-center gap-2"><CalendarDays size={16} aria-hidden="true" /> Scheduled work</p><h2 id="rj-calendar-detail-heading" className="rj-heading-2 mt-2 break-words">{clientName(selectedEvent)}</h2></div><button type="button" className="rj-calendar-icon shrink-0" aria-label="Close event details" onClick={()=>detailsDialog.current?.close()}><X size={20} /></button></div>
        <div className="rj-calendar-event p-4" data-event-kind={eventKind(selectedEvent)} data-event-tone={eventTone(selectedEvent)}><p className="font-semibold">{scheduleLabel(selectedEvent)} · {serviceName(selectedEvent)}</p><p className="rj-calendar-event-status mt-1">{eventStatus(selectedEvent)}</p></div>
        <dl className="space-y-3 break-words"><div><dt className="rj-caption">Starts</dt><dd>{selectedEvent.scheduled_start ? `${civilDate(selectedEvent.scheduled_start,timezone)} · ${zonedTime(selectedEvent.scheduled_start)}` : "Not scheduled"}</dd></div><div><dt className="rj-caption">Ends</dt><dd>{selectedEvent.scheduled_end ? `${civilDate(selectedEvent.scheduled_end,timezone)} · ${zonedTime(selectedEvent.scheduled_end)}` : "Not specified"}</dd></div><div><dt className="rj-caption">Assigned team member</dt><dd>{selectedEvent.provider?.full_name || "Assigned team member"}</dd></div>{selectedEvent.group_activity&&<div><dt className="rj-caption">Children</dt><dd>{selectedEvent.child_count || 0}</dd></div>}<div><dt className="rj-caption">Location</dt><dd>{selectedEvent.location || "Not specified"}</dd></div></dl>
        {stale?<><p role="alert" className="text-sm font-semibold">Last verified event. Recheck before opening details.</p><button type="button" className="rj-button rj-button-secondary" onClick={refresh}>Recheck event</button></>:<Link href={eventHref(selectedEvent)} className="rj-calendar-primary w-full justify-center">Open full details <ArrowUpRight size={18} aria-hidden="true" /></Link>}
      </div>}
    </dialog>
  </section>
}
