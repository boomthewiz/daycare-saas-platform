/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic visual fixture; blocks business writes. */
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),fs=require('node:fs'),assert=require('node:assert/strict')
const base=process.env.TEST_BASE_URL||'http://localhost:3047',org='22222222-2222-4222-8222-222222222222',id='11111111-1111-4111-8111-111111111111',child='33333333-3333-4333-8333-333333333333'
const user={id,aud:'authenticated',role:'authenticated',email:'synthetic@example.invalid',app_metadata:{},user_metadata:{}}
const token=Buffer.from('{"alg":"HS256"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+36000})).toString('base64url')+'.synthetic'
const person={...user,organization_id:org,full_name:'Synthetic Owner',role:'owner',status:'active',created_at:new Date().toISOString()}
const client={id:child,organization_id:org,first_name:'Synthetic Child',last_name:null,preferred_name:null,status:'active',assigned_provider_id:id,client_locations:[],created_at:new Date().toISOString()}
const branch={id:'branch-one',organization_id:org,name:'Synthetic branch',active:true,sort_order:0}
const caps={userId:id,organizationId:org,clinical:true,clients:true,users:true,sessions:true,reports:true,reviews:true,billing:true,accessRequests:true,attendance:true,canWrite:true,owner:true,reportingTimezone:'America/Chicago',reportingToday:'2026-10-20'}
assert.ok(['127.0.0.1','localhost'].includes(new URL(base).hostname),'Visual fixture must use a local server')
const results=[],errors=[],blocked=[],unknown=[]
fs.mkdirSync('work/form-field-evidence',{recursive:true})
;(async()=>{const browser=await chromium.launch({...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{}),...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),headless:true});try{
 let themedChecklist=false;let denyCapabilities=false;let refreshGate=null,releaseRefresh,markWaiting,scheduled=false;const waitingNames=new Set()
 const ctx=await browser.newContext();await ctx.addInitScript(({user,token})=>window.top===window&&localStorage.setItem('sb-workflow-test-auth-token',JSON.stringify({access_token:token,refresh_token:'synthetic',expires_at:Math.floor(Date.now()/1000)+36000,token_type:'bearer',user})),{user,token})
 await ctx.route('**/*',async route=>{const req=route.request(),u=new URL(req.url()),name=u.pathname.split('/').pop(),single=(req.headers().accept||'').includes('vnd.pgrst.object');
 if(u.origin===base){if(u.pathname==='/api/session-policy')return route.fulfill({json:{enabled:false}});if(u.pathname==='/api/pin-status')return route.fulfill({json:{hasPin:true,resetRequired:false}});if(u.pathname.startsWith('/api/')){if(req.method()!=='GET')blocked.push(req.method()+' '+u.pathname);return route.fulfill({status:403,json:{error:'Writes blocked in synthetic visual fixture'}})}return route.continue()}
 if(u.origin!=='https://workflow-test.supabase.co')return route.abort()
 let data=[]
 if(u.pathname==='/auth/v1/user')data=user
 else if(u.pathname.includes('/rpc/')){
 if(name==='admin_daily_checklist')return route.fulfill({json:themedChecklist?{date:'2026-10-20',timezone:'America/Chicago',claimed:false,validForMs:null,attendance:{reviewedAt:null},tasks:{total:2,pending:1},meals:{planned:2,served:1,childServings:1,needsAttention:1}}:null})
 if(denyCapabilities&&name==='effective_capabilities')return route.fulfill({status:403,json:{message:'Synthetic identity not authorized'}})
 if(refreshGate&&['effective_capabilities','onboarding_progress','account_service_model'].includes(name)){waitingNames.add(name);if(waitingNames.size===3)markWaiting();await refreshGate}
 const values={owner_addon_catalog:{abaEnabled:false},clinical_program_access:{organizationId:org,userId:id,clientId:child,read:true,edit:true},scheduling_timezone:{organizationId:org,userId:id,timezone:'America/Chicago',version:1,canManage:true,canWrite:true,updatedAt:null,updatedBy:null},account_service_model:{organizationId:org,userId:id,model:'unconfirmed',version:0,canManage:true,canWrite:true,updatedAt:null,updatedBy:null},activity_class_context:{organizationId:org,userId:id,canEdit:true,canWrite:true,classes:[],children:[],staff:[],branches:[branch]},list_group_activities:{rows:[],hasMore:false},current_organization_id:org,effective_capabilities:caps,onboarding_progress:{can_clients:true,can_users:true,can_sessions:true,can_write:true,session_type:true,client:true,staff_ready:true,scheduled,branch:true,care:true,staff:[]},subscription_access:{managed:false,canWrite:true,canFinishSession:true},session_people_readiness:{missing_clients:false,missing_staff:false},session_context_v2:{organizationId:org,userId:id,choices:[],recent:[],tags:[]},search_session_choices:{rows:[],hasMore:false},care_context:{staff:[],groups:[],location_ids:[],member_ids:[],primary_id:null,version:null},attendance_activation:{branches:[],blockers:[],ready:false},attendance_context:{organizationId:org,userId:id,view:true,record:false,correct:false,reports:true,canWrite:true,timezone:'America/Chicago',branches:[branch],staff:[{id,name:'Synthetic Owner'}],scopes:[]},attendance_read:{asOf:new Date().toISOString(),timezone:'America/Chicago',page:0,hasMore:false,rows:[],children:[]},task_workspace:{organizationId:org,userId:id,date:'2026-10-20',timezone:'America/Chicago',manager:true,canWrite:true,rows:[],hasMore:false,staff:[]}}
 if(Object.hasOwn(values,name))data=values[name];else if(name.startsWith('can_'))data=true;else if(name==='is_frontline_staff')data=false;else{unknown.push(name);return route.fulfill({status:400,json:{message:'Unconfigured visual fixture: '+name}})}
 }else{if(req.method()!=='GET'){blocked.push(name);return route.fulfill({status:403,json:{message:'No business writes in visual fixture'}})}const tables={users:[person],clients:[client],sessions:[],organization_locations:[branch],session_types:[{id:'type-one',organization_id:org,name:'Ordinary activity',code:'activity',active:true,default_duration_minutes:30,sort_order:0}],organization_terminology:[],organizations:[{id:org,name:'Synthetic organization'}],user_permissions:[],client_locations:[],client_targets:[],client_behaviors:[],session_notes:[],target_categories:[]};data=tables[name]||[];if(single)data=data[0]||null}
 return route.fulfill({json:data})})
 const page=await ctx.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push({route:new URL(page.url()).pathname,error:e.message}))
 // The real provider timers must not unmount walkthrough/checklist DOM while RPCs wait.
 await page.clock.install();await page.goto(base+'/setup')
 await page.getByText('3 of 4 applicable milestones complete',{exact:true}).waitFor()
 await page.getByRole('button',{name:'Start walkthrough',exact:true}).click();await page.getByRole('button',{name:'Next',exact:true}).click()
 await page.getByRole('region',{name:'Page walkthrough',exact:true}).waitFor()
 await page.evaluate(()=>{window.refreshNodes={tour:document.querySelector('[aria-label="Page walkthrough"]'),list:document.querySelector('[aria-labelledby="setup-progress-title"] ol'),nav:document.querySelector('nav[aria-label="Main navigation"] a')};window.refreshNodes.tour.dataset.preserved='yes'})
 const waiting=new Promise(resolve=>{markWaiting=resolve});refreshGate=new Promise(resolve=>{releaseRefresh=resolve})
 await page.clock.fastForward(60000);await waiting
 assert.equal(await page.getByText('Checking setup progress…',{exact:true}).count(),0)
 assert.ok(await page.getByRole('region',{name:'Page walkthrough',exact:true}).isVisible())
 assert.ok(await page.evaluate(()=>Object.values(window.refreshNodes).every(node=>node.isConnected)),'refresh must preserve the open walkthrough, checklist and navigation')
 scheduled=true;refreshGate=null;releaseRefresh()
 await page.getByText('4 of 4 applicable milestones complete',{exact:true}).waitFor()
 assert.equal(await page.getByRole('region',{name:'Page walkthrough',exact:true}).getAttribute('data-preserved'),'yes')
 results.push({route:'/setup',state:'background refresh preserves walkthrough and applies changed readiness',passed:true})
 await page.getByRole('button',{name:'Pause',exact:true}).click();await page.clock.resume()
 await page.evaluate(()=>{window.verifiedModel=document.querySelector('[aria-label="Business service model"]')})
 const renewed=page.waitForResponse(r=>r.url().endsWith('/rpc/effective_capabilities'))
 await page.evaluate(()=>{const channel=new BroadcastChannel('sb-workflow-test-auth-token');channel.postMessage({event:'TOKEN_REFRESHED',session:JSON.parse(localStorage.getItem('sb-workflow-test-auth-token'))});channel.close()})
 await renewed;assert.ok(await page.evaluate(()=>window.verifiedModel.isConnected),'same-user token refresh preserves verified settings')
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:device-state',{detail:'locked'})))
 await page.waitForFunction(()=>!window.verifiedModel.isConnected)
 assert.equal(await page.getByRole('region',{name:'Business service model',exact:true}).getByRole('combobox').count(),0,'lock invalidates defaults')
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:device-state',{detail:'unlocked'})))
 await page.getByRole('region',{name:'Business service model',exact:true}).getByRole('combobox').waitFor()
 await page.evaluate(()=>{window.verifiedModel=document.querySelector('[aria-label="Business service model"]')})
 denyCapabilities=true
 await page.evaluate(()=>{const channel=new BroadcastChannel('sb-workflow-test-auth-token'),session=JSON.parse(localStorage.getItem('sb-workflow-test-auth-token'));session.user.id='99999999-9999-4999-8999-999999999999';channel.postMessage({event:'SIGNED_IN',session});channel.close()})
 await page.waitForFunction(()=>!window.verifiedModel.isConnected)
 assert.equal(await page.getByRole('region',{name:'Business service model',exact:true}).getByRole('combobox').count(),0,'identity changes discard old defaults')
 denyCapabilities=false
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('rejoyce:device-state',{detail:'unlocked'})))
 await page.getByRole('region',{name:'Business service model',exact:true}).getByRole('combobox').waitFor()
 results.push({route:'/setup',state:'same-user token renewal preserves settings; lock and identity changes invalidate them',passed:true})
 const routes=[['/sessions','input[placeholder*="Search sessions"]'],['/team-management','input[placeholder*="Search"]'],['/team-management/invite','input[type=email]'],['/team-management/'+id,'input.rj-input.opacity-70'],['/setup/roles/'+id,'input.rj-input.opacity-70'],['/clients/'+child,'input[placeholder*="Search"]'],['/reviews','input[type=search]']]
 for(const width of [320,375,640,768,1280])for(const [route,selector]of routes){await page.setViewportSize({width,height:900});await page.goto(base+route);await page.locator('[data-workspace-startup]:not([inert])').waitFor();if(route.startsWith('/clients/'))await page.getByRole('button',{name:/Targets/}).first().click();const input=page.locator(selector).first();await input.waitFor();
 // Capability verification can replace the field between locator resolution and measurement.
 const measured=await page.waitForFunction(selector=>{const el=document.querySelector(selector);if(!el?.isConnected)return null;const s=getComputedStyle(el),r=el.getBoundingClientRect();return s.paddingLeft&&r.width?{padding:s.paddingLeft,type:el.type,disabled:el.disabled,fieldWidth:r.width,appearance:s.appearance}:null},selector)
 const styles=await measured.jsonValue();assert.equal(styles.padding,'16px',route+' ordinary inset');
 assert.equal(await input.evaluate(el=>{const r=el.getBoundingClientRect(),padding=parseFloat(getComputedStyle(el).paddingLeft);return [...el.parentElement.querySelectorAll('svg')].filter(svg=>!svg.closest('button')).some(svg=>{const b=svg.getBoundingClientRect();return b.width>0&&b.height>0&&b.right>r.left+padding&&b.left<r.right&&b.bottom>r.top&&b.top<r.bottom})}),false,route+' text region must be free of decorative overlays');
 if(route==='/sessions'){
  const dates=page.locator('input[type=datetime-local]');assert.equal(await dates.count(),2)
  for(const date of await dates.all()){assert.equal(await date.evaluate(el=>getComputedStyle(el).paddingLeft),'16px');await date.fill('2026-10-21T10:00');assert.equal(await date.inputValue(),'2026-10-21T10:00')}
  const status=page.locator('select').filter({has:page.locator('option[value=all]')}).last();await status.selectOption('scheduled');assert.equal(await status.inputValue(),'scheduled');await status.selectOption('all')
 }
 const empty=await input.inputValue();if(!styles.disabled){await input.fill('Synthetic long field value for layout verification');assert.equal(await input.inputValue(),'Synthetic long field value for layout verification');await input.fill(empty)}
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);if(overflow)console.log('overflow elements',await page.locator('main').evaluate(el=>[...el.querySelectorAll('*')].filter(x=>x.getBoundingClientRect().right>innerWidth+2&&getComputedStyle(x).position!=='absolute').slice(-10).map(x=>({tag:x.tagName,class:x.className,text:x.textContent.slice(0,65),right:x.getBoundingClientRect().right}))));results.push({route,width,state:styles.disabled?'disabled populated':'empty and populated',...styles,overflow});
 if(width===375||width===1280)await page.screenshot({path:'work/form-field-evidence/'+route.replace(/\W/g,'_')+'-'+width+'.png',fullPage:true});console.log('checked',route,width,'overflow',overflow)
 }
 // New schedule routes keep creation collapsed until requested; closing preserves the draft.
 for(const [route,intent,heading] of [['/schedule/activities','activity','Schedule an Activity'],['/schedule/aba','clinical','Schedule an ABA session']]){
  for(const width of [320,390,768,1280]){
   await page.setViewportSize({width,height:900});await page.emulateMedia({reducedMotion:width===320?'reduce':'no-preference'})
   await page.goto(base+route);await page.locator('[data-workspace-startup]:not([inert])').waitFor()
   const toggle=page.getByRole('button',{name:'Quick create',exact:true}),panel=page.locator('#create-session')
   await toggle.waitFor();assert.equal(await toggle.getAttribute('aria-expanded'),'false');assert.equal(await panel.isVisible(),false)
   await toggle.press('Enter');await panel.waitFor()
   const title=panel.getByRole('heading',{name:heading,exact:true})
   await page.waitForFunction(()=>document.activeElement?.id==='create-session-title')
   const animation=await panel.evaluate(el=>getComputedStyle(el).animationName)
   assert.equal(animation==='none',width===320,'panel animation respects reduced motion')
   const date=panel.locator('input[type=datetime-local]').first()
   await date.fill('2026-10-21T10:00');assert.equal(await date.inputValue(),'2026-10-21T10:00')
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Expanded panel fits '+width)
   await panel.getByRole('button',{name:'Close quick-create'}).click();await panel.waitFor({state:'hidden'})
   await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Quick create')
   await toggle.click();await title.waitFor();assert.equal(await date.inputValue(),'2026-10-21T10:00','closing preserves every entered date')
   const filter=page.getByRole('button',{name:'Filters',exact:true})
   assert.equal(await filter.getAttribute('aria-expanded'),'false');await filter.click()
   const search=page.getByRole('searchbox',{name:'Search schedule',exact:true})
   await search.fill('Synthetic');const active=page.getByRole('button',{name:'Filters (1)',exact:true});await active.click()
   assert.equal(await search.isVisible(),false)
   await active.click();assert.equal(await search.inputValue(),'Synthetic')
   await page.getByRole('button',{name:'Clear filters',exact:true}).click();assert.equal(await search.inputValue(),'')
   results.push({route,width,state:'quick-create focus, draft retention, responsive disclosure and filters',passed:true})
  }
  await page.goto(base+route+'?intent='+intent+'&start=2026-10-21T10:00&end=2026-10-21T11:00&timezone=America%2FChicago&focus=schedule-form')
  const panel=page.locator('#create-session');await panel.waitFor()
  const dates=panel.locator('input[type=datetime-local]');assert.equal(await dates.first().inputValue(),'2026-10-21T10:00');assert.equal(await dates.last().inputValue(),'2026-10-21T11:00')
  await page.waitForFunction(()=>document.activeElement?.id==='create-session-title')
  await panel.getByRole('button',{name:'Close quick-create'}).click()
  await page.evaluate(()=>window.dispatchEvent(new Event('rejoyce:repeat-deep-focus')))
  await panel.waitFor();await page.waitForFunction(()=>document.activeElement?.id==='create-session-title')
  assert.equal(await dates.first().inputValue(),'2026-10-21T10:00','repeat route focus reopens draft')
 }
 await page.emulateMedia({reducedMotion:'no-preference'})
 // Contextual hints are non-interactive tooltips, not form actions.
 // Exercise the header picker and both authenticated routes at 320px.
 await page.setViewportSize({width:320,height:700})
 const help=async (name,copy,openWithKeyboard=false)=>{
  const button=page.getByRole('button',{name,exact:true});await button.waitFor()
  const id=await button.getAttribute('aria-describedby')
  assert.ok(id,'help trigger references accessible description')
  const panel=page.getByRole('tooltip')
  assert.equal(await panel.count(),0,'help is not visible by default')
  if(openWithKeyboard)await button.focus();else await button.hover()
  await panel.waitFor()
  assert.ok((await panel.innerText()).includes(copy),name+' shows concise intended hint')
  assert.equal(await panel.getAttribute('id'),id)
  assert.ok(await panel.evaluate(el=>el.getBoundingClientRect().left>=0&&el.getBoundingClientRect().right<=innerWidth&&el.getBoundingClientRect().top>=0&&el.getBoundingClientRect().bottom<=innerHeight),'help fits a 320px viewport')
  await button.press('Escape');await panel.waitFor({state:'hidden'})
  assert.ok(await button.evaluate(el=>el===document.activeElement),'Escape preserves trigger focus')
  await page.mouse.move(1,1)
 }
 await page.goto(base+'/dashboard')
 const branchPicker=page.locator('summary[aria-label^="Switch branch:"]')
 await page.locator('summary[aria-label="Switch branch: All branches"]').waitFor()
 await branchPicker.click()
 await help('What does switching branches do?','Filters views only; no moves, access or billing changes.',true)
 assert.ok(await branchPicker.evaluate(el=>el.parentElement.open),'Escape closes help before closing the picker')
 await page.getByRole('button',{name:'Synthetic branch',exact:true}).click()
 assert.equal(await branchPicker.getAttribute('aria-label'),'Switch branch: Synthetic branch')
 await page.goto(base+'/attendance')
 await help('What do attendance statuses mean?','Open: no checkout.')
 assert.equal(await page.getByRole('checkbox',{name:'All open visits, including older dates'}).isChecked(),true,'help does not change the filter')
 await page.getByText('Administer attendance branch access',{exact:true}).click()
 await help('How does attendance branch access work?','Staff also need attendance permissions.')
 await page.goto(base+'/reports')
 await help('What does the CSV export include?','This filtered page only, up to 100 rows.')
 await page.getByText('Scheduled activity, not attendance',{exact:true}).waitFor()
 const csvHelp=page.getByRole('button',{name:'What does the CSV export include?',exact:true})
 await csvHelp.click()
 await page.getByRole('tooltip').waitFor()
 await page.getByRole('heading',{level:1,name:'Reports',exact:true}).click()
 await page.getByRole('tooltip').waitFor({state:'hidden'})
 results.push({route:'contextual help',width:320,state:'verified hover, keyboard, dismissal, narrow fit and no form action',passed:true})
 // Test actual page-specific tooltip triggers across navigation and responsive sizes.
 for(const [route,name,copy,width] of [
  ['/setup/preferences','About business preferences','Reusable options for clients, goals and sessions.',1280],
  ['/setup/appearance','About portal appearance','Personal colors and shared vocabulary.',390],
  ['/team-management','About People','Child profiles and staff accounts.',390],
  ['/team-management/import','About people imports','Map columns and preview before confirming.',1280],
  ['/team-management/invite','About invitations','Secure invitation to finish login setup.',390],
  ['/setup/care-teams','About staff care groups','Staff selection shortcuts.',1280],
  ['/setup/roles','About care-team accounts','Frontline care and assigned session documentation.',390],
  ['/profile','About password sign-in','Backup when email codes are unavailable.',1280]
 ]){
  await page.setViewportSize({width,height:800}); await page.goto(base+route)
  await page.locator('[data-workspace-startup]:not([inert])').waitFor()
  await help(name,copy,width===1280)
  if(route==='/setup/preferences'||route==='/team-management'){
   await page.getByRole('button',{name,exact:true}).hover()
   await page.getByRole('tooltip').waitFor()
   await page.screenshot({path:'work/form-field-evidence/tooltip-'+(width===1280?'desktop':'mobile')+'.png'})
   await page.keyboard.press('Escape')
  }
  results.push({route,width,state:'contextual tooltip real entry point',passed:true})
 }
 // Standalone learning controls preserve native keyboard and direct article semantics.
 await page.setViewportSize({width:320,height:850}); await page.goto(base+'/team-management')
 await page.locator('[data-workspace-startup]:not([inert])').waitFor()
 const notNow=page.getByRole('button',{name:'Not now',exact:true});await notNow.waitFor()
 const written=page.locator('summary').filter({hasText:'Written page help'})
 const buttonLook=el=>{const style=getComputedStyle(el);return el.classList.contains('rj-button-action')&&style.textDecorationLine==='none'&&parseFloat(style.borderTopLeftRadius)>=20&&el.getBoundingClientRect().height>=40}
 assert.ok(await notNow.evaluate(buttonLook));assert.ok(await written.evaluate(buttonLook))
 await written.focus();await written.press('Enter')
 assert.ok(await written.locator('..').evaluate(el=>el.open),'keyboard opens native disclosure')
 const articleLink=page.getByRole('link',{name:'Read people guide (opens in a new tab)',exact:true})
 await articleLink.waitFor();assert.equal(await articleLink.getAttribute('href'),'/resources/workspace-help#people')
 const [articleTab]=await Promise.all([page.waitForEvent('popup'),articleLink.click()])
 await articleTab.getByRole('heading',{name:'Find and manage people',exact:true}).waitFor()
 assert.equal(new URL(articleTab.url()).hash,'#people')
 await articleTab.close()
 await page.screenshot({path:'work/form-field-evidence/written-help-mobile.png'})
 await written.press('Enter');assert.equal(await written.locator('..').evaluate(el=>el.open),false)
 await notNow.click();await page.getByText('Page help is available whenever you need it.',{exact:true}).waitFor()
 assert.equal(await page.getByRole('button',{name:'Replay walkthrough',exact:true}).count(),1)
 await page.setViewportSize({width:1280,height:900});await page.goto(base+'/setup/preferences')
 const gettingStarted=page.locator('summary').filter({hasText:'Getting started:'})
 await gettingStarted.waitFor();assert.ok(await gettingStarted.evaluate(buttonLook));await gettingStarted.click()
 const fullGuide=page.getByRole('link',{name:'Read the full guide (opens in a new tab)',exact:true})
 assert.equal(await fullGuide.getAttribute('href'),'/resources/workspace-help#business-preferences')
 await fullGuide.scrollIntoViewIfNeeded();await page.screenshot({path:'work/form-field-evidence/written-help-desktop.png'})
 await gettingStarted.click()
 person.profile_appearance={theme:'midnight',accent:'default'}
 await page.setViewportSize({width:390,height:850});await page.goto(base+'/team-management')
 await page.locator('.rj-portal[data-portal-theme="midnight"]').waitFor()
 await written.waitFor();assert.ok(await written.evaluate(buttonLook))
 assert.ok(await written.evaluate(el=>{
  const style=getComputedStyle(el);const lum=color=>color.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number).map(v=>v/255<=.04045?v/255/12.92:((v/255+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)
  const a=lum(style.color),b=lum(style.backgroundColor);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5
 }),'dark palette action has readable contrast')
 // Theme foreground and background must change together, including the first
 // rendered frame. On hydration a background-color transition previously
 // mixed dark foreground/background with the old light palette (and vice versa).
 const paletteFrames=await written.evaluate(async el=>{
  const portal=el.closest('.rj-portal')
  const original={theme:portal.dataset.portalTheme,tone:portal.dataset.portalTone}
  const lum=color=>color.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number).map(v=>v/255<=.04045?v/255/12.92:((v/255+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)
  const read=()=>{
   const {color,backgroundColor}=getComputedStyle(el),a=lum(color),b=lum(backgroundColor)
   return {color,backgroundColor,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}
  }
  const samples=[read()]
  try{
   for(const [theme,tone] of [['rejoyce','light'],['midnight','dark']]){
    portal.dataset.portalTheme=theme;portal.dataset.portalTone=tone
    samples.push(read())
    for(let frame=0;frame<4;frame++){await new Promise(resolve=>requestAnimationFrame(resolve));samples.push(read())}
   }
  }finally{portal.dataset.portalTheme=original.theme;portal.dataset.portalTone=original.tone}
  return samples
 })
 assert.ok(paletteFrames.every(frame=>frame.ratio>=4.5),'action contrast remains readable during both theme changes: '+JSON.stringify(paletteFrames))
 delete person.profile_appearance
 results.push({route:'page help',state:'native disclosure, quiet action styling, direct article, mobile and desktop',passed:true})
 // Verify the real signed-in checklist and profile entry against persisted appearance.
 themedChecklist=true
 await page.emulateMedia({reducedMotion:'reduce'})
 for(const [theme,accent,width] of [['rejoyce','default',1280],['ocean','default',390],['lavender','default',320],['midnight','default',1280],['rejoyce-dark','sky',390]]){
  person.profile_appearance={theme,accent}
  await page.setViewportSize({width,height:700});await page.goto(base+'/dashboard')
  await page.locator('[data-workspace-startup]:not([inert])').waitFor()
  await page.locator('.rj-portal[data-portal-theme="'+theme+'"][data-portal-accent="'+accent+'"]').waitFor()
  const shortcut=page.getByRole('button',{name:'Today’s checklist',exact:true})
  await shortcut.waitFor()
  const summary=page.locator('summary[aria-label="Profile"]')
  await summary.click()
  const entry=summary.locator('..').getByRole('button',{name:'Today’s checklist',exact:true})
  await entry.waitFor()
  assert.ok(await entry.evaluate(el=>{
   const read=(property,token)=>{const probe=document.createElement('span');probe.style[property]='var('+token+')';el.append(probe);const actual=getComputedStyle(probe)[property];probe.remove();return actual}
   return getComputedStyle(el).backgroundColor===read('backgroundColor','--rj-teal-50')&&getComputedStyle(el.parentElement).backgroundColor==='rgba(0, 0, 0, 0)'&&getComputedStyle(el.parentElement).backgroundImage.includes(read('backgroundImage','--workspace-glass'))&&getComputedStyle(el.parentElement).backdropFilter===read('backdropFilter','--workspace-glass-filter')
  }),theme+' profile entry and menu match')
  await entry.click()
  const panel=page.getByRole('dialog',{name:'Today’s checklist'})
  await panel.getByText('Review today’s attendance',{exact:true}).waitFor()
  await panel.getByText('Review today’s meals',{exact:true}).waitFor()
  assert.ok(await panel.evaluate(el=>{
   const read=(property,token)=>{const probe=document.createElement('span');probe.style[property]='var('+token+')';el.append(probe);const value=getComputedStyle(probe)[property];probe.remove();return value}
   const body=getComputedStyle(el),header=el.querySelector('header'),card=el.querySelector('li'),footer=el.querySelector('footer'),secondary=el.querySelector('.rj-button-secondary'),close=el.querySelector('[aria-label="Close checklist"]')
   const comparison=document.createElement('div');comparison.className='rj-workspace-wash';el.append(comparison)
   const gradient=getComputedStyle(comparison).backgroundImage;comparison.remove()
   const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d')
   const rgb=color=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].slice(0,3)}
   const linear=v=>v/255<=.04045?v/255/12.92:((v/255+.055)/1.055)**2.4
   const lum=color=>color.map(linear).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)
   const contrast=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
   const surface=rgb(read('color','--rj-surface')),mint=rgb(read('color','--rj-mint-50')),primary=rgb(body.color),secondaryText=rgb(getComputedStyle(header.querySelector('button[aria-label$="checklist timezone"]')).color)
   // Composite the real two glass layers over black/white (worst-case backing).
   const endpoints=[.72,.60].flatMap((alpha,i)=>[0,255].map(back=>surface.map((v,j)=>alpha*(i?surface:mint)[j]+(1-alpha)*(.75*v+.25*back))))
   const readable=endpoints.every(bg=>contrast(primary,bg)>=4.5&&contrast(secondaryText,bg)>=4.5)
   return body.backgroundColor==='rgba(0, 0, 0, 0)'&&body.backgroundImage.includes(read('backgroundImage','--workspace-glass'))&&body.backdropFilter===read('backdropFilter','--workspace-glass-filter')&&readable&&body.color===read('color','--rj-text-primary')&&getComputedStyle(header).backgroundImage===gradient&&getComputedStyle(card).backgroundColor===read('backgroundColor','--rj-surface-muted')&&getComputedStyle(footer).borderTopColor===read('borderTopColor','--rj-border')&&getComputedStyle(secondary).backgroundColor===read('backgroundColor','--rj-teal-50')&&getComputedStyle(close).backgroundColor===read('backgroundColor','--rj-surface')&&el.getBoundingClientRect().left>=0&&el.getBoundingClientRect().right<=innerWidth&&body.animationName==='none'
  }),theme+' checklist uses portal glass, readable text, viewport fit and reduced motion')
  if(theme==='midnight'||theme==='rejoyce-dark'){
   const trigger=panel.getByRole('button',{name:'About today’s checklist',exact:true})
   await trigger.focus();const tip=page.getByRole('tooltip');await tip.waitFor()
   assert.equal(await tip.innerText(),'Reopen from Profile.')
   assert.ok(await tip.evaluate(el=>{const style=getComputedStyle(el);const read=color=>color.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number).map(v=>v/255<=.04045?v/255/12.92:((v/255+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);const a=read(style.color),b=read(style.backgroundColor);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5}))
   await page.keyboard.press('Escape');await tip.waitFor({state:'hidden'})
   assert.ok(await panel.isVisible(),'First Escape dismisses tooltip only')
  }
  await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'})
  await page.waitForFunction(()=>document.activeElement===document.querySelector('summary[aria-label="Profile"]'))
  assert.ok(await summary.evaluate(el=>document.activeElement===el),'Profile focus restored')
  await shortcut.click();await panel.waitFor();await panel.getByRole('button',{name:'Close',exact:true}).click();await panel.waitFor({state:'hidden'})
  await page.waitForFunction(()=>document.activeElement===document.querySelector('button[aria-label="Today’s checklist"]'))
  assert.ok(await shortcut.evaluate(el=>document.activeElement===el),'Shortcut focus restored')
  results.push({route:'/dashboard',theme,accent,width,state:'checklist uses selected palette, frosted glass and accessible focus',passed:true})
 }
 // Shared navigation/overlay motion on real workspace routes. No cloned old
 // page, no artificial loading curtain, and no repeated animation on reads.
 for(const [width,reduced,theme] of [[320,false,'midnight'],[390,false,'rejoyce'],[768,true,'lavender'],[1280,false,'rejoyce']]){
  themedChecklist=true;person.profile_appearance={theme,accent:'default'}
  await page.setViewportSize({width,height:740});await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'})
  await page.goto(base+'/dashboard')
  await page.locator('[data-workspace-startup]:not([inert])').waitFor()
  await page.locator('[data-workspace-ready="/dashboard"]').waitFor()
  const root=page.locator('.rj-portal[data-portal-theme="'+theme+'"]')
  await root.waitFor()
  const branch=page.locator('summary[aria-label^="Switch branch:"]')
  await branch.press('Enter')
  const branchPopup=branch.locator('..').locator('[data-rj-popover]')
  await branchPopup.getByRole('button',{name:'Synthetic branch',exact:true}).waitFor()
  assert.equal(await branchPopup.evaluate(el=>getComputedStyle(el).animationName),reduced?'none':'rj-popover-enter')
  assert.ok(await branchPopup.evaluate(el=>{const style=getComputedStyle(el),r=el.getBoundingClientRect();return style.backdropFilter.includes('blur')&&style.backgroundImage!=='none'&&r.left>=0&&r.right<=innerWidth}),'selected theme glass branch popup fits '+width)
  await page.keyboard.press('Escape');await branchPopup.waitFor({state:'hidden'})
  assert.ok(await branch.evaluate(el=>el===document.activeElement),'branch focus returned')
  const profileButton=page.locator('summary[aria-label="Profile"]')
  await profileButton.click()
  const profilePopup=profileButton.locator('..').locator('[data-rj-popover]')
  const checklistEntry=profilePopup.getByRole('button',{name:'Today’s checklist',exact:true})
  await checklistEntry.waitFor()
  assert.equal(await profilePopup.evaluate(el=>getComputedStyle(el).animationName),reduced?'none':'rj-popover-enter')
  await checklistEntry.click()
  const checklist=page.getByRole('dialog',{name:'Today’s checklist'})
  await checklist.getByText('Review today’s attendance',{exact:true}).waitFor()
  const nativeMotion=(el,reduced)=>{const style=getComputedStyle(el);return reduced?style.animationName==='none'&&!style.transitionProperty.includes('opacity'):style.animationName==='rj-native-popup-enter'||(style.transitionProperty.includes('opacity')&&style.transitionProperty.includes('translate')&&parseFloat(style.transitionDuration)>0)}
  assert.ok(await checklist.evaluate(nativeMotion,reduced),'native checklist motion follows preference')
  await page.keyboard.press('Escape');await checklist.waitFor({state:'hidden'})
  await page.waitForFunction(()=>document.activeElement===document.querySelector('summary[aria-label="Profile"]'))
  const samples=await page.evaluateHandle(()=>{
   const main=document.querySelector('[data-workspace-content]'),seen=[]
   const observer=new MutationObserver(()=>{if(main.hasAttribute('data-workspace-enter'))seen.push(getComputedStyle(main).animationName)})
   observer.observe(main,{attributes:true,attributeFilter:['data-workspace-enter']})
   return {main,seen,observer}
  })
  const waitMotion=()=>page.waitForFunction(()=>!document.documentElement.hasAttribute('data-workspace-transition'))
  await page.getByRole('link',{name:'View Tasks',exact:true}).click()
  await page.waitForURL('**/tasks');await page.locator('[data-workspace-ready="/tasks"]').waitFor();await waitMotion()
  const firstCount=await samples.evaluate(s=>s.seen.length)
  assert.equal(firstCount,reduced?0:1,'internal action route animation at '+width)
  assert.ok(await samples.evaluate(s=>s.main===document.querySelector('[data-workspace-content]')&&s.main.isConnected&&getComputedStyle(s.main).viewTransitionName==='none'),'same ordinary workspace node remains mounted')
  await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('rejoyce:task-workspace-refresh'))})
  await page.waitForTimeout(350)
  assert.equal(await samples.evaluate(s=>s.seen.length),firstCount,'identical background read does not animate')
  if(width<640){
   const trigger=page.getByRole('button',{name:'Open navigation menu',exact:true})
   await trigger.press('Enter')
   const drawer=page.getByRole('dialog',{name:'Navigation menu'})
   await drawer.waitFor()
   assert.ok(await drawer.evaluate(nativeMotion,false),'native drawer glides into view')
   await page.keyboard.press('Escape');await drawer.waitFor({state:'hidden'})
   await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Open navigation menu')
   await trigger.click()
   await drawer.locator('[data-sidebar-route="/dashboard"]').click()
   await page.waitForURL('**/dashboard');await page.locator('[data-workspace-ready="/dashboard"]').waitFor()
   await drawer.waitFor({state:'hidden'});await waitMotion()
   assert.equal(await samples.evaluate(s=>s.seen.length),firstCount+1,'mobile drawer route enters once')
  }else{
   await profileButton.click();await profilePopup.getByRole('link',{name:'My profile',exact:true}).click()
   await page.waitForURL('**/profile');await page.locator('main[data-workspace-route="/profile"]').waitFor();await waitMotion()
   assert.equal(await samples.evaluate(s=>s.seen.length),firstCount+(reduced?0:1),'profile route enters once')
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'workspace fits '+width)
  await samples.evaluate(s=>s.observer.disconnect());await samples.dispose()
  results.push({route:'workspace motion',width,state:'real link and drawer routes, popovers, focus, selected theme and stable reads',passed:true})
 }
 themedChecklist=false;delete person.profile_appearance
 await page.emulateMedia({reducedMotion:'no-preference'})
 // Broad default-state rendering inventory. Dynamic record workflows need richer fixtures.
 const inventory=['/','/login','/staff-login','/set-pin','/onboarding','/onboarding-owner','/request-access','/children','/teachers','/dashboard','/attendance','/tasks','/my-sessions','/my-sessions/history','/team-management/import','/team-management/care-setup','/clients','/setup','/setup/preferences','/setup/appearance','/setup/care-teams','/setup/roles','/operations','/reports','/profile','/billing','/access-requests']
 await page.setViewportSize({width:375,height:900})
 for(const route of inventory){await page.goto(base+route);await page.waitForTimeout(200);const headings=await page.locator('h1').allTextContents();const fields=await page.locator('input:visible,textarea:visible,select:visible').count();const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);results.push({route,width:375,state:'default rendering smoke only',destination:new URL(page.url()).pathname,headings,fields,overflow});console.log('smoke',route,'overflow',overflow,headings.join(';'))}
 // Render shared primitives with the real production CSS, without business actions.
 await page.evaluate(()=>{const node=document.createElement('section');node.dataset.feedbackFixture='true';node.style.cssText='position:fixed;z-index:10000;inset:20px auto auto 20px;background:white;padding:20px;display:flex;gap:12px;flex-wrap:wrap';node.innerHTML='<button type="button" class="rj-button rj-button-primary">Feedback sample</button><button type="button" disabled class="rj-button rj-button-primary">Disabled sample</button><a href="#" class="rj-card rj-card-interactive" style="padding:16px">Card sample</a>';(document.querySelector('.rj-portal')||document.body).append(node)})
 const sample=page.getByRole('button',{name:'Feedback sample',exact:true}),disabled=page.getByRole('button',{name:'Disabled sample',exact:true})
 await page.emulateMedia({reducedMotion:'no-preference'});await sample.hover();await page.mouse.down();await page.waitForTimeout(160)
 assert.notEqual(await sample.evaluate(el=>getComputedStyle(el).transform),'none','enabled shared button has press feedback')
 await page.mouse.move(1,1);await page.mouse.up();await disabled.hover();await page.mouse.down();await page.waitForTimeout(160)
 assert.equal(await disabled.evaluate(el=>getComputedStyle(el).transform),'none','disabled button does not animate as enabled')
 await page.mouse.move(1,1);await page.mouse.up();await page.emulateMedia({reducedMotion:'reduce'});await sample.hover();await page.mouse.down();await page.waitForTimeout(30)
 assert.equal(await sample.evaluate(el=>getComputedStyle(el).transform),'none','reduced motion removes press movement')
 await page.mouse.move(1,1);await page.mouse.up();await sample.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab')
 assert.ok(await sample.evaluate(el=>el.matches(':focus-visible')&&parseFloat(getComputedStyle(el).outlineWidth)>=3),'keyboard focus remains visible with reduced motion')
 const color=await sample.evaluate(el=>getComputedStyle(el).backgroundColor)
 assert.ok(color.length>0)
 await page.evaluate(()=>document.querySelector('[data-feedback-fixture]').remove());await page.emulateMedia({reducedMotion:'no-preference'})
 results.push({route:'shared UI primitives',state:'press, disabled, reduced-motion and keyboard focus feedback',passed:true})
 assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);assert.deepEqual(unknown,[]);assert.ok(results.filter(row=>row.state!=='default rendering smoke only').every(row=>!row.overflow),'Affected routes must fit each viewport')
 }finally{fs.writeFileSync('work/form-field-evidence/results.json',JSON.stringify({results,errors,blocked,unknown:[...new Set(unknown)]},null,2));await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})
