/* eslint-disable @typescript-eslint/no-require-imports -- Pure synthetic Stripe term fixtures. */
const {test}=require('node:test'),assert=require('node:assert/strict')
const {decideSandboxAbaTerm:decide}=require('./helpers/load-ts.cjs')('lib/billing/sandbox-aba-term.ts')
const now=1797547200, end=1799966400
const binding={organizationId:'22222222-2222-4222-8222-222222222222',customerId:'cus_synth',subscriptionId:'sub_synth',subscriptionItemId:'si_aba',priceId:'price_aba',safetySuspended:false}
const line={invoiceId:'in_synth',kind:'subscription',subscriptionItemId:binding.subscriptionItemId,priceId:binding.priceId,proration:false,netAmount:1000,periodStart:now-400,periodEnd:end}
const invoice={livemode:false,id:'in_synth',customerId:binding.customerId,subscriptionId:binding.subscriptionId,status:'paid',stripePaymentSettled:true,linesComplete:true,lines:[line]}
const paid={type:'invoice.paid',livemode:false,invoice}
const withInvoice=changes=>({...paid,invoice:{...invoice,...changes}})
const withLine=changes=>withInvoice({lines:[{...line,...changes}]})
const keep=(signal,reason,term=null,record=binding)=>assert.deepEqual(decide(record,signal,term,now),{action:'keep',reason})

test('sandbox settlement creates only an independent exact-center ABA paid-term candidate',()=>{
 assert.deepEqual(decide(binding,paid,null,now),{action:'extend_paid_term',organizationId:binding.organizationId,addon:'aba',source:'stripe_sandbox',invoiceId:invoice.id,paidThrough:end})
 keep(paid,'already_covered',end)
 keep(paid,'already_covered',end+1000)
 keep(paid,'suspended',null,{...binding,safetySuspended:true})
 keep({...paid,livemode:true},'non_sandbox')
 keep(withInvoice({livemode:true}),'non_sandbox')
 keep(withInvoice({customerId:'cus_foreign'}),'mismatch')
 keep(withInvoice({subscriptionId:'sub_foreign'}),'mismatch')
 keep(paid,'mismatch',null,{...binding,organizationId:'',priceId:''})
})

test('open or out-of-band invoices and ambiguous, unrelated, zero-cost, prorated or expired lines cannot grant',()=>{
 keep(withInvoice({status:'open'}),'unsettled')
 keep(withInvoice({stripePaymentSettled:false}),'unsettled')
 keep(withInvoice({linesComplete:false}),'line_not_eligible')
 keep(withInvoice({lines:[line,line]}),'line_not_eligible')
 for(const change of [{priceId:'price_base'},{subscriptionItemId:'si_base'},{invoiceId:'in_foreign'},{netAmount:0},{proration:true},{kind:'other'}]){
  keep(withLine(change),'line_not_eligible')
 }
 for(const change of [{periodStart:now+1},{periodEnd:now},{periodEnd:now-1}]){
  keep(withLine(change),'term_not_current')
 }
})

test('checkout and cancellation events, payment failure and refunds cannot grant or shorten a paid term',()=>{
 for(const type of ['checkout.session.completed','checkout.session.async_payment_succeeded','invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted','charge.refunded','charge.dispute.created']){
  keep({...paid,type},'non_paid_event',end)
 }
})
