"use client"

import { ContextTooltip } from "@/components/ContextHelp"
import { Check, ChevronDown, MapPin, Pencil, Plus } from "lucide-react"
import { usePathname } from "next/navigation"
import { useEffect, useRef } from "react"
import { useBranches } from "@/components/BranchProvider"
import DeepFocusLink from "@/components/DeepFocusLink"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { useOrganizationWriteAccess } from "@/components/SubscriptionWriteControls"

const branchSettings = "/setup/preferences?tab=locations"
const optionClass = "flex min-h-11 min-w-0 grow items-center justify-between gap-2 rounded-xl px-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px]"

export default function BranchSelector() {
  const details = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const pathname = usePathname()
  const { branches, selectedBranchId, selectedBranchName, status, selectBranch, loading, error, reload } = useBranches()
  const { data: caps, loading: checkingAccess, refresh: refreshAccess } = useEffectiveCapabilities()
  const { allowed, classroomPlan } = useOrganizationWriteAccess()
  const canEdit = caps?.sessions === true && caps.canWrite && allowed
  const activeBranches = branches.filter(branch => branch.active)
  const canChoose=status==="verified"||status==="selection_required"
  const stale=status==="stale"
  const cap = classroomPlan?.limits.locations
  const atCapacity = typeof cap === "number" && Number.isFinite(cap) && Math.max(classroomPlan?.usage.locations ?? 0, activeBranches.length) >= cap
  const close = () => { if (details.current) details.current.open = false }

  useEffect(() => {
    const outside = (event: Event) => {
      if (details.current?.open && event.target instanceof Node && !details.current.contains(event.target)) close()
    }
    const deviceChanged = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== "unlocked") close()
    }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("focusin", outside)
    window.addEventListener("rejoyce:device-state", deviceChanged)
    return () => {
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("focusin", outside)
      window.removeEventListener("rejoyce:device-state", deviceChanged)
    }
  }, [])

  const choose = (id: string) => {
    selectBranch(id)
    close()
    summary.current?.focus({ preventScroll: true })
  }
  const branchCaption=status==="selection_required"?"Choose branch":selectedBranchName??"Branches"
  const accessibleCaption=stale?`${branchCaption} (last verified)`:branchCaption

  useEffect(close, [pathname])

  return <details ref={details} data-rj-branch-picker className="min-w-0 max-w-60 flex-1 sm:relative sm:flex-none"
    onKeyDown={event => {
      if (event.key !== "Escape" || !event.currentTarget.open) return
      event.preventDefault()
      close()
      summary.current?.focus({ preventScroll: true })
    }}>
    <summary ref={summary} aria-label={`Switch branch: ${accessibleCaption}`} title={accessibleCaption}
      className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-full border border-[var(--rj-border)] bg-[var(--rj-surface)] px-2 text-sm font-semibold text-[var(--rj-text-primary)] hover:bg-[var(--rj-teal-50)] focus-visible:outline-2 focus-visible:outline-offset-2 sm:gap-2 sm:px-3 [&::-webkit-details-marker]:hidden">
      <MapPin size={15} aria-hidden="true" className="hidden shrink-0 sm:block" />
      <span className="min-w-0 flex-1 truncate">{branchCaption}</span>{stale&&<span className="shrink-0 text-xs font-semibold" aria-hidden="true">Stale</span>}
      <ChevronDown size={13} aria-hidden="true" className="shrink-0" />
    </summary>
    <div data-rj-popover className="rj-glass-popup absolute inset-x-2 top-full z-40 mt-2 max-h-[min(65dvh,28rem)] overflow-y-auto overscroll-contain rounded-2xl border p-2 sm:right-auto sm:left-0 sm:w-72">
      <div className="flex flex-wrap items-center">
        <p className="px-3 text-xs font-semibold text-[var(--rj-text-secondary)]">Client branches</p>
        <ContextTooltip label="What does switching branches do?">Filters views only; no moves, access or billing changes.</ContextTooltip>
      </div>
      {error&&<p role="alert" className="px-3 py-2 text-sm">{error}</p>}
      {checkingAccess || loading ? <p role="status" className="px-3 py-2 text-sm">Checking branches…</p> : !caps || !canChoose ?
        <button type="button" className={optionClass} onClick={() => { void refreshAccess(); void reload() }}>Retry loading branches</button> :
        <ul className="max-h-[min(44dvh,18rem)] space-y-1 overflow-y-auto overscroll-contain">
          {[{ id: "", name: "All branches" }, ...activeBranches].map(branch => {
            const current = status==="verified"&&branch.id === selectedBranchId
            return <li key={branch.id} className="flex min-w-0 gap-1">
              <button type="button" aria-pressed={current} onClick={() => choose(branch.id)}
                className={`${optionClass} ${current ? "bg-[var(--rj-teal-100)] font-semibold text-[var(--rj-text-primary)]" : "hover:bg-[var(--rj-surface-muted)]"}`}>
                <span className="min-w-0 break-words">{branch.name}</span>
                {current && <Check size={16} aria-hidden="true" className="shrink-0" />}
              </button>
              {branch.id && canEdit && status==="verified" && <DeepFocusLink href={`${branchSettings}&branch=${encodeURIComponent(branch.id)}`} focus="preferences-branch-editor"
                aria-label={`Edit branch: ${branch.name}`} title={`Edit ${branch.name}`} onNavigate={close}
                className="grid size-11 shrink-0 place-items-center self-center rounded-xl text-[var(--rj-text-primary)] hover:bg-[var(--rj-surface-muted)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]">
                <Pencil size={16} aria-hidden="true" />
              </DeepFocusLink>}
            </li>
          })}
        </ul>}
      {canEdit && status==="verified" && <div className="mt-2 border-t border-[var(--rj-border)] pt-2">
        {atCapacity ? <>
          <button type="button" disabled className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold text-[var(--rj-text-muted)]">
            <Plus size={16} aria-hidden="true" /> Create a new branch
          </button>
          <p className="px-3 pb-2 text-xs text-[var(--rj-text-secondary)]">Your plan includes {cap === 1 ? "one active location" : `${cap} active locations`}. You’re at that limit.</p>
        </> : <DeepFocusLink href={`${branchSettings}&branch=new`} focus="preferences-branch-editor" onNavigate={close}
          className="flex min-h-11 items-center gap-2 rounded-xl bg-[var(--rj-teal-50)] px-3 text-sm font-semibold text-[var(--rj-text-primary)] hover:bg-[var(--rj-teal-100)] focus-visible:outline-2 focus-visible:outline-offset-[-2px]">
          <Plus size={16} aria-hidden="true" /> Create a new branch
        </DeepFocusLink>}
      </div>}
    </div>
  </details>
}
