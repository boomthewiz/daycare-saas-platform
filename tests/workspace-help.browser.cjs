/* eslint-disable @typescript-eslint/no-require-imports -- Signed-out synthetic read-only help verification. */
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'
assert.ok(['localhost','127.0.0.1'].includes(new URL(base).hostname))
const topics={
 setup:'Set up your workspace','business-preferences':'Business preferences','care-teams':'Staff branches and care teams',
 'roles-permissions':'Roles, invitations and access',people:'Find and manage people','child-profile':'Review a child profile',
 'clinical-client':'Prepare an authorized clinical client',activities:'Plan individual and group activities',
 'clinical-scheduling':'Schedule an authorized clinical session','clinical-session':'Review prepared session details',
 reporting:'Run and export operational reports','roster-import':'Import a roster and choose rows'
}
;(async()=>{
 const browser=await chromium.launch({...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),headless:true})
 try{
  const ctx=await browser.newContext({viewport:{width:320,height:820}})
  const writes=[],errors=[]
  await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url())
   if(url.origin!==base)return route.abort()
   if(url.pathname.startsWith('/api/')){writes.push(url.pathname);return route.abort()}
   return route.continue()
  })
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message))
  for(const [id,title] of Object.entries(topics)){
   await page.goto('about:blank')
   const response=await page.goto(base+'/resources/workspace-help#'+id)
   assert.equal(response.status(),200);assert.match(response.headers()['x-robots-tag']||'',/noindex/)
   const target=page.locator('#'+id);await target.getByRole('heading',{name:title,exact:true}).waitFor()
   await page.waitForFunction(id=>{const el=document.getElementById(id),box=el.getBoundingClientRect();return location.hash==='#'+id&&box.top<innerHeight&&box.bottom>0},id)
   assert.ok(await target.locator('ol li').count()>=3)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
  }
  await page.setViewportSize({width:1280,height:900})
  await page.goto(base+'/resources/workspace-help#people')
  const visual=page.getByRole('link',{name:'Roster import visual and steps'});assert.equal(await visual.getAttribute('href'),'/demo#tour-roster')
  for(const [path,id] of [['/demo','tour-daily'],['/demo','tour-roster'],['/demo','tour-care'],['/demo','classroom-handoff-walkthrough'],['/demo/aba','sample-session'],['/demo/aba','sample-report']]){
   await page.goto(base+path+'#'+id);await page.locator('#'+id).waitFor()
   assert.equal(new URL(page.url()).hash,'#'+id)
  }
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[])
  console.log('Workspace help browser passed 12 signed-out article targets and 6 exact visual anchors.')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
