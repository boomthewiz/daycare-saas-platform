"use client"

import { ClipboardCheck } from "lucide-react"
import DeepFocusLink from "@/components/DeepFocusLink"
import { usePathname } from "next/navigation"
import { useEffect, useId, useRef, useState } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { taskFocusToken } from "@/lib/deep-focus"
import { supabase } from "@/lib/supabase"

type Checklist = {
  date: string | null
  timezone: string | null
  claimed: boolean
  validForMs: number | null
  attendance: { reviewedAt: string | null } | null
  tasks: { total: number; pending: number; target?: string } | null
  meals?: { planned: number; served: number; childServings: number; needsAttention: number } | null
}

type Action = "read" | "claim" | "acknowledge_attendance"

export default function AdminDailyChecklist() {
  const pathname = usePathname()
  const { data: caps, loading } = useEffectiveCapabilities()
  if (loading || !caps || !(caps.attendance || caps.clients || caps.sessions || (caps.meals && caps.adminDailySummary))) return null

  return <ChecklistControl key={JSON.stringify([caps.organizationId, caps.userId, pathname, caps.attendance, caps.clients, caps.sessions, caps.meals, caps.adminDailySummary])}
    organizationId={caps.organizationId} userId={caps.userId} owner={caps.owner} dashboard={pathname === "/dashboard"} />
}

async function fetchChecklist(organizationId: string, userId: string, action: Action, date: string | null = null) {
  const { data, error } = await supabase.rpc("admin_daily_checklist", {
    p_organization: organizationId, p_user: userId, p_action: action, p_date: date,
  })
  if (error) throw error
  const checklist = data as Checklist | null
  // The summary can represent many items. Resolve a specific target only if
  // the already-authorized Tasks workspace confirms one task on that date.
  if (checklist?.date && checklist.tasks?.total === 1) {
    try {
      const { data: workspace, error: workspaceError } = await supabase.rpc("task_workspace", { p_date: checklist.date, p_page: 0 })
      if (!workspaceError && workspace?.organizationId === organizationId && workspace?.userId === userId &&
        workspace?.date === checklist.date && workspace.manager === true && workspace.hasMore === false &&
        Array.isArray(workspace.rows) && workspace.rows.length === 1) {
        return { ...checklist, tasks: { ...checklist.tasks, target: taskFocusToken(workspace.rows[0]?.id) ?? undefined } }
      }
    } catch {
      // Leave the grouped link usable if the optional target cannot be resolved.
    }
  }
  return checklist
}

function canAutoOpen() {
  return !document.hidden && !document.querySelector("dialog[open], [role=dialog], [data-checklist-block], [data-page-tour] [aria-label='Page walkthrough']")
    && document.activeElement === document.body
}

function ChecklistControl({ organizationId, userId, owner, dashboard }: {
  organizationId: string; userId: string; owner: boolean; dashboard: boolean
}) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const generation = useRef(0)
  const navigating = useRef(false)
  const closeForNavigation = () => { navigating.current = true; dialog.current?.close() }
  const [eligible, setEligible] = useState(false)
  const [data, setData] = useState<Checklist | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const element = dialog.current
    let interacted = false
    const onInteraction = () => { interacted = true }
    const invalidate = () => { generation.current++; element?.close() }
    const onDevice = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== "unlocked") invalidate()
    }
    const onVisibility = () => { if (document.hidden && element?.open) invalidate() }
    document.addEventListener("pointerdown", onInteraction, true)
    document.addEventListener("keydown", onInteraction, true)
    document.addEventListener("input", onInteraction, true)
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("rejoyce:device-state", onDevice)

    const request = ++generation.current
    const timer = window.setTimeout(async () => {
      if (request !== generation.current) return
      try {
        const mode = dashboard && !interacted && canAutoOpen() ? "claim" : "read"
        const result = await fetchChecklist(organizationId, userId, mode)
        if (request !== generation.current) return
        setEligible(!!result)
        setData(result)
        if (result?.claimed && !interacted && canAutoOpen()) element?.showModal()
      } catch {
        if (request === generation.current) setError(true)
      }
    }, 0)

    return () => {
      window.clearTimeout(timer)
      invalidate()
      document.removeEventListener("pointerdown", onInteraction, true)
      document.removeEventListener("keydown", onInteraction, true)
      document.removeEventListener("input", onInteraction, true)
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("rejoyce:device-state", onDevice)
    }
  }, [organizationId, userId, dashboard])

  useEffect(() => {
    if (data?.validForMs == null) return
    const element = dialog.current
    const timer = window.setTimeout(() => {
      // A checklist already on screen expires. The persistent entry loads the new day on demand.
      element?.close()
    }, data.validForMs)
    return () => window.clearTimeout(timer)
  }, [data])

  async function load(action: "claim" | "acknowledge_attendance") {
    const request = ++generation.current
    setBusy(true)
    setError(false)
    try {
      const result = await fetchChecklist(organizationId, userId, action, action === "acknowledge_attendance" ? data?.date : null)
      if (request !== generation.current) return
      setData(result)
      setEligible(!!result)
      if (!result) dialog.current?.close()
    } catch {
      if (request === generation.current) {
        setData(null)
        setError(true)
      }
    } finally {
      if (request === generation.current) setBusy(false)
    }
  }

  return <>
    {(eligible || (owner && error)) && <button ref={trigger} type="button" aria-label="Today’s checklist" title="Today’s checklist"
      className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-teal-800 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2"
      onClick={() => { dialog.current?.showModal(); void load("claim") }}>
      <ClipboardCheck size={19} aria-hidden="true" />
      <span className="hidden lg:inline">Today’s checklist</span>
    </button>}
    <dialog ref={dialog} aria-labelledby={title}
      className="rj-card fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/45"
      onClose={() => {
        if (dialog.current?.open) return
        generation.current++
        setBusy(false)
        if (!navigating.current && trigger.current?.getClientRects().length) trigger.current.focus()
        navigating.current = false
      }}>
      <div className="space-y-4 p-4 sm:p-6">
        <header className="rounded-xl bg-teal-50 px-4 py-3">
          <h2 id={title} className="rj-heading-2 text-teal-900">Today’s checklist</h2>
          {data?.date && !busy && <p className="mt-1 text-sm text-teal-900">{data.date} · {data.timezone}</p>}
        </header>
        {busy && <p role="status">Checking today’s work…</p>}
        {error && !busy && <div role="alert" className="space-y-2">
          <p>Unable to verify today’s checklist.</p>
          <button type="button" className="rj-button rj-button-secondary" onClick={() => void load("claim")}>Try again</button>
        </div>}
        {data && !busy && (!data.date ? <p>Set the organization reporting timezone to load today’s checklist.</p> :
          <ul className="space-y-3">
            {data.attendance && <li className="space-y-2 rounded-xl border border-slate-200 p-3">
              <h3 className="font-semibold">Review today’s attendance</h3>
              <p className="text-sm">{data.attendance.reviewedAt ? "You acknowledged a review today. Check back as attendance changes." : "Personal reminder. Review check-ins and check-outs as they change throughout the day."}</p>
              <div className="flex flex-wrap gap-2">
                <DeepFocusLink href="/attendance" focus="attendance-filters" className="rj-button rj-button-secondary" onNavigate={closeForNavigation}>Open attendance</DeepFocusLink>
                {!data.attendance.reviewedAt && <button type="button" className="rj-button rj-button-secondary"
                  onClick={() => void load("acknowledge_attendance")}>Acknowledge review</button>}
              </div>
            </li>}
            {data.tasks && <li className="space-y-2 rounded-xl border border-slate-200 p-3">
              <h3 className="font-semibold">Check today’s organization tasks</h3>
              <p className="text-sm">{data.tasks.total === 0 ? "No tasks recorded for today." :
                `${data.tasks.pending} pending · ${data.tasks.total - data.tasks.pending} recorded complete`}</p>
              <DeepFocusLink href={`/tasks?date=${encodeURIComponent(data.date)}`} focus={data.tasks.target ?? "task-list"} className="rj-button rj-button-secondary" onNavigate={closeForNavigation}>{data.tasks.target ? "Open task" : "Open tasks"}</DeepFocusLink>
            </li>}
            {data.meals && <li className="space-y-2 rounded-xl border border-slate-200 p-3">
              <h3 className="font-semibold">Review today’s meals</h3>
              <p className="text-sm">{data.meals.planned === 0 ? "No meals recorded or planned in your branches today." :
                `${data.meals.served} of ${data.meals.planned} servings recorded · ${data.meals.needsAttention} need attention`}</p>
              {data.meals.served > 0 && <p className="text-sm">{data.meals.childServings} recorded child servings</p>}
              <DeepFocusLink href="/meals" focus="meal-services" className="rj-button rj-button-secondary" onNavigate={closeForNavigation}>Open meals</DeepFocusLink>
            </li>}
          </ul>)}
        <div className="flex justify-end">
          <button type="button" autoFocus className="rj-button rj-button-primary" onClick={() => dialog.current?.close()}>Not now</button>
        </div>
      </div>
    </dialog>
  </>
}
