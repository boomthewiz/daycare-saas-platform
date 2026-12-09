# Classroom launch packaging — November 29, 2026

Starting price chosen under owner authorization: **Center $49 USD per month**, five active classrooms, 50 active children, ten staff accounts including the owner. Free: one classroom, ten active children, two staff accounts including owner. This is an experiment, not a demonstrated revenue optimum. No annual/lifetime discounts or automatic overage fees at launch.

Evidence reviewed November 29:
- https://www.famly.co/us/pricing — $49/month starting display; child-count pricing; broad billing/parent/staffing suite.
- https://en.dailyconnect.com/pricing — Professional $16/month billed annually for ten children, then $1.60 per additional child; 14-day trial. At 50 children the displayed annual-billing formula is $80/month. Its monthly-billing support article quotes a different rate; do not conflate billing intervals.
- https://mybrightwheel.com/pricing/ and https://www.procaresoftware.com/request-pricing/ — customized quote; no directly comparable public flat center rate established.

ReJoyce has a narrower verified offer. $49 gives a single-center workflow product a testable entry point and a clear upgrade from Free without per-educator fees. At 10 paying centers gross recurring revenue is $490/month; 25 is $1,225/month, before infrastructure, payment fees, support and taxes. Measure activation, retained paying centers, conversion reasons and support minutes; reconsider after 5–10 real pricing conversations and at least one renewal cycle. Do not optimize off a handful of clicks.

## Entitlements in this branch

- Free keeps CSV/TSV import within capacity, basic activities/attendance and meal recording, ordinary daily review, existing authorized reports/exports, security and scope management.
- Center adds capacity and the implemented meal review and staff/non-program meal counts. It does not promise payroll, tuition collection, recurring automation, arbitrary document imports, CACFP compliance or multi-site management.
- The database enforces classroom and people capacity and premium mutations; UI notices are explanatory. Branches remain organizational groups without plan limits or fees. Existing branch-scoped authorization remains in force. Pending/locked accounts count; uncertain new email deliveries reserve capacity for up to 30 minutes.
- New `Childcare Center` and `School` self-service organizations get the classroom package. Existing accounts and other organization types retain historical agreements until an explicitly reviewed migration. Legacy provider pricing remains isolated.
- Paid expiry preserves all records and blocks premium writes. If active capacity exceeds Free, editing pauses until the owner deliberately chooses what stays active. The selection screen explains loss of access for unselected staff; it never deletes records or changes branch status.

## Rollout blockers

After CI and isolated validation, apply the branch-capacity migration before publishing the corresponding app. The prior app can still send a selected branch, but the updated database will not deactivate branches. Do not roll back the database cap after allowing organizations to create multiple branches: rolling the UI back alone is safe, although older copy may still claim there is a cap.

Checkout remains disabled. The $49 catalog is implemented, but Stripe product/price mapping, signed payment lifecycle webhooks, idempotent entitlement updates, cancellation/downgrade timing and a sandbox payment test remain required before accepting subscriptions. Never grant `paid_until` based on browser input or an unverified success URL. A service-role-controlled entitlement record supports verified manual pilot activation; it is not an automated payment integration. A self-service opt-in 14-day trial is not implemented here; no trial auto-starts for new classroom accounts.

Owner inputs before the November 30 morning digest:
1. Identify existing pilot organizations that should migrate to the classroom package and any promised legacy terms; do not silently switch existing customers.
2. Provide access to the intended Stripe business account for sandbox/live billing setup. Use secure configuration for secrets, never chat/email.
3. Finish first-week Page scheduling in Meta after checking screenshots, landing links and claims; the reminders are not scheduled posts.
4. Publish/verify Supademo tour URLs and identify who owns capture/mobile/keyboard checks and feedback delivery verification, with dates.
5. Confirm onboarding email destinations and remove placeholders before any send; all demos must use fictional data. Use fallback question copy if a demo is unavailable.

Engineering remaining checks: full native concurrency regression/CI, production build and browser boundary checks; evidence of feedback delivery; payment tests; preview smoke test and migration rehearsal. Do not describe these as owner tasks unless access is needed.
