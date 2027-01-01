/* eslint-disable @typescript-eslint/no-require-imports -- Isolated full-schema demo fixture. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {createClinicalDatabase}=require('./helpers/clinical-access-db.cjs')
const read=name=>fs.readFileSync(path.join(__dirname,'../supabase',name),'utf8').replace(/\r\n/g,'\n')

test('isolated demo practice handoff links the actual meal plan, honors role scope, records independently, and reaps cleanly',async()=>{
 const db=await createClinicalDatabase()
 try{
  await db.exec('RESET ROLE')
  for(const name of ['20261116010521_meal_operations_foundation.sql','20261129081348_admin_daily_checklist.sql','20261129090301_meal_attendance_workspace.sql','20261130043000_free_classroom_plan.sql','20261209052700_branches_are_groups.sql','20261216032000_support_addon_enrollment.sql','20261217224000_owner_addon_catalog.sql'])await db.exec(read('migrations/'+name))
  await db.exec("ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS raw_app_meta_data jsonb,ADD COLUMN IF NOT EXISTS aud text,ADD COLUMN IF NOT EXISTS role text; ALTER TABLE auth.sessions ADD COLUMN IF NOT EXISTS updated_at timestamptz; ALTER TABLE auth.sessions ADD CONSTRAINT fixture_auth_session_user FOREIGN KEY(user_id) REFERENCES auth.users(id) ON DELETE CASCADE;")
  await db.exec(read('demo/guest-workspaces.sql'))
  // Legacy demo installation originally preceded the handoff table. Use the
  // exact old allowlist and then the reviewed migration to extend it.
  await db.exec(read('demo/guest-retention.sql').replace("    'rejoyce_security.classroom_handoffs'::regclass,\n",""))
  for(const name of ['20261227041418_classroom_handoff_mvp.sql','20261227050658_handoff_source_snapshots.sql'])await db.exec(read('migrations/'+name))
  await db.exec(read('demo/guest-roles.sql'))
  const before=(await db.query('SELECT id FROM public.organizations ORDER BY id')).rows
  await db.exec('BEGIN')
  await db.exec(read('demo/tests/guest-teacher-handoff-preflight.sql'))
  assert.deepEqual((await db.query('SELECT id FROM public.organizations ORDER BY id')).rows,before)
  assert.equal((await db.query('SELECT count(*)::int AS count FROM rejoyce_security.demo_guest_workspaces')).rows[0].count,0)
  await db.exec('ROLLBACK')
 }finally{await db.close()}
})
