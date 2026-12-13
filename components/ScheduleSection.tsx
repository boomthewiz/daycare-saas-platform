"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"

export default function ScheduleSection({ clinical = false, children }: { clinical?: boolean; children: ReactNode }) {
  const { data, loading, error, refresh } = useEffectiveCapabilities()
  if (loading) return <p role="status">Checking schedule access…</p>
  if (error) return <div className="rj-card space-y-3 p-4" role="alert"><p>Couldn’t verify schedule access.</p><button type="button" className="rj-button rj-button-secondary" onClick={() => void refresh()}>Retry access check</button></div>
  if (!data?.sessions || (clinical && !data.clinical)) return <section className="rj-card space-y-3 p-4">
    <h1 className="rj-heading-2">This schedule is unavailable with your current access</h1>
    <Link href="/schedule" className="rj-button rj-button-secondary">Open Calendar</Link>
  </section>
  return children
}
