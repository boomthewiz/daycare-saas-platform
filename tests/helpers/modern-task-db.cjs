/* eslint-disable @typescript-eslint/no-require-imports -- Disposable exact hosted task-workflow contract fixture. */
const fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {createClinicalDatabase,ids,actor}=require('./clinical-access-db.cjs')
const migrations=['20261116010521_meal_operations_foundation.sql','20261129081348_admin_daily_checklist.sql','20261129090301_meal_attendance_workspace.sql','20261216032000_support_addon_enrollment.sql','20261217224000_owner_addon_catalog.sql','20261227041418_classroom_handoff_mvp.sql','20261227061208_classroom_handoff_report.sql']
async function createModernTaskDatabase(){
 const db=await createClinicalDatabase()
 const fixture={receiver:randomUUID(),receiverDevice:randomUUID(),foreign:randomUUID(),foreignDevice:randomUUID(),
  personal:randomUUID(),shared:randomUUID(),older:randomUUID(),legacy:randomUUID(),closed:randomUUID(),response:randomUUID(),classIndividual:randomUUID()}
 try{
  await db.exec('RESET ROLE')
  for(const migration of migrations) await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations',migration),'utf8').replace(/\r\n/g,'\n'))
  await db.exec(fs.readFileSync(path.join(__dirname,'../fixtures/modern-task-accountability.sql'),'utf8'))
  // Match hosted rollout order: report has already been installed; source links
  // are added with both the existing report and modern task contract intact.
  await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261227050658_handoff_source_snapshots.sql'),'utf8').replace(/\r\n/g,'\n'))
  for(const [id,device,org,name] of [[fixture.receiver,fixture.receiverDevice,ids.org,'Incoming teacher'],[fixture.foreign,fixture.foreignDevice,ids.foreignOrg,'Other tenant teacher']]){
   await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)',[id,`${id}@example.invalid`])
   await db.query("INSERT INTO public.users(id,organization_id,email,full_name,role,status,pin_hash,pin_reset_required) VALUES($1,$2,$3,$4,'teacher','active','synthetic',false)",[id,org,`${id}@example.invalid`,name])
   await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[device,id])
   await db.query("INSERT INTO public.device_sessions(session_id,user_id,full_auth_at,last_pin_at,unlocked_until) VALUES($1,$2,now(),now(),now()+interval '1 day')",[device,id])
  }
  await actor(db)
  fixture.classId=(await db.query("SELECT public.save_activity_class(NULL,NULL,'Sunshine Classroom',$1,$2,$3,true) value",[ids.north,[ids.client],[ids.staff]])).rows[0].value.id
  await db.exec('RESET ROLE')
  fixture.day=(await db.query("SELECT (statement_timestamp() AT TIME ZONE timezone)::date::text AS local_day FROM rejoyce_security.reporting_settings WHERE organization_id=$1",[ids.org])).rows[0].local_day
  fixture.batch=(await db.query("INSERT INTO rejoyce_security.task_batches(organization_id,created_by,operation,payload,frequency,start_date,end_date) VALUES($1,$2,$3,'{}','daily',$4,$4) RETURNING id",[ids.org,ids.owner,randomUUID(),fixture.day])).rows[0].id
  const rows=[
   [fixture.personal,ids.staff,'Confirm lunch participation',fixture.batch,true,null,true,'individual',null],
   [fixture.shared,null,'Shared playground review',fixture.batch,false,fixture.classId,true,'group',null],
   [fixture.older,ids.staff,'Older recurring task',fixture.batch,true,null,false,null,null],
   [fixture.legacy,ids.staff,'Ordinary legacy task',null,false,null,false,null,null],
   [fixture.closed,ids.staff,'Excused task',fixture.batch,false,null,true,'individual','excused'],
   [fixture.response,ids.staff,'Task with recorded unable response',fixture.batch,false,null,true,'individual',null],
   [fixture.classIndividual,ids.staff,'Individual classroom review',fixture.batch,false,fixture.classId,true,'individual',null],
  ]
  for(const [id,assignee,title,batch,verify,classId,controlled,kind,closed] of rows){
   await db.query("INSERT INTO public.tasks(id,organization_id,teacher_id,title,completed,generated_date,batch_id,requires_verification,task_group_id) VALUES($1,$2,$3,$4,false,$5,$6,$7,$8)",[id,ids.org,assignee,title,fixture.day,batch,verify,classId])
   if(batch) await db.query("INSERT INTO rejoyce_security.task_events(task_id,version,actor_id,action) VALUES($1,1,$2,'created')",[id,ids.owner])
   if(controlled)await db.query('INSERT INTO rejoyce_security.task_controls(task_id,organization_id,required,assignment_kind,closed_outcome) VALUES($1,$2,false,$3,$4)',[id,ids.org,kind,closed])
  }
  await db.query("INSERT INTO rejoyce_security.task_responses(task_id,organization_id,user_id,attempt,reason,requires_review,decision) VALUES($1,$2,$3,1,'Synthetic unresolved response',true,'pending')",[fixture.response,ids.org,ids.staff])
  await actor(db)
  return {db,fixture}
 }catch(error){await db.close();throw error}
}
module.exports={createModernTaskDatabase,ids,actor}
