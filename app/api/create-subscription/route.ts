import { NextResponse } from "next/server"
import { beginCheckout, billingAccount, billingConfig, BillingError, openPortal, ownerOrganization, privateBillingHeaders, verifyCenterTaxSetup } from "@/lib/stripe-classroom-server"

export const runtime = "nodejs"
const response = (data: object, status = 200) => NextResponse.json(data, { status, headers: privateBillingHeaders })
const failure = (e: unknown) => e instanceof BillingError
  ? response({error:e.message},e.status)
  : response({error:"Billing is temporarily unavailable. Try again or contact support."},503)

export async function GET(request: Request) {
  try {
    const org = await ownerOrganization(request)
    const c = billingConfig()
    if (!c) return response({checkout:false,portal:false,canRequest:true})
    const account = await billingAccount(org,"status")
    const portal = Boolean(account?.subscription && !account.terminal)
    let checkout = false
    if (c.open && !portal) {
      try { await verifyCenterTaxSetup(c); checkout = true } catch { /* Fail closed and show the owner a manual request path. */ }
    }
    return response({checkout,portal,canRequest:!checkout && !portal})
  } catch (e) { return failure(e) }
}
export async function POST(request: Request) {
  try {
    const c = billingConfig()
    if (!c) return response({error:"Paid access is not available yet."},503)
    const org = await ownerOrganization(request,c.site)
    const action = new URL(request.url).searchParams.get("action")
    if (action === "portal") return response({url:await openPortal(org,c)})
    if (action !== "checkout") return response({error:"Unsupported billing action."},400)
    if (!c.open) return response({error:"Paid access is not available yet."},503)
    const interval = new URL(request.url).searchParams.get("interval")
    if (interval !== "month" && interval !== "year") return response({error:"Choose monthly or annual billing."},400)
    return response({url:await beginCheckout(org,c,interval)})
  } catch (e) { return failure(e) }
}
