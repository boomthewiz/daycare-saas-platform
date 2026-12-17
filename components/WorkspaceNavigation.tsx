"use client"
import { useEffect, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import Header from "@/components/Header"
import WorkspaceWordmark from "@/components/WorkspaceWordmark"
import { ChevronDown, ChevronLeft, PanelLeft } from "lucide-react"
import Sidebar from "@/components/Sidebar"
import useWorkspaceMotion from "@/components/useWorkspaceMotion"
import { watchWorkspaceReady } from "@/lib/workspace-motion"
import styles from "./WorkspaceChrome.module.css"
function isOutsideDrawer(event: React.MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom
}

export default function WorkspaceNavigation({ sticky = false, children }: { sticky?: boolean; children: React.ReactNode }) {
  const [keepExpanded, setKeepExpanded] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [keyboardFocus, setKeyboardFocus] = useState(false)
  const expanded = keepExpanded || hovered || keyboardFocus
  const dialog = useRef<HTMLDialogElement>(null)
  const backdropPress = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const mobileDestination = useRef<string | null>(null)
  const pathname = usePathname()
  const { navigate, pending } = useWorkspaceMotion(sticky)
  const stickySidebar = sticky || pathname === "/my-sessions" || pathname.startsWith("/my-sessions/")
  const close = () => dialog.current?.close()
  useEffect(() => {
    const menu = dialog.current
    if (!menu?.open) return
    const destination = mobileDestination.current
    mobileDestination.current = null
    const shell = document.querySelector<HTMLElement>("[data-workspace-content]")
    if (destination === pathname && shell) return watchWorkspaceReady(shell, pathname, () => menu.close())
    menu.close()
  }, [pathname])
  useEffect(() => {
    const media = window.matchMedia("(min-width: 640px)")
    const resize = () => { if (media.matches) dialog.current?.close() }
    media.addEventListener("change", resize)
    return () => media.removeEventListener("change", resize)
  }, [])
  return <div data-workspace-motion data-rail-expanded={expanded} className={`${styles.glassTheme} flex flex-1 flex-col`}>
    <Header navigation={<>
      <button type="button" aria-label="Keep sidebar expanded" title={keepExpanded ? "Unpin sidebar" : "Pin sidebar open"} aria-pressed={keepExpanded} aria-controls="desktop-navigation" onClick={() => setKeepExpanded(current => !current)} className={`${styles.toggle} hidden h-11 w-11 items-center justify-center rounded-xl sm:flex`}>
        <PanelLeft size={20} aria-hidden="true" />
      </button>
    <button ref={trigger} type="button" aria-label="Open navigation menu" aria-controls="mobile-navigation" aria-expanded="false"
      className={`${styles.toggle} flex h-11 w-11 items-center justify-center rounded-xl sm:hidden`}
      onClick={() => { dialog.current?.showModal(); trigger.current?.setAttribute("aria-expanded", "true") }}><ChevronDown size={20} /></button>
    </>} />
    <div className="flex min-w-0 flex-1">
      <div
        id="desktop-navigation"
        className="relative z-[15] hidden w-20 shrink-0 sm:block"
        onPointerEnter={event => { if (event.pointerType === "mouse") setHovered(true) }}
        onPointerLeave={event => { if (event.pointerType === "mouse") setHovered(false) }}
        onFocus={event => setKeyboardFocus(event.target.matches(":focus-visible"))}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false)
        }}
        onClick={event => {
          if (expanded || !(event.target instanceof Element)) return
          const group = event.target.closest("summary")?.closest("details")
          if (!group) return
          if (group.open) event.preventDefault()
          setKeepExpanded(true)
        }}
      >
        <Sidebar sticky={stickySidebar} collapsed={!expanded} onNavigate={navigate} pending={pending} />
      </div>
      {children}
    </div>
    <dialog id="mobile-navigation" ref={dialog} aria-label="Navigation menu" data-workspace-popup
      className={`${styles.menu} fixed inset-y-0 start-0 m-0 h-dvh max-h-none max-w-none overflow-y-auto border-0 p-0`}
      onKeyDown={event => {
        if (event.key !== "Tab") return
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex="0"]')).filter(element => element.getClientRects().length > 0)
        const first = controls[0], last = controls[controls.length - 1]
        if (!first || !last) { event.preventDefault(); return }
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }}
      onPointerDown={event => { backdropPress.current = event.button === 0 && isOutsideDrawer(event) }}
      onPointerCancel={() => { backdropPress.current = false }}
      onClose={() => { backdropPress.current = false; mobileDestination.current = null; trigger.current?.setAttribute("aria-expanded", "false"); trigger.current?.focus() }}
      onClick={event => {
        // Wait for the backdrop click to finish before closing. Native light
        // dismissal can close on pointerup, letting a delayed touch-generated
        // click reach the page and move focus away from the menu trigger.
        const startedOutside = backdropPress.current
        backdropPress.current = false
        if (startedOutside && isOutsideDrawer(event)) close()
      }}>
      <div className={`${styles.header} ${styles.drawerHeader} flex min-h-16 items-center gap-2 border-b px-3 py-2`}>
        <button autoFocus type="button" aria-label="Close navigation" className={`${styles.toggle} flex h-11 w-11 items-center justify-center rounded-xl`} onClick={close}><ChevronLeft size={20} /></button>
        <WorkspaceWordmark />
      </div>
      <Sidebar mobile onNavigate={href => {
        if (href === pathname) close()
        else mobileDestination.current = href
      }} />
    </dialog>
  </div>
}
