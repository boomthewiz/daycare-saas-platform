"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { supabase } from "@/lib/supabase"
import { assignmentAlertPage, assignmentPageLimit, assignmentPollMs, readAlertKeys, type TaskAlert } from "@/lib/task-assignment-alerts"

type Alerts = { items: TaskAlert[]; partial: boolean; date: string }
type Receipts = { alerted: Set<string>; reviewed: Set<string> }
function receiptKey(organization: string, user: string) { return "rejoyce:assignment-alerts:" + organization + ":" + user }
function restore(organization: string, user: string): Receipts {
  // Only opaque task occurrence identifiers, versions and dates; never titles,
  // permissions, or records. Read status is local to this tab, not a handoff.
  try {
    const stored = JSON.parse(sessionStorage.getItem(receiptKey(organization, user)) ?? "null")
    return { alerted: readAlertKeys(stored?.alerted), reviewed: readAlertKeys(stored?.reviewed) }
  } catch { return { alerted: new Set(), reviewed: new Set() } }
}
function save(organization: string, user: string, receipt: Receipts) {
  try { sessionStorage.setItem(receiptKey(organization, user), JSON.stringify({
    alerted: [...receipt.alerted].slice(-600), reviewed: [...receipt.reviewed].slice(-600),
  })) } catch { /* no persistence available: keep the in-memory tab state */ }
}

export function useTaskAssignmentAlerts(organization: string, user: string, enabled: boolean) {
  const active = useRef(false), generation = useRef(0), loading = useRef<number | null>(null), previousKeys = useRef(""), receipts = useRef<Receipts>({ alerted: new Set(), reviewed: new Set() })
  const [data, setData] = useState<Alerts | null>(null), [failed, setFailed] = useState(false)
  const [toast, setToast] = useState(false), [reviewed, setReviewed] = useState<Set<string>>(new Set)
  const clear = useCallback(() => { generation.current++; loading.current = null; setData(null); setToast(false); setFailed(false) }, [])
  const load = useCallback(async () => {
    if (!enabled || !active.current || document.hidden || loading.current !== null) return
    const request = ++generation.current
    loading.current = request
    try {
      let date = "", partial = false
      const items = new Map<string, TaskAlert>()
      for (let page = 0; page < assignmentPageLimit; page++) {
        const result = await supabase.rpc("task_workspace", { p_date: date || null, p_page: page })
        if (!active.current || request !== generation.current || document.hidden) return
        const validated = !result.error && assignmentAlertPage(result.data, organization, user, page, date || undefined)
        if (!validated) throw new Error("Unverified assignment view")
        date = validated.date
        validated.alerts.forEach(item => items.set(item.key, item))
        partial = validated.hasMore
        if (!partial) break
      }
      if (!active.current || request !== generation.current || document.hidden) return
      const all = [...items.values()]
      const state = receipts.current
      // Keep only today's opaque identifiers, across view changes and lock/unlock.
      state.alerted = new Set([...state.alerted].filter(key => key.startsWith(date + ":")))
      state.reviewed = new Set([...state.reviewed].filter(key => key.startsWith(date + ":")))
      const fresh = all.some(item => !state.alerted.has(item.key) && !state.reviewed.has(item.key))
      all.forEach(item => state.alerted.add(item.key))
      save(organization, user, state)
      setReviewed(new Set(state.reviewed))
      setData({ items: all, partial, date }); setFailed(false)
      const fingerprint = JSON.stringify([date, all.map(item => item.key).sort(), partial])
      if (previousKeys.current !== fingerprint) {
        previousKeys.current = fingerprint
        window.dispatchEvent(new Event("rejoyce:task-workspace-refresh"))
      }
      if (!all.some(item => !state.reviewed.has(item.key))) setToast(false)
      else if (fresh) setToast(true)
    } catch {
      if (active.current && request === generation.current) { setData(null); setToast(false); setFailed(true) }
    } finally { if (loading.current === request) loading.current = null }
  }, [organization, user, enabled])

  useEffect(() => {
    if (!enabled) return
    active.current = true
    receipts.current = restore(organization, user)
    const refresh = () => { if (!document.hidden) void load() }
    const accessChanged = () => { clear(); refresh() }
    const device = (event: Event) => {
      if ((event as CustomEvent<string>).detail === "unlocked") { active.current = true; refresh() }
      else { active.current = false; clear() }
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session || session.user.id !== user) {
        active.current = false; clear(); receipts.current = { alerted: new Set(), reviewed: new Set() }
        try { sessionStorage.removeItem(receiptKey(organization, user)) } catch { /* storage disabled */ }
      }
    })
    const initial = window.setTimeout(refresh, 0), timer = window.setInterval(refresh, assignmentPollMs)
    window.addEventListener("focus", refresh)
    window.addEventListener("rejoyce:capabilities-changed", accessChanged)
    window.addEventListener("rejoyce:task-workspace-refresh", refresh)
    window.addEventListener("rejoyce:device-state", device)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      active.current = false; generation.current++; loading.current = null
      subscription.unsubscribe(); window.clearTimeout(initial); window.clearInterval(timer)
      window.removeEventListener("focus", refresh); window.removeEventListener("rejoyce:capabilities-changed", accessChanged)
      window.removeEventListener("rejoyce:task-workspace-refresh", refresh); window.removeEventListener("rejoyce:device-state", device)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [organization, user, enabled, load, clear])

  const unread = data?.items.filter(item => !reviewed.has(item.key)) ?? []
  const markReviewed = (key: string) => {
    if (!active.current || document.hidden || !data?.items.some(item => item.key === key)) return
    receipts.current.reviewed.add(key)
    save(organization, user, receipts.current)
    setReviewed(new Set(receipts.current.reviewed))
    if (unread.every(item => item.key === key)) setToast(false)
  }
  // Opening the dialog invalidates cached details until a fresh verification.
  const recheck = () => { clear(); void load() }
  return { data: enabled ? data : null, failed: enabled && failed, unread: enabled ? unread : [], reviewed, toast: enabled && toast,
    dismiss: () => setToast(false), markReviewed, recheck, enabled }
}
