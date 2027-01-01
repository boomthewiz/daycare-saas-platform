import { parseTaskDate, taskFocusToken } from "./deep-focus"
import { taskWorkflow } from "./task-workflow"

export const assignmentPageLimit = 3
export const assignmentPollMs = 15000
export type TaskAlert = { key: string; title: string; date: string; page: number; focus: string; href: string }
type AlertPage = { date: string; hasMore: boolean; alerts: TaskAlert[] }
const record = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null

/** Use the exact existing task workspace contract and never infer assignment
 * from a title, historical association, shared group membership, or manager view.
 * Scope is the current organization-local day and loaded pages only. */
export function assignmentAlertPage(value: unknown, organization: string, user: string, page: number, expectedDate?: string): AlertPage | null {
  const workspace = record(value)
  if (!workspace || workspace.organizationId !== organization || workspace.userId !== user ||
      typeof workspace.manager !== "boolean" || typeof workspace.canWrite !== "boolean" ||
      typeof workspace.date !== "string" || !parseTaskDate(workspace.date) || (expectedDate && workspace.date !== expectedDate) ||
      !Array.isArray(workspace.rows) || workspace.rows.length > 50 || typeof workspace.hasMore !== "boolean" ||
      !Number.isSafeInteger(page) || page < 0 || page >= assignmentPageLimit) return null
  const date = workspace.date
  const alerts = workspace.rows.flatMap((item: unknown): TaskAlert[] => {
    const row = record(item)
    if (!row || row.teacher_id !== user || typeof row.title !== "string" || !row.title.trim()) return []
    const focus = taskFocusToken(row.id)
    const flow = taskWorkflow(workspace, row)
    if (!focus || flow.contract === "unknown" || flow.assignment !== "individual" || flow.status !== "pending" ||
        (flow.contract === "accountability" && record(row.accountability)?.canRespond !== true)) return []
    // Versions distinguish reassignment/reopening; the legacy demo exposes
    // no assignment version, so a task occurrence alerts at most once per day.
    const key = [date, focus, flow.version ?? "legacy"].join(":")
    const href = "/tasks?" + new URLSearchParams({ date, page: String(page), focus, queue: "attention" })
    return [{ key, title: row.title, date, page, focus, href }]
  })
  return { date, hasMore: workspace.hasMore, alerts }
}

export function readAlertKeys(value: unknown): Set<string> {
  return new Set(Array.isArray(value) ? value.filter((key): key is string => typeof key === "string" &&
    /^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}:task-[0-9a-f-]{36}:(legacy|[1-9][0-9]{0,9})$/.test(key)).slice(-600) : [])
}
