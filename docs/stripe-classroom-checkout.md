# ReJoyce Center billing rollout

Center is one Stripe Product with two USD recurring Prices: $49.00 monthly and $499.00 annually, charged upfront and renewed at the selected interval until canceled. Both buy the same Center capacity. Do not create a quarterly Price. Existing customers' agreements, manual paid-through dates, and unrelated Stripe subscriptions stay separate.

## Isolated QA before production

1. Create an explicitly blank Stripe Sandbox, not a copy of live account data. Create separate monthly and annual recurring Prices and a sandbox Customer Portal configuration with invoices and payment-method updates, subscription changes off and cancellation at period end. Set the sandbox keys only on a QA deployment using an isolated, synthetic Supabase project. Do not use the existing public demo deployment, which blocks billing routes.
2. Apply the migration only to that QA DB first. Set environment-scoped values in the deployment's secure configuration:

| Setting | Notes |
| --- | --- |
| REJOYCE_STRIPE_MODE | test in isolated QA; live in production |
| REJOYCE_STRIPE_RETURN_ORIGIN | exact HTTPS QA origin or https://www.rejoyceapp.com for live; no trailing slash |
| STRIPE_SECRET_KEY | server-only restricted API key; no chat, source, or deployment logs |
| STRIPE_WEBHOOK_SECRET | server-only signing secret for the specific environment's destination |
| STRIPE_CENTER_MONTHLY_PRICE_ID | Center USD 4900, 1 month, licensed quantity |
| STRIPE_CENTER_ANNUAL_PRICE_ID | Center USD 49900, 1 year, licensed quantity |
| STRIPE_CENTER_PORTAL_CONFIG_ID | mode-specific portal configuration |
| REJOYCE_CHECKOUT_ENABLED | unset or false by default; enable only on QA initially |

3. Add a snapshot event destination at the QA deployment's /api/webhook using the app SDK's Stripe API version, as pinned by Stripe 23.2.0 (2026-11-18.endive). Route checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, invoice.paid, invoice.payment_failed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, charge.refunded, charge.dispute.created and radar.early_fraud_warning.created. Use a stable public HTTPS endpoint. If the deployment is protected, use a carefully isolated staging design that lets Stripe reach the signed endpoint without exposing production or sensitive previews. Do not share any signing secret while debugging.
4. Verify on distinct synthetic owners and workspaces: monthly amount and dates, annual amount and dates, owner-only authorization/PIN, same-workspace checkout retries with no duplicate subscription, abandoning checkout then choosing the other interval after expiration, immediate and failed/delayed payment paths, app unlock only after payment webhook, ascending paid period on renewal, replay/out-of-order event delivery, portal cancellation at term end, and no data deletion when Free capacity resumes. Confirm that fake success URLs, unsigned and wrong-mode events do not grant access, and there is no change to existing or unrelated workspaces.
5. Separately confirm authorized US tax treatment, registrations and customer-facing terms before launch. The integration doesn't enable Stripe Tax or change account-wide dunning, receipts, or payment recovery settings. See https://docs.stripe.com/billing/taxes/collect-taxes.
6. Verify operators can find webhook failures and mapped risk events through Stripe Workbench and the private rejoyce_security.stripe_classroom_events ledger. Refund or dispute alerts require operator review and do not automatically shorten a paid period or delete records. No paid period is granted for an unpaid Checkout or failed renewal.

## Production release

After QA and CI checks pass, provision separate live Prices, portal configuration and webhook destination; stage the compatible DB migration and app deployment with checkout still off. Confirm Stripe signing secret and event delivery configuration, then enable checkout and verify the authenticated Billing page shows both options. Do not charge a real card as a test. In an incident, turn REJOYCE_CHECKOUT_ENABLED off; keep the HTTPS endpoint and credentials in place so existing payment and cancellation events still synchronize. Review attempts with missing sessions and failed events rather than manually creating duplicate subscriptions. If both hosted and local CI are unavailable, preserve the branch and do not assume success.
