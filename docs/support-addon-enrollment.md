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
