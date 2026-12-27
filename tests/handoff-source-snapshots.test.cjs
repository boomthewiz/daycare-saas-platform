/* eslint-disable @typescript-eslint/no-require-imports -- Isolated synthetic PostgreSQL fixture. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {createFoundationsDatabase,actor,ids}=require('./helpers/daycare-foundations-db.cjs')
const read=name=>fs.readFileSync(path.join(__dirname,'../supabase/migrations',name),'utf8').replace(/\r\n/g,'\n')
test('source-linked handoff snapshots verify exact shared sources, legacy fallback, stale previews, immutable history and revoked detail access',async()=>{
 const db=await createFoundationsDatabase()
 const recipient=randomUUID(),device=randomUUID(),groupTask=randomUUID(),individualTask=randomUUID(),senderTask=randomUUID(),childTask=randomUUID(),closedTask=randomUUID(),otherTask=randomUUID(),meal=randomUUID(),recordedPlan=randomUUID(),served=randomUUID(),future=randomUUID(),otherMeal=randomUUID()
 const value=async(sql,args=[]) => (await db.query(sql,args)).rows[0].value
 const preview=(user,cls,cues=['tasks','meals'])=>value('SELECT public.preview_classroom_handoff_sources($1,$2,$3,$4,$5) value',[ids.org,user,cls,recipient,cues])
 const publish=(user,cls,pre,id=randomUUID())=>value('SELECT public.publish_classroom_handoff_with_sources($1,$2,$3,$4,$5,$6,$7) value',[ids.org,user,id,cls,recipient,pre.cues,pre.token])
 const workspace=(user,details=true)=>value('SELECT public.classroom_handoff_workspace($1,$2,$3) value',[ids.org,user,details])
 try {
  await db.exec('RESET ROLE')
  for(const name of ['20261116010521_meal_operations_foundation.sql','20261129081348_admin_daily_checklist.sql','20261129090301_meal_attendance_workspace.sql','20261227041418_classroom_handoff_mvp.sql','20261227050658_handoff_source_snapshots.sql'])await db.exec(read(name))
  await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)',[recipient,'next@example.invalid'])
  await db.query("INSERT INTO public.users(id,organization_id,email,full_name,role,status,pin_hash,pin_reset_required) VALUES($1,$2,'next@example.invalid','Next teacher','teacher','active','synthetic',false)",[recipient,ids.org])
  await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[device,recipient])
  await db.query("INSERT INTO public.device_sessions(session_id,user_id,full_auth_at,last_pin_at,unlocked_until) VALUES($1,$2,now(),now(),now()+interval '1 day')",[device,recipient])
  await actor(db)
  const date=(await value("SELECT (statement_timestamp() AT TIME ZONE 'America/Chicago')::date::text value"))
  const cls=(await value("SELECT public.save_activity_class(NULL,NULL,'Sunshine',$1,$2,$3,true) value",[ids.north,[ids.client],[ids.staff,recipient]])).id
  const other=(await value("SELECT public.save_activity_class(NULL,NULL,'Other class',$1,$2,$3,true) value",[ids.south,[],[ids.staff,recipient]])).id
  await db.exec('RESET ROLE')
  await db.query("INSERT INTO public.tasks(id,organization_id,title,teacher_id,completed,generated_date) VALUES($1,$2,'Legacy not a class task',$3,false,$4)",[groupTask,ids.org,recipient,date])
  for(const user of [ids.staff,recipient])await db.query('INSERT INTO rejoyce_security.meal_scopes(organization_id,user_id,branch_id,plan_meals,record_meals,review_meals,version) VALUES($1,$2,$3,false,true,false,1)',[ids.org,user,ids.north])
  for(const [id,cl,branch,time,day] of [[meal,cls,ids.north,'00:00',date],[recordedPlan,cls,ids.north,'00:00',date],[future,cls,ids.north,null,date],[otherMeal,other,ids.south,'00:00',date]]){
   await db.query("INSERT INTO rejoyce_security.meal_plans(id,organization_id,class_id,branch_id,day,timezone,revision,version) VALUES($1,$2,$3,$4,$5,'America/Chicago',1,1)",[id,ids.org,cl,branch,day])
   await db.query("INSERT INTO rejoyce_security.meal_plan_revisions(plan_id,organization_id,revision,title,kind,menu,planned_time,timezone,saved_by) VALUES($1,$2,1,'Private recipe label','lunch','No copied menu',$3,'America/Chicago',$4)",[id,ids.org,time,ids.owner])
  }
  await db.query("INSERT INTO rejoyce_security.meal_records(id,organization_id,plan_id,plan_revision,served_at,offered_food,roster,original_class_version,roster_class_version,acknowledged_class_version,version,recorded_by) VALUES($1,$2,$3,1,now(),'No copied food',$4::jsonb,1,1,1,1,$5)",[served,ids.org,recordedPlan,JSON.stringify([{id:ids.client,name:'No copied child'}]),ids.owner])
  await actor(db,ids.staff,ids.staffDevice)
  let pre=await preview(ids.staff,cls)
  assert.equal(pre.taskSourcesAvailable,false)
  assert.deepEqual(pre.items.map(x=>x.id).sort(),[meal,recordedPlan].sort())
  assert.ok(pre.items.every(x=>x.title==='lunch'))
  assert.ok(!JSON.stringify(pre).includes(ids.client),'no child ids in preview')
  assert.ok(!JSON.stringify(pre).includes('Private recipe label'))
  await assert.rejects(preview(ids.owner,cls),{code:'42501'})
  await assert.rejects(db.query('SELECT * FROM rejoyce_security.classroom_handoffs'),{code:'42501'})
  await assert.rejects(db.query("SELECT rejoyce_security.handoff_pending_sources($1,$2,$3,$4,ARRAY['tasks'])",[ids.org,ids.staff,cls,recipient]),{code:'42501'})
  // Plan-only access may see a due plan but may not infer participation detail.
  await db.exec('RESET ROLE')
  await db.query('UPDATE rejoyce_security.meal_scopes SET plan_meals=true,record_meals=false WHERE organization_id=$1 AND user_id=$2',[ids.org,recipient])
  await actor(db,ids.staff,ids.staffDevice)
  assert.deepEqual((await preview(ids.staff,cls)).items.map(x=>x.id),[meal])
  await db.exec('RESET ROLE')
  await db.query('UPDATE rejoyce_security.meal_scopes SET plan_meals=false,record_meals=true WHERE organization_id=$1 AND user_id=$2',[ids.org,recipient])
  // Model the separately verified production-only explicit class FK and
  // eligibility contract. This fixture does not install/reconstruct hosted
  // task recurrence; the migration never modifies any such production object.
  await db.exec(`ALTER TABLE public.tasks ADD COLUMN task_group_id uuid,ADD COLUMN task_version integer,ADD COLUMN batch_id uuid;
   ALTER TABLE public.tasks ADD FOREIGN KEY(task_group_id,organization_id) REFERENCES rejoyce_security.activity_classes(id,organization_id);
   CREATE TABLE rejoyce_security.task_controls(task_id uuid PRIMARY KEY,organization_id uuid NOT NULL,assignment_kind text NOT NULL,closed_outcome text);
   CREATE FUNCTION rejoyce_security.task_staff_eligible(p_task uuid,p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
    SELECT EXISTS(SELECT 1 FROM public.tasks t JOIN public.users u ON u.id=p_user AND u.organization_id=t.organization_id AND u.status='active'
     LEFT JOIN rejoyce_security.task_controls c ON c.task_id=t.id AND c.organization_id=t.organization_id WHERE t.id=p_task AND t.organization_id=public.current_organization_id() AND
      CASE WHEN c.assignment_kind='group' THEN EXISTS(SELECT 1 FROM rejoyce_security.activity_classes g JOIN rejoyce_security.activity_class_staff s ON s.class_id=g.id AND s.organization_id=g.organization_id WHERE g.id=t.task_group_id AND g.organization_id=t.organization_id AND g.active AND s.user_id=p_user) ELSE t.teacher_id=p_user END)
   $$;
   CREATE FUNCTION rejoyce_security.task_notification_target(p_task uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
    SELECT jsonb_build_object('date',t.generated_date,'page',2) FROM public.tasks t WHERE t.id=p_task AND t.organization_id=public.current_organization_id()
   $$;`)
  await db.query("UPDATE public.tasks SET title='Shared classroom task',teacher_id=NULL,task_group_id=$1,task_version=1 WHERE id=$2",[cls,groupTask])
  await db.query("INSERT INTO rejoyce_security.task_controls VALUES($1,$2,'group',NULL)",[groupTask,ids.org])
  for(const [id,label,staff,cl,client,assignment,closed] of [
   [individualTask,'Recipient personal task',recipient,cls,null,'individual',null],
   [senderTask,'Sender personal task',ids.staff,cls,null,'individual',null],
   [childTask,'Child-specific private task',recipient,cls,ids.client,'group',null],
   [closedTask,'Closed without completion',null,cls,null,'group','closed_without_completion'],
   [otherTask,'Other group task',null,other,null,'group',null]]){
   await db.query("INSERT INTO public.tasks(id,organization_id,title,teacher_id,client_id,completed,generated_date,task_group_id,task_version) VALUES($1,$2,$3,$4,$5,false,$6,$7,1)",[id,ids.org,label,staff,client,date,cl])
   await db.query('INSERT INTO rejoyce_security.task_controls VALUES($1,$2,$3,$4)',[id,ids.org,assignment,closed])
  }
  await actor(db,ids.staff,ids.staffDevice)
  pre=await preview(ids.staff,cls)
  assert.equal(pre.taskSourcesAvailable,true)
  assert.deepEqual(pre.items.map(x=>x.id).sort(),[groupTask,meal,recordedPlan].sort(),'teacher sees only mutually eligible exact class tasks and meals')
  await actor(db)
  const manager=await preview(ids.owner,cls)
  assert.ok(manager.items.some(x=>x.id===individualTask),'manager and recipient independently see recipient task')
  assert.ok(!manager.items.some(x=>x.id===senderTask||x.id===childTask||x.id===otherTask||x.id===closedTask))
  await db.exec('RESET ROLE')
  await db.query("UPDATE public.tasks SET task_version=2,title='Changed title before publication' WHERE id=$1",[groupTask])
  await actor(db,ids.staff,ids.staffDevice)
  const id=randomUUID()
  await assert.rejects(publish(ids.staff,cls,pre,id),{code:'22023'})
  assert.ok(!(await workspace(ids.staff)).rows.some(x=>x.id===id),'stale preview rolls back publication')
  pre=await preview(ids.staff,cls)
  const receipt=await publish(ids.staff,cls,pre,id)
  await db.exec('RESET ROLE')
  const original=await value('SELECT source_snapshot value FROM rejoyce_security.classroom_handoffs WHERE id=$1',[id])
  assert.equal(original.items.find(x=>x.id===groupTask).version,2)
  await assert.rejects(db.query("UPDATE rejoyce_security.classroom_handoffs SET source_snapshot=NULL WHERE id=$1",[id]),{code:'22023'})
  await db.query("UPDATE public.tasks SET task_version=3,completed=true,title='New title after receipt' WHERE id=$1",[groupTask])
  await actor(db,ids.staff,ids.staffDevice)
  assert.deepEqual(await publish(ids.staff,cls,pre,id),receipt,'retry returns the existing exact receipt despite changes')
  await actor(db,recipient,device)
  const row=(await workspace(recipient)).rows.find(x=>x.id===id)
  assert.equal(row.sources.find(x=>x.id===groupTask).title,'Changed title before publication','original title retained at send time')
  assert.equal(row.sources.find(x=>x.id===groupTask).state,'pending')
  assert.equal(row.sources.find(x=>x.id===groupTask).target.page,2)
  assert.ok(!(await workspace(recipient,false)).rows.find(x=>x.id===id).sources,'bell has no linked record details')
  await db.exec('RESET ROLE')
  await db.exec(`CREATE OR REPLACE FUNCTION rejoyce_security.task_notification_target(p_task uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'Synthetic source fault'; END $$;`)
  await actor(db,recipient,device)
  const failedSource=(await workspace(recipient)).rows.find(x=>x.id===id)
  assert.equal(failedSource.sourceLinksUnavailable,true,'source failure does not remove authorized receipt')
  assert.deepEqual(failedSource.sources,[],'fail closed instead of emitting partial source details')
  assert.equal(failedSource.incoming_pending,true)
  await db.exec('RESET ROLE')
  await db.exec(`CREATE OR REPLACE FUNCTION rejoyce_security.task_notification_target(p_task uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$ SELECT jsonb_build_object('date',t.generated_date,'page',2) FROM public.tasks t WHERE t.id=p_task AND t.organization_id=public.current_organization_id() $$;`)
  await db.query("UPDATE rejoyce_security.task_controls SET assignment_kind='individual' WHERE task_id=$1",[groupTask])
  await db.query("UPDATE public.tasks SET teacher_id=$1 WHERE id=$2",[ids.staff,groupTask])
  await db.query("UPDATE rejoyce_security.meal_scopes SET record_meals=false,plan_meals=true WHERE user_id=$1 AND organization_id=$2",[recipient,ids.org])
  await actor(db,recipient,device)
  const retained=(await workspace(recipient)).rows.find(x=>x.id===id)
  assert.deepEqual(retained.sources.map(x=>x.id),[meal],'current source revocation hides withdrawn links without counts')
  assert.equal(retained.incoming_pending,true)
  await value('SELECT public.acknowledge_classroom_handoff($1,$2,$3,$4) value',[ids.org,recipient,id,receipt.published_at])
  await db.exec('RESET ROLE')
  assert.deepEqual(await value('SELECT source_snapshot value FROM rejoyce_security.classroom_handoffs WHERE id=$1',[id]),original,'acknowledgment does not alter publication snapshot')
  assert.equal(await value('SELECT task_version value FROM public.tasks WHERE id=$1',[groupTask]),3)
  assert.equal(await value('SELECT count(*)::int value FROM rejoyce_security.meal_participation'),0)
  const legacy=randomUUID()
  await actor(db,ids.staff,ids.staffDevice)
  await value("SELECT public.publish_classroom_handoff($1,$2,$3,$4,$5,ARRAY['tasks']) value",[ids.org,ids.staff,legacy,cls,recipient])
  await assert.rejects(publish(ids.staff,cls,pre,legacy),{code:'40001'})
 }finally{await db.close()}
})
