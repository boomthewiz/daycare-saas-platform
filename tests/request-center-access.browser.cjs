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
  let tier='free', isOwner=true, ownerChecks=0, attempts=0
  await ctx.addInitScript(({owner,token,expires,storageKey})=>localStorage.setItem(storageKey,JSON.stringify({access_token:token,refresh_token:'synthetic',expires_at:expires,token_type:'bearer',user:owner})),{owner,token,expires,storageKey})
  await ctx.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url()),name=url.pathname.split('/').pop()
   if(url.origin===new URL(base).origin){
    if(url.pathname==='/api/session-policy')return route.fulfill({json:{enabled:true}})
    if(url.pathname==='/api/device-session')return route.fulfill({json:{state:'unlocked',serverNow:new Date().toISOString(),unlockedUntil:new Date(Date.now()+3600000).toISOString(),fullAuthUntil:new Date(Date.now()+3600000).toISOString(),pinRequiredBy:new Date(Date.now()+86400000).toISOString()}})
    if(url.pathname==='/api/pin-status')return route.fulfill({json:{hasPin:true,resetRequired:false}})
    if(url.pathname==='/api/create-subscription' && req.method()==='GET'){
     ownerChecks++
     return isOwner ? route.fulfill({json:{checkout:false,portal:false,canRequest:true}})
       : route.fulfill({status:403,json:{error:'Only the owner can manage billing.'}})
    }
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
   if(name==='subscription_access')return route.fulfill({json:{
     managed:tier!=='legacy',canWrite:true,canFinishSession:true,canManageBilling:true,serverNow:new Date().toISOString(),
     classroomPlan:tier==='legacy'?null:{tier,paidUntil:null,limits:{classrooms:1,children:10,staff:2,locations:1},usage:{classrooms:0,children:0,staff:1,locations:0}},
   }})
   if(name==='account_service_model')return route.fulfill({json:null})
   return route.fulfill({json:[]})
  })
  const page=await ctx.newPage(), link=page.getByRole('link',{name:'Request paid access'})
  await page.goto(base+'/billing')
  await page.getByRole('heading',{name:'Your classroom plan'}).waitFor()
  if (process.env.TEST_DEMO_BUILD === '1') {
   assert.equal(await link.count(),0)
   assert.equal(ownerChecks,0)
   console.log('Public demo does not show or look up the paid-access request.')
   return
  }
  await link.waitFor()
  assert.equal(await link.getAttribute('href'),'mailto:support@rejoyceapp.com?subject=ReJoyce%20Core%20paid%20access%20request')
  assert.equal(ownerChecks,1)
  assert.equal(attempts,0)
  isOwner=false
  const ownerDenied=page.waitForResponse(res=>res.url().includes('/api/create-subscription'))
  await page.reload()
  await ownerDenied
  await page.getByRole('heading',{name:'Your classroom plan'}).waitFor()
  assert.equal(await link.count(),0)
  assert.equal(ownerChecks,2)
  tier='paid';isOwner=true
  await page.reload();await page.getByRole('heading',{name:'Your classroom plan'}).waitFor()
  assert.equal(await link.count(),0)
  assert.equal(ownerChecks,3)
  tier='legacy'
  await page.reload();await page.getByRole('heading',{name:'Organization subscription'}).waitFor()
  assert.equal(await link.count(),0)
  assert.equal(ownerChecks,3)
  assert.equal(attempts,0)
  console.log('Paid-access fallback: eligible owner sees an unsent mailto; delegated admin, paid and legacy accounts do not; no email or charge request is made.')
 } finally {await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
