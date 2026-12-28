"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { supabase } from "@/lib/supabase"

const roles = [
  { id: "owner", name: "Owner", details: "Explore how the whole center runs." },
  { id: "admin", name: "Admin", details: "Coordinate classrooms and staff." },
  { id: "teacher", name: "Teacher", details: "Check in children and complete tasks." },
] as const

type DemoRole = typeof roles[number]["id"]

export default function DemoGuestLogin() {
  const pending = useRef(false)
  const [busy, setBusy] = useState<DemoRole | null>(null)
  const [error, setError] = useState("")

  async function startDemo(role: DemoRole) {
    if (pending.current) return
    pending.current = true
    setBusy(role)
    setError("")
    let leaving = false
    try {
      const response = await fetch(`/api/demo-session?role=${role}`, { method: "POST", cache: "no-store", credentials: "same-origin" })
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
      if (!leaving) { pending.current = false; setBusy(null) }
    }
  }

  return (
    <main className="min-h-[calc(100svh-4rem)] bg-gradient-to-br from-emerald-50 via-white to-violet-100 px-4 py-10 sm:px-8 sm:py-16">
      <section aria-labelledby="demo-welcome" className="mx-auto w-full max-w-lg rounded-3xl border border-teal-100 bg-white p-6 shadow-sm sm:p-10">
        <p className="mb-3 text-sm font-semibold text-teal-800">ReJoyce sandbox</p>
        <h1 id="demo-welcome" className="rj-heading-1">Welcome to the ReJoyce Demo</h1>
        <p className="mt-3 text-slate-700">Choose a role to try your own copy of Sunshine Classroom. No signup needed.</p>
        <div aria-label="Choose a demo role" role="group" className="mt-6 grid gap-3">
          {roles.map((role) => (
            <button key={role.id} type="button" disabled={busy !== null} aria-busy={busy === role.id}
              aria-label={role.name} aria-describedby={`demo-role-${role.id}`}
              onClick={() => void startDemo(role.id)}
              className="min-h-16 rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-left text-teal-950 hover:bg-teal-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-65">
              <span className="block font-semibold">{role.name}</span>
              <span id={`demo-role-${role.id}`} className="block text-sm">{role.details}</span>
            </button>
          ))}
        </div>
        {busy && <p className="mt-3 text-sm text-slate-700" role="status">Preparing your private workspace…</p>}
        {error && <>
          <p className="mt-3 text-sm font-semibold text-red-800" role="alert">{error}</p>
          <Link className="mt-2 rj-button rj-button-secondary rj-button-action rounded-full" href="/demo#tour-daily">Watch the daily checklist walkthrough</Link>
        </>}
        <p className="mt-5 text-sm text-slate-600">Use fictional information only. Sessions last up to 30 minutes and end after 5 minutes of inactivity.</p>
      </section>
    </main>
  )
}
