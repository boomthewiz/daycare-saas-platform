/* eslint-disable @typescript-eslint/no-require-imports -- Isolated API and Stripe fixtures. */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript')
function load(rel,mocks) {
  const input=fs.readFileSync(path.resolve(__dirname,'..',rel),'utf8')
  const js=ts.transpileModule(input,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
  const mod={exports:{}}
  new Function('require','module','exports',js)(name=>Object.hasOwn(mocks,name)?mocks[name]:require(name),mod,mod.exports)
  return mod.exports
}
const source='lib/stripe-classroom-server.ts'
function fixture() {
  const calls=[]
  const now=Math.floor(Date.now()/1000)
  const account={customer:'cus_fixture',attempt:'11111111-1111-4111-8111-111111111111',attemptedAt:new Date().toISOString(),interval:'month',session:null,subscription:null,terminal:false}
  const fakeCode='txcd_99999999'
  const product={id:'prod_fixture',active:true,livemode:false,tax_code:fakeCode}
  const stubPrice=(interval,unit_amount)=>({active:true,livemode:false,currency:'usd',recurring:{interval,interval_count:1,usage_type:'licensed'},tax_behavior:'exclusive',product,unit_amount})
  const records={
    monthly:stubPrice('month',4900),annual:stubPrice('year',49900),
    settings:{status:'active',livemode:false},
    registration:{status:'active',livemode:false,country:'US',country_options:{us:{state:'TX',type:'state_sales_tax'}},active_from:now-1800,expires_at:null},
    customer:{id:'cus_fixture',shipping:null},
  }
  const c={reviewedOrganizations:new Set(['org']),live:false,open:true,site:'https://fixture.invalid',
    tax:{productCode:fakeCode,registrationId:'taxreg_fixture',behavior:'exclusive'},priceIds:{month:'month',year:'year'},
    stripe:{
      tax:{settings:{retrieve:async()=>records.settings},registrations:{retrieve:async()=>records.registration}},
      prices:{retrieve:async(p)=>p==='month'?records.monthly:records.annual},
      customers:{retrieve:async()=>records.customer},
      checkout:{sessions:{create:async(params,opts)=>{calls.push({params,opts});return {id:'cs_fixture',url:'https://checkout.stripe.com/fixture'}}}},
    },
  }
  const lib=load(source,{
    '@/lib/classroom-plan':{centerAnnualAmountCents:49900,coreEarlyAnnualAmountCents:44900,paidClassroomPlan:{amountCents:4900,currency:'USD'}},
    '@/lib/demo-environment':{isDemoEnvironment:false},
    '@/lib/device-session-server':{},
    '@/lib/supabase-admin':{supabaseAdmin:{from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{created_at:'2026-12-01T00:00:00Z'}})})})}),rpc:async(_name,args)=>{if(args.p_action!=='status')calls.push({rpc:args.p_action});return {data:account}}}},
  })
  return {lib,c,calls,records,account}
}

test('new checkout requires Stripe to collect and persist a full billing address, with no shipping inputs',async()=>{
  const {lib,c,calls}=fixture()
  assert.equal(await lib.beginCheckout('org',c,'month'),'https://checkout.stripe.com/fixture')
  const {params}=calls.find(x=>x.params)
  assert.deepEqual(params.automatic_tax,{enabled:true})
  assert.equal(params.billing_address_collection,'required')
  assert.deepEqual(params.customer_update,{address:'auto'})
  assert.equal(params.shipping_address_collection,undefined)
  assert.equal(params.metadata.tax_policy,'stripe_address_v1')
  assert.deepEqual(params.adaptive_pricing,{enabled:false})
})

test('tax readiness denies new checkout before the app reserves a customer or session',async()=>{
  for(const breakConfig of [
    ({c})=>c.tax=null,
    ({records})=>records.settings.status='pending',
    ({records})=>records.registration.status='scheduled',
    ({records})=>records.registration.active_from=Math.floor(Date.now()/1000)+3600,
    ({records})=>records.registration.expires_at=Math.floor(Date.now()/1000)-3600,
    ({records})=>records.registration.country_options.us.state='NV',
    ({records})=>records.registration.livemode=true,
    ({records})=>records.annual.tax_behavior='unspecified',
    ({records})=>records.annual.unit_amount=4900,
    ({records})=>records.annual.product={...records.monthly.product,id:'prod_other'},
    ({records})=>records.monthly.product.tax_code='txcd_00000000',
  ]) {
    const fresh=fixture();breakConfig(fresh)
    await assert.rejects(fresh.lib.beginCheckout('org',fresh.c,'month'),e=>e.status===503)
    assert.equal(fresh.calls.length,0)
  }
})

test('Checkout blocks saved shipping overrides rather than silently sourcing Stripe Tax there',async()=>{
  const {lib,c,calls,records}=fixture()
  records.customer.shipping={address:{country:'US',state:'AZ'}}
  await assert.rejects(lib.beginCheckout('org',c,'month'),e=>e.status===503)
  assert.equal(calls.some(call=>call.params),false)
})

test('only verified owners receive the paid-access mail draft fallback on the billing status route',async()=>{
  const request=new Request('https://fixture.invalid/api/create-subscription')
  const {lib}=fixture()
  let failOwner=false,verifyCalled=0,checkoutOpen=false,taxReady=false
  const route=load('app/api/create-subscription/route.ts',{
    'next/server':{NextResponse:{json:(data,{status,headers})=>Response.json(data,{status,headers})}},
    '@/lib/stripe-classroom-server':{
      BillingError:lib.BillingError, privateBillingHeaders:{},
      ownerOrganization:async()=>{if(failOwner)throw new lib.BillingError('Only owners',403);return 'org'},
      billingConfig:()=>({open:checkoutOpen}),
      billingAccount:async()=>null,
      checkoutAnnualPlan:async()=> 'year',
      verifyCenterTaxSetup:async()=>{verifyCalled++;if(!taxReady)throw new lib.BillingError('unavailable',503)},
    },
  })
  assert.deepEqual(await (await route.GET(request)).json(),{checkout:false,portal:false,canRequest:true})
  assert.equal(verifyCalled,0)
  checkoutOpen=true
  assert.deepEqual(await (await route.GET(request)).json(),{checkout:false,portal:false,canRequest:true})
  taxReady=true
  assert.deepEqual(await (await route.GET(request)).json(),{checkout:true,portal:false,canRequest:false})
  failOwner=true
  assert.equal((await route.GET(request)).status,403)
})

test('early annual pricing is derived from workspace creation date and never silently repriced',async()=>{
  const {lib,c,calls,records,account}=fixture()
  c.earlyOfferOpen=true
  c.earlyOfferCutoff=Date.parse('2026-12-05T00:00:00Z')
  c.priceIds.early_year='early'
  c.stripe.prices.retrieve=async price=>price==='early'?{...records.annual,unit_amount:44900}:price==='year'?records.annual:records.monthly
  account.interval=null
  assert.equal(await lib.checkoutAnnualPlan('org',c),'early_year')
  await assert.rejects(lib.beginCheckout('org',c,'year'),error=>error.status===409)
  assert.equal(calls.length,0)
  c.earlyOfferCutoff=Date.parse('2026-11-30T00:00:00Z')
  assert.equal(await lib.checkoutAnnualPlan('org',c),'year')
  c.earlyOfferCutoff=Date.parse('2026-12-05T00:00:00Z')
  account.interval='early_year'
  await lib.beginCheckout('org',c,'year',true)
  const checkout=calls.find(call=>call.params).params
  assert.equal(checkout.line_items[0].price,'early')
  assert.equal(checkout.subscription_data.metadata.plan_code,'early_year')
  c.earlyOfferOpen=false
  assert.equal(await lib.checkoutAnnualPlan('org',c),'early_year','existing attempt keeps its quoted price')
  account.terminal=true
  assert.equal(await lib.checkoutAnnualPlan('org',c),'year','a canceled customer must rejoin at the available price')
  c.reviewedOrganizations.clear()
  await assert.rejects(lib.beginCheckout('org',c,'month'),error=>error.status===503)
})

test('early annual renewals fulfill at $449 even after the offer closes',async()=>{
  const event={id:'evt_early',livemode:false,type:'invoice.paid',data:{object:{
    id:'in_early',livemode:false,currency:'usd',status:'paid',amount_paid:44900,billing_reason:'subscription_cycle',
    customer:'cus_fixture',parent:{subscription_details:{subscription:'sub_fixture',metadata:{
      source:'rejoyce_center_v1',attempt_id:'11111111-1111-4111-8111-111111111111',plan_code:'early_year',
    }}},
    lines:{has_more:false,data:[{pricing:{price_details:{price:'early'}},parent:{subscription_item_details:{proration:false}},
      quantity:1,currency:'usd',amount:44900,period:{start:1796463335,end:1827999335}}]},
  }}}
  const {calls,lib:server,c:config}=fixture()
  config.earlyOfferOpen=false
  config.priceIds.early_year='early'
  await server.processBillingEvent(event,config)
  assert.equal(calls.length,1)
  event.data.object.lines.data[0].pricing.price_details.price='year'
  await server.processBillingEvent(event,config)
  assert.equal(calls.length,1,'a different Stripe price cannot fulfill the early annual invoice')
})

test('checkout confirmation requires an owner-bound paid Stripe session', async () => {
  const {lib,c,account}=fixture()
  const session={customer:account.customer, livemode:false, mode:'subscription', status:'open', payment_status:'unpaid',
    metadata:{source:'rejoyce_center_v1', attempt_id:account.attempt}}
  account.session='cs_fixture'
  c.stripe.checkout.sessions.retrieve=async()=>session
  assert.equal(await lib.checkoutPaymentStatus(account,c,false),null)
  assert.equal(await lib.checkoutPaymentStatus(null,c,true),'unknown')
  assert.equal(await lib.checkoutPaymentStatus(account,c,true),'unpaid')
  session.status='expired'
  assert.equal(await lib.checkoutPaymentStatus(account,c,true),'expired')
  session.status='complete'
  assert.equal(await lib.checkoutPaymentStatus(account,c,true),'pending')
  session.payment_status='paid'
  assert.equal(await lib.checkoutPaymentStatus(account,c,true),'confirmed')
  session.customer='cus_other'
  assert.equal(await lib.checkoutPaymentStatus(account,c,true),'unknown')
})

test('a failed renewal offers payment recovery without claiming a checkout succeeded', async () => {
  const {lib,c,account}=fixture()
  account.subscription='sub_fixture'
  const invoice={status:'open',attempted:true,amount_remaining:4900}
  c.stripe.subscriptions={retrieve:async()=>({customer:account.customer,livemode:false,latest_invoice:invoice})}
  assert.equal(await lib.checkoutPaymentStatus(account,c,false),'failed')
  invoice.status='paid'
  assert.equal(await lib.checkoutPaymentStatus(account,c,false),null)
})
