/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic browser-to-PostgreSQL handoff runner. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {createClinicalDatabase,ids,actor}=require('./helpers/clinical-access-db.cjs')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'
const migrations=['20261116010521_meal_operations_foundation.sql','20261129081348_admin_daily_checklist.sql','20261129090301_meal_attendance_workspace.sql','20261216032000_support_addon_enrollment.sql','20261217224000_owner_addon_catalog.sql','20261227041418_classroom_handoff_mvp.sql']
const rpcArgs={effective_capabilities:[],current_organization_id:[],account_service_model:[],scheduling_timezone:[],subscription_access:['p_session_id'],task_workspace:['p_date','p_page'],set_task_owner:['p_task','p_user','p_expected'],set_task_completed:['p_task','p_expected','p_completed'],admin_daily_checklist:['p_organization','p_user','p_action','p_date'],classroom_handoff_workspace:['p_org','p_user','p_options'],publish_classroom_handoff:['p_org','p_user','p_id','p_class','p_recipient','p_cues'],acknowledge_classroom_handoff:['p_org','p_user','p_id','p_published_at']}
;(async()=>{
 const db=await createClinicalDatabase(),browser=await chromium.launch({...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{}),...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),headless:true})
 const receiver=randomUUID(),receiverDevice=randomUUID(),task=randomUUID()
 const errors=[],calls=[],contexts=[]
 let queue=Promise.resolve(),gate=null,gateReached=null,failNextRead=false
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
       if(name==='classroom_handoff_workspace' && failNextRead && id===receiver){failNextRead=false;throw Object.assign(new Error('Synthetic offline'),{code:'OFFLINE'})}
       return (await db.query(`SELECT public.${name}(${keys.map((_,i)=>'$'+(i+1)).join(',')}) value`,keys.map(key=>body[key]??null))).rows[0].value
      }
      if(!['users','organization_locations','organization_terminology'].includes(name)||request.method()!=='GET')throw new Error('Unexpected request '+request.method()+' '+url.pathname)
      let rows=(await db.query(`SELECT ${name==='users'?'id,organization_id,full_name,email,role,status':'*'} FROM public.${name}`)).rows
      for(const [key,value] of url.searchParams)if(value.startsWith('eq.'))rows=rows.filter(row=>String(row[key])===value.slice(3))
      return (request.headers().accept||'').includes('vnd.pgrst.object')?rows[0]||null:rows
     })
     if(name==='classroom_handoff_workspace'&&id===receiver&&gate){const held=gate;gate=null;gateReached?.();await held}
     await route.fulfill({json:data})
    }catch(cause){if(!cause.code)errors.push(cause.message);await route.fulfill({status:400,json:{message:cause.message,code:cause.code||'FIXTURE'}})}
   })
   const page=await ctx.newPage();page.setDefaultTimeout(30000);page.on('pageerror',error=>errors.push(error.message))
   await page.goto(base+'/tasks')
   await page.getByRole('heading',{name:'Tasks',exact:true}).waitFor()
   await page.locator('[data-workspace-startup]:not([inert])').waitFor()
   return page
  }
  const owner=await contextFor(ids.owner,ids.device,1280),teacher=await contextFor(ids.staff,ids.staffDevice,390),next=await contextFor(receiver,receiverDevice,320)
  await owner.getByText('Confirm lunch participation',{exact:true}).waitFor()
  await owner.getByRole('button',{name:'Review task assignment'}).click()
  await owner.getByLabel('Task assignee').selectOption(ids.staff)
  await owner.getByRole('button',{name:'Save task assignment'}).click()
  await owner.getByText('Assigned to: Synthetic staff',{exact:true}).waitFor()
  async function open(page){
   await page.getByRole('button',{name:/^Classroom handoffs/}).click()
   const panel=page.getByRole('dialog',{name:'Classroom handoffs'})
   await panel.getByText(/awaiting your acknowledgment/).waitFor();return panel
  }
  async function send(page,recipient){
   const panel=await open(page)
   await panel.getByText('Send a classroom handoff',{exact:true}).click()
   await panel.getByLabel('Classroom',{exact:true}).selectOption(classroom)
   await panel.getByLabel('Incoming staff').selectOption(recipient)
   await panel.getByLabel('Review outstanding tasks').check()
   await panel.getByRole('button',{name:'Send handoff'}).click()
   await panel.getByText('Handoff sent. The recipient still needs to acknowledge it.').waitFor()
   await panel.getByText('Awaiting acknowledgment',{exact:true}).first().waitFor()
   await panel.getByRole('button',{name:'Close handoffs'}).click()
  }
  await send(owner,ids.staff)
  await teacher.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await teacher.getByText('A classroom handoff is waiting for you.').waitFor()
  await teacher.getByRole('button',{name:'Dismiss handoff notification'}).click()
  assert.equal(await teacher.getByText('A classroom handoff is waiting for you.').count(),0)
  await teacher.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await teacher.getByRole('button',{name:'Classroom handoffs: 1 awaiting acknowledgment'}).waitFor()
  let panel=await open(teacher)
  await panel.getByRole('button',{name:'Acknowledge receipt'}).click()
  await panel.getByText('Handoff acknowledged. The underlying work still needs to be reviewed or completed.').waitFor()
  await panel.getByText('0 awaiting your acknowledgment').waitFor()
  assert.equal((await inspect('SELECT completed FROM public.tasks WHERE id=$1',[task])).rows[0].completed,false)
  await panel.getByRole('link',{name:'Open tasks'}).click()
  await teacher.waitForURL(/\/tasks\?queue=attention/)
  await teacher.getByText('Confirm lunch participation',{exact:true}).waitFor()
  await teacher.getByRole('button',{name:'Record completion'}).click()
  await teacher.getByText(/0 pending · 1 complete on this page/).waitFor()
  await send(teacher,receiver)
  await next.emulateMedia({reducedMotion:'reduce'})
  await next.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await next.getByText('A classroom handoff is waiting for you.').waitFor()
  assert.equal(await next.getByText('A classroom handoff is waiting for you.').evaluate(el=>getComputedStyle(el.closest('div[class*="toast"]')).animationName),'none')
  await next.getByRole('button',{name:'Dismiss handoff notification'}).click()
  panel=await open(next)
  assert.equal(await panel.evaluate(el=>getComputedStyle(el).animationName),'none')
  assert.equal(await panel.getByRole('heading',{name:'Sunshine Classroom · North',exact:true}).isVisible(),true)
  await panel.getByRole('link',{name:'Open tasks'}).click()
  await next.waitForURL(/\/tasks\?queue=attention/)
  await next.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await next.getByRole('button',{name:'Classroom handoffs: 1 awaiting acknowledgment'}).waitFor()
  assert.equal(await next.getByText('A classroom handoff is waiting for you.').count(),0,'dismissed toast deduplicates through client navigation')
  panel=await open(next)
  await inspect('DELETE FROM rejoyce_security.activity_class_staff WHERE class_id=$1 AND user_id=$2',[classroom,receiver])
  await next.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await panel.getByText('No handoffs are available in your current classroom access.').waitFor()
  assert.equal(await panel.getByRole('button',{name:'Acknowledge receipt'}).count(),0)
  await inspect('INSERT INTO rejoyce_security.activity_class_staff VALUES($1,$2,$3)',[ids.org,classroom,receiver])
  await next.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await panel.getByRole('button',{name:'Acknowledge receipt'}).waitFor()
  failNextRead=true
  await next.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await panel.getByText('Handoff access or connection could not be verified.').waitFor()
  assert.equal(await panel.getByRole('button',{name:'Acknowledge receipt'}).count(),0)
  await panel.getByRole('button',{name:'Try again'}).click()
  await panel.getByRole('button',{name:'Acknowledge receipt'}).waitFor()
  for(const [page,width] of [[owner,1280],[teacher,390],[next,320]])assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`no page overflow at ${width}`)
  const box=await panel.boundingBox()
  assert.ok(box && box.x>=0 && box.x+box.width<=320 && box.y>=0 && box.y+box.height<=850)
  let release;const entered=new Promise(resolve=>{gateReached=resolve})
  gate=new Promise(resolve=>{release=resolve})
  await next.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await entered
  await next.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:device-state',{detail:'locked'})))
  await panel.waitFor({state:'hidden'});release()
  await next.waitForTimeout(200)
  assert.equal(await next.getByRole('button',{name:/^Classroom handoffs/}).count(),0)
  await next.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:device-state',{detail:'unlocked'})))
  await next.getByRole('button',{name:'Classroom handoffs: 1 awaiting acknowledgment'}).waitFor()
  panel=await open(next)
  await panel.getByRole('button',{name:'Acknowledge receipt'}).click()
  await panel.getByText('0 awaiting your acknowledgment').waitFor()
  await panel.getByRole('button',{name:'Close handoffs'}).click()
  await owner.evaluate(()=>window.dispatchEvent(new Event('focus')))
  panel=await open(owner)
  assert.equal(await panel.getByText(/^Acknowledged /).count(),2)
  assert.deepEqual((await inspect('SELECT completed,teacher_id,completed_by FROM public.tasks WHERE id=$1',[task])).rows[0],{completed:true,teacher_id:ids.staff,completed_by:ids.staff})
  assert.equal((await inspect('SELECT count(*)::int n FROM rejoyce_security.attendance_events')).rows[0].n,0)
  assert.equal((await inspect('SELECT count(*)::int n FROM rejoyce_security.meal_participation')).rows[0].n,0)
  assert.equal(calls.filter(call=>call.name==='publish_classroom_handoff').length,2)
  assert.equal(calls.filter(call=>call.name==='acknowledge_classroom_handoff').length,2)
  assert.deepEqual(errors,[])
  console.log('Classroom handoffs passed: actual task assignment/completion, sender/receiver publication and independent acknowledgments; 320/390/1280px, reduced motion, dismiss/navigation, revoked scope, offline read, stale locked response.')
 }finally{for(const ctx of contexts)await ctx.close();await browser.close();await db.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
