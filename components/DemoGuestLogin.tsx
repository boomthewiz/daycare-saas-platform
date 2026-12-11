"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { supabase } from "@/lib/supabase"

export default function DemoGuestLogin() {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function startDemo() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError("")
    let leaving = false
    try {
      const response = await fetch("/api/demo-session", { method: "POST", cache: "no-store", credentials: "same-origin" })
      if (response.status === 429) {
        setError("The demo is at capacity. Open a walkthrough or try again later.")
        return
      }
      if (!response.ok) throw new Error("Demo session unavailable")
      const result = await response.json()
      if (typeof result?.session?.access_token !== "string" || typeof result?.session?.refresh_token !== "string") {
        throw new Error("Demo session unavailable")
      }
      const { error: authError } = await supabase.auth.setSession(result.session)
      if (authError) throw authError
      window.location.replace("/dashboard")
      leaving = true
    } catch {
      setError("We couldn’t start a demo session. Try again or open a walkthrough.")
    } finally {
      if (!leaving) { pending.current = false; setBusy(false) }
    }
  }

  return (
    <main className="min-h-[calc(100svh-4rem)] bg-gradient-to-br from-emerald-50 via-white to-violet-100 px-4 py-10 sm:px-8 sm:py-16">
      <section aria-labelledby="demo-welcome" className="mx-auto w-full max-w-lg rounded-3xl border border-teal-100 bg-white p-6 shadow-sm sm:p-10">
        <p className="mb-3 text-sm font-semibold text-teal-800">ReJoyce sandbox</p>
        <h1 id="demo-welcome" className="rj-heading-1">Welcome to the ReJoyce Demo</h1>
        <p className="mt-3 text-slate-700">Take a shift in Sunshine Classroom. Try checking in a sample child, completing a task, or exploring the meal workflow.</p>
        <p className="mt-3 text-sm text-slate-600">We’ll sign you in to your own temporary practice workspace. No email or password needed. Sessions last up to 30 minutes and end after 5 minutes of inactivity. Use fictional information only.</p>
        <button type="button" disabled={busy} aria-busy={busy} onClick={() => void startDemo()} className="rj-button rj-button-primary mt-6 flex min-h-11 w-full justify-center">
          {busy ? "Preparing your demo…" : "Sign in to the demo"}
        </button>
        {error && <p className="mt-3 text-sm font-semibold text-red-800" role="alert">{error}</p>}
        <nav aria-label="Demo alternatives" className="mt-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3 text-sm">
          <Link className="inline-flex min-h-11 items-center font-semibold text-teal-800 underline" href="/demo">Open a walkthrough instead</Link>
          <Link className="inline-flex min-h-11 items-center text-slate-700 underline" href="/login?mode=staff">Existing demo account</Link>
        </nav>
      </section>
    </main>
  )
}
