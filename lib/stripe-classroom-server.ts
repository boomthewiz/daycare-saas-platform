import Stripe from "stripe"
import { createHash } from "node:crypto"
import { centerAnnualAmountCents, coreEarlyAnnualAmountCents, paidClassroomPlan } from "@/lib/classroom-plan"
import { isDemoEnvironment } from "@/lib/demo-environment"
import { requireUnlocked } from "@/lib/device-session-server"
import { supabaseAdmin } from "@/lib/supabase-admin"

const SOURCE = "rejoyce_center_v1"
const TAX_POLICY = "stripe_address_v1"
export type BillingInterval = "month" | "year"
const pricing = {
  month: { amount: paidClassroomPlan.amountCents, interval: "month" },
  year: { amount: centerAnnualAmountCents, interval: "year" },
  early_year: { amount: coreEarlyAnnualAmountCents, interval: "year" },
} as const
type PlanCode = keyof typeof pricing
type TaxSetup = { productCode: string; registrationId: string; behavior: "inclusive" | "exclusive" }
const taxUnavailable = () => new BillingError("Paid checkout is not available yet. Request paid access to let us know you're interested.", 503)
export const centerCheckoutAddressOptions = {
  automatic_tax: { enabled: true },
  billing_address_collection: "required",
  customer_update: { address: "auto" },
} as const satisfies Pick<Stripe.Checkout.SessionCreateParams, "automatic_tax" | "billing_address_collection" | "customer_update">
export const privateBillingHeaders = { "Cache-Control": "private, no-store" }
export const stripeBillingEvents = [
  "checkout.session.completed", "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed", "checkout.session.expired",
  "invoice.paid", "invoice.payment_failed",
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
  "charge.refunded", "charge.dispute.created", "radar.early_fraud_warning.created",
] as const

export class BillingError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
export function billingConfig() {
  if (isDemoEnvironment) return null
  const key = process.env.STRIPE_SECRET_KEY
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  const month = process.env.STRIPE_CENTER_MONTHLY_PRICE_ID
  const year = process.env.STRIPE_CENTER_ANNUAL_PRICE_ID
  const earlyYear = process.env.STRIPE_CORE_EARLY_ANNUAL_PRICE_ID
  const earlyOfferCutoff = Date.parse(process.env.REJOYCE_CORE_EARLY_OFFER_CUTOFF ?? "")
  const earlyOfferOpen = process.env.REJOYCE_CORE_EARLY_OFFER_ENABLED === "true"
  const reviewedOrganizations = new Set((process.env.REJOYCE_CORE_TAX_REVIEWED_ORGS ?? "").split(",").map(id => id.trim()).filter(Boolean))
  const portalId = process.env.STRIPE_CENTER_PORTAL_CONFIG_ID
  const scope = process.env.REJOYCE_STRIPE_MODE
  const site = process.env.REJOYCE_STRIPE_RETURN_ORIGIN
  const productCode = process.env.STRIPE_CENTER_PRODUCT_TAX_CODE
  const registrationId = process.env.STRIPE_TEXAS_TAX_REGISTRATION_ID
  const behavior = process.env.REJOYCE_CENTER_PRICE_TAX_BEHAVIOR
  const tax: TaxSetup | null = productCode && /^txcd_[0-9]{8}$/.test(productCode) && productCode !== "txcd_00000000" &&
    registrationId && /^taxreg_[A-Za-z0-9]+$/.test(registrationId) && (behavior === "inclusive" || behavior === "exclusive")
      ? { productCode, registrationId, behavior } : null
  if (!key || !secret?.startsWith("whsec_") || !month?.startsWith("price_") || !year?.startsWith("price_") || month === year ||
      !portalId?.startsWith("bpc_") || !site || (scope !== "test" && scope !== "live")) return null
  if ((earlyYear && (!earlyYear.startsWith("price_") || earlyYear === month || earlyYear === year)) ||
      (earlyOfferOpen && (!earlyYear || !Number.isFinite(earlyOfferCutoff)))) return null
  const live = scope === "live"
  const productionDatabase = "https://lvtabzfkajgicjfexvxx.supabase.co"
  if ((process.env.NEXT_PUBLIC_SUPABASE_URL === productionDatabase) !== live) return null
  if (!live && site === "https://www.rejoyceapp.com") return null
  if (!new RegExp("^(?:rk|sk)_" + scope + "_").test(key)) return null
  const url = new URL(site)
  if (url.origin !== site || url.protocol !== "https:" || (live && site !== "https://www.rejoyceapp.com")) return null
  return { stripe: new Stripe(key, { maxNetworkRetries: 2, timeout: 10_000 }),
    live, secret, priceIds:{month,year,early_year:earlyYear}, portalId, site, tax, earlyOfferCutoff, earlyOfferOpen, reviewedOrganizations, open: process.env.REJOYCE_CHECKOUT_ENABLED === "true" }
}
type Config = NonNullable<ReturnType<typeof billingConfig>>
type Account = {
  customer: string | null; attempt: string | null; attemptedAt: string | null
  interval: PlanCode | null; session: string | null; subscription: string | null; terminal: boolean
}
export async function ownerOrganization(request: Request, site?: string): Promise<string> {
  if (isDemoEnvironment) throw new BillingError("Billing is not available in the demo.", 403)
  if (request.method === "POST" && request.headers.get("origin") !== site) throw new BillingError("Request origin is not allowed.", 403)
  const identity = await requireUnlocked(request)
  if (!identity) throw new BillingError("Sign in and unlock to manage billing.", 401)
  const { data: user, error: userError } = await supabaseAdmin.from("users")
    .select("role, status, organization_id").eq("id", identity.user.id).maybeSingle()
  if (userError) throw new Error("Owner lookup failed")
  if (user?.role !== "owner" || user.status !== "active" || !user.organization_id) throw new BillingError("Only the organization owner can manage billing.", 403)
  return user.organization_id
}
export async function billingAccount(org: string, action: "reserve"|"status"|"customer"|"session", attempt?: string, value?: string) {
  const { data, error } = await supabaseAdmin.rpc("stripe_classroom_checkout", {
    p_org: org, p_action: action, p_attempt: attempt ?? null, p_value: value ?? null,
  })
  if (error) throw new Error("Billing state unavailable")
  return data as Account | null
}
export async function checkoutAnnualPlan(org: string, c: Config): Promise<"year" | "early_year"> {
  if (!c.reviewedOrganizations.has(org)) throw taxUnavailable()
  const account = await billingAccount(org, "status")
  if (account?.attempt && !account.terminal && account.interval === "early_year") return "early_year"
  if (account?.attempt && !account.terminal && account.interval === "year") return "year"
  if (!c.earlyOfferOpen || !c.priceIds.early_year) return "year"
  const { data, error } = await supabaseAdmin.from("organizations")
    .select("created_at").eq("id", org).maybeSingle()
  if (error || !data?.created_at) throw taxUnavailable()
  return Date.parse(data.created_at) <= c.earlyOfferCutoff ? "early_year" : "year"
}

export async function verifyCenterTaxSetup(c: Config, plan: PlanCode = "year") {
  if (!c.open || !c.tax) throw taxUnavailable()
  const { productCode, registrationId, behavior } = c.tax
  const [settings,registration,monthly,annual,earlyAnnual] = await Promise.all([
    c.stripe.tax.settings.retrieve(),
    c.stripe.tax.registrations.retrieve(registrationId),
    c.stripe.prices.retrieve(c.priceIds.month,{expand:["product"]}),
    c.stripe.prices.retrieve(c.priceIds.year,{expand:["product"]}),
    plan === "early_year" && c.priceIds.early_year
      ? c.stripe.prices.retrieve(c.priceIds.early_year,{expand:["product"]})
      : null,
  ]).catch(() => { throw taxUnavailable() })
  const now = Date.now()/1000
  if (settings.livemode !== c.live || settings.status !== "active" ||
      registration.livemode !== c.live || registration.status !== "active" ||
      registration.country !== "US" || registration.country_options.us?.state !== "TX" ||
      registration.country_options.us.type !== "state_sales_tax" || registration.active_from > now ||
      (registration.expires_at !== null && registration.expires_at <= now)) throw taxUnavailable()
  function verifiedProduct(price: Stripe.Price, planCode: PlanCode) {
    const product=price.product
    if (!price.active || price.livemode !== c.live || price.currency !== paidClassroomPlan.currency.toLowerCase() ||
        price.unit_amount !== pricing[planCode].amount || price.recurring?.interval !== pricing[planCode].interval ||
        price.recurring.interval_count !== 1 || price.recurring.usage_type !== "licensed" ||
        price.tax_behavior !== behavior || typeof product === "string" ||
        product.deleted || !product.active || product.livemode !== c.live || product.tax_code !== productCode) throw taxUnavailable()
    return product.id
  }
  const productId = verifiedProduct(monthly, "month")
  if (productId !== verifiedProduct(annual, "year") ||
      (plan === "early_year" && (!earlyAnnual || productId !== verifiedProduct(earlyAnnual, plan)))) throw taxUnavailable()
}

export async function beginCheckout(org: string, c: Config, interval: BillingInterval, offeredEarlyPrice = false) {
  const annualPlan = await checkoutAnnualPlan(org, c)
  const plan = interval === "month" ? "month" : annualPlan
  if (interval === "year" && offeredEarlyPrice !== (plan === "early_year")) {
    throw new BillingError("The annual offer changed. Refresh Billing to see the current price before continuing.", 409)
  }
  await verifyCenterTaxSetup(c, plan)
  const priceId = c.priceIds[plan]
  if (!priceId) throw taxUnavailable()
  let a = await billingAccount(org, "reserve", undefined, plan)
  if (!a?.attempt || !a.attemptedAt || a.subscription) throw new BillingError("Checkout is not available for this workspace. Review your plan or contact support.", 409)
  if (a.interval !== plan) throw new BillingError("An earlier Checkout is pending for another billing interval. Finish it or wait for it to expire before switching.", 409)
  const attempt = a.attempt
  const started = Math.floor(Date.parse(a.attemptedAt) / 1000)
  if (a.customer) {
    // Stripe gives a saved shipping address priority over billing for taxes.
    // ReJoyce does not collect shipping for SaaS; review an unexpected override instead.
    const customer = await c.stripe.customers.retrieve(a.customer)
    if (customer.deleted || customer.shipping?.address) throw taxUnavailable()
  }
  if (a.session) {
    const s = await c.stripe.checkout.sessions.retrieve(a.session)
    if (s.status === "open" && s.customer === a.customer && s.automatic_tax.enabled &&
        s.billing_address_collection === "required" && s.metadata?.tax_policy === TAX_POLICY && s.url) return s.url
    throw new BillingError("Checkout is awaiting confirmation. Refresh billing shortly or contact support.", 409)
  }
  // Fixed request parameters allow safe retry after a Stripe response is lost.
  // Refuse a late replay rather than create a second session past Stripe's idempotency window.
  if (!Number.isFinite(started) || Date.now() / 1000 > started + 15 * 60) throw new BillingError("This checkout attempt needs review. Contact support before trying again.", 409)
  if (!a.customer) {
    const customer = await c.stripe.customers.create({ metadata: { source: SOURCE, workspace_id: org } },
      { idempotencyKey: SOURCE + "_customer_" + attempt })
    a = await billingAccount(org, "customer", attempt, customer.id)
    if (!a?.customer) throw new Error("Could not bind Stripe customer")
  }
  const marker = { source: SOURCE, attempt_id: attempt, plan_code: plan }
  const suffix = [...createHash("sha256").update(attempt).digest().subarray(0,8)].map(byte=>String.fromCharCode(97+byte%26)).join("")
  const session = await c.stripe.checkout.sessions.create({
    mode: "subscription", customer: a.customer, line_items: [{ price: priceId, quantity: 1 }],
    subscription_data: { metadata: marker, billing_mode: { type: "flexible" } },
    ...centerCheckoutAddressOptions, adaptive_pricing: { enabled: false },
    metadata: { ...marker, tax_policy: TAX_POLICY }, integration_identifier: "rejoyce_center_" + suffix,
    expires_at: started + 50 * 60,
    success_url: c.site + "/billing?checkout=processing", cancel_url: c.site + "/billing?checkout=canceled",
  }, { idempotencyKey: SOURCE + "_checkout_" + attempt })
  if (!await billingAccount(org, "session", attempt, session.id) || !session.url) throw new Error("Could not record Stripe checkout")
  return session.url
}
export async function checkoutPaymentStatus(account: Account | null, c: Config, returned: boolean) {
  if (account?.subscription && !account.terminal) {
    const subscription = await c.stripe.subscriptions.retrieve(account.subscription, { expand: ["latest_invoice"] })
    const invoice = subscription.latest_invoice
    if (id(subscription.customer) === account.customer && subscription.livemode === c.live &&
        invoice && typeof invoice !== "string" && invoice.status === "open" && invoice.attempted && invoice.amount_remaining > 0) {
      return "failed"
    }
  }
  if (!returned) return null
  if (!account?.session || !account.customer) return "unknown"
  const session = await c.stripe.checkout.sessions.retrieve(account.session)
  if (session.livemode !== c.live || id(session.customer) !== account.customer ||
      validAttempt(session.metadata) !== account.attempt || session.mode !== "subscription") return "unknown"
  if (session.payment_status === "paid") return "confirmed"
  if (session.status === "expired") return "expired"
  return session.status === "complete" ? "pending" : "unpaid"
}

export async function openPortal(org: string, c: Config) {
  const a = await billingAccount(org, "status")
  if (!a?.customer || !a.subscription) throw new BillingError("There is no Stripe subscription for this workspace.", 409)
  const configuration = await c.stripe.billingPortal.configurations.retrieve(c.portalId)
  if (!configuration.active || configuration.livemode !== c.live ||
      !configuration.features.subscription_cancel.enabled ||
      configuration.features.subscription_cancel.mode !== "at_period_end" ||
      configuration.features.subscription_cancel.proration_behavior !== "none" ||
      configuration.features.subscription_update.enabled) throw new Error("Portal configuration misconfigured")
  const session = await c.stripe.billingPortal.sessions.create({ customer: a.customer,configuration: c.portalId, return_url:c.site+"/billing" })
  return session.url
}

function id(object: string | {id: string} | null | undefined) { return typeof object === "string" ? object : object?.id ?? null }
function validAttempt(metadata: Stripe.Metadata | null | undefined) {
  return metadata?.source === SOURCE && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(metadata.attempt_id ?? "") ? metadata.attempt_id : null
}
type Kind = "risk"|"expired"|"payment_failed"|"paid"|"deleted"|"changed"
async function applyEvent(event: Stripe.Event, customer: string | null, attempt: string | null,
  subscription: string | null, kind: Kind, object: string, until?: string) {
  if (!customer || (!attempt && kind !== "risk")) return
  const { error } = await supabaseAdmin.rpc("stripe_classroom_event", {
    p_customer: customer,p_attempt: attempt,p_sub: subscription,p_event: event.id,p_kind: kind,
    p_object: object,p_paid_until: until ?? null,
  })
  if (error) throw new Error("Billing event could not be applied")
}
async function applyInvoice(event: Stripe.Event, invoice: Stripe.Invoice, c: Config, paid: boolean) {
  const detail = invoice.parent?.subscription_details
  const subscription = id(detail?.subscription)
  const attempt = validAttempt(detail?.metadata)
  if (!attempt || !subscription) return
  if (invoice.livemode !== c.live || invoice.currency !== "usd") throw new Error("Invoice environment mismatch")
  if (!paid) return await applyEvent(event,id(invoice.customer),attempt,subscription,"payment_failed",invoice.id)
  if (invoice.status !== "paid" || invoice.amount_paid <= 0 ||
      !["subscription_create","subscription_cycle"].includes(invoice.billing_reason ?? "")) return
  const lines = invoice.lines.has_more ? (await c.stripe.invoices.listLineItems(invoice.id,{ limit: 100 })).data : invoice.lines.data
  const plan = lines.filter(line => {
    const price = id(line.pricing?.price_details?.price)
    const planCode = detail?.metadata?.plan_code
    const expectedPlan = planCode === "month" || planCode === "year" || planCode === "early_year" ? planCode : null
    return expectedPlan && price === c.priceIds[expectedPlan] && line.parent?.subscription_item_details?.proration === false &&
      line.quantity === 1 && line.currency === "usd" && line.amount >= pricing[expectedPlan].amount &&
      invoice.amount_paid >= pricing[expectedPlan].amount
  })
  if (plan.length !== 1 || plan[0].period.end <= plan[0].period.start) return
  return await applyEvent(event,id(invoice.customer),attempt,subscription,"paid",invoice.id,new Date(plan[0].period.end*1000).toISOString())
}
export async function processBillingEvent(event: Stripe.Event, c: Config) {
  if (event.livemode !== c.live) throw new BillingError("Wrong Stripe environment.", 400)
  switch (event.type) {
    case "invoice.paid":
    case "invoice.payment_failed":
      return await applyInvoice(event,event.data.object,c,event.type === "invoice.paid")
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const s = event.data.object
      const invoice = id(s.invoice)
      if (s.mode === "subscription" && validAttempt(s.metadata) && s.payment_status === "paid" && invoice)
        return await applyInvoice(event,await c.stripe.invoices.retrieve(invoice),c,true)
      return
    }
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const s = event.data.object
      const attempt = validAttempt(s.metadata), customer = id(s.customer)
      if (event.type === "checkout.session.expired") return await applyEvent(event,customer,attempt,null,"expired",s.id)
      return await applyEvent(event,customer,attempt,id(s.subscription),"payment_failed",s.id)
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const s = event.data.object
      const terminal = event.type === "customer.subscription.deleted" || ["canceled","incomplete_expired"].includes(s.status)
      return await applyEvent(event,id(s.customer),validAttempt(s.metadata),s.id,terminal?"deleted":"changed",s.id)
    }
    case "charge.refunded":
      return await applyEvent(event,id(event.data.object.customer),null,null,"risk",event.data.object.id)
    case "charge.dispute.created":
    case "radar.early_fraud_warning.created": {
      const chargeId = id(event.data.object.charge)
      if (chargeId) {
        const charge = await c.stripe.charges.retrieve(chargeId)
        return await applyEvent(event,id(charge.customer),null,null,"risk",event.data.object.id)
      }
    }
  }
}
