"use client"

import { useEffect, useRef, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { deepFocusRepeatEvent, isDeepFocusToken } from "@/lib/deep-focus"

const targetAttribute = "data-workspace-focus-target"
const routeUrl = () => window.location.pathname + window.location.search

export default function WorkspaceDeepFocus() {
  const path = usePathname()
  const query = useSearchParams().toString()
  const focus = new URLSearchParams(query).get("focus")
  const beacon = useRef<HTMLSpanElement>(null)
  const restoration = useRef("")
  const last = useRef("")
  const skipped = useRef("")
  const [repeat, setRepeat] = useState(0)

  useEffect(() => {
    const mark = () => { restoration.current = routeUrl() }
    const refocus = () => { skipped.current = ""; setRepeat(n => n + 1) }
    window.addEventListener("popstate", mark)
    window.addEventListener(deepFocusRepeatEvent, refocus)
    return () => {
      window.removeEventListener("popstate", mark)
      window.removeEventListener(deepFocusRepeatEvent, refocus)
    }
  }, [])

  useEffect(() => {
    const url = routeUrl()
    const isRestore = restoration.current === url || (!last.current &&
      (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "back_forward")
    if (skipped.current !== url) skipped.current = ""
    if (isRestore) skipped.current = url
    last.current = url
    restoration.current = ""
    const workspace = beacon.current?.parentElement
    if (skipped.current === url || !workspace || !isDeepFocusToken(focus)) return

    let frame = 0
    let timer = 0
    let finished = false
    const cancelEvents = ["pointerdown", "keydown", "wheel", "touchstart"] as const

    function stop() {
      finished = true
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      observer.disconnect()
      for (const event of cancelEvents) document.removeEventListener(event, stop, true)
    }

    function attempt() {
      if (finished || routeUrl() !== url) return
      const target = workspace?.querySelector<HTMLElement>(`[${targetAttribute}="${focus}"]`)
      if (!target || !target.getClientRects().length || target.closest("[inert], [hidden], [aria-hidden=true]")) return
      if (document.querySelector("dialog[open], [role=dialog][aria-modal=true]")) return
      stop()
      target.focus({ preventScroll: true })
      target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start", inline: "nearest" })
    }

    function queue() {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => { frame = window.requestAnimationFrame(attempt) })
    }

    const observer = new MutationObserver(queue)
    observer.observe(workspace, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: [targetAttribute, "hidden", "inert", "open", "aria-hidden"],
    })
    // During a direct route load, a form may mount before its workspace is
    // unlocked and appearance-ready. The startup wrapper is outside main;
    // observe that boundary too so its inert/hidden removal retries focus.
    const startup = workspace.closest("[data-workspace-startup]")
    if (startup) observer.observe(startup, { attributes: true, attributeFilter: ["inert", "hidden", "aria-hidden", "aria-busy", "class"] })
    // The checklist dialog lives in the header, outside main.
    const header = document.querySelector("header")
    if (header && !workspace.contains(header)) observer.observe(header, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] })
    const drawer = document.getElementById("mobile-navigation")
    if (drawer) observer.observe(drawer, { attributes: true, attributeFilter: ["open"] })
    for (const event of cancelEvents) document.addEventListener(event, stop, { capture: true, passive: true })
    timer = window.setTimeout(stop, 12000)
    queue()
    return stop
  }, [path, query, focus, repeat])

  return <span ref={beacon} hidden />
}
