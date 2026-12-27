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
   await page.getByRole('heading',{name:id===ids.owner?'Reports':'Room coverage observations',exact:true}).waitFor()
   await page.locator('[data-workspace-startup]:not([inert])').waitFor()
   return page
  }


  const page=await contextFor(ids.owner,ids.device,320)
  await page.getByRole('link',{name:/Room coverage observations/}).click()
  await page.getByRole('heading',{name:'Room coverage observations'}).waitFor()
  await page.getByText('No sites configured.',{exact:true}).waitFor()
  await page.getByRole('button',{name:'Add physical site'}).click()
  let form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByLabel('Name',{exact:true}).fill('Sunshine site')
  await form.getByLabel('Reported capacity (leave blank if unknown)').fill('30')
  await form.getByRole('button',{name:'Save record'}).click()
  await page.getByText('Sunshine site',{exact:true}).waitFor()
  await page.getByRole('button',{name:'Add physical room'}).click()
  form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByLabel('Name',{exact:true}).fill('Sunshine physical room')
  await form.getByRole('combobox',{name:/Physical site/}).selectOption({label:'Sunshine site'})
  await form.getByRole('combobox',{name:/Organizational branch/}).selectOption({label:'North'})
  await form.getByRole('combobox',{name:/Optional linked class/}).selectOption(classroom)
  await form.getByRole('button',{name:'Save record'}).click()
  await page.getByRole('heading',{name:'Sunshine physical room',exact:true}).waitFor()
  await page.getByText('No observation recorded. Children and staff: unknown.').waitFor()
  await page.getByRole('button',{name:'Record now'}).click()
  form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByLabel('Children observed (blank = unknown)',{exact:true}).fill('0')
  await form.getByLabel('I confirm these manually observed counts or explicitly unknown values.').check()
  await form.getByRole('button',{name:'Save record'}).click()
  await page.getByText('Last recorded observation, not current presence').waitFor()
  const card=page.locator('article').filter({has:page.getByRole('heading',{name:'Sunshine physical room',exact:true})})
  assert.equal(await card.locator('dd').nth(0).innerText(),'0')
  assert.equal(await card.locator('dd').nth(1).innerText(),'Unknown')
  await card.getByRole('button',{name:'Observation history'}).click()
  const history=page.getByRole('region',{name:'Room observation history'})
  await history.getByText('Original',{exact:false}).first().waitFor()
  await history.getByRole('button',{name:'Correct latest observation'}).click()
  form=page.getByRole('form',{name:'Coverage entry'})
  await form.getByLabel('Children observed (blank = unknown)').fill('4')
  await form.getByLabel('Directly supervising staff observed (blank = unknown)').fill('1')
  await form.getByRole('combobox',{name:/Correction reason/}).selectOption('count_entry_error')
  await form.getByLabel('I confirm these manually observed counts or explicitly unknown values.').check()
  await form.getByRole('button',{name:'Save record'}).click()
  await history.getByText(/Correction: count entry error/).waitFor()
  assert.equal(await history.locator('article').count(),2)
  assert.equal(await history.locator('article').nth(0).locator('dd').nth(0).innerText(),'4')
  assert.equal(await history.locator('article').nth(1).locator('dd').nth(0).innerText(),'0')
  for(const width of [320,390,1280]){
   await page.setViewportSize({width,height:850});await page.waitForTimeout(100)
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No horizontal overflow at '+width)
  }
  const rows=(await inspect('SELECT * FROM rejoyce_security.coverage_observation_versions ORDER BY version')).rows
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
  console.log('Coverage browser passed actual Reports entry, site and room configuration, explicit unknown and zero, independent correction history, staff denial, and 320/390/1280 layouts.')
 }finally{
  for(const context of contexts)await context.close()
  await browser.close();await db.close()
 }
})().catch(error=>{console.error(error);process.exitCode=1})
