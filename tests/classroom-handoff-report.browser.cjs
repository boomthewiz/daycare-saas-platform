/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic browser-to-PostgreSQL handoff runner. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {createClinicalDatabase,ids,actor}=require('./helpers/clinical-access-db.cjs')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'
const migrations=['20261116010521_meal_operations_foundation.sql','20261129081348_admin_daily_checklist.sql','20261129090301_meal_attendance_workspace.sql','20261216032000_support_addon_enrollment.sql','20261217224000_owner_addon_catalog.sql','20261227041418_classroom_handoff_mvp.sql','20261227061208_classroom_handoff_report.sql']
const rpcArgs={classroom_handoff_report:['p_org','p_user','p_from','p_to','p_branch','p_class','p_page'],effective_capabilities:[],current_organization_id:[],account_service_model:[],scheduling_timezone:[],subscription_access:['p_session_id'],task_workspace:['p_date','p_page'],set_task_owner:['p_task','p_user','p_expected'],set_task_completed:['p_task','p_expected','p_completed'],admin_daily_checklist:['p_organization','p_user','p_action','p_date'],classroom_handoff_workspace:['p_org','p_user','p_options'],publish_classroom_handoff:['p_org','p_user','p_id','p_class','p_recipient','p_cues'],acknowledge_classroom_handoff:['p_org','p_user','p_id','p_published_at']}
;(async()=>{
 const db=await createClinicalDatabase(),browser=await chromium.launch({...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{}),...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),headless:true})
 const receiver=randomUUID(),receiverDevice=randomUUID(),task=randomUUID()
 const errors=[],calls=[],contexts=[]
 let queue=Promise.resolve(),gate=null,gateReached=null,gateActor=null,failReportActor=null,failNextRead=false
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
    if(name==='classroom_handoff_report'&&id===failReportActor){failReportActor=null;return route.fulfill({status:503,json:{message:'Synthetic unavailable',code:'UNAVAILABLE'}})}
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
     if(name==='classroom_handoff_report'&&id===(gateActor||receiver)&&gate){const held=gate;gate=null;gateReached?.();await held}
     await route.fulfill({json:data})
    }catch(cause){if(!cause.code)errors.push(cause.message);await route.fulfill({status:400,json:{message:cause.message,code:cause.code||'FIXTURE'}})}
   })
   const page=await ctx.newPage();page.setDefaultTimeout(30000);page.on('pageerror',error=>errors.push(error.message))
   await page.goto(base+'/reports')
   await page.getByRole('heading',{name:'Reports',exact:true}).waitFor()
   await page.locator('[data-workspace-startup]:not([inert])').waitFor()
   return page
  }

  // Publish as actual actors and create enough historical receipt rows for pagination.
  await actor(db)
  const sent=(await db.query("SELECT public.publish_classroom_handoff($1,$2,$3,$4,$5,$6) value",[ids.org,ids.owner,randomUUID(),classroom,ids.staff,['tasks']])).rows[0].value
  await actor(db,ids.staff,ids.staffDevice)
  await db.query("SELECT public.acknowledge_classroom_handoff($1,$2,$3,$4)",[ids.org,ids.staff,sent.id,sent.published_at])
  
  // Synthetic historical rows with a malicious spreadsheet cell.
  await inspect(`INSERT INTO rejoyce_security.classroom_handoffs(organization_id,id,class_id,branch_id,sender_id,recipient_id,class_name,branch_name,sender_name,recipient_name,cues,local_date,timezone,published_at)
    SELECT $1,gen_random_uuid(),$2,$3,$4,$5,'Sunshine Classroom','North','=Synthetic formula','Teacher',ARRAY['tasks'],(now() AT TIME ZONE 'America/Chicago')::date,'America/Chicago',clock_timestamp()-n*interval '1 minute' FROM generate_series(1,103) n`,[ids.org,classroom,ids.north,ids.owner,ids.staff])
  await inspect("UPDATE public.users SET role='admin' WHERE id=$1",[receiver])
  await inspect("INSERT INTO public.user_permissions(user_id,organization_id,can_view_reports,can_manage_clients) VALUES($1,$2,true,true)",[receiver,ids.org])
  const owner=await contextFor(ids.owner,ids.device,1280), admin=await contextFor(receiver,receiverDevice,390)
  const open=async page=>{await page.getByRole('button',{name:/^Classroom handoff receipts/}).click();return page.getByRole('region',{name:'Classroom handoff report',exact:true})}
  let panel=await open(owner)
  await panel.getByRole('button',{name:'Run handoff report'}).click()
  await panel.getByText(/Page 1 · 100 receipts/).waitFor()
  const generated=panel.getByRole('button',{name:'Generated: receipt report generation time',exact:true})
  const generatedTip=owner.getByRole('tooltip')
  await generated.hover();await generatedTip.waitFor();assert.match(await generatedTip.innerText(),/UTC$/)
  assert.ok(await generated.evaluate(el=>getComputedStyle(el).textDecorationStyle==='dotted'),'generated metadata uses dotted text')
  await generated.press('Escape');await generatedTip.waitFor({state:'hidden'})

  await panel.getByRole('table').getByText('Acknowledged receipt',{exact:true}).waitFor()
  const downloaded=owner.waitForEvent('download')
  await panel.getByRole('button',{name:'Export this page as CSV'}).click()
  const csv=fs.readFileSync(await (await downloaded).path(),'utf8')
  assert.ok(csv.includes("'=Synthetic formula"));assert.ok(csv.includes('Receipt only'));assert.ok(csv.includes('Acknowledged receipt'))
  await panel.getByRole('button',{name:'Next page'}).click()
  await panel.getByText(/Page 2 · 4 receipts/).waitFor()
  assert.equal(await panel.getByRole('button',{name:'Next page'}).isDisabled(),true)
  await panel.getByLabel('Original branch').selectOption(ids.north)
  await panel.getByLabel('Original classroom').selectOption(classroom)
  await panel.getByRole('button',{name:'Run handoff report'}).click()
  await panel.getByText(/Page 1 · 100 receipts/).waitFor()
  // Same-filter foreground refresh keeps current rows, filter labels and
  // keyboard focus while the actual PostgreSQL read is held in flight.
  let resumeRead;gateActor=ids.owner
  const refreshEntered=new Promise(resolve=>{gateReached=resolve})
  gate=new Promise(resolve=>{resumeRead=resolve})
  const runButton=panel.getByRole('button',{name:'Run handoff report'})
  await runButton.focus()
  const firstRow=panel.getByRole('table').locator('tbody tr').first()
  const beforeRefresh=await firstRow.innerText()
  await owner.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await refreshEntered
  assert.equal(await firstRow.innerText(),beforeRefresh)
  assert.equal(await panel.getByLabel('Original branch').inputValue(),ids.north)
  assert.equal(await panel.getByLabel('Original classroom').inputValue(),classroom)
  assert.equal(await runButton.evaluate(el=>document.activeElement===el),true)
  assert.equal(await runButton.isDisabled(),false,'routine refresh does not replace or disable the report action')
  const delivered=owner.waitForResponse(response=>response.url().endsWith('/rpc/classroom_handoff_report')&&response.ok())
  resumeRead();gateActor=null
  await delivered
  await owner.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  failReportActor=ids.owner
  await owner.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await panel.getByText('Last verified receipts shown. Refresh failed; recheck before exporting.').waitFor()
  assert.equal(await firstRow.innerText(),beforeRefresh)
  assert.equal(await panel.getByLabel('Original branch').inputValue(),ids.north)
  assert.equal(await panel.getByRole('button',{name:'Export this page as CSV'}).isDisabled(),true)
  await panel.getByRole('button',{name:'Recheck this page'}).click()
  await panel.getByRole('button',{name:'Run handoff report'}).waitFor()
  assert.equal(await panel.getByRole('button',{name:'Export this page as CSV'}).isDisabled(),false)
  await owner.emulateMedia({reducedMotion:'reduce'})
  for(const width of [320,390,1280]){
   await owner.setViewportSize({width,height:850})
   const fit=await owner.evaluate(()=>{
    const width=innerWidth,scroll=document.documentElement.scrollWidth
    const header=document.querySelector('header'),measure=el=>{if(!el)return null;const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {tag:el.tagName,class:String(el.className).slice(0,180),left:r.left,right:r.right,width:r.width,display:s.display,grid:s.gridTemplateColumns,padding:s.padding,margin:s.margin,gap:s.gap,minWidth:s.minWidth,maxWidth:s.maxWidth,flex:s.flex,scroll:el.scrollWidth}}
    return {width,scroll,header:scroll>width?measure(header):null,headerChildren:scroll>width&&header?[...header.children].map(measure):[],offenders:scroll>width?[...document.querySelectorAll('body *')].filter(el=>el.getClientRects().length&&el.getBoundingClientRect().right>width+1&&getComputedStyle(el).display!=='none').slice(0,20).map(el=>({tag:el.tagName,classes:String(el.className).slice(0,180),left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,width:el.getBoundingClientRect().width,scroll:el.scrollWidth})):[]}
   })
   if(fit.scroll>fit.width)console.log('report overflow diagnostic',JSON.stringify(fit))
   assert.equal(fit.scroll>fit.width,false,'report fits '+width)
   if(width<768){const cards=panel.getByRole('list',{name:'Mobile handoff receipt cards'});assert.ok(await cards.isVisible());assert.ok(await cards.getByText('Acknowledged receipt',{exact:true}).isVisible(),'mobile receipt status is visible without horizontal scroll');assert.ok(await cards.getByText('Acknowledged',{exact:true}).isVisible());assert.ok(await cards.getByText('Published',{exact:true}).first().isVisible())} 
  }
  await panel.getByRole('button',{name:'Run handoff report'}).focus();await owner.keyboard.press('Tab');assert.equal(await panel.getByRole('button',{name:'Export this page as CSV'}).evaluate(el=>document.activeElement===el),true,'export is keyboard reachable')
  panel=await open(admin)
  await panel.getByRole('button',{name:'Run handoff report'}).click()
  await panel.getByText(/Page 1 · 100 receipts/).waitFor()
  // Revoke report grant after screen read; fresh export must be denied.
  await inspect("UPDATE public.user_permissions SET can_view_reports=false WHERE user_id=$1",[receiver])
  let downloads=0;admin.on('download',()=>downloads++)
  await panel.getByRole('button',{name:'Export this page as CSV'}).click()
  await panel.getByRole('alert').waitFor();assert.equal(downloads,0)
  await inspect("UPDATE public.user_permissions SET can_view_reports=true WHERE user_id=$1",[receiver])
  await panel.getByRole('button',{name:'Run handoff report'}).click();await panel.getByText(/Page 1 · 100 receipts/).waitFor()
  let release;const entered=new Promise(resolve=>{gateReached=resolve});gate=new Promise(resolve=>{release=resolve})
  await panel.getByRole('button',{name:'Export this page as CSV'}).click()
  await entered
  await admin.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:device-state',{detail:'locked'})))
  release();await panel.waitFor({state:'hidden'});assert.equal(downloads,0,'late export does not download after lock')
  assert.deepEqual(errors,[])
  console.log('Classroom handoff report browser passed: actual Reports entry, same-scope retained refresh/focus, transient stale/export block, receipt status, 100-row pages, branch/class filter, escaped CSV, revoked grant, locked response and responsive layout.')
 }finally{for(const c of contexts)await c.close();await browser.close();await db.close()}
})().catch(cause=>{console.error(cause);process.exitCode=1})
