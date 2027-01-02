/* eslint-disable @typescript-eslint/no-require-imports -- Isolated lifecycle harness for delayed verified activity/meal RPCs. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript')
const {randomUUID}=require('node:crypto')
const caps={organizationId:'org',userId:'user',sessions:true,clients:true,canWrite:true}
const clock={timezone:'UTC',valid:true,error:'',clock:{timezone:'UTC',version:1}}
const activity={id:'activity',workflow_intent:'activity',group_activity:true,version:1,updated_at:'2026-12-31T10:00:00Z',scheduled_start:'2026-12-31T10:00:00Z',scheduled_end:'2026-12-31T11:00:00Z',location:'Saved classroom',status:'scheduled',child_name:'Practice activity',provider_name:'Sample staff',session_type:'play',class_name:'Practice room',children:[]}
const scope={organizationId:'org',userId:'user'}
const child={id:'child',name:'Practice child',active:true}
const initialRecord={...scope,id:'meal',version:1,servedAt:'2026-12-31T12:00:00Z',timezone:'UTC',day:'2026-12-31',offeredFood:'Practice lunch',canRecord:true,canWrite:true,canReview:false,roster:[child],currentRoster:[child],additionalChildren:[],results:[],acknowledgedClassVersion:1,currentClassVersion:1}
const initialPlan={id:'plan',title:'Practice lunch',version:1,kind:'lunch',timezone:'UTC',menu:'Practice food',meal_id:null,cancelled_at:null}
const initialDay={...scope,classId:'class',day:'2026-12-31',classVersion:1,classActive:true,canRecord:true,canWrite:true,canReview:false,plans:[initialPlan],currentRoster:[child],hasMore:false}

function mount(file,name,props){
 const values=[],refs=[],pending=[],events={},effects=[],saves=[];let si=0,ri=0,auth,tree,cleanups=[]
 const jsx=(type,props,key)=>({type,props,key})
 const hooks={
  createContext:()=>({Provider:'provider'}),useContext:()=>false,useCallback:fn=>fn,
  useState(initial){const index=si++;if(!(index in values))values[index]=typeof initial==='function'?initial():initial;return[values[index],next=>{values[index]=typeof next==='function'?next(values[index]):next}]},
  useRef(initial){const index=ri++;refs[index]??={current:initial};return refs[index]},
  useEffect:fn=>effects.push(fn),
 }
 const imports={
  react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},'next/link':{default:'link',__esModule:true},
  'next/navigation':{useSearchParams:()=>new URLSearchParams()},
  '@/components/EffectiveCapabilitiesProvider':{useEffectiveCapabilities:()=>({data:caps})},
  '@/components/ScheduleConflictReview':{useScheduleConflictReview:()=>({save:async(...args)=>{saves.push(args);return{id:activity.id}},dialog:null})},
  '@/components/SchedulingTimezoneProvider':{useScheduleClock:()=>clock},
  '@/components/ContextHelp':{ContextTooltip:'tooltip'},
  '@/components/ScheduleTimeReview':{default:'schedule-time-review',__esModule:true},
  '@/components/SessionTags':{default:'session-tags',__esModule:true},
  '@/lib/scheduling-timezone':{zonedCivil:value=>value.slice(0,19),zonedLabel:value=>value,resolveCivil:value=>value,civilCandidates:value=>[value+'Z']},
  '@/lib/deep-focus':{deepFocusTarget:()=>({}),mealFocusToken:()=>null,parseTaskDate:()=>'',taskFocusToken:()=>null,workspacePage:()=>0},
  '@/lib/use-queue-motion':{useQueueMotion:()=>({current:null})},
  '@/lib/work-queues':{mealPlanState:()=> 'planned',mealPlanNeedsAttention:()=>false,outcomeNeedsAttention:value=>!value},
  '@/lib/operational-reports':{csvCell:value=>value},
  '@/lib/meal-attendance':{mealSlots:{lunch:'Lunch'},outcomeLabels:{participated:'Served',did_not_participate:'Not served',unable_to_confirm:'Unable to confirm'}},
  '@/lib/use-subscription-access':{useSubscriptionAccess:()=>({access:null})},
  '@/lib/supabase':{supabase:{rpc:(name,args)=>new Promise(resolve=>pending.push({name,args,resolve})),
    auth:{onAuthStateChange:fn=>{auth=fn;return{data:{subscription:{unsubscribe(){}}}}}}}},
 }
 const context={exports:{},require:key=>{assert.ok(Object.hasOwn(imports,key),key);return imports[key]},
  document:{hidden:false,activeElement:null,addEventListener:(key,fn)=>{events[key]=fn},removeEventListener(){}},
  window:{setTimeout:fn=>fn(),setInterval:()=>1,clearInterval(){},addEventListener:(key,fn)=>{events[key]=fn},removeEventListener(){},dispatchEvent(){}},
  crypto:{randomUUID},Event:class{constructor(type){this.type=type}},
 }
 let source=fs.readFileSync(file,'utf8')
 if(name!=='default')source+='\nexport { '+name+' }\n'
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,context)
 const render=()=>{si=0;ri=0;effects.length=0;tree=context.exports[name](props);return tree}
 render();cleanups=effects.map(fn=>fn())
 function rerun(index){cleanups[index]?.();cleanups[index]=effects[index]()}
 const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve()}
 async function answer(expected,data,error=null){const call=pending.shift();assert.equal(call?.name,expected);call.resolve({data,error});await flush();return call}
 return{render,rerun,values,pending,saves,answer,flush,event:(key,detail)=>events[key]?.({detail}),auth:(event,id)=>auth(event,id?{user:{id}}:null),cleanup:()=>cleanups.forEach(fn=>fn?.())}
}
function nodes(node){if(!node||typeof node!=='object')return[];if(Array.isArray(node))return node.flatMap(nodes);return[node,...nodes(node.props?.children)]}
function find(node,fn){return nodes(node).find(fn)}
function button(node,label){return find(node,n=>n.type==='button'&&n.props.children===label)}
function inputValue(node,value){return find(node,n=>n.type==='input'&&n.props.value===value)}
function component(node,name){return find(node,n=>typeof n.type==='function'&&n.type.name===name)}

test('activity token renewal keeps exact verified snapshot and draft; changed versions block stale writes; lock and denial clear',async()=>{
 const h=mount('components/ActivityWorkspace.tsx','ActivityControl',{sessionId:activity.id,editing:true,caps,scheduleClock:clock,scope:'verified-fingerprint'})
 await h.answer('activity_schedule',activity)
 let tree=h.render()
 inputValue(tree,'Saved classroom').props.onChange({target:{value:'Draft classroom'}})
 tree=h.render();assert.ok(inputValue(tree,'Draft classroom'))
 const before=h.values[2]
 h.auth('TOKEN_REFRESHED','user')
 assert.ok(inputValue(h.render(),'Draft classroom'))
 await h.answer('activity_schedule',{...activity})
 assert.equal(h.values[2],before,'unchanged response preserves object identity')
 assert.ok(inputValue(h.render(),'Draft classroom'))
 h.auth('SIGNED_IN','user')
 const changed={...activity,version:2,location:'New classroom'}
 await h.answer('activity_schedule',changed)
 tree=h.render();assert.ok(inputValue(tree,'Draft classroom'))
 assert.equal(button(tree,'Save activity schedule').props.disabled,true)
 await find(tree,n=>n.type==='form').props.onSubmit({preventDefault(){}})
 assert.equal(h.saves.length,0)
 button(tree,'Refresh activity').props.onClick()
 await h.answer('activity_schedule',changed)
 tree=h.render();assert.ok(inputValue(tree,'New classroom'))
 assert.equal(button(tree,'Save activity schedule').props.disabled,false)
 h.auth('TOKEN_REFRESHED','user');h.event('rejoyce:device-state','locked')
 assert.equal(button(h.render(),'Save activity schedule'),undefined)
 await h.answer('activity_schedule',changed)
 assert.equal(button(h.render(),'Save activity schedule'),undefined)
 h.event('rejoyce:device-state','unlocked');await h.answer('activity_schedule',null,{code:'42501'})
 tree=h.render();assert.equal(button(tree,'Save activity schedule'),undefined)
 assert.ok(find(tree,n=>n.props?.role==='alert'))
 h.cleanup()
})

test('meal record clears an old writable version when a confirmed change cannot be reread',async()=>{
 let revisions=0
 const h=mount('components/MealsWorkspace.tsx','RecordMeal',{scope,id:'meal',refreshDay:()=>revisions++})
 await h.answer('meal_record',initialRecord)
 let tree=h.render()
 const mark=component(tree,'Participant').props.mark
 const saving=mark(child,'participated','')
 await h.answer('meal_command',{id:'result'})
 await h.answer('meal_record',null,{code:'42501',message:'Denied'})
 assert.equal(await saving,false)
 tree=h.render();assert.equal(component(tree,'Participant'),undefined)
 assert.ok(button(tree,'Retry record'))
 assert.equal(revisions,1)
 assert.equal(await mark(child,'participated',''),false,'the old callback cannot write after invalidation')
 assert.equal(h.pending.length,0)
 button(tree,'Retry record').props.onClick();h.render();h.rerun(1)
 await h.answer('meal_record',{...initialRecord,results:[{id:'result',child_id:'child',child_name:'Practice child',outcome:'participated',version:1}]})
 assert.ok(component(h.render(),'Participant'))
 h.cleanup()
})

test('same-day meal refresh retains unchanged snapshot and draft; a new plan version requires a fresh form',async()=>{
 const h=mount('components/MealsWorkspace.tsx','MealsForDay',{scope,classId:'class',day:initialDay.day,timezone:'UTC',initialQueue:'all',initialPage:0,requestedMeal:null})
 await h.answer('meal_workspace',initialDay)
 let tree=h.render(), record=nodes(tree).find(n=>n.type==='button'&&Array.isArray(n.props.children)&&n.props.children.join('')==='Record Practice lunch')
 assert.ok(record);record.props.onClick();tree=h.render()
 const first=component(tree,'StartMeal');assert.equal(first.props.plan.version,1)
 const before=h.values[4]
 first.props.onRefresh();h.render();h.rerun(1)
 assert.equal(component(h.render(),'StartMeal').key,first.key)
 await h.answer('meal_workspace',{...initialDay})
 tree=h.render();assert.equal(h.values[4],before)
 assert.equal(component(tree,'StartMeal').key,first.key)
 component(tree,'StartMeal').props.onRefresh();h.render();h.rerun(1)
 await h.answer('meal_workspace',{...initialDay,plans:[{...initialPlan,version:2,menu:'New food'}]})
 tree=h.render();const updated=component(tree,'StartMeal')
 assert.equal(updated.props.plan.version,2);assert.notEqual(updated.key,first.key)
 updated.props.onRefresh();h.render();h.rerun(1)
 await h.answer('meal_workspace',null,{code:'42501',message:'Denied'})
 assert.equal(component(h.render(),'StartMeal'),undefined)
 assert.ok(find(h.render(),n=>n.props?.role==='alert'))
 h.cleanup()
})

test('explicit activity authority change clears immediately and the parent remounts on changed grants or timezone',async()=>{
 const outer=mount('components/ActivityWorkspace.tsx','default',{sessionId:activity.id,editing:true})
 const first=outer.render()
 outer.event('rejoyce:capabilities-changed')
 const explicit=outer.render();assert.notEqual(explicit.key,first.key)
 caps.canWrite=false
 const changed=outer.render();assert.notEqual(changed.key,explicit.key)
 caps.canWrite=true
 clock.valid=false
 const invalid=outer.render();assert.equal(invalid.props.scope,'');assert.notEqual(invalid.key,changed.key)
 clock.valid=true;outer.cleanup()
 const h=mount('components/ActivityWorkspace.tsx','ActivityControl',{sessionId:activity.id,editing:true,caps,scheduleClock:clock,scope:'verified-fingerprint'})
 await h.answer('activity_schedule',activity)
 h.auth('TOKEN_REFRESHED','user')
 h.event('rejoyce:capabilities-changed')
 assert.equal(button(h.render(),'Save activity schedule'),undefined)
 await h.answer('activity_schedule',activity)
 assert.equal(button(h.render(),'Save activity schedule'),undefined,'old in-flight response ignored after explicit authority event')
 h.cleanup()
})

test('ambiguous meal write response forces an authoritative record reread before any retry',async()=>{
 let revisions=0
 const h=mount('components/MealsWorkspace.tsx','RecordMeal',{scope,id:'meal',refreshDay:()=>revisions++})
 await h.answer('meal_record',initialRecord)
 const mark=component(h.render(),'Participant').props.mark
 const saving=mark(child,'participated','')
 await h.answer('meal_command',null,{code:'',message:'Failed to fetch'})
 assert.equal(await saving,false)
 assert.ok(button(h.render(),'Retry record'));assert.equal(revisions,1)
 assert.equal(await mark(child,'participated',''),false)
 assert.equal(h.pending.length,0)
 h.cleanup()
})

test('ambiguous start meal refuses another write until the day is reread, then retries the same operation',async()=>{
 let rereads=0,opened=''
 const props={data:initialDay,timezone:'UTC',plan:initialPlan,verifiedRevision:1,checking:false,onOpen:id=>{opened=id},onCancel(){},onRefresh(){rereads++}}
 const h=mount('components/MealsWorkspace.tsx','StartMeal',props)
 let tree=h.render()
 find(tree,n=>n.type==='input'&&n.props.type==='time').props.onChange({currentTarget:{value:'12:00'}})
 tree=h.render();find(tree,n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({currentTarget:{checked:true}})
 tree=h.render()
 assert.equal(button(tree,'Save and take attendance').props.disabled,false)
 const first=tree.props.onSubmit({preventDefault(){}})
 const call=await h.answer('start_meal_service',null,{status:503,message:'Service unavailable'})
 await first
 assert.equal(rereads,1);tree=h.render();assert.equal(button(tree,'Save and take attendance').props.disabled,true)
 await tree.props.onSubmit({preventDefault(){}});assert.equal(h.pending.length,0)
 props.verifiedRevision=2
 tree=h.render();assert.equal(button(tree,'Save and take attendance').props.disabled,false)
 const second=tree.props.onSubmit({preventDefault(){}})
 const retry=await h.answer('start_meal_service',{id:'new-meal'})
 await second
 assert.equal(retry.args.p_operation,call.args.p_operation);assert.equal(opened,'new-meal')
 h.cleanup()
})

test('meal workspace remounts for explicit grant/identity checks and actual lock, not unchanged scope',()=>{
 Object.assign(caps,{meals:true,owner:true,reportingTimezone:'UTC'})
 const h=mount('components/MealsWorkspace.tsx','default',{})
 const initial=component(h.render(),'MealWorkspace')
 assert.ok(initial);assert.equal(component(h.render(),'MealWorkspace').key,initial.key)
 h.event('rejoyce:capabilities-changed')
 const revised=component(h.render(),'MealWorkspace');assert.notEqual(revised.key,initial.key)
 caps.canWrite=false
 const readOnly=component(h.render(),'MealWorkspace');assert.notEqual(readOnly.key,revised.key)
 caps.reportingTimezone='America/Chicago'
 const zone=component(h.render(),'MealWorkspace');assert.notEqual(zone.key,readOnly.key)
 h.event('rejoyce:device-state','locked');assert.equal(component(h.render(),'MealWorkspace'),undefined)
 h.event('rejoyce:device-state','unlocked');assert.ok(component(h.render(),'MealWorkspace'))
 Object.assign(caps,{canWrite:true,owner:undefined,reportingTimezone:undefined,meals:undefined})
 h.cleanup()
})

test('meal record rejects wrong identity read and ignores old read/write responses after actual auth or lock changes',async()=>{
 const first=mount('components/MealsWorkspace.tsx','RecordMeal',{scope,id:'meal',refreshDay(){}})
 await first.answer('meal_record',{...initialRecord,userId:'other'})
 assert.equal(component(first.render(),'Participant'),undefined)
 first.cleanup()
 const waiting=mount('components/MealsWorkspace.tsx','RecordMeal',{scope,id:'meal',refreshDay(){}})
 waiting.auth('TOKEN_REFRESHED','user')
 waiting.auth('SIGNED_IN','other')
 await waiting.answer('meal_record',initialRecord)
 assert.equal(component(waiting.render(),'Participant'),undefined)
 waiting.cleanup()
 let revisions=0
 const saving=mount('components/MealsWorkspace.tsx','RecordMeal',{scope,id:'meal',refreshDay:()=>revisions++})
 await saving.answer('meal_record',initialRecord)
 const mark=component(saving.render(),'Participant').props.mark
 const operation=mark(child,'participated','')
 saving.event('rejoyce:device-state','locked')
 await saving.answer('meal_command',{id:'result'})
 assert.equal(await operation,false);assert.equal(saving.pending.length,0)
 assert.equal(component(saving.render(),'Participant'),undefined);assert.equal(revisions,0)
 assert.equal(await mark(child,'participated',''),false)
 saving.cleanup()
})

test('start meal does not reopen prior service after an explicit capability invalidation',async()=>{
 let opened=''
 const h=mount('components/MealsWorkspace.tsx','StartMeal',{data:initialDay,timezone:'UTC',plan:initialPlan,verifiedRevision:1,checking:false,onOpen:id=>{opened=id},onCancel(){},onRefresh(){}})
 let tree=h.render()
 find(tree,n=>n.type==='input'&&n.props.type==='time').props.onChange({currentTarget:{value:'12:00'}})
 tree=h.render();find(tree,n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({currentTarget:{checked:true}})
 const submission=h.render().props.onSubmit({preventDefault(){}})
 h.event('rejoyce:capabilities-changed')
 await h.answer('start_meal_service',{id:'old-service'})
 await submission;assert.equal(opened,'')
 assert.equal(button(h.render(),'Save and take attendance'),undefined)
 h.cleanup()
})
