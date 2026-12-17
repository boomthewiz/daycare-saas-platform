/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic browser fixture. */
const {chromium}=require('playwright'), assert=require('node:assert/strict')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'

async function main(){
 const browser=await chromium.launch({headless:true,...(process.env.TEST_CHROMIUM_EXECUTABLE?{executablePath:process.env.TEST_CHROMIUM_EXECUTABLE}:{})})
 const api=process.env.TEST_SUPABASE_ORIGIN||'https://workflow-test.supabase.co'
 const storageKey='sb-'+new URL(api).hostname.split('.')[0]+'-auth-token'
 const expires=Math.floor(Date.now()/1000)+36000
 const owner={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'owner@example.invalid',app_metadata:{},user_metadata:{}}
 const org='22222222-2222-4222-8222-222222222222'
 const token=Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:owner.id,session_id:'33333333-3333-4333-8333-333333333333',exp:expires})).toString('base64url')+'.synthetic'
 try {
  const ctx=await browser.newContext()
  let addonEnabled=false, addonChecks=0, catalogFails=false
  let tier='free', isOwner=true, ownerChecks=0, attempts=0, canWrite=true
  const selections=[]
  await ctx.addInitScript(({owner,token,expires,storageKey})=>localStorage.setItem(storageKey,JSON.stringify({access_token:token,refresh_token:'synthetic',expires_at:expires,token_type:'bearer',user:owner})),{owner,token,expires,storageKey})
  await ctx.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url()),name=url.pathname.split('/').pop()
   if(url.origin===new URL(base).origin){
    if(url.pathname==='/api/session-policy')return route.fulfill({json:{enabled:true}})
    if(url.pathname==='/api/device-session')return route.fulfill({json:{state:'unlocked',serverNow:new Date().toISOString(),unlockedUntil:new Date(Date.now()+3600000).toISOString(),fullAuthUntil:new Date(Date.now()+3600000).toISOString(),pinRequiredBy:new Date(Date.now()+86400000).toISOString()}})
    if(url.pathname==='/api/pin-status')return route.fulfill({json:{hasPin:true,resetRequired:false}})
    if(/create-subscription|webhook|invite-user/.test(url.pathname))attempts++
    return route.continue()
   }
   if(url.origin!==api)return route.abort()
   if(url.pathname==='/auth/v1/user')return route.fulfill({json:owner})
   const role=isOwner?'owner':'admin'
   if(url.pathname==='/rest/v1/users'){
    const user={...owner,organization_id:org,role,status:'active',full_name:'Synthetic User'}
    return route.fulfill({json:req.headers().accept?.includes('vnd.pgrst.object')?user:[user]})
   }
   if(name==='current_organization_id')return route.fulfill({json:org})
   if(name==='is_organization_owner'){ownerChecks++;return route.fulfill({json:isOwner})}
   if(name==='owner_addon_catalog'){addonChecks++;return route.fulfill(catalogFails?{status:500,json:{message:'unavailable'}}:{json:isOwner?{abaEnabled:addonEnabled}:null})}
   if(name==='subscription_access')return route.fulfill({json:{
     managed:tier!=='legacy',canWrite,canFinishSession:true,canManageBilling:true,serverNow:new Date().toISOString(),
     classroomPlan:tier==='legacy'?null:{tier,paidUntil:null,limits:{classrooms:1,children:10,staff:2},usage:{classrooms:canWrite?1:2,children:1,staff:1}},
   }})
   if(name==='classroom_selection_context') return route.fulfill({json:{
    branches:[{id:'north',name:'North branch'},{id:'south',name:'South branch'}],
    classes:[{id:'one',name:'Preschool',branchId:'north'},{id:'two',name:'Preschool',branchId:'south'}],
    children:[{id:'child',name:'Synthetic child'}],staff:[],
   }})
   if(name==='select_free_classroom'){selections.push(req.postDataJSON());canWrite=true;return route.fulfill({json:null})}
   if(name==='account_service_model')return route.fulfill({json:null})
   return route.fulfill({json:[]})
  })
  const page=await ctx.newPage(), link=page.getByRole('link',{name:'Request paid access'})
  const addons=page.getByRole('region',{name:'Add-ons'}),requestAddon=addons.getByRole('link',{name:'Request ABA access'})
  await page.goto(base+'/billing')
  await page.getByRole('heading',{name:'Your classroom plan'}).waitFor()
  if (process.env.TEST_DEMO_BUILD === '1') {
   assert.equal(await link.count(),0)
   assert.equal(ownerChecks,0)
   assert.equal(addonChecks,0)
   assert.equal(await addons.count(),0)
   console.log('Public demo does not show or look up the paid-access request.')
   return
  }
  await link.waitFor()
  await addons.waitFor()
  await addons.getByText('Not enabled',{exact:true}).waitFor()
  assert.equal(await requestAddon.getAttribute('href'),'mailto:support@rejoyceapp.com?subject=ReJoyce%20ABA%20add-on%20access%20request')
  assert.equal(await addons.getByRole('link',{name:'See fictional ABA examples'}).getAttribute('href'),'/demo/aba')
  assert.equal(await link.getAttribute('href'),'mailto:support@rejoyceapp.com?subject=ReJoyce%20Center%20paid%20access%20request')
  assert.equal(ownerChecks,1)
  assert.equal(attempts,0)
  isOwner=false
  const addonDenied=page.waitForResponse(res=>res.url().includes('/rpc/owner_addon_catalog'))
  const ownerDenied=page.waitForResponse(res=>res.url().includes('/rpc/is_organization_owner'))
  await page.reload()
  await Promise.all([ownerDenied,addonDenied])
  assert.equal(await addons.count(),0)
  await page.getByRole('heading',{name:'Your classroom plan'}).waitFor()
  assert.equal(await link.count(),0)
  assert.equal(ownerChecks,2)
  tier='paid';isOwner=true;addonEnabled=true
  await page.reload();await page.getByRole('heading',{name:'Your classroom plan'}).waitFor()
  assert.equal(await link.count(),0)
  assert.equal(ownerChecks,2)
  await addons.getByText('Enabled for your center',{exact:true}).waitFor()
  assert.equal(await requestAddon.count(),0)
  tier='legacy'
  await page.reload();await page.getByRole('heading',{name:'Organization subscription'}).waitFor()
  assert.equal(await link.count(),0)
  assert.equal(ownerChecks,2)
  assert.equal(attempts,0)
  await addons.waitFor()
  catalogFails=true
  const catalogFailure=page.waitForResponse(res=>res.url().includes('/rpc/owner_addon_catalog')&&res.status()===500)
  await page.reload();await catalogFailure
  await page.getByRole('heading',{name:'Organization subscription'}).waitFor()
  assert.equal(await addons.count(),0)
  catalogFails=false
  tier='free';canWrite=false
  await page.reload()
  await page.getByText(/Branches are for organizing your workspace, with no per-branch fee/).waitFor()
  await page.getByRole('button',{name:'Review active records'}).click()
  assert.equal(await page.getByLabel('Location',{exact:true}).count(),0)
  await page.getByRole('combobox',{name:'Classroom'}).selectOption({label:'Preschool · South branch'})
  await page.getByRole('checkbox',{name:'Synthetic child'}).check()
  await page.getByRole('checkbox',{name:/I understand/}).check()
  await page.getByRole('button',{name:'Keep this selection active'}).click()
  await page.getByRole('heading',{name:'Choose what stays active on Free'}).waitFor({state:'hidden'})
  assert.deepEqual(selections,[{p_branch:null,p_class:'two',p_children:['child'],p_staff:[]}])
  assert.equal(attempts,0)
  console.log('Paid-access fallback: eligible owner sees an unsent mailto; delegated admin, paid and legacy accounts do not; no email or charge request is made.')
 } finally {await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
