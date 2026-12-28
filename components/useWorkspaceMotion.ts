"use client"

import { useLayoutEffect, useRef, useState } from "react"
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
  const cancel = useRef<(() => void) | null>(null)
  const [pending, setPending] = useState<{ from: string; to: string } | null>(null)

  useLayoutEffect(() => {
    const invalidate = () => cancel.current?.()
    const onDevice = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== "unlocked") invalidate()
    }
    window.addEventListener("rejoyce:device-state", onDevice)
    window.addEventListener("rejoyce:capabilities-changed", invalidate)
    window.addEventListener("rejoyce:branches-changed", invalidate)
    window.addEventListener("popstate", invalidate)
    window.addEventListener("pagehide", invalidate)
    return () => {
      invalidate()
      window.removeEventListener("rejoyce:device-state", onDevice)
      window.removeEventListener("rejoyce:capabilities-changed", invalidate)
      window.removeEventListener("rejoyce:branches-changed", invalidate)
      window.removeEventListener("popstate", invalidate)
      window.removeEventListener("pagehide", invalidate)
    }
  }, [access, selectedBranchId])

  function navigate(href: string, event: { preventDefault: () => void }) {
    cancel.current?.()
    const shell = document.querySelector<HTMLElement>("[data-workspace-content]")
    const destination = navigationItems.find(item => item.href === href)
    if (!access || !shell || href === pathname || separateWorkspace ||
      !destination ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.querySelector("dialog[open]") ||
      !workspaceContentReady(shell, pathname)) return

    event.preventDefault()
    setPending({ from: pathname, to: href })
    const root = document.documentElement
    root.dataset.workspaceTransition = ""
    // A browser View Transition snapshot is painted above normal stacking
    // contexts, including the hover-expanded sidebar. Animate the actual
    // page in place instead, after its existing readiness signal arrives.
    let disconnect = () => {}
    let timer = 0
    const stop = () => {
      disconnect()
      window.clearTimeout(timer)
      if (cancel.current !== stop) return
      cancel.current = null
      delete root.dataset.workspaceTransition
      delete shell.dataset.workspaceEnter
      setPending(null)
    }
    cancel.current = stop
    disconnect = watchWorkspaceReady(shell, href, ready => {
      if (cancel.current !== stop) return
      if (!ready || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        stop()
        return
      }
      shell.dataset.workspaceEnter = ""
      timer = window.setTimeout(stop, 180)
    })
    router.push(href)
  }
  return { navigate, pending }
}
