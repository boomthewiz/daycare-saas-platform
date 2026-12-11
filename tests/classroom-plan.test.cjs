/* eslint-disable @typescript-eslint/no-require-imports -- Isolated synthetic database. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto')
const {createRecoveryDatabase,ids}=require('./helpers/billing-recovery-db.cjs')
const {actor}=require('./helpers/daycare-foundations-db.cjs')
async function fixture({keepOldBranchCap=false}={}){const db=await createRecoveryDatabase();await db.exec('RESET ROLE');
 for(const file of ['20261116010521_meal_operations_foundation.sql','20261129081348_admin_daily_checklist.sql','20261129090301_meal_attendance_workspace.sql']) await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations',file),'utf8').replace(/\r\n/g,'\n'));
 await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261130043000_free_classroom_plan.sql'),'utf8'));await db.query('UPDATE public.organization_locations SET active=false WHERE id=$1',[ids.south]);
 if(!keepOldBranchCap) await applyBranchGroups(db);
 return db}
async function applyBranchGroups(db){
 await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261209052700_branches_are_groups.sql'),'utf8'));
}
test('free capacity persists after legacy trial expiry, owner counts, and direct writes cannot exceed limits',async()=>{
 const db=await fixture();try{
  assert.equal((await db.query('SELECT rejoyce_security.organization_can_write($1) ok',[ids.org])).rows[0].ok,false,'legacy terms unchanged')
  await db.query('INSERT INTO rejoyce_security.classroom_plans(organization_id) VALUES($1)',[ids.org]);
  assert.equal((await db.query('SELECT rejoyce_security.organization_can_write($1) ok',[ids.org])).rows[0].ok,true)
  const state=(await db.query('SELECT rejoyce_security.classroom_plan_state($1) v',[ids.org])).rows[0].v
  assert.equal(state.tier,'free');assert.deepEqual(state.limits,{staff:2,children:10,classrooms:1});assert.ok(state.usage.staff>=2);assert.equal('locations' in state.usage,false)
  const user=randomUUID();await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)',[user,'limit@example.invalid'])
  await assert.rejects(db.query("INSERT INTO public.users(id,organization_id,full_name,role,status) VALUES($1,$2,'Extra','teacher','active')",[user,ids.org]),/Plan limit reached/)
  await actor(db);
  const access=(await db.query('SELECT public.subscription_access(null) v')).rows[0].v
  assert.equal(access.canWrite,true);assert.equal(access.classroomPlan.tier,'free')
  await db.query('SELECT public.save_activity_class($1,$2,$3,$4,$5,$6,$7)',[null,null,'One',ids.north,[],[],true]);
  await assert.rejects(db.query('SELECT public.save_activity_class($1,$2,$3,$4,$5,$6,$7)',[null,null,'Two',ids.north,[],[],true]),/Plan limit reached/)
  await db.exec('RESET ROLE');
  const count=Number((await db.query("SELECT count(*) n FROM public.clients WHERE organization_id=$1 AND status='active'",[ids.org])).rows[0].n)
  for(let n=count;n<10;n++)await db.query("INSERT INTO public.clients(organization_id,first_name,status) VALUES($1,'Synthetic','active')",[ids.org])
  await assert.rejects(db.query("INSERT INTO public.clients(organization_id,first_name,status) VALUES($1,'Eleventh','active')",[ids.org]),/Plan limit reached/)
  await db.query("UPDATE public.clients SET status='inactive' WHERE id=$1",[ids.client])
  await db.query("INSERT INTO public.clients(organization_id,first_name,status) VALUES($1,'Replacement','active')",[ids.org])
 }finally{await db.close()}
})
test('paid capacity expires back to free without deleting records or rewriting trial history',async()=>{
 const db=await fixture();try{
  await db.query("INSERT INTO rejoyce_security.classroom_plans VALUES($1,now()+interval '1 day',3,25,8)",[ids.org]);
  const state=async()=>(await db.query('SELECT rejoyce_security.classroom_plan_state($1) v',[ids.org])).rows[0].v
  assert.equal((await state()).limits.children,25)
  await db.query("UPDATE rejoyce_security.classroom_plans SET paid_until=now()-interval '1 second' WHERE organization_id=$1",[ids.org])
  assert.equal((await state()).limits.children,10);assert.equal((await state()).tier,'free')
  assert.equal((await db.query('SELECT plan_version v FROM rejoyce_security.organization_subscriptions WHERE organization_id=$1',[ids.org])).rows[0].v,'launch-2026-09')
 }finally{await db.close()}
})
test('staff reservations reject overflow before delivery and are not available to authenticated callers',async()=>{
 const db=await fixture();try{
  await db.query('INSERT INTO rejoyce_security.classroom_plans(organization_id) VALUES($1)',[ids.org])
  await assert.rejects(db.query('SELECT public.reserve_classroom_staff_seat($1,$2)',[ids.owner,'new@example.invalid']),/Staff account limit reached/)
  await actor(db);await assert.rejects(db.query('SELECT public.reserve_classroom_staff_seat($1,$2)',[ids.owner,'new@example.invalid']),/permission denied/)
 }finally{await db.close()}
})

test('basic meals stay free while paid review and service counts are enforced by SQL',async()=>{
 const db=await fixture();try{
  await db.query('INSERT INTO rejoyce_security.classroom_plans(organization_id) VALUES($1)',[ids.org]);
  await actor(db);
  const get=async(sql,args=[])=>(await db.query(sql,args)).rows[0].v;
  const group=await get("SELECT public.save_activity_class(NULL,NULL,'Meal class',$1,$2,$3,true) v",[ids.north,[ids.client],[ids.staff]]);
  const context=await get('SELECT public.meal_context() v');
  const stamp=new Date().toISOString();
  const meal=await get("SELECT public.start_meal_service($1,$2,'lunch',$3,'Synthetic lunch',$4,$5,$6) v",[group.id,context.today,stamp,group.version,JSON.stringify([ids.client]),randomUUID()]);
  const current=()=>get('SELECT public.meal_record($1) v',[meal.id]);
  let record=await current();assert.equal(record.results.length,0);
  await get("SELECT public.meal_command('participation',NULL,0,'record',$1,$2) v",[JSON.stringify({mealId:meal.id,mealVersion:record.version,childId:ids.client,outcome:'participated',reason:'Synthetic'}),randomUUID()]);
  record=await current();
  await assert.rejects(get('SELECT public.set_meal_service_counts($1,$2,1,0) v',[meal.id,record.version]),/Center plan/);
  await assert.rejects(get("SELECT public.meal_command('record',$1,$2,'review',$3,$4) v",[meal.id,record.version,JSON.stringify({token:record.reviewToken,note:'Synthetic review'}),randomUUID()]),/Center plan/);
  await db.exec('RESET ROLE');await db.query("UPDATE rejoyce_security.classroom_plans SET paid_until=now()+interval '30 days' WHERE organization_id=$1",[ids.org]);await actor(db);
  record=await current();await get('SELECT public.set_meal_service_counts($1,$2,1,0) v',[meal.id,record.version]);
  record=await current();await get("SELECT public.meal_command('record',$1,$2,'review',$3,$4) v",[meal.id,record.version,JSON.stringify({token:record.reviewToken,note:'Synthetic review'}),randomUUID()]);
  assert.equal((await current()).reviewCurrent,true);
 }finally{await db.close()}
});

test('downgrade pauses editing until the owner deliberately selects free capacity',async()=>{
 const db=await fixture();try{
  await db.query("INSERT INTO rejoyce_security.classroom_plans(organization_id,paid_until) VALUES($1,now()+interval '1 day')",[ids.org]);
  for(let n=0;n<11;n++)await db.query("INSERT INTO public.clients(organization_id,first_name,status) VALUES($1,'Synthetic extra','active')",[ids.org]);
  const before=Number((await db.query('SELECT count(*) n FROM public.clients WHERE organization_id=$1',[ids.org])).rows[0].n);
  await db.query("UPDATE rejoyce_security.classroom_plans SET paid_until=now()-interval '1 second' WHERE organization_id=$1",[ids.org]);
  assert.equal((await db.query('SELECT rejoyce_security.organization_can_write($1) v',[ids.org])).rows[0].v,false);
  await actor(db);
  await db.query('SELECT public.select_free_classroom($1,NULL,$2,$3)',[ids.north,[ids.client],[ids.staff]]);
  const access=(await db.query('SELECT public.subscription_access(null) v')).rows[0].v;
  assert.equal(access.canWrite,true);assert.equal(access.classroomPlan.usage.children,1);
  await db.exec('RESET ROLE');assert.equal(Number((await db.query('SELECT count(*) n FROM public.clients WHERE organization_id=$1',[ids.org])).rows[0].n),before);
  await actor(db,ids.staff,ids.staffDevice);
  await assert.rejects(db.query('SELECT public.select_free_classroom($1,NULL,$2,$3)',[ids.north,[ids.client],[]]),/owner required/);
 }finally{await db.close()}
});

test('the migration lifts branch capacity without changing tenant and management authorization',async()=>{
 const db=await fixture({keepOldBranchCap:true});try{
  await db.query('INSERT INTO rejoyce_security.classroom_plans(organization_id) VALUES($1)',[ids.org])
  await actor(db)
  const branch=randomUUID()
  const add=(org=ids.org)=>db.query("INSERT INTO public.organization_locations(id,organization_id,name) VALUES($1,$2,'Synthetic extra branch')",[branch,org])
  await assert.rejects(add(),{code:'P4021'})
  await db.exec('RESET ROLE');await applyBranchGroups(db);await actor(db)
  await add()
  await db.query('UPDATE public.organization_locations SET active=true WHERE id=$1',[ids.south])
  assert.equal((await db.query('SELECT count(*)::integer n FROM public.organization_locations WHERE organization_id=$1 AND active',[ids.org])).rows[0].n,3)
  const access=(await db.query('SELECT public.subscription_access(null) v')).rows[0].v
  assert.equal(access.canWrite,true)
  assert.deepEqual(access.classroomPlan.limits,{staff:2,children:10,classrooms:1})
  assert.equal('locations' in access.classroomPlan.usage,false)
  await assert.rejects(db.query("INSERT INTO public.organization_locations(organization_id,name) VALUES($1,'Foreign')",[ids.foreignOrg]),{code:'42501'})
  await actor(db,ids.staff,ids.staffDevice)
  await assert.rejects(db.query("INSERT INTO public.organization_locations(organization_id,name) VALUES($1,'Not a manager')",[ids.org]),{code:'42501'})
  await actor(db,ids.owner,randomUUID())
  await assert.rejects(db.query("INSERT INTO public.organization_locations(organization_id,name) VALUES($1,'Locked')",[ids.org]),{code:'42501'})
 }finally{await db.close()}
})
test('paid expiry and legacy/new recovery callers preserve every branch and its memberships',async()=>{
 const db=await fixture();try{
  await db.query("INSERT INTO rejoyce_security.classroom_plans(organization_id,paid_until) VALUES($1,now()+interval '1 day')",[ids.org])
  await actor(db)
  await db.query('UPDATE public.organization_locations SET active=true WHERE id=$1',[ids.south])
  const branch = randomUUID()
  await db.query("INSERT INTO public.organization_locations(id,organization_id,name) VALUES($1,$2,'Paid branch')",[branch,ids.org])
  const first=(await db.query("SELECT public.save_activity_class(NULL,NULL,'North class',$1,$2,$3,true) v",[ids.north,[],[]])).rows[0].v
  const second=(await db.query("SELECT public.save_activity_class(NULL,NULL,'South class',$1,$2,$3,true) v",[ids.south,[],[]])).rows[0].v
  const state=async()=>(await db.query('SELECT public.subscription_access(null) v')).rows[0].v
  assert.deepEqual((await state()).classroomPlan.limits,{staff:10,children:50,classrooms:5})
  await db.exec('RESET ROLE')
  const snapshot=async()=>JSON.stringify((await db.query('SELECT id,active FROM public.organization_locations WHERE organization_id=$1 ORDER BY id',[ids.org])).rows)
  const branches=await snapshot()
  const memberships=await db.query('SELECT client_id,location_id FROM public.client_locations WHERE organization_id=$1 ORDER BY client_id,location_id',[ids.org])
  await db.query("UPDATE rejoyce_security.classroom_plans SET paid_until=now()-interval '1 second' WHERE organization_id=$1",[ids.org]);await actor(db)
  assert.equal((await state()).canWrite,false,'classroom count still gates writes')
  await assert.rejects(db.query('SELECT public.select_free_classroom($1,$2,$3,$4)',[ids.foreignBranch,first.id,[ids.client],[ids.staff]]),{code:'42501'})
  await assert.rejects(db.query('SELECT public.select_free_classroom($1,$2,$3,$4)',[ids.north,second.id,[ids.client],[ids.staff]]),{code:'42501'})
  await db.query('SELECT public.select_free_classroom(NULL,$1,$2,$3)',[second.id,[ids.client],[ids.staff]])
  assert.equal((await state()).canWrite,true)
  await db.query('SELECT public.select_free_classroom($1,$2,$3,$4)',[ids.south,second.id,[ids.client],[ids.staff]])
  await db.exec('RESET ROLE')
  assert.equal(await snapshot(),branches)
  assert.deepEqual((await db.query('SELECT client_id,location_id FROM public.client_locations WHERE organization_id=$1 ORDER BY client_id,location_id',[ids.org])).rows,memberships.rows)
  assert.deepEqual((await db.query('SELECT id,active FROM rejoyce_security.activity_classes WHERE organization_id=$1 ORDER BY active',[ids.org])).rows,[{id:first.id,active:false},{id:second.id,active:true}])
 }finally{await db.close()}
})
