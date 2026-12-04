"use client"

import { useEffect, useState } from "react"
import { isDemoEnvironment } from "@/lib/demo-environment"
import { supabase } from "@/lib/supabase"

const requestUrl = "mailto:support@rejoyceapp.com?subject=ReJoyce%20Center%20paid%20access%20request"

export default function RequestCenterAccess() {
  const [isOwner, setIsOwner] = useState(false)

  useEffect(() => {
    if (isDemoEnvironment) return
    const abort = new AbortController()
    async function verifyOwner() {
      try {
        const { data, error } = await supabase.rpc("is_organization_owner").abortSignal(abort.signal)
        if (!abort.signal.aborted && !error) setIsOwner(data === true)
      } catch {
        // If the owner check is unavailable, leave the fallback hidden.
      }
    }
    void verifyOwner()
    return () => abort.abort()
  }, [])

  if (!isOwner || isDemoEnvironment) return null
  return <div className="space-y-2">
    <a className="rj-button rj-button-secondary" href={requestUrl}>Request paid access</a>
    <p className="text-sm">Opens a draft email to ReJoyce Support. Please don’t include children’s or staff records.</p>
  </div>
}
