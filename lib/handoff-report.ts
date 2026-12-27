import type { EffectiveCapabilities } from "./effective-capabilities"
import { csvCell } from "./operational-reports"

export const handoffReportAvailable = (caps: EffectiveCapabilities | null) =>
  !!(caps?.handoffs && caps.reports && (caps.owner || (caps.adminDailySummary && (caps.clients || caps.sessions))))

export type HandoffReportFilters = { organizationId: string; userId: string; from: string; to: string; branch: string; class: string; page: number }
type Choice = { branch_id: string; class_id: string; branch_name: string; class_name: string }
type Receipt = Choice & { id: string; sender_name: string; recipient_name: string; local_date: string; timezone: string; cues: string[]; published_at: string; acknowledged_at: string | null }
export type HandoffReport = { organizationId: string; userId: string; asOf: string; timezone: string | null; from: string; to: string; branch: string | null; class: string | null; page: number; hasMore: boolean; choicesTruncated: boolean; choices: Choice[]; rows: Receipt[] }
const uuid = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)
const str = (x: unknown): x is string => typeof x === "string"
const instant = (x: unknown): x is string => str(x) && Number.isFinite(Date.parse(x))
const day = (x: unknown): x is string => str(x) && /^\d{4}-\d{2}-\d{2}$/.test(x)
const timezone = (x: unknown): x is string => {
  if (!str(x)) return false
  try { new Intl.DateTimeFormat("en-US", { timeZone: x }); return true } catch { return false }
}
const choice = (x: unknown): x is Choice => {
  if (!x || typeof x !== "object") return false
  const v = x as Record<string, unknown>
  return uuid(v.branch_id) && uuid(v.class_id) && str(v.branch_name) && str(v.class_name)
}
const receipt = (x: unknown): x is Receipt => {
  if (!choice(x)) return false
  const v = x as unknown as Record<string, unknown>
  return uuid(v.id) && str(v.sender_name) && str(v.recipient_name) && day(v.local_date) && timezone(v.timezone) &&
    Array.isArray(v.cues) && v.cues.length >= 1 && v.cues.length <= 3 && new Set(v.cues).size === v.cues.length &&
    v.cues.every(c => ["tasks", "attendance", "meals"].includes(c)) && instant(v.published_at) &&
    (v.acknowledged_at === null || (instant(v.acknowledged_at) && Date.parse(v.acknowledged_at) >= Date.parse(v.published_at)))
}
export function normalizeHandoffReport(value: unknown, f: HandoffReportFilters): HandoffReport {
  if (!value || typeof value !== "object") throw new Error("Unable to verify report response.")
  const v = value as Record<string, unknown>
  if (v.organizationId !== f.organizationId || v.userId !== f.userId || v.from !== f.from || v.to !== f.to ||
      v.branch !== (f.branch || null) || v.class !== (f.class || null) || v.page !== f.page ||
      !instant(v.asOf) || !(v.timezone === null || timezone(v.timezone)) || typeof v.hasMore !== "boolean" ||
      typeof v.choicesTruncated !== "boolean" || !Array.isArray(v.choices) || v.choices.length > 100 || !v.choices.every(choice) ||
      !Array.isArray(v.rows) || v.rows.length > 100 || !v.rows.every(receipt) ||
      new Set(v.rows.map(row => row.id)).size !== v.rows.length ||
      v.rows.some(row => row.local_date < f.from || row.local_date > f.to || (f.branch && row.branch_id !== f.branch) || (f.class && row.class_id !== f.class)) ||
      (v.hasMore && v.rows.length !== 100)) throw new Error("Unable to verify report response.")
  // Explicitly reconstruct the whitelisted projection; future snapshot fields
  // or source details are never retained on the report or CSV path.
  const pick = (c: Choice): Choice => ({ branch_id: c.branch_id, class_id: c.class_id, branch_name: c.branch_name, class_name: c.class_name })
  return {
    organizationId: f.organizationId, userId: f.userId, from: f.from, to: f.to, branch: f.branch || null, class: f.class || null,
    page: f.page, asOf: v.asOf, timezone: v.timezone, hasMore: v.hasMore, choicesTruncated: v.choicesTruncated,
    choices: v.choices.map(pick),
    rows: v.rows.map(r => ({ ...pick(r), id: r.id, sender_name: r.sender_name, recipient_name: r.recipient_name, local_date: r.local_date, timezone: r.timezone, cues: r.cues, published_at: r.published_at, acknowledged_at: r.acknowledged_at }))
  }
}
export const cueLabels: Record<string, string> = { tasks: "Tasks to review", attendance: "Attendance to review", meals: "Meals to review" }
export const receiptStatus = (r: Receipt) => r.acknowledged_at ? "Acknowledged receipt" : "Pending acknowledgment"
export const handoffLocalTime = (time: string, zone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "medium", timeStyle: "short" }).format(new Date(time))
export function handoffReportCsv(report: HandoffReport): string {
  const headings = ["Report", "Generated at (ISO)", "Current organization timezone", "From publication date", "Through publication date", "Original branch filter ID", "Classroom filter ID", "Page", "More pages at generation", "Context", "Receipt ID", "Publication local date", "Publication timezone", "Original branch", "Original classroom", "Original sender", "Original recipient", "Review cues", "Published time (ISO)", "Receipt status", "Acknowledged time (ISO)"]
  const meta = ["Classroom handoff receipts", report.asOf, report.timezone || "Not configured", report.from, report.to, report.branch || "All visible", report.class || "All visible", String(report.page + 1), report.hasMore ? "Yes" : "No", "Only this page. Receipt only; not reviewed source completion, attendance, meal service or regulatory submission."]
  return "\uFEFF" + [headings, ...report.rows.map(r => [...meta, r.id, r.local_date, r.timezone, r.branch_name, r.class_name, r.sender_name, r.recipient_name, r.cues.map(c => cueLabels[c]).join("; "), r.published_at, receiptStatus(r), r.acknowledged_at || "Not acknowledged"])]
    .map(row => row.map(csvCell).join(",")).join("\r\n")
}
