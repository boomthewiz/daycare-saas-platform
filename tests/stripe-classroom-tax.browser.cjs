/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic browser fixture. */
const {chromium} = require('playwright')
const assert = require('node:assert/strict')
const base=process.env.TEST_BASE_URL||'http://localhost:3047'

async function run(){
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{}),...(process.env.TEST_CHROMIUM_EXECUTABLE?{executablePath:process.env.TEST_CHROMIUM_EXECUTABLE}:{})})
 const expires=Math.floor(Date.now()/1000)+36000
 const user={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'owner@example.invalid',app_metadata:{},user_metadata:{}}
 const org='22222222-2222-4222-8222-222222222222'
 const token=Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:user.id,session_id:'33333333-3333-4333-8333-333333333333',exp:expires})).toString('base64url')+'.synthetic'
 try {
  const context=await browser.newContext()
  let mode='closed',billingWrites=0,payment=null,portal=false
  await context.addInitScript(({user,token,expires})=>localStorage.setItem('sb-workflow-test-auth-token',JSON.stringify({access_token:token,refresh_token:'synthetic',expires_at:expires,token_type:'bearer',user})),{user,token,expires})
  await context.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url()),name=url.pathname.split('/').pop()
    if(url.origin===new URL(base).origin){
      if(url.pathname==='/api/session-policy')return route.fulfill({json:{enabled:true}})
      if(url.pathname==='/api/device-session')return route.fulfill({json:{state:'unlocked',serverNow:new Date().toISOString(),unlockedUntil:new Date(Date.now()+3600000).toISOString(),fullAuthUntil:new Date(Date.now()+3600000).toISOString(),pinRequiredBy:new Date(Date.now()+86400000).toISOString()}})
      if(url.pathname==='/api/pin-status')return route.fulfill({json:{hasPin:true,resetRequired:false}})
      if(url.pathname==='/api/create-subscription'){
        if(request.method()!=='GET'){billingWrites++;return route.abort()}
        return route.fulfill({json:{checkout:mode==='open',portal,canRequest:mode==='closed',earlyAnnual:mode==='open',payment}})
      }
      return route.continue()
    }
    if(url.origin!=='https://workflow-test.supabase.co')return route.abort()
    if(url.pathname==='/auth/v1/user')return route.fulfill({json:user})
    if(url.pathname==='/rest/v1/users')return route.fulfill({json:request.headers().accept?.includes('vnd.pgrst.object')?
      {...user,organization_id:org,role:'owner',status:'active',full_name:'Synthetic Owner'}:[{...user,organization_id:org,role:'owner',status:'active',full_name:'Synthetic Owner'}]})
    if(name==='current_organization_id')return route.fulfill({json:org})
    if(name==='subscription_access')return route.fulfill({json:{
      managed:true,canWrite:true,canFinishSession:true,canManageBilling:true,serverNow:new Date().toISOString(),
      classroomPlan:{tier:'free',paidUntil:null,limits:{classrooms:1,children:10,staff:2,locations:1},usage:{classrooms:0,children:0,staff:1,locations:0}},
    }})
    if(name==='account_service_model')return route.fulfill({json:null})
    return route.fulfill({json:[]})
  })
  const page=await context.newPage()
  await page.goto(base+'/billing')
  await page.getByRole('heading',{name:'Your classroom plan',exact:true}).waitFor()
  const requestAccess=page.getByRole('link',{name:'Request paid access',exact:true})
  await requestAccess.waitFor()
  assert.equal(await requestAccess.getAttribute('href'),'mailto:support@rejoyceapp.com?subject=ReJoyce%20Core%20paid%20access%20request')
  assert.equal(await page.getByRole('button',{name:'Start annual billing'}).count(),0)
  assert.equal(billingWrites,0)
  mode='open'
  await page.reload()
  await page.getByRole('button',{name:'Start annual billing'}).waitFor()
  assert.equal(await requestAccess.count(),0)
  await page.getByText('Limited-time offer: Get Core for $449/year').waitFor()
  await page.getByText('Stripe shows any applicable tax and your total before payment.').waitFor()
  assert.equal(billingWrites,0)
  payment='pending'
  await page.goto(base+'/billing?checkout=processing')
  await page.getByRole('heading',{name:'Checking your payment'}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Start annual billing'}).count(),0)
  payment='confirmed'
  await page.reload()
  await page.getByRole('heading',{name:'Payment confirmed'}).waitFor()
  await page.getByText('Your Core access is still being activated.',{exact:false}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Start annual billing'}).count(),0)
  payment='failed';portal=true
  await page.goto(base+'/billing')
  await page.getByRole('heading',{name:'Payment failed'}).waitFor()
  await page.getByRole('button',{name:'Manage Stripe billing'}).waitFor()
  payment='expired';portal=false
  await page.goto(base+'/billing?checkout=processing')
  await page.getByRole('heading',{name:'Checkout expired'}).waitFor()
  payment='unknown'
  await page.reload()
  await page.getByRole('heading',{name:'We couldn’t verify your billing status'}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Start annual billing'}).count(),0)
  console.log('Center browser check passed: owner fallback opens an unsent email link, disappears when checkout opens, and the page makes no payment requests on load.')
 } finally {await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
