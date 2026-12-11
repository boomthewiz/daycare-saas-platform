"use client"
import Link from "next/link"
import { useSubscriptionAccess } from "@/lib/use-subscription-access"
export default function PlanLimitsNotice() {
 const { access, error } = useSubscriptionAccess()
 const plan = access?.classroomPlan
 if (error) return <p role="alert">Plan limits could not be checked. Try again before adding people or classes.</p>
 if (!plan) return null
 return <aside className="rj-card space-y-2 p-4" aria-label="Your plan limits">
  <p className="font-semibold">{plan.tier === "free" ? "Free classroom" : "Paid classroom plan"}</p>
  <p>{plan.usage.classrooms}/{plan.limits.classrooms} active classrooms · {plan.usage.children}/{plan.limits.children} active children · {plan.usage.staff}/{plan.limits.staff} staff accounts</p>
  <p>Branches are for organizing your workspace, with no per-branch fee. Staff seats include the owner, pending invitations and locked accounts. Inactive records and history are preserved.</p>
  <p>Center ($49 USD/month) unlocks up to five classrooms, 50 active children and 10 staff accounts, plus meal review and service counts. <Link className="underline" href="/billing">Review limits and upgrade availability</Link></p>
 </aside>
}
