/* eslint-disable @typescript-eslint/no-require-imports -- Browser-to-disposable PostgreSQL, exact customer task RPC fixture. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict')
const {createModernTaskDatabase,ids,actor}=require('./helpers/modern-task-db.cjs')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'
const rpcArgs={effective_capabilities:[],current_organization_id:[],account_service_model:[],scheduling_timezone:[],subscription_access:['p_session_id'],task_workspace:['p_date','p_page'],set_task_owner:['p_task','p_user','p_expected'],set_task_completed:['p_task','p_expected','p_completed'],task_accountability_command:['p_task','p_version','p_action','p_details','p_operation'],change_task_occurrence:['p_task','p_version','p_action'],admin_daily_checklist:['p_organization','p_user','p_action','p_date'],classroom_handoff_workspace:['p_org','p_user','p_options'],preview_classroom_handoff_sources:['p_org','p_user','p_class','p_recipient','p_cues'],publish_classroom_handoff_with_sources:['p_org','p_user','p_id','p_class','p_recipient','p_cues','p_token'],acknowledge_classroom_handoff:['p_org','p_user','p_id','p_published_at']}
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
  // Combined release acceptance: exact production-shaped group task appears
  // in a source-linked handoff, not the legacy-only mock. Owner sends, staff
  // acknowledges without completion, opens precise source, then uses the
  // modern versioned completion RPC on that same task occurrence.
  const openHandoff=async page=>{await page.getByRole('button',{name:/^Classroom handoffs/}).click();const panel=page.getByRole('dialog',{name:'Classroom handoffs'});await panel.getByText(/awaiting your acknowledgment/).waitFor();return panel}
  let handoffPanel=await openHandoff(owner)
  await handoffPanel.getByText('Send a classroom handoff',{exact:true}).click()
  await handoffPanel.getByLabel('Classroom',{exact:true}).selectOption(f.classId)
  await handoffPanel.getByLabel('Incoming staff').selectOption(ids.staff)
  await handoffPanel.getByLabel('Review outstanding tasks').check()
  await handoffPanel.getByText('Shared playground review',{exact:true}).waitFor()
  await handoffPanel.getByRole('button',{name:'Send handoff'}).click()
  await handoffPanel.getByText('Handoff sent. The recipient still needs to acknowledge it.').waitFor()
  await handoffPanel.getByRole('button',{name:'Close handoffs'}).click()
  await teacher.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await teacher.getByRole('button',{name:'Classroom handoffs: 1 awaiting acknowledgment'}).waitFor()
  handoffPanel=await openHandoff(teacher)
  const groupSource=handoffPanel.getByText('Shared playground review',{exact:true}).locator('..')
  await handoffPanel.getByRole('button',{name:'Acknowledge receipt'}).click()
  await handoffPanel.getByText('0 awaiting your acknowledgment').waitFor()
  assert.equal((await inspect('SELECT completed FROM public.tasks WHERE id=$1',[f.shared])).rows[0].completed,false,'ack is not task completion')
  await groupSource.getByRole('link',{name:'Open linked task',exact:true}).click()
  await teacher.waitForURL(url=>url.searchParams.get('focus')==='task-'+f.shared)
  assert.equal(new URL(teacher.url()).searchParams.get('date'),f.day)
  await complete(teacher,f.shared).click()
  await card(teacher,f.shared).getByText('Recorded complete',{exact:true}).waitFor()
  await refresh(owner)
  await personalOwner.getByRole('button',{name:'Verify completion'}).click()
  const verifiedTime=personalOwner.getByRole('button',{name:'Verified · verification time',exact:true})
  await verifiedTime.focus();const verificationTip=owner.getByRole('tooltip');await verificationTip.waitFor()
  assert.match(await verificationTip.innerText(),/\d{1,2}:\d{2}:\d{2}/)
  await owner.keyboard.press('Escape');await verificationTip.waitFor({state:'hidden'})
  await personalOwner.getByRole('button',{name:'Mark pending'}).click()
  await personalOwner.getByText('Pending',{exact:true}).waitFor()
  // Hold the old assignee's inbox open while the manager changes the
  // occurrence: the explicit capability invalidation must clear old links.
  await teacher.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:open-handoffs')))
  const formerPanel=teacher.getByRole('dialog',{name:'Classroom handoffs'})
  const formerAlerts=formerPanel.getByRole('region',{name:'Task assignment alerts'})
  await formerAlerts.getByText('Confirm lunch participation',{exact:true}).waitFor()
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
  await teacher.evaluate(()=>window.dispatchEvent(new Event('rejoyce:capabilities-changed')))
  await formerAlerts.getByText('Confirm lunch participation',{exact:true}).waitFor({state:'detached'})
  await formerPanel.getByRole('button',{name:'Close handoffs'}).click()
  await teacher.waitForFunction(id=>!document.querySelector(`[data-queue-row="${id}"]`),f.personal)
  // The receiving teacher's foreground inbox and current task page refresh
  // without a manual task reload. Opening/reviewing does not record care.
  await next.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await next.getByText('Assigned work is ready for you.',{exact:true}).waitFor()
  await next.getByRole('button',{name:'Dismiss task notification'}).click()
  assert.equal(await next.getByText('Assigned work is ready for you.',{exact:true}).count(),0)
  await next.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await next.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:open-handoffs')))
  const assignedPanel=next.getByRole('dialog',{name:'Classroom handoffs'})
  const taskAlert=assignedPanel.getByRole('region',{name:'Task assignment alerts'})
  // Wait for the requested task and its review state in the same verified
  // alert row. An explicit access recheck may remove an intermediate render.
  const assignedAlert=taskAlert.locator('li').filter({has:next.getByText('Confirm lunch participation',{exact:true})})
  await assignedAlert.getByText('Needs review',{exact:true}).waitFor()
  assert.equal(await taskAlert.getByText('Shared playground review',{exact:true}).count(),0)
  await assignedAlert.getByRole('button',{name:'Mark reviewed',exact:true}).click()
  await assignedAlert.getByText('Reviewed on this tab',{exact:true}).waitFor()
  assert.equal((await inspect('SELECT completed FROM public.tasks WHERE id=$1',[f.personal])).rows[0].completed,false)
  await assignedAlert.getByRole('link',{name:'Open assigned task',exact:true}).click()
  await next.waitForURL(url=>url.searchParams.get('focus')==='task-'+f.personal)
  assert.equal(new URL(next.url()).searchParams.get('date'),f.day)
  await card(next,f.personal).getByText('Assigned to: Incoming teacher').waitFor()
  // Local read receipts survive navigation and must not recur on a routine
  // foreground refresh; lock invalidates every title and control.
  await next.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:open-handoffs')))
  const reopenedAlerts=next.getByRole('region',{name:'Task assignment alerts'})
  await reopenedAlerts.getByText('Reviewed on this tab',{exact:true}).waitFor()
  await next.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:device-state',{detail:'locked'})))
  await reopenedAlerts.waitFor({state:'hidden'})
  await next.getByRole('button',{name:/^Classroom handoffs/}).waitFor({state:'hidden'})
  await next.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:device-state',{detail:'unlocked'})))
  await card(next,f.personal).getByText('Assigned to: Incoming teacher').waitFor()
  assert.equal(await next.getByText('Assigned work is ready for you.',{exact:true}).count(),0)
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
  for(const name of ['attendance_events','meal_participation'])assert.equal((await inspect(`SELECT count(*)::int n FROM rejoyce_security.${name}`)).rows[0].n,0)
  const handoffFacts=(await inspect('SELECT id,acknowledged_at,source_snapshot FROM rejoyce_security.classroom_handoffs')).rows
  assert.equal(handoffFacts.length,1)
  assert.ok(handoffFacts[0].acknowledged_at)
  const groupSaved=handoffFacts[0].source_snapshot.items.find(item=>item.id===f.shared)
  assert.equal(groupSaved.state,'pending','immutable receipt keeps original pending state')
  assert.equal(groupSaved.version,1)
  assert.equal(writes.filter(call=>call.name==='task_accountability_command'&&call.body.p_action==='complete'&&call.body.p_task===f.shared).length,1)
  const report=await serial(async()=>{await actor(db);return (await db.query('SELECT public.classroom_handoff_report($1,$2,$3,$3,NULL,NULL,0) value',[ids.org,ids.owner,f.day])).rows[0].value})
  assert.equal(report.rows.length,1);assert.equal(report.rows[0].id,handoffFacts[0].id)
  assert.ok(report.rows[0].acknowledged_at);assert.equal(report.rows[0].source_snapshot,undefined)
  assert.ok(!JSON.stringify(report).includes('Shared playground review'),'report contains receipt metadata only, not source task detail')
  await assert.rejects(serial(async()=>{await actor(db,ids.staff,ids.staffDevice);return db.query('SELECT public.classroom_handoff_report($1,$2,$3,$3,NULL,NULL,0)',[ids.org,ids.staff,f.day])}),{code:'42501'})
  assert.deepEqual(errors,[])
  console.log('Task workflow passed: exact modern/occurrence/legacy RPC routes, manager review, stale version, recipient scope, role and responsive checks.')
 }finally{for(const ctx of contexts)await ctx.close();await browser.close();await db.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
