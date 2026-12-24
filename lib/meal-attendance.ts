export const mealSlots = {
  breakfast: "Breakfast",
  am_snack: "Morning snack",
  lunch: "Lunch",
  pm_snack: "Afternoon snack",
  supper: "Supper",
  evening_snack: "Evening snack",
  other: "Other",
} as const

export type Outcome = "participated" | "did_not_participate" | "unable_to_confirm"
export const outcomeLabels: Record<Outcome, string> = {
  participated: "Served",
  did_not_participate: "Not served",
  unable_to_confirm: "Unable to confirm",
}

export type RosterChild = { id: string; name: string; active: boolean }
export type MealPlan = {
  id: string; title: string; kind: string; menu: string; timezone: string; version: number; cancelled_at: string | null
  planned_time?: string | null; meal_id: string | null; current_review: boolean | null; unrecorded: number | null
}
export type MealDay = {
  organizationId: string; userId: string; day: string; classId: string; classVersion: number; classActive: boolean
  canRecord: boolean; canReview: boolean; canWrite: boolean; currentRoster: RosterChild[]; plans: MealPlan[]; hasMore: boolean
}
export type MealContext = {
  organizationId: string; userId: string; owner: boolean; canWrite: boolean; today: string | null; timezone: string | null
  classes: { id: string; name: string; branchId: string; active: boolean }[]
  branches: { id: string; name: string; active: boolean }[]
  canReviewBranches?: string[]
  staff: { id: string; name: string | null; active: boolean }[]
  scopes: { user_id: string; branch_id: string; plan_meals: boolean; record_meals: boolean; review_meals: boolean; version: number }[]
}
export type MealResult = { id: string; child_id: string; child_name: string; outcome: Outcome; version: number; reason: string | null }
export type MealRecord = {
  organizationId: string; userId: string; day: string; id: string; classId: string; timezone: string; version: number; canWrite: boolean
  canRecord: boolean; canReview: boolean; roster: RosterChild[]; currentRoster: RosterChild[]; additionalChildren: RosterChild[]
  servedAt: string; offeredFood: string; currentClassVersion: number; acknowledgedClassVersion: number
  reviewToken: string; reviewCurrent: boolean; reviewNote: string | null; results: MealResult[]
  serviceDetails: { slot: keyof typeof mealSlots; program_staff_meals: number | null; non_program_meals: number | null } | null
}
