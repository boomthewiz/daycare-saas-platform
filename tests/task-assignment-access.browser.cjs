/* eslint-disable @typescript-eslint/no-require-imports -- Browser-to-disposable PostgreSQL, proposed assignment access review. */
const fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict')
const {createModernTaskDatabase,ids,actor}=require('./helpers/modern-task-db.cjs')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'
const rpcArgs={task_assignment_access_review:['p_org','p_user','p_task','p_assignee','p_action','p_class'],effective_capabilities:[],current_organization_id:[],account_service_model:[],scheduling_timezone:[],subscription_access:['p_session_id'],task_workspace:['p_date','p_page'],set_task_owner:['p_task','p_user','p_expected'],set_task_completed:['p_task','p_expected','p_completed'],task_accountability_command:['p_task','p_version','p_action','p_details','p_operation'],change_task_occurrence:['p_task','p_version','p_action'],admin_daily_checklist:['p_organization','p_user','p_action','p_date'],classroom_handoff_workspace:['p_org','p_user','p_options'],preview_classroom_handoff_sources:['p_org','p_user','p_class','p_recipient','p_cues'],publish_classroom_handoff_with_sources:['p_org','p_user','p_id','p_class','p_recipient','p_cues','p_token'],acknowledge_classroom_handoff:['p_org','p_user','p_id','p_published_at']}
;(async()=>{
 const {db,fixture:f}=await createModernTaskDatabase(),browser=await chromium.launch({...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{}),...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),headless:true})
 const errors=[],calls=[],contexts=[]
 let queue=Promise.resolve()
 const serial=action=>{const work=queue.then(action);queue=work.catch(()=>{});return work}
 const inspect=(sql,args=[])=>serial(async()=>{await db.exec('RESET ROLE');return db.query(sql,args)})
 try{
  async function contextFor(id,device,width){
   const ctx=await browser.newContext({viewport:{width,height:850}});contexts.push(ctx)
   const identity={id,aud:'authenticated',role:'authenticated',email:'synthetic@example.invalid',app_metadata:{},user_metadata:{}}
   const token=Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:id,session_id:device,exp:Math.floor(Date.now()/1000)+36000})).toString('base64url')+'.synthetic'
   await ctx.addInitScript(({identity,token})=>localStorage.setItem('sb-workflow-test-auth-token',JSON.stringify({access_token:token,refresh_token:'synthetic',expires_at:Math.floor(Date.now()/1000)+36000,token_type:'bearer',user:identity})),{identity,token})
   await ctx.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),name=url.pathname.split('/').pop()
    if(url.origin===new URL(base).origin){
     if(url.pathname==='/api/session-policy')return route.fulfill({json:{enabled:false}})
     if(url.pathname==='/api/pin-status')return route.fulfill({json:{hasPin:true,resetRequired:false}})
     if(url.pathname.startsWith('/api/'))return route.fulfill({status:403,json:{error:'No external side effects allowed'}})
     return route.continue()
    }
    if(url.origin!=='https://workflow-test.supabase.co')return route.abort()
    try{
     const data=await serial(async()=>{
      await actor(db,id,device)
      if(url.pathname==='/auth/v1/user')return identity
      if(url.pathname.includes('/rpc/')){
       if(!Object.hasOwn(rpcArgs,name))throw new Error('Unexpected RPC '+name)
       const body=request.postDataJSON()||{},keys=rpcArgs[name]
       calls.push({id,name,body})
       return (await db.query(`SELECT public.${name}(${keys.map((_,i)=>'$'+(i+1)).join(',')}) value`,keys.map(key=>body[key]??null))).rows[0].value
      }
      if(!['users','organization_locations','organization_terminology'].includes(name)||request.method()!=='GET')throw new Error('Unexpected request '+request.method()+' '+url.pathname)
      let rows=(await db.query(`SELECT ${name==='users'?'id,organization_id,full_name,email,role,status':'*'} FROM public.${name}`)).rows
      for(const [key,value] of url.searchParams)if(value.startsWith('eq.'))rows=rows.filter(row=>String(row[key])===value.slice(3))
      return (request.headers().accept||'').includes('vnd.pgrst.object')?rows[0]||null:rows
     })
     await route.fulfill({json:data})
    }catch(cause){if(!cause.code)errors.push(cause.message);await route.fulfill({status:400,json:{message:cause.message,code:cause.code||'FIXTURE'}})}
   })
   const page=await ctx.newPage();page.setDefaultTimeout(30000);page.on('pageerror',error=>errors.push(error.message))
   await page.goto(base+'/tasks')
   await page.getByRole('heading',{name:'Tasks',exact:true}).waitFor()
   await page.locator('[data-workspace-startup]:not([inert])').waitFor()
   return page
  }
  await db.exec('RESET ROLE')
  await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20270101044100_task_assignment_access_review.sql'),'utf8').replace(/\r\n/g,'\n'))
  const owner=await contextFor(ids.owner,ids.device,390),teacher=await contextFor(ids.staff,ids.staffDevice,1280)
  const card=(page,id)=>page.locator(`[data-queue-row="${id}"]`)
  const task=card(owner,f.personal)
  await task.getByRole('heading',{name:'Confirm lunch participation'}).waitFor()
  await card(teacher,f.personal).getByRole('heading',{name:'Confirm lunch participation'}).waitFor()
  assert.equal(await teacher.getByRole('button',{name:'Review task assignment',exact:true}).count(),0)
  await task.getByRole('button',{name:'Review task assignment'}).click()
  await task.getByLabel('Task assignee').selectOption(f.receiver)
  await task.getByText('Task completion does not record attendance or meals.').waitFor()
  await task.getByLabel('Work requires').selectOption('meals')
  await task.getByRole('option',{name:'Sunshine Classroom · North'}).waitFor({state:'attached'})
  await task.getByLabel('Classroom to review').selectOption(f.classId)
  await task.getByText('Recipient lacks meal recording access for this branch.').waitFor()
  await task.getByText('Recipient is not on this classroom’s staff roster.').waitFor()
  await task.getByLabel('Work requires').selectOption('attendance')
  await task.getByRole('option',{name:'Sunshine Classroom · North'}).waitFor({state:'attached'})
  await task.getByLabel('Classroom to review').selectOption(f.classId)
  await task.getByText('Recipient lacks attendance recording access for this branch.').waitFor()
  assert.equal((await inspect('SELECT teacher_id FROM public.tasks WHERE id=$1',[f.personal])).rows[0].teacher_id,ids.staff)
  await inspect('INSERT INTO public.user_permissions(user_id,organization_id,can_view_attendance,can_record_attendance) VALUES($1,$2,true,true)',[f.receiver,ids.org])
  await inspect('INSERT INTO rejoyce_security.attendance_scopes VALUES($1,$2,$3)',[ids.org,f.receiver,ids.north])
  await inspect('INSERT INTO rejoyce_security.activity_class_staff VALUES($1,$2,$3)',[ids.org,f.classId,f.receiver])
  await task.getByRole('button',{name:'Recheck access'}).click()
  await task.getByText('Recording permission and classroom assignment verified.').waitFor()
  await inspect('DELETE FROM rejoyce_security.attendance_scopes WHERE user_id=$1',[f.receiver])
  await owner.evaluate(()=>window.dispatchEvent(new Event('rejoyce:capabilities-changed')))
  // The coordinated task workspace invalidates the open assignment form on
  // a capability change; no previous positive review may remain visible.
  await task.getByRole('button',{name:'Review task assignment'}).waitFor()
  assert.equal(await task.getByText('Recording permission and classroom assignment verified.').count(),0)
  await task.getByRole('button',{name:'Review task assignment'}).click()
  await task.getByLabel('Task assignee').selectOption(f.receiver)
  await task.getByLabel('Work requires').selectOption('attendance')
  await task.getByRole('option',{name:'Sunshine Classroom · North'}).waitFor({state:'attached'})
  await task.getByLabel('Classroom to review').selectOption(f.classId)
  await task.getByText('Recipient lacks attendance recording access for this branch.').waitFor()
  assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'390px review does not overflow horizontally')
  await task.getByLabel('Operational reason').selectOption('shift_handoff')
  await task.getByRole('button',{name:'Save task assignment'}).click()
  await task.getByText('Assigned to: Incoming teacher').waitFor()
  const after=await inspect("SELECT (SELECT count(*)::int FROM rejoyce_security.attendance_events) attendance,(SELECT count(*)::int FROM rejoyce_security.meal_participation) meals")
  assert.deepEqual(after.rows[0],{attendance:0,meals:0})
  assert.equal((await inspect('SELECT teacher_id FROM public.tasks WHERE id=$1',[f.personal])).rows[0].teacher_id,f.receiver)
  assert.ok(calls.some(c=>c.name==='task_assignment_access_review'&&c.body.p_assignee===f.receiver&&c.body.p_class===f.classId&&c.body.p_action==='attendance'))
  assert.deepEqual(errors,[])
  console.log('Task assignment review passed: genuine manager form, mobile layout, permission mismatch, revocation, independent explicit assignment.')
 }finally{for(const ctx of contexts)await ctx.close();await browser.close();await db.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
