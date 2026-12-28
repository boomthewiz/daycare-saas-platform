# Action controls and contextual help audit

Scope: exact #112 source review of all routed app pages, shared components, and rewritten public marketing pages. The draft changes standalone actions, not permissions, records, task instructions, errors, billing, SEO allowlist or SQL. Normal navigation, prose links, legal links, metadata triggers and primary controls are deliberately preserved. Native summaries remain native disclosures. A complete conditional-state/live-customer audit is not implied.

## Route inventory

| Route(s) | Action and help disposition |
| --- | --- |
| / and /product (rewritten marketing) | Primary CTAs already prominent. Navigation, FAQ and resource links are genuine links; leave public SEO copy. |
| /demo, /demo/aba, /resources/daycare-shift-handoff-checklist | Existing fictional walkthroughs/reading and print resource. Standalone controls rounded; exact IDs: `/demo#tour-daily`, `#tour-roster`, `#tour-care`, `#classroom-handoff-walkthrough`; ABA examples `/demo/aba#sample-session` and `#sample-report`; checklist `#checklist-heading`, `#template-heading`, `#example-heading`. External Supademo URL remains the existing specific tour; did not re-record or verify third-party embed availability. |
| /resources/workspace-help | New signed-out text articles only, specific anchors, no account details. Not an indexable marketing page; no sitemap changes. |
| /login, /staff-login, /set-pin, /onboarding, /onboarding-owner, /request-access | Preserve auth/consent/PIN checks and actual cooldowns. Recovery and standalone next actions rounded; prose sign-in links retained, redirects unchanged. Existing demo fallback goes to actual daily visual. |
| /dashboard, /tasks | Checklist/needs-attention primary actions already highlighted. Tasks recovery rounded. Daily example exists; deeper task manager lifecycle and checklist acknowledgement guide missing. |
| /attendance, /meals | Readiness recovery/grant and meal plan actions rounded; inline Reports timezone link retained. Existing combined attendance/meal visual; detailed earlier-open and correction flow missing, meal review/export steps missing. |
| /room-coverage | Back navigation rounded, Last observed (not recorded), assigned roster and correction history preserved. Dedicated guide missing. |
| /schedule, /schedule/staff, /schedule/activities, /schedule/aba | Standalone supporting actions rounded; calendar event buttons remain meaningful. Activity and clinical scheduling articles, exact PageGuide destinations; calendar/conflict/DST and staff scheduling walkthrough missing. |
| /classes, /activity/[sessionId] | Group activity and roster actions rounded where needed. Activities guide exists; class roster vs physical presence and snapshots need dedicated visual. |
| /team-management, /team-management/import, /team-management/invite, /team-management/[userId] | Standalone actions rounded. Corrected stale People quick steps that described live attendance/meal workflows as future. Role/access guide links directly to `#roles-permissions`; People guide and roster visual. More import validation/limits and invitation lifecycle walkthroughs needed. |
| /clients/[clientId] | Child profile and authorized clinical client guide; supporting branch/care actions rounded; preserve inline prerequisite navigation, actual record access. |
| /my-sessions, /my-sessions/history, /sessions, /sessions/[sessionId], /sessions/[sessionId]/edit | Browse sessions and activity links preserved; direct guide for available clinical scheduling or detail; staff queue, session delivery and correction walkthrough missing. |
| /session/[sessionId], /session/[sessionId]/complete, /reviews, /reviews/[sessionId] | Preserve clinical timer, required notes/targets and locking; fictional ABA example is illustrative, not detailed authorized clinical workflow. |
| /setup, /setup/preferences, /setup/appearance, /setup/care-teams, /setup/roles, /setup/roles/[userId] | Setup, business preferences, care teams and role guides directly target public article anchors. Native guide disclosures remain, supporting actions rounded. Appearance controls self-explanatory; optional short reference for vocabulary vs personal theme. |
| /reports | Reporting article; guide links to precise report section and native timezone disclosure rounded. Source provenance and CSV behavior preserved. Coverage/handoff specialist examples needed. |
| /profile | Reauthentication actions rounded; security constraints visible. Need optional PIN/password/device recovery article, no credentials requested. |
| /billing, /access-requests, /support | Billing and access decisions remain actual controls/links; /support is internal (never public customer help). No billing policy changes; billing eligibility, request/recovery and support runbook need specific docs. |
| /children, /teachers, /clients, /operations, /team-management/care-setup | Redirects/aliases of reviewed routes; no duplicate help changes. |

## Missing detailed articles or visuals (priority order)

1. **Attendance and corrections** — teacher/director: readiness/timezone and staff grants, check-in, open visit, actual departure now vs history correction, earlier-open exceptions, separate external reporting and exported records. Existing combined visual is introductory.
2. **Task assignment + classroom handoff lifecycle** — director assigns, staff work queue/completion, outstanding task references, operational handoff and notification/receipt, director report. A fictional handoff example and daily tour exist, not a current full operator walkthrough.
3. **Meal participation and review** — teacher/director: pick class/date/service, verify roster, served/not served/unknown, correction/review, exports separate from attendance and reimbursement.
4. **Room coverage** — owner: site/room vs branch/class mapping, manual observations, unknown vs zero, last observed vs recorded correction, assigned roster not physical presence or active supervision, history. No legal ratio claim. No actual presence tracking.
5. **Import, class rosters and staff access** — administrator: CSV/XLSX/paste, mapping and external IDs, validation/duplicates/limits; invitation acceptance/PIN and branch/care assignment; role delegation; class/group snapshots separate from attendance.
6. **Scheduling and assigned work** — staff/director: calendar day/week/agenda, quick create, conflicts/timezone/DST, saved event navigation, staff vs activities and My Sessions. 
7. **Reporting and security** — authorized director: source/branch grants, filter/paging/CSV, separate attendance/meal/handoff/coverage; account PIN/password reauthentication, plan and upgrade/request flow. Existing reporting article is compact reference.
8. **Clinical add-on** — authorized provider/reviewer only: assigned session start/pause, prepared responses, notes and locked review/restrictions, no clinical advice or real data. Fictional ABA examples exist; not a full clinical guide.
9. **Internal support** — staff-only guide for plan access, add-on enablement and authorized recovery; no public account-management links.

Document the missing full tutorials here rather than guessing at video assets or promising unbuilt workflows. The new 11 short public reference articles provide precise destinations for existing guide families; they do not substitute for the detailed visual walkthroughs listed above. Existing access and learning-state semantics remain unchanged.
