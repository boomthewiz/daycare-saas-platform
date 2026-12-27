/** The customer and isolated legacy demo task workspaces deliberately have
 * different RPC contracts. Never infer modern capability from an error or
 * silently retry a failed modern command through a legacy setter. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value)
const isVersion = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < 2147483647
const nullableUuid = (value: unknown): value is string | null => value === null || isUuid(value)
const nullableTimestamp = (value: unknown): value is string | null => value === null || (typeof value === "string" && value.trim().length > 0 && Number.isFinite(Date.parse(value)))
const record = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null

export const taskTransferReasons = [
  { value: "shift_handoff", label: "Shift handoff" },
  { value: "coverage_change", label: "Staff coverage change" },
  { value: "workload_balance", label: "Workload balance" },
] as const
type TransferReason = (typeof taskTransferReasons)[number]["value"]
const isTransferReason = (value: unknown): value is TransferReason => taskTransferReasons.some(reason => reason.value === value)
type Contract = "legacy" | "modern-legacy" | "occurrence" | "accountability" | "unknown"
export type TaskStatus = "pending" | "complete" | "closed" | "unknown"
type Workflow = {
  contract: Contract; status: TaskStatus; canComplete: boolean; canReopen: boolean; canVerify: boolean; canTransfer: boolean
  assignment: "group" | "individual" | null; group: string | null; version: number | null
  closedOutcome: "excused" | "closed_without_completion" | null
  verified: boolean; requiresVerification: boolean; hasResponses: boolean
}
const unknown: Workflow = {
  contract: "unknown", status: "unknown", canComplete: false, canReopen: false, canVerify: false, canTransfer: false,
  assignment: null, group: null, version: null, closedOutcome: null, verified: false, requiresVerification: false, hasResponses: false
}
const modernKeys = ["accountable", "accountability", "batch_id", "task_version", "requires_verification", "verified_at", "task_group_id", "starred", "star_version"]

/** Derive controls only from the exact server-advertised shape. For an
 * unfamiliar/partial modern response keep the task visible but read-only. */
export function taskWorkflow(workspace: unknown, item: unknown): Workflow {
  const context = record(workspace), row = record(item)
  if (!context || !row || !isUuid(context.userId) || !isUuid(context.organizationId) ||
      typeof context.manager !== "boolean" || typeof context.canWrite !== "boolean" ||
      !isUuid(row.id) || !nullableUuid(row.teacher_id) || typeof row.completed !== "boolean") return unknown
  const manager = context.manager, write = context.canWrite, assigned = row.teacher_id === context.userId
  const status = row.completed ? "complete" : "pending"
  const advertisesModern = Object.hasOwn(context, "recurrenceAvailable") || Object.hasOwn(context, "accountabilityAvailable")
  if (!advertisesModern) {
    if (modernKeys.some(key => Object.hasOwn(row, key))) return unknown
    // Exact old workspace, used by the isolated demo. Preserve its original
    // assignment contract; keep already-completed tasks out of reassignment.
    return { ...unknown, contract: "legacy", status, assignment: "individual",
      canComplete: write && (manager || assigned) && !row.completed,
      canReopen: write && (manager || assigned) && row.completed,
      canTransfer: write && manager && !row.completed }
  }
  if (context.recurrenceAvailable !== true || context.accountabilityAvailable !== true ||
      typeof row.accountable !== "boolean" || !nullableUuid(row.batch_id) || !nullableUuid(row.task_group_id) ||
      !isVersion(row.task_version) || typeof row.requires_verification !== "boolean" ||
      !nullableTimestamp(row.verified_at) || ((row.verified_at !== null) && (!row.completed || !row.requires_verification))) return unknown
  const snapshot = record(row.accountability)
  if (!snapshot || (snapshot.assignment !== "individual" && snapshot.assignment !== "group") ||
      typeof snapshot.canRespond !== "boolean" || !Array.isArray(snapshot.responses) ||
      !(snapshot.closedOutcome === null || snapshot.closedOutcome === "excused" || snapshot.closedOutcome === "closed_without_completion")) return unknown
  // A resolved-but-incomplete outcome is not a completed task and must not
  // appear in a pending queue. An inconsistent closed AND completed row must
  // not offer a control that guesses which state is authoritative.
  if (row.completed && snapshot.closedOutcome !== null) return unknown
  const base: Workflow = { ...unknown, status: snapshot.closedOutcome === null ? status : "closed",
    assignment: snapshot.assignment, group: row.task_group_id, version: row.task_version,
    closedOutcome: snapshot.closedOutcome, verified: row.verified_at !== null,
    requiresVerification: row.requires_verification, hasResponses: snapshot.responses.length > 0 }
  if (row.accountable) {
    if (row.batch_id === null || (snapshot.assignment === "group" && row.task_group_id === null)) return unknown
    const authorized = manager || snapshot.canRespond
    return { ...base, contract: "accountability",
      canComplete: write && authorized && base.status === "pending",
      canReopen: write && manager && (base.status === "complete" || base.status === "closed"),
      canVerify: write && manager && base.status === "complete" && base.requiresVerification && !base.verified,
      // The deployed reassign command checks active organization assignees and
      // version, but NOT a classroom target roster. Restrict to a personal
      // controlled batch occurrence with no explicit source/client reference,
      // no outstanding response, and no completed/closed/verified work.
      canTransfer: write && manager && base.status === "pending" && !base.verified &&
        snapshot.assignment === "individual" && row.teacher_id !== null && row.task_group_id === null &&
        row.legacy_reference === false && row.client_name === null && !base.hasResponses }
  }
  if (snapshot.assignment !== "individual" || base.closedOutcome !== null || base.hasResponses) return unknown
  if (row.batch_id !== null) {
    return { ...base, contract: "occurrence",
      canComplete: write && (manager || assigned) && base.status === "pending",
      canReopen: write && (manager || assigned) && base.status === "complete",
      canVerify: write && manager && base.status === "complete" && base.requiresVerification && !base.verified }
  }
  if (row.task_group_id !== null || row.requires_verification || row.verified_at !== null) return unknown
  // An ordinary nonbatch customer row still uses the guarded legacy completion
  // setter. The customer legacy reassignment setter clears completion
  // provenance and lacks a version guard, so do not add a transfer control.
  return { ...base, contract: "modern-legacy",
    canComplete: write && (manager || assigned) && base.status === "pending",
    canReopen: write && (manager || assigned) && base.status === "complete" }
}

export type TaskAction = "complete" | "reopen" | "verify" | "reassign"
export type TaskCommand = {
  rpc: "task_accountability_command" | "change_task_occurrence" | "set_task_completed" | "set_task_owner"
  args: Record<string, unknown>
  receipt: { id: string; version: number } | null
}

export function taskCommand(workspace: unknown, item: unknown, action: TaskAction, operation: string | null, staffId: string | null = null, reason: unknown = null): TaskCommand {
  const context = record(workspace), row = record(item), flow = taskWorkflow(workspace, item)
  if (!context || !row || !isUuid(row.id) ||
      !(({ complete: flow.canComplete, reopen: flow.canReopen, verify: flow.canVerify, reassign: flow.canTransfer })[action] === true)) {
    throw new Error("This task action is not available for the current scope or workflow. Refresh the task.")
  }
  const id = row.id
  if (action === "reassign") {
    if (!nullableUuid(staffId) || staffId === row.teacher_id ||
        (staffId !== null && (!Array.isArray(context.staff) || !context.staff.some(person => record(person)?.id === staffId)))) {
      throw new Error("Select a different active organization staff member.")
    }
    if (flow.contract === "legacy") return { rpc: "set_task_owner", args: { p_task: id, p_user: staffId, p_expected: row.teacher_id }, receipt: null }
    if (staffId === null || !isTransferReason(reason)) throw new Error("Select an incoming staff member and an operational reason.")
  }
  if (flow.contract === "accountability") {
    if (!isUuid(operation) || !isVersion(flow.version)) throw new Error("A versioned task operation is required.")
    // The existing server persists the exact details with the idempotency
    // receipt. The reason is a bounded code; it is not a child note, and the
    // server's current history endpoint does not display this code.
    return { rpc: "task_accountability_command", receipt: { id, version: flow.version + 1 },
      args: { p_task: id, p_version: flow.version, p_action: action,
        p_details: action === "reassign" ? { staffId, reason } : {}, p_operation: operation } }
  }
  if (flow.contract === "occurrence") {
    if (!isVersion(flow.version) || action === "reassign") throw new Error("Versioned occurrence required.")
    return { rpc: "change_task_occurrence", args: { p_task: id, p_version: flow.version, p_action: { complete: "completed", reopen: "reopened", verify: "verified" }[action] }, receipt: null }
  }
  if ((flow.contract === "legacy" || flow.contract === "modern-legacy") && (action === "complete" || action === "reopen")) {
    return { rpc: "set_task_completed", args: { p_task: id, p_expected: row.completed, p_completed: action === "complete" }, receipt: null }
  }
  throw new Error("This task requires a different verified workflow.")
}

export function taskReceiptMatches(command: TaskCommand, value: unknown): boolean {
  if (command.receipt === null) return value === null
  const receipt = record(value)
  return !!receipt && receipt.id === command.receipt.id && receipt.version === command.receipt.version
}
