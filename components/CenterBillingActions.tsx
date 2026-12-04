"use client"

import { useEffect, useState } from "react"
import { supabase } from "@/lib/supabase"
import { centerAnnualAmountCents, paidClassroomPlan } from "@/lib/classroom-plan"

type Status = { checkout: boolean; portal: boolean; canRequest: boolean }
const requestPaidAccess = "mailto:support@rejoyceapp.com?subject=ReJoyce%20Center%20paid%20access%20request"
type BillingAction = "month" | "year" | "portal"

async function billingRequest(signal?: AbortSignal, action?: BillingAction) {
  const { data:{session} } = await supabase.auth.getSession()
  if (!session) throw new Error("Sign in again to manage billing.")
  const query = action === "portal" ? "?action=portal" :
    action ? "?action=checkout&interval=" + action : ""
  const response = await fetch("/api/create-subscription" + query,{
    method:action ? "POST" : "GET",cache:"no-store", signal,
    headers:{Authorization:"Bearer " + session.access_token},
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || "Billing is unavailable.")
  return result
}

export default function CenterBillingActions({ paid }: { paid: boolean }) {
  const [status,setStatus] = useState<Status | null>(null)
  const [busy,setBusy] = useState<BillingAction | null>(null)
  const [error,setError] = useState("")
  const [returned,setReturned] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    // Return messaging is informational; only the verified Stripe event grants access.
    if (new URLSearchParams(location.search).get("checkout") === "processing") setReturned(true)
    void billingRequest(controller.signal).then(setStatus).catch(() => {
      if (!controller.signal.aborted) setStatus({checkout:false,portal:false,canRequest:false})
    })
    return () => controller.abort()
  }, [paid])

  async function start(action: BillingAction) {
    setBusy(action);setError("")
    try {
      const result = await billingRequest(undefined,action)
      const target = new URL(result.url)
      if (target.protocol !== "https:" || !["checkout.stripe.com","billing.stripe.com"].includes(target.hostname)) throw new Error("Stripe did not return a verified billing link.")
      window.location.assign(target.href)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Billing is unavailable.")
      setBusy(null)
    }
  }

  return <section aria-label="Center billing options" className="space-y-3">
    {returned && !paid && <p role="status">If you completed payment, Stripe is confirming it. This page will refresh your plan status automatically; do not pay again.</p>}
    {status?.portal && <button type="button" disabled={!!busy} className="rj-button rj-button-primary" onClick={()=>void start("portal")}>Manage Stripe billing</button>}
    {status?.checkout && !paid && !status.portal && <div className="flex flex-col gap-3">
      <p>Stripe shows any applicable tax and your total before payment.</p>
      <div>
        <button type="button" disabled={!!busy} className="rj-button rj-button-primary" onClick={()=>void start("month")}>Start monthly billing</button>
        <p className="mt-1">USD ${paidClassroomPlan.amountCents/100} / month. Renews monthly until canceled.</p>
      </div>
      <div>
        <button type="button" disabled={!!busy} className="rj-button rj-button-secondary" onClick={()=>void start("year")}>Start annual billing</button>
        <p className="mt-1">USD ${centerAnnualAmountCents/100} / year, paid upfront. Renews yearly until canceled. Save USD ${(12*paidClassroomPlan.amountCents-centerAnnualAmountCents)/100} versus 12 monthly payments.</p>
      </div>
    </div>}
    {!paid && !returned && status?.canRequest && <div className="space-y-2">
      <p><strong>Paid access is coming soon.</strong> You can keep using your current plan.</p>
      <a className="rj-button rj-button-secondary" href={requestPaidAccess}>Request paid access</a>
      <p className="text-sm">Opens a draft email to ReJoyce Support. Please don’t include children’s or staff records.</p>
    </div>}
    {busy && <p role="status">Opening Stripe…</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
