"use client"
import { ContextTooltip } from "@/components/ContextHelp"
import { tooltipTimestamp } from "@/lib/context-tooltip-time"
import { useSearchParams } from "next/navigation"
import { deepFocusRepeatEvent, deepFocusTarget, parseTaskDate, taskFocusToken, workspacePage } from "@/lib/deep-focus"
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useQueueMotion } from "@/lib/use-queue-motion"
import { supabase } from "@/lib/supabase"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import TaskAssignmentAccessReview from "@/components/TaskAssignmentAccessReview"
import { taskWorkflow, taskCommand, taskReceiptMatches, taskTransferReasons, type TaskAction } from "@/lib/task-workflow"
import { assignmentPollMs } from "@/lib/task-assignment-alerts"
import { retainVerifiedSnapshot, transientReadFailure } from "@/lib/verified-snapshot"
type Task={id:string;teacher_id:string|null;assignee_name:string|null;title:string;description:string|null;completed:boolean;completed_at:string|null;completed_by_name:string|null;due_at:string|null;client_name:string|null;legacy_reference:boolean;legacy_date_only:boolean;verified_at?:string|null;verified_by_name?:string|null;accountability?:{history?:unknown}}
type Result={accountabilityAvailable?:boolean;recurrenceAvailable?:boolean;organizationId:string;userId:string;date:string;timezone:string;manager:boolean;canWrite:boolean;rows:Task[];hasMore:boolean;staff:{id:string;name:string|null}[]}
export default function TasksWorkspace(){
 const params=useSearchParams()
 const [revision,setRevision]=useState(0)
 useEffect(()=>{
  const reset=()=>setRevision(n=>n+1)
  window.addEventListener(deepFocusRepeatEvent,reset)
  return()=>window.removeEventListener(deepFocusRepeatEvent,reset)
 },[])
 const initialDate=parseTaskDate(params.get("date"))
 const focus=params.get("focus")
 const requestedTask=focus?.startsWith("task-") ? taskFocusToken(focus.slice(5)) : null
 const initialPage=workspacePage(params.get("page"))
 const initialQueue=params.get("queue")==="attention" ? "pending" : "all"
 return <TaskList key={JSON.stringify([initialDate,focus,revision,initialQueue,initialPage])} initialDate={initialDate} requestedTask={requestedTask} initialQueue={initialQueue} initialPage={initialPage} />
}
function TaskList({initialDate,requestedTask,initialQueue,initialPage}:{initialDate:string;requestedTask:string|null;initialQueue:"pending"|"all";initialPage:number}){
 const [queue,setQueue]=useState<"all"|"pending"|"complete"|"closed">(initialQueue)
 const progress=useRef<HTMLParagraphElement>(null)
 const {data:caps}=useEffectiveCapabilities()
 const [date,setDate]=useState(initialDate),[page,setPage]=useState(initialPage),[data,setData]=useState<Result|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("")
 const [assigning,setAssigning]=useState<string|null>(null),[assignee,setAssignee]=useState(""),[reason,setReason]=useState(""),[notice,setNotice]=useState("")
 const [stale,setStale]=useState(false)
 const verified=useRef<Result|null>(null),unverified=useRef(false)
 const mutationPending=useRef(false),refreshAfterMutation=useRef(false),operationRetry=useRef<{key:string;operation:string}|null>(null)
 const generation=useRef(0),active=useRef(true),editing=useRef(false),loading=useRef<number|null>(null),scope=caps?`${caps.organizationId}:${caps.userId}`:""
 const queueRef=useQueueMotion<HTMLDivElement>(`${scope}:${date}:${data?.date||""}:${page}:${queue}`)
 const load=useCallback(async(keepCurrent=false,background=false)=>{
  if(!scope||!active.current){verified.current=null;unverified.current=false;setStale(false);setData(null);return}
  if(background&&(document.hidden||editing.current||mutationPending.current||loading.current!==null))return
  const request=++generation.current;loading.current=request
  if(!keepCurrent){verified.current=null;unverified.current=false;setStale(false);setData(null);setError("")}
  if(!background){setBusy(true);setAssigning(null);editing.current=false}
  try{
   const result=await supabase.rpc("task_workspace",{p_date:date||null,p_page:page})
   if(request!==generation.current||!active.current)return
   if(result.error && keepCurrent && verified.current && transientReadFailure(result.status,result.error.code)){
    unverified.current=true;setStale(true);setError("Last verified tasks shown. Refresh before changing them");return
   }
   if(result.error||!result.data||!Array.isArray(result.data.rows))throw new Error(result.error?.message||"Unexpected task response")
   if(result.data.organizationId!==caps?.organizationId||result.data.userId!==caps?.userId)throw new Error("Account changed; reload access")
   if(typeof result.data.date!=="string"||!parseTaskDate(result.data.date)||(date&&result.data.date!==date))throw new Error("Task date was not verified")
   const next=result.data as Result
   const scopeChanged=!!verified.current&&(verified.current.manager!==next.manager||verified.current.canWrite!==next.canWrite)
   if(background&&(document.hidden||editing.current)&&!scopeChanged)return
   if(scopeChanged){editing.current=false;setAssigning(null)}
   verified.current=verified.current ? retainVerifiedSnapshot(verified.current,next):next
   setData(verified.current);unverified.current=false;setStale(false);setError("")
  }catch(cause){if(request===generation.current){verified.current=null;unverified.current=false;setStale(false);setData(null);editing.current=false;setAssigning(null);setError(cause instanceof Error?cause.message:"Unable to load tasks")}}
  finally{if(loading.current===request)loading.current=null;if(request===generation.current&&!background)setBusy(false)}
 },[scope,date,page,caps?.organizationId,caps?.userId])
 useEffect(()=>{
  active.current=true;let live=true;void load()
  const refresh=()=>{if(live&&active.current&&!document.hidden){if(mutationPending.current)refreshAfterMutation.current=true;else void load(true,true)}}
  const invalidate=()=>{active.current=false;generation.current++;loading.current=null;editing.current=false;verified.current=null;unverified.current=false;setStale(false);setData(null);setAssigning(null);setBusy(false)}
  // Explicit capability changes invalidate stale rows; access checks take precedence over preserving a draft.
  const accessChanged=()=>{if(!active.current)return;generation.current++;loading.current=null;editing.current=false;verified.current=null;unverified.current=false;setStale(false);setData(null);setAssigning(null);setBusy(false);if(mutationPending.current){refreshAfterMutation.current=true;return}if(!document.hidden)void load()}
  const device=(event:Event)=>{if((event as CustomEvent<string>).detail==="unlocked"){active.current=true;void load()}else invalidate()}
  const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
   if(event==="SIGNED_OUT"||!session||session.user.id!==caps?.userId)invalidate()
   else window.setTimeout(refresh,0)
  })
  // Only staff views poll. Keep the existing list while verifying so the
  // queue and current focus don't flash/reset; never interrupt reassignment.
  const timer=!caps?.owner?window.setInterval(refresh,assignmentPollMs):null
  window.addEventListener("focus",refresh);window.addEventListener("rejoyce:task-workspace-refresh",refresh);window.addEventListener("rejoyce:capabilities-changed",accessChanged);window.addEventListener("rejoyce:device-state",device);document.addEventListener("visibilitychange",refresh)
  return()=>{live=false;active.current=false;generation.current++;loading.current=null;subscription.unsubscribe();if(timer!==null)window.clearInterval(timer);window.removeEventListener("focus",refresh);window.removeEventListener("rejoyce:task-workspace-refresh",refresh);window.removeEventListener("rejoyce:capabilities-changed",accessChanged);window.removeEventListener("rejoyce:device-state",device);document.removeEventListener("visibilitychange",refresh)}
 },[load,caps?.owner,caps?.userId])
 // Mutations are dispatched solely from explicit controls on this current
 // workspace. A rejected modern command is never retried through a legacy API.
 async function mutate(task:Task,action:TaskAction) {
  if(!active.current || unverified.current || mutationPending.current || !data || data.organizationId!==caps?.organizationId || data.userId!==caps?.userId)return
  if(action!=="reassign" && queue!=="all" && queueRef.current?.contains(document.activeElement))progress.current?.focus({preventScroll:true})
  mutationPending.current=true
  const request=++generation.current;setBusy(true);setError("");setNotice("")
  try{
   let operation=taskWorkflow(data,task).contract==="accountability"?crypto.randomUUID():null
   let command=taskCommand(data,task,action,operation,assignee||null,reason)
   if(operation){
    const key=JSON.stringify([scope,command.rpc,Object.fromEntries(Object.entries(command.args).filter(([name])=>name!=="p_operation"))])
    if(operationRetry.current?.key===key){operation=operationRetry.current.operation;command=taskCommand(data,task,action,operation,assignee||null,reason)}
    operationRetry.current={key,operation}
   }
   const result=await supabase.rpc(command.rpc,command.args)
   if(request!==generation.current)return
   if(result.error || !taskReceiptMatches(command,result.data))throw new Error(result.error?.message||"The task save could not be confirmed. Reload before continuing.")
   operationRetry.current=null
   if(action==="reassign" && command.receipt)setNotice("Assignment saved for this occurrence. The manager action and selected reason code were recorded in its versioned command receipt.")
   await load(action!=="reassign")
  }catch(cause){
   if(request===generation.current){verified.current=null;unverified.current=false;setStale(false);setData(null);editing.current=false;setAssigning(null);setError(cause instanceof Error?cause.message:"Task update was not confirmed. Reload before continuing.")}
  }finally{
   mutationPending.current=false
   const refreshQueued=refreshAfterMutation.current;refreshAfterMutation.current=false
   if(request===generation.current)setBusy(false)
   if(active.current&&(request!==generation.current||refreshQueued))window.dispatchEvent(new Event("rejoyce:task-workspace-refresh"))
  }
 }
 const clearFilterSnapshot=()=>{
  generation.current++;loading.current=null;verified.current=null;unverified.current=false;editing.current=false
  setData(null);setStale(false);setAssigning(null);setError("");setBusy(false)
 }
 const statusOf=(task:Task)=>taskWorkflow(data,task).status
 const counts={all:data?.rows.length??0,pending:data?.rows.filter(task=>statusOf(task)==="pending").length??0,complete:data?.rows.filter(task=>statusOf(task)==="complete").length??0,closed:data?.rows.filter(task=>statusOf(task)==="closed").length??0,unknown:data?.rows.filter(task=>statusOf(task)==="unknown").length??0}
 const queueOptions=[{id:"all",label:"All tasks",count:counts.all},{id:"pending",label:"Pending tasks",count:counts.pending},{id:"complete",label:"Recorded complete",count:counts.complete},{id:"closed",label:"Closed without completion",count:counts.closed}] as const
 return <div className="mx-auto max-w-4xl space-y-4" data-workspace-ready={data || error ? "/tasks" : undefined}><header className="rj-workspace-banner"><div className="flex flex-wrap items-center gap-1"><h1 className="rj-heading-1">Tasks</h1><ContextTooltip label="About task access">Staff: assigned tasks. Authorized managers: organization tasks.</ContextTooltip></div><p className="mt-2 text-sm">Task completion ≠ verified daily care or D5 reporting completeness.</p></header>
  <label className="block">Organization-local task date<input className="rj-input" type="date" value={date||data?.date||""} onChange={e=>{clearFilterSnapshot();setDate(e.target.value);setPage(0)}}/></label>
  <button className="rj-button rj-button-secondary" disabled={busy} onClick={()=>void load(!!data)}>Refresh tasks</button>
  {busy&&<p role="status">Loading tasks…</p>}{notice&&<p role="status" className="text-sm">{notice}</p>}{error&&<div role="alert" className="space-y-2"><p>Tasks unverified: {error}.</p><div className="flex flex-wrap gap-2"><button className="rj-button rj-button-secondary rj-button-action" onClick={()=>void load(!!data)}>Retry tasks</button>{caps?.sessions&&<Link className="rj-button rj-button-secondary rj-button-action" href="/reports">Review reporting timezone</Link>}</div></div>}
  {data&&data.organizationId===caps?.organizationId&&data.userId===caps?.userId&&<><h2 {...deepFocusTarget("task-list")} className="rj-heading-2">{data.manager ? "Organization tasks" : "My assigned tasks"}</h2><p><ContextTooltip text={data.date} label={data.date+" · task timezone"}>{data.timezone}</ContextTooltip> · Page {page+1}</p>
   {requestedTask && date===initialDate && page===initialPage && !data.rows.some(task=>taskFocusToken(task.id)===requestedTask) && <p {...deepFocusTarget(requestedTask)} role="status">The linked task is not available on this task view. You can still review the tasks below.</p>}
   {!data.canWrite&&<p role="status">Editing is currently unavailable. You can review your authorized tasks.</p>}
   {!data.rows.length&&<p>No matching recorded tasks on this page. This does not establish that all care work is complete.</p>}
   <fieldset className="rj-card space-y-2 p-3"><legend className="font-semibold">Task queue (loaded page)</legend><ContextTooltip label="About loaded tasks">Other pages may contain additional tasks.</ContextTooltip>
    <div className="flex flex-wrap gap-2">{queueOptions.filter(item=>item.id!=="closed"||item.count>0||queue==="closed").map(item=><button type="button" className={`rj-button ${queue===item.id?"rj-button-primary":"rj-button-secondary"}`} aria-pressed={queue===item.id} key={item.id} onClick={()=>setQueue(item.id)}>{item.label} ({item.count})</button>)}</div>
    <p ref={progress} tabIndex={-1} role="status" className="text-sm">{counts.pending} pending · {counts.complete} complete on this page{counts.closed>0?` · ${counts.closed} closed without completion`:""}{counts.unknown>0?` · ${counts.unknown} unverified`:""}.</p>
   </fieldset>
   {data.rows.length>0 && !data.rows.some(task=>queue==="all" || statusOf(task)===queue) && <p>No tasks match this queue on the loaded page.</p>}
   <div className="space-y-4" ref={queueRef}>{[...data.rows].filter(task=>queue==="all" || statusOf(task)===queue || taskFocusToken(task.id)===requestedTask).sort((a,b)=>Number(statusOf(a)!=="pending")-Number(statusOf(b)!=="pending")).map(task=>{
    const flow=taskWorkflow(data,task)
    const history=Array.isArray(task.accountability?.history) ? task.accountability.history.flatMap(value=>{
      if(!value || typeof value!=="object")return []
      const event=value as Record<string,unknown>
      return typeof event.action==="string" && typeof event.actor==="string" && typeof event.recordedAt==="string" && Number.isFinite(Date.parse(event.recordedAt)) ? [{action:event.action,actor:event.actor,recordedAt:event.recordedAt}] : []
    }).slice(-8):[]
    return <article data-queue-row={task.id} className="rj-card space-y-2 p-4" key={task.id}><h3 {...(taskFocusToken(task.id) ? deepFocusTarget(taskFocusToken(task.id)!) : {})} className="rj-heading-3">{task.title}</h3>{task.description&&<p>{task.description}</p>}{task.client_name&&<p>Client: {task.client_name}</p>}
    <p>{flow.assignment==="group"?"Assigned to: Shared classroom task":`Assigned to: ${task.assignee_name||"Unassigned — authorized managers only"}`}</p>
    {data.manager&&flow.canTransfer&&(assigning===task.id?<div className="space-y-2">
      <label className="block">Task assignee<select className="rj-input" value={assignee} onChange={event=>setAssignee(event.target.value)}><option value="">{flow.contract==="legacy"?"Unassigned (managers only)":"Choose incoming staff"}</option>{data.staff.map(user=><option key={user.id} value={user.id}>{user.name||user.id}</option>)}</select></label>
      <TaskAssignmentAccessReview key={JSON.stringify([data.organizationId,data.userId,task.id,assignee])} organizationId={data.organizationId} userId={data.userId} taskId={task.id} assigneeId={assignee===task.teacher_id?"":assignee}/>
      {flow.contract==="accountability"&&<><label className="block">Operational reason<select className="rj-input" value={reason} onChange={event=>setReason(event.target.value)}><option value="">Choose a reason</option>{taskTransferReasons.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label><p className="text-sm">This occurrence only; not the series or completion. Reason is recorded.</p></>}
      <div className="flex flex-wrap gap-2"><button type="button" className="rj-button rj-button-secondary" disabled={busy||stale||!data.canWrite||(assignee||null)===task.teacher_id||(flow.contract==="accountability"&&(!assignee||!reason))} onClick={()=>void mutate(task,"reassign")}>Save task assignment</button><button type="button" className="rj-button rj-button-secondary rj-button-action" onClick={()=>{editing.current=false;setAssigning(null)}}>Cancel assignment</button></div>
    </div>:<button type="button" className="rj-button rj-button-secondary rj-button-action" disabled={busy||stale||!data.canWrite} onClick={()=>{editing.current=true;setAssigning(task.id);setAssignee(task.teacher_id||"");setReason("");setNotice("")}}>Review task assignment</button>)}
    {data.manager && flow.status==="pending" && !flow.canTransfer && data.canWrite && flow.contract!=="unknown" && <p className="text-sm">{flow.group || flow.assignment==="group" ? "Classroom transfers need a verified eligible-recipient review. Shared work remains assigned to its classroom." : flow.hasResponses ? "Review recorded responses before transferring this work." : "This task type does not support a verified reassignment here."}</p>}
    {task.legacy_reference&&<p>Legacy child/classroom reference retained; no current client or classroom membership is inferred.</p>}
    <p>Due: {task.legacy_date_only?"Legacy date-only task; original timezone not recorded":task.due_at?new Date(task.due_at).toLocaleString(undefined,{timeZone:data.timezone}):"No due time"}</p>
    <p>{flow.status==="complete"?"Recorded complete":flow.status==="pending"?"Pending":flow.closedOutcome==="excused"?"Excused — not completed":flow.closedOutcome==="closed_without_completion"?"Closed without completion":"Task status unverified — refresh before changing"}</p>
    {flow.status==="complete"&&<div className="space-y-1 text-sm"><p>{task.completed_at?<ContextTooltip text="Completion time" label="Completion time">{tooltipTimestamp(task.completed_at,data.timezone)}</ContextTooltip>:"Completion time: Not recorded"}</p><p>Completed by: {task.completed_by_name||"Not available"}</p>{flow.requiresVerification&&<p>{flow.verified?<>{task.verified_at?<ContextTooltip text="Verified" label="Verified · verification time">{tooltipTimestamp(task.verified_at,data.timezone)}</ContextTooltip>:"Verified · time not recorded"} · {task.verified_by_name||"Actor not available"}</>:"Awaiting manager verification"}</p>}</div>}
    {history.length>0 && flow.contract==="accountability"&&<details className="space-y-1 text-sm"><summary className="cursor-pointer font-semibold">Recent task accountability history</summary><ul className="space-y-1">{history.map((event,index)=><li key={index}>{event.action} · {event.actor} · <ContextTooltip text={new Date(event.recordedAt).toLocaleDateString(undefined,{timeZone:data.timezone})} label={new Date(event.recordedAt).toLocaleDateString(undefined,{timeZone:data.timezone})+" · recorded time of "+event.action}>{tooltipTimestamp(event.recordedAt,data.timezone)}</ContextTooltip></li>)}</ul></details>}
    <div className="flex flex-wrap gap-2">
     {flow.canComplete&&<button type="button" className="rj-button rj-button-secondary" disabled={busy||stale} onClick={()=>void mutate(task,"complete")}>Record completion</button>}
     {flow.canVerify&&<button type="button" className="rj-button rj-button-secondary" disabled={busy||stale} onClick={()=>void mutate(task,"verify")}>Verify completion</button>}
     {flow.canReopen&&<button type="button" className="rj-button rj-button-secondary" disabled={busy||stale} onClick={()=>void mutate(task,"reopen")}>{flow.status==="closed"?"Reopen task":"Mark pending"}</button>}
     {flow.contract==="unknown"&&<p role="status" className="text-sm">Task actions unavailable until its workflow is verified.</p>}
    </div>
   </article>})}</div>
   <nav aria-label="Task pages"><button disabled={busy||!page} onClick={()=>{clearFilterSnapshot();setPage(p=>p-1)}}>Previous tasks</button> · <button disabled={busy||!data.hasMore} onClick={()=>{clearFilterSnapshot();setPage(p=>p+1)}}>Next tasks</button></nav>
  </>}
 </div>
}
