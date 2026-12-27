"use client"

import { useEffect, useState } from "react"
import { ClipboardList, LogOut, Utensils } from "lucide-react"
import DeepFocusLink from "@/components/DeepFocusLink"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"
import { taskWorkflow } from "@/lib/task-workflow"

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
  const [retry,setRetry] = useState(0)
  useEffect(()=>{
    if(!reportingToday)return
    let active=true
    let generation=0
    // Only the current unlocked account's existing authorized RPCs are used.
    // The administrative read action does not claim or acknowledge anything.
    const load=async()=>{
      const request=++generation
      setLoading(true)
      setSummary(null)
      try {
        if(adminDailySummary && (attendance || meals || clients || sessions)){
          const {data,error}=await supabase.rpc("admin_daily_checklist",{p_organization:organizationId,p_user:userId,p_action:"read",p_date:null})
          if(!active || request!==generation || error || data?.date!==reportingToday)return
          setSummary({date:reportingToday,
            taskText:typeof data.tasks?.pending==="number" ? `${data.tasks.pending} organization tasks not marked complete (may include closed tasks)` : null,
            mealText:typeof data.meals?.needsAttention==="number" ? `${data.meals.needsAttention} services flagged by daily summary (includes planned and review requirements)` : null})
        } else if(!adminDailySummary && (attendance || meals || !owner)){
          // The task workspace itself chooses the user's permitted scope; do not infer it from a role.
          const {data,error}=await supabase.rpc("task_workspace",{p_date:reportingToday,p_page:0})
          if(!active || request!==generation || error || data?.organizationId!==organizationId || data?.userId!==userId || data?.date!==reportingToday || !Array.isArray(data.rows))return
          const states=data.rows.map((row:unknown)=>taskWorkflow(data,row).status)
          setSummary({date:reportingToday,taskText:states.includes("unknown") ? null : `${states.filter((status:string)=>status==="pending").length} pending on first ${data.manager?"organization":"assigned"} task page${data.hasMore?" · more pages available":""}`,mealText:null})
        }
      }catch{ /* Keep scope-safe links available without unverified counts. */ }
      finally{if(active && request===generation)setLoading(false)}
    }
    // Avoid an old response reappearing after refresh or auth/scope invalidation.
    const refresh=()=>{if(!document.hidden)void load()}
    const visibility=()=>{if(document.hidden){generation++;setSummary(null);setLoading(false)}else refresh()}
    void load()
    window.addEventListener("focus",refresh)
    window.addEventListener("rejoyce:capabilities-changed",refresh)
    document.addEventListener("visibilitychange",visibility)
    const interval=window.setInterval(refresh,60_000)
    return ()=>{
      active=false
      window.clearInterval(interval)
      window.removeEventListener("focus",refresh)
      window.removeEventListener("rejoyce:capabilities-changed",refresh)
      document.removeEventListener("visibilitychange",visibility)
    }
  },[organizationId,userId,reportingToday,adminDailySummary,attendance,meals,clients,sessions,owner,retry])
  const taskText=summary?.date===reportingToday ? summary?.taskText : null
  const mealText=summary?.date===reportingToday ? summary?.mealText : null
  return <section className="space-y-3" aria-labelledby="handoff-queue-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 id="handoff-queue-title" className="rj-heading-2">Needs attention</h2><p className="text-sm text-[var(--rj-text-secondary)]">Review open work before handing off to the next staff member.</p></div>
      <button type="button" className="rj-button rj-button-secondary" disabled={loading || !reportingToday} onClick={()=>setRetry(value=>value+1)}>Refresh handoff overview</button>
    </div>
    {loading && <p role="status" className="text-sm">Checking available work counts…</p>}
    <ul className="grid gap-3 md:grid-cols-3">
      <li className="rj-card flex min-w-0 flex-col gap-3 p-4"><h3 className="flex items-center gap-2 font-semibold"><ClipboardList size={20} aria-hidden="true" /> Task handoff</h3>
        <p className="flex-1 text-sm">{taskText ?? "Review pending tasks and check who is assigned."}</p>
        <DeepFocusLink className="rj-button rj-button-secondary" href={`/tasks?queue=attention${reportingToday?`&date=${encodeURIComponent(reportingToday)}`:""}`} focus="task-list">Review pending tasks</DeepFocusLink>
      </li>
      {attendance && <li className="rj-card flex min-w-0 flex-col gap-3 p-4"><h3 className="flex items-center gap-2 font-semibold"><LogOut size={20} aria-hidden="true" /> Attendance</h3>
        <p className="flex-1 text-sm">Check earlier open visits in your authorized branch. An open visit is not verified presence.</p>
        <DeepFocusLink className="rj-button rj-button-secondary" href="/attendance?queue=attention" focus="attendance-filters">Review earlier open visits</DeepFocusLink>
      </li>}
      {meals && <li className="rj-card flex min-w-0 flex-col gap-3 p-4"><h3 className="flex items-center gap-2 font-semibold"><Utensils size={20} aria-hidden="true" /> Food service</h3>
        <p className="flex-1 text-sm">{mealText ?? "Check the selected class for outstanding meal records."}</p>
        <DeepFocusLink className="rj-button rj-button-secondary" href="/meals?queue=attention" focus="meal-services">Review meal queue</DeepFocusLink>
      </li>}
    </ul>
    <p className="text-xs text-[var(--rj-text-secondary)]">This is a work queue, not a signed handoff or complete compliance report. Review the original records before marking work done.</p>
  </section>
}
