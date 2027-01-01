/* eslint-disable @typescript-eslint/no-require-imports -- Isolated SQL and TypeScript tests. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {createFoundationsDatabase,ids,actor}=require('./helpers/daycare-foundations-db.cjs')
const loadTs=require('./helpers/load-ts.cjs')
const {myDayRoster,myDayTasks,myDayScheduleWindow,myDaySchedule,myDayReportingDate,myDayAttendance}=loadTs('lib/my-day.ts')
const migration='20270101043700_teacher_my_day_classrooms.sql'
const read=name=>fs.readFileSync(path.join(__dirname,'../supabase/migrations',name),'utf8').replace(/\r\n/g,'\n')
test('My Day roster exposes only active labels for current staff, not room presence or child/staff details',async()=>{
 const db=await createFoundationsDatabase()
 const workspace=(org=ids.org,user=ids.staff)=>db.query('SELECT public.my_day_classrooms($1,$2) v',[org,user]).then(r=>r.rows[0].v)
 try {
  await db.exec('RESET ROLE')
  await db.exec(read(migration))
  const permissions=(await db.query("SELECT n.nspname,p.prosecdef,has_function_privilege('anon',p.oid,'EXECUTE') anon,has_function_privilege('service_role',p.oid,'EXECUTE') service FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname='my_day_classrooms' ORDER BY n.nspname")).rows
  assert.deepEqual(permissions,[{nspname:'public',prosecdef:false,anon:false,service:false},{nspname:'rejoyce_security',prosecdef:true,anon:false,service:false}])
  await actor(db)
  await assert.rejects(workspace(ids.org,ids.owner),{code:'42501'},'manager needs existing management reader, no new privilege')
  const cls=async(name,branch,staff,active=true)=>(await db.query('SELECT public.save_activity_class(NULL,NULL,$1,$2,$3,$4,$5) v',[name,branch,[],staff,active])).rows[0].v.id
  const north=await cls('Sunshine Classroom',ids.north,[ids.staff])
  const south=await cls('Moonlight Classroom',ids.south,[ids.staff])
  const archived=await cls('Archived classroom',ids.north,[ids.staff],false)
  await cls('Unassigned classroom',ids.north,[])
  await db.exec('RESET ROLE')
  const foreignClass=randomUUID()
  await db.query("INSERT INTO rejoyce_security.activity_classes(id,organization_id,branch_id,name) VALUES($1,$2,$3,'Foreign private room')",[foreignClass,ids.foreignOrg,ids.foreignBranch])
  await actor(db,ids.staff,ids.staffDevice)
  assert.deepEqual(await workspace(),{organizationId:ids.org,userId:ids.staff,hasMore:false,rows:[
   {id:south,name:'Moonlight Classroom',branch_id:ids.south,branch_name:'South'},
   {id:north,name:'Sunshine Classroom',branch_id:ids.north,branch_name:'North'}
  ]})
  assert.notEqual(archived,north)
  await assert.rejects(workspace(ids.foreignOrg),{code:'42501'})
  await assert.rejects(workspace(ids.org,ids.owner),{code:'42501'})
  await assert.rejects(db.query('SELECT public.activity_class_context()'),{code:'42501'})
  await assert.rejects(db.query('SELECT * FROM rejoyce_security.activity_class_staff'),{code:'42501'})
  await db.exec('RESET ROLE')
  await db.query('UPDATE public.organization_locations SET active=false WHERE id=$1',[ids.south])
  await actor(db,ids.staff,ids.staffDevice)
  assert.deepEqual((await workspace()).rows.map(row=>row.id),[north])
  await db.exec('RESET ROLE')
  await db.query('DELETE FROM rejoyce_security.activity_class_staff WHERE class_id=$1 AND user_id=$2',[north,ids.staff])
  await actor(db,ids.staff,ids.staffDevice)
  assert.deepEqual((await workspace()).rows,[],'revoking roster removes label immediately')
  await db.exec('RESET ROLE')
  await db.query("UPDATE public.device_sessions SET unlocked_until=now()-interval '1 second' WHERE session_id=$1",[ids.staffDevice])
  await actor(db,ids.staff,ids.staffDevice)
  await assert.rejects(workspace(),{code:'42501'})
  await db.exec("RESET ROLE; SET ROLE anon")
  await assert.rejects(workspace(),{code:'42501'})
 }finally{await db.close()}
})
test('My Day rejects wrong identity and unverified task status, bounds its personal list, and distinguishes prior pages',()=>{
 const scope={organizationId:randomUUID(),userId:randomUUID()},date='2027-01-01'
 const row={id:randomUUID(),title:'Open task',teacher_id:scope.userId,completed:false}
 const result={...scope,date,manager:false,canWrite:true,rows:[row,{...row,id:randomUUID(),completed:true}],hasMore:true}
 assert.deepEqual(myDayTasks(result,scope,date),{rows:[{id:row.id,title:row.title}],pending:1,hasMore:true,unverified:false})
 assert.throws(()=>myDayTasks({...result,userId:randomUUID()},scope,date))
 assert.throws(()=>myDayTasks({...result,date:'2027-01-02'},scope,date))
 assert.throws(()=>myDayTasks({...result,manager:true},scope,date))
 const wrong=myDayTasks({...result,rows:[{...row,teacher_id:randomUUID()}]},scope,date)
 assert.deepEqual(wrong,{rows:[],pending:0,hasMore:true,unverified:true})
 const unknown=myDayTasks({...result,rows:[{...row,accountability:{}}]},scope,date)
 assert.equal(unknown.unverified,true)
 const roster={...scope,rows:[{id:randomUUID(),name:'Sunshine',branch_id:randomUUID(),branch_name:'North'}],hasMore:false}
 assert.equal(myDayRoster(roster,scope).rows[0].name,'Sunshine')
 assert.throws(()=>myDayRoster({...roster,organizationId:randomUUID()},scope))
 assert.throws(()=>myDayRoster({...roster,rows:[{...roster.rows[0],id:'not-an-id'}]},scope))
})
test('My Day attendance quick action needs a current verified view grant and active authorized branch',()=>{
 const scope={organizationId:randomUUID(),userId:randomUUID()}
 const branch={id:randomUUID(),name:'North',active:true}
 const verified={...scope,view:true,branches:[branch]}
 assert.equal(myDayAttendance(verified,scope),true)
 assert.equal(myDayAttendance({...verified,branches:[]},scope),false)
 assert.equal(myDayAttendance({...verified,view:false},scope),false)
 assert.equal(myDayAttendance({...verified,branches:[{...branch,active:false}]},scope),false)
 assert.throws(()=>myDayAttendance({...verified,userId:randomUUID()},scope))
 assert.throws(()=>myDayAttendance({...verified,branches:[{...branch,active:null}]},scope))
})
test('organization scheduling-local day includes DST overlap and only assigned reader previews, with no clinical label unless allowed',()=>{
 assert.equal(myDayReportingDate('2027-01-01','America/Chicago','2027-01-02T05:59:00Z'),'2027-01-01')
 assert.equal(myDayReportingDate('2027-01-01','America/Chicago','2027-01-02T06:00:00Z'),'','previous reporting day fails closed at midnight')
 assert.equal(myDayReportingDate('2027-01-02','America/Chicago','2027-01-02T06:00:00Z'),'2027-01-02')
 assert.equal(myDayReportingDate('2027-01-02','bad timezone','2027-01-02T06:00:00Z'),'')
 const range=myDayScheduleWindow('2027-03-14T15:00:00Z','America/Chicago')
 assert.equal(Date.parse(range.end)-Date.parse(range.start),23*60*60*1000)
 const activity={id:randomUUID(),workflow_intent:'activity',status:'confirmed',session_type:'outdoor_play',scheduled_start:'2027-03-14T16:00:00Z',scheduled_end:'2027-03-14T17:00:00Z'}
 const clinical={...activity,id:randomUUID(),workflow_intent:'clinical'}
 const past={...activity,id:randomUUID(),scheduled_start:'2027-03-13T16:00:00Z',scheduled_end:'2027-03-13T17:00:00Z'}
 const group={...activity,id:randomUUID(),group_activity:true,activity_title:'Garden walk'}
 const canceled={...activity,id:randomUUID(),status:'canceled'}
 const summary=myDaySchedule([activity,clinical,past,canceled],{rows:[group],hasMore:true},range,false)
 assert.deepEqual(summary.rows.map(row=>row.title).sort(),['Garden walk','Outdoor play'])
 assert.equal(summary.hasMore,true)
 assert.equal(myDaySchedule([clinical],{rows:[],hasMore:false},range,true).rows[0].title,'Assigned session')
 assert.throws(()=>myDaySchedule([activity],{rows:[{...group,group_activity:false}],hasMore:false},range,false))
 assert.throws(()=>myDaySchedule([{...activity,scheduled_start:'invalid'}],{rows:[],hasMore:false},range,false))
})
