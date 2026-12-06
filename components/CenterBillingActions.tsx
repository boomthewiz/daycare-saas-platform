"use client"

import { useEffect, useState } from "react"
import { isDemoEnvironment } from "@/lib/demo-environment"
import { supabase } from "@/lib/supabase"
import { centerAnnualAmountCents, coreEarlyAnnualAmountCents, paidClassroomPlan } from "@/lib/classroom-plan"

type Payment = "confirmed" | "pending" | "unpaid" | "expired" | "failed" | "unknown"
type Status = { checkout: boolean; portal: boolean; canRequest: boolean; earlyAnnual?: boolean; payment?: Payment }
type CheckoutReturn = "processing" | "canceled" | null
const requestPaidAccess = "mailto:support@rejoyceapp.com?subject=ReJoyce%20Core%20paid%20access%20request"
type BillingAction = "month" | "year" | "portal"

async function billingRequest(signal?: AbortSignal, action?: BillingAction, earlyAnnual?: boolean, returned?: boolean) {
  const { data:{session} } = await supabase.auth.getSession()
  if (!session) throw new Error("Sign in again to manage billing.")
  const query = action === "portal" ? "?action=portal" :
    action ? "?action=checkout&interval=" + action + (action === "year" && earlyAnnual ? "&offer=early" : "") : returned ? "?checkout=return" : ""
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
  const [returned,setReturned] = useState<CheckoutReturn>(null)
  const [statusError,setStatusError] = useState(false)

  useEffect(() => {
    if (isDemoEnvironment) return
    const controller = new AbortController()
    const checkout = new URLSearchParams(location.search).get("checkout")
    const checkoutReturn = checkout === "processing" || checkout === "canceled" ? checkout : null
    setReturned(checkoutReturn)
    let nextCheck: ReturnType<typeof setTimeout> | undefined
    async function check() {
      try {
        const result = await billingRequest(controller.signal, undefined, undefined, !!checkoutReturn) as Status
        if (controller.signal.aborted) return
        setStatus(result)
        setStatusError(false)
        if (checkoutReturn === "processing" && result.payment === "pending") {
          nextCheck = setTimeout(() => void check(), 10000)
        }
      } catch {
        if (!controller.signal.aborted) setStatusError(true)
      }
    }
    void check()
    return () => {
      controller.abort()
      if (nextCheck) clearTimeout(nextCheck)
    }
  }, [paid])

  async function start(action: BillingAction) {
    setBusy(action);setError("")
    try {
      const result = await billingRequest(undefined,action,status?.earlyAnnual)
      const target = new URL(result.url)
      if (target.protocol !== "https:" || !["checkout.stripe.com","billing.stripe.com"].includes(target.hostname)) throw new Error("Stripe did not return a verified billing link.")
      window.location.assign(target.href)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Billing is unavailable.")
      setBusy(null)
    }
  }

  const payment = status?.payment
  const preventNewCheckout = statusError || (returned === "processing" &&
    (!payment || payment === "pending" || payment === "unknown" || payment === "confirmed"))
  const annualAmount = status?.earlyAnnual ? coreEarlyAnnualAmountCents : centerAnnualAmountCents

  return <section aria-label="Core billing options" className="space-y-3">
    {payment === "confirmed" && <div className="rj-card p-4" role="status">
      <h2 className="font-semibold">Payment confirmed</h2>
      <p>{paid ? "Your Core access is active." : "Stripe received your payment. Your Core access is still being activated. Please don’t pay again."}</p>
    </div>}
    {payment === "failed" && <div className="rj-card p-4" role="alert">
      <h2 className="font-semibold">Payment failed</h2>
      <p>Stripe couldn’t collect the latest payment. Open Manage Stripe billing to review the invoice and update your payment method.</p>
    </div>}
    {payment === "expired" && <div className="rj-card p-4" role="status">
      <h2 className="font-semibold">Checkout expired</h2>
      <p>This checkout ended before payment. You can start again once the previous checkout clears.</p>
    </div>}
    {payment === "unpaid" && <div className="rj-card p-4" role="status">
      <h2 className="font-semibold">Payment not completed</h2>
      <p>You can return to Stripe to finish checkout. Stripe will explain any card or payment errors there.</p>
    </div>}
    {returned === "canceled" && !payment && !statusError && <p role="status">You returned from Checkout. You can review your options below.</p>}
    {returned === "processing" && !statusError && (!payment || payment === "pending") && <div className="rj-card p-4" role="status">
      <h2 className="font-semibold">Checking your payment</h2>
      <p>Stripe is confirming the result. Please don’t pay again while we check.</p>
    </div>}
    {(statusError || (returned && payment === "unknown")) && <div className="rj-card p-4" role="alert">
      <h2 className="font-semibold">We couldn’t verify your billing status</h2>
      <p>Refresh this page to check again. If you’ve already paid, contact support before retrying payment.</p>
    </div>}
    {status?.portal && <button type="button" disabled={!!busy} className="rj-button rj-button-primary" onClick={()=>void start("portal")}>Manage Stripe billing</button>}
    {status?.checkout && !paid && !status.portal && !preventNewCheckout && <div className="flex flex-col gap-3">
      {status.earlyAnnual && <div className="rj-card p-4">
        <p><strong>Limited-time offer: Get Core for $449/year</strong></p>
        <p>Lock in special annual pricing while it’s available.</p>
      </div>}
      <p>Stripe shows any applicable tax and your total before payment.</p>
      <div>
        <button type="button" disabled={!!busy} className="rj-button rj-button-primary" onClick={()=>void start("month")}>Start monthly billing</button>
        <p className="mt-1">USD ${paidClassroomPlan.amountCents/100} / month. Renews monthly until canceled.</p>
      </div>
      <div>
        <button type="button" disabled={!!busy} className="rj-button rj-button-secondary" onClick={()=>void start("year")}>Start annual billing</button>
        <p className="mt-1">USD ${annualAmount/100} / year, paid upfront. Renews yearly until canceled. Save USD ${(12*paidClassroomPlan.amountCents-annualAmount)/100} versus 12 monthly payments.</p>
      </div>
    </div>}
    {!paid && !preventNewCheckout && status?.canRequest && <div className="space-y-2">
      <p><strong>Paid access is coming soon.</strong> You can keep using your current plan.</p>
      <a className="rj-button rj-button-secondary" href={requestPaidAccess}>Request paid access</a>
      <p className="text-sm">Opens a draft email to ReJoyce Support. Please don’t include children’s or staff records.</p>
    </div>}
    {(status?.checkout || status?.portal) && <p>Schedule cancellation anytime and keep access through the end of your billing period. No prorated refunds.</p>}
    {busy && <p role="status">Opening Stripe…</p>}
    {error && <div className="rj-card p-4" role="alert"><h2 className="font-semibold">Couldn’t open Stripe</h2><p>{error}</p></div>}
  </section>
}
