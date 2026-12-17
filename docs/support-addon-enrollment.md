# ReJoyce add-on enrollment: manual rollout

This phase adds time-boxed ABA support grants. The existing legacy enrollment flag and individual clinical permissions are independent. An active support grant makes the center eligible, but does not approve any provider, assign a child, change its service model, turn on billing, or retroactively expose records. Existing clinical scheduling, record, review and report rules still apply. Expiry is checked in the database on access; records are preserved.

## Operator workflow

1. At `/support`, use an active, individually enrolled **administrator** support account with live MFA and an unlocked device. Find the exact center with a non-sensitive ticket reference.
2. Choose **Manage ABA add-on** and load the current status. Review the exact organization name and ID. Select Pilot or Courtesy and a duration from 1 to 90 days, then review and confirm. Authorized clinical staff can refresh or reopen their workspace to see updated navigation.
3. Revoke an active support grant when needed. Revocation ends only that grant, not existing legacy enrollment. If other access exists, the center remains eligible. Historical changes are kept privately with actor, ticket, reason, and before/after values. If a save result is uncertain, reload before retrying. The version check rejects conflicting edits.
4. Follow the existing clinical approval process for individual staff. Support entitlement controls are not a way to read clinical records, self-assign clinical permissions, or edit the center's clinical permissions.

## Release and follow-up

Apply this migration in a protected test environment first. Check a legacy center, a center without ABA, an enrolled center with and without individual permissions, unauthorized support roles, expiry, revocation, and no change to daycare. Deploy the app after the compatible migration; no live billing configuration changes. This change does not include an all-source safety suspension; legacy configurations continue to be managed by the existing process.

Before adding paid grants, establish and test the base Stripe checkout. Use a verified subscription record for the exact organization and add-on price and store paid access as an independent grant. Add a safety suspension, event deduplication, reconciliation, and cancellation/paid-through semantics before enabling self-serve sales. Do not let a billing event cancel a valid support grant or override a safety suspension. Never enable from a browser redirect alone.

## Owner discovery and later paid activation

After both environments have the owner catalog migration, real signed-in center owners can see **Billing → Add-ons** even if their plan is Free or grandfathered. The catalog only reads the signed-in owner’s center status and is disabled on the isolated demo database. If ABA is not enrolled, the owner can open an unsent email draft to Support. The public fictional examples stay separate from the daycare practice sessions.

The production webhook remains disabled. Draft checkout PR #61 needs reconciliation with current branch, tax and billing behavior before using it as a source of customer/subscription identity. Before paid activation, implement and test in an isolated Stripe sandbox and isolated database:
- Link the Stripe customer/subscription to the exact organization using the existing server-side owner checkout mechanism. Require the configured exact ABA recurring price and authenticated Stripe event, not browser return, metadata alone, or the base plan price.
- Grant independently only after a matching settled invoice covers the add-on line period. Duplicate and out-of-order delivery must not shorten a valid paid term or re-enable suspended access. Cancellation at period end or a failed renewal must not prematurely erase previously paid access.
- Reconcile current invoice and subscription state, define immediate revocation policy for refunded/disputed payments, enforce safety suspension independently, and test that billing events cannot change support grants, legacy access, staff permissions, or stored clinical records.
- Prove that checkout redirect alone, unpaid checkout, mismatched prices/tenants, duplicate events, cancellations, expired terms, and demo users cannot incorrectly enable clinical access. Do not publish pricing or enable live billing from the discovery feature.

`lib/billing/sandbox-aba-term.ts` is a pure, sandbox-only decision contract with synthetic tests, not a webhook or database writer. It expects verified, re-fetched Stripe evidence and complete invoice lines. It can only propose extending the independent sandbox term for a positive, non-prorated, currently covering subscription line; it rejects live data. As a conservative first-slice rule it does not auto-grant on prorations, 100% discounts, or future-dated lines, and it cannot shorten terms. For future wiring, fetch complete line/payment evidence using the pinned API format, require authoritative account binding, process and audit the change atomically under a per-center lock, and reconcile held cases intentionally. See [Stripe subscription webhooks](https://docs.stripe.com/billing/subscriptions/webhooks) and the [invoice line item object](https://docs.stripe.com/api/invoice-line-item/object).
