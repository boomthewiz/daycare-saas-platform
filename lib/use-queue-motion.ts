"use client"

import { useLayoutEffect, useRef } from "react"

// Animate confirmed DOM order changes, without moving focus or changing the semantic order.
export function useQueueMotion<T extends HTMLElement>(scope: string) {
  const container = useRef<T | null>(null)
  const previous = useRef<{ scope: string; keys: string[]; rects: Map<string, DOMRect> } | null>(null)
  const running = useRef<Animation[]>([])
  useLayoutEffect(() => {
    const elements = Array.from(container.current?.querySelectorAll<HTMLElement>("[data-queue-row]") ?? [])
    const keys = elements.map(element => element.dataset.queueRow!)
    const old = previous.current
    const changed = !old || old.scope !== scope || keys.join("\u0000") !== old.keys.join("\u0000")
    if (changed) {
      running.current.forEach(animation => animation.cancel())
      running.current = []
    }
    const rects = new Map(elements.map(element => [element.dataset.queueRow!, element.getBoundingClientRect()]))
    if (changed) {
      previous.current = { scope, keys, rects }
      if (old?.scope !== scope || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
      for (const element of elements) {
        const key = element.dataset.queueRow!
        const before = old.rects.get(key), after = rects.get(key)!
        if (!before || typeof element.animate !== "function") continue
        const x = before.left - after.left, y = before.top - after.top
        if (Math.abs(x) < 1 && Math.abs(y) < 1) continue
        running.current.push(element.animate([
          { transform: `translate(${x}px, ${y}px)` }, { transform: "none" }
        ], { duration: 230, easing: "cubic-bezier(.2,.75,.25,1)" }))
      }
    } else if (!running.current.some(animation => animation.playState === "running")) {
      previous.current = { scope, keys, rects }
    }
  })
  useLayoutEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    const stop = () => { running.current.forEach(animation => animation.cancel()); running.current = [] }
    const change = () => { if (motion.matches) stop() }
    motion.addEventListener("change", change)
    return () => { stop(); motion.removeEventListener("change", change); previous.current = null }
  }, [])
  return container
}
