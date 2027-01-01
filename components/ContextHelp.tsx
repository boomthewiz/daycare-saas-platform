"use client"

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

export default function ContextHelp({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener("pointerdown", closeOutside)
    document.addEventListener("focusin", closeOutside)
    return () => {
      document.removeEventListener("pointerdown", closeOutside)
      document.removeEventListener("focusin", closeOutside)
    }
  }, [open])

  return <div ref={root} className="contents" onKeyDown={event => {
    if (event.key !== "Escape" || !open) return
    event.preventDefault()
    event.stopPropagation()
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }}>
    <button ref={trigger} type="button" aria-label={label} aria-expanded={open} aria-controls={id}
      className="inline-grid size-11 shrink-0 place-items-center rounded-full text-teal-900 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
      onClick={() => setOpen(previous => !previous)}>
      <span aria-hidden="true" className="grid size-5 place-items-center rounded-full border border-current text-xs font-bold">?</span>
    </button>
    <div id={id} data-workspace-disclosure aria-hidden={!open} inert={!open} className="basis-full">
      <div className="min-h-0 overflow-hidden"><div className="mt-1 max-w-sm rounded-xl border border-teal-100 bg-teal-50 p-3 text-sm leading-relaxed text-slate-900">{children}</div></div>
    </div>
  </div>
}


// Lightweight non-interactive help. Legacy ContextHelp remains an inline
// disclosure for existing routes; migrate supplementary copy to this pattern.
export function ContextTooltip({ label, children, text, symbol }: { label: string; children: string; text?: string; symbol?: ReactNode }) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false), [target, setTarget] = useState<HTMLElement | null>(null)
  const hoverTrigger = useRef(false), hoverTip = useRef(false), focused = useRef(false), pinned = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearTimer = useCallback(() => { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null } }, [])
  const dismiss = useCallback(() => { clearTimer(); pinned.current = false; hoverTip.current = false; setOpen(false) }, [clearTimer])
  const reveal = (button: HTMLButtonElement) => {
    clearTimer()
    setTarget(button.closest<HTMLElement>("dialog") || button.closest<HTMLElement>("details") || button.closest<HTMLElement>(".rj-portal") || document.body)
    // A focused trigger and a different hovered trigger should not stack tips.
    document.dispatchEvent(new CustomEvent("rejoyce:context-tooltip-open", { detail: id }))
    setOpen(true)
  }
  const leave = () => {
    clearTimer()
    timer.current = setTimeout(() => {
      if (!hoverTrigger.current && !hoverTip.current && !focused.current && !pinned.current) dismiss()
    }, 180)
  }
  useEffect(() => clearTimer, [clearTimer])
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !popup.current?.contains(event.target)) dismiss()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      // Do not let an Escape that dismisses a tooltip also close its parent dialog.
      event.preventDefault(); event.stopPropagation(); dismiss()
    }
    const other = (event: Event) => { if ((event as CustomEvent<string>).detail !== id) dismiss() }
    const lock = (event: Event) => { if ((event as CustomEvent<string>).detail !== "unlocked") dismiss() }
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside, true)
    document.addEventListener("keydown", escape, true)
    document.addEventListener("rejoyce:context-tooltip-open", other)
    window.addEventListener("rejoyce:device-state", lock)
    return () => {
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside, true)
      document.removeEventListener("keydown", escape, true)
      document.removeEventListener("rejoyce:context-tooltip-open", other)
      window.removeEventListener("rejoyce:device-state", lock)
    }
  }, [open,id,dismiss])
  useLayoutEffect(() => {
    if (!open || !target) return
    const tip = popup.current, button = trigger.current
    if (!tip || !button) return
    // The native manual popover top layer avoids overflow clipping and stays
    // above a native modal. Older browsers get the same fixed, themed portal.
    if (typeof tip.showPopover === "function") {
      try { if (!tip.matches(":popover-open")) tip.showPopover() }
      catch { tip.removeAttribute("popover") }
    } else tip.removeAttribute("popover")
    const place = () => {
      if (!button.isConnected || !button.getClientRects().length) { dismiss(); return }
      const viewport = window.visualViewport
      const ox = viewport?.offsetLeft ?? 0, oy = viewport?.offsetTop ?? 0
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight
      const pad = 8, gap = 6
      const bounds = button.getBoundingClientRect()
      if (bounds.bottom < oy || bounds.top > oy+height || bounds.right < ox || bounds.left > ox+width) { dismiss(); return }
      tip.style.maxWidth = Math.max(0, Math.min(320,width-pad*2))+"px"
      tip.style.maxHeight = Math.max(0,height-pad*2)+"px"
      const natural = tip.getBoundingClientRect()
      const below = oy+height-pad-bounds.bottom-gap, above = bounds.top-oy-pad-gap
      const useBelow = below >= natural.height || below >= above
      const available = useBelow ? below : above
      if (available >= 48 && natural.height > available) tip.style.maxHeight = available+"px"
      const box = tip.getBoundingClientRect()
      const left = Math.min(ox+width-pad-box.width, Math.max(ox+pad,bounds.left+(bounds.width-box.width)/2))
      const preferred = useBelow ? bounds.bottom+gap : bounds.top-gap-box.height
      const top = Math.min(oy+height-pad-box.height, Math.max(oy+pad,preferred))
      tip.style.left = Math.max(ox+pad,left)+"px"; tip.style.top = Math.max(oy+pad,top)+"px"; tip.style.visibility = "visible"
    }
    place()
    window.addEventListener("resize",place)
    window.addEventListener("scroll",place,true)
    window.visualViewport?.addEventListener("resize",place)
    window.visualViewport?.addEventListener("scroll",place)
    return () => {
      window.removeEventListener("resize",place); window.removeEventListener("scroll",place,true)
      window.visualViewport?.removeEventListener("resize",place); window.visualViewport?.removeEventListener("scroll",place)
      if (typeof tip.hidePopover === "function") { try { if (tip.matches(":popover-open")) tip.hidePopover() } catch { /* fixed fallback */ } }
    }
  }, [open,target,children,dismiss])
  return <span className="inline-flex min-w-0 max-w-full items-center align-middle">
    <button type="button" ref={trigger} aria-label={label} aria-describedby={id}
      className={text ? "min-w-0 cursor-help rounded-sm text-left underline decoration-dotted underline-offset-4 decoration-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rj-teal-700)]" : "inline-grid size-8 shrink-0 cursor-help place-items-center rounded-full text-[var(--rj-text-secondary)] hover:bg-[var(--rj-surface-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rj-teal-700)]"}
      onPointerEnter={event => { if (event.pointerType === "mouse" || event.pointerType === "pen") { hoverTrigger.current = true; reveal(event.currentTarget) } }}
      onPointerLeave={() => { hoverTrigger.current = false; leave() }}
      onFocus={event => { focused.current = true; reveal(event.currentTarget) }}
      onBlur={() => { focused.current = false; leave() }}
      onClick={event => { if (pinned.current) dismiss(); else { pinned.current = true; reveal(event.currentTarget) } }}>
      {text ?? <span aria-hidden="true">{symbol ?? <span className="grid size-[17px] place-items-center rounded-full border border-current text-xs font-bold leading-none">i</span>}</span>}
    </button>
    {open && target ? createPortal(<span id={id} ref={popup} role="tooltip" popover="manual"
      className="rj-tooltip-enter fixed inset-auto z-[10000] m-0 block w-max overflow-auto rounded-[var(--rj-radius-md)] border border-[var(--rj-border)] bg-[var(--rj-surface)] px-3 py-2 text-left text-sm font-normal leading-relaxed text-[var(--rj-text-primary)] shadow-lg whitespace-normal break-words"
      style={{visibility:"hidden"}}
      onPointerEnter={() => { hoverTip.current = true; clearTimer() }} onPointerLeave={() => { hoverTip.current = false; leave() }}>{children}</span>, target) :
      <span id={id} className="sr-only">{children}</span>}
  </span>
}
