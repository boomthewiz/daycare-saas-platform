"use client"

import Link from "next/link"
import styles from "./AdminDailyChecklist.module.css"
import { ClipboardCheck } from "lucide-react"
import { useEffect, useImperativeHandle, useRef, type Ref } from "react"
import { useWorkspaceIdentity } from "@/components/WorkspaceIdentity"
import WorkspaceAvatar from "@/components/WorkspaceAvatar"

export type ProfileDisclosureHandle = {
  bounds: () => DOMRect | undefined
  close: () => void
  focus: () => void
}

export default function ProfileDisclosure({ fullName, checklistId, onChecklist, ref }: {
  fullName: string
  checklistId?: string
  onChecklist?: () => void
  ref?: Ref<ProfileDisclosureHandle>
}) {
  const details = useRef<HTMLDetailsElement>(null)
  const { profile } = useWorkspaceIdentity()
  const summary = useRef<HTMLElement>(null)
  const close = () => { if (details.current) details.current.open = false }
  useImperativeHandle(ref, () => ({
    bounds: () => summary.current?.getBoundingClientRect(),
    close,
    focus: () => summary.current?.focus({ preventScroll: true }),
  }))

  useEffect(() => {
    const closeOutside = (event: Event) => {
      if (details.current?.open && event.target instanceof Node && !details.current.contains(event.target)) close()
    }
    const closeOnLock = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== "unlocked") close()
    }
    document.addEventListener("pointerdown", closeOutside)
    document.addEventListener("focusin", closeOutside)
    window.addEventListener("rejoyce:device-state", closeOnLock)
    return () => {
      document.removeEventListener("pointerdown", closeOutside)
      document.removeEventListener("focusin", closeOutside)
      window.removeEventListener("rejoyce:device-state", closeOnLock)
    }
  }, [])

  return <details ref={details} className="relative shrink-0"
    onKeyDown={event => {
      if (event.key !== "Escape" || !event.currentTarget.open) return
      event.preventDefault()
      event.stopPropagation()
      close()
      summary.current?.focus({ preventScroll: true })
    }}>
    <summary ref={summary} aria-label="Profile" title="Profile"
      className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full bg-gradient-to-r from-pink-300 to-purple-300 font-bold text-[#1f2937] focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden">
      <WorkspaceAvatar fullName={fullName} photo={profile?.photo ?? null} />
    </summary>
    <div data-rj-popover className={`${styles.menu} absolute top-full right-0 z-40 mt-2 w-64 max-w-[calc(100vw-1.5rem)] max-h-[min(65dvh,28rem)] overflow-y-auto overscroll-contain rounded-2xl border p-2`}>
      <p className="break-words px-3 py-2 text-xs font-semibold text-[var(--rj-text-secondary)]">{fullName || "Signed-in account"}</p>
      {onChecklist && <button type="button" aria-haspopup="dialog" aria-controls={checklistId}
        className={`${styles.entry} flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
        onClick={onChecklist}>
        <ClipboardCheck size={18} aria-hidden="true" /> Today’s checklist
      </button>}
      <Link href="/profile" onNavigate={close}
        className={`${styles.profileLink} flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}>
        My profile
      </Link>
    </div>
  </details>
}
