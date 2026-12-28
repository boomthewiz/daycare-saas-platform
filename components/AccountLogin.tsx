"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { supabase } from "@/lib/supabase"

const DEFAULT_EMAIL_RETRY_AFTER_SECONDS = 60
const LOGIN_FLOW_STORAGE_KEY = "rejoyce-email-login-flow"

export default function AccountLogin({ demoStaff = false }: { demoStaff?: boolean }) {
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [resendAt, setResendAt] = useState(0)
  const [remaining, setRemaining] = useState(0)
  const [restored, setRestored] = useState(false)
  const [method, setMethod] = useState<"email" | "password">(demoStaff ? "password" : "email")
  const [password, setPassword] = useState("")
  const [passwordRetryAt, setPasswordRetryAt] = useState(0)
  const [passwordRemaining, setPasswordRemaining] = useState(0)
  const [recovery, setRecovery] = useState(false)

  useEffect(() => {
    if (demoStaff) { setRestored(true); return }
    try {
      const stored = window.sessionStorage.getItem(LOGIN_FLOW_STORAGE_KEY)
      if (stored) {
        const parsed: unknown = JSON.parse(stored)
        if (parsed && typeof parsed === "object") {
          const flow = parsed as { email?: unknown; sent?: unknown; resendAt?: unknown }
          if (typeof flow.email === "string" && flow.email.trim().length > 0 &&
            typeof flow.sent === "boolean" && typeof flow.resendAt === "number" && Number.isFinite(flow.resendAt)) {
            setEmail(flow.email)
            setSent(flow.sent)
            setResendAt(flow.resendAt)
          }
        }
      }
    } catch {
      // Storage may be unavailable; sign-in still works for the current page view.
    } finally {
      setRestored(true)
    }
  }, [demoStaff])

  useEffect(() => {
    if (!restored || demoStaff) return
    try {
      if (email.trim() && (sent || resendAt > Date.now())) {
        window.sessionStorage.setItem(LOGIN_FLOW_STORAGE_KEY, JSON.stringify({
          email: email.trim().toLowerCase(),
          sent,
          resendAt,
        }))
      } else {
        window.sessionStorage.removeItem(LOGIN_FLOW_STORAGE_KEY)
      }
    } catch {
      // Storage may be unavailable; sign-in still works for the current page view.
    }
  }, [email, sent, resendAt, restored, demoStaff])

  useEffect(() => {
    const tick = () => {
      setRemaining(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)))
      setPasswordRemaining(Math.max(0, Math.ceil((passwordRetryAt - Date.now()) / 1000)))
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [resendAt, passwordRetryAt])

  const sendCode = async () => {
    if (busy || Date.now() < resendAt) return
    setBusy(true); setError("")
    try {
      const response = await fetch("/api/email-login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      })
      const result = await response.json()
      if (response.status === 429) {
        const headerSeconds = Number(response.headers.get("Retry-After"))
        const retryAfter = Number.isSafeInteger(headerSeconds) && headerSeconds > 0
          ? headerSeconds
          : DEFAULT_EMAIL_RETRY_AFTER_SECONDS
        setResendAt(Date.now() + retryAfter * 1000)
        return
      }
      if (!response.ok) throw new Error(result.error || "Unable to send a code.")
      setEmail(email.trim().toLowerCase()); setSent(true); setCode("")
      setResendAt(Date.now() + DEFAULT_EMAIL_RETRY_AFTER_SECONDS * 1000)
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to send a code.") }
    finally { setBusy(false) }
  }
  const verifyCode = async () => {
    if (busy) return
    setBusy(true); setError("")
    try {
      const response = await fetch("/api/email-login/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || "Unable to verify your code.")
      const { error: sessionError } = await supabase.auth.setSession(result.session)
      if (sessionError) throw new Error("Unable to save your sign-in. Please request a new code.")
      try { window.sessionStorage.removeItem(LOGIN_FLOW_STORAGE_KEY) } catch {
        // Storage may be unavailable; the authenticated redirect can still continue.
      }
      const destination = recovery || new URLSearchParams(window.location.search).get("next") === "/profile" ? "/profile" : "/dashboard"
      window.location.assign(result.hasOrganization === false ? "/onboarding-owner" : result.state === "setup" ? "/set-pin" : destination)
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to sign in.") }
    finally { setBusy(false) }
  }

  const signInPassword = async () => {
    if (busy || Date.now() < passwordRetryAt) return
    setBusy(true); setError("")
    try {
      const response = await fetch("/api/password-login", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
      })
      const result = await response.json()
      if (response.status === 429) {
        const retry = Number(response.headers.get("Retry-After"))
        setPasswordRetryAt(Date.now() + (Number.isSafeInteger(retry) && retry > 0 ? retry : 60) * 1000)
      }
      if (!response.ok) throw new Error(result.error || "Unable to sign in with your password.")
      const { error: sessionError } = await supabase.auth.setSession(result.session)
      if (sessionError) throw new Error("Unable to save your sign-in. Please try again.")
      try { window.sessionStorage.removeItem(LOGIN_FLOW_STORAGE_KEY) } catch { /* Storage may be unavailable. */ }
      const destination = new URLSearchParams(window.location.search).get("next") === "/profile" ? "/profile" : "/dashboard"
      window.location.assign(result.hasOrganization === false ? "/onboarding-owner" : result.state === "setup" ? "/set-pin" : destination)
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to sign in.") }
    finally { setPassword(""); setBusy(false) }
  }

  const swapMethod = () => {
    setMethod(method === "email" ? "password" : "email")
    setPassword(""); setCode(""); setSent(false); setError(""); setRecovery(false)
  }

  return <main className="login-gradient min-h-screen bg-gradient-to-br from-pink-100 via-blue-100 to-yellow-100 flex items-center justify-center p-6">
    <section className="w-full max-w-md bg-white/95 rounded-3xl shadow-xl p-8 border border-white">
      <p className="text-center font-semibold text-teal-700 mb-3">ReJoyce</p>
      <h1 className="text-center text-3xl font-bold text-slate-800">{method === "email" && sent ? "Check your email" : "Welcome back"}</h1>
      <p className="text-center text-slate-600 mt-3 mb-7">{method === "password" ? "Enter your email and password." : sent ? `If your account is active, we’ll send a code to ${email}.` : "Enter your email to get a sign-in code."}</p>
      {recovery && <p className="mb-5 text-sm text-slate-600">Sign in with an email code, then set a password in Profile.</p>}
      <form onSubmit={event => { event.preventDefault(); void (method === "password" ? signInPassword() : sent ? verifyCode() : sendCode()) }}>
        {sent ? <>
          <label htmlFor="email-code" className="block text-sm font-medium text-slate-700 mb-2">Email code</label>
          <input id="email-code" key="code" autoFocus required type="text" inputMode="numeric" autoComplete="one-time-code" pattern="([0-9]{6}|[0-9]{8})" maxLength={8} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} disabled={busy} className="w-full p-4 rounded-xl border border-slate-300 text-center text-2xl tracking-widest" />
          <p className="mt-2 text-sm text-slate-500">Enter the code from your email.</p>
        </> : <>
          <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 mb-2">Email address</label>
          <input id="login-email" key="email" autoFocus required type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} className="w-full p-4 rounded-xl border border-slate-300" />
        </>}
        {method === "password" && <div className="mt-4"><label htmlFor="login-password" className="block text-sm font-medium text-slate-700 mb-2">Password</label><input id="login-password" type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={e => { setPassword(e.target.value); setError("") }} disabled={busy} className="w-full p-4 rounded-xl border border-slate-300" /></div>}
        {method === "password" && passwordRemaining > 0 && <p role="status" className="mt-4 text-sm text-slate-600">Try password sign-in again in {passwordRemaining} seconds.</p>}
        {method === "email" && remaining > 0 && <p role="status" aria-live="polite" className="mt-4 text-sm text-slate-600">{sent
          ? <>We sent your code. You can request another in <strong>{remaining} seconds</strong>.</>
          : <>For your security, please wait <strong>{remaining} seconds</strong> before requesting a code.</>}</p>}
        {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
        <button disabled={busy || (method === "password" && passwordRemaining > 0) || (method === "email" && ((sent && ![6, 8].includes(code.length)) || (!sent && remaining > 0)))} className="mt-5 w-full py-4 rounded-xl font-semibold text-white bg-teal-700 disabled:opacity-50">{busy ? "Please wait…" : method === "password" ? "Sign in with password" : sent ? "Sign in" : remaining > 0 ? `Try again in ${remaining}s` : "Send sign-in code"}</button>
      </form>
      {sent && <div className="mt-5 flex flex-col gap-3 text-center text-sm">
        <button disabled={busy || remaining > 0} onClick={() => void sendCode()} className="rj-button rj-button-secondary rj-button-action rounded-full">{remaining > 0 ? `Send another code in ${remaining}s` : "Send another code"}</button>
        <button disabled={busy} onClick={() => { setSent(false); setCode(""); setError(""); setResendAt(0) }} className="rj-button rj-button-secondary rj-button-action rounded-full">Use a different email</button>
      </div>}
      {!demoStaff && <div className="mt-5 flex flex-col gap-3 text-center text-sm">
        <button type="button" disabled={busy} onClick={swapMethod} className="rj-button rj-button-secondary rj-button-action rounded-full">{method === "email" ? "Use password instead" : "Use email code instead"}</button>
        {method === "password" && <button type="button" disabled={busy} onClick={() => { swapMethod(); setRecovery(true) }} className="rj-button rj-button-secondary rj-button-action rounded-full">Forgot password or haven’t set one up?</button>}
      </div>}
      {demoStaff ? <div className="mt-8 text-center text-sm"><Link href="/login" className="rj-button rj-button-secondary rj-button-action rounded-full">Back to demo welcome</Link></div> : <div className="mt-8 text-center text-sm text-slate-600"><p>New to ReJoyce?</p><Link href="/onboarding-owner" className="rj-button rj-button-secondary rj-button-action rounded-full mt-2">Create a workspace</Link></div>}
    </section>
    <style jsx>{`
      @property --rejoyce-login-angle {
        syntax: "<angle>";
        inherits: false;
        initial-value: 0deg;
      }

      .login-gradient {
        background-image:
          radial-gradient(ellipse at center, rgb(255 255 255 / 45%), transparent 72%),
          conic-gradient(
            from calc(135deg + var(--rejoyce-login-angle, 0deg)),
            #fef3b8,
            #fce1ed 25%,
            #e2e5fd 50%,
            #dbeafe 72%,
            #fef3b8
          );
      }

      @media (prefers-reduced-motion: no-preference) {
        .login-gradient {
          animation: login-gradient-sweep 16s linear infinite;
        }
      }

      @keyframes login-gradient-sweep {
        to { --rejoyce-login-angle: 360deg; }
      }
    `}</style>
  </main>
}
