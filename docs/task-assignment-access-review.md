# Proposed recording access review for general task reassignment

This is an advisory read-only manager check, not a new task creation or linked care-record workflow. General tasks stay general. The admin explicitly chooses attendance or meal recording and a classroom; the task title is never parsed. A missing branch grant, unrostered recipient, unconfigured reporting timezone or unknown response is visible before assignment. The existing explicit, versioned task reassignment remains authoritative. No permission is automatically granted; completing a task does not record attendance, meal participation or classroom presence.

The new `public.task_assignment_access_review(uuid,uuid,uuid,uuid,text,uuid)` invoker wrapper calls a private definer function. It accepts the exact unlocked owner/admin task manager, writable organization, pending eligible personal task, distinct active organization staff recipient, and explicit action/classroom. Customer modern group/class/client-linked, closed, completed, response-bearing or unsupported task contracts are not reviewed. The separate legacy demo contract is retained. The only result is current request identity, active class/branch labels (max 100), and chosen class roster/branch recording/readiness booleans. No rights or records are changed; the result is a point-in-time permission review, not a guarantee that all prerequisites for a later care record write remain satisfied.

## Integration

In `components/TasksWorkspace.tsx`, import `TaskAssignmentAccessReview` as a default import and place the component immediately after the manager's recipient selector, before reason/save controls:

```tsx
<TaskAssignmentAccessReview key={JSON.stringify([data.organizationId,data.userId,task.id,assignee])}
  organizationId={data.organizationId} userId={data.userId} taskId={task.id} assigneeId={assignee} />
```

The component clears stale results on scope/action/classroom changes, capability changes, device lock or auth loss and refreshes on focus and every 15 seconds while visible. The recording check is optional; it never silently blocks or grants a normal task assignment.

Run database/contract checks through `npm test`. After the coordinated TasksWorkspace integration, add `node --require ./tests/setup.cjs tests/task-assignment-access.browser.cjs` to the existing Synthetic production-mode browser flow in Required checks (after task-workflow.browser.cjs), and lint `components/TaskAssignmentAccessReview.tsx lib/task-assignment-access.ts tests/task-assignment-access.test.cjs tests/task-assignment-access.browser.cjs`. The browser test exercises the actual reassignment form, exact missing and granted recording access, revocation, mobile width, and explicit assignment independent of care records.

Release the additive migration in the intended production and isolated demo databases only after synthetic CI review and confirm unlocked manager/denied actor RPC behavior; the UI fails closed with a visible warning if the RPC is unavailable. No schema/table/grant expansion besides function execute is needed. Durable source-linked task types, mandatory source permission review, cross-class task transfer and formal receipt auditing are separate future changes.

Read-only hosted catalog inspection Jan 1 confirms all referenced tables and columns, exact modern task_controls/task_responses fields in production and their absence in the isolated legacy demo. Actual attendance requires branch view and record grants; production additionally checks class assignment or separate cross-class grant. The review reports roster assignment independently and does not infer actual presence or cross-class permission. Meal writes require record_meals for the selected branch. The new public/private functions revoke service_role, anon, and PUBLIC explicitly and notify PostgREST to reload schema.
