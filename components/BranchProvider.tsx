"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { supabase } from "@/lib/supabase"
import { Branch, branchStorageKey, validBranchSelection } from "@/lib/branches"

type BranchContextValue = {
  branches: Branch[]
  selectedBranchId: string
  selectBranch: (id: string) => void
  loading: boolean
  error: string | null
  reload: () => Promise<void>
}
const BranchContext = createContext<BranchContextValue | null>(null)

export function BranchProvider({ children }: { children: React.ReactNode }) {
  const { data: access } = useEffectiveCapabilities()
  const organizationId = access?.organizationId
  const userId = access?.userId
  const storageKey = organizationId && userId ? branchStorageKey(userId, organizationId) : ""
  const [snapshot, setSnapshot] = useState<{ key: string; branches: Branch[]; selected: string } | null>(null)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const generation = useRef(0)
  const visible = storageKey && snapshot?.key === storageKey ? snapshot : null
  const error = storageKey && failure?.key === storageKey ? failure.message : null

  const reload = useCallback(async () => {
    if (!organizationId || !storageKey) return
    const request = ++generation.current
    try {
      const { data, error: branchError, status } = await supabase.from("organization_locations")
        .select("id,name,active").eq("organization_id", organizationId).order("sort_order").order("name").order("id")
      if (request !== generation.current) return
      if (status === 401 || status === 403) setSnapshot(null)
      if (branchError) throw branchError
      const rows = (data || []) as Branch[]
      let saved: string | null = null
      try { saved = localStorage.getItem(storageKey) } catch { /* Storage may be unavailable. */ }
      setSnapshot(previous => {
        const selected = validBranchSelection(previous?.key === storageKey ? previous.selected : saved, rows)
        return previous?.key === storageKey && previous.selected === selected && JSON.stringify(previous.branches) === JSON.stringify(rows)
          ? previous : { key: storageKey, branches: rows, selected }
      })
      setFailure(null)
    } catch (cause) {
      if (request === generation.current) setFailure({ key: storageKey, message: cause instanceof Error ? cause.message : "Unable to load branches. Please try again." })
    }
  }, [organizationId, storageKey])

  useEffect(() => {
    const counter = generation
    void reload()
    const refresh = () => { if (!document.hidden) void reload() }
    const device = (event: Event) => {
      if ((event as CustomEvent<string>).detail === "unlocked") refresh()
      else { counter.current++; setSnapshot(null); setFailure(null) }
    }
    window.addEventListener("rejoyce:branches-changed", refresh)
    window.addEventListener("rejoyce:device-state", device)
    window.addEventListener("focus", refresh)
    return () => {
      counter.current++
      window.removeEventListener("rejoyce:branches-changed", refresh)
      window.removeEventListener("rejoyce:device-state", device)
      window.removeEventListener("focus", refresh)
    }
  }, [reload])

  function selectBranch(id: string) {
    if (!visible) return
    const selected = validBranchSelection(id, visible.branches)
    setSnapshot({ ...visible, selected })
    try { if (storageKey) localStorage.setItem(storageKey, selected) } catch { /* In-memory selection still works. */ }
  }

  return <BranchContext.Provider value={{
    branches: visible?.branches ?? [], selectedBranchId: visible?.selected ?? "",
    selectBranch, loading: Boolean(storageKey && !visible && !error), error: visible ? null : error, reload
  }}>
    {children}
  </BranchContext.Provider>
}

export function useBranches() {
  const value = useContext(BranchContext)
  if (!value) throw new Error("BranchProvider is required")
  return value
}
