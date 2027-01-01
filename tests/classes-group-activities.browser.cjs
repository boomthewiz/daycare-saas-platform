/* eslint-disable @typescript-eslint/no-require-imports -- Browser to isolated PostgreSQL; all business HTTP intercepted. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),fs=require('node:fs')
const {createClinicalDatabase,approve,ids,actor}=require('./helpers/clinical-access-db.cjs')
const base=process.env.TEST_BASE_URL||'http://localhost:3047',extra='20000000-0000-4000-8000-000000000009'
assert.ok(['localhost','127.0.0.1'].includes(new URL(base).hostname))
const activityDate=new Date(Date.now()+3*86400000).toISOString().slice(0,10)
;(async()=>{const db=await createClinicalDatabase(),browser=await chromium.launch({...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{}),...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),headless:true});let queue=Promise.resolve();const errors=[],writes=[],evidence=[]
 const inspect=async sql=>{await queue;await db.exec('RESET ROLE');return db.query(sql)}
 try{
  await approve(db);await db.query("SELECT public.set_scheduling_timezone($1,'America/Chicago',1)",[ids.org]);

  await db.exec(`RESET ROLE; INSERT INTO public.organization_terminology(organization_id,client_singular,client_plural,frontline_singular,frontline_plural,session_singular,session_plural) VALUES('${ids.org}','Child','Children','Educator','Educators','Activity','Activities'); INSERT INTO public.session_types(organization_id,name,code,default_duration_minutes) VALUES('${ids.org}','Outdoor play','outdoor_play',60);INSERT INTO auth.users(id,email) VALUES('${extra}','group@example.invalid');INSERT INTO public.users(id,organization_id,full_name,email,role,status,pin_hash,pin_reset_required) VALUES('${extra}','${ids.org}','Group worker','group@example.invalid','teacher','active','synthetic',false);INSERT INTO auth.sessions(id,user_id) VALUES('${extra}','${extra}');INSERT INTO public.device_sessions(session_id,user_id,full_auth_at,last_pin_at,unlocked_until) VALUES('${extra}','${extra}',now(),now(),now()+interval '1 day');INSERT INTO public.client_locations(organization_id,client_id,location_id) VALUES('${ids.org}','${ids.sourceClient}','${ids.north}')`)
  async function openAs(userId,device){
   const user={id:userId,aud:'authenticated',role:'authenticated',email:'synthetic@example.invalid',app_metadata:{},user_metadata:{}}
   const token=Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:userId,session_id:device,exp:Math.floor(Date.now()/1000)+36000})).toString('base64url')+'.synthetic'
   const ctx=await browser.newContext({timezoneId:"Asia/Tokyo",viewport:{width:1280,height:900}})
   await ctx.addInitScript(({user,token})=>localStorage.setItem('sb-workflow-test-auth-token',JSON.stringify({access_token:token,refresh_token:'synthetic',expires_at:Math.floor(Date.now()/1000)+36000,token_type:'bearer',user})),{user,token})
   await ctx.route('**/*',route=>{const req=route.request(),url=new URL(req.url()),name=url.pathname.split('/').pop();
    if(url.origin===new URL(base).origin){if(url.pathname==='/api/session-policy')return route.fulfill({json:{enabled:false}});if(url.pathname==='/api/pin-status')return route.fulfill({json:{hasPin:true,resetRequired:false}});if(url.pathname.startsWith('/api/'))return route.fulfill({status:403,json:{error:'No real business actions in fixture'}});return route.continue()}
    if(url.origin!=='https://workflow-test.supabase.co')return route.abort()
    const args={scheduling_timezone:[],set_scheduling_timezone:["p_organization","p_timezone","p_version"],schedule_conflicts:["p_action","p_payload"],save_reviewed_schedule:["p_action","p_payload","p_review","p_ack"],account_service_model:[],set_account_service_model:["p_organization","p_model","p_version"],current_organization_id:[],effective_capabilities:[],task_workspace:['p_date','p_page'],subscription_access:['p_session_id'],can_manage_sessions:[],can_manage_clients:[],can_manage_users:[],can_review_sessions:[],is_frontline_staff:[],onboarding_progress:['p_staff'],session_people_readiness:[],session_context_v2:['p_session','p_selected','p_location'],search_session_choices:['p_kind','p_query','p_page','p_archived'],activity_class_context:[],save_activity_class:['p_id','p_version','p_name','p_branch','p_children','p_staff','p_active'],create_group_activity:['p_class','p_version','p_title','p_children','p_staff','p_start','p_end','p_type','p_location','p_operation'],list_group_activities:['p_from','p_to','p_branch','p_child','p_assigned','p_page'],activity_schedule:['p_session'],update_group_activity:['p_activity','p_version','p_start','p_end','p_location','p_status'],recover_session_creation:['p_operation','p_cancel']}
    queue=queue.then(async()=>{try{await actor(db,userId,device);let data=[];const body=req.postData()?req.postDataJSON():{};
     if(url.pathname==='/auth/v1/user')data=user
     else if(name==='admin_daily_checklist')return route.fulfill({json:null})
     else if(url.pathname.includes('/rpc/')){assert.ok(Object.hasOwn(args,name),'Unexpected RPC '+name);if(['save_activity_class','create_group_activity','update_group_activity','save_reviewed_schedule'].includes(name))writes.push(name);data=(await db.query(`SELECT public.${name}(${args[name].map((_,i)=>'$'+(i+1)).join(',')}) v`,args[name].map(key=>body[key]??null))).rows[0].v}
     else{assert.equal(req.method(),'GET','No direct table writes');assert.ok(['users','clients','sessions','session_types','organization_locations','organization_terminology','user_permissions','client_locations','client_targets','client_behaviors','target_categories','organizations','session_notes'].includes(name),'Unexpected table '+name);data=(await db.query(`SELECT ${name==='users'?'id,organization_id,full_name,email,role,status':'*'} FROM public.${name}`)).rows;for(const [key,value]of url.searchParams){if(value.startsWith('eq.'))data=data.filter(row=>String(row[key])===value.slice(3));if(value.startsWith('in.('))data=data.filter(row=>value.slice(4,-1).split(',').includes(row[key]))}if(name==='sessions')for(const row of data){row.clients={first_name:'Synthetic destination',preferred_name:null};row.provider={full_name:'Synthetic staff'};row.session_targets=[]}if((req.headers().accept||'').includes('vnd.pgrst.object'))data=data[0]||null}
     await route.fulfill({json:data})
    }catch(e){errors.push(e.message);if(!String(e.message).includes('Route is already handled'))await route.fulfill({status:400,json:{message:e.message}})}});return queue
   })
   const page=await ctx.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));return {ctx,page}
  }
  const {ctx,page}=await openAs(ids.owner,ids.device)
  await page.goto(base+'/dashboard')
  const homeCalendar=page.getByRole('link',{name:'Open Calendar',exact:true})
  await homeCalendar.waitFor()
  assert.equal(await page.getByRole('region',{name:'Schedule calendar',exact:true}).count(),0)
  await homeCalendar.click()
  await page.waitForURL('**/schedule')
  await page.getByRole('heading',{name:'Calendar',exact:true}).waitFor()
  assert.equal(await page.getByRole('navigation',{name:'Schedule sections'}).count(),0)
  // The heading mounts before the calendar has loaded account, permissions,
  // timezone, and scheduled work. Wait for the same usable owner scheduling
  // signal used below so a layout update cannot move the hover target away.
  await page.locator('[data-workspace-startup]:not([inert])').waitFor()
  await page.locator('button[aria-label="Schedule work"]:not(:disabled)').waitFor()
  await page.getByText('Times in America/Chicago',{exact:true}).waitFor()
  const calendarHelp=page.getByRole('button',{name:'Using the calendar',exact:true})
  await page.mouse.move(420,100)
  await calendarHelp.hover()
  assert.ok(await calendarHelp.evaluate(el=>el.matches(':hover')),'real pointer is over the ready calendar help button')
  const calendarTip=page.getByRole('tooltip')
  await calendarTip.waitFor()
  assert.match(await calendarTip.innerText(),/Drag or tap a time slot to schedule/)
  await page.keyboard.press('Escape')
  await calendarTip.waitFor({state:'hidden'})

  const desktopNav=page.locator('#desktop-navigation')
  const rail=desktopNav.locator('aside')
  const content=page.locator('main[data-workspace-content]')
  const contentWidthAndPosition=()=>content.evaluate(el=>[el.getBoundingClientRect().x,el.getBoundingClientRect().width])
  const logo=page.getByRole('banner').getByRole('img',{name:'ReJoyce'})
  const railWidth=width=>page.waitForFunction(size=>document.querySelector('#desktop-navigation aside')?.offsetWidth===size,width)
  await railWidth(80)
  assert.equal(await page.getByRole('banner').evaluate(el=>getComputedStyle(el,'::before').backdropFilter),await rail.evaluate(el=>getComputedStyle(el).backdropFilter))
  const initialBounds=await contentWidthAndPosition()
  const compactWidth=(await logo.boundingBox()).width
  const layout=await page.evaluateHandle(()=>{
   const widths=new Set()
   const observer=new ResizeObserver(([entry])=>widths.add(Math.round(entry.contentRect.width)))
   observer.observe(document.querySelector('main[data-workspace-content]'))
   return {widths,observer}
  })
  await page.waitForFunction(sample=>sample.widths.size===1,layout)
  await rail.hover({position:{x:32,y:25}})
  await page.waitForFunction(()=>{
   const width=document.querySelector('#desktop-navigation aside')?.offsetWidth
   return width>80 && width<256
  })
  await railWidth(256)
  await page.waitForFunction(()=>document.querySelector('header img[alt="ReJoyce"]')?.parentElement.offsetWidth===136)
  assert.equal(await layout.evaluate(sample=>sample.widths.size),1,'hover never changes the content width')
  assert.deepEqual(await contentWidthAndPosition(),initialBounds)
  assert.ok(await rail.evaluate(el=>el.getBoundingClientRect().right>document.querySelector('main').getBoundingClientRect().left),'sidebar overlays the page')
  assert.ok((await logo.boundingBox()).width>compactWidth,'logo grows when the rail expands')
  await page.mouse.move(185,100)
  assert.equal(await rail.evaluate(el=>el.offsetWidth),256,'pointer can enter the overlaid portion of the sidebar')
  await page.mouse.move(420,100)
  await page.waitForFunction(()=>{
   const width=document.querySelector('#desktop-navigation aside')?.offsetWidth
   return width>80 && width<256
  })
  await railWidth(80)
  await page.waitForFunction(()=>document.querySelector('header img[alt="ReJoyce"]')?.parentElement.offsetWidth===100)
  assert.equal(await layout.evaluate(sample=>{sample.observer.disconnect();return sample.widths.size}),1,'leaving the sidebar preserves the content width')
  await layout.dispose()
  await page.locator('header summary[aria-label="Profile"]').press('Tab')
  await railWidth(256)
  const pin=page.getByRole('button',{name:'Keep sidebar expanded'})
  await pin.click()
  await page.mouse.move(420,100)
  await railWidth(256)
  assert.equal(await pin.getAttribute('aria-pressed'),'true')
  assert.deepEqual(await contentWidthAndPosition(),initialBounds)
  const sections=page.locator('#desktop-navigation details').filter({has:page.locator('summary[aria-label="Schedule"]')})
  await sections.getByRole('link',{name:'Staff schedules',exact:true}).waitFor()
  assert.equal(await sections.getByRole('link',{name:'Calendar',exact:true}).getAttribute('aria-current'),'page')
  await desktopNav.locator('summary[aria-label="People"]').press('Enter')
  assert.deepEqual(await desktopNav.locator('details[open] > summary').evaluateAll(items=>items.map(item=>item.getAttribute('aria-label'))),['People'])
  await sections.locator('summary').click()
  assert.deepEqual(await desktopNav.locator('details[open] > summary').evaluateAll(items=>items.map(item=>item.getAttribute('aria-label'))),['Schedule'])
  for(const width of [320,390,768,1280]){
   await page.setViewportSize({width,height:900})
   if(width<640){
    await page.emulateMedia({reducedMotion:width===320?'reduce':'no-preference'})
    await page.getByRole('button',{name:'Open navigation menu'}).click()
    const menu=page.getByRole('dialog',{name:'Navigation menu'})
    await menu.getByRole('link',{name:'Staff schedules',exact:true}).waitFor()
    const duration=await menu.evaluate(node=>parseFloat(getComputedStyle(node).transitionDuration))
    assert.equal(duration<0.001,width===320,'mobile drawer respects reduced motion')
    const bounds=await menu.boundingBox()
    assert.ok(bounds.width<width && width-bounds.width>=39,'part of the page remains visible')
    // Measure both labels together so the drawer's transition cannot move between reads.
    const labelStarts=await menu.evaluate(node=>['Home','Tasks'].map(name=>{
     const link=Array.from(node.querySelectorAll('a')).find(item=>item.textContent.trim()===name)
     return link?.querySelector('span')?.getBoundingClientRect().left
    }))
    assert.equal(typeof labelStarts[0],'number','Home label has a position')
    assert.equal(labelStarts[0],labelStarts[1],'mobile labels align from the left')
    await menu.locator('summary[aria-label="People"]').click()
    assert.deepEqual(await menu.locator('details[open] > summary').evaluateAll(items=>items.map(item=>item.getAttribute('aria-label'))),['People'])
    await menu.locator('summary[aria-label="Schedule"]').click()
    assert.ok(await menu.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Schedule navigation fits '+width)
    if(width===390) await page.mouse.click(width-12,100)
    else await page.keyboard.press('Escape')
    await menu.waitFor({state:'hidden'})
   }else{
    assert.ok(await sections.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Schedule navigation fits '+width)
   }
  }
  await page.goto(base+'/classes');await page.getByRole('heading',{name:'Classes',exact:true}).waitFor()
  const classesHelp=page.getByRole('button',{name:'About classes',exact:true})
  await classesHelp.focus()
  const classesTip=page.getByRole('tooltip');await classesTip.waitFor()
  assert.equal(await classesTip.innerText(),'Reusable rosters for group activities.')
  await page.keyboard.press('Escape');await classesTip.waitFor({state:'hidden'})
  assert.ok(await page.getByText('Scheduling rosters · not attendance',{exact:true}).isVisible())
  const oldViewport=page.viewportSize()
  await page.setViewportSize({width:320,height:850})
  await classesHelp.click();await classesTip.waitFor()
  const helpBox=await classesTip.boundingBox()
  assert.ok(helpBox&&helpBox.x>=0&&helpBox.x+helpBox.width<=321,'Class tooltip fits mobile width')
  await page.keyboard.press('Escape');await classesTip.waitFor({state:'hidden'})
  await page.setViewportSize(oldViewport)

  await page.getByLabel('Class name',{exact:true}).fill('Preschool Blue');await page.getByLabel(/^Branch/).selectOption(ids.north)
  await page.getByLabel('Synthetic destination',{exact:true}).check();await page.getByLabel('Synthetic source',{exact:true}).check();await page.getByLabel('Synthetic staff',{exact:true}).check();await page.getByLabel('Group worker',{exact:true}).check()
  await page.getByRole('button',{name:'Save class',exact:true}).click();await page.getByRole('status').filter({hasText:'Class saved.'}).waitFor()
  const classId=(await inspect('SELECT id FROM rejoyce_security.activity_classes')).rows[0].id
  for(const width of [320,375,768,1280]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Classes fit '+width);evidence.push({route:'/classes',width,overflow:false})}
  await page.getByRole('link',{name:'Schedule activity for Preschool Blue',exact:true}).click()
  await page.getByRole('region',{name:'Group activity roster'}).waitFor();await page.getByRole('combobox',{name:/^Class/}).selectOption(classId)
  await page.getByLabel('Activity name',{exact:true}).fill('Outdoor play');await page.getByLabel(/^(Session type|Activity type)$/).fill('Outdoor');await page.getByRole('button',{name:/^Outdoor play/}).click();await page.locator('input[type=datetime-local]').first().fill(activityDate+'T10:00');await page.locator('input[type=datetime-local]').last().fill(activityDate+'T11:00')
  fs.mkdirSync('work/class-activity-evidence',{recursive:true});await page.screenshot({path:'work/class-activity-evidence/schedule-group-desktop.png',fullPage:true});await page.getByRole('button',{name:'Schedule Activity',exact:true}).click();await page.getByText('Activity scheduled. No clinical targets prepared; this is not recorded attendance.',{exact:true}).waitFor()
  const activityId=(await inspect('SELECT id FROM rejoyce_security.group_activities')).rows[0].id
  const confirmed=page.getByRole('region',{name:'Scheduling confirmation'})
  await confirmed.waitFor()
  assert.equal(await confirmed.getByRole('link',{name:'View on calendar',exact:true}).getAttribute('href'),'/schedule?date='+activityDate+'&event='+activityId)
  assert.equal(await page.locator('#create-session').isVisible(),false,'confirmed save closes only the quick-create panel')
  await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Activity scheduled successfully')

  await page.goto(base+'/sessions?intent=activity')
  const setupActivityType=page.getByRole('link',{name:'Create and save a new activity type in Setup',exact:true})
  await setupActivityType.waitFor()
  for(const width of [320,390,768,1280]){
   await page.setViewportSize({width,height:900})
   const appearance=await setupActivityType.evaluate(el=>{
    const css=getComputedStyle(el),rect=el.getBoundingClientRect()
    return {background:css.backgroundColor,decoration:css.textDecorationLine,radius:parseFloat(css.borderTopLeftRadius),height:rect.height,left:rect.left,right:rect.right,viewport:innerWidth}
   })
   assert.notEqual(appearance.background,'rgba(0, 0, 0, 0)','Schedule setup action has a visible fill')
   assert.equal(appearance.decoration,'none','Schedule setup action does not look like an inline link')
   assert.ok(appearance.radius>0&&appearance.height>=44&&appearance.left>=0&&appearance.right<=appearance.viewport+1,'Rounded touch target fits '+width)
  }
  await page.keyboard.press('Tab')
  await setupActivityType.focus()
  assert.equal(await setupActivityType.evaluate(el=>el.matches(':focus-visible')&&parseFloat(getComputedStyle(el).outlineWidth)>=2),true,'Keyboard focus is visible')
  await page.keyboard.press('Enter')
  await page.waitForURL(url=>url.pathname==='/setup/preferences'&&url.searchParams.get('tab')==='session-types')
  const activityTypesTab=page.getByRole('button',{name:'Session Types',exact:true,pressed:true})
  await activityTypesTab.waitFor()
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-workspace-focus-target')==='preferences-session-types')

  // A second overlapping ordinary Activity must be reviewed, not silently scheduled.
  await page.goto(base+'/sessions?intent=activity&start='+activityDate+'T10:00&end='+activityDate+'T11:00')
  await page.getByLabel(/^(Child|Client)$/).fill('Synthetic destination');await page.getByRole('button',{name:/^Synthetic destination/}).click()
  await page.getByLabel(/^Assigned /).fill('Synthetic staff');await page.getByRole('button',{name:/^Synthetic staff/}).click()
  await page.getByLabel('Activity type',{exact:true}).fill('Outdoor');await page.getByRole('button',{name:/^Outdoor play/}).click()
  await page.getByRole('button',{name:'Schedule Activity',exact:true}).click()
  const review=page.getByRole('dialog',{name:'Review overlapping work',exact:true});await review.waitFor()
  assert.ok(await review.getByRole('button',{name:'Acknowledge and continue'}).isDisabled())
  for(const width of [320,375,768,1280]){await page.setViewportSize({width,height:900});assert.ok(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Conflict review fits '+width)}
  await page.screenshot({path:'work/class-activity-evidence/conflict-review-desktop.png',fullPage:false})
  await page.setViewportSize({width:375,height:900});await page.screenshot({path:'work/class-activity-evidence/conflict-review-mobile.png',fullPage:false})
  await page.keyboard.press('Escape');await page.waitForFunction(()=>document.activeElement?.textContent?.includes('Schedule Activity'));assert.equal((await inspect("SELECT count(*)::int n FROM public.sessions WHERE workflow_intent='activity'")).rows[0].n,0,'cancel creates no Activity')
  await page.getByRole('button',{name:'Schedule Activity',exact:true}).click();await review.waitFor()
  await review.getByLabel('I reviewed the overlapping staff assignments').check();await review.getByLabel('I reviewed child overlaps and any planned pull-out').check();await review.getByLabel('Review reason',{exact:true}).fill('Planned class pull-out with reviewed staff responsibilities.')
  await review.getByRole('button',{name:'Acknowledge and continue'}).click();await page.getByRole('heading',{name:'Activity scheduled successfully',exact:true}).waitFor()
  assert.equal((await inspect('SELECT count(*)::int n FROM rejoyce_security.schedule_conflict_acknowledgements')).rows[0].n,1)
  await page.setViewportSize({width:1280,height:900})
  await page.goto(base+'/activity/'+activityId);await page.getByRole('heading',{name:'Group activity',exact:true}).waitFor();await page.getByText('Synthetic source',{exact:true}).waitFor()
  for(const width of [320,375,768,1280]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Group fits '+width);evidence.push({route:'/activity/group',width,overflow:false})}
  const backToSchedule=page.getByRole("link",{name:"Back to schedule",exact:true})
  assert.equal(await backToSchedule.getAttribute("href"),"/schedule/activities")
  assert.ok(await backToSchedule.evaluate(el=>el.classList.contains("rj-button-action")&&!el.classList.contains("underline")),"Activity return uses a visible action")
  assert.ok(await page.getByRole("button",{name:"Refresh activity",exact:true}).evaluate(el=>el.classList.contains("rj-button-action")),"Refresh uses a visible action")
  await page.goto(base+'/classes');await page.getByRole('button',{name:'Edit Preschool Blue',exact:true}).click();await page.getByLabel('Synthetic source',{exact:true}).uncheck();await page.getByRole('button',{name:'Save class',exact:true}).click();await page.getByRole('status').filter({hasText:'Class saved.'}).waitFor()
  await page.goto(base+'/activity/'+activityId);await page.getByText('Synthetic source',{exact:true}).waitFor()
  await page.goto(base+'/schedule/staff')
  const staffFilter=page.getByRole('searchbox',{name:'Search assigned staff'})
  await staffFilter.waitFor()
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(button=>button.textContent.trim()==='Schedule work'&&!button.disabled))
  await page.getByLabel('Go to date',{exact:true}).fill(activityDate)
  await page.getByLabel('Calendar view',{exact:true}).selectOption('day')
  const staffActivity=page.locator('a[href="/activity/'+activityId+'"]')
  await staffActivity.waitFor()
  await staffFilter.fill('No matching staff')
  await staffActivity.waitFor({state:'hidden'})
  await staffFilter.fill('Group worker')
  await staffActivity.waitFor()
  // Calendar UI keeps scoped links, date selection, and native dialog keyboard semantics.
  await staffActivity.focus()
  await staffActivity.press('Enter')
  const eventDetails=page.getByRole('dialog',{name:'Outdoor play',exact:true})
  await eventDetails.waitFor()
  assert.equal(await eventDetails.getByRole('link',{name:'Open full details'}).getAttribute('href'),'/activity/'+activityId)
  await page.keyboard.press('Escape')
  await eventDetails.waitFor({state:'hidden'})
  await page.waitForFunction(id=>document.activeElement?.getAttribute('data-calendar-event')===id,activityId)
  await page.getByLabel('Calendar view',{exact:true}).selectOption('agenda')
  await page.getByLabel('Calendar agenda',{exact:true}).waitFor()
  await staffActivity.waitFor()
  await page.getByLabel('Calendar view',{exact:true}).selectOption('day')
  await staffActivity.waitFor()
  await page.getByRole('button',{name:'Today',exact:true}).click()
  const dateToday=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
  await page.waitForFunction(date=>document.querySelector('[data-calendar-now]')?.getAttribute('data-calendar-now')?.startsWith(date+'T'),dateToday)
  await page.getByLabel('Go to date',{exact:true}).fill(activityDate)
  await staffActivity.waitFor()
  for(const width of [320,390,768,1280]){
   await page.setViewportSize({width,height:900})
   await page.emulateMedia({reducedMotion:width===320?'reduce':'no-preference'})
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Calendar fits '+width)
   assert.match(await page.locator('.rj-calendar-toolbar').evaluate(el=>getComputedStyle(el).backdropFilter),/blur\(14px\)/)
   if(width<640){
    assert.ok(await page.locator('.rj-calendar-toolbar').evaluate(el=>el.getBoundingClientRect().height<=180),'Compact toolbar on '+width)
    assert.ok(await page.locator('.rj-calendar-new').evaluate(el=>el.getBoundingClientRect().width>=94 && el.scrollWidth<=el.clientWidth+1),'Schedule button remains unclipped at '+width)
    assert.ok(await page.locator('#calendar-view').evaluate(el=>el.getBoundingClientRect().width>=84),'View choice remains readable at '+width)
    const dates=page.getByRole('group',{name:'Calendar dates'})
    await dates.waitFor()
    assert.equal(await dates.getByRole('button',{pressed:true}).count(),1)
    assert.ok(await dates.getByRole('button',{pressed:true}).evaluate(el=>el.getBoundingClientRect().width>=44),'Date targets suit touch')
    if(width===390)await staffActivity.click()
    else {await staffActivity.focus();await staffActivity.press('Enter')}
    await eventDetails.waitFor()
    assert.ok(await eventDetails.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Event sheet fits '+width)
    assert.ok(await eventDetails.evaluate(el=>el.getBoundingClientRect().bottom>=innerHeight-1),'Event sheet rises from bottom')
    if(width===320)assert.equal(await eventDetails.evaluate(el=>getComputedStyle(el).animationName),'none','Reduced motion removes sheet animation')
    await eventDetails.getByRole('button',{name:'Close event details'}).click()
    await eventDetails.waitFor({state:'hidden'})
   }
  }
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto(base+'/schedule?date='+activityDate+'&event='+activityId)
  await page.waitForFunction(id=>document.activeElement?.getAttribute('data-calendar-event')===id,activityId)
  assert.equal(await page.getByLabel('Go to date',{exact:true}).inputValue(),activityDate)
  assert.equal(await page.locator('[data-calendar-returned="true"]').getAttribute('data-calendar-event'),activityId)
  fs.mkdirSync('work/class-activity-evidence',{recursive:true})
  await page.screenshot({path:'work/class-activity-evidence/calendar-return-desktop.png',fullPage:false})
  await page.setViewportSize({width:390,height:844})
  await page.screenshot({path:'work/class-activity-evidence/calendar-return-mobile.png',fullPage:false})
  await page.setViewportSize({width:1280,height:900})
  const assigned=await openAs(extra,extra)
  await assigned.page.clock.install()
  await assigned.page.bringToFront()
  await assigned.page.goto(base+'/my-sessions')
  const assignedHeading=assigned.page.getByRole('heading',{name:'Outdoor play',exact:true}).first()
  await assignedHeading.waitFor()
  await assigned.page.goto(base+'/schedule/aba')
  await assigned.page.getByRole('heading',{name:'This schedule is unavailable with your current access'}).waitFor()
  assert.equal(await assigned.page.locator('#desktop-navigation a[href="/schedule/aba"]').count(),0)
  await assigned.page.goto(base+'/my-sessions')
  await assignedHeading.waitFor()
  const initialCard=await assignedHeading.elementHandle()
  let resumeRefresh
  const refreshGate=new Promise(resolve=>{resumeRefresh=resolve})
  const holdRefresh=async route=>{await refreshGate;await route.fallback()}
  const groupRead='**/rpc/list_group_activities'
  await assigned.page.route(groupRead,holdRefresh)
  let refreshFinished
  try{
   await Promise.all([
    assigned.page.waitForRequest(request=>request.url().endsWith('/rpc/list_group_activities')),
    assigned.page.clock.fastForward(60_000)
   ])
   assert.equal(await initialCard.evaluate(node=>node.isConnected),true,'pending refresh keeps the assigned activity card mounted')
   assert.equal(await assigned.page.locator('main.rj-page header button.rj-icon-button').isEnabled(),true,'background reads leave the refresh control steady')
   refreshFinished=assigned.page.waitForResponse(response=>response.url().endsWith('/rpc/list_group_activities')&&response.request().method()==='POST')
  }finally{resumeRefresh()}
  assert.ok((await refreshFinished).ok())
  await assigned.page.unroute(groupRead,holdRefresh)
  assert.equal(await initialCard.evaluate(node=>node.isConnected),true,'unchanged data keeps the same activity card')
  // A routine failed group read must not silently imply a complete queue or
  // let staff open stale assigned work. An explicit recheck restores links.
  const failRefresh=route=>route.fulfill({status:503,json:{message:'Synthetic group service interruption',code:'UNAVAILABLE'}})
  await assigned.page.route(groupRead,failRefresh)
  await assigned.page.clock.fastForward(60_000)
  await assigned.page.getByText('Last verified assignments shown. Refresh failed; recheck before opening work.').waitFor()
  assert.equal(await initialCard.evaluate(node=>node.isConnected),true,'transient failure retains the last verified activity card')
  const staleActivity=assigned.page.getByRole('link',{name:'View activity',exact:true}).first()
  assert.equal(await staleActivity.getAttribute('aria-disabled'),'true')
  assert.equal(await staleActivity.getAttribute('href'),'#')
  await assigned.page.unroute(groupRead,failRefresh)
  await assigned.page.locator('main.rj-page header button.rj-icon-button').click()
  await assigned.page.getByText('Last verified assignments shown. Refresh failed; recheck before opening work.').waitFor({state:'hidden'})
  assert.equal(await assigned.page.getByRole('link',{name:'View activity',exact:true}).first().getAttribute('href'),'/activity/'+activityId)
  // An authorization denial clears rather than retaining private data and
  // does not imply that no work remains.
  const denyRefresh=route=>route.fulfill({status:403,json:{message:'Synthetic access denied',code:'42501'}})
  await assigned.page.route(groupRead,denyRefresh)
  await assigned.page.clock.fastForward(60_000)
  await assigned.page.getByText('No verified assignment list is available. Refresh to check.').waitFor()
  assert.equal(await assignedHeading.count(),0)
  assert.equal(await assigned.page.getByText('You are caught up',{exact:true}).count(),0)
  await assigned.page.unroute(groupRead,denyRefresh)
  await assigned.page.locator('main.rj-page header button.rj-icon-button').click()
  await assignedHeading.waitFor()
  const assignedSidebar=assigned.page.locator('#desktop-navigation')
  const sidebarNode=await assignedSidebar.elementHandle()
  // The handoff overview reads the real, actor-scoped task workspace. Seed
  // one task assigned to this teacher and one to a different staff account.
  await inspect(`INSERT INTO public.tasks(organization_id,teacher_id,title,due_at) VALUES('${ids.org}','${extra}','Synthetic assigned handoff task',now()),('${ids.org}','${ids.owner}','Synthetic owner handoff task',now())`)
  await assignedSidebar.locator('[data-sidebar-route="/dashboard"]').click()
  await assigned.page.waitForSelector('[data-workspace-ready="/dashboard"]')
  const assignedHandoff=assigned.page.getByRole('region',{name:'Needs attention',exact:true})
  await assignedHandoff.getByText('1 pending on first assigned task page',{exact:true}).waitFor()
  assert.equal(await assignedHandoff.getByText('Synthetic owner handoff task',{exact:true}).count(),0,'other staff tasks remain outside the assigned overview')
  await assigned.page.waitForFunction(()=>!document.documentElement.hasAttribute('data-workspace-transition'))
  assert.equal(await sidebarNode.evaluate(node=>node.isConnected),true,'Home keeps the same sidebar mounted')
  await assignedSidebar.locator('[data-sidebar-route="/my-sessions"]').click()
  await assignedHeading.waitFor()
  await assigned.page.waitForFunction(()=>{
   const active=document.querySelector('#desktop-navigation [aria-current="page"]')
   const indicator=document.querySelector('#desktop-navigation .rj-sidebar-highlight')
   return !document.documentElement.hasAttribute('data-workspace-transition') &&
    active?.getAttribute('href')==='/my-sessions' && Math.abs(active.getBoundingClientRect().top-indicator.getBoundingClientRect().top)<1
  })
  assert.equal(await sidebarNode.evaluate(node=>node.isConnected),true,'My Sessions keeps the sidebar mounted while the highlight moves')
  await assigned.page.mouse.move(420,100)
  await assigned.page.waitForFunction(()=>document.querySelector('#desktop-navigation aside')?.offsetWidth===80)
  await assigned.page.getByRole('link',{name:'View activity',exact:true}).first().click();await assigned.page.getByRole('heading',{name:'Group activity',exact:true}).waitFor()
  // Wait for live authority, then choose a non-DST day; the current week may correctly use an agenda.
  await page.goto(base+'/schedule');await page.getByRole('heading',{name:'Calendar',exact:true}).waitFor();await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Schedule work'&&!b.disabled));await page.getByLabel('Go to date',{exact:true}).fill(activityDate);await page.getByLabel('Calendar view',{exact:true}).selectOption('day');await page.waitForFunction(()=>{const slot=document.querySelector('button[data-slot="18"]');return slot&&!slot.disabled});await page.locator('a[href="/activity/'+activityId+'"]').first().waitFor();assert.equal(await page.locator('a[href="/activity/'+activityId+'"]').count(),1,'one group calendar event')
  await page.getByLabel('Schedule focus',{exact:true}).selectOption('classes')
  await page.locator('a[href="/activity/'+activityId+'"]').waitFor()
  await page.getByLabel('Schedule focus',{exact:true}).selectOption('sessions')
  assert.equal(await page.locator('a[href="/activity/'+activityId+'"]').count(),0,'individual view excludes group events')
  await page.getByLabel('Schedule focus',{exact:true}).selectOption('classes')
  // Same-date/branch calendar refresh keeps the actual event node and open
  // detail panel while the verified group request is still pending.
  const groupEvent=page.locator('[data-calendar-event="'+activityId+'"]')
  const eventNode=await groupEvent.elementHandle()
  await groupEvent.click()
  const detail=page.locator('dialog.rj-calendar-details[open]')
  await detail.getByRole('link',{name:'Open full details'}).waitFor()
  const closeDetail=detail.getByRole('button',{name:'Close event details'})
  await closeDetail.focus()
  let releaseCalendar
  const calendarGate=new Promise(resolve=>{releaseCalendar=resolve})
  const holdCalendar=async route=>{await calendarGate;await route.fallback()}
  await page.route(groupRead,holdCalendar)
  await Promise.all([page.waitForRequest(request=>request.url().endsWith('/rpc/list_group_activities')),page.evaluate(()=>window.dispatchEvent(new Event('rejoyce:schedule-changed')))])
  assert.ok(await detail.isVisible())
  assert.equal(await eventNode.evaluate(node=>node.isConnected),true)
  assert.ok(await closeDetail.evaluate(el=>document.activeElement===el),'same-range refresh retains dialog focus')
  const calendarResponse=page.waitForResponse(response=>response.url().endsWith('/rpc/list_group_activities')&&response.ok())
  releaseCalendar();await (await calendarResponse).finished();await page.unroute(groupRead,holdCalendar)
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const calendarFail=route=>route.fulfill({status:503,json:{message:'Synthetic calendar service interruption',code:'UNAVAILABLE'}})
  await page.route(groupRead,calendarFail)
  await page.evaluate(()=>window.dispatchEvent(new Event('rejoyce:schedule-changed')))
  await detail.getByText('Last verified event. Recheck before opening details.').waitFor()
  assert.equal(await eventNode.evaluate(node=>node.isConnected),true)
  assert.equal(await detail.getByRole('link',{name:'Open full details'}).count(),0)
  assert.equal(await groupEvent.getAttribute('href'),'#')
  await page.unroute(groupRead,calendarFail)
  await detail.getByRole('button',{name:'Recheck event'}).click()
  await detail.getByRole('link',{name:'Open full details'}).waitFor()
  await closeDetail.click()
  // Hold only the old-scope read. Let the new date resolve first so that a
  // late response can be tested without unroute/fallback races.
  let releaseDate,heldDateRequest=null
  const dateGate=new Promise(resolve=>{releaseDate=resolve})
  const holdDate=async route=>{
   if(!heldDateRequest){heldDateRequest=route.request();await dateGate}
   await route.fallback()
  }
  await page.route(groupRead,holdDate)
  const [oldDateRequest]=await Promise.all([page.waitForRequest(request=>request.url().endsWith('/rpc/list_group_activities')),page.evaluate(()=>window.dispatchEvent(new Event('rejoyce:schedule-changed')))])
  const nextDate=new Date(Date.parse(activityDate+'T12:00:00Z')+86400000).toISOString().slice(0,10)
  const newDateResponse=page.waitForResponse(response=>response.url().endsWith('/rpc/list_group_activities')&&response.request()!==oldDateRequest&&response.ok())
  try{
   await page.getByLabel('Go to date',{exact:true}).fill(nextDate)
   await groupEvent.waitFor({state:'hidden'})
   await (await newDateResponse).finished()
  }finally{releaseDate()}
  const late=await oldDateRequest.response()
  if(late)await late.finished()
  await page.unroute(groupRead,holdDate)
  assert.equal(await groupEvent.count(),0,'late old-date response does not replace the new verified date')
  await page.getByLabel('Go to date',{exact:true}).fill(activityDate)
  await groupEvent.waitFor()
  console.log('Calendar and assigned work refresh checks passed: held data, stale navigation, recovery and late date isolation.')
  await page.screenshot({path:'work/class-activity-evidence/calendar-classes.png',fullPage:true})
  await page.getByLabel('Calendar view',{exact:true}).selectOption('day')
  await page.waitForFunction(()=>!document.querySelector('button[data-slot="18"]')?.disabled)
  const slot=page.locator('button[data-day="0"][data-slot="18"]');await slot.scrollIntoViewIfNeeded()
  const box=await slot.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2,box.y+box.height*2.5,{steps:6});await page.mouse.up()
  await page.waitForURL(/\/schedule\/(activities|aba)\?/)
  const draft=new URL(page.url());assert.equal(draft.searchParams.get('group'),'1');assert.equal(draft.searchParams.get('intent'),'activity');assert.equal(draft.searchParams.get('start'),activityDate+'T09:00');assert.equal(draft.searchParams.get('end'),activityDate+'T10:30')
  await page.getByRole('region',{name:'Group activity roster'}).waitFor()
  assert.equal(await page.locator('input[type=datetime-local]').last().inputValue(),activityDate+'T10:30','drag duration survives form load')
  // Service models change defaults only; saved clinical intent survives daycare vocabulary.
  const configure=async model=>{
   await page.goto(base+'/setup');const section=page.getByRole('region',{name:'Business service model',exact:true})
   await section.getByRole('combobox',{name:/^Service model/}).selectOption(model)
   await section.getByRole('button',{name:'Confirm service model',exact:true}).click()
   await section.getByRole('status').filter({hasText:'Service model saved.'}).waitFor()
  }
  await configure('daycare')
  await page.goto(base+'/schedule');await page.getByLabel('Schedule focus',{exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('#calendar-focus')?.value==='classes')
  assert.equal(await page.locator('#calendar-view').inputValue(),'auto')
  await page.goto(base+'/sessions');await page.waitForFunction(()=>document.querySelector('option[value="clinical"]')?.parentElement.value==='group')
  await configure('aba');await page.goto(base+'/sessions');await page.waitForFunction(()=>document.querySelector('option[value="clinical"]')?.parentElement.value==='clinical')
  await inspect(`UPDATE public.sessions SET scheduled_start='${activityDate}T20:00:00Z',scheduled_end='${activityDate}T21:00:00Z' WHERE id='${ids.session}'`); await inspect(`INSERT INTO public.sessions(id,organization_id,client_id,provider_id,session_type,workflow_intent,status,scheduled_start,scheduled_end) VALUES('80000000-0000-4000-8000-000000000001','${ids.org}','${ids.client}','${ids.staff}','direct_therapy','activity','scheduled','${activityDate}T21:00:00Z','${activityDate}T22:00:00Z')`)
  await configure('mixed');
  await page.getByRole('button',{name:"Use this device's timezone",exact:true}).click();assert.equal(await page.getByLabel('IANA scheduling timezone',{exact:true}).inputValue(),'Asia/Tokyo','device timezone is a suggestion, not a silent organization change');
  assert.equal((await inspect('SELECT timezone FROM rejoyce_security.scheduling_timezone_settings')).rows[0].timezone,'America/Chicago');
  for(const width of [320,375,768,1280]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Service model settings fit '+width)}
  await page.screenshot({path:'work/class-activity-evidence/service-model-settings.png',fullPage:true})
  await page.goto(base+'/sessions');await page.getByLabel('Scheduling workflow').waitFor();assert.equal(await page.getByLabel('Scheduling workflow').inputValue(),'')
  await page.goto(base+'/schedule');await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Schedule work'&&!b.disabled));await page.getByLabel('Go to date',{exact:true}).fill(activityDate);await page.getByLabel('Calendar view',{exact:true}).selectOption('day');await page.waitForFunction(()=>{const slot=document.querySelector('button[data-slot="18"]');return slot&&!slot.disabled})
  await page.locator('a[href="/sessions/'+ids.session+'"]').waitFor()
  await page.getByLabel('Schedule focus',{exact:true}).selectOption('sessions')
  assert.ok(await page.locator('a[href="/sessions/'+ids.session+'"]').getByText('ABA session',{exact:true}).isVisible(),'clinical intent is not translated by daycare vocabulary')
  assert.equal(await page.locator('a[href="/sessions/80000000-0000-4000-8000-000000000001"]').count(),0,'ABA excludes individual Activity')
  assert.equal(await page.locator('a[href="/activity/'+activityId+'"]').count(),0,'ABA excludes group Activity')
  await page.getByLabel('Schedule focus',{exact:true}).selectOption('activities')
  assert.equal(await page.locator('a[href="/sessions/'+ids.session+'"]').count(),0,'Activities excludes clinical intent')
  assert.equal(await page.locator('a[href="/sessions/80000000-0000-4000-8000-000000000001"]').count(),1)
  assert.equal(await page.locator('a[href="/activity/'+activityId+'"]').count(),1)
  for(const [choice,intent,group]of [['ABA session','clinical',null],['Individual Activity','activity',null],['Group Activity','activity','1']]){
   await page.goto(base+'/schedule');await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Schedule work'&&!b.disabled));await page.getByLabel('Go to date',{exact:true}).fill(activityDate);await page.getByLabel('Calendar view',{exact:true}).selectOption('day');await page.waitForFunction(()=>{const slot=document.querySelector('button[data-slot="18"]');return slot&&!slot.disabled})
   await page.getByRole('button',{name:'Schedule work',exact:true}).waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('button[data-slot="18"]')?.disabled)
   const time=page.locator('button[data-day="0"][data-slot="18"]');await time.scrollIntoViewIfNeeded();const rect=await time.boundingBox()
   await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);await page.mouse.down();await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height*2.5,{steps:6});await page.mouse.up()
   await page.getByRole('region',{name:'Choose scheduling type'}).getByRole('button',{name:choice,exact:true}).click();await page.waitForURL(/\/schedule\/(activities|aba)\?/)
   const query=new URL(page.url()).searchParams;assert.equal(query.get('intent'),intent);assert.equal(query.get('group'),group);assert.equal(query.get('start'),activityDate+'T09:00');assert.equal(query.get('end'),activityDate+'T10:30')
   const path=intent==='clinical'?'/schedule/aba':'/schedule/activities'
   assert.equal(new URL(page.url()).pathname,path)
   await page.locator('input[type=datetime-local]').last().waitFor()
   assert.equal(await page.locator('input[type=datetime-local]').last().inputValue(),activityDate+'T10:30')
   if(intent==='activity'){
    await page.getByLabel('Scheduling workflow').selectOption('individual')
    assert.equal(await page.getByLabel('Scheduling workflow').locator('option[value="clinical"]').count(),0)
    assert.equal(await page.locator('input[type=datetime-local]').last().inputValue(),activityDate+'T10:30')
   }else assert.equal(await page.getByLabel('Scheduling workflow').count(),0,'ABA uses only the clinical workflow')
  }
  fs.mkdirSync('work/class-activity-evidence',{recursive:true});await assigned.page.setViewportSize({width:375,height:900});await assigned.page.screenshot({path:'work/class-activity-evidence/assigned-group-mobile.png',fullPage:true})
  await page.goto(base+'/classes');await page.getByRole('button',{name:'Edit Preschool Blue',exact:true}).click();await page.getByLabel('Class name',{exact:true}).waitFor();await page.setViewportSize({width:1280,height:900});await page.screenshot({path:'work/class-activity-evidence/classes-desktop.png',fullPage:true})
  await page.goto(base+'/activity/'+activityId+'?edit=1');await page.getByRole('combobox',{name:/^Schedule status/}).selectOption('canceled');await page.getByRole('button',{name:'Save activity schedule',exact:true}).click();await page.getByRole('status').filter({hasText:'Activity schedule saved.'}).waitFor()
  await assigned.page.goto(base+'/my-sessions/history');await assigned.page.getByRole('heading',{name:'Canceled group activities',exact:true}).waitFor();await assigned.page.locator('a[href="/activity/'+activityId+'"]').waitFor()
  // A traveling device still schedules in Chicago, with an explicit repeated-time occurrence.
  await page.goto(base+'/sessions?intent=activity&start=2026-11-01T01:30&end=2026-11-01T02:30')
  await page.getByLabel(/^(Child|Client)$/).fill('Synthetic destination');await page.getByRole('button',{name:/^Synthetic destination/}).click()
  await page.getByLabel(/^Assigned /).fill('Synthetic staff');await page.getByRole('button',{name:/^Synthetic staff/}).click()
  await page.getByLabel('Activity type',{exact:true}).fill('Outdoor');await page.getByRole('button',{name:/^Outdoor play/}).click()
  const clockReview=page.getByRole('region',{name:'Schedule timezone review',exact:true})
  await clockReview.getByLabel('Start clock-change occurrence').selectOption('2026-11-01T07:30:00.000Z')
  await page.getByRole('button',{name:'Schedule Activity',exact:true}).click()
  await page.getByText('Activity scheduled. No clinical targets prepared; this is not recorded attendance.',{exact:true}).waitFor()
  const folded=await inspect("SELECT scheduled_start::text start FROM public.sessions WHERE scheduled_start='2026-11-01T07:30Z'");assert.equal(folded.rows.length,1,'selected later occurrence saved from Tokyo device')
  await page.goto(base+'/sessions?intent=activity&start=2026-03-08T02:30&end=2026-03-08T03:30')
  await page.getByRole('region',{name:'Schedule timezone review',exact:true}).getByText(/does not exist/).waitFor()
  assert.equal(await page.locator('input[type=datetime-local]').first().inputValue(),'2026-03-08T02:30','gap is never normalized by the device')
  await page.goto(base+'/sessions?intent=activity&start=2026-11-02T09:00&end=2026-11-02T10:00')
  await page.getByRole('region',{name:'Schedule timezone review',exact:true}).getByText(/America\/Chicago/).first().waitFor()
  const settingsPage=await ctx.newPage();await settingsPage.goto(base+'/setup')
  const settings=settingsPage.getByRole('region',{name:'Organization scheduling timezone',exact:true})
  await settings.getByLabel('IANA scheduling timezone',{exact:true}).fill('Asia/Tokyo')
  await settings.getByRole('button',{name:'Review timezone change',exact:true}).click()
  await settings.getByRole('button',{name:'Confirm scheduling timezone',exact:true}).click()
  await settings.getByText('Scheduling timezone saved. Existing booking instants were preserved.',{exact:true}).waitFor()
  await settingsPage.setViewportSize({width:320,height:900});assert.ok(await settingsPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'timezone settings fit mobile')
  await settingsPage.screenshot({path:'work/class-activity-evidence/timezone-settings-mobile.png',fullPage:true})
  await settingsPage.close()
  await page.evaluate(()=>window.dispatchEvent(new Event('rejoyce:scheduling-timezone-changed')))
  await page.getByText('Scheduling timezone changed. Reload this page and review times before saving.',{exact:false}).first().waitFor()
  assert.equal(await page.locator('input[type=datetime-local]').first().inputValue(),'2026-11-02T09:00','remote timezone change preserves draft wall time')
  assert.ok(await page.getByRole('button',{name:'Schedule Activity',exact:true}).isDisabled())
  await queue;assert.deepEqual(errors,[]);assert.ok(writes.includes('save_reviewed_schedule'));fs.writeFileSync('work/class-activity-evidence/results.json',JSON.stringify({passed:true,evidence,rosterSnapshot:true,secondaryStaffAccess:true,writes},null,2));console.log(JSON.stringify({passed:true,evidence,rosterSnapshot:true,secondaryStaffAccess:true}))
  await assigned.ctx.close();await ctx.close()
 }finally{await browser.close();await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
