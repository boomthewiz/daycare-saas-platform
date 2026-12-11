"use client"

import { useEffect, useId, useRef, useState, type ReactNode } from "react"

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
