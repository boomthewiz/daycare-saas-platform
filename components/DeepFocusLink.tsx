"use client"

import Link from "next/link"
import type { ComponentProps } from "react"
import { deepFocusHref, deepFocusRepeatEvent } from "@/lib/deep-focus"

export default function DeepFocusLink({ href, focus, onNavigate, ...props }: Omit<ComponentProps<typeof Link>, "href" | "scroll"> & { href: string; focus: string }) {
  const to = deepFocusHref(href, focus)
  return <Link {...props} href={to} scroll={false} onNavigate={event => {
    let cancelled = false
    onNavigate?.({ ...event, preventDefault: () => { cancelled = true; event.preventDefault() } })
    if (!cancelled && window.location.pathname + window.location.search === to) {
      window.dispatchEvent(new Event(deepFocusRepeatEvent))
    }
  }} />
}
