import { parseTaskDate, taskFocusToken } from "./deep-focus"
import { taskWorkflow } from "./task-workflow"
import { civilDate, dayBoundary, nextCivilDate } from "./scheduling-timezone"

const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
const validId = (id: unknown): id is string => taskFocusToken(id) !== null
const text = (value: unknown): value is string => typeof value === "string" && !!value.trim()
const instant = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value))
type Scope = { organizationId: string; userId: string }
export type RosterLabel = { id: string; name: string; branchId: string; branchName: string }
export type RosterPreview = { rows: RosterLabel[]; hasMore: boolean }
export type TaskPreview = { rows: { id: string; title: string }[]; pending: number; hasMore: boolean; unverified: boolean }
export type SchedulePreview = { rows: { id: string; title: string; start: string; end: string | null; activity: boolean; status: string }[]; hasMore: boolean }

export function myDayRoster(value: unknown, scope: Scope): RosterPreview {
  const data = object(value)
  if (!data || data.organizationId !== scope.organizationId || data.userId !== scope.userId ||
      !Array.isArray(data.rows) || data.rows.length > 100 || typeof data.hasMore !== "boolean") throw new Error("Unverified classroom roster")
  const rows = data.rows.map(item => {
    const row = object(item)
    if (!row || !validId(row.id) || !text(row.name) || !validId(row.branch_id) || !text(row.branch_name)) throw new Error("Unverified classroom label")
    return { id: row.id, name: row.name, branchId: row.branch_id, branchName: row.branch_name }
  })
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("Ambiguous classroom roster")
  return { rows, hasMore: data.hasMore }
}

/** A view grant alone is not a usable attendance branch assignment. Use
 * the existing attendance reader so the quick action follows its own scope. */
export function myDayAttendance(value: unknown, scope: Scope): boolean {
  const data = object(value)
  if (!data || data.organizationId !== scope.organizationId || data.userId !== scope.userId ||
      typeof data.view !== "boolean" || !Array.isArray(data.branches)) throw new Error("Unverified attendance scope")
  const branches = data.branches.map(item => {
    const row = object(item)
    if (!row || !validId(row.id) || !text(row.name) || typeof row.active !== "boolean") throw new Error("Unverified attendance branch")
    return { id: row.id, active: row.active }
  })
  if (new Set(branches.map(branch => branch.id)).size !== branches.length) throw new Error("Ambiguous attendance branch")
  return data.view === true && branches.some(branch => branch.active)
}

export function myDayTasks(value: unknown, scope: Scope, date: string): TaskPreview {
  const data = object(value)
  if (!parseTaskDate(date) || !data || data.organizationId !== scope.organizationId || data.userId !== scope.userId ||
      data.date !== date || !Array.isArray(data.rows) || typeof data.manager !== "boolean" || typeof data.hasMore !== "boolean") throw new Error("Unverified assigned task page")
  // A management-wide page is not an authoritative assigned-task queue.
  // Keep the task workspace link but decline to make a personal claim.
  if (data.manager) throw new Error("Personal task queue not available")
  const rows: TaskPreview["rows"] = []
  let unverified = false
  for (const item of data.rows) {
    const row = object(item), flow = taskWorkflow(data, item)
    const eligibleGroup = flow.assignment === "group" && object(row?.accountability)?.canRespond === true
    if (!row || !validId(row.id) || !text(row.title) || flow.status === "unknown" ||
        (row.teacher_id !== scope.userId && !eligibleGroup)) { unverified = true; continue }
    if (flow.status === "pending") rows.push({ id: row.id, title: row.title })
  }
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("Ambiguous assigned task page")
  return { rows: rows.slice(0, 3), pending: rows.length, hasMore: data.hasMore, unverified }
}

/** The server's reporting date is the only accepted task date. A midnight
 * boundary or mismatched device clock suppresses a stale preview until refresh. */
export function myDayReportingDate(serverDate: string | null, timezone: string | null, now: string) {
  const date = parseTaskDate(serverDate)
  if (!date || !timezone) return ""
  try { return date === civilDate(now, timezone) ? date : "" } catch { return "" }
}
export function myDayScheduleWindow(now: string, timezone: string) {
  const date = civilDate(now, timezone)
  return { date, start: dayBoundary(date, timezone), end: dayBoundary(nextCivilDate(date), timezone) }
}

export function myDaySchedule(
  individual: unknown, group: unknown, window: ReturnType<typeof myDayScheduleWindow>, clinical: boolean,
): SchedulePreview {
  const grouped = object(group)
  if (!Array.isArray(individual) || !grouped || !Array.isArray(grouped.rows) || typeof grouped.hasMore !== "boolean") throw new Error("Unverified personal schedule")
  const rows: SchedulePreview["rows"] = []
  for (const [items, isGroup] of [[individual, false], [grouped.rows, true]] as const) {
    for (const item of items) {
      const row = object(item)
      if (!row || !validId(row.id) || !text(row.status)) throw new Error("Unverified scheduled work")
      if (!["scheduled", "confirmed", "in_progress", "paused"].includes(row.status)) continue
      if (!instant(row.scheduled_start) || (row.scheduled_end !== null && !instant(row.scheduled_end))) throw new Error("Unverified scheduled time")
      if (Date.parse(row.scheduled_start) >= Date.parse(window.end) ||
          (row.scheduled_end === null ? Date.parse(row.scheduled_start) < Date.parse(window.start) : Date.parse(row.scheduled_end) <= Date.parse(window.start))) continue
      if (row.workflow_intent !== "activity" && row.workflow_intent !== "clinical") throw new Error("Unverified schedule type")
      if (row.workflow_intent === "clinical" && !clinical) continue
      if (isGroup && (row.group_activity !== true || row.workflow_intent !== "activity" || !text(row.activity_title))) throw new Error("Unverified group activity")
      const activity = row.workflow_intent === "activity"
      // Only the schedule label, never child's or staff member's name.
      const title = isGroup && text(row.activity_title) ? row.activity_title : activity && text(row.session_type) ? row.session_type.replaceAll("_", " ").replace(/^./, character => character.toUpperCase()) : activity ? "Individual activity" : "Assigned session"
      rows.push({ id: row.id, title, start: row.scheduled_start, end: row.scheduled_end, activity, status: row.status })
    }
  }
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("Ambiguous scheduled work")
  rows.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.id.localeCompare(b.id))
  return { rows: rows.slice(0, 3), hasMore: individual.length >= 100 || grouped.hasMore || rows.length > 3 }
}
