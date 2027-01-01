"use client"

import { useEffect, useRef } from "react"
import Link from "next/link"
import NeedsAttention from "@/components/NeedsAttention"
import TeacherMyDay from "@/components/TeacherMyDay"
import { ArrowRight, ArrowUpRight, CalendarDays, ChevronRight, ListChecks } from "lucide-react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { usePortal } from "@/components/PortalProvider"
import { useWorkspaceName } from "@/components/WorkspaceIdentity"
import { navigationItems, type NavigationItem } from "@/config/navigation"
import styles from "./dashboard.module.css"

const dailyRoutes = ["/attendance", "/meals", "/classes", "/my-sessions"]
const programRoutes = ["/access-requests", "/team-management", "/reports"]

function DashboardLinks({ title, routes }: { title: string; routes: string[] }) {
  const { data: capabilities } = useEffectiveCapabilities()
  const { t } = usePortal()
  const links = routes
    .map(route => navigationItems.find(item => item.href === route))
    .filter((item): item is NavigationItem =>
      Boolean(item && (!item.permission || capabilities?.[item.permission])),
    )
  const section = useRef<HTMLElement>(null)
  const linkCount = links.length

  useEffect(() => {
    const container = section.current
    if (!container || !("IntersectionObserver" in window)) return
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)")
    const observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue
        observer.unobserve(target)
        if (motion.matches && !target.matches(":focus-within")) {
          target.setAttribute("data-entered", "")
        }
      }
    }, { threshold: 0.1 })

    container.querySelectorAll("[data-dashboard-link]:not([data-entered])").forEach(link => observer.observe(link))
    return () => observer.disconnect()
  }, [linkCount, capabilities])

  if (!linkCount) return null

  return (
    <section ref={section} className={styles.section} aria-label={title}>
      <h2 className="rj-heading-2">{title}</h2>
      <ul className={styles.grid}>
        {links.map(({ name, href, icon: Icon }) => (
          <li key={href} data-dashboard-link>
            <Link href={href} className={styles.tile}>
              <span className={styles.icon}><Icon size={22} aria-hidden="true" /></span>
              <span className={styles.tileCopy}>
                <span className={styles.tileTitle}>{t(name)}</span>
              </span>
              <ArrowUpRight className={styles.arrow} size={18} aria-hidden="true" />
              <ChevronRight className={styles.mobileArrow} size={18} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function DashboardPage() {
  const name = useWorkspaceName()
  const { data: caps } = useEffectiveCapabilities()
  // The handoff-enabled frontline home is a personal workspace, not an
  // administrative dashboard. Keep the original admin and older-contract view.
  if (caps?.handoffs === true && !caps.owner && !caps.adminDailySummary) {
    return <div className={styles.dashboard} data-workspace-ready="/dashboard">
      <TeacherMyDay key={JSON.stringify([caps.organizationId, caps.userId, caps.reportingToday, caps.reportingTimezone, caps.attendance, caps.meals, caps.clinical, caps.canWrite])} caps={caps} name={name} />
      <DashboardLinks title="Other daily care" routes={["/classes"]} />
      <DashboardLinks title="Program management" routes={programRoutes} />
    </div>
  }

  return (
    <div className={styles.dashboard} data-workspace-ready="/dashboard">
      <section className={`rj-workspace-wash ${styles.hero}`} aria-labelledby="dashboard-title">
        <h1 id="dashboard-title" className={styles.title}>Welcome back{name ? `, ${name}` : ""}.</h1>
        <div className={styles.actions}>
          <Link href="/tasks" className="rj-button rj-button-primary">
            <ListChecks size={19} aria-hidden="true" />
            View Tasks
            <ArrowRight className={styles.taskArrow} size={17} aria-hidden="true" />
          </Link>
          <Link href="/schedule" className="rj-button rj-button-secondary">
            <CalendarDays size={19} aria-hidden="true" />
            Open Calendar
          </Link>
        </div>
      </section>
      <NeedsAttention />
      <DashboardLinks title="Daily care" routes={dailyRoutes} />
      <DashboardLinks title="Program management" routes={programRoutes} />
    </div>
  )
}
