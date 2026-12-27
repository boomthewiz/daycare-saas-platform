"use client"
import { ContextTooltip } from "@/components/ContextHelp"
import { tooltipTimestamp } from "@/lib/context-tooltip-time"

import { ClipboardCheck, X } from "lucide-react"
import ProfileDisclosure, { type ProfileDisclosureHandle } from "@/components/ProfileDisclosure"
import styles from "./AdminDailyChecklist.module.css"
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

type EntryProps = { fullName: string }

export default function AdminDailyChecklist({ fullName }: EntryProps) {
  const pathname = usePathname()
  const { data: caps, loading } = useEffectiveCapabilities()
  if (loading || !caps || !(caps.attendance || caps.clients || caps.sessions || (caps.meals && caps.adminDailySummary))) {
    return <ProfileDisclosure key={pathname} fullName={fullName} />
  }

  return <ChecklistControl key={JSON.stringify([caps.organizationId, caps.userId, pathname, caps.attendance, caps.clients, caps.sessions, caps.meals, caps.adminDailySummary])}
    organizationId={caps.organizationId} userId={caps.userId} owner={caps.owner} dashboard={pathname === "/dashboard"} fullName={fullName} />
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

function ChecklistControl({ organizationId, userId, owner, dashboard, fullName }: EntryProps & {
  organizationId: string; userId: string; owner: boolean; dashboard: boolean
}) {
  const { data: caps } = useEffectiveCapabilities()
  const title = useId()
  const panelId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const shortcut = useRef<HTMLButtonElement>(null)
  const profile = useRef<ProfileDisclosureHandle>(null)
  const opener = useRef<"profile" | "shortcut">("shortcut")
  function showPanel() {
    const element = dialog.current
    if (!element || element.open) return
    const anchor = profile.current?.bounds()
    if (anchor) {
      const top = Math.max(8, Math.min(Math.round(anchor.bottom + 12), Math.floor(window.innerHeight / 3)))
      element.style.setProperty("--checklist-top", `${top}px`)
      element.style.setProperty("--checklist-right", `${Math.max(12, Math.round(document.documentElement.clientWidth - anchor.right))}px`)
    }
    element.showModal()
    heading.current?.focus({ preventScroll: true })
  }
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
        if (result?.claimed && !interacted && canAutoOpen()) showPanel()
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

  const available = eligible || (owner && error)
  function openFrom(source: "profile" | "shortcut") {
    opener.current = source
    profile.current?.close()
    showPanel()
    void load("claim")
  }

  return <>
    {dashboard && available && <button ref={shortcut} type="button" aria-haspopup="dialog" aria-controls={panelId}
      aria-label="Today’s checklist" title="Today’s checklist"
      className={`${styles.entry} ${caps?.handoffs ? "hidden min-[440px]:inline-flex" : "inline-flex"} size-11 shrink-0 items-center justify-center gap-2 rounded-full text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 min-[440px]:w-auto min-[440px]:px-3`}
      onClick={() => openFrom("shortcut")}>
      <ClipboardCheck size={18} aria-hidden="true" />
      <span className="hidden min-[440px]:inline sm:hidden">Checklist</span>
      <span className="hidden sm:inline">Today’s checklist</span>
    </button>}
    <ProfileDisclosure ref={profile} fullName={fullName} checklistId={available ? panelId : undefined}
      onChecklist={available ? () => openFrom("profile") : undefined} />
    <dialog ref={dialog} id={panelId} aria-labelledby={title} className={styles.panel} data-workspace-popup
      onClose={() => {
        if (dialog.current?.open) return
        generation.current++
        setBusy(false)
        if (!navigating.current) {
          if (opener.current === "shortcut" && shortcut.current?.getClientRects().length) shortcut.current.focus({ preventScroll: true })
          else profile.current?.focus()
        }
        navigating.current = false
      }}>
      <header className={`${styles.banner} rj-workspace-wash`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1"><h2 ref={heading} id={title} tabIndex={-1} className="rj-heading-2 text-[var(--rj-text-primary)]">Today’s checklist</h2><ContextTooltip label="About today’s checklist">Reopen from Profile.</ContextTooltip></div>
          {data?.date && !busy && <p className="mt-1 text-sm break-words text-[var(--rj-text-secondary)]"><ContextTooltip text={data.date} label={data.date+" · checklist timezone"}>{data.timezone || "Timezone not configured"}</ContextTooltip></p>}
        </div>
        <button type="button" aria-label="Close checklist" className={`${styles.dismiss} grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2`}
          onClick={() => dialog.current?.close()}><X size={19} aria-hidden="true" /></button>
      </header>
      <div className={styles.body}>
        {busy && <p role="status">Checking today’s work…</p>}
        {error && !busy && <div role="alert" className="space-y-2">
          <p>Unable to verify today’s checklist.</p>
          <button type="button" className="rj-button rj-button-secondary" onClick={() => void load("claim")}>Try again</button>
        </div>}
        {data && !busy && (!data.date ? <p>Set the organization reporting timezone to load today’s checklist.</p> :
          <ul className="space-y-3">
            {data.attendance && <li className="space-y-2 rounded-2xl border border-[var(--rj-border)] bg-[var(--rj-surface-muted)] p-3">
              <h3 className="font-semibold">Review today’s attendance</h3>
              <p className="text-sm">{data.attendance.reviewedAt ? <><ContextTooltip text="You acknowledged a review today" label="You acknowledged a review today · time">{tooltipTimestamp(data.attendance.reviewedAt,data.timezone)}</ContextTooltip>. Review as records change.</> : "Review check-ins and check-outs. Personal reminder only."}</p>
              <div className="flex flex-wrap gap-2">
                <DeepFocusLink href="/attendance" focus="attendance-filters" className="rj-button rj-button-secondary" onNavigate={closeForNavigation}>Open attendance</DeepFocusLink>
                {!data.attendance.reviewedAt && <button type="button" className="rj-button rj-button-secondary"
                  onClick={() => void load("acknowledge_attendance")}>Acknowledge review</button>}
              </div>
            </li>}
            {data.tasks && <li className="space-y-2 rounded-2xl border border-[var(--rj-border)] bg-[var(--rj-surface-muted)] p-3">
              <h3 className="font-semibold">Check today’s organization tasks</h3>
              <p className="text-sm">{data.tasks.total === 0 ? "No tasks recorded for today." :
                `${data.tasks.pending} pending · ${data.tasks.total - data.tasks.pending} recorded complete`}</p>
              <DeepFocusLink href={`/tasks?date=${encodeURIComponent(data.date)}`} focus={data.tasks.target ?? "task-list"} className="rj-button rj-button-secondary" onNavigate={closeForNavigation}>{data.tasks.target ? "Open task" : "Open tasks"}</DeepFocusLink>
            </li>}
            {data.meals && <li className="space-y-2 rounded-2xl border border-[var(--rj-border)] bg-[var(--rj-surface-muted)] p-3">
              <h3 className="font-semibold">Review today’s meals</h3>
              <p className="text-sm">{data.meals.planned === 0 ? "No meals recorded or planned in your branches today." :
                `${data.meals.served} of ${data.meals.planned} servings recorded · ${data.meals.needsAttention} need attention`}</p>
              {data.meals.served > 0 && <p className="text-sm">{data.meals.childServings} recorded child servings</p>}
              <DeepFocusLink href="/meals" focus="meal-services" className="rj-button rj-button-secondary" onNavigate={closeForNavigation}>Open meals</DeepFocusLink>
            </li>}
          </ul>)}
      </div>
      <footer className={`${styles.footer} justify-end`}>
        <button type="button" className="rj-button rj-button-primary rounded-full" onClick={() => dialog.current?.close()}>Close</button>
      </footer>
    </dialog>
  </>
}
