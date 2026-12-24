/* eslint-disable @typescript-eslint/no-require-imports -- Deterministic synthetic queue tests. */
const { test } = require("node:test")
const assert = require("node:assert/strict")
const { earlierOpenVisit, visitMatches, mealPlanState, mealPlanNeedsAttention, outcomeNeedsAttention } = require("./helpers/load-ts.cjs")("lib/work-queues.ts")
const timezone = "America/Chicago"
const asOf = "2026-11-02T06:10:00Z"
test("attendance exceptions use the server snapshot and organization day, not device day", () => {
  const open = { check_in: "2026-11-02T05:59:59Z", check_out: null, voided: false }
  const today = { ...open, check_in: "2026-11-02T06:01:00Z" }
  const closed = { ...open, check_out: "2026-11-02T06:05:00Z" }
  const voided = { ...open, voided: true }
  const saved = process.env.TZ
  try {
    for (const device of ["Asia/Tokyo", "America/Los_Angeles"]) {
      process.env.TZ = device
      assert.equal(earlierOpenVisit(open, asOf, timezone), true)
      assert.equal(earlierOpenVisit(today, asOf, timezone), false)
      assert.equal(earlierOpenVisit(closed, asOf, timezone), false)
      assert.equal(earlierOpenVisit(voided, asOf, timezone), false)
      assert.equal(visitMatches(today, "all", asOf, timezone), true)
      assert.equal(visitMatches(today, "attention", asOf, timezone), false)
      assert.equal(visitMatches(closed, "recorded", asOf, timezone), true)
    }
  } finally { if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved }
})
test("meal queues distinguish upcoming, earlier, cancelled, unavailable and review-required services", () => {
  const plan = { timezone, planned_time: "08:00:00", meal_id: null, cancelled_at: null }
  const now = "2026-12-02T14:15:00Z"
  assert.equal(mealPlanState(plan, "2026-12-02", now, true), "due")
  assert.equal(mealPlanState({...plan,planned_time:"09:00"}, "2026-12-02", now, true), "planned")
  assert.equal(mealPlanState({...plan,planned_time:null}, "2026-12-02", now, true), "planned")
  assert.equal(mealPlanState({...plan,planned_time:null}, "2026-12-01", now, true), "due")
  assert.equal(mealPlanState({...plan,cancelled_at:now}, "2026-12-01", now, true), "cancelled")
  const recorded = { ...plan, meal_id:"synthetic", unrecorded:0, current_review:false }
  assert.equal(mealPlanState(recorded, "2026-12-02", now, true), "review")
  assert.equal(mealPlanState(recorded, "2026-12-02", now, false), "recorded")
  assert.equal(mealPlanState({...recorded,unrecorded:2}, "2026-12-02", now, false), "outstanding")
  assert.equal(mealPlanState({...recorded,unrecorded:null}, "2026-12-02", now, true), "unknown")
  assert.equal(mealPlanState({...recorded,current_review:true}, "2026-12-02", now, true), "recorded")
  assert.equal(mealPlanNeedsAttention("unknown"), false)
  assert.equal(mealPlanNeedsAttention("due"), true)
  assert.equal(outcomeNeedsAttention(undefined), true)
  assert.equal(outcomeNeedsAttention("unable_to_confirm"), true)
  assert.equal(outcomeNeedsAttention("did_not_participate"), false)
  assert.equal(outcomeNeedsAttention("participated"), false)
})
