"use client"
import { ContextTooltip } from "@/components/ContextHelp"

import { useEffect, useRef, useState } from "react"
import { ClipboardList, LogOut, Utensils } from "lucide-react"
import DeepFocusLink from "@/components/DeepFocusLink"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"
import { taskWorkflow } from "@/lib/task-workflow"
import { retainVerifiedSnapshot, transientReadFailure } from "@/lib/verified-snapshot"

type Summary = { date: string; taskText: string | null; mealText: string | null }
type Access = NonNullable<ReturnType<typeof useEffectiveCapabilities>["data"]>

export default function NeedsAttention() {
  const { data: caps } = useEffectiveCapabilities()
  if (!caps) return null
  return <HandoffQueue key={JSON.stringify([caps.organizationId,caps.userId,caps.reportingToday,caps.clients,caps.sessions,caps.attendance,caps.meals,caps.adminDailySummary,caps.owner])} caps={caps} />
}

function HandoffQueue({caps}: { caps: Access }) {
  const { organizationId,userId,reportingToday,adminDailySummary,attendance,meals,clients,sessions,owner } = caps
  const [summary,setSummary] = useState<Summary | null>(null)
  const [loading,setLoading] = useState(false)
  const [issue,setIssue] = useState("")
  const verified=useRef<Summary|null>(null)
  const [retry,setRetry] = useState(0)
  useEffect(()=>{
    if(!reportingToday)return
    let active=true
    let unlocked=true
    let generation=0
    let pending=false
    const clear=()=>{
      generation++;pending=false;verified.current=null
      setSummary(null);setLoading(false);setIssue("")
    }
    const fail=(temporary:boolean)=>{
      if(temporary && verified.current){setIssue("Last verified counts shown; they may be outdated.");return}
      verified.current=null;setSummary(null);setIssue("Unable to verify work counts.")
    }
    const commit=(next:Summary)=>{
      verified.current=verified.current ? retainVerifiedSnapshot(verified.current,next) : next
      setSummary(verified.current);setIssue("")
    }
    // Only the current unlocked account's existing authorized RPCs are used.
    // The administrative read action does not claim or acknowledge anything.
    const load=async()=>{
      if(!unlocked || pending)return
      const request=++generation
      pending=true
      if(!verified.current)setLoading(true)
      try {
        if(adminDailySummary && (attendance || meals || clients || sessions)){
          const result=await supabase.rpc("admin_daily_checklist",{p_organization:organizationId,p_user:userId,p_action:"read",p_date:null})
          const {data,error}=result
          if(!active || request!==generation || !unlocked)return
          if(error || data?.date!==reportingToday){fail(!!error && transientReadFailure(result.status,error.code));return}
          commit({date:reportingToday,
            taskText:typeof data.tasks?.pending==="number" ? `${data.tasks.pending} organization tasks not marked complete (may include closed tasks)` : null,
            mealText:typeof data.meals?.needsAttention==="number" ? `${data.meals.needsAttention} services flagged by daily summary (includes planned and review requirements)` : null})
        } else if(!adminDailySummary && (attendance || meals || !owner)){
          // The task workspace itself chooses the user's permitted scope; do not infer it from a role.
          const result=await supabase.rpc("task_workspace",{p_date:reportingToday,p_page:0})
          const {data,error}=result
          if(!active || request!==generation || !unlocked)return
          if(error || data?.organizationId!==organizationId || data?.userId!==userId || data?.date!==reportingToday || !Array.isArray(data.rows)){fail(!!error && transientReadFailure(result.status,error.code));return}
          const states=data.rows.map((row:unknown)=>taskWorkflow(data,row).status)
          commit({date:reportingToday,taskText:states.includes("unknown") ? null : `${states.filter((status:string)=>status==="pending").length} pending on first ${data.manager?"organization":"assigned"} task page${data.hasMore?" · more pages available":""}`,mealText:null})
        }
      }catch{if(active && request===generation && unlocked)fail(false)}
      finally{if(active && request===generation){pending=false;setLoading(false)}}
    }
    const refresh=()=>{if(!document.hidden)void load()}
    const accessChanged=()=>{clear();if(unlocked)refresh()}
    const visibility=()=>{if(document.hidden){generation++;pending=false;setLoading(false)}else refresh()}
    const device=(event:Event)=>{unlocked=(event as CustomEvent<string>).detail==="unlocked";if(unlocked)refresh();else clear()}
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
      if(event==="INITIAL_SESSION")return
      if(!session || session.user.id!==userId){unlocked=false;clear()}
    })
    void load()
    window.addEventListener("focus",refresh)
    window.addEventListener("rejoyce:capabilities-changed",accessChanged)
    window.addEventListener("rejoyce:device-state",device)
    document.addEventListener("visibilitychange",visibility)
    const interval=window.setInterval(refresh,60_000)
    return ()=>{
      active=false
      subscription.unsubscribe()
      window.clearInterval(interval)
      window.removeEventListener("focus",refresh)
      window.removeEventListener("rejoyce:capabilities-changed",accessChanged)
      window.removeEventListener("rejoyce:device-state",device)
      document.removeEventListener("visibilitychange",visibility)
    }
  },[organizationId,userId,reportingToday,adminDailySummary,attendance,meals,clients,sessions,owner,retry])
  const taskText=summary?.date===reportingToday ? summary?.taskText : null
  const mealText=summary?.date===reportingToday ? summary?.mealText : null
  return <section className="space-y-3" aria-labelledby="handoff-queue-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1"><h2 id="handoff-queue-title" className="rj-heading-2">Needs attention</h2><ContextTooltip label="About the handoff overview">Review open work before handoff.</ContextTooltip></div>
      <button type="button" className="rj-button rj-button-secondary" disabled={loading || !reportingToday} onClick={()=>setRetry(value=>value+1)}>Refresh handoff overview</button>
    </div>
    {loading && <p role="status" className="text-sm">Checking available work counts…</p>}
    {issue && <p role="alert" className="text-sm">{issue}</p>}
    <ul className="grid gap-3 md:grid-cols-3">
      <li className="rj-card flex min-w-0 flex-col gap-3 p-4"><h3 className="flex items-center gap-2 font-semibold"><ClipboardList size={20} aria-hidden="true" /> Task handoff</h3>
        <p className="flex-1 text-sm">{taskText ?? "No verified summary count"}</p>
        <DeepFocusLink className="rj-button rj-button-secondary" href={`/tasks?queue=attention${reportingToday?`&date=${encodeURIComponent(reportingToday)}`:""}`} focus="task-list">Review pending tasks</DeepFocusLink>
      </li>
      {attendance && <li className="rj-card flex min-w-0 flex-col gap-3 p-4"><h3 className="flex items-center gap-2 font-semibold"><LogOut size={20} aria-hidden="true" /> Attendance</h3>
        <p className="flex-1 text-sm">Open visit ≠ verified presence.</p>
        <DeepFocusLink className="rj-button rj-button-secondary" href="/attendance?queue=attention" focus="attendance-filters">Review earlier open visits</DeepFocusLink>
      </li>}
      {meals && <li className="rj-card flex min-w-0 flex-col gap-3 p-4"><h3 className="flex items-center gap-2 font-semibold"><Utensils size={20} aria-hidden="true" /> Food service</h3>
        <p className="flex-1 text-sm">{mealText ?? "No verified summary count"}</p>
        <DeepFocusLink className="rj-button rj-button-secondary" href="/meals?queue=attention" focus="meal-services">Review meal queue</DeepFocusLink>
      </li>}
    </ul>
    <p className="text-xs text-[var(--rj-text-secondary)]">Work queue only — not a signed handoff or compliance report. Review source records.</p>
  </section>
}
