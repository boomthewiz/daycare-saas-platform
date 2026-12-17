"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { isDemoEnvironment } from "@/lib/demo-environment"
import { supabase } from "@/lib/supabase"

const requestUrl = "mailto:support@rejoyceapp.com?subject=ReJoyce%20ABA%20add-on%20access%20request"

export default function OwnerAddons() {
  const [enabled, setEnabled] = useState<boolean | null>(null)

  useEffect(() => {
    if (isDemoEnvironment) return
    const abort = new AbortController()
    let generation = 0
    async function refresh() {
      const request = ++generation
      try {
        const { data, error } = await supabase.rpc("owner_addon_catalog").abortSignal(abort.signal)
        if (abort.signal.aborted || request !== generation) return
        setEnabled(!error && typeof data?.abaEnabled === "boolean" ? data.abaEnabled : null)
      } catch {
        if (!abort.signal.aborted && request === generation) setEnabled(null)
      }
    }
    function check() { if (!document.hidden) void refresh() }
    let viewer = ""
    let authTimer: number | undefined
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextViewer = session?.user.id ?? ""
      if (nextViewer === viewer) return
      viewer = nextViewer
      generation++
      setEnabled(null)
      window.clearTimeout(authTimer)
      if (viewer) authTimer = window.setTimeout(() => void refresh(), 0)
    })
    window.addEventListener("focus", check)
    const timer = window.setInterval(check, 60000)
    return () => {
      abort.abort()
      subscription.unsubscribe()
      window.clearTimeout(authTimer)
      window.removeEventListener("focus", check)
      window.clearInterval(timer)
    }
  }, [])

  if (isDemoEnvironment || enabled === null) return null

  return (
    <section className="rj-card space-y-3 p-4 sm:p-6" aria-labelledby="billing-addons-heading">
      <h2 className="rj-heading-2" id="billing-addons-heading">Add-ons</h2>
      <h3 className="font-semibold">ABA workflows</h3>
      <p><strong>{enabled ? "Enabled for your center" : "Not enabled"}</strong></p>
      <p>ABA adds session planning and reviewed reports for the center. Staff still need individual clinical permissions.</p>
      <div className="flex flex-wrap gap-3">
        <Link className="rj-button rj-button-secondary" href="/demo/aba">See fictional ABA examples</Link>
        {!enabled && <a className="rj-button rj-button-secondary" href={requestUrl}>Request ABA access</a>}
      </div>
      {!enabled && <p className="text-sm">Opens a draft email to ReJoyce Support. No payment is taken. Please don’t include children’s or staff records.</p>}
    </section>
  )
}
