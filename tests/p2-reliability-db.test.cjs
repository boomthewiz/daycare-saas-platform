/* eslint-disable @typescript-eslint/no-require-imports -- Isolated synthetic PostgreSQL coverage. */
require('./setup.cjs')
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto')
const {createFoundationsDatabase,ids,actor}=require('./helpers/daycare-foundations-db.cjs')
const value=db=>async(sql,args=[])=>(await db.query(sql,args)).rows[0].value
test('saved choices search by kind beyond 500 and resolve selected IDs independently; lifecycle preserves snapshots',async()=>{
 const db=await createFoundationsDatabase(),val=value(db)
 try{
  await db.exec(`RESET ROLE;INSERT INTO rejoyce_security.session_choices(organization_id,kind,label,created_by) SELECT '${ids.org}','tag','AAA '||lpad(n::text,4,'0'),'${ids.owner}' FROM generate_series(1,530) n;SET ROLE authenticated;`)
  const location=await val("SELECT public.save_session_choice('location','ZZZ room','shared') value")
  assert.equal((await val('SELECT public.session_context() value')).choices.some(row=>row.id===location),false,'reproduce legacy combined limit')
  const found=await val("SELECT public.search_session_choices('location','ZZZ',0,false) value")
  assert.equal(found.rows[0].id,location)
  assert.equal((await val('SELECT public.session_context_v2(NULL,$1,NULL) value',[[location]])).choices[0].id,location)
  const page=await val("SELECT public.search_session_choices('tag','AAA',0,false) value"),next=await val("SELECT public.search_session_choices('tag','AAA',1,false) value")
  assert.equal(page.rows.length,20);assert.equal(page.hasMore,true);assert.equal(new Set([...page.rows,...next.rows].map(row=>row.id)).size,40)
  const tag=page.rows[0]
  const session=await val("SELECT public.create_scheduled_context_session($1,$2,now(),now()+interval '1 hour','direct_therapy',NULL,$3,$4,'activity') value",[ids.client,ids.staff,[tag.id],randomUUID()])
  await val("SELECT public.update_session_choice($1,1,'rename','Renamed choice') value",[tag.id])
  await assert.rejects(val("SELECT public.update_session_choice($1,1,'archive') value",[tag.id]),{code:'40001'})
  await val("SELECT public.update_session_choice($1,2,'archive') value",[tag.id])
  assert.equal((await val('SELECT public.session_context($1) value',[session.session_id])).tags[0].label,tag.label)
  await assert.rejects(val("SELECT public.save_session_choice('tag','renamed choice','shared') value"),{code:'40001'})
  assert.equal((await val("SELECT public.search_session_choices('tag','Renamed',0,false) value")).rows.length,0)
  assert.equal((await val('SELECT public.session_context_v2(NULL,$1,NULL) value',[[tag.id]])).choices[0].active,false)
  await val("SELECT public.update_session_choice($1,3,'restore') value",[tag.id])
  assert.equal(await val("SELECT public.save_session_choice('tag','Renamed choice','shared') value"),tag.id)
  await assert.rejects(val("SELECT public.update_session_choice($1,4,'rename',$2) value",[tag.id,page.rows[1].label]),{code:'40001'})
  await actor(db,ids.staff,ids.staffDevice);await assert.rejects(val("SELECT public.search_session_choices('tag','',0,true) value"),{code:'42501'})
 }finally{await db.close()}
})
test('opaque save recovery resolves committed receipts and cancellation fences delayed old/new requests',async()=>{
 const db=await createFoundationsDatabase(),val=value(db)
 const create=(op)=>val("SELECT public.create_scheduled_context_session($1,$2,now(),now()+interval '1 hour','direct_therapy',NULL,'{}',$3,'activity') value",[ids.client,ids.staff,op])
 try{
  const committed=randomUUID(),session=await create(committed)
  assert.deepEqual(await val('SELECT public.recover_session_creation($1,false) value',[committed]),{state:'committed',session_id:session.session_id})
  assert.equal((await val('SELECT public.recover_session_creation($1,true) value',[committed])).state,'committed','cancel after commit does not hide committed session')
  const pending=randomUUID();assert.equal((await val('SELECT public.recover_session_creation($1,false) value',[pending])).state,'unconfirmed')
  assert.equal((await val('SELECT public.recover_session_creation($1,true) value',[pending])).state,'canceled')
  await assert.rejects(create(pending),{code:'40001'})
  await assert.rejects(val("SELECT public.create_context_session($1,$2,now(),now()+interval '1 hour','direct_therapy',NULL,'{}',$3) value",[ids.client,ids.staff,pending]),{code:'40001'})
  await db.exec(`RESET ROLE;INSERT INTO public.user_permissions(organization_id,user_id,can_manage_sessions) VALUES('${ids.org}','${ids.staff}',true);SET ROLE authenticated;`)
  await actor(db,ids.staff,ids.staffDevice)
  await assert.rejects(val('SELECT public.recover_session_creation($1,false) value',[committed]),{code:'42501'})
  await assert.rejects(val('SELECT public.recover_session_creation($1,false) value',[pending]),{code:'42501'})
 }finally{await db.close()}
})
test('local correction candidates reject DST gaps and require an explicit valid occurrence for folds',async()=>{
 const db=await createFoundationsDatabase(),val=value(db)
 try{
  const visit=await val("SELECT public.attendance_mutate('check_in',$1,$2,p_operation:=$3) value",[ids.client,ids.north,randomUUID()])
  let options=await val("SELECT public.attendance_local_options($1,'2026-03-08T02:30:00'::timestamp) value",[visit.id])
  assert.deepEqual(options.instants,[])
  options=await val("SELECT public.attendance_local_options($1,'2026-11-01T01:30:00'::timestamp) value",[visit.id])
  assert.equal(options.instants.length,2);assert.equal(new Date(options.instants[1])-new Date(options.instants[0]),3600000)
  await assert.rejects(val("SELECT public.correct_attendance_local($1,1,$2,'2026-11-01T01:30:00',NULL,NULL,NULL,'Invalid occurrence',$3) value",[visit.id,ids.north,randomUUID()]),{code:'22023'})
  await assert.rejects(val("SELECT public.correct_attendance_local($1,1,$2,'2026-03-08T02:30:00',NULL,'2026-03-08T08:30:00Z',NULL,'Nonexistent',$3) value",[visit.id,ids.north,randomUUID()]),{code:'22023'})
  const {organizationLocalTime}=require('./helpers/load-ts.cjs')('lib/organization-local-time.ts')
  const local=organizationLocalTime(visit.check_in,'America/Chicago')
  options=await val('SELECT public.attendance_local_options($1,$2) value',[visit.id,local])
  const corrected=await val('SELECT public.correct_attendance_local($1,1,$2,$3,NULL,$4,NULL,$5,$6) value',[visit.id,ids.north,local,options.instants[0],'Current local correction',randomUUID()])
  assert.equal(corrected.version,2)
  await actor(db,ids.staff,ids.staffDevice);await assert.rejects(val('SELECT public.attendance_local_options($1,$2) value',[visit.id,local]),{code:'42501'})
 }finally{await db.close()}
})
test('tasks use organization-local due dates, explicit owners and current client links without legacy joins',async()=>{
 const db=await createFoundationsDatabase(),val=value(db)
 try{
  await db.exec(`RESET ROLE;INSERT INTO public.tasks(organization_id,teacher_id,client_id,title,due_at) VALUES
   ('${ids.org}','${ids.staff}','${ids.sourceClient}','Late local task','2026-10-20T02:00:00Z'),
   ('${ids.org}','${ids.owner}',NULL,'Other owner task','2026-10-20T02:00:00Z');
   INSERT INTO public.tasks(organization_id,teacher_id,title,generated_date) VALUES('${ids.org}','${ids.staff}','Date-only legacy','2026-10-19');SET ROLE authenticated;`)
  let result=await val("SELECT public.task_workspace('2026-10-19',0) value")
  assert.equal(result.rows.length,3);assert.equal(result.timezone,'America/Chicago')
  assert.equal((await val("SELECT public.task_workspace('2026-10-20',0) value")).rows.length,0)
  await actor(db,ids.staff,ids.staffDevice)
  result=await val("SELECT public.task_workspace('2026-10-19',0) value");assert.equal(result.rows.length,2);assert.equal(result.rows.find(row=>row.title==='Late local task').client_name,null,'task assignment does not confer clinical client access')
  assert.deepEqual(result.staff,[])
  const task=result.rows[0]
  await assert.rejects(val('SELECT public.set_task_owner($1,$2,$3) value',[task.id,ids.owner,ids.staff]),{code:'42501'})
  await val('SELECT public.set_task_completed($1,false,true) value',[task.id])
  await assert.rejects(val('SELECT public.set_task_completed($1,false,true) value',[task.id]),{code:'40001'})
  await assert.rejects(db.query("UPDATE public.tasks SET title='Unauthorized' WHERE id=$1",[task.id]),{code:'42501'})
  const count=await val('SELECT count(*)::integer value FROM public.tasks');assert.equal(count,2,'direct RLS matches RPC ownership')
  await actor(db)
  const unassigned=await val("INSERT INTO public.tasks(organization_id,title,due_at) VALUES($1,'Unassigned',now()) RETURNING id value",[ids.org])
  await actor(db,ids.staff,ids.staffDevice)
  await assert.rejects(val('SELECT public.set_task_completed($1,false,true) value',[unassigned]),{code:'42501'})
  await actor(db)
  await val('SELECT public.set_task_owner($1,$2,NULL) value',[unassigned,ids.staff])
  await assert.rejects(val('SELECT public.set_task_owner($1,$2,NULL) value',[unassigned,ids.owner]),{code:'40001'})
  await actor(db,ids.staff,ids.staffDevice);await val('SELECT public.set_task_completed($1,false,true) value',[unassigned])
  await actor(db);await db.exec('RESET ROLE;DELETE FROM rejoyce_security.reporting_settings;SET ROLE authenticated;')
  await assert.rejects(val('SELECT public.task_workspace(NULL,0) value'),{code:'22023'})
 }finally{await db.close()}
})

test('task completion provenance is server-owned, distinct from due date, and follows current task state',async()=>{
 const db=await createFoundationsDatabase(),val=value(db)
 try{
  await db.exec(`RESET ROLE;INSERT INTO public.tasks(organization_id,teacher_id,title,due_at,completed,completed_at,completed_by) VALUES
    ('${ids.org}','${ids.staff}','Prior completed','2026-10-20T02:00:00Z',true,'2026-10-20T00:00:00Z','${ids.owner}'),
    ('${ids.org}','${ids.staff}','New completion','2026-10-20T02:00:00Z',false,NULL,NULL),
    ('${ids.org}','${ids.owner}','Other assignment','2026-10-20T02:00:00Z',false,NULL,NULL),
    ('${ids.foreignOrg}',NULL,'Foreign task','2026-10-20T02:00:00Z',false,NULL,NULL);SET ROLE authenticated;`)
  const read=()=>val("SELECT public.task_workspace('2026-10-19',0) value")
  const task=(await read()).rows.find(row=>row.title==='New completion')
  const legacy=(await read()).rows.find(row=>row.title==='Prior completed')
  assert.equal(legacy.completed,true);assert.equal(legacy.completed_at,null);assert.equal(legacy.completed_by_name,null)
  const other=(await read()).rows.find(row=>row.title==='Other assignment')
  await actor(db,ids.staff,ids.staffDevice)
  assert.equal((await read()).rows.some(row=>row.id===other.id),false)
  await assert.rejects(val('SELECT public.set_task_completed($1,false,true) value',[other.id]),{code:'42501'})
  const before=await val('SELECT clock_timestamp() value')
  await val('SELECT public.set_task_completed($1,false,true) value',[task.id])
  const after=await val('SELECT clock_timestamp() value')
  let row=(await read()).rows.find(row=>row.id===task.id)
  assert.equal(row.completed,true);assert.equal(row.completed_by_name,'Synthetic staff')
  assert.equal(row.due_at,task.due_at);assert.notEqual(row.completed_at,task.due_at)
  assert.ok(+new Date(row.completed_at)>=+new Date(before));assert.ok(+new Date(row.completed_at)<=+new Date(after))
  const recordedAt=row.completed_at
  await assert.rejects(val('SELECT public.set_task_completed($1,false,true) value',[task.id]),{code:'40001'})
  await val('SELECT public.set_task_completed($1,true,true) value',[task.id])
  assert.equal((await read()).rows.find(row=>row.id===task.id).completed_at,recordedAt)
  await actor(db)
  await db.exec(`RESET ROLE;UPDATE public.tasks SET completed_at='2000-01-01',completed_by='${ids.owner}' WHERE id='${task.id}';SET ROLE authenticated;`)
  row=(await read()).rows.find(row=>row.id===task.id)
  assert.equal(row.completed_by_name,'Synthetic staff');assert.equal(row.completed_at,recordedAt)
  await val('SELECT public.set_task_owner($1,$2,$3) value',[task.id,ids.owner,ids.staff])
  assert.equal((await read()).rows.find(row=>row.id===task.id).completed_by_name,'Synthetic staff','actor is not assignee')
  await val('SELECT public.set_task_completed($1,true,false) value',[task.id])
  row=(await read()).rows.find(row=>row.id===task.id)
  assert.equal(row.completed,false);assert.equal(row.completed_at,null);assert.equal(row.completed_by_name,null)
  await val('SELECT public.set_task_completed($1,false,true) value',[task.id])
  row=(await read()).rows.find(row=>row.id===task.id)
  assert.equal(row.completed_by_name,'Synthetic owner');assert.ok(+new Date(row.completed_at)>=+new Date(recordedAt))
  assert.equal((await read()).rows.some(row=>row.title==='Foreign task'),false)
 }finally{await db.close()}
})

const fs=require('node:fs'),path=require('node:path')
const taskMigration=()=>fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261222195000_task_completion_provenance.sql'),'utf8').replace(/\r\n/g,'\n')
test('existing accountability schema keeps newer workspace and batch wrapper, patches only compatible legacy RPC',async()=>{
 const db=await createFoundationsDatabase({taskCompletion:false}),val=value(db)
 try{
  await db.exec(`RESET ROLE;
   ALTER TABLE public.tasks ADD COLUMN completed_at timestamptz, ADD COLUMN completed_by uuid, ADD COLUMN batch_id uuid;
   ALTER FUNCTION rejoyce_security.set_task_completed(uuid,boolean,boolean) RENAME TO set_legacy_task_completed;
   CREATE FUNCTION rejoyce_security.set_task_completed(p_task uuid,p_expected boolean,p_completed boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
   BEGIN
    IF EXISTS(SELECT 1 FROM public.tasks WHERE id=p_task AND batch_id IS NOT NULL) THEN RAISE EXCEPTION 'Use batch completion workflow' USING ERRCODE='42501'; END IF;
    PERFORM rejoyce_security.set_legacy_task_completed(p_task,p_expected,p_completed);
   END; $$;
   REVOKE ALL ON FUNCTION rejoyce_security.set_task_completed(uuid,boolean,boolean) FROM PUBLIC,anon;
   GRANT EXECUTE ON FUNCTION rejoyce_security.set_task_completed(uuid,boolean,boolean) TO authenticated;
   CREATE FUNCTION rejoyce_security.guard_task_occurrence() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
   BEGIN
    IF OLD.batch_id IS NOT NULL AND (NEW.completed_at IS DISTINCT FROM OLD.completed_at OR NEW.completed_by IS DISTINCT FROM OLD.completed_by) THEN RAISE EXCEPTION 'Batch metadata protected'; END IF;
    RETURN NEW;
   END; $$;
   CREATE TRIGGER guard_task_occurrence BEFORE UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION rejoyce_security.guard_task_occurrence();`)
  // Hosted PostgreSQL preserves CRLF inside dollar-quoted function bodies.
  const legacyDefinition=await val("SELECT pg_get_functiondef('rejoyce_security.set_legacy_task_completed(uuid,boolean,boolean)'::regprocedure) value")
  await db.exec(legacyDefinition.replace(/\r?\n/g,'\r\n'))
  assert.equal(await val("SELECT strpos(prosrc,E'\\r\\n')>0 value FROM pg_proc WHERE oid='rejoyce_security.set_legacy_task_completed(uuid,boolean,boolean)'::regprocedure"),true)
  // Synthetic newer workspace contract: fields already exist and additional accountability data must survive unchanged.
  const sql=taskMigration()
  const start=sql.lastIndexOf('CREATE OR REPLACE FUNCTION rejoyce_security.task_workspace')
  const newer=sql.slice(start,sql.indexOf('END; $$;',start)+8).replace("jsonb_build_object('organizationId'", "jsonb_build_object('accountability',jsonb_build_object('futureControl',true),'organizationId'")
  await db.exec(newer)
  const definitions=()=>val(`SELECT jsonb_build_object('workspace',pg_get_functiondef('rejoyce_security.task_workspace(date,integer)'::regprocedure),'wrapper',pg_get_functiondef('rejoyce_security.set_task_completed(uuid,boolean,boolean)'::regprocedure),'guard',pg_get_functiondef('rejoyce_security.guard_task_occurrence()'::regprocedure),'legacyAcl',(SELECT proacl::text FROM pg_proc WHERE oid='rejoyce_security.set_legacy_task_completed(uuid,boolean,boolean)'::regprocedure),'legacyOid','rejoyce_security.set_legacy_task_completed(uuid,boolean,boolean)'::regprocedure::oid) value`)
  const before=await definitions()
  await db.exec(sql)
  assert.deepEqual(await definitions(),before,'newer contract, guard, legacy ACL and OID preserved')
  assert.equal(await val("SELECT count(*)::integer value FROM pg_trigger WHERE tgrelid='public.tasks'::regclass AND tgname='record_task_completion_provenance'"),0,'no all-task trigger on newer schema')
  await db.exec(`INSERT INTO public.tasks(organization_id,teacher_id,title,due_at,batch_id,completed) VALUES
   ('${ids.org}','${ids.staff}','Legacy pending','2026-10-20T02:00:00Z',NULL,false),
   ('${ids.org}','${ids.staff}','Legacy historical','2026-10-20T02:00:00Z',NULL,true),
   ('${ids.org}','${ids.staff}','Batch pending','2026-10-20T02:00:00Z','${ids.device}',false)`)
  await actor(db,ids.staff,ids.staffDevice)
  const read=()=>val("SELECT public.task_workspace('2026-10-19',0) value")
  const snap=await read()
  assert.equal(snap.accountability.futureControl,true)
  const pending=snap.rows.find(row=>row.title==='Legacy pending')
  const history=snap.rows.find(row=>row.title==='Legacy historical')
  const batch=snap.rows.find(row=>row.title==='Batch pending')
  assert.equal(history.completed_at,null)
  await val('SELECT public.set_task_completed($1,true,true) value',[history.id])
  assert.equal((await read()).rows.find(row=>row.id===history.id).completed_at,null,'unchanged legacy history is not fabricated')
  await assert.rejects(val('SELECT public.set_task_completed($1,false,true) value',[batch.id]),{code:'42501'})
  await val('SELECT public.set_task_completed($1,false,true) value',[pending.id])
  let row=(await read()).rows.find(row=>row.id===pending.id)
  assert.equal(row.completed,true);assert.equal(row.completed_by_name,'Synthetic staff');assert.ok(row.completed_at)
  const timestamp=row.completed_at
  await val('SELECT public.set_task_completed($1,true,true) value',[pending.id])
  assert.equal((await read()).rows.find(row=>row.id===pending.id).completed_at,timestamp)
  await assert.rejects(val('SELECT public.set_task_completed($1,false,true) value',[pending.id]),{code:'40001'})
  await val('SELECT public.set_task_completed($1,true,false) value',[pending.id])
  row=(await read()).rows.find(row=>row.id===pending.id)
  assert.equal(row.completed,false);assert.equal(row.completed_at,null);assert.equal(row.completed_by_name,null)
  await actor(db)
  await val('SELECT public.set_task_completed($1,false,true) value',[pending.id])
  row=(await read()).rows.find(row=>row.id===pending.id)
  assert.equal(row.completed_by_name,'Synthetic owner')
  assert.equal((await read()).rows.find(row=>row.id===batch.id).completed,false)
 }finally{await db.close()}
})
test('partial provenance schema fails closed rather than overwriting an uncertain contract',async()=>{
 const db=await createFoundationsDatabase({taskCompletion:false}),val=value(db)
 try{
  await db.exec('RESET ROLE;ALTER TABLE public.tasks ADD COLUMN completed_at timestamptz')
  const before=await val("SELECT pg_get_functiondef('rejoyce_security.task_workspace(date,integer)'::regprocedure) value")
  await assert.rejects(db.exec(taskMigration()),/Partial task completion schema/)
  await db.exec('ROLLBACK')
  assert.equal(await val("SELECT pg_get_functiondef('rejoyce_security.task_workspace(date,integer)'::regprocedure) value"),before)
  assert.equal(await val("SELECT count(*)::integer value FROM pg_attribute WHERE attrelid='public.tasks'::regclass AND attname='completed_by' AND NOT attisdropped"),0)
 }finally{await db.close()}
})
