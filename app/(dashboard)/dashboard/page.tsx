"use client"

import Link from "next/link"
import { CalendarDays } from "lucide-react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"

export default function DashboardPage() {
  const { data: capabilities } = useEffectiveCapabilities()
  return <div className="space-y-4" data-workspace-ready="/dashboard">
    {capabilities?.accessRequests && <Link href="/access-requests" className="rj-button rj-button-secondary">Pending access requests</Link>}
    <section className="rj-card flex flex-wrap items-center justify-between gap-4 p-5">
      <div><h1 className="rj-heading-2">Schedule</h1><p className="rj-caption mt-1">Find scheduled work in the Calendar.</p></div>
      <Link href="/schedule" className="rj-button rj-button-secondary"><CalendarDays size={18} aria-hidden="true" />Open Calendar</Link>
    </section>
  </div>
}
