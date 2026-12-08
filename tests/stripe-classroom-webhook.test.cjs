/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic module fixtures. */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const Stripe=require('stripe'),ts=require('typescript')
function fixture() {
  const source=fs.readFileSync(path.resolve(__dirname,'../app/api/webhook/route.ts'),'utf8')
  const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
  const mod={exports:{}}, events=[], secret='synthetic-signing-fixture-not-a-credential'
  const config={secret,stripe:new Stripe('synthetic-fixture-not-a-credential'),live:false}
  const mocks={
    'next/server':{NextResponse:{json:(data,{status,headers})=>Response.json(data,{status,headers})}},
    '@/lib/stripe-classroom-server':{
      billingConfig:()=>config,
      privateBillingHeaders:{'Cache-Control':'private, no-store'},
      BillingError:class BillingError extends Error {},
      processBillingEvent:async event=>events.push(event),
    },
  }
  new Function('require','module','exports',js)(n=>mocks[n],mod,mod.exports)
  return {post:mod.exports.POST,secret,events}
}
test('Stripe events need a valid signature over their exact raw body before fulfillment',async()=>{
  const {post,secret,events}=fixture()
  const payload=JSON.stringify({id:'evt_fixture',type:'invoice.paid',livemode:false,data:{object:{id:'in_fixture'}}})
  const header=Stripe.webhooks.generateTestHeaderString({payload,secret})
  const invoke=(body,signature)=>post(new Request('https://qa.example.invalid/api/webhook',{
    method:'POST',body,headers:signature?{'stripe-signature':signature}:{},
  }))
  assert.equal((await invoke(payload)).status,400)
  assert.equal((await invoke(payload,'bad')).status,400)
  assert.equal((await invoke(payload+' ',header)).status,400)
  assert.equal(events.length,0)
  const accepted=await invoke(payload,header)
  assert.equal(accepted.status,200)
  assert.deepEqual(await accepted.json(),{received:true})
  assert.equal(events[0].id,'evt_fixture')
})
