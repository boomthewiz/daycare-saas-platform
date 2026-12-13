"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"

export default function ScheduleNavigation() {
  const path = usePathname()
  const { data: caps } = useEffectiveCapabilities()
  const links = [{ href: "/schedule", name: "Calendar" }]
  if (caps?.sessions) {
    links.push({ href: "/schedule/staff", name: "Staff schedules" })
    links.push({ href: "/schedule/activities", name: "Classes & activities" })
    if (caps.clinical) links.push({ href: "/schedule/aba", name: "ABA sessions" })
  }
  return <nav aria-label="Schedule sections" className="rj-card flex flex-wrap gap-2 p-2">
    {links.map(({ href, name }) => <Link key={href} href={href}
      aria-current={path === href ? "page" : undefined}
      className={`rj-button rj-button-action ${path === href ? "rj-button-primary" : "rj-button-secondary"}`}>{name}</Link>)}
  </nav>
}
