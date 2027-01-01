"use client"

import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useBranches } from "@/components/BranchProvider"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { watchWorkspaceReady, workspaceContentReady } from "@/lib/workspace-motion"
import { navigationItems } from "@/config/navigation"

export default function useWorkspaceMotion(separateWorkspace: boolean) {
  const pathname = usePathname()
  const router = useRouter()
  const { data: access } = useEffectiveCapabilities()
  const { selectedBranchId } = useBranches()
  const transition = useRef<{ to: string; stop: () => void } | null>(null)
  const previousPath = useRef(pathname)
  const [pending, setPending] = useState<{ from: string; to: string } | null>(null)

  const begin = useCallback((shell: HTMLElement, from: string, to: string, sidebarPending: boolean) => {
    transition.current?.stop()
    const root = document.documentElement
    if (sidebarPending) setPending({ from, to })
    root.dataset.workspaceTransition = ""
    let disconnect = () => {}
    let timer = 0
    const stop = () => {
      disconnect()
      window.clearTimeout(timer)
      if (transition.current?.stop !== stop) return
      transition.current = null
      delete root.dataset.workspaceTransition
      delete shell.dataset.workspaceEnter
      if (sidebarPending) setPending(null)
    }
    transition.current = { to, stop }
    // Animate only the committed destination, after its existing readiness
    // marker (when present). No cloned old page, remount, or content snapshot
    // ever paints over the navigation rail or locked workspace.
    disconnect = watchWorkspaceReady(shell, to, ready => {
      if (transition.current?.stop !== stop) return
      if (!ready || window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        shell.closest("[inert], [hidden], [aria-hidden=true]")) {
        stop()
        return
      }
      shell.dataset.workspaceEnter = ""
      timer = window.setTimeout(stop, 210)
    })
  }, [])

  useLayoutEffect(() => {
    const invalidate = () => transition.current?.stop()
    const onDevice = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== "unlocked") invalidate()
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    const onMotion = () => { if (motion.matches) invalidate() }
    window.addEventListener("rejoyce:device-state", onDevice)
    window.addEventListener("rejoyce:capabilities-changed", invalidate)
    window.addEventListener("rejoyce:branches-changed", invalidate)
    window.addEventListener("popstate", invalidate)
    window.addEventListener("pagehide", invalidate)
    motion.addEventListener("change", onMotion)
    return () => {
      invalidate()
      window.removeEventListener("rejoyce:device-state", onDevice)
      window.removeEventListener("rejoyce:capabilities-changed", invalidate)
      window.removeEventListener("rejoyce:branches-changed", invalidate)
      window.removeEventListener("popstate", invalidate)
      window.removeEventListener("pagehide", invalidate)
      motion.removeEventListener("change", onMotion)
    }
  }, [access, selectedBranchId])

  // Internal links, mobile drawer destinations, nested setup/schedule pages
  // and browser history use the same path-change entry treatment. Search
  // params, refreshed task/attendance records and equal-path navigation do
  // not trigger it. The desktop sidebar keeps its pre-commit pending cue.
  useLayoutEffect(() => {
    const from = previousPath.current
    previousPath.current = pathname
    if (from === pathname || transition.current?.to === pathname) return
    transition.current?.stop()
    const shell = document.querySelector<HTMLElement>("[data-workspace-content]")
    if (!access || !shell || window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      shell.closest("[inert], [hidden], [aria-hidden=true]")) return
    begin(shell, from, pathname, false)
  }, [pathname, access, begin])

  function navigate(href: string, event: { preventDefault: () => void }) {
    transition.current?.stop()
    const shell = document.querySelector<HTMLElement>("[data-workspace-content]")
    const destination = navigationItems.find(item => item.href === href)
    if (!access || !shell || href === pathname || separateWorkspace ||
      !destination ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.querySelector("dialog[open]") ||
      !workspaceContentReady(shell, pathname)) return
    event.preventDefault()
    begin(shell, pathname, href, true)
    router.push(href)
  }
  return { navigate, pending }
}
