"use client"
import {useEffect,useRef,useState} from "react"
import {supabase} from "@/lib/supabase"
import {assignmentReview,type AssignmentReview,type AssignmentReviewAction,type AssignmentReviewRequest} from "@/lib/task-assignment-access"
import {ContextTooltip} from "@/components/ContextHelp"
import {useEffectiveCapabilities} from "@/components/EffectiveCapabilitiesProvider"

type Props = {organizationId:string;userId:string;taskId:string;assigneeId:string}

/** A distinct, optional review of operational recording access. A result
 * does not change the general task, grant access, or record care. */
export default function TaskAssignmentAccessReview(props:Props){
 const {data:caps}=useEffectiveCapabilities()
 const allowed=!!caps&&caps.organizationId===props.organizationId&&caps.userId===props.userId
   &&caps.canWrite&&(caps.clients||caps.sessions)&&(caps.owner||caps.adminDailySummary===true)
 return <>
  <p className="text-sm">Task completion does not record attendance or meals.</p>
  {props.assigneeId&&(allowed
   ? <RecordingAccessControl key={JSON.stringify([props.organizationId,props.userId,props.taskId,props.assigneeId])} {...props}/>
   : <p role="alert" className="text-sm font-semibold">Recording access could not be verified. Check staff permissions before assigning.</p>)}
 </>
}
function RecordingAccessControl({organizationId,userId,taskId,assigneeId}:Props){
 const [action,setAction]=useState<AssignmentReviewAction|"">("")
 const [classId,setClassId]=useState("")
 const [result,setResult]=useState<AssignmentReview|null>(null)
 const [pending,setPending]=useState(false)
 const [failed,setFailed]=useState(false)
 const [retry,setRetry]=useState(0)
 const deviceLocked=useRef(false)
 useEffect(()=>{
  if(!assigneeId || !action)return
  const request:AssignmentReviewRequest={organizationId,userId,taskId,assigneeId,action,classId:classId||null}
  let generation=0,alive=true
  const clear=(unavailable:boolean)=>{generation++;setResult(null);setPending(false);setFailed(unavailable)}
  const refresh=async()=>{
   if(!alive || deviceLocked.current || document.hidden)return
   const token=++generation
   setPending(true);setFailed(false)
   try{
    const {data,error}=await supabase.rpc("task_assignment_access_review",{
     p_org:organizationId,p_user:userId,p_task:taskId,p_assignee:assigneeId,p_action:action,p_class:classId||null
    })
    if(!alive||token!==generation||deviceLocked.current||document.hidden)return
    const next=error?null:assignmentReview(data,request)
    if(!next)throw new Error("Unverified assignment review")
    setResult(next)
   }catch{
    if(alive&&token===generation)clear(true)
   }finally{
    if(alive&&token===generation)setPending(false)
   }
  }
  const focus=()=>{if(!document.hidden)void refresh()}
  const visibility=()=>{if(document.hidden)clear(false);else focus()}
  const capabilitiesChanged=()=>{clear(false);focus()}
  const device=(event:Event)=>{
   deviceLocked.current=(event as CustomEvent<string>).detail!=="unlocked"
   clear(deviceLocked.current)
   if(!deviceLocked.current)focus()
  }
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
   // Do not await additional Supabase calls inside the auth callback.
   if(!alive)return
   if(session?.user.id!==userId){deviceLocked.current=true;clear(true);return}
   clear(false)
   window.setTimeout(focus,0)
  })
  const initial=window.setTimeout(focus,0)
  const timer=window.setInterval(focus,15000)
  window.addEventListener("focus",focus)
  window.addEventListener("rejoyce:device-state",device)
  window.addEventListener("rejoyce:capabilities-changed",capabilitiesChanged)
  document.addEventListener("visibilitychange",visibility)
  return()=>{alive=false;generation++;clearTimeout(initial);clearInterval(timer);subscription.unsubscribe();window.removeEventListener("focus",focus);window.removeEventListener("rejoyce:device-state",device);window.removeEventListener("rejoyce:capabilities-changed",capabilitiesChanged);document.removeEventListener("visibilitychange",visibility)}
 },[organizationId,userId,taskId,assigneeId,action,classId,retry])
 const current=result?.organizationId===organizationId&&result.userId===userId&&result.taskId===taskId&&result.assigneeId===assigneeId&&result.action===action?result:null
 const verified=!pending && !failed && current?.classId===classId && classId ? current : null
 const warning=verified && (!verified.recordingAllowed || !verified.classroomAssigned || !verified.reportingReady)
 return <fieldset className="rj-card min-w-0 max-w-full space-y-2 p-3">
   <legend className="font-semibold">Recording access check <ContextTooltip label="About recording access checks">Optional. Checks current permissions for your chosen classroom, not a linked care record.</ContextTooltip></legend>
   <label className="block text-sm">Work requires
    <select className="rj-input min-w-0 max-w-full" value={action} onChange={event=>{
     const next=event.target.value
     setAction(next==="attendance"||next==="meals"?next:"")
     setClassId("");setResult(null);setFailed(false);setPending(!!next)
    }}><option value="">General task / not checking</option><option value="attendance">Attendance recording</option><option value="meals">Meal recording</option></select>
   </label>
   {action&&<>
    <label className="block text-sm">Classroom to review
     <select className="rj-input min-w-0 max-w-full" value={classId} onChange={event=>{
      setClassId(event.target.value);setPending(true);setFailed(false)
     }}><option value="">Choose classroom</option>
      {classId&&!current?.classes.some(c=>c.id===classId)&&<option value={classId}>Previously selected classroom</option>}
      {current?.classes.map(c=><option key={c.id} value={c.id}>{c.name} · {c.branchName}</option>)}
     </select>
    </label>
    {current?.moreClasses&&<p className="text-sm">First 100 active classrooms shown.</p>}
    {pending&&<p role="status" className="text-sm">Checking recording access…</p>}
    {!pending&&failed&&<p role="alert" className="text-sm font-semibold">Recording access could not be verified. Check staff permissions before assigning.</p>}
    {!pending&&!failed&&current?.classes.length===0&&<p role="alert" className="text-sm font-semibold">No active classroom available for review.</p>}
    {verified&&warning&&<div role="alert" className="space-y-1 text-sm font-semibold">
     {!verified.recordingAllowed&&<p>Recipient lacks {action==="attendance"?"attendance":"meal"} recording access for this branch.</p>}
     {!verified.classroomAssigned&&<p>Recipient is not on this classroom’s staff roster.</p>}
     {!verified.reportingReady&&<p>Reporting timezone is not configured.</p>}
     <p>Review permissions before assigning.</p>
    </div>}
    {verified&&!warning&&<p role="status" className="text-sm font-semibold">Recording permission and classroom assignment verified.</p>}
    <button type="button" className="rj-button rj-button-secondary rj-button-action" disabled={pending} onClick={()=>{if(deviceLocked.current){setFailed(true);return}setPending(true);setFailed(false);setRetry(n=>n+1)}}>Recheck access</button>
   </>}
 </fieldset>
}
