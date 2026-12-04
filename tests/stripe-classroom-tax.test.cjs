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
  const c={live:false,open:true,site:'https://fixture.invalid',
    tax:{productCode:fakeCode,registrationId:'taxreg_fixture',behavior:'exclusive'},priceIds:{month:'month',year:'year'},
    stripe:{
      tax:{settings:{retrieve:async()=>records.settings},registrations:{retrieve:async()=>records.registration}},
      prices:{retrieve:async(p)=>p==='month'?records.monthly:records.annual},
      customers:{retrieve:async()=>records.customer},
      checkout:{sessions:{create:async(params,opts)=>{calls.push({params,opts});return {id:'cs_fixture',url:'https://checkout.stripe.com/fixture'}}}},
    },
  }
  const lib=load(source,{
    '@/lib/classroom-plan':{centerAnnualAmountCents:49900,paidClassroomPlan:{amountCents:4900,currency:'USD'}},
    '@/lib/demo-environment':{isDemoEnvironment:false},
    '@/lib/device-session-server':{},
    '@/lib/supabase-admin':{supabaseAdmin:{rpc:async(_name,args)=>{calls.push({rpc:args.p_action});return {data:account}}}},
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
