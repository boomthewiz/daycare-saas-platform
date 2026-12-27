"use client"
import { useSearchParams } from "next/navigation"
import { deepFocusRepeatEvent, deepFocusTarget, parseTaskDate, taskFocusToken, workspacePage } from "@/lib/deep-focus"
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useQueueMotion } from "@/lib/use-queue-motion"
import { supabase } from "@/lib/supabase"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
type Task={id:string;teacher_id:string|null;assignee_name:string|null;title:string;description:string|null;completed:boolean;completed_at:string|null;completed_by_name:string|null;due_at:string|null;client_name:string|null;legacy_reference:boolean;legacy_date_only:boolean}
type Result={organizationId:string;userId:string;date:string;timezone:string;manager:boolean;canWrite:boolean;rows:Task[];hasMore:boolean;staff:{id:string;name:string|null}[]}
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
 const [queue,setQueue]=useState<"all"|"pending"|"complete">(initialQueue)
 const progress=useRef<HTMLParagraphElement>(null)
 const {data:caps}=useEffectiveCapabilities()
 const [date,setDate]=useState(initialDate),[page,setPage]=useState(initialPage),[data,setData]=useState<Result|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("")
 const [assigning,setAssigning]=useState<string|null>(null),[assignee,setAssignee]=useState("")
 const generation=useRef(0),scope=caps?`${caps.organizationId}:${caps.userId}`:""
 const queueRef=useQueueMotion<HTMLDivElement>(`${scope}:${date}:${data?.date||""}:${page}:${queue}`)
 const load=useCallback(async(keepCurrent=false)=>{
  const request=++generation.current;if(!keepCurrent)setData(null);setError("");setBusy(false);setAssigning(null)
  if(!scope){setData(null);return}
  setBusy(true)
  try{
   const result=await supabase.rpc("task_workspace",{p_date:date||null,p_page:page})
   if(request!==generation.current)return
   if(result.error||!result.data||!Array.isArray(result.data.rows))throw new Error(result.error?.message||"Unexpected task response")
   if(result.data.organizationId!==caps?.organizationId||result.data.userId!==caps?.userId)throw new Error("Account changed; reload access")
   setData(result.data)
  }catch(cause){if(request===generation.current){setData(null);setError(cause instanceof Error?cause.message:"Unable to load tasks")}}
  finally{if(request===generation.current)setBusy(false)}
 },[scope,date,page,caps?.organizationId,caps?.userId])
 useEffect(()=>{
  const counter=generation;void load()
  const refresh=()=>{if(!document.hidden)void load()}
  const device=(event:Event)=>{if((event as CustomEvent<string>).detail==="unlocked")void load();else{counter.current++;setData(null);setBusy(false)}}
  const {data:{subscription}}=supabase.auth.onAuthStateChange(()=>{counter.current++;setData(null);window.setTimeout(refresh,0)})
  window.addEventListener("focus",refresh);window.addEventListener("rejoyce:device-state",device)
  return()=>{counter.current++;subscription.unsubscribe();window.removeEventListener("focus",refresh);window.removeEventListener("rejoyce:device-state",device)}
 },[load])
 return <div className="mx-auto max-w-4xl space-y-4" data-workspace-ready={data || error ? "/tasks" : undefined}><header className="rj-workspace-banner"><h1 className="rj-heading-1">Tasks</h1>
  <p className="mt-2">Assigned staff see their tasks; authorized child/scheduling managers see organization tasks. This page does not establish daily-care completion or D5 reporting completeness.</p></header>
  <label className="block">Organization-local task date<input className="rj-input" type="date" value={date||data?.date||""} onChange={e=>{setDate(e.target.value);setPage(0)}}/></label>
  <button className="rj-button rj-button-secondary" disabled={busy} onClick={()=>void load()}>Refresh tasks</button>
  {busy&&<p role="status">Loading tasks…</p>}{error&&<p role="alert">Tasks unverified: {error}. <button className="rj-button rj-button-secondary rj-button-action" onClick={()=>void load()}>Retry tasks</button> {caps?.sessions&&<Link className="underline" href="/reports">Review reporting timezone</Link>}</p>}
  {data&&data.organizationId===caps?.organizationId&&data.userId===caps?.userId&&<><h2 {...deepFocusTarget("task-list")} className="rj-heading-2">{data.manager ? "Organization tasks" : "My assigned tasks"}</h2><p>{data.date} · {data.timezone} · {data.manager?"Organization tasks":"My assigned tasks"} · Page {page+1}</p>
   {requestedTask && date===initialDate && page===initialPage && !data.rows.some(task=>taskFocusToken(task.id)===requestedTask) && <p {...deepFocusTarget(requestedTask)} role="status">The linked task is not available on this task view. You can still review the tasks below.</p>}
   {!data.rows.length&&<p>No matching recorded tasks on this page. This does not establish that all care work is complete.</p>}
   <fieldset className="rj-card space-y-2 p-3"><legend className="font-semibold">Task queue (loaded page)</legend>
    <div className="flex flex-wrap gap-2">{([{id:"all",label:"All tasks",count:data.rows.length},{id:"pending",label:"Pending tasks",count:data.rows.filter(task=>!task.completed).length},{id:"complete",label:"Recorded complete",count:data.rows.filter(task=>task.completed).length}] as const).map(item=><button type="button" className={`rj-button ${queue===item.id?"rj-button-primary":"rj-button-secondary"}`} aria-pressed={queue===item.id} key={item.id} onClick={()=>setQueue(item.id)}>{item.label} ({item.count})</button>)}</div>
    <p ref={progress} tabIndex={-1} role="status" className="text-sm">{data.rows.filter(task=>!task.completed).length} pending · {data.rows.filter(task=>task.completed).length} complete on this page. Other pages may contain additional tasks.</p>
   </fieldset>
   {data.rows.length>0 && !data.rows.some(task=>queue==="all" || (queue==="complete" ? task.completed : !task.completed)) && <p>No tasks match this queue on the loaded page.</p>}
   <div className="space-y-4" ref={queueRef}>{[...data.rows].filter(task=>queue==="all" || (queue==="complete" ? task.completed : !task.completed) || taskFocusToken(task.id)===requestedTask).sort((a,b)=>Number(a.completed)-Number(b.completed)).map(task=><article data-queue-row={task.id} className="rj-card space-y-2 p-4" key={task.id}><h3 {...(taskFocusToken(task.id) ? deepFocusTarget(taskFocusToken(task.id)!) : {})} className="rj-heading-3">{task.title}</h3>{task.description&&<p>{task.description}</p>}{task.client_name&&<p>Client: {task.client_name}</p>}
    <p>Assigned to: {task.assignee_name||"Unassigned — authorized managers only"}</p>
    {data.manager&&(assigning===task.id?<div><label className="block">Task assignee<select className="rj-input" value={assignee} onChange={event=>setAssignee(event.target.value)}><option value="">Unassigned (managers only)</option>{data.staff.map(user=><option key={user.id} value={user.id}>{user.name||user.id}</option>)}</select></label><button className="rj-button rj-button-secondary" disabled={busy||!data.canWrite} onClick={async()=>{
      const request=++generation.current;setBusy(true);setError("")
      try{const result=await supabase.rpc("set_task_owner",{p_task:task.id,p_user:assignee||null,p_expected:task.teacher_id});if(request!==generation.current)return;if(result.error)throw new Error(result.error.message);await load()}
      catch(cause){if(request===generation.current)setError(cause instanceof Error?cause.message:"Assignment was not confirmed")}
      finally{if(request===generation.current)setBusy(false)}
    }}>Save task assignment</button> <button className="rj-button rj-button-secondary rj-button-action" onClick={()=>setAssigning(null)}>Cancel assignment</button></div>:<button className="rj-button rj-button-secondary rj-button-action" disabled={busy||!data.canWrite} onClick={()=>{setAssigning(task.id);setAssignee(task.teacher_id||"")}}>Review task assignment</button>)}
    {task.legacy_reference&&<p>Legacy child/classroom reference retained; no current client or classroom membership is inferred.</p>}
    <p>Due: {task.legacy_date_only?"Legacy date-only task; original timezone not recorded":task.due_at?new Date(task.due_at).toLocaleString(undefined,{timeZone:data.timezone}):"No due time"}</p><p>{task.completed?"Recorded complete":"Pending"}</p>
    {task.completed&&<div className="space-y-1 text-sm"><p>Completed at: {task.completed_at?new Date(task.completed_at).toLocaleString(undefined,{timeZone:data.timezone}):"Not recorded"}</p><p>Completed by: {task.completed_by_name||"Not available"}</p></div>}
    <button className="rj-button rj-button-secondary" disabled={busy||!data.canWrite} onClick={async()=>{
     if(queue!=="all" && queueRef.current?.contains(document.activeElement))progress.current?.focus({preventScroll:true})
     const request=++generation.current;setBusy(true);setError("")
     try{const result=await supabase.rpc("set_task_completed",{p_task:task.id,p_expected:task.completed,p_completed:!task.completed});if(request!==generation.current)return;if(result.error)throw new Error(result.error.message);await load(true)}
     catch(cause){if(request===generation.current)setError(cause instanceof Error?cause.message:"Task update was not confirmed")}
     finally{if(request===generation.current)setBusy(false)}
    }}>{task.completed?"Mark pending":"Record completion"}</button>
   </article>)}</div>
   <nav aria-label="Task pages"><button disabled={busy||!page} onClick={()=>setPage(p=>p-1)}>Previous tasks</button> · <button disabled={busy||!data.hasMore} onClick={()=>setPage(p=>p+1)}>Next tasks</button></nav>
  </>}
 </div>
}
