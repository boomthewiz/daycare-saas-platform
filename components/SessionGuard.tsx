"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react"
import { usePathname } from "next/navigation"
import { supabase } from "@/lib/supabase"
import { sessionRequest } from "@/lib/device-session-client"
import type { DeviceState } from "@/lib/device-session-server"
import SubscriptionBanner from "@/components/SubscriptionBanner"
import MobilePinPad from "@/components/MobilePinPad"
import { isDemoEnvironment } from "@/lib/demo-environment"

const IDLE = 5 * 60 * 1000
const HEARTBEAT = 60 * 1000
const mobilePinQuery = "(pointer: coarse) and (max-width: 950px)"
const getMobilePin = () => window.matchMedia(mobilePinQuery).matches
const serverMobilePin = () => false
function subscribeMobilePin(onChange: () => void) {
  const query = window.matchMedia(mobilePinQuery)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
const publicPaths = new Set(["/demo", "/demo/aba", "/resources/daycare-shift-handoff-checklist", "/resources/workspace-help", "/login", "/set-pin", "/request-access", "/onboarding", "/onboarding-owner"])
type Screen = DeviceState["state"] | "checking" | "offline"

export default function SessionGuard({ children }: { children: React.ReactNode }) {
  const path = usePathname()
  const exempt = publicPaths.has(path)
  const [screen, setScreen] = useState<Screen>("checking")
  const [mounted, setMounted] = useState(false)
  const [curtain, setCurtain] = useState(false)
  const [identity, setIdentity] = useState("")
  const [demoGuest, setDemoGuest] = useState(false)
  const [pin, setPin] = useState("")
  const pinDraft = useRef("")
  const submittingPin = useRef(false)
  const mobilePin = useSyncExternalStore(subscribeMobilePin, getMobilePin, serverMobilePin)
  const updatePin = useCallback((value: string) => {
    pinDraft.current = value
    setPin(value)
  }, [])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const mode = useRef<Screen>("checking")
  const deadline = useRef(0)
  const lastActivity = useRef(0)
  const hiddenAt = useRef<number | null>(null)
  const lastHeartbeat = useRef(0)
  const lastCheck = useRef(0)
  const generation = useRef(0)
  const policyCache = useRef<{ enabled: boolean; checkedAt: number } | null>(null)
  const pending = useRef<number | null>(null)
  const signingOut = useRef(false)

  const show = useCallback((next: Screen) => {
    if (mode.current === next) return
    mode.current = next; setScreen(next)
    window.dispatchEvent(new CustomEvent("rejoyce:device-state", { detail: next }))
  }, [])
  const check = useCallback(async (action = "status", enteredPin?: string, forcePolicy = false) => {
    if (signingOut.current || ((action === "status" || action === "activity") && pending.current !== null)) return
    const current = ++generation.current
    pending.current = current
    const started = performance.now()
    let wasDisabled = false
    try {
      let cached = policyCache.current
      const preview = new URL(window.location.href).searchParams.get("session-policy-preview") === "1"
      wasDisabled = cached?.enabled === false && !preview
      if (forcePolicy || !cached || performance.now() - cached.checkedAt >= HEARTBEAT) {
        const response = await fetch("/api/session-policy", { cache: "no-store" })
        const policy = await response.json()
        if (!response.ok || typeof policy.enabled !== "boolean") throw new Error("Unable to check session protection.")
        if (generation.current !== current) return
        cached = { enabled: policy.enabled, checkedAt: performance.now() }
        policyCache.current = cached
      }
      const active = cached.enabled || new URL(window.location.href).searchParams.get("session-policy-preview") === "1"
      if (generation.current !== current) return
      if (active && wasDisabled) show("checking")
      setEnabled(active)
      if (!active) { setMounted(true); return }
      const state = await sessionRequest(action, enteredPin)
      if (generation.current !== current) return
      if (state.state === "unlocked") {
        const now = Date.parse(state.serverNow || "")
        const remaining = Math.min(Date.parse(state.unlockedUntil || "") - now,
          Date.parse(state.fullAuthUntil || "") - now, Date.parse(state.pinRequiredBy || "") - now)
        if (!Number.isFinite(remaining) || remaining <= 0) { show("locked"); return }
        deadline.current = started + remaining
        lastCheck.current = performance.now()
        if (action === "unlock" || lastActivity.current === 0) lastActivity.current = performance.now()
        setMounted(true)
        setError("")
      }
      show(state.state)
      if (state.state === "setup") window.location.assign("/set-pin")
    } catch (e) {
      if (generation.current !== current) return
      // A forced policy recheck failure makes the old disabled decision
      // unverified. Cover the workspace and require a fresh policy result.
      if (forcePolicy || wasDisabled) { policyCache.current = null; setEnabled(null) }
      setError(e instanceof Error ? e.message : "Unable to connect. Please try again.")
      if (action !== "unlock") show("offline")
    } finally {
      if (pending.current === current) pending.current = null
    }
  }, [show])

  const lock = useCallback(() => {
    show("locked")
    updatePin("")
    void check("lock")
  }, [check, show, updatePin])

  useEffect(() => {
    if (exempt) return
    show("checking")
    setCurtain(document.hidden)
    hiddenAt.current = document.hidden ? performance.now() : null
    lastActivity.current = 0
    lastHeartbeat.current = performance.now()
    lastCheck.current = performance.now()
    void supabase.auth.getUser().then(({ data }) => {
      setIdentity(data.user?.id || "")
      if (isDemoEnvironment) setDemoGuest(data.user?.app_metadata?.rejoyce_demo_guest === true)
    })
    void check()
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") { generation.current++; updatePin(""); setMounted(false); show("full_login") }
      if (event === "SIGNED_IN") {
        setIdentity(session?.user.id || "")
        if (isDemoEnvironment) setDemoGuest(session?.user.app_metadata?.rejoyce_demo_guest === true)
        // Never await Supabase calls from inside its auth callback.
        window.setTimeout(() => { void check() }, 0)
      }
    })
    const activity = (event: Event) => {
      if (!event.isTrusted || document.hidden || mode.current !== "unlocked") return
      const now = performance.now()
      if (now >= deadline.current || (lastActivity.current && now-lastActivity.current >= IDLE)) { lock(); return }
      lastActivity.current = now
      // Only genuine foreground interaction renews the server lease. Polls,
      // token refreshes, session timers and background tabs do not count.
      if (pending.current === null && now-lastHeartbeat.current >= HEARTBEAT) {
        lastHeartbeat.current = now
        void check("activity")
      }
    }
    const visibility = () => {
      if (document.hidden) {
        hiddenAt.current = performance.now()
        setCurtain(true)
      } else {
        const hiddenFor = hiddenAt.current === null ? 0 : performance.now()-hiddenAt.current
        hiddenAt.current = null
        const cached = policyCache.current
        const preview = new URL(window.location.href).searchParams.get("session-policy-preview") === "1"
        if (cached?.enabled === false && !preview) {
          // The disabled policy has no device lease/deadline. Applying the
          // enabled-policy deadline (initially zero) emitted a false lock
          // and discarded verified screens on every tab return.
          if (performance.now() - cached.checkedAt >= HEARTBEAT) {
            // A stale disabled decision is no longer current authority.
            setEnabled(null); show("checking")
          }
          // Revalidate even a fresh disabled policy on foreground return.
          // A newly enabled policy covers the page before its device check;
          // a failed recheck also fails closed.
          void check("status", undefined, true)
          setCurtain(false)
          return
        }
        if (hiddenFor >= IDLE || performance.now() >= deadline.current) lock()
        else void check()
        setCurtain(false)
      }
    }
    const events = ["pointerdown", "keydown", "touchstart", "wheel"]
    events.forEach(name => window.addEventListener(name, activity, { passive: true, capture: true }))
    document.addEventListener("visibilitychange", visibility)
    const timer = window.setInterval(() => {
      const now = performance.now()
      if (mode.current === "unlocked" && (now >= deadline.current || (lastActivity.current && now-lastActivity.current >= IDLE))) lock()
      else if (!document.hidden && mode.current === "unlocked" && pending.current === null && lastActivity.current > lastHeartbeat.current && now-lastHeartbeat.current >= HEARTBEAT) {
        lastHeartbeat.current = now
        void check("activity")
      }
      if (!document.hidden && !signingOut.current && pending.current === null && now-lastCheck.current >= HEARTBEAT) { lastCheck.current = now; void check() }
    }, 1000)
    return () => {
      // This is a request-generation counter, not a DOM ref. Invalidate every
      // pending response on cleanup rather than capturing an earlier value.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++
      pending.current = null
      subscription.unsubscribe()
      events.forEach(name => window.removeEventListener(name, activity, true))
      document.removeEventListener("visibilitychange", visibility)
      window.clearInterval(timer)
    }
  }, [exempt, check, lock, show, updatePin])

  const verifyPin = async (entered: string) => {
    if (submittingPin.current || busy || mode.current !== "locked" || document.hidden || !/^\d{4}$/.test(entered)) return
    submittingPin.current = true
    setBusy(true); setError("")
    updatePin(entered)
    try {
      await check("unlock", entered)
    } finally {
      updatePin("")
      submittingPin.current = false
      setBusy(false)
    }
  }
  const unlock = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void verifyPin(pinDraft.current)
  }
  const enterPin = (next: string) => {
    if (submittingPin.current || busy || next.length > 4) return
    if (next.length === 4) void verifyPin(next)
    else updatePin(next)
  }
  const dial = (key: string) => {
    enterPin(key === "delete" ? pinDraft.current.slice(0, -1) : pinDraft.current + key)
  }
  const signOut = async () => {
    if (signingOut.current) return
    signingOut.current = true
    generation.current++
    setCurtain(true)
    setBusy(true)
    try {
      await sessionRequest("logout")
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" })
      if (signOutError) throw signOutError
      setMounted(false)
      window.location.assign("/login")
    } catch {
      signingOut.current = false
      pending.current = null
      show("offline")
      setCurtain(false)
      setError("Unable to finish signing out. Please reconnect and try again.")
      setBusy(false)
    }
  }

  if (exempt) return <>{children}</>
  if (enabled === false) return <>{children}</>
  const covered = screen !== "unlocked" || curtain
  return <>
    {mounted && <div key={identity} hidden={covered} inert={covered}><SubscriptionBanner />{children}</div>}
    {!covered && <div className="fixed bottom-3 right-3 z-40 flex gap-2 rounded-full bg-white p-2 shadow border border-slate-200">
      <button className="px-3 py-1 text-sm text-slate-600" onClick={lock}>Lock</button>
      <button className="px-3 py-1 text-sm text-slate-600" onClick={signOut} disabled={busy}>Sign out</button>
    </div>}
    {covered && <main className={`fixed inset-0 z-50 grid place-items-center bg-slate-50 overflow-auto ${mobilePin ? "p-3" : "p-6"}`}>
      <section className={`w-full max-w-sm rounded-3xl border border-slate-100 bg-white shadow-sm text-center ${mobilePin ? "p-5" : "p-8"}`} aria-label="Unlock ReJoyce">
        <p className="text-sm font-semibold text-teal-700 mb-3">ReJoyce</p>
        <h1 className="text-2xl font-bold text-slate-800 mb-3">{screen === "full_login" ? "Sign in to continue" : screen === "inactive" ? "Account unavailable" : screen === "checking" || curtain ? "Checking your session…" : "Welcome back"}</h1>
        {isDemoEnvironment && demoGuest && !curtain && (screen === "locked" || screen === "full_login") && <>
          <p className="mb-4 text-slate-600">This temporary demo session has ended. Start a fresh workspace with the original sample data.</p>
          <a href="/login" className="block w-full rounded-xl bg-teal-700 py-3 font-semibold text-white">Back to demo welcome</a>
        </>}
        {!(isDemoEnvironment && demoGuest) && screen === "locked" && !curtain && <>
          {mobilePin ? <MobilePinPad entered={pin.length} busy={busy} dial={dial} /> : <form onSubmit={unlock}>
            <p className="text-slate-500 mb-6">Enter your PIN to pick up where you left off.</p>
            <label className="sr-only" htmlFor="unlock-pin">Four-digit PIN</label>
            <input id="unlock-pin" autoFocus type="password" inputMode="numeric" autoComplete="off" maxLength={4} readOnly={busy} value={pin} onChange={e => enterPin(e.target.value.replace(/\D/g,""))} className="w-full rounded-xl border p-4 text-center text-2xl tracking-widest" />
            <button disabled={busy || pin.length !== 4} className="mt-4 w-full rounded-xl bg-teal-700 py-3 font-semibold text-white disabled:opacity-50">{busy ? "Checking…" : "Unlock"}</button>
          </form>}
          <a href="/login" target="_blank" rel="noopener noreferrer" className="block mt-4 w-full rounded-xl border border-teal-700 py-3 font-semibold text-teal-800">Sign in again</a><p className="mt-2 text-xs text-slate-500">Forgot your PIN or switching accounts? Keep this tab open to preserve your work.</p>
        </>}
        {!(isDemoEnvironment && demoGuest) && screen === "full_login" && <><p className="text-slate-500 mb-5">Sign in again with an email code or password.</p><a href="/login" target="_blank" rel="noopener noreferrer" className="block rounded-xl bg-teal-700 py-3 text-white">Continue to sign in</a><p className="mt-3 text-sm text-slate-500">Keep this page open to preserve your work.</p></>}
        {screen === "inactive" && <p>Contact your administrator to restore access.</p>}
        {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
        {screen === "offline" && <button className="rj-button rj-button-secondary rj-button-action mt-4" onClick={() => void check()}>Reconnect and try again</button>}
        {!["checking"].includes(screen) && <button disabled={busy} className="mt-6 rj-button rj-button-secondary rj-button-action rounded-full" onClick={signOut}>Sign out of this device</button>}
      </section>
    </main>}
  </>
}
