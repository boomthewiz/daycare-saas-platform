/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic PostgreSQL integration test. */
const { test } = require("node:test")
const assert = require("node:assert/strict")
const { readFileSync } = require("node:fs")
const { join } = require("node:path")
const { actor, createFoundationsDatabase, ids } = require("./helpers/daycare-foundations-db.cjs")

test("daily checklist claims once, isolates personal reviews, and counts saved local-date tasks", async () => {
  const db = await createFoundationsDatabase()
  const migration = readFileSync(join(__dirname, "../supabase/migrations/20261129081348_admin_daily_checklist.sql"), "utf8")
  async function checklist(action = "read", date = null, organization = ids.org, user = ids.owner) {
    return (await db.query("SELECT public.admin_daily_checklist($1,$2,$3,$4) value", [organization, user, action, date])).rows[0].value
  }
  try {
    await db.exec("RESET ROLE")
    await db.exec(migration)
    await db.exec(`
      WITH bounds AS (
        SELECT (statement_timestamp() AT TIME ZONE 'America/Chicago')::date AS today
      )
      INSERT INTO public.tasks(organization_id,title,due_at,generated_date,completed)
      SELECT data.* FROM bounds CROSS JOIN LATERAL (VALUES
        ('${ids.org}'::uuid,'Previous day',today::timestamp AT TIME ZONE 'America/Chicago' - interval '1 second',NULL::date,false),
        ('${ids.org}'::uuid,'Starts today',today::timestamp AT TIME ZONE 'America/Chicago',NULL::date,false),
        ('${ids.org}'::uuid,'Starts tomorrow',(today+1)::timestamp AT TIME ZONE 'America/Chicago',NULL::date,false),
        ('${ids.org}'::uuid,'Completed date-only',NULL::timestamptz,today,true),
        ('${ids.foreignOrg}'::uuid,'Foreign organization',NULL::timestamptz,today,false)
      ) data;
    `)
    await actor(db)
    const initial = await checklist()
    assert.equal(initial.timezone, "America/Chicago")
    assert.deepEqual(initial.tasks, { total: 2, pending: 1 })
    assert.deepEqual(initial.attendance, { reviewedAt: null })
    assert.equal(initial.claimed, false)
    assert.ok(initial.validForMs > 0 && initial.validForMs <= 25 * 60 * 60 * 1000)

    const claims = await Promise.all([checklist("claim"), checklist("claim")])
    assert.equal(claims.filter(result => result.claimed).length, 1)
    assert.deepEqual((await checklist()).attendance, { reviewedAt: null }, "opening the popup is not a review")
    await assert.rejects(checklist("acknowledge_attendance", "2000-01-01"), { code: "22023" })
    const acknowledged = await checklist("acknowledge_attendance", initial.date)
    assert.ok(acknowledged.attendance.reviewedAt)
    assert.equal((await checklist()).attendance.reviewedAt, acknowledged.attendance.reviewedAt)
    assert.equal((await checklist("acknowledge_attendance", initial.date)).attendance.reviewedAt, acknowledged.attendance.reviewedAt)
    assert.deepEqual(acknowledged.tasks, initial.tasks)
    await db.exec(`RESET ROLE;
      ALTER TABLE public.tasks ADD COLUMN batch_id uuid;
      UPDATE public.tasks SET batch_id='${ids.device}', generated_date=(now() AT TIME ZONE 'America/Chicago')::date
        WHERE title='Starts tomorrow';
      UPDATE public.tasks SET batch_id='${ids.device}', generated_date=(now() AT TIME ZONE 'America/Chicago')::date-1
        WHERE title='Starts today';
      SET ROLE authenticated;`)
    assert.deepEqual((await checklist()).tasks, initial.tasks, "recurrence uses generated dates even when due dates differ")
    await assert.rejects(checklist("claim", null, ids.foreignOrg), { code: "42501" })
    await assert.rejects(db.query("SELECT * FROM rejoyce_security.admin_daily_checklist"), { code: "42501" })

    await db.exec(`RESET ROLE;
      UPDATE rejoyce_security.admin_daily_checklist SET local_date=local_date-1;
      UPDATE public.users SET role='admin' WHERE id='${ids.staff}';
      INSERT INTO public.user_permissions(user_id,organization_id,can_manage_sessions) VALUES('${ids.staff}','${ids.org}',true);
    `)
    await actor(db)
    const nextClaim = await checklist("claim")
    assert.equal(nextClaim.claimed, true, "yesterday's marker does not suppress today's popup")
    assert.equal(nextClaim.attendance.reviewedAt, null)

    await actor(db, ids.staff, ids.staffDevice)
    const admin = await checklist("claim", null, ids.org, ids.staff)
    assert.equal(admin.claimed, true)
    assert.equal(admin.attendance, null, "an admin without a permitted branch has no attendance item")
    assert.deepEqual(admin.tasks, initial.tasks)
    await assert.rejects(checklist("acknowledge_attendance", admin.date, ids.org, ids.staff), { code: "42501" })

    await db.exec(`RESET ROLE; UPDATE public.users SET role='teacher' WHERE id='${ids.staff}';`)
    await actor(db, ids.staff, ids.staffDevice)
    assert.equal(await checklist("claim", null, ids.org, ids.staff), null, "staff grants alone do not make an administrator")
    await actor(db)
    await db.exec("RESET ROLE; DELETE FROM rejoyce_security.reporting_settings; SET ROLE authenticated;")
    assert.equal((await checklist("claim")).date, null)
    await db.exec("RESET ROLE; UPDATE public.device_sessions SET unlocked_until=now()-interval '1 second'; SET ROLE authenticated;")
    await assert.rejects(checklist(), { code: "42501" })
  } finally {
    await db.close()
  }
})
