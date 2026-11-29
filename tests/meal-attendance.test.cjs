/* eslint-disable @typescript-eslint/no-require-imports -- Isolated PostgreSQL integration test. */
const { test } = require("node:test")
const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { join } = require("node:path")
const { randomUUID } = require("node:crypto")
const { actor, createFoundationsDatabase, ids } = require("./helpers/daycare-foundations-db.cjs")

test("scoped staff can take meal attendance and reviewers can export Texas working records", async () => {
  const db = await createFoundationsDatabase()
  const get = async (sql, params = []) => (await db.query(sql, params)).rows[0].value
  try {
    await db.exec("RESET ROLE")
    for (const migration of [
      "20261116010521_meal_operations_foundation.sql",
      "20261129081348_admin_daily_checklist.sql",
      "20261129090301_meal_attendance_workspace.sql",
    ]) await db.exec(readFileSync(join(__dirname, "../supabase/migrations", migration), "utf8").replace(/\r\n/g, "\n"))
    await db.query("UPDATE public.clients SET date_of_birth=((now() AT TIME ZONE 'America/Chicago')::date-interval '4 years')::date WHERE id=$1", [ids.client])
    await actor(db)
    const group = await get("SELECT public.save_activity_class(NULL,NULL,'Lunch class',$1,$2,$3,true) value",
      [ids.north, [ids.client], [ids.staff]])
    const command = (type, id, version, action, data) => get("SELECT public.meal_command($1,$2,$3,$4,$5,$6) value",
      [type, id, version, action, data, randomUUID()])
    const checklist = action => get("SELECT public.admin_daily_checklist($1,$2,$3) value", [ids.org, ids.owner, action])
    const groupId = group.id
    const ownerContext = await get("SELECT public.meal_context() value")
    const date = ownerContext.today
    const day = await get("SELECT public.meal_workspace($1,$2,0) value", [groupId, date])
    const servedAt = (await db.query("SELECT statement_timestamp() instant")).rows[0].instant.toISOString()
    const op = randomUUID()
    const start = (operation = op, roster = [ids.client]) => get(
      "SELECT public.start_meal_service($1,$2,'am_snack',$3,'Crackers and milk',$4,$5,$6) value",
      [groupId, date, servedAt, day.classVersion, JSON.stringify(roster), operation])
    const report = (branch = ids.north) => get("SELECT public.texas_meal_export($1,$2,$2) value", [branch, date])
    const preference = (enabled = null) => get("SELECT public.daily_summary_preference($1) value", [enabled])
    assert.equal(await preference(), true)
    assert.equal(await preference(false), false)
    assert.equal((await checklist("claim")).claimed, false)
    assert.equal((await checklist("read")).meals.planned, 0)

    await actor(db, ids.staff, ids.staffDevice)
    assert.equal((await get("SELECT public.effective_capabilities() value")).meals, false)
    await assert.rejects(start(), { code: "42501" })
    await assert.rejects(preference(false), { code: "42501" })
    await actor(db)
    await command("scope", null, 0, "configure", { userId: ids.staff, branchId: ids.north, plan: false, record: true, review: false })
    await actor(db, ids.staff, ids.staffDevice)
    assert.equal((await get("SELECT public.effective_capabilities() value")).meals, true)
    await assert.rejects(start(randomUUID(), []), { code: "40001" })
    const meal = await start()
    assert.equal((await start()).id, meal.id, "retry returns the original service")
    await assert.rejects(start(randomUUID()), { code: "40001" })
    await assert.rejects(report(), { code: "42501" })

    const record = () => get("SELECT public.meal_record($1) value", [meal.id])
    const initial = await record()
    assert.equal(initial.serviceDetails.slot, "am_snack")
    assert.equal(initial.results.length, 0, "opening a meal never counts a child as served")
    await actor(db)
    await assert.rejects(command("record", meal.id, initial.version, "review", {
      token: initial.reviewToken, note: "Roster is still unrecorded.",
    }), { code: "22023" })
    await actor(db, ids.staff, ids.staffDevice)
    await command("participation", null, 0, "record", {
      mealId: meal.id, mealVersion: initial.version, childId: ids.client, outcome: "participated", reason: "",
    })
    await get("SELECT public.set_meal_service_counts($1,$2,0,2) value", [meal.id, initial.version])
    await assert.rejects(get("SELECT public.set_meal_service_counts($1,$2,1,2) value", [meal.id, initial.version]), { code: "40001" })
    await actor(db)
    assert.equal(await preference(true), true)
    assert.equal((await checklist("claim")).claimed, true)
    const summary = (await checklist("read")).meals
    assert.deepEqual(summary, { planned: 1, served: 1, childServings: 1, needsAttention: 1 })
    const refreshed = await record()
    await command("record", meal.id, refreshed.version, "review", { token: refreshed.reviewToken, note: "Served in class." })
    assert.equal((await checklist("read")).meals.needsAttention, 0)
    const exported = (await report()).rows
    assert.equal(exported.length, 1)
    assert.equal(exported[0].age_years, 4)
    assert.equal(exported[0].slot, "am_snack")
    assert.equal(exported[0].outcome, "participated")
    assert.equal(exported[0].daily_attendance, "no_visit_recorded", "meal outcomes do not invent a check-in")
    assert.equal(exported[0].program_staff_meals, 0)
    assert.equal(exported[0].non_program_meals, 2)
    assert.equal(exported[0].review_current, true)
    await assert.rejects(report(ids.foreignBranch), { code: "42501" })
    await db.exec("RESET ROLE")
    await db.query("UPDATE rejoyce_security.activity_classes SET branch_id=$1,version=version+1 WHERE id=$2", [ids.south, groupId])
    await actor(db)
    await assert.rejects(record(), { code: "42501" })
    assert.equal((await get("SELECT public.meal_workspace($1,$2,0) value", [groupId, date])).plans.length, 0)
    assert.equal((await report()).rows.length, 1, "old meal stays on the original site report after a class moves")
    assert.equal((await report(ids.south)).rows.length, 0)
    await db.exec("RESET ROLE; UPDATE public.device_sessions SET unlocked_until=now()-interval '1 second'; SET ROLE authenticated")
    await assert.rejects(report(), { code: "42501" })
  } finally { await db.close() }
})
