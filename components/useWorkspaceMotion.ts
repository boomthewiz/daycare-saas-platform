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
      !destination || destination.separateWorkspace || !document.startViewTransition ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.querySelector("dialog[open]") ||
      !workspaceContentReady(shell, pathname)) return

    event.preventDefault()
    setPending({ from: pathname, to: href })
    const root = document.documentElement
    root.dataset.workspaceTransition = ""
    let skipped = false
    let release = () => {}
    const transition = document.startViewTransition(() => {
      if (skipped) return
      const ready = new Promise<void>(resolve => {
        const disconnect = watchWorkspaceReady(shell, href, ready => {
          if (!ready) transition.skipTransition()
          resolve()
        })
        release = () => {
          disconnect()
          resolve()
        }
      })
      router.push(href)
      return ready
    })
    const stop = () => {
      skipped = true
      transition.skipTransition()
      release()
    }
    cancel.current = stop
    void transition.ready.catch(() => {})
    void transition.finished.catch(() => {}).finally(() => {
      if (cancel.current !== stop) return
      cancel.current = null
      delete root.dataset.workspaceTransition
      setPending(null)
    })
  }
  return { navigate, pending }
}
