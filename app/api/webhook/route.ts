import { NextResponse } from "next/server"
import { billingConfig, BillingError, privateBillingHeaders, processBillingEvent } from "@/lib/stripe-classroom-server"

export const runtime = "nodejs"
const response = (data: object, status = 200) => NextResponse.json(data,{status,headers:privateBillingHeaders})
export async function POST(request: Request) {
  let c
  try { c = billingConfig() } catch { return response({error:"Subscription events are unavailable."},503) }
  if (!c) return response({error:"Subscription events are unavailable."},503)
  const signature = request.headers.get("stripe-signature")
  if (!signature) return response({error:"Missing Stripe signature."},400)
  let event
  try { event = c.stripe.webhooks.constructEvent(await request.text(),signature,c.secret) }
  catch { return response({error:"Invalid Stripe signature."},400) }
  try {
    await processBillingEvent(event,c)
    return response({received:true})
  } catch (error) {
    console.error("Stripe event could not be processed",event.type,event.id)
    return response({error:"Stripe event could not be processed."},error instanceof BillingError ? error.status : 503)
  }
}
