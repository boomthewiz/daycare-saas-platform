/* eslint-disable @typescript-eslint/no-require-imports -- Pure assignment notification contract. */
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto')
const {assignmentAlertPage,readAlertKeys,assignmentPageLimit}=require('./helpers/load-ts.cjs')('lib/task-assignment-alerts.ts')
const org=randomUUID(),user=randomUUID(),other=randomUUID(),id=randomUUID(),day='2026-12-31'
const row={id,title:'Confirm lunch participation',teacher_id:user,completed:false}
const workspace={organizationId:org,userId:user,manager:false,canWrite:true,date:day,rows:[row],hasMore:false}
const modern={...workspace,accountabilityAvailable:true,recurrenceAvailable:true}
const control={...row,accountable:true,batch_id:randomUUID(),task_group_id:null,task_version:2,requires_verification:false,verified_at:null,
 accountability:{assignment:'individual',canRespond:true,closedOutcome:null,responses:[]}}
test('assignment view derives exact date/page/focus from verified personal pending occurrence only',()=>{
 const response=assignmentAlertPage(workspace,org,user,1)
 assert.equal(response.alerts.length,1)
 assert.equal(response.alerts[0].key,day+':task-'+id+':legacy')
 const href=new URL(response.alerts[0].href,'https://example.invalid')
 assert.equal(href.pathname,'/tasks')
 assert.equal(href.searchParams.get('date'),day)
 assert.equal(href.searchParams.get('page'),'1')
 assert.equal(href.searchParams.get('focus'),'task-'+id)
 assert.equal(href.searchParams.get('queue'),'attention')
 for(const bad of [{...workspace,organizationId:other},{...workspace,userId:other},{...workspace,date:'2026-02-30'},{...workspace,rows:null},{...workspace,hasMore:1},{...workspace,manager:null}]){
  assert.equal(assignmentAlertPage(bad,org,user,0),null)
 }
 assert.equal(assignmentAlertPage(workspace,org,user,0,'2027-01-01'),null)
 assert.equal(assignmentAlertPage(workspace,org,user,assignmentPageLimit),null)
 const rows=[{...row,teacher_id:other},{...row,teacher_id:null},{...row,completed:true},{...row,id:'bad'},{...row,title:null},control,row]
 assert.deepEqual(assignmentAlertPage({...workspace,manager:true,rows},org,user,0).alerts.map(a=>a.key),[response.alerts[0].key])
})
test('newer verified occurrence versions deduplicate separately, group/closed/ineligible/unknown excluded',()=>{
 const first=assignmentAlertPage({...modern,rows:[control]},org,user,0).alerts[0]
 const second=assignmentAlertPage({...modern,rows:[{...control,task_version:3}]},org,user,2).alerts[0]
 assert.notEqual(first.key,second.key)
 assert.equal(first.focus,second.focus)
 const {accountability}=control
 const invalid=[{...control,teacher_id:other},{...control,completed:true},{...control,accountability:{...accountability,canRespond:false}},
  {...control,accountability:{...accountability,closedOutcome:'excused'}},
  {...control,task_group_id:randomUUID(),accountability:{...accountability,assignment:'group'}}, {...control,task_version:null}]
 assert.deepEqual(assignmentAlertPage({...modern,rows:invalid,hasMore:true},org,user,0).alerts,[])
 assert.deepEqual([...readAlertKeys([first.key,first.key,second.key,'unsafe payload',null])],[first.key,second.key])
 assert.equal(readAlertKeys({}).size,0)
})
