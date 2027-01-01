/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic browser-to-PostgreSQL My Day runner. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {createClinicalDatabase,ids,actor}=require('./helpers/clinical-access-db.cjs')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'
const migrations=['20261116010521_meal_operations_foundation.sql','20261129081348_admin_daily_checklist.sql','20261129090301_meal_attendance_workspace.sql','20261216032000_support_addon_enrollment.sql','20261217224000_owner_addon_catalog.sql','20261227041418_classroom_handoff_mvp.sql','20270101043700_teacher_my_day_classrooms.sql']
const rpcArgs={effective_capabilities:[],current_organization_id:[],account_service_model:[],scheduling_timezone:[],subscription_access:['p_session_id'],attendance_context:[],task_workspace:['p_date','p_page'],set_task_completed:['p_task','p_expected','p_completed'],admin_daily_checklist:['p_organization','p_user','p_action','p_date'],my_day_classrooms:['p_org','p_user'],classroom_handoff_workspace:['p_org','p_user','p_options'],activity_schedule:['p_session'],list_group_activities:['p_from','p_to','p_branch','p_child','p_assigned','p_page']}
;(async()=>{
 const db=await createClinicalDatabase(),browser=await chromium.launch({...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{}),...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),headless:true})
 const contexts=[],errors=[],calls=[],capabilitySamples=[]
 let pending=Promise.resolve(),failRoster=false,failAttendance=false,rosterGate=null,rosterReached=null
 const serial=action=>{const work=pending.then(action);pending=work.catch(()=>{});return work}
 const inspect=(sql,args=[])=>serial(async()=>{await db.exec('RESET ROLE');return db.query(sql,args)})
 const task=randomUUID(),hiddenTask=randomUUID(),adminId=randomUUID(),adminDevice=randomUUID()
 let activity
 try{
  await db.exec('RESET ROLE')
  for(const migration of migrations)await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations',migration),'utf8').replace(/\r\n/g,'\n'))
  await actor(db)
  const cls=async(name,branch,staff,children=[]) => (await db.query('SELECT public.save_activity_class(NULL,NULL,$1,$2,$3,$4,true) v',[name,branch,children,staff])).rows[0].v.id
  const room=await cls('Sunshine Classroom',ids.north,[ids.staff],[ids.client])
  await cls('Moonlight Classroom',ids.south,[ids.staff])
  await cls('Private other classroom',ids.south,[])
  await db.exec('RESET ROLE')
  await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)',[adminId,'admin@example.invalid'])
  await db.query("INSERT INTO public.users(id,organization_id,email,full_name,role,status,pin_hash,pin_reset_required) VALUES($1,$2,'admin@example.invalid','Limited admin','admin','active','synthetic',false)",[adminId,ids.org])
  await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[adminDevice,adminId])
  await db.query("INSERT INTO public.device_sessions(session_id,user_id,full_auth_at,last_pin_at,unlocked_until) VALUES($1,$2,now(),now(),now()+interval '1 day')",[adminDevice,adminId])
  const date=(await db.query("SELECT (now() AT TIME ZONE 'America/Chicago')::date::text AS local_day")).rows[0].local_day
  const scheduleDate=(await db.query("SELECT (now() AT TIME ZONE 'UTC')::date::text AS local_day")).rows[0].local_day
  await db.query("INSERT INTO public.tasks(id,organization_id,title,teacher_id,completed,generated_date) VALUES($1,$3,'Check art supplies',$4,false,$5),($2,$3,'Private manager task',$6,false,$5)",[task,hiddenTask,ids.org,ids.staff,date,ids.owner])
  await db.query("INSERT INTO public.user_permissions(user_id,organization_id,can_view_attendance) VALUES($1,$2,true)",[ids.staff,ids.org])
  await db.query('INSERT INTO rejoyce_security.attendance_scopes VALUES($1,$2,$3)',[ids.org,ids.staff,ids.north])
  // Create the genuine assigned group activity through its guarded public
  // RPC so the roster and schedule constraints validate atomically. Choose
  // a UTC hour separate from the fixture's existing clinical session.
  await actor(db)
  const hour=new Date().getUTCHours()<12?18:3
  const slot=h=>scheduleDate+'T'+String(h).padStart(2,'0')+':00:00Z'
  activity=(await db.query('SELECT public.create_group_activity($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) v',[room,1,'Garden walk',[ids.client],[ids.staff],slot(hour),slot(hour+1),'direct_therapy','Garden',randomUUID()])).rows[0].v.session_id
  async function open(userId,device,width){
   const identity={id:userId,aud:'authenticated',role:'authenticated',email:'synthetic@example.invalid',app_metadata:{},user_metadata:{}}
   const token=Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:userId,session_id:device,exp:Math.floor(Date.now()/1000)+36000})).toString('base64url')+'.synthetic'
   const ctx=await browser.newContext({viewport:{width,height:850},timezoneId:'Asia/Tokyo'});contexts.push(ctx)
   await ctx.addInitScript(({identity,token})=>localStorage.setItem('sb-workflow-test-auth-token',JSON.stringify({access_token:token,refresh_token:'synthetic',expires_at:Math.floor(Date.now()/1000)+36000,token_type:'bearer',user:identity})),{identity,token})
   await ctx.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),name=url.pathname.split('/').pop()
    if(url.origin===new URL(base).origin){
     if(url.pathname==='/api/session-policy')return route.fulfill({json:{enabled:false}})
     if(url.pathname==='/api/pin-status')return route.fulfill({json:{hasPin:true,resetRequired:false}})
     if(url.pathname.startsWith('/api/'))return route.fulfill({status:403,json:{error:'No external side effects'}})
     return route.continue()
    }
    if(url.origin!=='https://workflow-test.supabase.co')return route.abort()
    let response
    try{
     const data=await serial(async()=>{
      await actor(db,userId,device)
      if(url.pathname==='/auth/v1/user')return identity
      if(url.pathname.includes('/rpc/')){
       if(!Object.hasOwn(rpcArgs,name))throw new Error('Unexpected RPC '+name)
       const body=req.postDataJSON()||{},keys=rpcArgs[name];calls.push({userId,name,body})
       if(((name==='my_day_classrooms'&&failRoster)||(name==='attendance_context'&&failAttendance))&&userId===ids.staff)throw Object.assign(new Error('Synthetic offline'),{code:'OFFLINE'})
       const value=(await db.query(`SELECT public.${name}(${keys.map((_,i)=>'$'+(i+1)).join(',')}) v`,keys.map(key=>body[key]??null))).rows[0].v
       if(name==='effective_capabilities'&&userId===ids.staff)capabilitySamples.push({owner:value.owner,attendance:value.attendance,clinical:value.clinical,canWrite:value.canWrite,reportingToday:value.reportingToday,adminDailySummary:value.adminDailySummary,handoffs:value.handoffs})
       return value
      }
      if(req.method()!=='GET'||!['users','organization_locations','organization_terminology','sessions'].includes(name))throw new Error('Unexpected '+req.method()+' '+url.pathname)
      if(name==='sessions' && userId===ids.staff && url.searchParams.has('workflow_intent')) {
       assert.equal(url.searchParams.get('provider_id'),'eq.'+userId)
       assert.equal(url.searchParams.get('organization_id'),'eq.'+ids.org)
      }
      let rows=(await db.query(`SELECT ${name==='users'?'id,organization_id,full_name,email,role,status':'*'} FROM public.${name}`)).rows
      for(const [key,value] of url.searchParams)if(value.startsWith('eq.'))rows=rows.filter(row=>String(row[key])===value.slice(3))
      return (req.headers().accept||'').includes('vnd.pgrst.object')?rows[0]||null:rows
     })
     if(name==='my_day_classrooms'&&userId===ids.staff&&rosterGate){
      const held=rosterGate
      rosterReached?.()
      await held
     }
     response={json:data}
    }catch(cause){if(!cause.code)errors.push(cause.message);response={status:cause.code==='OFFLINE'?503:400,json:{message:cause.message,code:cause.code||'FIXTURE'}}}
    // Fulfill exactly once; a routing failure must never attempt a second
    // terminal action on an already handled response.
    try{await route.fulfill(response)}catch(cause){errors.push(cause.message)}
   })
   const page=await ctx.newPage();page.setDefaultTimeout(30000);page.on('pageerror',cause=>errors.push(cause.message))
   await page.goto(base+'/dashboard')
   await page.locator('[data-workspace-startup]:not([inert])').waitFor()
   return page
  }
  const admin=await open(ids.owner,ids.device,1280)
  await admin.waitForFunction(()=>document.querySelector('[data-workspace-ready="/dashboard"] h1')?.textContent==='Welcome back, Synthetic owner.')
  assert.equal(await admin.locator('[data-my-day]').count(),0)
  assert.equal(calls.filter(call=>call.userId===ids.owner&&call.name==='my_day_classrooms').length,0)
  const limited=await open(adminId,adminDevice,1280)
  await limited.waitForFunction(()=>document.querySelector('[data-workspace-ready="/dashboard"] h1')?.textContent==='Welcome back, Limited admin.')
  assert.equal(await limited.locator('[data-my-day]').count(),0,'admin role retains director home even without manager grants')
  assert.equal(calls.filter(call=>call.userId===adminId&&call.name==='my_day_classrooms').length,0)
  const teacher=await open(ids.staff,ids.staffDevice,320),day=teacher.locator('[data-my-day]')
  const actions=day.getByRole('navigation',{name:'My Day quick actions'})
  await day.getByRole('heading',{name:'My Day',exact:true}).waitFor()
  await day.getByText('Sunshine Classroom',{exact:true}).waitFor()
  await day.getByText('Moonlight Classroom',{exact:true}).waitFor()
  await day.getByText('1 pending on first assigned task page',{exact:true}).waitFor()
  await day.getByRole('link',{name:'Garden walk',exact:true}).waitFor()
  assert.equal(await day.getByText('Private manager task',{exact:true}).count(),0)
  assert.equal(await day.getByText('Private other classroom',{exact:true}).count(),0)
  await actions.getByRole('link',{name:'Attendance'}).waitFor()
  assert.equal(await actions.getByRole('link',{name:'Attendance'}).count(),1)
  assert.equal(await actions.getByRole('link',{name:'Meals'}).count(),0)
  assert.equal(await day.getByRole('link',{name:'Review meal queue'}).count(),0)
  assert.equal(await day.getByRole('link',{name:'Assigned session',exact:true}).count(),0,'clinical schedule remains hidden without current authority')
  assert.ok(calls.some(call=>call.userId===ids.staff&&call.name==='list_group_activities'&&call.body.p_assigned===true&&call.body.p_from.startsWith(scheduleDate)))
  for(const width of [320,390,1280]){
   await teacher.setViewportSize({width,height:850})
   assert.equal(await teacher.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`fits ${width}px`)
   for(const element of await actions.locator('a,button').all()){
    const box=await element.boundingBox();assert.ok(box&&box.height>=44&&box.x>=0&&box.x+box.width<=width,`usable quick action at ${width}px`)
   }
  }
  // Hold a real roster read while the verified screen is visible. A routine
  // refresh or return from a background tab must not unmount its DOM.
  await teacher.bringToFront()
  await teacher.evaluate(()=>{
   window.__myDayScopeEvents=[]
   for(const name of ['rejoyce:capabilities-changed','rejoyce:branches-changed','rejoyce:device-state'])window.addEventListener(name,event=>window.__myDayScopeEvents.push({name,detail:event.detail??null}))
  })
  const stableRoom=await day.getByText('Sunshine Classroom',{exact:true}).elementHandle()
  const stableTask=await day.getByRole('link',{name:'Check art supplies'}).elementHandle()
  const refreshButton=day.getByRole('button',{name:'Refresh My Day'})
  async function holdRoster(trigger,check){
   let release, timeout
   rosterGate=new Promise(resolve=>{release=resolve})
   const reached=new Promise(resolve=>{rosterReached=resolve})
   try{
    await trigger()
    await Promise.race([reached,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Roster refresh did not reach the response gate')),30000)})])
    clearTimeout(timeout)
    await check()
    const completed=teacher.waitForResponse(response=>response.url().endsWith('/rpc/my_day_classrooms')&&response.ok())
    rosterGate=null;rosterReached=null;release()
    await completed
   }catch(cause){
    console.error('Held My Day check diagnostics',JSON.stringify({
     visible:await teacher.evaluate(()=>({hidden:document.hidden,visibility:document.visibilityState,scopeEvents:window.__myDayScopeEvents})),
     myDay:await day.count(),text:(await teacher.locator('body').innerText()).slice(0,2500),capabilities:capabilitySamples.slice(-5),
     calls:calls.filter(call=>call.userId===ids.staff).slice(-12).map(call=>call.name),errors
    }))
    throw cause
   }finally{clearTimeout(timeout);rosterGate=null;rosterReached=null;release()}
  }
  async function assertStable(){
   assert.equal(await stableRoom.evaluate(node=>node.isConnected),true,'confirmed roster stays mounted')
   assert.equal(await stableTask.evaluate(node=>node.isConnected),true,'confirmed task stays mounted')
   assert.equal(await day.getByText('Sunshine Classroom',{exact:true}).count(),1)
   assert.equal(await actions.getByRole('link',{name:'Attendance'}).count(),1)
   assert.equal(await day.getByText('Checking classroom rosters…',{exact:true}).count(),0)
  }
  await holdRoster(()=>teacher.evaluate(()=>window.dispatchEvent(new Event('focus'))),async()=>{
   await assertStable()
   assert.equal(await refreshButton.getAttribute('aria-busy'),'false','routine refresh is quiet')
  })
  await assertStable()
  // Simulate the document visibility boundary without changing identities or
  // permissions; the return revalidates while the confirmed DOM is retained.
  await teacher.evaluate(()=>{
   Object.defineProperty(document,'hidden',{configurable:true,value:true})
   Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'})
   document.dispatchEvent(new Event('visibilitychange'))
  })
  await assertStable()
  await holdRoster(()=>teacher.evaluate(()=>{
   Object.defineProperty(document,'hidden',{configurable:true,value:false})
   Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'})
   document.dispatchEvent(new Event('visibilitychange'))
  }),assertStable)
  await teacher.evaluate(()=>{delete document.hidden;delete document.visibilityState})
  await assertStable()
  // The real inbox alert can overlap the hero action until dismissed.
  // Dismiss it through the actual control; don't acknowledge or alter work.
  const dismissTaskToast=teacher.getByRole('button',{name:'Dismiss task notification'})
  if(await dismissTaskToast.isVisible()){
   const unreadAlert=teacher.getByText('1 task alerts to review',{exact:true})
   await unreadAlert.waitFor({state:'attached'})
   await dismissTaskToast.click()
   await dismissTaskToast.waitFor({state:'hidden'})
   await unreadAlert.waitFor({state:'attached'})
   await assertStable()
   assert.equal(await day.getByText('1 pending on first assigned task page',{exact:true}).count(),1)
  }
  await holdRoster(()=>refreshButton.click(),async()=>{
   await assertStable()
   assert.equal(await refreshButton.getAttribute('aria-busy'),'true')
   assert.equal(await refreshButton.isEnabled(),false)
  })
  await teacher.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(button=>button.textContent?.includes('Refresh My Day')&&button.getAttribute('aria-busy')==='false'&&!button.disabled))
  await assertStable()
  await teacher.evaluate(()=>window.addEventListener('rejoyce:open-handoffs',()=>{window.__myDayOpenHandoff=true}))
  await actions.getByRole('button',{name:'Open handoffs'}).click()
  assert.equal(await teacher.evaluate(()=>window.__myDayOpenHandoff),true)
  // The combined release wires this event to the existing panel. Its own
  // receipt, acknowledgment and permission tests are separate.
  if(await teacher.locator('dialog[open]').count())await teacher.keyboard.press('Escape')
  await day.getByRole('link',{name:'Garden walk',exact:true}).click()
  await teacher.waitForURL('**/activity/'+activity)
  await teacher.getByRole('heading',{name:'Group activity',exact:true}).waitFor()
  await teacher.getByRole('heading',{name:'Garden walk',exact:true}).waitFor()
  assert.equal(await teacher.getByRole('link',{name:'Edit activity schedule'}).count(),0)
  await teacher.goto(base+'/dashboard')
  await day.getByRole('link',{name:'Check art supplies'}).click()
  await teacher.waitForURL(url=>url.pathname==='/tasks'&&url.searchParams.get('focus')==='task-'+task&&url.searchParams.get('date')===date)
  await teacher.locator('[data-workspace-focus-target="task-'+task+'"]').waitFor()
  await teacher.getByRole('button',{name:'Record completion'}).click()
  await teacher.getByText(/0 pending · 1 complete on this page/).waitFor()
  await teacher.goto(base+'/dashboard')
  await day.getByText('0 pending on first assigned task page',{exact:true}).waitFor()
  assert.equal(await day.getByRole('link',{name:'Check art supplies'}).count(),0)
  failAttendance=true
  await day.getByRole('button',{name:'Refresh My Day'}).click()
  await day.getByText('Attendance access couldn’t be verified. Refresh My Day.',{exact:true}).waitFor()
  await actions.getByRole('link',{name:'Attendance'}).waitFor({state:'hidden'})
  assert.equal(await day.getByRole('link',{name:'Review earlier open visits'}).count(),0)
  failAttendance=false
  await day.getByRole('button',{name:'Refresh My Day'}).click()
  await actions.getByRole('link',{name:'Attendance'}).waitFor()
  failRoster=true
  await day.getByRole('button',{name:'Refresh My Day'}).click()
  await day.getByText('Classroom rosters couldn’t be verified. Refresh My Day.',{exact:true}).waitFor()
  assert.equal(await day.getByText('Sunshine Classroom',{exact:true}).count(),0,'failed roster never leaves stale label')
  failRoster=false
  await day.getByRole('button',{name:'Refresh My Day'}).click()
  await day.getByText('Sunshine Classroom',{exact:true}).waitFor()
  // Explicit temporary synthetic grant must be reflected, then disappear
  // on the first capability-changing render when it is revoked.
  await inspect('INSERT INTO rejoyce_security.clinical_modules VALUES($1,true,1) ON CONFLICT(organization_id) DO UPDATE SET enabled=true',[ids.org])
  await inspect('INSERT INTO rejoyce_security.clinical_program_grants VALUES($1,$2,true,false,1) ON CONFLICT(organization_id,user_id) DO UPDATE SET program_read=true',[ids.org,ids.staff])
  await teacher.evaluate(()=>window.dispatchEvent(new Event('rejoyce:capabilities-changed')))
  await day.getByRole('link',{name:'Assigned session',exact:true}).waitFor()
  await inspect('UPDATE rejoyce_security.clinical_program_grants SET program_read=false WHERE organization_id=$1 AND user_id=$2',[ids.org,ids.staff])
  await teacher.evaluate(()=>window.dispatchEvent(new Event('rejoyce:capabilities-changed')))
  await day.getByRole('link',{name:'Assigned session',exact:true}).waitFor({state:'hidden'})
  await day.getByRole('link',{name:'Garden walk',exact:true}).waitFor()
  await inspect('DELETE FROM rejoyce_security.attendance_scopes WHERE user_id=$1',[ids.staff])
  await inspect('DELETE FROM rejoyce_security.activity_class_staff WHERE class_id=$1 AND user_id=$2',[room,ids.staff])
  await teacher.evaluate(()=>window.dispatchEvent(new Event('rejoyce:capabilities-changed')))
  await day.getByText('Sunshine Classroom',{exact:true}).waitFor({state:'hidden'})
  await actions.getByRole('link',{name:'Attendance'}).waitFor({state:'hidden'})
  await day.getByText('Attendance needs an active branch assignment.',{exact:true}).waitFor()
  assert.equal(await day.getByRole('link',{name:'Review earlier open visits'}).count(),0)
  await day.getByText('Moonlight Classroom',{exact:true}).waitFor()
  // Organization-level view permission independently controls global nav.
  await inspect('UPDATE public.user_permissions SET can_view_attendance=false WHERE user_id=$1',[ids.staff])
  await teacher.evaluate(()=>window.dispatchEvent(new Event('rejoyce:capabilities-changed')))
  await teacher.locator('#desktop-navigation a[href="/attendance"]').waitFor({state:'hidden'})
  await day.getByText('Attendance needs an active branch assignment.',{exact:true}).waitFor({state:'hidden'})
  await day.getByText('0 pending on first assigned task page',{exact:true}).waitFor()
  // An already-started read must not repopulate the screen after lock,
  // even if its (synthetic backend) response is still a successful read.
  await holdRoster(()=>teacher.evaluate(()=>window.dispatchEvent(new Event('focus'))),async()=>{
   await teacher.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:device-state',{detail:'locked'})))
   await day.waitFor({state:'hidden'})
   assert.equal(await teacher.getByText('Moonlight Classroom',{exact:true}).count(),0)
  })
  await teacher.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.equal(await day.count(),0,'late pre-lock roster response cannot restore My Day')
  assert.equal(await teacher.getByText('Moonlight Classroom',{exact:true}).count(),0)
  assert.deepEqual(errors,[])
  console.log('My Day: teacher-only roster labels, own task focus/completion, scheduling timezone, permission loss, lock, refresh failure, 320/390/1280 layouts and admin preservation passed.')
 }finally{
  for(const context of contexts)await context.close()
  await browser.close();await db.close()
 }
})().catch(error=>{console.error(error);process.exitCode=1})
