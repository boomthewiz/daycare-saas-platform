/* eslint-disable @typescript-eslint/no-require-imports -- Browser-to-disposable PostgreSQL, exact customer task RPC fixture. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict')
const {createModernTaskDatabase,ids,actor}=require('./helpers/modern-task-db.cjs')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'
const rpcArgs={effective_capabilities:[],current_organization_id:[],account_service_model:[],scheduling_timezone:[],subscription_access:['p_session_id'],task_workspace:['p_date','p_page'],set_task_owner:['p_task','p_user','p_expected'],set_task_completed:['p_task','p_expected','p_completed'],task_accountability_command:['p_task','p_version','p_action','p_details','p_operation'],change_task_occurrence:['p_task','p_version','p_action'],admin_daily_checklist:['p_organization','p_user','p_action','p_date'],classroom_handoff_workspace:['p_org','p_user','p_options']}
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
  const owner=await contextFor(ids.owner,ids.device,1280),teacher=await contextFor(ids.staff,ids.staffDevice,390),next=await contextFor(f.receiver,f.receiverDevice,320)
  const card=(page,id)=>page.locator(`[data-queue-row="${id}"]`)
  const complete=(page,id)=>card(page,id).getByRole('button',{name:'Record completion',exact:true})
  const refresh=page=>page.getByRole('button',{name:'Refresh tasks',exact:true}).click()
  const personalOwner=card(owner,f.personal),personalTeacher=card(teacher,f.personal)
  await personalOwner.getByRole('heading',{name:'Confirm lunch participation'}).waitFor()
  await personalTeacher.getByRole('heading',{name:'Confirm lunch participation'}).waitFor()
  await next.getByText('No matching recorded tasks on this page. This does not establish that all care work is complete.').waitFor()
  assert.equal(await owner.getByRole('button',{name:'Review task assignment',exact:true}).count(),1,'only pending personal controlled assignment can transfer')
  assert.equal(await teacher.getByRole('button',{name:'Review task assignment',exact:true}).count(),0)
  await card(owner,f.shared).getByText('Assigned to: Shared classroom task').waitFor()
  await card(owner,f.shared).getByText(/Classroom transfers need a verified eligible-recipient review/).waitFor()
  assert.equal(await card(owner,f.classIndividual).getByRole('button',{name:'Review task assignment'}).count(),0)
  assert.equal(await card(owner,f.response).getByRole('button',{name:'Review task assignment'}).count(),0)
  await owner.getByRole('button',{name:'Closed without completion (1)'}).click()
  await card(owner,f.closed).getByText('Excused — not completed').waitFor()
  assert.equal(await card(owner,f.closed).getByRole('button',{name:'Record completion'}).count(),0)
  await owner.getByRole('button',{name:/All tasks/}).click()
  // Actual modern completion, historical occurrence, and ordinary customer
  // legacy completion each use their one correct RPC and preserve provenance.
  await complete(teacher,f.personal).click()
  await personalTeacher.getByText('Recorded complete',{exact:true}).waitFor()
  assert.equal(await personalTeacher.getByRole('button',{name:'Mark pending'}).count(),0,'manager-only reopen')
  await personalTeacher.getByText('Completed by: Synthetic staff').waitFor()
  await complete(teacher,f.older).click()
  await card(teacher,f.older).getByText('Recorded complete',{exact:true}).waitFor()
  await complete(teacher,f.legacy).click()
  await card(teacher,f.legacy).getByText('Recorded complete',{exact:true}).waitFor()
  await complete(teacher,f.shared).click()
  await card(teacher,f.shared).getByText('Recorded complete',{exact:true}).waitFor()
  await refresh(owner)
  await personalOwner.getByRole('button',{name:'Verify completion'}).click()
  await personalOwner.getByText(/^Verified:/).waitFor()
  await personalOwner.getByRole('button',{name:'Mark pending'}).click()
  await personalOwner.getByText('Pending',{exact:true}).waitFor()
  // Manager sees a real stale-version rejection and must review fresh data.
  await personalOwner.getByRole('button',{name:'Review task assignment'}).click()
  await personalOwner.getByLabel('Task assignee').selectOption(f.receiver)
  assert.ok(await personalOwner.getByRole('button',{name:'Save task assignment'}).isDisabled(),'reason required by UI')
  await personalOwner.getByLabel('Operational reason').selectOption('shift_handoff')
  await inspect('UPDATE public.tasks SET task_version=task_version+1 WHERE id=$1',[f.personal])
  await personalOwner.getByRole('button',{name:'Save task assignment'}).click()
  await owner.getByText(/Task changed; reload before updating/).waitFor()
  assert.equal(await owner.locator('[data-queue-row]').count(),0,'failed write clears stale controls')
  assert.equal((await inspect('SELECT teacher_id FROM public.tasks WHERE id=$1',[f.personal])).rows[0].teacher_id,ids.staff)
  await owner.getByRole('button',{name:'Retry tasks',exact:true}).click()
  await personalOwner.getByRole('button',{name:'Review task assignment'}).click()
  await personalOwner.getByLabel('Task assignee').selectOption(f.receiver)
  await personalOwner.getByLabel('Operational reason').selectOption('shift_handoff')
  await personalOwner.getByRole('button',{name:'Save task assignment'}).click()
  await personalOwner.getByText('Assigned to: Incoming teacher').waitFor()
  await owner.getByText(/Assignment saved for this occurrence/).waitFor()
  await personalOwner.getByText('Recent task accountability history').click()
  await personalOwner.getByText(/reassign · Synthetic owner/).waitFor()
  await refresh(teacher)
  await teacher.waitForFunction(id=>!document.querySelector(`[data-queue-row="${id}"]`),f.personal)
  await refresh(next)
  await card(next,f.personal).getByText('Assigned to: Incoming teacher').waitFor()
  assert.equal(await card(next,f.shared).count(),0,'unrostered teacher never gets classroom shared task')
  assert.equal(await next.getByRole('button',{name:'Review task assignment'}).count(),0)
  for(const [page,width] of [[owner,1280],[teacher,390],[next,320]])assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`responsive at ${width}`)
  const button=await complete(next,f.personal).boundingBox()
  assert.ok(button&&button.height>=44&&button.x>=0&&button.x+button.width<=320)
  await complete(next,f.personal).click()
  await card(next,f.personal).getByText('Completed by: Incoming teacher').waitFor()
  // SQL read-only facts: no hidden handoff/meal/attendance effects; no legacy
  // fallback was made for failed or successful versioned operations.
  const writes=calls.filter(call=>['task_accountability_command','change_task_occurrence','set_task_completed','set_task_owner'].includes(call.name))
  assert.equal(writes.filter(call=>call.name==='set_task_owner').length,0)
  assert.deepEqual(writes.filter(call=>call.name==='set_task_completed').map(call=>call.body.p_task),[f.legacy])
  assert.deepEqual(writes.filter(call=>call.name==='change_task_occurrence').map(call=>call.body.p_task),[f.older])
  assert.equal(writes.filter(call=>call.name==='task_accountability_command' && call.body.p_action==='reassign').length,2,'one rejected stale review and one explicit fresh review')
  const command=(await inspect("SELECT actor_id,payload FROM rejoyce_security.task_command_operations WHERE organization_id=$1 AND payload->>'command'='reassign'",[ids.org])).rows
  assert.deepEqual(command.map(row=>({actor:row.actor_id,details:row.payload.details})),[{actor:ids.owner,details:{staffId:f.receiver,reason:'shift_handoff'}}])
  for(const name of ['attendance_events','meal_participation','classroom_handoffs'])assert.equal((await inspect(`SELECT count(*)::int n FROM rejoyce_security.${name}`)).rows[0].n,0)
  assert.deepEqual(errors,[])
  console.log('Task workflow passed: exact modern/occurrence/legacy RPC routes, manager review, stale version, recipient scope, role and responsive checks.')
 }finally{for(const ctx of contexts)await ctx.close();await browser.close();await db.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
