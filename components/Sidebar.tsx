"use client"

import { useId, useLayoutEffect, useMemo, useRef } from "react"
import { usePathname } from "next/navigation"
import Link from "next/link"
import { usePortal } from "@/components/PortalProvider"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import {
  ChevronDown,
  LoaderCircle,
} from "lucide-react"

import { navigationItems, type NavigationItem } from "@/config/navigation"
import styles from "./WorkspaceChrome.module.css"

const directLinks = ["/dashboard", "/my-sessions", "/tasks", "/attendance", "/meals"]
const groups = [
  { name: "Schedule", links: ["/schedule", "/schedule/staff", "/schedule/activities", "/schedule/aba"], singleLinkLabel: "Schedule" },
  { name: "People", links: ["/team-management", "/classes", "/access-requests"] },
  { name: "Organization", links: ["/setup", "/billing"] },
  { name: "Reporting", links: ["/reports", "/reviews"] },
]
const groupedLinks = new Set(groups.flatMap(group => group.links))

export default function Sidebar({ sticky = false, mobile = false, collapsed = false, onNavigate, pending }: {
  sticky?: boolean
  mobile?: boolean
  collapsed?: boolean
  onNavigate?: (href: string, event: { preventDefault: () => void }) => void
  pending?: { from: string; to: string } | null
}) {
  const { t } = usePortal()
  const pathname = usePathname()
  const accordionName = useId()
  const nav = useRef<HTMLElement>(null)
  const highlight = useRef<HTMLSpanElement>(null)


  const { data: capabilities, loading: loadingPermissions, error, refresh } = useEffectiveCapabilities()
  const isOwner = capabilities?.owner === true
  const visibleNavItems = useMemo(() => loadingPermissions ? [] : navigationItems.filter(item =>
    (item.permission === null || capabilities?.[item.permission] === true) && (!item.clinicalOnly || capabilities?.clinical === true)
  ), [capabilities, loadingPermissions])
  const activeRoute = (path: string) => visibleNavItems
    .filter(item => path === item.href || path.startsWith(`${item.href}/`) || (item.href === "/schedule" && (path === "/sessions" || path.startsWith("/sessions/"))))
    .sort((first, second) => second.href.length - first.href.length)[0]?.href
  const activeHref = activeRoute(pathname)
  const highlightedHref = pending ? activeRoute(pending.from) : activeHref

  useLayoutEffect(() => {
    const group = nav.current?.querySelector('[aria-current="page"]')?.closest("details")
    if (group) group.open = true
  }, [activeHref, pathname])

  useLayoutEffect(() => {
    const container = nav.current
    const indicator = highlight.current
    if (!container || !indicator) return
    const active = [...container.querySelectorAll<HTMLElement>("[data-sidebar-route]")]
      .find(row => row.dataset.sidebarRoute === highlightedHref)
    if (!active) {
      indicator.hidden = true
      return
    }
    const group = active.closest("details")
    const summary = group?.querySelector("summary")
    const position = () => {
      const target = group && (collapsed || !group.open) && summary ? summary : active
      const row = target.getBoundingClientRect()
      const bounds = container.getBoundingClientRect()
      indicator.style.transform = `translateY(${row.top - bounds.top}px)`
      indicator.style.height = `${row.height}px`
      indicator.hidden = row.height === 0
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(container)
    observer.observe(active)
    group?.addEventListener("toggle", position)
    return () => {
      observer.disconnect()
      group?.removeEventListener("toggle", position)
    }
  }, [collapsed, highlightedHref, visibleNavItems])

  function renderLink(item: NavigationItem) {
    const Icon = item.icon
    const label = item.href === "/schedule/aba" ? item.name : t(item.name)

    const isActive = item.href === activeHref

    return (
      <Link
        key={item.href}
        href={item.href}
        data-sidebar-route={item.href}
        onNavigate={event => onNavigate?.(item.href, event)}
        aria-label={label}
        aria-current={
          isActive ? "page" : undefined
        }
        title={label}
        className={`${styles.navItem} relative flex ${mobile ? "flex-row justify-start gap-3" : "flex-col items-center justify-center gap-1 sm:flex-row sm:gap-3 sm:px-4"} px-2 py-3 rounded-xl ${
          collapsed
            ? "justify-center"
            : "sm:justify-start"
        }`}
      >
        <Icon
          size={20}
          strokeWidth={2}
          className="shrink-0"
        />

        <span className={`${styles.navLabel} min-w-0 leading-tight ${mobile ? "break-words text-left text-base" : collapsed ? "hidden" : "truncate text-base"}`}>{label}</span>
        {pending?.to === item.href && <span className="rj-sidebar-pending" role="status"><span className="sr-only">Loading {label}</span></span>}
      </Link>
    )
  }

  return (
    <aside
      className={`${styles.sidebar} ${sticky ? "sticky top-0 h-dvh overflow-y-auto" : "min-h-[calc(100dvh-4rem)]"} ${mobile ? "w-full" : "w-20"} shrink-0 border-r flex flex-col ${
        mobile ? "" : collapsed ? "sm:w-20" : "sm:w-64"
      }`}
    >
      {error && <button className="rj-button rj-button-secondary rj-button-action rounded-full" onClick={() => void refresh()}>Retry access check</button>}
      {/* Navigation */}
      <nav
        ref={nav}
        className={`${mobile ? styles.mobileNav : ""} relative isolate flex flex-col gap-2 px-2 pt-3`}
        aria-label="Main navigation"
      >
        {!mobile && <span ref={highlight} hidden aria-hidden="true" className="rj-sidebar-highlight" />}
        {loadingPermissions ? (
          <div className="flex justify-center py-4">
            <LoaderCircle
              size={20}
              className="animate-spin text-gray-400"
            />
          </div>
        ) : (
          <>
            {visibleNavItems.filter(item => directLinks.includes(item.href)).sort((a, b) => directLinks.indexOf(a.href) - directLinks.indexOf(b.href)).map(renderLink)}
            {groups.map(({ name, links, singleLinkLabel }) => {
              const items = links.flatMap(href => visibleNavItems.filter(item => item.href === href))
              if (items.length < 2) return items.map(item => renderLink(singleLinkLabel ? { ...item, name: singleLinkLabel } : item))

              const Icon = items[0].icon
              const active = items.some(item => item.href === activeHref)
              return (
                <details className="rj-sidebar-submenu" key={name} name={accordionName}>
                  <summary
                    title={t(name)}
                    aria-label={t(name)}
                    className={`${styles.navItem} relative flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-xl px-2 py-3 [&::-webkit-details-marker]:hidden ${mobile ? "justify-start" : collapsed ? "justify-center" : "sm:justify-start sm:px-4"} ${active ? "font-semibold" : ""}`}
                  >
                    <Icon size={20} className="shrink-0" aria-hidden="true" />
                    <span className={`${styles.navLabel} min-w-0 leading-tight ${mobile ? "break-words" : collapsed ? "sr-only" : "truncate text-base"}`}>{t(name)}</span>
                    {!collapsed && <ChevronDown size={14} className="rj-sidebar-chevron ml-auto shrink-0" aria-hidden="true" />}
                  </summary>
                  <div className={`${styles.submenu} ${collapsed ? "hidden" : "ml-4 flex flex-col gap-1 border-l"}`}>
                    {items.map(renderLink)}
                  </div>
                </details>
              )
            })}
            {visibleNavItems.filter(item => !directLinks.includes(item.href) && !groupedLinks.has(item.href)).map(renderLink)}
          </>
        )}
      </nav>

      {!mobile && !collapsed && (
        <div className={`${styles.role} mt-auto p-4 text-sm`}>
          {isOwner ? "Owner Mode" : "Staff Mode"}
        </div>
      )}
      <style jsx global>{`
        .rj-sidebar-submenu[open] > summary > .rj-sidebar-chevron {
          transform: rotate(180deg);
        }

        @media (prefers-reduced-motion: no-preference) {
          .rj-sidebar-submenu > summary > .rj-sidebar-chevron {
            transition: transform 180ms ease-out;
          }

          @supports (interpolate-size: allow-keywords) and
                    (transition-behavior: allow-discrete) and
                    selector(details::details-content) {
            .rj-sidebar-submenu::details-content {
              interpolate-size: allow-keywords;
              block-size: 0;
              overflow: clip;
              transition: block-size 180ms ease-out, content-visibility 180ms allow-discrete;
            }

            .rj-sidebar-submenu[open]::details-content {
              block-size: auto;
            }
          }
        }
      `}</style>
    </aside>
  )
}
