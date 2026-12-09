"use client"
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { supabase } from "@/lib/supabase"

export default function OwnerOnboardingPage() {
 const [available,setAvailable]=useState<boolean|null>(null)
 const [needsVerification,setNeedsVerification]=useState(false)
 const inFlight=useRef(false)
 const [step,setStep]=useState<"email"|"code"|"organization">("email")
 const [email,setEmail]=useState(""),[code,setCode]=useState("")
 const [name,setName]=useState(""),[fullName,setFullName]=useState(""),[branchName,setBranchName]=useState(""),[organizationType,setOrganizationType]=useState("")
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[resendAt,setResendAt]=useState(0),[remaining,setRemaining]=useState(0)
 useEffect(()=>{
  const tick=()=>setRemaining(Math.max(0,Math.ceil((resendAt-Date.now())/1000)))
  tick();const timer=window.setInterval(tick,1000);return()=>window.clearInterval(timer)
 },[resendAt])
 useEffect(()=>{
  let active=true
  let enabled=false
  void (async()=>{
   const availability=await fetch("/api/organization-signup",{cache:"no-store"})
   const config=await availability.json()
   if(!active)return
   enabled=availability.ok&&config.enabled===true
   if(!availability.ok||config.enabled!==true)return
   const {data:{session}}=await supabase.auth.getSession()
   if(!session)return
   const response=await fetch("/api/organization-signup",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:JSON.stringify({action:"status"}),cache:"no-store"})
   const result=await response.json()
   if(!active||!response.ok)return
   if(result.destination){window.location.assign(result.destination);return}
   if(result.canCreate&&result.email){setEmail(result.email);setStep("organization")}
  })().catch(()=>{}).finally(()=>{if(active)setAvailable(enabled)})
  return()=>{active=false}
 },[])
 async function perform(action:"send"|"verify"|"create"){
  if(!available||inFlight.current||(action==="send"&&remaining>0))return
  inFlight.current=true
  setBusy(true);setError("")
  try{
   const {data:{session}}=await supabase.auth.getSession()
   const response=await fetch(action==="verify"?"/api/email-login/verify":"/api/organization-signup",{
    method:"POST",headers:{"Content-Type":"application/json",...(action==="create"&&session?{Authorization:"Bearer "+session.access_token}:{})},
    body:JSON.stringify(action==="verify"?{email,code}:{action,email,name,fullName,branchName,organizationType})
   })
   const result=await response.json()
   if(action==="create"&&response.status===401)setNeedsVerification(true)
   if(!response.ok)throw new Error(result.error||"Unable to continue. Please try again.")
   if(action==="send"){setEmail(email.trim().toLowerCase());setStep("code");setCode("");setResendAt(Date.now()+60000)}
   else if(action==="verify"){
    const {error:sessionError}=await supabase.auth.setSession(result.session)
    if(sessionError)throw new Error("Unable to save your sign-in. Request a new code.")
    if(result.hasOrganization)window.location.assign(result.state==="setup"?"/set-pin":"/dashboard")
    else {setNeedsVerification(false);setStep("organization")}
   }else window.location.assign(result.destination)
  }catch(cause){setError(cause instanceof Error?cause.message:"Unable to continue.")}
  finally{inFlight.current=false;setBusy(false)}
 }
 if(available!==true)return <main className="min-h-screen bg-slate-50 px-4 py-10"><section className="mx-auto max-w-xl rounded-3xl border bg-white p-9"><h1 className="text-3xl font-bold">Create your organization</h1><p role="status" className="mt-4">{available===null?"Checking signup availability…":"Organization signup is not available yet. Please check back later."}</p><Link href="/login" className="mt-6 inline-block text-teal-800 underline">Sign in to an existing account</Link></section></main>
 return <main className="min-h-screen bg-slate-50 px-4 py-5 sm:py-10"><section className="mx-auto max-w-xl rounded-3xl border border-slate-200 bg-white p-5 sm:p-9 shadow-sm">
  <p className="font-semibold text-teal-700">ReJoyce</p><h1 className="mt-3 text-3xl font-bold text-slate-900">Create your organization</h1>
  {step==="email"&&<p className="mt-3 text-slate-600">Childcare centers and schools can start free with one classroom. No card required.</p>}
  <form className="mt-5 space-y-4" onSubmit={event=>{event.preventDefault();void perform(step==="email"?"send":step==="code"?"verify":"create")}}>
   {step==="email"&&<label className="block text-sm font-medium">Email address<input required type="email" autoComplete="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} disabled={busy} className="rj-input mt-2 w-full"/></label>}
   {step==="code"&&<><p className="text-sm text-slate-600">Enter the email code sent to {email}.</p><label className="block text-sm font-medium">Email code<input required autoComplete="one-time-code" inputMode="numeric" pattern="([0-9]{6}|[0-9]{8})" maxLength={8} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,""))} disabled={busy} className="rj-input mt-2 w-full"/></label></>}
   {step==="organization"&&<>
    <p className="text-sm text-teal-800">Email verified: {email}</p>
    <label className="block text-sm font-medium">Your full name<input required autoComplete="name" maxLength={160} value={fullName} onChange={e=>setFullName(e.target.value)} disabled={busy} className="rj-input mt-2 w-full"/></label>
    <label className="block text-sm font-medium">Organization name<input required autoComplete="organization" maxLength={160} value={name} onChange={e=>setName(e.target.value)} disabled={busy} className="rj-input mt-2 w-full"/></label>
    <label className="block text-sm font-medium">Organization type<select required value={organizationType} onChange={e=>setOrganizationType(e.target.value)} disabled={busy} className="rj-input mt-2 w-full"><option value="">Select type</option>{["Childcare Center","School","Therapy Practice","Assisted Living","Healthcare","Other"].map(type=><option key={type}>{type}</option>)}</select></label>
    <label className="block text-sm font-medium">First branch name<input required maxLength={160} value={branchName} onChange={e=>setBranchName(e.target.value)} disabled={busy} placeholder="e.g., Main location" className="rj-input mt-2 w-full"/></label>
    <p className="text-sm text-slate-500">Your organization type determines which plan you start on.</p>
   </>}
   {step==="organization"&&<div className="rounded-2xl border border-slate-200 p-3 text-sm"><p className="mt-3 text-slate-600">Childcare centers and schools start free: one location, one classroom, 10 active children and two staff accounts, including the owner. No card required.</p>
  <p className="mt-3 text-sm font-semibold text-slate-800">Paid access is coming soon.</p>
  <p className="mt-2 text-sm text-slate-600">Other organizations get a 30-day trial, then $79 USD/month for one provider plus $29 per extra provider. Records stay available to read after the trial.</p></div>}
   {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
   <button disabled={busy||(step==="organization"&&needsVerification)} className="rj-button rj-button-primary w-full">{busy?"Please wait…":step==="email"?"Send verification code":step==="code"?"Verify email":"Create organization"}</button>
  </form>
  {step==="organization"&&needsVerification&&<div className="mt-4 text-sm"><p>Verify your email again to finish. Your details will stay here.</p><button disabled={busy||remaining>0} onClick={()=>void perform("send")} className="mt-2 text-teal-800 underline disabled:opacity-50">{remaining?"Request a new code in "+remaining+"s":"Verify email again"}</button></div>}
  {step==="code"&&<div className="mt-4 flex flex-col gap-3 text-sm"><button disabled={busy||remaining>0} onClick={()=>void perform("send")} className="text-teal-800 underline disabled:opacity-50">{remaining?"Resend in "+remaining+"s":"Resend code"}</button><button disabled={busy} onClick={()=>{setStep("email");setCode("");setError("")}} className="underline">Use a different email</button></div>}
  {step==="email"&&<details className="mt-4 rounded-2xl border border-slate-200 px-3 py-2 text-sm"><summary className="flex min-h-9 cursor-pointer items-center font-semibold text-teal-800">Compare plans by organization type</summary><div className="pb-2"><p className="mt-3 text-slate-600">Childcare centers and schools start free: one location, one classroom, 10 active children and two staff accounts, including the owner. No card required.</p>
  <p className="mt-3 text-sm font-semibold text-slate-800">Paid access is coming soon.</p>
  <p className="mt-2 text-sm text-slate-600">Other organizations get a 30-day trial, then $79 USD/month for one provider plus $29 per extra provider. Records stay available to read after the trial.</p></div></details>}
  <p className="mt-7 text-center text-sm text-slate-600">Already have an organization? <Link href="/login" className="text-teal-800 underline">Sign in</Link></p>
 </section></main>
}
