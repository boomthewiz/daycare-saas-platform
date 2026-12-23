/* eslint-disable @typescript-eslint/no-require-imports -- Isolated PostgreSQL fixture. */
const fs=require('node:fs'),path=require('node:path')
const {createDatabase,ids,actor}=require('../client-program.fixture.cjs')
// Normalize checkout line endings before PostgreSQL stores function source used by migration guards.
const readSql=(file,encoding)=>fs.readFileSync(file,encoding).replace(/\r\n/g,'\n')

async function createFoundationsDatabase({taskCompletion=true}={}){
 const db=await createDatabase()
 await db.exec('RESET ROLE; ALTER TABLE auth.users ADD COLUMN invited_at timestamptz, ADD COLUMN email_confirmed_at timestamptz, ADD COLUMN banned_until timestamptz;')
 for(const file of ['20261008061322_onboarding_progress.sql','20261017192817_daycare_operational_reports.sql','20261017192818_correct_canceled_onboarding_milestone.sql','20261018084149_branch_attendance.sql','20261018084157_session_context_tags.sql']) await db.exec(readSql(path.join(__dirname,'../../supabase/migrations',file),'utf8'))
 const readiness=readSql(path.join(__dirname,'../../supabase/migrations/20261007195601_portal_enhancements.sql'),'utf8').split('-- Existing terminology')[0]
 await db.exec(readiness+'COMMIT;')
 await db.exec(readSql(path.join(__dirname,'../../supabase/migrations/20261019194610_p1_activity_and_attendance_activation.sql'),'utf8'))
 await db.exec(readSql(path.join(__dirname,'../../supabase/migrations/20261019202944_p2_scheduling_reliability.sql'),'utf8'))
 await db.exec(readSql(path.join(__dirname,'../../supabase/migrations/20261022044100_classes_group_activities.sql'),'utf8'))
 await db.exec(readSql(path.join(__dirname,'../../supabase/migrations/20261023215652_account_service_model.sql'),'utf8'))
 await db.exec(readSql(path.join(__dirname,'../../supabase/migrations/20261024082651_schedule_conflict_reviews.sql'),'utf8'))
 if(taskCompletion)await db.exec(readSql(path.join(__dirname,'../../supabase/migrations/20261222195000_task_completion_provenance.sql'),'utf8'))
 ids.north='70000000-0000-4000-8000-000000000001';ids.south='70000000-0000-4000-8000-000000000002';ids.foreignBranch='70000000-0000-4000-8000-000000000003'
 await db.exec(`INSERT INTO public.organization_locations(id,organization_id,name) VALUES('${ids.north}','${ids.org}','North'),('${ids.south}','${ids.org}','South'),('${ids.foreignBranch}','${ids.foreignOrg}','Foreign');
 INSERT INTO public.client_locations(organization_id,client_id,location_id) VALUES('${ids.org}','${ids.client}','${ids.north}'),('${ids.org}','${ids.client}','${ids.south}');`)
 await actor(db);await db.query("SELECT public.set_reporting_timezone('America/Chicago')")
 return db
}
module.exports={createFoundationsDatabase,ids,actor}
