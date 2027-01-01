"use client"
import { ContextTooltip } from "@/components/ContextHelp"
import { tooltipTimestamp } from "@/lib/context-tooltip-time"
import { useQueueMotion } from "@/lib/use-queue-motion"
import { earlierOpenVisit, isOpenVisit, type VisitQueue } from "@/lib/work-queues"
import { deepFocusTarget } from "@/lib/deep-focus"
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react"
import { organizationLocalTime } from "@/lib/organization-local-time"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import AttendanceActivation from "@/components/AttendanceActivation"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"
import { csvCell } from "@/lib/operational-reports"
import { retainVerifiedSnapshot, transientReadFailure } from "@/lib/verified-snapshot"
type Branch = { id: string; name: string; active: boolean }
type Context = { organizationId: string; userId: string; view: boolean; record: boolean; correct: boolean; reports: boolean; canWrite: boolean; timezone: string | null; branches: Branch[]; staff: { id: string; name: string }[]; scopes: {user_id: string; branch_id: string}[] }
type Visit = { id: string; child_id: string; name: string; branch_id: string; branch_name: string; check_in: string; check_out: string | null; version: number; timezone: string; open_visit: boolean; carry_in: boolean; voided: boolean }
type ReadResult = { asOf: string; timezone: string; page: number; hasMore: boolean; rows: Visit[]; children: {id: string; name: string}[] }
type History = { version: number; action: string; check_in: string; check_out: string | null; branch_name: string; reason: string | null; actor_id: string; recorded_at: string }

function localDateValue(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const stamp = Date.parse(value + "T00:00:00Z")
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? stamp : NaN
}
function validFilters(context: Context | null, branch: string, from: string, to: string) {
  if (!context?.view || !context.timezone || !context.branches.some(item => item.id === branch)) return false
  const duration = localDateValue(to) - localDateValue(from)
  if (!Number.isFinite(duration) || duration < 0 || duration > 366 * 86400000) return false
  try { new Intl.DateTimeFormat("en-CA", { timeZone: context.timezone }); return true }
  catch { return false }
}

function attendanceScope(context: Context) {
  return JSON.stringify([
    context.organizationId, context.userId, context.timezone, context.view,
    context.record, context.correct, context.reports, context.canWrite,
    context.branches.map(branch => [branch.id, branch.active]).sort(),
    context.scopes.filter(scope=>scope.user_id===context.userId).map(scope=>scope.branch_id).sort()
  ])
}

export default function AttendanceWorkspace() {
  const params = useSearchParams()
  const { data: access, loading, error, refresh } = useEffectiveCapabilities()
  if (!access) return <div className="space-y-5" data-workspace-ready={error ? "/attendance" : undefined}>
    <h1 className="rj-heading-1">Attendance</h1>
    {loading && <p role="status">Checking attendance access…</p>}
    {error && <p role="alert">{error} <button className="rj-button rj-button-secondary rj-button-action" onClick={() => void refresh()}>Reload access</button></p>}
  </div>
  return <VerifiedAttendanceWorkspace key={JSON.stringify([access.organizationId, access.userId, params.get("queue"),params.get("branch"),access.owner,access.users])} owner={access.owner} managesUsers={access.users} organizationId={access.organizationId} userId={access.userId} initialBranch={params.get("branch")} initialQueue={params.get("queue") === "attention" ? "attention" : "all"} />
}

function VerifiedAttendanceWorkspace({ organizationId, userId, initialQueue, initialBranch, owner, managesUsers }: { organizationId: string; userId: string; initialQueue: VisitQueue; initialBranch: string | null; owner: boolean; managesUsers: boolean }) {
  const [context, setContext] = useState<Context | null>(null)
  const [branch, setBranch] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [openOnly, setOpenOnly] = useState(true)
  const [queue, setQueue] = useState<VisitQueue>(initialQueue)
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [data, setData] = useState<{key: string; value: ReadResult} | null>(null)
  const [child, setChild] = useState("")
  const [recent, setRecent] = useState<{scope: string; ids: string[]}>({scope:"",ids:[]})
  const [editing, setEditing] = useState<Visit | null>(null)
  const [history, setHistory] = useState<History[]>([])
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")
  const [correctBranch, setCorrectBranch] = useState("")
  const [inOptions,setInOptions]=useState<string[]>([]),[outOptions,setOutOptions]=useState<string[]>([])
  const [inInstant,setInInstant]=useState(""),[outInstant,setOutInstant]=useState("")
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [staff, setStaff] = useState("")
  const [scopes, setScopes] = useState<string[]>([])
  const [activationRevision, setActivationRevision] = useState(0)
  const [staleContext,setStaleContext] = useState(false)
  const [staleRows,setStaleRows] = useState(false)
  const contextUnverified=useRef(false),rowsUnverified=useRef(false)
  const markContextStale=useCallback((value:boolean)=>{contextUnverified.current=value;setStaleContext(value)},[])
  const markRowsStale=useCallback((value:boolean)=>{rowsUnverified.current=value;setStaleRows(value)},[])
  const stale=staleContext||staleRows
  const generation = useRef(0)
  const contextGeneration = useRef(0)
  const verifiedContext = useRef<Context | null>(null)
  // A URL/deep link or deliberate selection is explicit. A single active
  // branch can be preselected, but never jump to a different branch after
  // access changes or assume the first of several authorized branches.
  const selection = useRef({id:initialBranch || "", explicit:initialBranch !== null, resolved:false})
  const autoLoadPending = useRef(false)
  const backgroundRead = useRef(0)
  const deviceAvailable = useRef(true)
  const operation = useRef<{key: string; id: string} | null>(null)
  const key = JSON.stringify([context?.organizationId,context?.userId,branch,from,to,openOnly,search,page])
  const current = data?.key === key ? data.value : null
  const queueScope = JSON.stringify([context ? attendanceScope(context) : null,branch,from,to,openOnly,search])
  const recentIds = recent.scope === queueScope ? recent.ids : []
  const checkInChoices = current ? [...current.children.filter(item=>!recentIds.includes(item.id)),...current.children.filter(item=>recentIds.includes(item.id))] : []
  const earlierIds = new Set(current?.rows.filter(visit=>earlierOpenVisit(visit, current.asOf, current.timezone)).map(visit=>visit.id) ?? [])
  const earlier = (visit: Visit) => earlierIds.has(visit.id)
  const orderedVisits = current ? [...current.rows].sort((a,b)=>Number(earlier(b))-Number(earlier(a)) || Number(isOpenVisit(b))-Number(isOpenVisit(a))) : []
  const openCount = orderedVisits.filter(isOpenVisit).length
  const earlierCount = earlierIds.size
  const visibleVisits = orderedVisits.filter(visit=>queue==="all" || (queue==="attention" ? earlier(visit) : !isOpenVisit(visit)))
  const checkInQueue = useQueueMotion<HTMLUListElement>(queueScope)
  const checkoutQueue = useQueueMotion<HTMLTableSectionElement>(JSON.stringify([key,queue]))
  const checkoutProgress = useRef<HTMLParagraphElement>(null)
  const checkInSummary = useRef<HTMLElement>(null)
  const clearContext = useCallback(() => {
    contextGeneration.current++
    generation.current++
    verifiedContext.current = null
    autoLoadPending.current = false
    markContextStale(false);markRowsStale(false)
    setContext(null); setData(null); setEditing(null);setHistory([]);setReason("");setStart("");setEnd("");setCorrectBranch(""); setStaff(""); setScopes([]); setChild(""); setPage(0); setRecent({scope:"",ids:[]}); setBusy(false)
  }, [markContextStale,markRowsStale])
  const loadContext = useCallback(async (background = false) => {
    const request = ++contextGeneration.current
    try {
      const result = await supabase.rpc("attendance_context")
      if (request !== contextGeneration.current) return false
      if (result.error || !result.data || !Array.isArray(result.data.branches)) {
        if (background && verifiedContext.current && result.error && transientReadFailure(result.status,result.error.code)) {
          markContextStale(true);markRowsStale(true);return false
        }
        throw new Error("Unable to verify attendance access. Unlock your device and retry.")
      }
      const next = result.data as Context
      if (next.organizationId !== organizationId || next.userId !== userId) throw new Error("Attendance access changed. Reload access.")
      const previous = verifiedContext.current
      markContextStale(false)
      setActivationRevision(previous => previous + 1)
      if (!background || !previous) setError("")
      if (previous && JSON.stringify(previous) === JSON.stringify(next)) return true
      const scopeChanged = previous && attendanceScope(previous) !== attendanceScope(next)
      if (scopeChanged) {
        generation.current++;markRowsStale(false)
        setData(null); setEditing(null);setHistory([]);setReason("");setStart("");setEnd("");setCorrectBranch(""); setStaff(""); setScopes([]); setChild(""); setPage(0); setRecent({scope:"",ids:[]}); setBusy(false)
      }
      verifiedContext.current = next
      setContext(next)
      const chosen = selection.current
      const stillAuthorized = next.branches.some(item => item.id === chosen.id)
      const implicitSingle = next.branches.length === 1 && next.branches[0].active
      const nextBranch = stillAuthorized && (chosen.explicit || implicitSingle) ? chosen.id :
        !chosen.resolved && !chosen.explicit && implicitSingle ? next.branches[0].id : ""
      selection.current = { ...chosen, id:nextBranch, resolved:true }
      setBranch(nextBranch)
      if (!previous || scopeChanged) autoLoadPending.current = Boolean(nextBranch && next.view)
      if (next.timezone) {
        const parts = new Intl.DateTimeFormat("en-CA",{timeZone:next.timezone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date())
        const today = ["year","month","day"].map(type=>parts.find(part=>part.type===type)?.value).join("-")
        setFrom(previous=>previous||today); setTo(previous=>previous||today)
      }
      return Boolean(previous && !scopeChanged)
    } catch(cause) {
      if (request === contextGeneration.current) {
        clearContext()
        setError(cause instanceof Error ? cause.message : "Unable to load attendance.")
      }
    }
    return false
  }, [clearContext, markContextStale, markRowsStale, organizationId, userId])
  const refreshVisible = useEffectEvent(async () => {
    if (!deviceAvailable.current || document.hidden || busy) return
    const request = generation.current
    if (await loadContext(true) && request === generation.current) {
      if(current && !editing)await read(false,page,true)
      else if(!current)markRowsStale(false)
    }
  })
  useEffect(()=>{
    const counter=generation
    const contextCounter=contextGeneration
    void loadContext()
    const device=(event: Event)=>{
      deviceAvailable.current = (event as CustomEvent<string>).detail === "unlocked"
      if(deviceAvailable.current)void loadContext()
      else {clearContext();setError("")}
    }
    const refresh=()=>{void refreshVisible()}
    const accessChanged=()=>{clearContext();setError("");if(deviceAvailable.current&&!document.hidden)void loadContext()}
    let authRefresh: number | undefined
    window.addEventListener("rejoyce:device-state",device);window.addEventListener("focus",refresh)
    window.addEventListener("rejoyce:capabilities-changed", accessChanged)
    const timer = window.setInterval(refresh, 30_000)
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
      if (event === "INITIAL_SESSION") return
      if (!session || (verifiedContext.current && session.user.id !== verifiedContext.current.userId)) clearContext()
      window.clearTimeout(authRefresh)
      if (session) authRefresh = window.setTimeout(refresh, 0)
    })
    return ()=>{
      counter.current++;contextCounter.current++;subscription.unsubscribe()
      window.clearTimeout(authRefresh);window.clearInterval(timer)
      window.removeEventListener("rejoyce:device-state",device);window.removeEventListener("focus",refresh)
      window.removeEventListener("rejoyce:capabilities-changed",accessChanged)
    }
  },[clearContext,loadContext])
  const read=async(exportPage=false,nextPage=page,background=false)=>{
    if(!context || !verifiedContext.current || contextUnverified.current || (exportPage&&rowsUnverified.current) || attendanceScope(verifiedContext.current)!==attendanceScope(context) || !deviceAvailable.current || !validFilters(context,branch,from,to))return
    if (!background) autoLoadPending.current = false
    const request=background ? generation.current : ++generation.current
    const refresh=background ? ++backgroundRead.current : null
    const responseKey=JSON.stringify([context.organizationId,context.userId,branch,from,to,openOnly,search,nextPage])
    if (!background) { setBusy(true);setError("") }
    try {
      const result=await supabase.rpc("attendance_read",{p_branch:branch,p_from:from,p_to:to,p_open:openOnly,p_search:search,p_page:nextPage,p_export:exportPage})
      if(request!==generation.current || (refresh !== null && refresh !== backgroundRead.current))return
      if (result.status === 401 || result.status === 403 || result.error?.code === "42501") {
        clearContext()
        setError("Unable to verify attendance access. Unlock your device and retry.")
        return
      }
      if(result.error && transientReadFailure(result.status,result.error.code)){
        if(current && data?.key===responseKey){markRowsStale(true);return}
        throw new Error(result.error.message)
      }
      if(result.error)throw new Error(result.error.message)
      const next=result.data as ReadResult
      if(!next||!Array.isArray(next.rows)||!Array.isArray(next.children)||next.timezone!==context.timezone||typeof next.asOf!=="string"||!Number.isFinite(Date.parse(next.asOf)))throw new Error("Unexpected attendance response.")
      if(!exportPage){
        markRowsStale(false)
        setData(previous => {
          const snapshot={key:responseKey,value:next}
          if (!background || !previous || previous.key !== responseKey) return snapshot
          // Snapshot time alone is not a visual change. Midnight is meaningful:
          // an open visit from yesterday becomes an earlier-open exception.
          return retainVerifiedSnapshot(previous,snapshot,value=>JSON.stringify({
            ...value,value:{...value.value,asOf:"",localDate:organizationLocalTime(value.value.asOf,value.value.timezone).slice(0,10)}
          }))
        })
      }
      else {
        const rows=[["Child","Event branch","Check-in UTC","Check-out UTC","Classroom","Generated UTC","Report timezone","From","Through","Mode","Name filter","Page"],...next.rows.map(row=>[row.name,row.branch_name,row.check_in,row.check_out||"No recorded checkout","Not recorded",next.asOf,next.timezone,from,to,openOnly?"All open visits regardless of date":"Recorded visits overlapping date range",search,String(nextPage+1)])]
        const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}))
        const anchor=document.createElement("a");anchor.href=url;anchor.download=`attendance-page-${nextPage+1}.csv`;anchor.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000)
        setNotice("Exported this freshly authorized server page, regardless of the local queue filter. Correction reasons are excluded.")
      }
    }catch(cause){if(request===generation.current){setData(null);setEditing(null);setHistory([]);markRowsStale(false);setError(cause instanceof Error?cause.message:"Attendance request failed. Retry.")}}
    finally{if(!background&&request===generation.current)setBusy(false)}
  }
  const autoRead = useEffectEvent(() => void read(false, 0))
  const filtersReady = validFilters(context,branch,from,to)
  // Management accounts may see a separate list of branches for administering
  // access. Only the owner, a non-manager's scoped list, or an explicit
  // attendance assignment proves an eligible automatic read.
  const autoAuthorized = owner || !managesUsers || Boolean(context?.scopes.some(scope=>scope.user_id===userId&&scope.branch_id===branch))
  useEffect(() => {
    if (autoLoadPending.current && filtersReady && autoAuthorized && !busy && !staleContext && deviceAvailable.current) {
      autoLoadPending.current = false
      autoRead()
    }
  }, [filtersReady, autoAuthorized, context, branch, from, to, busy, staleContext])
  const retrySnapshot=async()=>{
    if(await loadContext() && !editing){if(current)await read(false,page,true);else markRowsStale(false)}
  }
  const mutate=async(action:"check_in"|"check_out"|"correct"|"void",visit?:Visit,selectedChild=child)=>{
    if(contextUnverified.current||rowsUnverified.current||!verifiedContext.current||!deviceAvailable.current)return
    const request=++generation.current
    if(action==="check_out"&&checkoutQueue.current?.contains(document.activeElement))checkoutProgress.current?.focus({preventScroll:true})
    if(action==="check_in"&&checkInQueue.current?.contains(document.activeElement))checkInSummary.current?.focus({preventScroll:true})
    setBusy(true);setError("");setNotice("")
    try{
      let resolvedIn:string|null=null,resolvedOut:string|null=null
      if(action==="correct"){
        if(!start||!visit)throw new Error("Choose a local check-in time.")
        const [a,b]=await Promise.all([supabase.rpc("attendance_local_options",{p_visit:visit.id,p_local:start}),end?supabase.rpc("attendance_local_options",{p_visit:visit.id,p_local:end}):Promise.resolve({data:{instants:[]},error:null})])
        if(request!==generation.current)return
        if(a.error||b.error)throw new Error(a.error?.message||b.error?.message)
        const starts=a.data.instants as string[],ends=b.data.instants as string[]
        setInOptions(starts);setOutOptions(ends)
        if(!starts.length||(end&&!ends.length))throw new Error("This local time does not exist because of a timezone clock change. Choose another time.")
        resolvedIn=starts.length===1?starts[0]:starts.find(value=>new Date(value).getTime()===new Date(inInstant).getTime())||null
        resolvedOut=!end?null:ends.length===1?ends[0]:ends.find(value=>new Date(value).getTime()===new Date(outInstant).getTime())||null
        if(!resolvedIn||(end&&!resolvedOut))throw new Error("This local time occurs twice. Choose the intended occurrence below, then apply again.")
      }
      const payload={p_action:action,p_child:action==="check_in"?selectedChild:null,p_branch:action==="check_in"?branch:action==="correct"?correctBranch:null,p_visit:visit?.id||null,p_version:visit?.version??null,p_in:resolvedIn,p_out:resolvedOut,p_reason:action==="correct"||action==="void"?reason:null}
      const fingerprint=JSON.stringify(payload)
      if(operation.current?.key!==fingerprint)operation.current={key:fingerprint,id:crypto.randomUUID()}
      const result=action==="correct"?await supabase.rpc("correct_attendance_local",{p_visit:visit!.id,p_version:visit!.version,p_branch:correctBranch,p_in_local:start,p_out_local:end||null,p_in_instant:resolvedIn,p_out_instant:resolvedOut,p_reason:reason,p_operation:operation.current.id}):await supabase.rpc("attendance_mutate",{...payload,p_operation:operation.current.id})
      if(request!==generation.current)return
      if(result.error)throw new Error(result.error.message)
      operation.current=null;setEditing(null);setHistory([]);setChild("");setNotice("Attendance saved and confirmed by the server.")
      if (action === "check_in") setRecent(previous=>({scope:queueScope,ids:[...new Set([...(previous.scope === queueScope ? previous.ids : []),selectedChild])]}))
      if (action === "check_out" && visit) setRecent(previous=>previous.scope === queueScope ? {scope:queueScope,ids:previous.ids.filter(id=>id!==visit.child_id)} : previous)
      await read()
    }catch(cause){if(request===generation.current)setError((cause instanceof Error?cause.message:"Unable to save.")+" Retry unchanged details to reuse the same operation ID.")}
    finally{if(request===generation.current)setBusy(false)}
  }
  const openHistory=async(visit:Visit)=>{
    if(contextUnverified.current||rowsUnverified.current||!verifiedContext.current||!deviceAvailable.current)return
    const request=++generation.current;setBusy(true);setError("");setHistory([])
    try{
      const result=await supabase.rpc("attendance_history",{p_visit:visit.id})
      if(request!==generation.current)return
      if(result.error)throw new Error(result.error.message)
      setEditing(visit);setHistory(result.data);setStart(organizationLocalTime(visit.check_in,visit.timezone));setEnd(visit.check_out?organizationLocalTime(visit.check_out,visit.timezone):"");setInInstant(visit.check_in);setOutInstant(visit.check_out||"");setInOptions([]);setOutOptions([]);setCorrectBranch(visit.branch_id);setReason("")
    }catch(cause){if(request===generation.current)setError(cause instanceof Error?cause.message:"History unavailable.")}
    finally{if(request===generation.current)setBusy(false)}
  }
  const change=(update:()=>void)=>{generation.current++;autoLoadPending.current=false;markRowsStale(false);setBusy(false);setData(null);setEditing(null);setPage(0);setChild("");setRecent({scope:"",ids:[]});update()}
  const chooseBranch = (value: string) => change(() => {
    selection.current = {id:value, explicit:true, resolved:true}
    autoLoadPending.current = Boolean(value)
    setBranch(value)
  })
  const display=(instant:string|null)=>instant?`${new Date(instant).toLocaleString(undefined,{timeZone:context?.timezone||"UTC"})} (${context?.timezone||"UTC"})`:"No recorded checkout"
  return <div className="space-y-5" data-workspace-ready={context || error ? "/attendance" : undefined}><header className="rj-workspace-banner"><h1 className="rj-heading-1">Attendance</h1><p className="mt-2">Branch-level recorded child presence. Classroom not recorded; this does not verify authorized pickup or staffing ratios.</p></header>
    {error&&<p role="alert">{error} <button className="rj-button rj-button-secondary rj-button-action" onClick={()=>void loadContext()}>Reload access</button></p>}{notice&&<p role="status">{notice}</p>}
    {stale&&<p role="alert">Last verified attendance shown; refresh before making changes. {editing&&"Close history before refreshing the visit list. "}<button className="rj-button rj-button-secondary rj-button-action" disabled={busy||!!editing} onClick={()=>void retrySnapshot()}>Retry attendance refresh</button></p>}
    {!context?<button className="rj-button rj-button-secondary" onClick={()=>void loadContext()}>Load attendance access</button>:<>
      <AttendanceActivation revision={activationRevision} />
      {!context.timezone&&<p>Configure the organization reporting timezone in <Link className="underline" href="/reports">Reports</Link> before recording attendance.</p>}
      {!context.view&&<p>View attendance and separately assigned attendance branches are required. Clinical or schedule assignments do not grant attendance access.</p>}
      {!context.canWrite&&<p>Read-only access. Only eligible visits already open before editing expiry may be checked out. New visits and corrections are unavailable.</p>}
      {context.view&&<>
        <form className="rj-card grid gap-3 p-5 sm:grid-cols-2" onSubmit={event=>{event.preventDefault();void read()}}>
          <h2 {...deepFocusTarget("attendance-filters")} className="rj-heading-2 sm:col-span-2">Find attendance visits</h2>
          <label>Attendance branch<select aria-label="Attendance branch" data-workspace-focus-target="attendance-branch" className="rj-input" value={branch} onChange={event=>chooseBranch(event.target.value)}><option value="">Select branch</option>{context.branches.map(item=><option key={item.id} value={item.id}>{item.name}{item.active?"":" (inactive)"}</option>)}</select></label>
          <label>Name search<input type="search" maxLength={100} className="rj-input" value={search} onChange={event=>change(()=>setSearch(event.target.value))}/></label>
          <label>From local date<input type="date" required className="rj-input" value={from} onChange={event=>change(()=>setFrom(event.target.value))}/></label><label>Through local date<input type="date" required className="rj-input" value={to} onChange={event=>change(()=>setTo(event.target.value))}/></label>
          <div className="flex flex-wrap items-center">
            <label className="flex items-center gap-2"><input type="checkbox" checked={openOnly} onChange={event=>change(()=>{setOpenOnly(event.target.checked);setQueue("all")})}/>All open visits, including older dates</label>
            <ContextTooltip label="What do attendance statuses mean?">Open: no checkout. Checked out: checkout entered. Voided: excluded from counts. Carry-in: started before selected dates.</ContextTooltip>
          </div>
          <div className="flex flex-wrap gap-3"><button className="rj-button rj-button-primary" disabled={busy||staleContext||!filtersReady}>Load visits and child choices</button>{context.reports&&<button type="button" className="rj-button rj-button-secondary" disabled={busy||stale||!current||!filtersReady} onClick={()=>void read(true)}>Export this page</button>}</div>
          {context.branches.length>1&&!branch&&<p role="status" className="sm:col-span-2">Choose an attendance branch to load its visits and child choices.</p>}
          {branch&&context.timezone&&!filtersReady&&<p className="sm:col-span-2">Choose a valid date range (up to 366 days).</p>}
          {busy&&!current&&<p role="status" className="sm:col-span-2">Loading attendance…</p>}
        </form>
        {current&&<section className="rj-card space-y-4 p-5" aria-busy={busy}><p><ContextTooltip text={"Page "+(page+1)} label={"Page "+(page+1)+" snapshot time"}>{tooltipTimestamp(current.asOf,current.timezone)}</ContextTooltip> · {current.rows.length} visits · {current.timezone}. Open ≠ verified presence.</p>
          {context.record&&context.canWrite&&checkInChoices.length>0&&<details open className="space-y-3 rounded-xl border p-3"><summary ref={checkInSummary} className="min-h-11 cursor-pointer font-semibold">Quick check-in list</summary>
            <div className="flex flex-wrap items-center gap-1 text-sm"><span>All children remain selectable; not proof of absence or eligibility.</span><ContextTooltip label="About quick check-in order">Saved check-ins move to the end.</ContextTooltip></div>
            <ul ref={checkInQueue} className="grid gap-2 sm:grid-cols-2">{checkInChoices.map(item=><li key={item.id} data-queue-row={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2"><div><span className="font-medium">{item.name}</span>{recentIds.includes(item.id)&&<p className="text-sm">Check-in saved here</p>}</div><button className="rj-button rj-button-secondary" disabled={busy||stale||!context.branches.find(branchItem=>branchItem.id===branch)?.active} aria-label={`Confirm check-in for ${item.name}`} onClick={()=>void mutate("check_in",undefined,item.id)}>Check in</button></li>)}</ul>
          </details>}
          {context.record&&context.canWrite&&<form className="flex flex-wrap items-end gap-3" onSubmit={event=>{event.preventDefault();void mutate("check_in")}}><label>Child for check-in<select required className="rj-input" value={child} onChange={event=>setChild(event.target.value)}><option value="">Search above or select a current child</option>{checkInChoices.map(item=><option key={item.id} value={item.id}>{item.name}{recentIds.includes(item.id)?" (check-in saved here)":""}</option>)}</select></label><button className="rj-button rj-button-primary" disabled={busy||stale||!child||!context.branches.find(item=>item.id===branch)?.active}>Confirm check-in now</button></form>}
          <div className="flex flex-wrap items-center gap-1 text-sm"><span>Up to 100 child choices; narrow search for more.</span><ContextTooltip label="About saving attendance">No automatic attendance changes.</ContextTooltip></div>
          <fieldset className="space-y-2">
            <legend className="font-semibold">Visit queue (loaded page)</legend>
            <div className="flex flex-wrap gap-2">
              {([{id:"all",label:"All loaded visits",count:orderedVisits.length},{id:"attention",label:"Earlier open visits",count:earlierCount},...(!openOnly?[{id:"recorded",label:"Checked out or voided",count:orderedVisits.length-openCount}]:[])] as {id:VisitQueue;label:string;count:number}[]).map(item=><button type="button" key={item.id} aria-pressed={queue===item.id} className={`rj-button ${queue===item.id?"rj-button-primary":"rj-button-secondary"}`} onClick={()=>setQueue(item.id)}>{item.label} ({item.count})</button>)}
            </div>
            <p className="text-sm">Earlier open: no checkout from an earlier local date. Open ≠ verified presence or absence. Checkout now uses server time. Earlier departure? Use History / correct or ask staff with correction access.</p>
          </fieldset>
          <p ref={checkoutProgress} tabIndex={-1} role="status" className="text-sm">{openCount} open · {orderedVisits.length-openCount} closed or voided on this page. Showing {visibleVisits.length} of {orderedVisits.length} loaded.</p>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Recorded branch visits</caption><thead><tr>{["Child","Event branch","Check-in","Check-out","Actions"].map(label=><th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead><tbody ref={checkoutQueue}>{visibleVisits.map(visit=><tr key={visit.id} data-queue-row={visit.id}><td className="border-t p-2">{visit.name}{visit.voided&&<p>Voided — excluded from presence</p>}</td><td className="border-t p-2">{visit.branch_name}<p>Classroom not recorded</p></td><td className="border-t p-2">{display(visit.check_in)}{visit.carry_in&&<p>Carry-in from earlier date</p>}{earlier(visit)&&<p className="font-semibold">Earlier open — review checkout</p>}</td><td className="border-t p-2">{display(visit.check_out)}</td><td className="space-y-2 border-t p-2">{!visit.voided&&!visit.check_out&&context.record&&<button className="rj-button rj-button-secondary" disabled={busy||stale} onClick={()=>void mutate("check_out",visit)}>Confirm check-out now</button>}{context.correct&&<button className="rj-button rj-button-secondary rj-button-action" disabled={busy||stale} onClick={()=>void openHistory(visit)}>History / correct</button>}</td></tr>)}</tbody></table></div>
          {current.rows.length===0?<p>No matching recorded visits. This does not establish absence.</p>:visibleVisits.length===0&&<p>No visits match this queue on the loaded page.</p>}<div className="flex gap-3"><button className="rj-button rj-button-secondary" disabled={busy||staleContext||page===0} onClick={()=>{setPage(page-1);void read(false,page-1)}}>Previous</button><button className="rj-button rj-button-secondary" disabled={busy||staleContext||!current.hasMore} onClick={()=>{setPage(page+1);void read(false,page+1)}}>Next page</button></div><div className="flex items-center gap-1 text-sm"><span>Export: loaded server page, not the display filter; voided visits excluded.</span><ContextTooltip label="About attendance snapshots">Pages and exports are independent snapshots.</ContextTooltip></div>
        </section>}
        {editing&&<section className="rj-card space-y-3 p-5" aria-label="Attendance correction"><h2 className="rj-heading-2">History for {editing.name}</h2><ol className="list-decimal space-y-2 pl-5">{history.map(event=><li key={event.version}>Version {event.version}: {event.action} · {event.branch_name} · recorded {event.recorded_at} · actor {event.actor_id}<p>Effective: {event.check_in} → {event.check_out||"open"}</p>{event.reason&&<p>Reason: {event.reason}</p>}</li>)}</ol>
          <p>Corrections preserve original history and require original and replacement check-in dates within seven local dates in {editing.timezone}. Enter civil times in the recorded organization timezone. Nonexistent clock-change times are rejected; repeated times require an explicit occurrence.</p>
          <label className="block">Corrected branch<select className="rj-input" value={correctBranch} onChange={event=>setCorrectBranch(event.target.value)}>{context.branches.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="block">Check-in local time<input type="datetime-local" step="1" className="rj-input" value={start} onChange={event=>{setStart(event.target.value);setInInstant("");setInOptions([])}}/></label><label className="block">Check-out local time (blank means open)<input type="datetime-local" step="1" className="rj-input" value={end} onChange={event=>{setEnd(event.target.value);setOutInstant("");setOutOptions([])}}/></label>
          {inOptions.length>1&&<label className="block">Check-in occurrence<select className="rj-input" value={inInstant} onChange={event=>setInInstant(event.target.value)}><option value="">Choose the intended occurrence</option>{inOptions.map(value=><option key={value} value={value}>{value} (UTC)</option>)}</select></label>}
          {outOptions.length>1&&<label className="block">Checkout occurrence<select className="rj-input" value={outInstant} onChange={event=>setOutInstant(event.target.value)}><option value="">Choose the intended occurrence</option>{outOptions.map(value=><option key={value} value={value}>{value} (UTC)</option>)}</select></label>}
          <label className="block">Correction or void reason<input className="rj-input" maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>
          <div className="flex flex-wrap gap-3"><button className="rj-button rj-button-primary" disabled={busy||stale||editing.voided||!context.canWrite||reason.trim().length<3} onClick={()=>void mutate("correct",editing)}>Apply reasoned correction</button><button className="rj-button rj-button-danger" disabled={busy||stale||editing.voided||!context.canWrite||reason.trim().length<3} onClick={()=>void mutate("void",editing)}>Void this visit, preserve history</button><button className="rj-button rj-button-secondary rj-button-action" onClick={()=>setEditing(null)}>Close history</button></div>
        </section>}
      </>}
      {!!context.staff.length&&<details id="attendance-branch-access" className="rj-card space-y-3 p-5"><summary className="cursor-pointer font-semibold">Administer attendance branch access</summary><p>Grant attendance permissions in the account editor separately. These branch assignments do not change clinical or classroom access.</p><label className="block">Staff account<select className="rj-input" value={staff} onChange={event=>{setStaff(event.target.value);setScopes(context.scopes.filter(item=>item.user_id===event.target.value).map(item=>item.branch_id))}}><option value="">Select staff</option>{context.staff.map(item=><option key={item.id} value={item.id}>{item.name||item.id}</option>)}</select></label>
        <div className="flex flex-wrap items-center">
          <p className="font-medium">Allowed attendance branches</p>
          <ContextTooltip label="How does attendance branch access work?">Separate from classroom, schedule and care-team assignments. Staff also need attendance permissions.</ContextTooltip>
        </div>
        {context.branches.map(item=><label key={item.id} className="flex gap-2"><input type="checkbox" checked={scopes.includes(item.id)} onChange={event=>setScopes(previous=>event.target.checked?[...previous,item.id]:previous.filter(id=>id!==item.id))}/>{item.name}</label>)}
        <div className="flex flex-wrap gap-2"><button className="rj-button rj-button-secondary" disabled={busy||staleContext||!staff||!context.canWrite} onClick={async()=>{
          if(contextUnverified.current||!verifiedContext.current||!deviceAvailable.current)return
          const request=++generation.current;setBusy(true);setError("")
          try{const result=await supabase.rpc("set_attendance_scope",{p_user:staff,p_branches:scopes,p_expected:context.scopes.filter(item=>item.user_id===staff).map(item=>item.branch_id)});if(request!==generation.current)return;if(result.error)throw new Error(result.error.message);setNotice("Attendance branch access saved.");await loadContext()}
          catch(cause){if(request===generation.current)setError(cause instanceof Error?cause.message:"Unable to save attendance branches.")}
          finally{if(request===generation.current)setBusy(false)}}}>Save attendance branches</button>{staff&&<Link href={`/team-management/${staff}`} className="rj-button rj-button-secondary rj-button-action">Review account grants</Link>}</div>
      </details>}
    </>}
  </div>
}
