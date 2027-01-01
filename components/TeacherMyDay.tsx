"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { Bell, CalendarDays, ClipboardCheck, ListChecks, RefreshCw, Users, Utensils } from "lucide-react"
import { ContextTooltip } from "@/components/ContextHelp"
import DeepFocusLink from "@/components/DeepFocusLink"
import { useSchedulingTimezone } from "@/components/SchedulingTimezoneProvider"
import { supabase } from "@/lib/supabase"
import { taskFocusToken } from "@/lib/deep-focus"
import { civilDate } from "@/lib/scheduling-timezone"
import { myDayRoster, myDayTasks, myDaySchedule, myDayScheduleWindow, myDayReportingDate, myDayAttendance, type RosterPreview, type TaskPreview, type SchedulePreview } from "@/lib/my-day"
import type { EffectiveCapabilities } from "@/lib/effective-capabilities"
import styles from "./TeacherMyDay.module.css"

type Read<T> = { state: "loading" | "failed" } | { state: "ready"; value: T }
const loading = { state: "loading" } as const
const failed = { state: "failed" } as const
function confirmed<T>(previous: Read<T>, value: T): Read<T> {
  // Unchanged verified results preserve the existing preview snapshot.
  return previous.state === "ready" && JSON.stringify(previous.value) === JSON.stringify(value)
    ? previous : { state: "ready", value }
}
const readFailed = (what: string) => <p className={styles.muted} role="status">{what} couldn’t be verified. Refresh My Day.</p>
const readLoading = (what: string) => <p className={styles.muted} role="status">Checking {what}…</p>

function Card({ title, icon, tip, children }: { title: string; icon: ReactNode; tip?: string; children: ReactNode }) {
  return <article className={`rj-card ${styles.card}`}>
    <div className={styles.heading}><span className={styles.symbol}>{icon}</span><h3 className="rj-heading-3">{title}</h3>{tip && <ContextTooltip label={"About " + title.toLowerCase()}>{tip}</ContextTooltip>}</div>
    {children}
  </article>
}

/** Only mounted for a currently verified frontline workspace with handoffs.
 * Each preview is independent; permissions remain in the source workspace. */
export default function TeacherMyDay({ caps, name }: { caps: EffectiveCapabilities; name: string }) {
  const { organizationId, userId, reportingToday, reportingTimezone, clinical, attendance, meals, handoffs } = caps
  const { data: clock } = useSchedulingTimezone()
  const timezone = clock?.organizationId === organizationId && clock.userId === userId ? clock.timezone : null
  const [roster, setRoster] = useState<Read<RosterPreview>>(loading)
  const [attendanceAccess, setAttendanceAccess] = useState<Read<boolean>>(loading)
  const [tasks, setTasks] = useState<Read<TaskPreview>>(loading)
  const [schedule, setSchedule] = useState<Read<SchedulePreview>>(loading)
  const [refreshing, setRefreshing] = useState(false)
  const manualRefresh = useRef<(() => void) | null>(null)
  const [scheduleScope, setScheduleScope] = useState("")
  const [now, setNow] = useState(() => new Date().toISOString())
  const date = myDayReportingDate(reportingToday, reportingTimezone, now)
  const taskQueue = `/tasks?queue=attention${date ? "&date=" + encodeURIComponent(date) : ""}`

  useEffect(() => {
    let live = true, active = true, generation = 0, currentTaskRequest = 0
    const scope = { organizationId, userId }
    const invalidate = () => {
      generation++; currentTaskRequest++; setRoster(loading); setAttendanceAccess(loading); setTasks(loading); setSchedule(loading); setScheduleScope(""); setRefreshing(false)
    }
    const readTasks = (): Promise<void> => {
      if (!live || !active || document.hidden) return Promise.resolve()
      const request = ++currentTaskRequest
      const instant = new Date().toISOString()
      setNow(instant)
      if (!date || myDayReportingDate(date, reportingTimezone, instant) !== date) { setTasks(failed); return Promise.resolve() }
      return Promise.resolve(supabase.rpc("task_workspace", { p_date: date, p_page: 0 })).then(result => {
        if (!live || !active || request !== currentTaskRequest) return
        if (result.error || myDayReportingDate(date, reportingTimezone, new Date().toISOString()) !== date) throw new Error("Unverified task day")
        const value = myDayTasks(result.data, scope, date)
        setTasks(previous => confirmed(previous, value))
      }).catch(() => { if (live && active && request === currentTaskRequest) setTasks(failed) })
    }
    const load = () => {
      if (!live || !active || document.hidden) return
      const request = ++generation
      const reads: Promise<void>[] = [readTasks()]
      if (attendance) {
        reads.push(Promise.resolve(supabase.rpc("attendance_context")).then(result => {
          if (!live || !active || request !== generation) return
          if (result.error) throw result.error
          const value = myDayAttendance(result.data, scope)
          setAttendanceAccess(previous => confirmed(previous, value))
        }).catch(() => { if (live && active && request === generation) setAttendanceAccess(failed) }))
      } else setAttendanceAccess(previous => confirmed(previous, false))
      reads.push(Promise.resolve(supabase.rpc("my_day_classrooms", { p_org: organizationId, p_user: userId })).then(result => {
        if (!live || !active || request !== generation) return
        if (result.error) throw result.error
        const value = myDayRoster(result.data, scope)
        setRoster(previous => confirmed(previous, value))
      }).catch(() => { if (live && active && request === generation) setRoster(failed) }))
      if (!timezone) { setSchedule(failed); setScheduleScope("") }
      else reads.push(Promise.resolve().then(async () => {
        const range = myDayScheduleWindow(new Date().toISOString(), timezone)
        // The individual RLS reader is explicitly constrained to the current
        // account, current organization and overlapping scheduling-local day.
        // Group reads use the existing assigned-only RPC. No child names.
        let query = supabase.from("sessions").select("id,status,workflow_intent,session_type,scheduled_start,scheduled_end")
          .eq("organization_id", organizationId).eq("provider_id", userId)
          .lt("scheduled_start", range.end).or(`scheduled_end.gt.${range.start},and(scheduled_end.is.null,scheduled_start.gte.${range.start})`)
          .order("scheduled_start").order("id").range(0, 99)
        if (!clinical) query = query.eq("workflow_intent", "activity")
        const [individual, group] = await Promise.all([
          query,
          supabase.rpc("list_group_activities", { p_from: range.start, p_to: range.end, p_branch: null, p_child: null, p_assigned: true, p_page: 0 }),
        ])
        if (!live || !active || request !== generation) return
        if (individual.error || group.error) throw new Error("Unverified schedule")
        const value = myDaySchedule(individual.data, group.data, range, clinical)
        setSchedule(previous => confirmed(previous, value))
        setScheduleScope(JSON.stringify([organizationId, userId, timezone, clinical, range.date]))
      }).catch(() => { if (live && active && request === generation) { setSchedule(failed); setScheduleScope("") } }))
      void Promise.all(reads).then(() => { if (live && active && request === generation) setRefreshing(false) })
    }
    const onDevice = (event: Event) => {
      active = (event as CustomEvent<string>).detail === "unlocked"
      if (active) load()
      else invalidate()
    }
    const onVisibility = () => {
      // Pausing a background tab is not a security or account-scope change.
      // Discard pending requests, not the last confirmed screen. Revalidate
      // on return; lock, sign-out and scope-change handlers still clear.
      if (document.hidden) { generation++; currentTaskRequest++ }
      else load()
    }
    const onScope = () => { invalidate(); load() }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session || session.user.id !== userId) { active = false; invalidate() }
    })
    manualRefresh.current = () => {
      if (!live || !active || document.hidden) return
      setRefreshing(true); load()
    }
    const initial = window.setTimeout(load, 0)
    const timer = window.setInterval(load, 60_000)
    window.addEventListener("focus", load)
    window.addEventListener("rejoyce:capabilities-changed", onScope)
    window.addEventListener("rejoyce:device-state", onDevice)
    window.addEventListener("rejoyce:task-workspace-refresh", readTasks)
    window.addEventListener("rejoyce:branches-changed", onScope)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      live = false; generation++; currentTaskRequest++; manualRefresh.current = null; subscription.unsubscribe()
      window.clearTimeout(initial); window.clearInterval(timer)
      window.removeEventListener("focus", load)
      window.removeEventListener("rejoyce:capabilities-changed", onScope)
      window.removeEventListener("rejoyce:device-state", onDevice)
      window.removeEventListener("rejoyce:task-workspace-refresh", readTasks)
      window.removeEventListener("rejoyce:branches-changed", onScope)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [organizationId, userId, date, reportingTimezone, timezone, clinical, attendance])

  const roomPreview = roster.state === "ready" ? roster.value : null
  const showAttendance = attendance && attendanceAccess.state === "ready" && attendanceAccess.value === true
  const taskPreview = date && tasks.state === "ready" ? tasks.value : null
  const schedulePreview = schedule.state === "ready" ? schedule.value : null
  const showSchedule = !!timezone && schedulePreview && (() => {
    try { return scheduleScope === JSON.stringify([organizationId, userId, timezone, clinical, civilDate(now, timezone)]) } catch { return false }
  })()
  const formatTime = (instant: string) => new Date(instant).toLocaleTimeString(undefined, { timeZone: timezone || undefined, hour: "numeric", minute: "2-digit", timeZoneName: "short" })

  return <section aria-labelledby="my-day-title" className={styles.root} data-my-day>
    <header className={`rj-workspace-wash ${styles.hero}`}>
      <div className={styles.heroTop}>
        <div><h1 className={styles.title} id="my-day-title">My Day</h1>
          <p className={styles.welcome}>Welcome back{name ? ", " + name : ""}.</p></div>
        <button type="button" className="rj-button rj-button-secondary" aria-busy={refreshing} disabled={refreshing} onClick={() => manualRefresh.current?.()}><RefreshCw size={17} aria-hidden="true" /> Refresh My Day</button>
      </div>
      {date && <p className={styles.date}><ContextTooltip text={date} label={date + " · reporting timezone"}>{reportingTimezone || "Reporting date"}</ContextTooltip></p>}
      <nav aria-label="My Day quick actions" className={styles.quick}>
        <Link href={taskQueue} className="rj-button rj-button-primary"><ListChecks size={18} aria-hidden="true" /> My tasks</Link>
        {showAttendance && <Link href="/attendance" className="rj-button rj-button-secondary"><ClipboardCheck size={18} aria-hidden="true" /> Attendance</Link>}
        {meals && <Link href="/meals" className="rj-button rj-button-secondary"><Utensils size={18} aria-hidden="true" /> Meals</Link>}
        {handoffs && <button type="button" className="rj-button rj-button-secondary" onClick={() => window.dispatchEvent(new CustomEvent("rejoyce:open-handoffs"))}><Bell size={18} aria-hidden="true" /> Open handoffs</button>}
      </nav>
      {attendance && attendanceAccess.state === "ready" && !attendanceAccess.value && <p className={styles.muted} role="status">Attendance needs an active branch assignment.</p>}
      {attendance && attendanceAccess.state === "failed" && readFailed("Attendance access")}
      {!caps.canWrite && <p role="status" className={styles.muted}>Read-only access. You can review work; saving is unavailable.</p>}
    </header>
    <section className={styles.content} aria-label="My scheduled classrooms and tasks">
      <Card title="My classroom rosters" icon={<Users size={20} aria-hidden="true" />} tip="Suggested staff on active rosters, not current classroom presence. All branches.">
        {roster.state === "loading" ? readLoading("classroom rosters") : roomPreview ? <>
          {!!roomPreview.rows.length ? <ul className={styles.list}>{roomPreview.rows.slice(0, 3).map(room => <li key={room.id} className={styles.row}><strong>{room.name}</strong><span className={styles.muted}>{room.branchName}</span></li>)}</ul>
            : <p className={styles.muted}>No active classroom rosters list you as staff.</p>}
          {(roomPreview.hasMore || roomPreview.rows.length > 3) && <p className={styles.muted}>More rosters available. Ask your administrator to review assignments.</p>}
        </> : readFailed("Classroom rosters")}
      </Card>
      <Card title="My pending tasks" icon={<ListChecks size={20} aria-hidden="true" />} tip="Assigned tasks on the first loaded page. Other pages may contain more.">
        {tasks.state === "loading" ? readLoading("assigned tasks") : taskPreview ? <>
          <p className={styles.muted} role="status">{taskPreview.unverified ? "Some task states couldn’t be verified." : `${taskPreview.pending} pending on first assigned task page${taskPreview.hasMore ? " · more pages available" : ""}`}</p>
          <ul className={styles.list}>{taskPreview.rows.map(task => <li className={styles.row} key={task.id}>
            <DeepFocusLink href={taskQueue} focus={taskFocusToken(task.id)!} className={styles.rowLink}>{task.title}</DeepFocusLink>
          </li>)}</ul>
        </> : readFailed("Assigned tasks")}
        <DeepFocusLink href={taskQueue} focus="task-list" className="rj-button rj-button-secondary">Review pending tasks</DeepFocusLink>
      </Card>
      <Card title="My schedule today" icon={<CalendarDays size={20} aria-hidden="true" />} tip="Scheduled work assigned to you across branches. Attendance is separate.">
        {schedule.state === "loading" ? readLoading("today’s schedule") : showSchedule && schedulePreview ? <>
          {schedulePreview.rows.length ? <ul className={styles.list}>{schedulePreview.rows.map(item => <li className={styles.row} key={item.id}>
            <Link href={item.activity ? "/activity/" + item.id : "/my-sessions"} className={styles.rowLink}>{item.title}</Link>
            <span className={styles.muted}>{formatTime(item.start)}{item.end && " – " + formatTime(item.end)} · {item.status.replaceAll("_", " ")}</span>
          </li>)}</ul> : <p className={styles.muted}>No remaining work found on the loaded schedule page.</p>}
          {schedulePreview.hasMore && <p className={styles.muted}>More scheduled work may be available.</p>}
        </> : timezone ? readFailed("Today’s schedule") : <p role="status" className={styles.muted}>Scheduling timezone unavailable.</p>}
        <Link className="rj-button rj-button-secondary" href="/my-sessions">My scheduled work</Link>
        <Link className="rj-button rj-button-secondary" href="/schedule">Open Calendar</Link>
      </Card>
      {showAttendance && <Card title="Attendance follow-up" icon={<ClipboardCheck size={20} aria-hidden="true" />} tip="An open visit is not verified classroom presence.">
        <DeepFocusLink href="/attendance?queue=attention" focus="attendance-filters" className="rj-button rj-button-secondary">Review earlier open visits</DeepFocusLink>
      </Card>}
      {meals && <Card title="Meal follow-up" icon={<Utensils size={20} aria-hidden="true" />} tip="Review planned services and recorded participation.">
        <DeepFocusLink href="/meals?queue=attention" focus="meal-services" className="rj-button rj-button-secondary">Review meal queue</DeepFocusLink>
      </Card>}
    </section>
  </section>
}
