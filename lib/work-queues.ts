import { organizationLocalTime } from "./organization-local-time"
import type { MealPlan, Outcome } from "./meal-attendance"

export type VisitQueue = "all" | "attention" | "recorded"
export type VisitFacts = { check_in: string; check_out: string | null; voided: boolean }
export function isOpenVisit(visit: VisitFacts) {
  return !visit.voided && !visit.check_out
}

/** Earlier local-date open records need human review, not an assumed absence or departure. */
export function earlierOpenVisit(visit: VisitFacts, asOf: string, timezone: string) {
  return isOpenVisit(visit) && organizationLocalTime(visit.check_in, timezone).slice(0, 10) <
    organizationLocalTime(asOf, timezone).slice(0, 10)
}
export function visitMatches(visit: VisitFacts, queue: VisitQueue, asOf: string, timezone: string) {
  if (queue === "attention") return earlierOpenVisit(visit, asOf, timezone)
  if (queue === "recorded") return !isOpenVisit(visit)
  return true
}
export type ServiceQueue = "all" | "attention" | "recorded"
export type MealPlanState = "cancelled" | "planned" | "due" | "outstanding" | "review" | "recorded" | "unknown"
/** Null counts/review are restricted or unavailable, never zero. Planned times are civil times in the plan timezone. */
export function mealPlanState(plan: MealPlan, day: string, now: string, canReview: boolean): MealPlanState {
  if (plan.meal_id) {
    if (typeof plan.unrecorded !== "number") return "unknown"
    if (plan.unrecorded > 0) return "outstanding"
    if (canReview && plan.current_review === false) return "review"
    return "recorded"
  }
  if (plan.cancelled_at) return "cancelled"
  const local = organizationLocalTime(now, plan.timezone)
  if (day < local.slice(0, 10) || (day === local.slice(0, 10) && plan.planned_time && plan.planned_time.slice(0, 5) <= local.slice(11, 16))) return "due"
  return "planned"
}
export function mealPlanNeedsAttention(state: MealPlanState) {
  return state === "due" || state === "outstanding" || state === "review"
}
export function outcomeNeedsAttention(outcome: Outcome | undefined) {
  return outcome === undefined || outcome === "unable_to_confirm"
}
