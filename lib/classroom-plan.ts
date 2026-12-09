export const paidClassroomPlan = Object.freeze({ name: "Center", amountCents: 4900, currency: "USD", interval: "month", classrooms: 5, children: 50, staff: 10 } as const)
export const freeClassroomPlan = Object.freeze({ classrooms: 1, children: 10, staff: 2, ownerIncluded: true } as const)
export type ClassroomPlan = {
 tier: "free" | "paid"; paidUntil: string | null
 limits: { classrooms: number; children: number; staff: number; /** Staged rollout only: older database versions may send this field. */ locations?: number }
 usage: { classrooms: number; children: number; staff: number; /** Staged rollout only: older database versions may send this field. */ locations?: number }
}
export function capacityWarning(plan: ClassroomPlan | null | undefined, resource: Exclude<keyof ClassroomPlan["limits"], "locations">, additions: number): string | null {
 if (!plan) return null
 if (!Number.isSafeInteger(additions) || additions < 0) return "Unable to verify the number of new records. Preview again."
 const cap = plan.limits[resource], used = plan.usage[resource]
 if (used + additions <= cap) return null
 return `Your ${plan.tier} plan allows ${cap} ${resource}; ${used} are already counted. This would add ${additions}. Reduce the selection or review your plan. Your file and entered work stay here. Staff seats include the owner and pending invitations.`
}
