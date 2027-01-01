"use client"
import { ContextTooltip } from "@/components/ContextHelp"
import { deepFocusRepeatEvent, deepFocusTarget, mealFocusToken, parseTaskDate, taskFocusToken, workspacePage } from "@/lib/deep-focus"
import { useQueueMotion } from "@/lib/use-queue-motion"
import { mealPlanState, mealPlanNeedsAttention, outcomeNeedsAttention, type ServiceQueue } from "@/lib/work-queues"
import { useSearchParams } from "next/navigation"

import { createContext, useContext, useEffect, useRef, useState, type FormEvent } from "react"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { csvCell } from "@/lib/operational-reports"
import { supabase } from "@/lib/supabase"
import { civilCandidates, zonedCivil, zonedLabel } from "@/lib/scheduling-timezone"
import { mealSlots, outcomeLabels, type MealContext, type MealDay, type MealPlan, type MealRecord, type MealResult, type Outcome, type RosterChild } from "@/lib/meal-attendance"

import Link from "next/link"
import { useSubscriptionAccess } from "@/lib/use-subscription-access"
const PaidMeals = createContext(false)

const button = "rj-button rj-button-secondary min-h-12"
const primary = "rj-button rj-button-primary min-h-12"
type Scope = { organizationId: string; userId: string }
type MealSlot = keyof typeof mealSlots

function message(error: unknown) {
  return error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message : "The meal request could not be confirmed."
}

async function mealRequest<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data as T
}

async function scopedRequest<T extends Scope>(scope: Scope, name: string, args?: Record<string, unknown>) {
  const data = await mealRequest<T>(name, args)
  if (data?.organizationId !== scope.organizationId || data.userId !== scope.userId) throw new Error("Workspace access changed. Reload and try again.")
  return data
}

function sameVerified<T>(previous: T | null, current: T): T {
  return JSON.stringify(previous) === JSON.stringify(current) && previous !== null ? previous : current
}

function requiresMealReread(error: unknown) {
  // A failed/ambiguous response may still have committed. Only a definitive
  // input validation rejection is known not to have applied a write.
  return !error || typeof error !== "object" || (error as { code?: string }).code !== "22023"
}

function mealAccessDenied(error: unknown) {
  if (!error || typeof error !== "object") return false
  const value = error as { code?: string; status?: number }
  return value.code === "42501" || value.code === "PGRST301" || value.code === "PGRST302" || value.status === 401 || value.status === 403
}

async function verifiedMealRecord(scope: Scope, id: string) {
  const record = await scopedRequest<MealRecord>(scope, "meal_record", { p_meal: id })
  if (record.id !== id) throw new Error("Meal record changed. Retry before recording.")
  return record
}

function mealCommand(type: string, id: string | null, version: number, action: string, data: object, operation = crypto.randomUUID()) {
  return mealRequest<{ id: string }>("meal_command", {
    p_type: type, p_id: id, p_version: version, p_action: action, p_data: data, p_operation: operation,
  })
}

export default function MealsWorkspace() {
  const params = useSearchParams()
  const [revision, setRevision] = useState(0), [locked, setLocked] = useState(false)
  useEffect(() => {
    const repeat = () => setRevision(value => value + 1)
    const device = (event: Event) => setLocked((event as CustomEvent<string>).detail !== "unlocked")
    window.addEventListener(deepFocusRepeatEvent, repeat)
    window.addEventListener("rejoyce:capabilities-changed", repeat)
    window.addEventListener("rejoyce:device-state", device)
    return () => {
      window.removeEventListener(deepFocusRepeatEvent, repeat)
      window.removeEventListener("rejoyce:capabilities-changed", repeat)
      window.removeEventListener("rejoyce:device-state", device)
    }
  }, [])
  const requestedClass = taskFocusToken(params.get("class"))?.slice(5) ?? ""
  const requestedDay = parseTaskDate(params.get("date"))
  const requestedPage = workspacePage(params.get("page"))
  const focus = params.get("focus")
  const requestedMeal = focus?.startsWith("meal-") ? mealFocusToken(focus.slice(5)) : null
  const { data: caps, loading, error, refresh } = useEffectiveCapabilities()
  const { access: subscription } = useSubscriptionAccess()
  const paid = !!subscription && (!subscription.classroomPlan || subscription.classroomPlan.tier === "paid")
  return <PaidMeals.Provider value={paid}><div className="mx-auto max-w-6xl space-y-4">
    <header className="rj-workspace-banner"><h1 className="rj-heading-1">Meals</h1></header>
    {subscription?.classroomPlan?.tier === "free" && <aside className="rj-card space-y-2 p-4"><p>Meal review and staff/non-program meal counts are locked on Free. Center unlocks these for $49 USD/month. Basic meal recording and access to saved records remain available.</p><Link href="/billing" className="rj-button rj-button-secondary rj-button-action">View plan</Link></aside>}
    {error ? <div role="alert">{error} <button className={button} onClick={() => void refresh()}>Retry access</button></div> :
      loading ? <p role="status">Checking meal access…</p> :
      locked ? <p role="status">Unlock your device to continue meals.</p> :
      caps?.meals ? <MealWorkspace key={JSON.stringify([caps.organizationId, caps.userId, caps.owner, caps.canWrite, caps.reportingTimezone, params.get("queue"), requestedClass, requestedDay, requestedPage, requestedMeal, revision])}
        organizationId={caps.organizationId} userId={caps.userId} initialQueue={params.get("queue") === "attention" ? "attention" : "all"} requestedClass={requestedClass} requestedDay={requestedDay} requestedPage={requestedPage} requestedMeal={requestedMeal} /> :
      <p>Ask your organization owner for access to record or review meals.</p>}
  </div></PaidMeals.Provider>
}

function MealWorkspace({ organizationId, userId, initialQueue, requestedClass, requestedDay, requestedPage, requestedMeal }: Scope & { initialQueue: ServiceQueue; requestedClass: string; requestedDay: string; requestedPage: number; requestedMeal: string | null }) {
  const [context, setContext] = useState<MealContext | null>(null)
  const [classId, setClassId] = useState("")
  const [day, setDay] = useState("")
  const [error, setError] = useState("")
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    void scopedRequest<MealContext>({ organizationId, userId }, "meal_context").then(value => {
      if (!live) return
      setContext(previous => sameVerified(previous, value))
      setDay(current => current || (requestedDay && value.today && requestedDay <= value.today ? requestedDay : value.today) || "")
      setClassId(current => value.classes.some(group => group.id === current) ? current :
        value.classes.find(group => group.id === requestedClass)?.id ?? value.classes.find(group => group.active)?.id ?? value.classes[0]?.id ?? "")
      setError("")
    }).catch(error => { if (live) { setContext(null); setError(message(error)) } })
    return () => { live = false }
  }, [organizationId, userId, reload, requestedDay, requestedClass])

  if (error) return <div role="alert">{error} <button className={button} onClick={() => setReload(value => value + 1)}>Retry meals</button></div>
  if (!context) return <p role="status">Loading meal workspace…</p>
  if (!context.timezone || !context.today) return <p>Set the organization reporting timezone before recording or reviewing meals.</p>
  const group = context.classes.find(item => item.id === classId)
  const scope = { organizationId, userId }
  const linkedContext = !!requestedMeal && classId === requestedClass && day === requestedDay

  return <>
    <section className="rj-card grid gap-3 p-4 sm:grid-cols-2">
      <label className="min-w-0">Class
        <select className="rj-input" value={classId} onChange={event => setClassId(event.currentTarget.value)}>
          {!context.classes.length && <option value="">No classes available</option>}
          {context.classes.map(item => <option key={item.id} value={item.id}>
            {item.name} · {context.branches.find(branch => branch.id === item.branchId)?.name ?? "Branch"}{item.active ? "" : " (inactive)"}
          </option>)}
        </select>
      </label>
      <label className="min-w-0">Meal date
        <input className="rj-input" type="date" value={day} max={context.today} onChange={event => setDay(event.currentTarget.value)} />
      </label>
    </section>
    {requestedMeal && (!context.classes.some(item => item.id === requestedClass) || !requestedDay || requestedDay > context.today) &&
      <p {...deepFocusTarget(requestedMeal)} role="status">The linked service is not available in this meal workspace.</p>}
    {!context.classes.length && <p>Set up a class and assign meal access to record attendance.</p>}
    {group && day && <MealsForDay key={JSON.stringify([classId, day])} scope={scope} classId={group.id}
      day={day} timezone={context.timezone} initialQueue={initialQueue} initialPage={linkedContext ? requestedPage : 0} requestedMeal={linkedContext ? requestedMeal : null} />}
    {context.owner && <MealPermissions context={context} refresh={() => setReload(value => value + 1)} />}
    {(context.owner || !!context.canReviewBranches?.length) &&
      <TexasExport scope={scope} context={context} today={context.today} />}
  </>
}

function MealsForDay({ scope, classId, day, timezone, initialQueue, initialPage, requestedMeal }: { scope: Scope; classId: string; day: string; timezone: string; initialQueue: ServiceQueue; initialPage: number; requestedMeal: string | null }) {
  const paid = useContext(PaidMeals)
  const [queue, setQueue] = useState<ServiceQueue>(initialQueue)
  const [now, setNow] = useState(() => new Date().toISOString())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date().toISOString()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const [page, setPage] = useState(initialPage)
  const [reload, setReload] = useState(0)
  const [result, setResult] = useState<{ page: number; data: MealDay } | null>(null)
  const [error, setError] = useState("")
  const [verifiedRevision, setVerifiedRevision] = useState(0)
  const [dayChecking, setDayChecking] = useState(true)
  const [recordId, setRecordId] = useState("")
  const [start, setStart] = useState<{ plan?: MealPlan } | null>(null)
  const { organizationId, userId } = scope

  useEffect(() => {
    let live = true
    setDayChecking(true)
    void scopedRequest<MealDay>({ organizationId, userId }, "meal_workspace", {
      p_class: classId, p_day: day, p_page: page,
    }).then(data => {
      if (!live) return
      if (data.classId !== classId || data.day !== day) throw new Error("Meal day changed. Retry before recording.")
      setResult(previous => previous?.page === page && sameVerified(previous.data, data) === previous.data ? previous : { page, data }); setVerifiedRevision(n => n + 1); setError("")
    }).catch(error => { if (live) { setResult(null); setError(message(error)) } })
      .finally(() => { if (live) setDayChecking(false) })
    return () => { live = false }
  }, [organizationId, userId, classId, day, page, reload])

  const data = result?.page === page ? result.data : null
  if (!data) return error ? <div role="alert">{error} <button className={button} onClick={() => setReload(n => n + 1)}>Retry day</button></div> :
    <p role="status">Loading meal services…</p>
  const canStart = data.canRecord && data.canWrite && data.classActive
  const activePlan = start?.plan ? data.plans.find(plan => plan.id === start.plan?.id) : undefined
  const unavailablePlan = !!start?.plan && (!activePlan || !!activePlan.cancelled_at || !!activePlan.meal_id)
  const serviceState = (plan: MealPlan) => mealPlanState(plan, day, now, paid && data.canReview)
  const attention = data.plans.filter(plan => mealPlanNeedsAttention(serviceState(plan)))
  const recorded = data.plans.filter(plan => !!plan.meal_id)
  const displayedPlans = queue === "attention" ? attention : queue === "recorded" ? recorded : data.plans
  const stateLabel = (plan: MealPlan) => {
    const state = serviceState(plan)
    if (state === "due") return plan.planned_time ? "Planned time reached — no service recorded" : "Earlier planned service — no service recorded"
    if (state === "planned") return plan.planned_time ? `Planned · ${plan.planned_time.slice(0,5)} (${plan.timezone})` : "Planned · no scheduled time"
    if (state === "outstanding") return `${plan.unrecorded} unrecorded`
    if (state === "review") return "Serving recorded · review pending or stale"
    if (state === "unknown") return "Serving recorded · outcome detail unavailable"
    return state === "cancelled" ? "Cancelled" : plan.current_review ? "Reviewed" : "Serving recorded"
  }
  const refreshDay = () => { setDayChecking(true); setReload(n => n + 1) }
  const open = (id: string) => { setRecordId(id); setStart(null); refreshDay() }

  return <>
    <section className="rj-card space-y-3 p-4 sm:p-5" aria-label="Meal services">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 {...deepFocusTarget("meal-services")} className="rj-heading-2">Meal services</h2>
        {canStart && <button className={primary} disabled={dayChecking} onClick={() => { setStart({}); setRecordId("") }}>Start meal attendance</button>}
      </div>
      {requestedMeal && page === initialPage && !data.plans.some(plan => mealFocusToken(plan.id) === requestedMeal) &&
        <p {...deepFocusTarget(requestedMeal)} role="status">The linked service is not on this page. You can review the services below.</p>}
      {!data.plans.length && <p>No meal services recorded or planned for this class and date.</p>}
      <fieldset className="space-y-2">
        <legend className="font-semibold">Service queue (loaded page)</legend>
        <div className="flex flex-wrap gap-2">
          {([{id:"all",label:"All services",count:data.plans.length},{id:"attention",label:"Needs attention",count:attention.length},{id:"recorded",label:"Recorded services",count:recorded.length}] as {id:ServiceQueue;label:string;count:number}[]).map(item=><button type="button" key={item.id} aria-pressed={queue===item.id} className={`rj-button ${queue===item.id?"rj-button-primary":"rj-button-secondary"}`} onClick={()=>setQueue(item.id)}>{item.label} ({item.count})</button>)}
        </div>
        <p role="status" className="text-sm">Showing {displayedPlans.length} of {data.plans.length} services on this page. Operational counts only; no claim or certification.</p><ContextTooltip label="About meal service queues">No known planned time today ≠ overdue.</ContextTooltip>
      </fieldset>
      {data.plans.length>0 && displayedPlans.length===0 && <p>No services match this queue on this page.</p>}
      <ul className="grid gap-3 lg:grid-cols-2">
        {displayedPlans.map(plan => <li key={plan.id} {...(mealFocusToken(plan.id) ? deepFocusTarget(mealFocusToken(plan.id)!) : {})} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
          <div className="min-w-0 break-words"><p className="font-semibold">{plan.title}</p>
            <p className="text-sm text-[var(--rj-text-secondary)]">{stateLabel(plan)}</p></div>
          {plan.meal_id && (data.canReview || data.canRecord) ? <button className={button} disabled={dayChecking}
            onClick={() => { setRecordId(plan.meal_id!); setStart(null) }}>Open {plan.title}</button> :
            !plan.cancelled_at && canStart && !plan.meal_id && <button className={button} disabled={dayChecking}
              onClick={() => { setRecordId(""); setStart({ plan }) }}>Record {plan.title}</button>}
        </li>)}
      </ul>
      {(page > 0 || data.hasMore) && <div className="flex gap-2">
        <button className={button} disabled={!page} onClick={() => setPage(n => n - 1)}>Previous</button>
        <button className={button} disabled={!data.hasMore} onClick={() => setPage(n => n + 1)}>Next</button>
      </div>}
    </section>
    {start && canStart && unavailablePlan && <div role="status" className="rj-card p-4">This meal plan is no longer available for recording. <button type="button" className={button} onClick={() => setStart(null)}>Close</button></div>}
    {start && canStart && !unavailablePlan && <>
      {activePlan && start.plan?.version !== activePlan.version && <p role="status">Meal plan changed. Review the current plan and confirm the roster again.</p>}
      <StartMeal key={activePlan ? `${activePlan.id}:${activePlan.version}` : "new"} data={data} timezone={activePlan?.timezone ?? timezone}
        plan={activePlan} verifiedRevision={verifiedRevision} checking={dayChecking} onOpen={open} onCancel={() => setStart(null)} onRefresh={refreshDay} />
    </>}
    {recordId && <RecordMeal key={recordId} scope={scope} id={recordId} refreshDay={refreshDay} />}
  </>
}

function StartMeal({ data, timezone, plan, verifiedRevision, checking, onOpen, onCancel, onRefresh }: {
  data: MealDay; timezone: string; plan?: MealPlan; verifiedRevision: number; checking: boolean; onOpen: (id: string) => void; onCancel: () => void; onRefresh: () => void
}) {
  const validSlots = (Object.keys(mealSlots) as MealSlot[]).filter(slot => !plan ||
    (slot.endsWith("_snack") ? "snack" : slot === "supper" ? "dinner" : slot) === plan.kind)
  const [slot, setSlot] = useState<MealSlot | "">(validSlots.length === 1 ? validSlots[0] : "")
  const [food, setFood] = useState(plan?.menu ?? "")
  const [time, setTime] = useState(() => {
    const now = zonedCivil(new Date().toISOString(), timezone)
    return now.slice(0, 10) === data.day ? now.slice(11, 16) : ""
  })
  const [occurrence, setOccurrence] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [confirmed, setConfirmed] = useState("")
  const [denied, setDenied] = useState(false)
  const [blockedAt, setBlockedAt] = useState<number | null>(null)
  const frozen = busy || denied || checking || (blockedAt !== null && verifiedRevision <= blockedAt)
  const rosterKey = JSON.stringify([data.classVersion, data.currentRoster.map(child => child.id)])
  const operation = useRef<{ key: string; id: string } | null>(null)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    const invalidate = () => { active.current = false; setDenied(true); setError("Meal access changed. Open a verified service again.") }
    const device = (event: Event) => { if ((event as CustomEvent<string>).detail !== "unlocked") invalidate() }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session || session.user.id !== data.userId) invalidate()
    })
    window.addEventListener("rejoyce:capabilities-changed", invalidate); window.addEventListener("rejoyce:device-state", device)
    return () => { active.current = false; subscription.unsubscribe(); window.removeEventListener("rejoyce:capabilities-changed", invalidate); window.removeEventListener("rejoyce:device-state", device) }
  }, [data.userId])
  const instants = time ? civilCandidates(`${data.day}T${time}`, timezone) : []

  async function submit(event: FormEvent) {
    event.preventDefault()
    const instant = instants.length === 1 ? instants[0] : instants.find(value => value === occurrence)
    if (!active.current || !instant || !slot || confirmed !== rosterKey || frozen) return
    const payload = {
      p_class: data.classId, p_day: data.day, p_slot: slot, p_served: instant, p_food: food.trim(),
      p_class_version: data.classVersion, p_roster: data.currentRoster.map(child => child.id),
      p_plan: plan?.id ?? null, p_plan_version: plan?.version ?? null,
    }
    const key = JSON.stringify(payload)
    if (operation.current?.key !== key) operation.current = { key, id: crypto.randomUUID() }
    setBusy(true)
    setError("")
    try {
      const record = await mealRequest<{ id: string }>("start_meal_service", { ...payload, p_operation: operation.current.id })
      if (!active.current) return
      if (!record?.id) throw new Error("Meal service could not be confirmed.")
      onOpen(record.id)
    } catch (error) {
      if (!active.current) return
      setError(message(error))
      if (mealAccessDenied(error)) setDenied(true)
      if (requiresMealReread(error)) { setBlockedAt(verifiedRevision); onRefresh() }
    }
    finally { if (active.current) setBusy(false) }
  }

  if (denied) return <div role="alert" className="rj-card p-4">{error} <button type="button" className={button} onClick={onCancel}>Close</button></div>
  return <form onSubmit={submit} className="rj-card space-y-4 p-4 sm:p-5">
    <h2 className="rj-heading-2">Start a meal service</h2>
    <div className="grid gap-4 sm:grid-cols-2">
      <label>Meal type<select className="rj-input" required value={slot} disabled={frozen}
        onChange={event => setSlot(event.currentTarget.value as MealSlot)}>
        <option value="">Choose a meal</option>
        {validSlots.map(value => <option key={value} value={value}>{mealSlots[value]}</option>)}
      </select></label>
      <label>Actual serving time ({timezone})
        <input className="rj-input" type="time" required value={time} disabled={frozen}
          onChange={event => { setTime(event.currentTarget.value); setOccurrence("") }} />
      </label>
    </div>
    {time && !instants.length && <p role="alert">This local time does not exist. Choose another time.</p>}
    {instants.length > 1 && <label>Choose the correct occurrence
      <select className="rj-input" required value={occurrence} disabled={frozen} onChange={event => setOccurrence(event.currentTarget.value)}>
        <option value="">Choose an occurrence</option>
        {instants.map(value => <option key={value} value={value}>{zonedLabel(value, timezone)} · {value}</option>)}
      </select>
    </label>}
    <label className="block">Food offered
      <textarea className="rj-input" rows={2} required maxLength={2000} value={food} disabled={frozen}
        onChange={event => setFood(event.currentTarget.value)} />
    </label>
    <details><summary className="min-h-11 cursor-pointer">See roster ({data.currentRoster.length} children)</summary>
      <ul className="list-disc space-y-1 pl-5">{data.currentRoster.map(child => <li key={child.id}>{child.name}{child.active ? "" : " (inactive)"}</li>)}</ul>
    </details>
    <label className="flex min-h-12 items-center gap-3"><input type="checkbox" className="size-5 accent-teal-700"
      checked={confirmed === rosterKey} disabled={frozen}
      onChange={event => setConfirmed(event.currentTarget.checked ? rosterKey : "")} /> I checked the class roster for this serving.</label>
    {error && <div role="alert">{error} <button type="button" className={button} onClick={onRefresh}>Refresh roster and plans</button></div>}
    <div className="flex flex-wrap gap-2">
      <button className={primary} disabled={frozen || confirmed !== rosterKey || !food.trim() || !instants.length}>Save and take attendance</button>
      <button type="button" className={button} disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>
}

function RecordMeal({ scope, id, refreshDay }: { scope: Scope; id: string; refreshDay: () => void }) {
  const paid = useContext(PaidMeals)
  const [record, setRecord] = useState<MealRecord | null>(null)
  const [queue, setQueue] = useState<ServiceQueue>("all")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const { organizationId, userId } = scope
  const operation = useRef<{ key: string; id: string } | null>(null)
  const rosterQueue = useQueueMotion<HTMLUListElement>(JSON.stringify([organizationId,userId,id,queue]))
  const rosterProgress = useRef<HTMLDivElement>(null)

  const mounted = useRef(false), inFlight = useRef(false), reading = useRef(true)
  const verifiedRecord = useRef<MealRecord | null>(null)
  const [checking, setChecking] = useState(true)
  const locked = busy || checking
  useEffect(() => {
    mounted.current = true
    const invalidate = () => {
      mounted.current = false; verifiedRecord.current = null; setRecord(null); setError("Meal access changed. Reopen the verified service."); setBusy(false)
    }
    const device = (event: Event) => { if ((event as CustomEvent<string>).detail !== "unlocked") invalidate() }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session || session.user.id !== userId) invalidate()
    })
    window.addEventListener("rejoyce:capabilities-changed", invalidate); window.addEventListener("rejoyce:device-state", device)
    return () => {
      mounted.current = false; verifiedRecord.current = null; subscription.unsubscribe()
      window.removeEventListener("rejoyce:capabilities-changed", invalidate); window.removeEventListener("rejoyce:device-state", device)
    }
  }, [userId])
  useEffect(() => {
    let live = true
    reading.current = true; setChecking(true)
    void verifiedMealRecord({ organizationId, userId }, id).then(result => {
      if (live && mounted.current) { const current = sameVerified(verifiedRecord.current, result); verifiedRecord.current = current; setRecord(current); setError("") }
    }).catch(error => { if (live && mounted.current) { verifiedRecord.current = null; setRecord(null); setError(message(error)) } })
      .finally(() => { if (live && mounted.current) { reading.current = false; setChecking(false) } })
    return () => { live = false }
  }, [organizationId, userId, id, reload])

  const retryRecord = () => { if (!mounted.current) return; reading.current = true; setChecking(true); setReload(n => n + 1) }
  async function save(write: () => Promise<unknown>, fromRoster = false) {
    if (busy || inFlight.current || reading.current || !mounted.current || !record || verifiedRecord.current !== record) return false
    // Some quick-action controls disappear after a successful record. Keep keyboard focus in the roster workflow.
    if (fromRoster && rosterQueue.current?.contains(document.activeElement)) rosterProgress.current?.focus({preventScroll:true})
    inFlight.current = true; setBusy(true); setError("")
    let wrote = false
    try {
      await write(); wrote = true
      if (!mounted.current) return false
      const current = await verifiedMealRecord(scope, id)
      if (!mounted.current) return false
      const confirmed = sameVerified(verifiedRecord.current, current); verifiedRecord.current = confirmed; setRecord(confirmed)
      refreshDay()
      return true
    } catch (error) {
      if (mounted.current) {
        // A confirmed mutation must never leave its old writable version on
        // screen if the authoritative reread fails. Explicit denial also
        // invalidates the last snapshot; retry reads before further writes.
        if (wrote || requiresMealReread(error)) {
          verifiedRecord.current = null; setRecord(null)
        }
        setError(wrote ? "Meal change was accepted, but the updated record could not be verified. Retry the record before recording again." :
          requiresMealReread(error) ? `${message(error)} Retry the record before recording again.` : message(error))
        if (wrote || requiresMealReread(error)) refreshDay()
      }
      return false
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }

  if (!record) return error ? <div role="alert">{error} <button className={button} onClick={retryRecord}>Retry record</button></div> :
    <p role="status">Loading attendance roster…</p>

  const canRecord = record.canRecord && record.canWrite
  const saved = new Map(record.results.map(result => [result.child_id, result]))
  const expected = new Set(record.roster.map(child => child.id))
  const children = [...record.roster.filter(child => !saved.has(child.id)), ...record.roster.filter(child => saved.has(child.id)),
    ...record.results.filter(result => !expected.has(result.child_id))
    .map(result => ({ id: result.child_id, name: result.child_name, active: true }))]
  const filteredChildren = children.filter(child => queue === "all" ||
    (queue === "attention" ? outcomeNeedsAttention(saved.get(child.id)?.outcome) : saved.has(child.id)))
  const missing = record.roster.filter(child => !saved.has(child.id)).length
  const uncertain = record.results.filter(result => result.outcome === "unable_to_confirm").length
  const served = record.results.filter(result => result.outcome === "participated").length
  const staleRoster = record.acknowledgedClassVersion !== record.currentClassVersion

  function mark(child: RosterChild, outcome: Outcome, reason: string) {
    const previous = saved.get(child.id)
    const payload = { mealId: id, childId: child.id, mealVersion: record!.version, outcome, reason }
    const key = JSON.stringify([previous?.id, previous?.version, payload])
    if (operation.current?.key !== key) operation.current = { key, id: crypto.randomUUID() }
    return save(() => mealCommand("participation", previous?.id ?? null, previous?.version ?? 0, "record", payload, operation.current?.id), !previous || queue !== "all")
  }

  return <section className="space-y-4" aria-label="Meal attendance roster">
    <header className="rj-card space-y-3 p-4 sm:p-5">
      <h2 className="rj-heading-2">{record.serviceDetails ? mealSlots[record.serviceDetails.slot] : "Meal attendance"}</h2>
      <p>{zonedLabel(record.servedAt, record.timezone)} · {record.offeredFood}</p>
      <div ref={rosterProgress} tabIndex={-1} className="flex flex-wrap gap-2 text-sm" role="status">
        <span className="rounded-lg bg-teal-50 px-3 py-2">{served} served</span>
        <span className="rounded-lg bg-slate-100 px-3 py-2">{missing} unrecorded</span>
        <span className="rounded-lg bg-amber-50 px-3 py-2">{uncertain} unable to confirm</span>
      </div>
      {record.reviewCurrent && <p className="font-semibold text-teal-800">Operational review saved</p>}
      {canRecord && <MealServiceCorrection key={record.version} record={record} busy={locked}
        save={(servedAt, food, reason) => save(() => mealCommand("record", id, record.version, "correct", { servedAt, offeredFood: food, reason }))} />}
      {staleRoster && <div className="space-y-2 rounded-lg bg-amber-50 p-3">
        <p>The class roster changed. Compare before you review this meal.</p>
        <details><summary className="min-h-11 cursor-pointer">Current class roster</summary>
          <ul className="list-disc pl-5">{record.currentRoster.map(child => <li key={child.id}>{child.name}</li>)}</ul>
        </details>
        {canRecord && <button className={button} disabled={locked} onClick={() => void save(() =>
          mealCommand("record", id, record.version, "keep_roster", { classVersion: record.currentClassVersion,
            reason: "Reviewed the current roster and retained the serving roster." }))}>Keep original serving roster</button>}
      </div>}
      {error && <div role="alert" className="space-y-2">{error}
        <button className={button} disabled={locked} onClick={retryRecord}>Refresh meal record</button>
      </div>}
    </header>
    {!children.length && <p>No children on the saved serving roster.</p>}
    <div className="flex items-center gap-1"><span className="text-sm">Saved outcomes remain available.</span><ContextTooltip label="About participant order">Unrecorded children first.</ContextTooltip></div>
    <fieldset className="rj-card space-y-2 p-3">
      <legend className="font-semibold">Participant queue</legend>
      <div className="flex flex-wrap gap-2">
        {([{id:"all",label:"All children",count:children.length},{id:"attention",label:"Needs attention",count:missing+uncertain},{id:"recorded",label:"Recorded outcomes",count:record.results.length}] as {id:ServiceQueue;label:string;count:number}[]).map(item=><button type="button" key={item.id} aria-pressed={queue===item.id} className={`rj-button ${queue===item.id?"rj-button-primary":"rj-button-secondary"}`} onClick={()=>setQueue(item.id)}>{item.label} ({item.count})</button>)}
      </div>
      <p role="status" className="text-sm">Showing {filteredChildren.length} of {children.length} children. Outcome ≠ meal review.</p><ContextTooltip label="About participant queues">Needs attention: unrecorded or unable to confirm.</ContextTooltip>
    </fieldset>
    {children.length>0 && filteredChildren.length===0 && <p>No children match this queue.</p>}
    <ul ref={rosterQueue} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {filteredChildren.map(child => <li key={child.id} data-queue-row={child.id}><Participant child={child} result={saved.get(child.id)} expected={expected.has(child.id)}
        disabled={locked} canRecord={canRecord} mark={mark} /></li>)}
    </ul>
    {canRecord && !!record.additionalChildren.length && <details className="rj-card space-y-3 p-4">
      <summary className="min-h-11 cursor-pointer font-semibold">Record a child from this branch</summary>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {record.additionalChildren.map(child => <li key={child.id}><Participant child={child} expected={false}
          disabled={locked} canRecord={canRecord} mark={mark} /></li>)}
      </ul>
    </details>}
    {record.serviceDetails && <MealOtherCounts key={record.version} record={record} busy={locked} save={save} />}
    {paid && record.canReview && record.canWrite && !record.reviewCurrent &&
      <MealReview key={record.reviewToken} disabled={locked || missing > 0 || staleRoster}
        save={note => save(() => mealCommand("record", id, record.version, "review", { token: record.reviewToken, note }))} />}
  </section>
}

function Participant({ child, result, expected, disabled, canRecord, mark }: {
  child: RosterChild; result?: MealResult; expected: boolean; disabled: boolean; canRecord: boolean
  mark: (child: RosterChild, outcome: Outcome, reason: string) => Promise<boolean>
}) {
  const [outcome, setOutcome] = useState<Outcome>("unable_to_confirm")
  const [reason, setReason] = useState("")
  const [editing, setEditing] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (await mark(child, outcome, reason.trim())) { setEditing(false); setReason("") }
  }

  return <article className="rj-card h-full space-y-2 p-3 sm:p-4">
    <h3 className="break-words font-semibold">{child.name}{child.active === false ? " (inactive)" : ""}</h3>
    <p className="text-sm" aria-live="polite">{result ? outcomeLabels[result.outcome] : "Unrecorded"}</p>
    {canRecord && !result && expected && !editing && <div className="grid grid-cols-2 gap-2">
      <button className={primary} disabled={disabled} aria-label={`Served ${child.name}`}
        onClick={() => void mark(child, "participated", "")}>Served</button>
      <button className={button} disabled={disabled} aria-label={`Not served ${child.name}`}
        onClick={() => void mark(child, "did_not_participate", "")}>Not served</button>
    </div>}
    {canRecord && !editing && <button className={button} disabled={disabled}
      onClick={() => { setOutcome(result?.outcome ?? (expected ? "unable_to_confirm" : "participated")); setEditing(true) }}>
      {result ? "Correct outcome" : expected ? "Unable to confirm" : "Record outcome"}
    </button>}
    {canRecord && editing && <form className="space-y-2" onSubmit={submit}>
      <label className="block">Outcome<select className="rj-input" value={outcome}
        onChange={event => setOutcome(event.currentTarget.value as Outcome)}>
        {Object.entries(outcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label className="block">Reason<textarea className="rj-input" rows={2} required minLength={3} maxLength={500}
        value={reason} onChange={event => setReason(event.currentTarget.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <button className={primary} disabled={disabled || reason.trim().length < 3}>Save outcome</button>
        <button className={button} type="button" disabled={disabled} onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </form>}
  </article>
}

function MealOtherCounts({ record, busy, save }: {
  record: MealRecord; busy: boolean; save: (write: () => Promise<unknown>) => Promise<boolean>
}) {
  const [staff, setStaff] = useState(String(record.serviceDetails?.program_staff_meals ?? ""))
  const [nonProgram, setNonProgram] = useState(String(record.serviceDetails?.non_program_meals ?? ""))
  const paid = useContext(PaidMeals)
  const canEdit = record.canRecord && record.canWrite && paid
  return <form className="rj-card space-y-3 p-4" onSubmit={event => {
    event.preventDefault()
    if (canEdit) void save(() => mealRequest("set_meal_service_counts", {
      p_meal: record.id, p_version: record.version, p_staff: staff === "" ? null : Number(staff),
      p_non_program: nonProgram === "" ? null : Number(nonProgram),
    }))
  }}>
    <h3 className="rj-heading-3">Staff and non-program meals{!paid && " — Center plan required"}</h3>
    <p className="text-sm">Enter 0 if none were served. Leave the field blank if the count is unknown.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Program staff meals<input className="rj-input" type="number" inputMode="numeric" min={0} max={10000} step={1}
        value={staff} readOnly={!canEdit} onChange={event => setStaff(event.currentTarget.value)} /></label>
      <label>Non-program meals<input className="rj-input" type="number" inputMode="numeric" min={0} max={10000} step={1}
        value={nonProgram} readOnly={!canEdit} onChange={event => setNonProgram(event.currentTarget.value)} /></label>
    </div>
    {canEdit && <button className={button} disabled={busy || (
      staff === String(record.serviceDetails?.program_staff_meals ?? "") && nonProgram === String(record.serviceDetails?.non_program_meals ?? ""))}>Save counts</button>}
  </form>
}

function MealServiceCorrection({ record, busy, save }: {
  record: MealRecord; busy: boolean; save: (time: string, food: string, reason: string) => Promise<boolean>
}) {
  const original = zonedCivil(record.servedAt, record.timezone).slice(11, 16)
  const [time, setTime] = useState(original)
  const [food, setFood] = useState(record.offeredFood)
  const [reason, setReason] = useState("")
  const [occurrence, setOccurrence] = useState("")
  const candidates = time && time !== original ? civilCandidates(`${record.day}T${time}`, record.timezone) : []
  const instant = time === original ? record.servedAt : candidates.length === 1 ? candidates[0] : candidates.find(value => value === occurrence)

  return <details className="rounded-lg border p-3">
    <summary className="min-h-11 cursor-pointer">Correct serving details</summary>
    <form className="space-y-3" onSubmit={event => {
      event.preventDefault()
      if (instant && !busy && reason.trim().length >= 3) void save(instant, food.trim(), reason.trim())
    }}>
      <label className="block">Corrected serving time ({record.timezone})
        <input className="rj-input" required type="time" value={time} onChange={event => { setTime(event.currentTarget.value); setOccurrence("") }} />
      </label>
      {time && time !== original && !candidates.length && <p role="alert">This local time does not exist.</p>}
      {candidates.length > 1 && <label className="block">Choose the correct occurrence
        <select className="rj-input" required value={occurrence} onChange={event => setOccurrence(event.currentTarget.value)}>
          <option value="">Choose an occurrence</option>
          {candidates.map(value => <option key={value} value={value}>{zonedLabel(value, record.timezone)} · {value}</option>)}
        </select>
      </label>}
      <label className="block">Corrected food offered<textarea className="rj-input" required rows={2} maxLength={2000}
        value={food} onChange={event => setFood(event.currentTarget.value)} /></label>
      <label className="block">Correction reason<textarea className="rj-input" required rows={2} minLength={3} maxLength={500}
        value={reason} onChange={event => setReason(event.currentTarget.value)} /></label>
      <button className={button} disabled={busy || !instant || !food.trim() || reason.trim().length < 3}>Save serving correction</button>
    </form>
  </details>
}

function MealReview({ disabled, save }: { disabled: boolean; save: (note: string) => Promise<boolean> }) {
  const [note, setNote] = useState("")
  return <form className="rj-card space-y-3 p-4" onSubmit={event => {
    event.preventDefault()
    if (!disabled && note.trim().length >= 3) void save(note.trim())
  }}>
    <h3 className="rj-heading-3">Review meal record</h3>
    <p className="text-sm">Check all roster outcomes and reconcile roster changes before recording your review.</p>
    <label className="block">Review note<textarea className="rj-input" rows={2} required minLength={3} maxLength={1000}
      value={note} onChange={event => setNote(event.currentTarget.value)} /></label>
    <button className={primary} disabled={disabled || note.trim().length < 3}>Save review</button>
  </form>
}

function MealPermissions({ context, refresh }: { context: MealContext; refresh: () => void }) {
  const [staff, setStaff] = useState("")
  const [branch, setBranch] = useState("")
  const scope = context.scopes.find(item => item.user_id === staff && item.branch_id === branch)
  return <details className="rj-card space-y-3 p-4">
    <summary className="min-h-11 cursor-pointer font-semibold">Manage staff meal access</summary>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Staff member<select className="rj-input" value={staff} onChange={event => setStaff(event.currentTarget.value)}>
        <option value="">Choose staff member</option>
        {context.staff.filter(person => person.active).map(person => <option key={person.id} value={person.id}>{person.name || person.id}</option>)}
      </select></label>
      <label>Branch<select className="rj-input" value={branch} onChange={event => setBranch(event.currentTarget.value)}>
        <option value="">Choose branch</option>
        {context.branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
    </div>
    {staff && branch && <MealPermissionEditor key={JSON.stringify([staff, branch, scope?.version])}
      staff={staff} branch={branch} scope={scope} canWrite={context.canWrite} refresh={refresh} />}
  </details>
}

function MealPermissionEditor({ staff, branch, scope, canWrite, refresh }: {
  staff: string; branch: string; scope?: MealContext["scopes"][number]; canWrite: boolean; refresh: () => void
}) {
  const [plan, setPlan] = useState(scope?.plan_meals ?? false)
  const [record, setRecord] = useState(scope?.record_meals ?? false)
  const [review, setReview] = useState(scope?.review_meals ?? false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!canWrite || busy) return
    setBusy(true)
    setError("")
    try {
      await mealCommand("scope", null, scope?.version ?? 0, "configure", { userId: staff, branchId: branch, plan, record, review })
      setNotice(true)
      refresh()
    } catch (error) { setError(message(error)) }
    finally { setBusy(false) }
  }

  return <form className="space-y-2" onSubmit={save}>
    <div className="flex flex-wrap gap-x-4">
      {([
        ["Plan meals", plan, setPlan],
        ["Record meal attendance", record, setRecord],
        ["Review and export meals", review, setReview],
      ] as const).map(([label, checked, set]) => <label key={label} className="flex min-h-12 items-center gap-2">
        <input type="checkbox" className="size-5 accent-teal-700" checked={checked} disabled={busy || !canWrite}
          onChange={event => { set(event.currentTarget.checked); setNotice(false) }} /> {label}
      </label>)}
    </div>
    <button className={button} disabled={busy || !canWrite || notice}>Save meal access</button>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">Meal access saved.</p>}
  </form>
}

const reportColumns = [
  ["organization", "Organization"], ["site", "Site"], ["class", "Class"], ["day", "Service date"],
  ["timezone", "Timezone"], ["served_local", "Actual serving time (local)"], ["slot", "Meal slot"],
  ["service_id", "Serving ID"], ["offered_food", "Food offered"], ["service_recorded_at", "Serving recorded at"],
  ["participant_id", "Participant ID"], ["child_name", "Participant"], ["age_years", "Age on service date (years)"], ["age_months", "Age on service date (months)"],
  ["daily_attendance", "Daily site attendance evidence"],
  ["outcome", "Meal outcome"], ["participation_recorded_at", "Outcome recorded at"], ["participation_recorded_by", "Recorder ID"],
  ["program_staff_meals", "Program staff meals for serving"], ["non_program_meals", "Non-program meals for serving"],
  ["review_current", "Current operational review"], ["reviewed_at", "Reviewed at"],
] as const

function TexasExport({ scope, context, today }: { scope: Scope; context: MealContext; today: string }) {
  const branches = context.branches.filter(branch => context.owner || context.canReviewBranches?.includes(branch.id))
  const [branch, setBranch] = useState(branches.find(branch => branch.active)?.id ?? branches[0]?.id ?? "")
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const active = useRef(false)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])

  async function download(event: FormEvent) {
    event.preventDefault()
    if (busy || !branch) return
    setBusy(true); setError(""); setStatus("")
    try {
      const result = await scopedRequest<Scope & { rows: Record<string, unknown>[] }>(scope, "texas_meal_export", {
        p_branch: branch, p_from: from, p_to: to,
      })
      if (!active.current) return
      if (!result.rows.length) { setStatus("No recorded meals in this range."); return }
      const rows = [reportColumns.map(([, label]) => label), ...result.rows.map(row =>
        reportColumns.map(([field]) => field === "slot" ? mealSlots[row[field] as MealSlot] ?? String(row[field] ?? "") :
          field === "outcome" ? outcomeLabels[row[field] as Outcome] ?? String(row[field] ?? "") : String(row[field] ?? "")))]
      const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n")],
        { type: "text/csv;charset=utf-8" }))
      const link = document.createElement("a")
      link.href = url
      link.download = `texas-meal-records-${from}-${to}.csv`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setStatus(`Downloaded ${result.rows.length} rows.`)
    } catch (error) { if (active.current) setError(message(error)) }
    finally { if (active.current) setBusy(false) }
  }

  return <section className="rj-card space-y-3 p-4 sm:p-5">
    <h2 className="rj-heading-2">Texas meal records</h2>
    <div className="flex items-start gap-1"><p className="text-sm">H1535 working data, up to 31 days. Staff/non-program counts repeat per serving ID. Keep signed form and eligibility review.</p><ContextTooltip label="About Texas meal CSV rows">One participant per serving.</ContextTooltip></div>
    <form className="space-y-3" onSubmit={download}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>Site<select className="rj-input" required value={branch} onChange={event => setBranch(event.currentTarget.value)}>
          <option value="">Choose a site</option>
          {branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Report starts<input className="rj-input" type="date" required value={from} onChange={event => setFrom(event.currentTarget.value)} /></label>
        <label>Report ends<input className="rj-input" type="date" required min={from} value={to} onChange={event => setTo(event.currentTarget.value)} /></label>
      </div>
      <button className={button} disabled={busy || !branch}>Download Texas meal CSV</button>
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
