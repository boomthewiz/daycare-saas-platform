/* eslint-disable @typescript-eslint/no-require-imports -- Deterministic adapter + synthetic exact hosted task-contract regression. */
const {test}=require('node:test'),assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {taskWorkflow,taskCommand,taskReceiptMatches}=require('./helpers/load-ts.cjs')('lib/task-workflow.ts')
const {createModernTaskDatabase,ids,actor}=require('./helpers/modern-task-db.cjs')
const id=randomUUID(),teacher=randomUUID(),recipient=randomUUID(),org=randomUUID(),operation=randomUUID()
const legacy={organizationId:org,userId:teacher,manager:false,canWrite:true,staff:[]}
const modern={...legacy,accountabilityAvailable:true,recurrenceAvailable:true}
const ordinary={id,teacher_id:teacher,completed:false,legacy_reference:false,client_name:null}
const oldBatch={...ordinary,accountable:false,batch_id:randomUUID(),task_group_id:null,task_version:5,requires_verification:false,verified_at:null,
 accountability:{assignment:'individual',canRespond:true,closedOutcome:null,responses:[]}}
const controlled={...oldBatch,accountable:true}
test('task adapter discriminates exact legacy, ordinary customer, historical occurrence and accountable workflows without error fallbacks',()=>{
 assert.equal(taskWorkflow(legacy,ordinary).contract,'legacy')
 assert.equal(taskCommand(legacy,ordinary,'complete',null).rpc,'set_task_completed')
 assert.equal(taskWorkflow(modern,{...oldBatch,batch_id:null}).contract,'modern-legacy')
 assert.equal(taskCommand(modern,{...oldBatch,batch_id:null},'complete',null).rpc,'set_task_completed')
 assert.deepEqual(taskCommand(modern,oldBatch,'complete',null),{rpc:'change_task_occurrence',args:{p_task:id,p_version:5,p_action:'completed'},receipt:null})
 assert.equal(taskWorkflow(modern,controlled).contract,'accountability')
 const complete=taskCommand(modern,controlled,'complete',operation)
 assert.deepEqual(complete,{rpc:'task_accountability_command',args:{p_task:id,p_version:5,p_action:'complete',p_details:{},p_operation:operation},receipt:{id,version:6}})
 assert.ok(taskReceiptMatches(complete,{id,version:6}))
 assert.equal(taskReceiptMatches(complete,null),false)
 assert.equal(taskReceiptMatches(complete,{id,version:5}),false)
 assert.equal(taskReceiptMatches(complete,{id:recipient,version:6}),false)
 assert.equal(taskReceiptMatches(taskCommand(legacy,ordinary,'complete',null),null),true)
 for(const [ctx,row] of [[legacy,controlled],[{...modern,accountabilityAvailable:false},controlled],[{...legacy,recurrenceAvailable:true},ordinary],[modern,ordinary],[modern,{...controlled,task_version:null}],[modern,{...controlled,batch_id:null}],[modern,{...controlled,accountability:{assignment:'unknown',closedOutcome:null,canRespond:true,responses:[]}}],[modern,{...controlled,accountability:{...controlled.accountability,closedOutcome:'unrecognized'}}]]){
  assert.equal(taskWorkflow(ctx,row).contract,'unknown')
  assert.throws(()=>taskCommand(ctx,row,'complete',operation))
 }
 const inactive={...modern,canWrite:false};assert.equal(taskWorkflow(inactive,controlled).canComplete,false)
 const ineligible={...controlled,accountability:{...controlled.accountability,canRespond:false}}
 assert.throws(()=>taskCommand(modern,ineligible,'complete',operation))
 assert.throws(()=>taskCommand(modern,{...controlled,completed:true},'reopen',operation))
 const manager={...modern,manager:true,userId:recipient,staff:[{id:teacher},{id:recipient}]}
 assert.equal(taskCommand(manager,{...controlled,completed:true},'reopen',operation).args.p_action,'reopen')
 assert.equal(taskCommand(manager,{...controlled,completed:true,requires_verification:true},'verify',operation).args.p_action,'verify')
 assert.throws(()=>taskCommand(modern,{...controlled,completed:true,requires_verification:true},'verify',operation))
 const closed={...controlled,accountability:{...controlled.accountability,closedOutcome:'excused'}}
 assert.equal(taskWorkflow(manager,closed).status,'closed')
 assert.throws(()=>taskCommand(manager,closed,'complete',operation))
 assert.equal(taskCommand(manager,closed,'reopen',operation).args.p_action,'reopen')
 assert.equal(taskWorkflow(manager,{...closed,completed:true}).status,'unknown')
 assert.deepEqual(taskCommand(manager,controlled,'reassign',operation,recipient,'shift_handoff').args.p_details,{staffId:recipient,reason:'shift_handoff'})
 for(const row of [{...controlled,task_group_id:randomUUID()},{...controlled,teacher_id:null},{...controlled,client_name:'Synthetic linked record'},{...controlled,legacy_reference:true},{...controlled,completed:true},{...controlled,accountability:{...controlled.accountability,responses:[{decision:'pending'}]}},oldBatch,{...oldBatch,batch_id:null},closed]){
  assert.throws(()=>taskCommand(manager,row,'reassign',operation,recipient,'shift_handoff'))
 }
 assert.throws(()=>taskCommand(modern,controlled,'reassign',operation,recipient,'shift_handoff'))
 assert.throws(()=>taskCommand(manager,controlled,'reassign',operation,teacher,'shift_handoff'))
 assert.throws(()=>taskCommand(manager,controlled,'reassign',operation,randomUUID(),'shift_handoff'))
 assert.throws(()=>taskCommand(manager,controlled,'reassign',operation,recipient,'sensitive free text'))
})
test('exact customer task functions, synthetic identities: versioned completion, verification, manager reopening and bounded personal reassignment',async()=>{
 const {db,fixture:f}=await createModernTaskDatabase()
 const workspace=async()=> (await db.query('SELECT public.task_workspace($1,0) value',[f.day])).rows[0].value
 const find=(w,id)=>w.rows.find(row=>row.id===id)
 const run=async command=>{
  const args=Object.values(command.args)
  return (await db.query(`SELECT public.${command.rpc}(${args.map((_,i)=>'$'+(i+1)).join(',')}) value`,args)).rows[0].value
 }
 const facts=async()=>{await db.exec('RESET ROLE');return (await db.query("SELECT jsonb_build_object('attendance',(SELECT count(*) FROM rejoyce_security.attendance_events),'meals',(SELECT count(*) FROM rejoyce_security.meal_participation),'handoffs',(SELECT count(*) FROM rejoyce_security.classroom_handoffs)) value")).rows[0].value}
 try{
  const before=await facts()
  await actor(db,ids.staff,ids.staffDevice)
  let w=await workspace(), personal=find(w,f.personal),shared=find(w,f.shared),older=find(w,f.older),legacy=find(w,f.legacy)
  assert.equal(taskWorkflow(w,personal).contract,'accountability')
  assert.equal(taskWorkflow(w,shared).assignment,'group')
  assert.equal(taskWorkflow(w,older).contract,'occurrence')
  assert.equal(taskWorkflow(w,legacy).contract,'modern-legacy')
  // The original UI's stale legacy route really rejects modern records.
  await assert.rejects(db.query('SELECT public.set_task_completed($1,false,true)',[f.personal]),{code:'40001'})
  await assert.rejects(db.query('SELECT public.set_task_completed($1,false,true)',[f.older]),{code:'40001'})
  const completion=taskCommand(w,personal,'complete',randomUUID()),receipt=await run(completion)
  assert.ok(taskReceiptMatches(completion,receipt))
  assert.deepEqual(await run(completion),receipt,'same operation returns receipt, no second mutation')
  await assert.rejects(run(taskCommand(w,personal,'complete',randomUUID())),{code:'40001'})
  w=await workspace();personal=find(w,f.personal)
  assert.equal(personal.completed,true);assert.ok(personal.completed_at);assert.equal(personal.completed_by_name,'Synthetic staff')
  assert.throws(()=>taskCommand(w,personal,'reopen',randomUUID()))
  // Existing authorization protects the RPC even if a UI client is forged.
  await assert.rejects(db.query("SELECT public.task_accountability_command($1,$2,'reopen','{}',$3)",[f.personal,personal.task_version,randomUUID()]),{code:'42501'})
  await assert.rejects(db.query("SELECT public.task_accountability_command($1,$2,'reassign',$3,$4)",[f.personal,personal.task_version,JSON.stringify({staffId:f.receiver,reason:'shift_handoff'}),randomUUID()]),{code:'42501'})
  await run(taskCommand(w,older,'complete',null));await run(taskCommand(w,legacy,'complete',null))
  await run(taskCommand(w,shared,'complete',randomUUID()))
  await actor(db)
  w=await workspace();personal=find(w,f.personal);assert.equal(taskWorkflow(w,personal).canVerify,true)
  const verify=taskCommand(w,personal,'verify',randomUUID());assert.ok(taskReceiptMatches(verify,await run(verify)))
  w=await workspace();personal=find(w,f.personal);assert.ok(personal.verified_at);assert.equal(personal.verified_by_name,'Synthetic owner')
  const reopen=taskCommand(w,personal,'reopen',randomUUID());assert.ok(taskReceiptMatches(reopen,await run(reopen)))
  w=await workspace();personal=find(w,f.personal);assert.equal(personal.completed,false);assert.equal(personal.completed_at,null);assert.equal(personal.verified_at,null)
  const transfer=taskCommand(w,personal,'reassign',randomUUID(),f.receiver,'shift_handoff')
  assert.ok(taskReceiptMatches(transfer,await run(transfer)))
  assert.deepEqual(await run(transfer),transfer.receipt)
  await assert.rejects(db.query("SELECT public.task_accountability_command($1,$2,'reassign',$3,$4)",[f.personal,personal.task_version,JSON.stringify({staffId:f.receiver,reason:'shift_handoff'}),randomUUID()]),{code:'40001'})
  w=await workspace();personal=find(w,f.personal);assert.equal(personal.teacher_id,f.receiver);assert.equal(personal.assignee_name,'Incoming teacher');assert.ok(personal.accountability.history.some(h=>h.action==='reassign'&&h.actor==='Synthetic owner'&&h.subjectId===f.receiver))
  for(const item of [find(w,f.shared),find(w,f.classIndividual),find(w,f.response),find(w,f.closed),find(w,f.older),find(w,f.legacy)])assert.throws(()=>taskCommand(w,item,'reassign',randomUUID(),f.receiver,'shift_handoff'))
  assert.equal(taskWorkflow(w,find(w,f.closed)).status,'closed')
  assert.equal(taskWorkflow(w,find(w,f.older)).canVerify,true)
  assert.equal(taskWorkflow(w,find(w,f.legacy)).canReopen,true)
  assert.throws(()=>taskCommand(w,personal,'reassign',randomUUID(),f.foreign,'shift_handoff'))
  await assert.rejects(db.query("SELECT public.task_accountability_command($1,$2,'reassign',$3,$4)",[f.personal,personal.task_version,JSON.stringify({staffId:f.foreign,reason:'shift_handoff'}),randomUUID()]),{code:'42501'})
  await actor(db,ids.staff,ids.staffDevice)
  assert.equal(find(await workspace(),f.personal),undefined,'former assignee no longer sees the assignment')
  await actor(db,f.receiver,f.receiverDevice)
  w=await workspace();assert.equal(find(w,f.personal).teacher_id,f.receiver);assert.equal(find(w,f.shared),undefined,'unrostered teacher cannot see shared classroom work')
  assert.throws(()=>taskCommand(w,find(w,f.personal),'reassign',randomUUID(),ids.staff,'shift_handoff'))
  await db.exec('RESET ROLE')
  const audit=(await db.query("SELECT actor_id,payload,receipt FROM rejoyce_security.task_command_operations WHERE organization_id=$1 AND operation=$2",[ids.org,transfer.args.p_operation])).rows[0]
  assert.equal(audit.actor_id,ids.owner)
  assert.deepEqual(audit.payload.details,{staffId:f.receiver,reason:'shift_handoff'})
  assert.equal(audit.receipt.version,transfer.receipt.version)
  assert.deepEqual(await facts(),before,'task edits do not record attendance, meals, or handoff acknowledgments')
 }finally{await db.close()}
})
