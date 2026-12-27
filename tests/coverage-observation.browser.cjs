/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic browser-to-PostgreSQL coverage runner. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {createClinicalDatabase,ids,actor}=require('./helpers/clinical-access-db.cjs')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'
const migrations=['20261116010521_meal_operations_foundation.sql','20261129081348_admin_daily_checklist.sql','20261129090301_meal_attendance_workspace.sql','20261216032000_support_addon_enrollment.sql','20261217224000_owner_addon_catalog.sql','20261227041418_classroom_handoff_mvp.sql','20261227061208_classroom_handoff_report.sql','20261227070336_coverage_observation_foundation.sql']
const rpcArgs={coverage_workspace:['p_org','p_user','p_room','p_page'],coverage_save:['p_org','p_user','p_op','p_kind','p_id','p_expected','p_payload'],classroom_handoff_report:['p_org','p_user','p_from','p_to','p_branch','p_class','p_page'],effective_capabilities:[],current_organization_id:[],account_service_model:[],scheduling_timezone:[],subscription_access:['p_session_id'],task_workspace:['p_date','p_page'],set_task_owner:['p_task','p_user','p_expected'],set_task_completed:['p_task','p_expected','p_completed'],admin_daily_checklist:['p_organization','p_user','p_action','p_date'],classroom_handoff_workspace:['p_org','p_user','p_options'],publish_classroom_handoff:['p_org','p_user','p_id','p_class','p_recipient','p_cues'],acknowledge_classroom_handoff:['p_org','p_user','p_id','p_published_at']}
;(async()=>{
 const db=await createClinicalDatabase(),browser=await chromium.launch({...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{}),...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),headless:true})
 const receiver=randomUUID(),receiverDevice=randomUUID(),task=randomUUID()
 const errors=[],calls=[],contexts=[]
 let queue=Promise.resolve()
 const serial=action=>{const work=queue.then(action);queue=work.catch(()=>{});return work}
 const inspect=(sql,args=[])=>serial(async()=>{await db.exec('RESET ROLE');return db.query(sql,args)})
 try{
  await db.exec('RESET ROLE')
  for(const migration of migrations)await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations',migration),'utf8').replace(/\r\n/g,'\n'))
  await db.query('INSERT INTO auth.users(id,email) VALUES($1,$2)',[receiver,'incoming@example.invalid'])
  await db.query("INSERT INTO public.users(id,organization_id,email,full_name,role,status,pin_hash,pin_reset_required) VALUES($1,$2,'incoming@example.invalid','Incoming teacher','teacher','active','synthetic',false)",[receiver,ids.org])
  await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[receiverDevice,receiver])
  await db.query("INSERT INTO public.device_sessions(session_id,user_id,full_auth_at,last_pin_at,unlocked_until) VALUES($1,$2,now(),now(),now()+interval '1 day')",[receiverDevice,receiver])
  await db.query("INSERT INTO public.tasks(id,organization_id,title,teacher_id,completed,generated_date) VALUES($1,$2,$3,NULL,false,(now() AT TIME ZONE 'America/Chicago')::date)",[task,ids.org,'Confirm lunch participation'])
  await actor(db)
  const classroom=(await db.query("SELECT public.save_activity_class(NULL,NULL,'Sunshine Classroom',$1,$2,$3,true) value",[ids.north,[ids.client],[ids.staff,receiver]])).rows[0].value.id
  async function contextFor(id,device,width){
   const ctx=await browser.newContext({viewport:{width,height:850},acceptDownloads:true});contexts.push(ctx)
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
       return (await db.query(`SELECT public.${name}(${keys.map((_,i)=>'$'+(i+1)).join(',')}) value`,keys.map(key=>key==='p_payload'?JSON.stringify(body[key]):body[key]??null))).rows[0].value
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
   await page.goto(base+(id===ids.owner?'/reports':'/room-coverage'))
   await page.getByRole('heading',{name:id===ids.owner?'Reports':'Room coverage',exact:true}).waitFor()
   await page.locator('[data-workspace-startup]:not([inert])').waitFor()
   return page
  }


  const page=await contextFor(ids.owner,ids.device,320)
  await page.getByRole('link',{name:/Room coverage observations/}).click()
  await page.getByRole('heading',{name:'Room coverage',exact:true}).waitFor()
  await page.getByRole('region',{name:'Room coverage board'}).getByText('No sites configured.',{exact:true}).waitFor()
  await page.getByRole('button',{name:'Add physical site'}).click()
  let form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByLabel('Name',{exact:true}).fill('Sunshine site')
  await form.getByLabel('Reported capacity (blank = unknown)').fill('30')
  await form.getByRole('button',{name:'Save record'}).click()
  await page.getByRole('heading',{name:'Add your first room'}).waitFor()
  assert.equal(await page.getByRole('button',{name:/Manage sites & rooms/}).getAttribute('aria-expanded'),'false')
  await page.getByRole('button',{name:'Add physical room'}).click()
  form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByLabel('Name',{exact:true}).fill('Sunshine physical room')
  await form.getByRole('combobox',{name:/Physical site/}).selectOption({label:'Sunshine site'})
  await form.getByRole('combobox',{name:/Organizational branch/}).selectOption({label:'North'})
  await form.getByRole('combobox',{name:/Optional linked class/}).selectOption(classroom)
  await form.getByRole('button',{name:'Save record'}).click()
  await page.getByRole('heading',{name:'Sunshine physical room',exact:true}).waitFor()
  await page.getByText('No observation recorded',{exact:true}).waitFor()
  const card=page.locator('article').filter({has:page.getByRole('heading',{name:'Sunshine physical room',exact:true})})
  assert.equal(await card.locator('dd').nth(0).innerText(),'—')
  assert.equal(await card.locator('dd').nth(1).innerText(),'—')
  assert.equal(await page.getByText('Manually recorded counts · not live presence or a licensing ratio',{exact:true}).count(),1)
  const manage=page.getByRole('button',{name:/Manage sites & rooms/})
  const help=page.locator('details').filter({has:page.getByText('How to use recorded counts',{exact:true})})
  assert.equal(await manage.getAttribute('aria-expanded'),'false')
  assert.equal(await help.getAttribute('open'),null)
  for(const width of [320,390,1280]){
   await page.setViewportSize({width,height:850})
   await page.getByRole('heading',{name:'Room coverage',exact:true}).scrollIntoViewIfNeeded()
   await page.waitForTimeout(150)
   const metric=await card.locator('dl').boundingBox(),action=await card.getByRole('button',{name:'Record count'}).boundingBox(),management=await manage.boundingBox()
   assert.ok(metric&&action&&management&&metric.y>=0&&action.y+action.height<=850&&action.y<management.y,'Room metrics and primary CTA precede management in first viewport at '+width)
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No horizontal overflow at '+width)
  }
  await page.setViewportSize({width:320,height:850})
  await card.getByRole('button',{name:'Record count'}).click()
  await page.getByRole('heading',{name:/Record count · Sunshine/}).waitFor()
  await page.waitForFunction(()=>document.activeElement?.textContent?.includes('Record count · Sunshine'))
  form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByLabel('Children',{exact:true}).fill('0')
  const writesBefore=calls.filter(c=>c.name==='coverage_save').length
  await form.getByRole('button',{name:'Save record'}).click()
  assert.equal(calls.filter(c=>c.name==='coverage_save').length,writesBefore,'Mandatory observation confirmation cannot be bypassed')
  await form.getByLabel('I confirm the observed counts or unknown values.').check()
  await form.getByRole('button',{name:'Save record'}).click()
  await card.getByText('Last recorded',{exact:true}).waitFor()
  assert.ok(await card.locator('time').getAttribute('datetime'),'Original server capture timestamp is visible')
  assert.equal(await card.locator('dd').nth(0).innerText(),'0')
  assert.equal(await card.locator('dd').nth(1).innerText(),'Unknown')
  await card.getByRole('button',{name:'History'}).click()
  const history=page.getByRole('region',{name:'Room observation history'})
  await history.getByText('Original',{exact:true}).waitFor()
  await page.waitForFunction(()=>document.activeElement?.textContent?.includes('History · Sunshine physical room'))
  assert.equal(await card.getByRole('button',{name:'History'}).getAttribute('aria-expanded'),'true')
  await history.getByRole('button',{name:'Correct latest observation'}).click()
  form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByText(/Original observation:/).waitFor()
  await form.getByLabel('Children').fill('4')
  await form.getByLabel('Supervising staff').fill('1')
  await form.getByRole('combobox',{name:/Correction reason/}).selectOption('count_entry_error')
  await form.getByLabel('I confirm the observed counts or unknown values.').check()
  await form.getByRole('button',{name:'Save record'}).click()
  await history.getByText(/Correction: count entry error/).waitFor()
  assert.equal(await history.locator('article').count(),2)
  assert.equal(await history.locator('article').nth(0).locator('dd').nth(0).innerText(),'4')
  assert.equal(await history.locator('article').nth(1).locator('dd').nth(0).innerText(),'0')
  const original=history.locator('article').nth(1)
  await original.getByText('Record details',{exact:true}).click()
  await original.getByText('Captured room capacity: Unknown · site capacity: 30',{exact:true}).waitFor()
  await history.getByRole('button',{name:'Close history'}).click()
  await history.waitFor({state:'hidden'})
  await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='History')
  await manage.click();assert.equal(await manage.getAttribute('aria-expanded'),'true')
  await page.getByRole('button',{name:'Edit site',exact:true}).click()
  form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByLabel('Reported capacity (blank = unknown)').fill('35')
  await form.getByRole('button',{name:'Save record'}).click()
  await card.getByText(/Earlier configuration/).waitFor()
  await manage.click();assert.equal(await manage.getAttribute('aria-expanded'),'false')
  await help.getByText('How to use recorded counts',{exact:true}).click()
  await help.getByText(/Staff eligibility is not verified/).waitFor()
  await help.getByText('How to use recorded counts',{exact:true}).click()
  // A second fictional physical room lets the board distinguish earlier-day
  // records from the latest room count without fabricating current presence.
  await manage.click()
  await page.getByRole('button',{name:'Add physical room',exact:true}).click()
  form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByLabel('Name',{exact:true}).fill('Meadow room')
  await form.getByRole('combobox',{name:/Physical site/}).selectOption({label:'Sunshine site'})
  await form.getByRole('combobox',{name:/Organizational branch/}).selectOption({label:'North'})
  await form.getByRole('button',{name:'Save record'}).click()
  const meadow=page.locator('article').filter({has:page.getByRole('heading',{name:'Meadow room',exact:true})})
  await meadow.getByText('No observation recorded',{exact:true}).waitFor()
  const oldId=randomUUID()
  await inspect(`INSERT INTO rejoyce_security.coverage_observation_versions(organization_id,id,version,room_id,room_version,site_id,site_version,observed_at,recorded_at,timezone,children_count,supervising_count,actor_id,actor_name)
   SELECT organization_id,$1,1,id,version,site_id,site_version,now()-interval '2 days',now()-interval '2 days','America/Chicago',7,NULL,$2,'Synthetic owner'
   FROM rejoyce_security.coverage_room_versions WHERE label='Meadow room'`,[oldId,ids.owner])
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await meadow.getByText(/Earlier day/).waitFor()
  assert.equal(await meadow.locator('dd').nth(0).innerText(),'7')
  assert.equal(await meadow.locator('dd').nth(1).innerText(),'Unknown')
  await manage.click()
  for(const width of [320,390,1280]){
   await page.setViewportSize({width,height:850});await page.waitForTimeout(100)
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No horizontal overflow at '+width)
  }
  const rows=(await inspect(`SELECT o.* FROM rejoyce_security.coverage_observation_versions o JOIN rejoyce_security.coverage_room_versions r ON (r.organization_id,r.id,r.version)=(o.organization_id,o.room_id,o.room_version) WHERE r.label='Sunshine physical room' ORDER BY o.version`)).rows
  assert.equal(rows.length,2);assert.equal(String(rows[0].observed_at),String(rows[1].observed_at))
  assert.equal(rows[0].children_count,0);assert.equal(rows[0].supervising_count,null);assert.equal(rows[1].children_count,4)
  assert.equal((await inspect('SELECT count(*)::int n FROM rejoyce_security.attendance_visits')).rows[0].n,0)
  const staffPage=await contextFor(ids.staff,ids.staffDevice,390)
  await staffPage.goto(base+'/room-coverage')
  await staffPage.getByText('An authorized center owner is required for this initial pilot.').waitFor()
  assert.equal(await staffPage.getByRole('button',{name:'Add physical site'}).count(),0)
  assert.equal(calls.filter(c=>c.id===ids.staff&&c.name.startsWith('coverage_')).length,0)
  assert.ok(calls.some(c=>c.name==='coverage_save'&&c.body.p_kind==='correction'))
  assert.deepEqual(errors,[])
  console.log('Coverage browser passed guided setup, visible first-screen room metrics and primary action, accessible disclosures/focus, explicit no observation/unknown/zero, original correction and earlier mapping, staff denial, and 320/390/1280 layouts.')
 }finally{
  for(const context of contexts)await context.close()
  await browser.close();await db.close()
 }
})().catch(error=>{console.error(error);process.exitCode=1})
