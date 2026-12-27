/* eslint-disable @typescript-eslint/no-require-imports -- Independent local PostgreSQL connections. */
require('./setup.cjs')
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto')
test('independent PostgreSQL transactions serialize duplicate check-ins, retries and stale corrections',{skip:false},async()=>{
 const dbName=`attendance_test_${process.pid}`
 const postgres=require(process.env.REJOYCE_POSTGRES_CLIENT)
 const run=async(sql,database=dbName)=>{
  const client=postgres({host:'127.0.0.1',port:55439,username:'postgres',database,max:1,prepare:false,onnotice:()=>{}})
  try{const result=await client.unsafe(sql).simple();const rows=Array.isArray(result[0])?result.at(-1):result;const value=rows?.[0]?Object.values(rows[0])[0]:'';return value instanceof Date?value.toISOString():value&&typeof value==='object'?JSON.stringify(value):String(value)}finally{await client.end({timeout:1})}
 };
 await run(`CREATE DATABASE ${dbName};`,'postgres')
 const org='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222',device='33333333-3333-4333-8333-333333333333',client='44444444-4444-4444-8444-444444444444',branch='55555555-5555-4555-8555-555555555555'
 const auth=`SELECT set_config('request.jwt.claim.sub','${user}',false); SELECT set_config('request.jwt.claims','${JSON.stringify({sub:user,session_id:device,role:'authenticated'})}',false);SET ROLE authenticated;`
 try{
  await run(`DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;DO $$ BEGIN CREATE ROLE supabase_auth_admin; EXCEPTION WHEN duplicate_object THEN NULL; END $$;DO $$ BEGIN CREATE ROLE supabase_admin; EXCEPTION WHEN duplicate_object THEN NULL; END $$;DO $$ BEGIN CREATE ROLE authenticator; EXCEPTION WHEN duplicate_object THEN NULL; END $$;CREATE SCHEMA auth;
   CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb,invited_at timestamptz,email_confirmed_at timestamptz,banned_until timestamptz);
   CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz,created_at timestamptz DEFAULT now(),aal text);
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
   CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT auth.jwt()->>'role'$$;
   GRANT USAGE ON SCHEMA auth TO authenticated;GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated;`)
  await run(fs.readFileSync(process.env.REJOYCE_BASELINE_SQL,'utf8'))
  for(const file of ['20261004053317_client_care_teams.sql','20261008061322_onboarding_progress.sql','20261017192817_daycare_operational_reports.sql','20261017192818_correct_canceled_onboarding_milestone.sql','20261018084149_branch_attendance.sql','20261018084157_session_context_tags.sql','20261019194610_p1_activity_and_attendance_activation.sql','20261019202944_p2_scheduling_reliability.sql','20261022044100_classes_group_activities.sql','20261023215652_account_service_model.sql','20261024082651_schedule_conflict_reviews.sql'])await run(fs.readFileSync(path.join(__dirname,'../supabase/migrations',file),'utf8'))
  await run(`INSERT INTO rejoyce_security.session_policy(singleton,enforced) VALUES(true,true) ON CONFLICT(singleton) DO UPDATE SET enforced=true;
   INSERT INTO public.organizations(id,name) VALUES('${org}','Concurrent synthetic');INSERT INTO auth.users(id,email) VALUES('${user}','synthetic@example.invalid');
   INSERT INTO public.users(id,organization_id,role,status,pin_hash,pin_reset_required) VALUES('${user}','${org}','owner','active','synthetic',false);
   INSERT INTO auth.sessions(id,user_id) VALUES('${device}','${user}');INSERT INTO public.device_sessions(session_id,user_id,full_auth_at,last_pin_at,unlocked_until) VALUES('${device}','${user}',now(),now(),now()+interval '1 hour');
   INSERT INTO public.clients(id,organization_id,first_name,status) VALUES('${client}','${org}','Concurrent child','active');INSERT INTO public.organization_locations(id,organization_id,name) VALUES('${branch}','${org}','North');
   INSERT INTO public.client_locations(organization_id,client_id,location_id) VALUES('${org}','${client}','${branch}');INSERT INTO rejoyce_security.reporting_settings(organization_id,timezone,updated_by) VALUES('${org}','America/Chicago','${user}');`)
  const checkin=op=>`${auth}SELECT public.attendance_mutate('check_in','${client}','${branch}',p_operation:='${op}');`
  const raced=await Promise.allSettled([run(checkin(randomUUID())),run(checkin(randomUUID()))])
  assert.equal(raced.filter(result=>result.status==='fulfilled').length,1,'only one distinct check-in commits')
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.attendance_events'), '1')
  const visit=JSON.parse(await run('SELECT row_to_json(v) FROM rejoyce_security.attendance_visits v LIMIT 1'))
  const closeOp=randomUUID(),close=`${auth}SELECT public.attendance_mutate('check_out',p_visit:='${visit.id}',p_version:=1,p_operation:='${closeOp}');`
  const retries=await Promise.all([run(close),run(close)])
  assert.equal(retries[0],retries[1],'same-operation concurrent retries return identical receipts')
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.attendance_events'), '2')
  const correction=()=>`${auth}SELECT public.attendance_mutate('correct',p_branch:='${branch}',p_visit:='${visit.id}',p_version:=2,p_in:='${visit.check_in}',p_out:=(SELECT check_out FROM rejoyce_security.attendance_visits LIMIT 1),p_reason:='Concurrent correction',p_operation:='${randomUUID()}');`
  // Pass the closed instant as data, never read a private table from the caller role.
  const closed=await run('SELECT check_out FROM rejoyce_security.attendance_visits LIMIT 1')
  const edits=await Promise.allSettled([run(correction().replace('(SELECT check_out FROM rejoyce_security.attendance_visits LIMIT 1)',`'${closed}'::timestamptz`)),run(correction().replace('(SELECT check_out FROM rejoyce_security.attendance_visits LIMIT 1)',`'${closed}'::timestamptz`))])
  assert.equal(edits.filter(result=>result.status==='fulfilled').length,1,'one correction wins and the stale editor is rejected')
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.attendance_events'),'3')
  await run(`INSERT INTO public.session_types(organization_id,name,code,default_duration_minutes) VALUES('${org}','Play','play',60)`)
  const creation=op=>`${auth}SELECT public.create_scheduled_context_session('${client}','${user}','2026-10-20T12:00:00Z','2026-10-20T13:00:00Z','play',NULL,'{}','${op}','activity')`
  const sessionOp=randomUUID(),created=await Promise.all([run(creation(sessionOp)),run(creation(sessionOp))]);assert.equal(created[0],created[1])
  const racing=randomUUID(),outcome=await Promise.allSettled([run(creation(racing)),run(`${auth}SELECT public.recover_session_creation('${racing}',true)`)]),recovered=JSON.parse(outcome[1].value)
  assert.ok(['committed','canceled'].includes(recovered.state))
  assert.equal(await run(`SELECT count(*) FROM rejoyce_security.session_creation_operations WHERE operation_id='${racing}'`),recovered.state==='committed'?'1':'0')
  if(recovered.state==='canceled')assert.equal(outcome[0].status,'rejected','cancel-first fences delayed creation')

  const groupStaff=randomUUID();await run(`INSERT INTO auth.users(id,email) VALUES('${groupStaff}','group@example.invalid');INSERT INTO public.users(id,organization_id,full_name,role,status) VALUES('${groupStaff}','${org}','Group staff','teacher','active');`)
  const classResult=JSON.parse(await run(`${auth}SELECT public.save_activity_class(NULL,NULL,'Concurrent class','${branch}',ARRAY['${client}']::uuid[],ARRAY['${groupStaff}']::uuid[],true)`))
  const groupCreation=op=>`${auth}SELECT public.create_group_activity('${classResult.id}',1,'Concurrent activity',ARRAY['${client}']::uuid[],ARRAY['${groupStaff}']::uuid[],'2026-10-22T12:00Z','2026-10-22T13:00Z','play',NULL,'${op}')`
  const groupOp=randomUUID(),groupRetries=await Promise.all([run(groupCreation(groupOp)),run(groupCreation(groupOp))]);assert.equal(groupRetries[0],groupRetries[1]);assert.equal(await run('SELECT count(*) FROM rejoyce_security.group_activities'),'1')
  const cancelGroup=randomUUID(),groupRace=await Promise.allSettled([run(groupCreation(cancelGroup)),run(`${auth}SELECT public.recover_session_creation('${cancelGroup}',true)`)]),groupOutcome=JSON.parse(groupRace[1].value)
  assert.ok(['committed','canceled'].includes(groupOutcome.state));if(groupOutcome.state==='canceled')assert.equal(groupRace[0].status,'rejected')
  const classEdit=()=>`${auth}SELECT public.save_activity_class('${classResult.id}',1,'Concurrent edited','${branch}',ARRAY['${client}']::uuid[],ARRAY['${groupStaff}']::uuid[],true)`
  assert.equal((await Promise.allSettled([run(classEdit()),run(classEdit())])).filter(result=>result.status==='fulfilled').length,1)
  await run(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261227070336_coverage_observation_foundation.sql'),'utf8'))
  const coverageSite=randomUUID(),coverageRoom=randomUUID(),coverageObservation=randomUUID()
  const coverageSave=(kind,id,expected,payload,op=randomUUID())=>run(`${auth}SELECT public.coverage_save('${org}','${user}','${op}','${kind}','${id}',${expected},'${JSON.stringify(payload)}'::jsonb)`)
  const siteFacts={label:'Physical site',capacity:50,active:true},siteOp=randomUUID()
  const siteRetries=await Promise.all([coverageSave('site',coverageSite,0,siteFacts,siteOp),coverageSave('site',coverageSite,0,siteFacts,siteOp)])
  assert.equal(siteRetries[0],siteRetries[1],'identical coverage operation returns same receipt')
  const siteEdits=await Promise.allSettled([coverageSave('site',coverageSite,1,{...siteFacts,capacity:55}),coverageSave('site',coverageSite,1,{...siteFacts,capacity:60})])
  assert.equal(siteEdits.filter(r=>r.status==='fulfilled').length,1,'site revision is serialized')
  await coverageSave('room',coverageRoom,0,{label:'Physical room',capacity:null,active:true,site:coverageSite,siteVersion:2,branch,class:classResult.id})
  await coverageSave('observation',coverageObservation,0,{room:coverageRoom,roomVersion:1,siteVersion:2,children:0,supervising:null,confirmed:true})
  const corrections=await Promise.allSettled([coverageSave('correction',coverageObservation,1,{children:1,supervising:null,reason:'count_entry_error',confirmed:true}),coverageSave('correction',coverageObservation,1,{children:2,supervising:0,reason:'count_entry_error',confirmed:true})])
  assert.equal(corrections.filter(r=>r.status==='fulfilled').length,1,'stale concurrent correction cannot overwrite original')
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.coverage_observation_versions'),'2')
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.coverage_site_versions'),'2')
  const modelEdit=model=>`${auth}SELECT public.set_account_service_model('${org}','${model}',0)`
  const models=await Promise.allSettled([run(modelEdit('daycare')),run(modelEdit('aba'))])
  assert.equal(models.filter(result=>result.status==='fulfilled').length,1,'only one first confirmation wins')
  assert.match(models.find(result=>result.status==='rejected').reason.message,/changed/)
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.service_model_history'),'1')
  const proposed=()=>({p_child:client,p_provider:groupStaff,p_start:'2026-12-01T14:00Z',p_end:'2026-12-01T15:00Z',p_type:'play',p_location:null,p_tags:[],p_intent:'activity',p_operation:randomUUID()})
  const p1=proposed(),p2=proposed()
  const review=async p=>JSON.parse(await run(`${auth}SELECT public.schedule_conflicts('create_session','${JSON.stringify(p)}'::jsonb)`))
  const r1=await review(p1),r2=await review(p2);assert.equal(r1.totalEvents,0);assert.equal(r2.totalEvents,0)
  const commit=(p,r)=>run(`${auth}SELECT public.save_reviewed_schedule('create_session','${JSON.stringify(p)}'::jsonb,'${r.reviewId}','{}')`)
  const results=(await Promise.all([commit(p1,r1),commit(p2,r2)])).map(JSON.parse)
  assert.equal(results.filter(r=>r.session_id).length,1,'one overlapping save commits from clean reviews')
  assert.equal(results.filter(r=>r.review_required?.staffEvents===1).length,1,'second transaction must review the new booking')
  await run(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261025012613_scheduling_timezone.sql'),'utf8'))
  const timezoneEdit=(zone,version)=>run(`${auth}SELECT public.set_scheduling_timezone('${org}','${zone}',${version})`)
  const zones=await Promise.allSettled([timezoneEdit('America/Chicago',0),timezoneEdit('Asia/Tokyo',0)])
  assert.equal(zones.filter(r=>r.status==='fulfilled').length,1,'only one first scheduling timezone confirmation wins')
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.scheduling_timezone_history'),'1')
  await timezoneEdit('America/Chicago',1)
  const clockPayload={...proposed(),p_start:'2026-12-02T14:00Z',p_end:'2026-12-02T15:00Z',p_clock:{timezone:'America/Chicago',version:2,startLocal:'2026-12-02T08:00',endLocal:'2026-12-02T09:00'}}
  const clockReview=await review(clockPayload)
  const race=await Promise.allSettled([commit(clockPayload,clockReview),timezoneEdit('Asia/Tokyo',2)])
  assert.equal(race[1].status,'fulfilled')
  if(race[0].status==='rejected'){
   assert.match(race[0].reason.message,/changed or unverified/)
   assert.equal(await run("SELECT count(*) FROM public.sessions WHERE scheduled_start='2026-12-02T14:00Z'"),'0')
  }else assert.ok(JSON.parse(race[0].value).session_id,'save before timezone change preserves reviewed instant')
  await assert.rejects(commit(clockPayload,clockReview),/changed or unverified/,'stale receipt retries cannot bypass timezone check')
  await run(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261025020957_conflict_write_coverage.sql'),'utf8'))
  await timezoneEdit('UTC',3)
  for(const writer of ['legacy-rpc','direct-table']){
   const day=writer==='legacy-rpc'?'2040-03-01':'2040-03-02'
   const p={...proposed(),p_start:day+'T14:00Z',p_end:day+'T15:00Z',p_clock:{timezone:'UTC',version:4,startLocal:day+'T14:00',endLocal:day+'T15:00'}}
   const r=await review(p)
   const legacySql=writer==='legacy-rpc'?`${auth}SELECT public.create_scheduled_context_session('${client}','${groupStaff}','${p.p_start}','${p.p_end}','play',NULL,'{}','${randomUUID()}','activity')`:`${auth}INSERT INTO public.sessions(organization_id,client_id,provider_id,session_type,workflow_intent,scheduled_start,scheduled_end,status) VALUES('${org}','${client}','${groupStaff}','play','activity','${p.p_start}','${p.p_end}','scheduled') RETURNING id`
   const outcomes=await Promise.allSettled([commit(p,r),run(legacySql)])
   assert.equal(await run(`SELECT count(*) FROM public.sessions WHERE scheduled_start='${p.p_start}'`),'1',writer+' cannot race past reviewed scheduling')
   if(outcomes[1].status==='fulfilled')assert.equal(JSON.parse(outcomes[0].value).review_required.totalEvents,1)
   else assert.match(outcomes[1].reason.message,/overlaps require/)
  }
  const groupDay='2040-03-03',groupPayload={p_class:classResult.id,p_version:2,p_title:'Race group',p_children:[client],p_staff:[groupStaff],p_start:groupDay+'T14:00Z',p_end:groupDay+'T15:00Z',p_type:'play',p_location:null,p_operation:randomUUID(),p_clock:{timezone:'UTC',version:4,startLocal:groupDay+'T14:00',endLocal:groupDay+'T15:00'}}
  const gr=JSON.parse(await run(`${auth}SELECT public.schedule_conflicts('create_group','${JSON.stringify(groupPayload)}'::jsonb)`))
  const groupSave=run(`${auth}SELECT public.save_reviewed_schedule('create_group','${JSON.stringify(groupPayload)}'::jsonb,'${gr.reviewId}','{}')`)
  const groupLegacy=run(`${auth}SELECT public.create_scheduled_context_session('${client}','${groupStaff}','${groupPayload.p_start}','${groupPayload.p_end}','play',NULL,'{}','${randomUUID()}','activity')`)
  const groupRace2=await Promise.allSettled([groupSave,groupLegacy])
  assert.equal(await run(`SELECT (SELECT count(*) FROM public.sessions WHERE scheduled_start='${groupPayload.p_start}')+(SELECT count(*) FROM rejoyce_security.group_activities WHERE scheduled_start='${groupPayload.p_start}')`),'1','saved group roster and legacy session serialize together')
  if(groupRace2[1].status==='fulfilled')assert.equal(JSON.parse(groupRace2[0].value).review_required.totalEvents,1)
  else assert.match(groupRace2[1].reason.message,/overlaps require/)

  // Sensitive grace commands must serialize independently of UI and scheduling writes.
  for(const file of ['20261105235840_launch_foundation.sql','20261106003941_billing_recovery_grace.sql'])await run(fs.readFileSync(path.join(__dirname,'../supabase/migrations',file),'utf8'))
  await run(`INSERT INTO rejoyce_security.organization_subscriptions(organization_id,owner_id,created_at,trial_ends_at,creation_payload) VALUES('${org}','${user}',now()-interval '40 days',now()-interval '10 days','{}');UPDATE auth.sessions SET aal='aal2' WHERE id='${device}';INSERT INTO rejoyce_security.support_workforce VALUES('${user}','billing',true,1);INSERT INTO rejoyce_security.billing_grace_policies VALUES(1,true,3600,1,300,false,'${user}','POLICY-1',now());`)
  const supportClaims=JSON.stringify({sub:user,session_id:device,role:'authenticated',aal:'aal2',amr:[{method:'totp',timestamp:Math.floor(Date.now()/1000)}]})
  const supportAuth=`${auth}SELECT set_config('request.jwt.claims','${supportClaims}',false);`
  const expiry=new Date(Date.now()+1800000).toISOString()
  const grant=op=>run(`${supportAuth}SELECT public.support_billing_grace('grant','${org}',NULL,0,1,'${expiry}','CASE-123','payment_recovery','${op}',1)`)
  const graceRaces=await Promise.allSettled([grant(randomUUID()),grant(randomUUID())])
  assert.equal(graceRaces.filter(r=>r.status==='fulfilled').length,1,'one first grace version commits')
  assert.match(graceRaces.find(r=>r.status==='rejected').reason.message,/changed/)
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.billing_graces'),'1')
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.billing_grace_audit'),'1')
  assert.equal(await run('SELECT paid_through IS NULL FROM rejoyce_security.organization_subscriptions'),'true','grace does not fabricate payment')
  await run(`UPDATE rejoyce_security.support_workforce SET active=false,version=2 WHERE user_id='${user}'`)
  await assert.rejects(grant(randomUUID()),/authority/,'revoked workforce cannot issue a pending command')

  await run('ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS is_anonymous boolean DEFAULT false');
  await run(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261106020548_billing_recovery_review.sql'),'utf8'))
  await run(`UPDATE rejoyce_security.support_workforce SET active=true,version=3 WHERE user_id='${user}';UPDATE rejoyce_security.billing_grace_policies SET active=false;INSERT INTO rejoyce_security.billing_grace_policies VALUES(2,true,3600,2,300,true,'${user}','POLICY-2',now());UPDATE public.users SET pin_hash='synthetic',pin_reset_required=false WHERE id='${groupStaff}';INSERT INTO auth.sessions(id,user_id,aal) VALUES('${groupStaff}','${groupStaff}','aal2');INSERT INTO public.device_sessions(session_id,user_id,full_auth_at,last_pin_at,unlocked_until) VALUES('${groupStaff}','${groupStaff}',now(),now(),now()+interval '1 hour');INSERT INTO rejoyce_security.support_workforce VALUES('${groupStaff}','administrator',true,1);`)
  const prepareReview=()=>run(`${supportAuth}SELECT public.prepare_billing_grace('grant','${org}',NULL,1,2,'${expiry}','CASE-456','payment_recovery',3)`)
  const reviews=(await Promise.all([prepareReview(),prepareReview()])).map(JSON.parse)
  const approverClaims=JSON.stringify({sub:groupStaff,session_id:groupStaff,role:'authenticated',aal:'aal2',amr:[{method:'totp',timestamp:Math.floor(Date.now()/1000)}]})
  const approverAuth=`SELECT set_config('request.jwt.claim.sub','${groupStaff}',false),set_config('request.jwt.claims','${approverClaims}',false);SET ROLE authenticated;`
  for(const r of reviews)await run(`${approverAuth}SELECT public.inspect_billing_grace_review('${r.id}','${org}',true,1)`)
  const confirmations=reviews.map(r=>({id:r.id,operation:randomUUID()}))
  const confirmReview=c=>run(`${supportAuth}SELECT public.confirm_billing_grace('${c.id}','${org}','${c.operation}',3)`)
  const confirmed=await Promise.allSettled(confirmations.map(confirmReview))
  assert.equal(confirmed.filter(r=>r.status==='fulfilled').length,1,'approved requests cannot race past the reviewed organization version')
  assert.match(confirmed.find(r=>r.status==='rejected').reason.message,/changed/)
  const winner=confirmations[confirmed.findIndex(r=>r.status==='fulfilled')]
  const retryResults=await Promise.all([confirmReview(winner),confirmReview(winner)]);assert.equal(retryResults[0],retryResults[1])
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.billing_graces'),'2')
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.billing_grace_notices'),'1','one atomic customer notice despite concurrent retries')
  assert.equal(await run('SELECT count(*) FROM rejoyce_security.billing_grace_review_permits'),'0','no transaction permits survive confirmation')
  await run(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261106055633_clinical_access_coverage.sql'),'utf8'))
  const clinicalSession=randomUUID()
  await run(`INSERT INTO rejoyce_security.clinical_modules VALUES('${org}',true,1);
   INSERT INTO rejoyce_security.clinical_program_grants VALUES('${org}','${user}',true,true,1);`)
  await run(`${auth}INSERT INTO public.sessions(id,organization_id,client_id,provider_id,session_type,workflow_intent,status,scheduled_start,scheduled_end)
   VALUES('${clinicalSession}','${org}','${client}','${groupStaff}','play','clinical','scheduled','2028-01-22T10:00Z','2028-01-22T11:00Z');`)
  const clinicalConnection=()=>postgres({host:'127.0.0.1',port:55439,username:'postgres',database:dbName,max:1,prepare:false,onnotice:()=>{}})
  const blocker=clinicalConnection(),waiter=clinicalConnection()
  const waitForLock=async(fragment)=>{
   for(let attempt=0;attempt<100;attempt++){
    if(await run(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname='${dbName}' AND wait_event_type='Lock' AND position('${fragment}' in query)>0)`)=== 'true')return
    await new Promise(resolve=>setTimeout(resolve,20))
   }
   throw new Error('Clinical race did not reach the expected lock')
  }
  try{
   await blocker.unsafe(`BEGIN;UPDATE rejoyce_security.clinical_program_grants SET program_read=false,program_edit=false,version=2 WHERE user_id='${user}'`).simple()
   const queued=waiter.unsafe(`${auth}SELECT public.prepare_session_targets('${clinicalSession}')`).simple().then(()=>({allowed:true}),error=>({error}))
   await waitForLock(clinicalSession)
   await blocker.unsafe('COMMIT')
   assert.match((await queued).error?.message||'',/Clinical record unavailable/,'queued writer rechecks committed grant revocation')
   assert.equal(await run(`SELECT prepared_at IS NULL FROM public.sessions WHERE id='${clinicalSession}'`),'true')
   await run(`UPDATE rejoyce_security.clinical_program_grants SET program_read=true,program_edit=true,version=3 WHERE user_id='${user}'`)
   await blocker.unsafe(`BEGIN;${auth}SELECT public.prepare_session_targets('${clinicalSession}')`).simple()
   const revoke=run(`UPDATE rejoyce_security.clinical_program_grants SET program_read=false,program_edit=false,version=4 WHERE user_id='${user}'`)
   await waitForLock('version=4')
   await blocker.unsafe('COMMIT')
   await revoke
   await assert.rejects(run(`${auth}SELECT public.prepare_session_targets('${clinicalSession}')`),/Clinical record unavailable/,'later requests deny after an in-flight authorized operation finishes')
  }finally{await blocker.unsafe('ROLLBACK').catch(()=>{});await Promise.all([blocker.end({timeout:1}),waiter.end({timeout:1})])}
 }finally{await run(`DROP DATABASE ${dbName};`,'postgres')}
})
