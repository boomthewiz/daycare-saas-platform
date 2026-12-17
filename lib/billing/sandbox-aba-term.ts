// Pure sandbox contract; intentionally not imported by any runtime route.
// Its inputs are normalized server observations, not request bodies. A future
// adapter must verify the webhook signature, refetch payment evidence from the
// expected sandbox, and lock the binding and grant transactionally.
type AbaBinding = Readonly<{
  organizationId: string
  customerId: string
  subscriptionId: string
  subscriptionItemId: string
  priceId: string
  safetySuspended: boolean
}>

type SandboxSignal = Readonly<{
  type: string
  livemode: boolean
  invoice?: Readonly<{
    livemode: boolean
    id: string
    customerId: string
    subscriptionId: string
    status: string
    // True only for confirmed Stripe-collected funds that have not been
    // refunded or disputed. Not inferred from invoice status or metadata.
    stripePaymentSettled: boolean
    linesComplete: boolean
    lines: readonly Readonly<{
      invoiceId: string
      kind: "subscription" | "other"
      subscriptionItemId: string
      priceId: string
      proration: boolean
      netAmount: number
      periodStart: number
      periodEnd: number
    }>[]
  }>
}>

export type SandboxAbaDecision =
  | { action: "keep"; reason: "non_sandbox" | "non_paid_event" | "suspended" | "mismatch" | "unsettled" | "line_not_eligible" | "term_not_current" | "already_covered" }
  | { action: "extend_paid_term"; organizationId: string; addon: "aba"; source: "stripe_sandbox"; invoiceId: string; paidThrough: number }

const epochSeconds = (value: number) => Number.isSafeInteger(value) && value > 0
const stripeId = (value: string, prefix: string) => typeof value === "string" && value.startsWith(prefix) && value.length > prefix.length
const organizationIdValid = (value: string) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)

export function decideSandboxAbaTerm(
  binding: AbaBinding, signal: SandboxSignal, paidThrough: number | null, now: number
): SandboxAbaDecision {
  if (signal.livemode !== false) return { action: "keep", reason: "non_sandbox" }
  if (binding.safetySuspended !== false) return { action: "keep", reason: "suspended" }
  if (signal.type !== "invoice.paid") return { action: "keep", reason: "non_paid_event" }
  const invoice = signal.invoice
  if (invoice?.livemode !== false) return { action: "keep", reason: "non_sandbox" }
  if (!organizationIdValid(binding.organizationId) || !stripeId(binding.customerId, "cus_")
     || !stripeId(binding.subscriptionId, "sub_") || !stripeId(binding.subscriptionItemId, "si_")
     || !stripeId(binding.priceId, "price_") || !stripeId(invoice.id, "in_")
     || invoice.customerId !== binding.customerId || invoice.subscriptionId !== binding.subscriptionId) {
    return { action: "keep", reason: "mismatch" }
  }
  if (invoice.status !== "paid" || invoice.stripePaymentSettled !== true) return { action: "keep", reason: "unsettled" }
  if (invoice.linesComplete !== true) return { action: "keep", reason: "line_not_eligible" }
  const matches = invoice.lines.filter(line => line.priceId === binding.priceId && line.subscriptionItemId === binding.subscriptionItemId)
  if (matches.length !== 1) return { action: "keep", reason: "line_not_eligible" }
  const line = matches[0]
  if (line.invoiceId !== invoice.id || line.kind !== "subscription" || line.proration !== false
     || !Number.isSafeInteger(line.netAmount) || line.netAmount <= 0) {
    return { action: "keep", reason: "line_not_eligible" }
  }
  if (!epochSeconds(now) || !epochSeconds(line.periodStart) || !epochSeconds(line.periodEnd)
     || line.periodStart > now || line.periodEnd <= now) return { action: "keep", reason: "term_not_current" }
  if (paidThrough !== null && (!epochSeconds(paidThrough) || paidThrough >= line.periodEnd)) {
    return { action: "keep", reason: "already_covered" }
  }
  return { action: "extend_paid_term", organizationId: binding.organizationId, addon: "aba",
    source: "stripe_sandbox", invoiceId: invoice.id, paidThrough: line.periodEnd }
}
