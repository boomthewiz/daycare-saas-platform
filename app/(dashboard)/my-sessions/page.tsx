"use client"

import { ContextTooltip } from "@/components/ContextHelp"

import { useSchedulingTimezone } from "@/components/SchedulingTimezoneProvider"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { civilDate, zonedLabel } from "@/lib/scheduling-timezone"
import { readGroupActivities } from "@/lib/activity-groups"
import { usePortal } from "@/components/PortalProvider"

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import Link from "next/link"
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Clock3,
  ListChecks,
  LoaderCircle,
  MapPin,
  Play,
  RefreshCw,
  Sparkles,
} from "lucide-react"

import { supabase } from "@/lib/supabase"
import { isTransientWorkspaceRead, workspaceReadError } from "@/lib/background-workspace-read"

type SessionStatus =
  | "scheduled"
  | "confirmed"
  | "in_progress"
  | "paused"
  | "completed"
  | "canceled"
  | "client_absent"
  | "provider_absent"
  | "no_show"

type SessionClient = {
  first_name: string
  preferred_name: string | null
}

type SessionTarget = {
  id: string
  status: "pending" | "active" | "completed" | "skipped"
}

type AssignedSession = {
  activity_title?: string
  group_activity?: boolean
  child_count?: number
  id: string
  client_id: string
  provider_id: string | null
  workflow_intent?: string
  session_type: string
  status: SessionStatus
  attendance_status: string
  scheduled_start: string | null
  scheduled_end: string | null
  started_at: string | null
  completed_at: string | null
  location: string | null
  prepared_at: string | null
  clients: SessionClient | null
  session_targets: SessionTarget[]
}

export default function MySessionsPage() {
  const { data: access, error, refresh } = useEffectiveCapabilities()
  if (!access) {
    if (!error) return <MySessionsLoading />
    return <div className="rj-card p-5" data-workspace-ready="/my-sessions" role="alert">
      <p>{error}</p>
      <button type="button" className="rj-button rj-button-secondary" onClick={() => void refresh()}>Retry access check</button>
    </div>
  }
  return <VerifiedMySessions key={JSON.stringify([access.organizationId, access.userId,access.clinical,access.owner,access.clients,access.sessions])} userId={access.userId} clinical={access.clinical} />
}

function VerifiedMySessions({ userId,clinical }: { userId: string;clinical:boolean }) {
  const { t } = usePortal()
  const {data:clock}=useSchedulingTimezone()
  const timezone=clock?.timezone||""

  const [sessions, setSessions] =
    useState<AssignedSession[]>([])

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [hasSnapshot,setHasSnapshot]=useState(false)
  const [stale,setStale]=useState(false)

  const [pageError, setPageError] =
    useState<string | null>(null)
  const generation = useRef(0)
  const pending = useRef(false)
  const verified = useRef(false)
  const unlocked = useRef(true)

  const loadSessions = useCallback(
    async (showRefreshState = false) => {
      if (!unlocked.current) return
      if(pending.current){if(showRefreshState)setRefreshing(true);return}
      const request = ++generation.current
      pending.current = true
      if (showRefreshState) setRefreshing(true)

      try {
        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser()

        if (request !== generation.current) return
        if (userError) throw new Error("Unable to verify the current account.")
        if (user?.id !== userId) {
          throw Object.assign(new Error("Sign in again to see your sessions."), { status: 401 })
        }

        /*
         * RLS already limits frontline staff to sessions
         * assigned to their user ID.
         *
         * The provider_id filter makes the intent explicit
         * and avoids requesting unrelated rows.
         */
        const result = await supabase
          .from("sessions")
          .select(`
            id,
            client_id,
            provider_id,
            workflow_intent,
            session_type,
            status,
            attendance_status,
            scheduled_start,
            scheduled_end,
            started_at,
            completed_at,
            location,
            prepared_at,
            clients (
              first_name,
              preferred_name
            ),
            session_targets (
              id,
              status
            )
          `)
          .eq("provider_id", user.id)
          .order("scheduled_start", {
            ascending: true,
          }).order("id")
        if (request !== generation.current) return
        if (result.error) throw workspaceReadError(result.error,result.status)
        if(!Array.isArray(result.data))throw new Error("Unable to verify your assigned sessions.")
        const groups=await readGroupActivities({assigned:true})
        if (request !== generation.current) return
        const raw=[...result.data,...groups] as unknown as AssignedSession[]
        if(raw.some(row=>!row||typeof row.id!=="string"||typeof row.status!=="string"||typeof row.session_type!=="string"||(!row.group_activity&&(row.provider_id!==userId||(row.workflow_intent!=="clinical"&&row.workflow_intent!=="activity")))))throw new Error("Unable to verify your assigned sessions.")
        const assigned=raw.filter(row=>clinical||row.workflow_intent==="activity"||row.group_activity===true)
        assigned.sort((a, b) =>
          new Date(a.scheduled_start || 0).getTime() - new Date(b.scheduled_start || 0).getTime() || a.id.localeCompare(b.id))
        verified.current = true
        setHasSnapshot(true);setStale(false);setNow(new Date())
        setSessions(previous => JSON.stringify(previous) === JSON.stringify(assigned) ? previous : assigned)
        setPageError(null)
      } catch (error) {
        if (request !== generation.current) return
        if(verified.current&&isTransientWorkspaceRead(error)){
          setStale(true)
          setPageError("Last verified assignments shown. Refresh failed; recheck before opening work.")
        }else{
          verified.current=false;setHasSnapshot(false);setStale(false);setSessions([])
          setPageError("Unable to verify your assigned sessions. Retry access.")
        }
      } finally {
        if (request === generation.current) {
          pending.current = false
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [userId,clinical]
  )

  const [now,setNow]=useState(()=>new Date())
  useEffect(() => {
    const counter=generation,inFlight=pending
    let active=true
    const refresh=()=>{if(active&&!document.hidden&&unlocked.current)void loadSessions()}
    const invalidate=()=>{
      counter.current++;inFlight.current=false;verified.current=false
      setSessions([]);setHasSnapshot(false);setStale(false);setPageError(null);setLoading(true);setRefreshing(false)
    }
    const onDevice=(event:Event)=>{
      unlocked.current=(event as CustomEvent<string>).detail==="unlocked"
      if(unlocked.current){refresh();return}
      invalidate()
    }
    const capabilityChanged=()=>{invalidate();refresh()}
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
      if(!active)return
      if(event==="SIGNED_OUT"||!session||session.user.id!==userId){unlocked.current=false;invalidate();return}
      if(event!=="INITIAL_SESSION")window.setTimeout(refresh,0)
    })
    void loadSessions()
    const timer=window.setInterval(refresh,60000)
    window.addEventListener("focus",refresh)
    document.addEventListener("visibilitychange",refresh)
    window.addEventListener("rejoyce:device-state",onDevice)
    window.addEventListener("rejoyce:capabilities-changed",capabilityChanged)
    return()=>{active=false;counter.current++;inFlight.current=false;subscription.unsubscribe();clearInterval(timer);window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("rejoyce:device-state",onDevice);window.removeEventListener("rejoyce:capabilities-changed",capabilityChanged)}
  },[loadSessions,userId])

  const activeSession = useMemo(
    () =>
      sessions.find((session) =>
        ["in_progress", "paused"].includes(
          session.status
        )
      ) || null,
    [sessions]
  )

  const nextSession = useMemo(() => {
    if (activeSession) {
      return activeSession
    }

    return (
      sessions.find((session) => {
        if (
          !session.scheduled_start ||
          !["scheduled", "confirmed"].includes(
            session.status
          )
        ) {
          return false
        }

        return (
          new Date(session.scheduled_start).getTime() >=
          now.getTime() - 30 * 60 * 1000
        )
      }) || null
    )
  }, [activeSession, now, sessions])

  const todaySessions = useMemo(
    () =>
      sessions.filter((session) =>
        isSameLocalDay(
          session.scheduled_start,
          now,timezone
        )
      ),
    [sessions,timezone,now]
  )

  const todayRemaining = useMemo(
    () =>
      todaySessions.filter(
        (session) =>
          ![
            "completed",
            "canceled",
            "client_absent",
            "provider_absent",
            "no_show",
          ].includes(session.status)
      ),
    [todaySessions]
  )

  const completedSessions = useMemo(
    () =>
      sessions
        .filter(
          (session) =>
            session.status === "completed"
        )
        .sort((a, b) => {
          const aTime = a.completed_at
            ? new Date(a.completed_at).getTime()
            : 0

          const bTime = b.completed_at
            ? new Date(b.completed_at).getTime()
            : 0

          return bTime - aTime
        }),
    [sessions]
  )

  const upcomingSessions = useMemo(
    () =>
      sessions.filter((session) => {
        if (!session.scheduled_start) return false

        if (
          !["scheduled", "confirmed"].includes(
            session.status
          )
        ) {
          return false
        }

        return (
          new Date(session.scheduled_start).getTime() >=
          now.getTime() - 30 * 60 * 1000
        )
      }),
    [now, sessions]
  )

  if (loading) {
    return <MySessionsLoading />
  }

  return (
    <main className="rj-page min-h-screen" data-workspace-ready="/my-sessions">
      <div className="mx-auto w-full max-w-7xl pb-8">
        <div className="space-y-6 py-3 sm:py-6">
          {/* Header */}
          <header className="rj-workspace-banner">
            <div className="relative">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="inline-flex items-center gap-2 rounded-full bg-[var(--rj-teal-50)] px-3 py-1.5 text-sm font-bold text-[var(--rj-teal-700)]">
                    <Sparkles size={15} />
                    Care Workspace
                  </span>

                  <div className="mt-4 flex items-center gap-1"><h1 className="rj-heading-1">{t("My Sessions")}</h1><ContextTooltip label="About My Sessions">Upcoming work and active documentation.</ContextTooltip></div>
                </div>

                <button
                  type="button"
                  onClick={() => loadSessions(true)}
                  disabled={refreshing}
                  aria-label={t("Refresh sessions")}
                  className="rj-icon-button shrink-0"
                >
                  {refreshing ? (
                    <LoaderCircle
                      size={20}
                      className="animate-spin"
                    />
                  ) : (
                    <RefreshCw size={20} />
                  )}
                </button>
              </div>
            </div>
          </header>

          {pageError && (
            <div role="alert" className="rounded-[var(--rj-radius-md)] bg-[var(--rj-danger-soft)] p-4">
              <div className="flex gap-3">
                <CircleAlert
                  size={21}
                  className="shrink-0 text-[var(--rj-danger)]"
                />

                <div>
                  <p className="font-bold text-[var(--rj-danger)]">
                    {stale?"Refresh unavailable":"Assignments unavailable"}
                  </p>

                  <p className="rj-caption mt-1">
                    {pageError}
                  </p>
                </div>
              </div>
            </div>
          )}

          {hasSnapshot?<>
          {/* Daily count */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <MobileStatCard
              label="Today"
              value={todaySessions.length}
              description={t("Scheduled sessions")}
              icon={CalendarDays}
              background="var(--rj-blue-100)"
              foreground="var(--rj-blue-700)"
            />

            <MobileStatCard
              label="Remaining"
              value={todayRemaining.length}
              description="Still to complete"
              icon={Clock3}
              background="var(--rj-lavender-100)"
              foreground="var(--rj-lavender-700)"
            />
          </section>

          {/* Main next-session card */}
          <section>
            <div className="mb-3">
              <p className="rj-label">
                Your Next Step
              </p>

              <h2 className="rj-heading-2 mt-1">
                {activeSession
                  ? t("Continue Session")
                  : t("Next Session")}
              </h2>
            </div>

            {nextSession ? (
              <FeaturedSessionCard
                session={nextSession} stale={stale}
              />
            ) : (
              <div className="rj-card p-7 text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--rj-mint-100)] text-[var(--rj-mint-700)]">
                  <CheckCircle2 size={28} />
                </div>

                <h3 className="rj-heading-3 mt-4">
                  {stale?"No next assignment in last verified view":"You are caught up"}
                </h3>

                <p className="rj-caption mx-auto mt-2 max-w-sm">{stale?"Recheck before relying on this list.":t("Your next assigned session will appear here when it is scheduled.")}</p>
              </div>
            )}
          </section>

          {/* Today's remaining sessions */}
          <SessionSection
            title="Today’s Schedule"
            description={t("Your remaining assigned sessions")}
            sessions={todayRemaining.filter(
              (session) =>
                session.id !== nextSession?.id
            )}
            emptyMessage="No other sessions remain today." stale={stale}
          />

          {/* Upcoming sessions */}
          <SessionSection
            title="Coming Up"
            description={t("Future assigned sessions")}
            sessions={upcomingSessions.filter(
              (session) =>
                session.id !== nextSession?.id &&
                !isSameLocalDay(
                  session.scheduled_start,
                  now,timezone
                )
            )}
            emptyMessage="No additional sessions are scheduled." stale={stale}
          />

          {/* Completed */}
          <Link href={stale?"#":"/my-sessions/history"} aria-disabled={stale} tabIndex={stale?-1:undefined} onClick={stale?event=>event.preventDefault():undefined} className="rj-button rj-button-secondary">{t("Browse all session history")}</Link>
          <SessionSection
            title="Recently Completed"
            description={t("Open a completed session to finish or review its note")}
            sessions={completedSessions.slice(0, 5)}
            emptyMessage="Completed sessions will appear here." stale={stale}
            completed
          />
          </>:<p role="status">No verified assignment list is available. Refresh to check.</p>}
        </div>
      </div>
    </main>
  )
}

function FeaturedSessionCard({
  session,stale,
}: {
  session: AssignedSession;stale:boolean
}) {
  const { t } = usePortal()
  const {data:clock}=useSchedulingTimezone()
  const timezone=clock?.timezone||""

  const targetCount =
    session.session_targets?.length || 0

  const prepared =
    Boolean(session.prepared_at) &&
    targetCount > 0

  const active = ["in_progress", "paused"].includes(
    session.status
  )

  return (
    session.workflow_intent === "activity" ? <article className="rj-card p-5"><h3 className="rj-heading-3">{session.activity_title || getClientName(session.clients)}</h3><p>Activity scheduled · {formatLabel(session.session_type)}</p><p>No clinical targets or note required. Attendance is separate.</p><Link className={`rj-button mt-3 ${stale?"rj-button-secondary opacity-55":"rj-button-primary"}`} href={stale?"#":`/activity/${session.id}`} aria-disabled={stale} tabIndex={stale?-1:undefined} onClick={stale?event=>event.preventDefault():undefined}>View activity</Link></article> : <article className="relative overflow-hidden rounded-[var(--rj-radius-xl)] border border-[var(--rj-teal-100)] bg-white p-6 shadow-[var(--rj-shadow-medium)]">
      <div className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full bg-[var(--rj-teal-100)] opacity-65" />

      <div className="relative">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="rj-caption">
              {formatDateRange(
                session.scheduled_start,
                session.scheduled_end,timezone
              )}
            </p>

            <h3 className="rj-heading-1 mt-2">
              {getClientName(session.clients)}
            </h3>

            <p className="rj-body mt-2 text-[var(--rj-text-secondary)]">
              {formatLabel(session.session_type)}
            </p>
          </div>

          <SessionStatusBadge
            status={session.status}
          />
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3">
          <SessionInfoTile
            icon={ListChecks}
            label={t("Targets")}
            value={`${targetCount} prepared`}
          />

          <SessionInfoTile
            icon={MapPin}
            label="Location"
            value={session.location || "Not specified"}
          />
        </div>

        {!prepared && (
          <div className="mt-4 rounded-[var(--rj-radius-md)] bg-[var(--rj-warning-soft)] p-4">
            <div className="flex gap-3">
              <CircleAlert
                size={20}
                className="shrink-0 text-[#926c22]"
              />

              <div>
                <p className="text-sm font-bold text-[#926c22]">{t("Targets are not ready")}</p>

                <p className="rj-caption mt-1">{t("Contact an administrator before beginning this session.")}</p>
              </div>
            </div>
          </div>
        )}

        <Link
          href={
            stale?"#":session.status === "completed"
              ? `/session/${session.id}/complete`
              : `/session/${session.id}`
          }
          className={`rj-button mt-6 w-full ${
            !stale&&(prepared || active)
              ? "rj-button-primary"
              : "rj-button-secondary pointer-events-none opacity-55"
          }`}
          aria-disabled={stale||(!prepared && !active)} tabIndex={stale?-1:undefined} onClick={stale?event=>event.preventDefault():undefined}
        >
          {active ? (
            <Play size={20} />
          ) : (
            <ArrowRight size={20} />
          )}

          {active
            ? t("Continue Session")
            : session.status === "completed"
              ? "Review Documentation"
              : "Prepare and Start"}
        </Link>
      </div>
    </article>
  )
}

function SessionSection({
  title,
  description,
  sessions,
  emptyMessage,
  completed = false,stale,
}: {
  title: string
  description: string
  sessions: AssignedSession[]
  emptyMessage: string
  completed?: boolean;stale:boolean
}) {
  return (
    <section>
      <div className="mb-3">
        <div className="flex items-center gap-1"><h2 className="rj-heading-2">{title}</h2><ContextTooltip label={`About ${title}`}>{description}</ContextTooltip></div>
      </div>

      {sessions.length === 0 ? (
        <div className="rj-card p-5 text-center">
          <p className="rj-caption">
            {stale?"No entries in the last verified list.":emptyMessage}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {sessions.map((session) => (
            <CompactSessionCard
              key={session.id}
              session={session}
              completed={completed} stale={stale}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function CompactSessionCard({
  session,
  completed,stale,
}: {
  session: AssignedSession
  completed: boolean;stale:boolean
}) {
  const { t } = usePortal()
  const {data:clock}=useSchedulingTimezone()
  const timezone=clock?.timezone||""

  const targetCount =
    session.session_targets?.length || 0

  const prepared =
    Boolean(session.prepared_at) &&
    targetCount > 0

  return (
    <Link
      href={
        stale?"#":session.workflow_intent === "activity" ? `/activity/${session.id}` : completed
          ? `/session/${session.id}/complete`
          : `/session/${session.id}`
      }
      aria-disabled={stale} tabIndex={stale?-1:undefined} onClick={stale?event=>event.preventDefault():undefined} className={`rj-card block p-5 ${stale?"":"rj-card-interactive"}`}
    >
      <div className="flex items-center gap-4">
        <div
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${
            completed
              ? "bg-[var(--rj-success-soft)] text-[var(--rj-mint-700)]"
              : "bg-[var(--rj-blue-100)] text-[var(--rj-blue-700)]"
          }`}
        >
          {completed ? (
            <CheckCircle2 size={23} />
          ) : (
            <CalendarDays size={23} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <h3 className="truncate font-bold">
              {getClientName(session.clients)}
            </h3>

            <ArrowRight
              size={18}
              className="shrink-0 text-[var(--rj-text-muted)]"
            />
          </div>

          <p className="rj-caption mt-1">
            {formatDateRange(
              session.scheduled_start,
              session.scheduled_end,timezone
            )}
          </p>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <SessionStatusBadge
              status={session.status}
            />

            <span
              className={`rj-badge ${
                session.workflow_intent === "activity" || prepared
                  ? "rj-badge-success"
                  : "rj-badge-warning"
              }`}
            >
              {session.workflow_intent === "activity" ? "Activity scheduled" : prepared
                ? `${targetCount} targets`
                : t("Needs targets")}
            </span>
          </div>
        </div>
      </div>
    </Link>
  )
}

function MobileStatCard({
  label,
  value,
  description,
  icon: Icon,
  background,
  foreground,
}: {
  label: string
  value: number
  description: string
  icon: typeof CalendarDays
  background: string
  foreground: string
}) {
  return (
    <article className="rj-card p-4">
      <div
        className="flex h-10 w-10 items-center justify-center rounded-full"
        style={{
          background,
          color: foreground,
        }}
      >
        <Icon size={20} />
      </div>

      <p className="mt-4 text-2xl font-extrabold">
        {value}
      </p>

      <div className="mt-1 flex items-center gap-1"><p className="font-bold">{label}</p><ContextTooltip label={`About ${label}`}>{description}</ContextTooltip></div>
    </article>
  )
}

function SessionInfoTile({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof CalendarDays
  label: string
  value: string
}) {
  return (
    <div className="rounded-[var(--rj-radius-md)] bg-[var(--rj-surface-muted)] p-4">
      <Icon
        size={19}
        className="text-[var(--rj-teal-700)]"
      />

      <p className="mt-3 text-xs font-bold uppercase tracking-wide text-[var(--rj-text-muted)]">
        {label}
      </p>

      <p className="mt-1 truncate text-sm font-bold">
        {value}
      </p>
    </div>
  )
}

function SessionStatusBadge({
  status,
}: {
  status: SessionStatus
}) {
  let className = "rj-badge-info"

  if (status === "completed") {
    className = "rj-badge-success"
  } else if (
    status === "in_progress" ||
    status === "paused"
  ) {
    className = "rj-badge-warning"
  } else if (
    status === "canceled" ||
    status === "client_absent" ||
    status === "provider_absent" ||
    status === "no_show"
  ) {
    className = "rj-badge-danger"
  }

  return (
    <span className={`rj-badge ${className}`}>
      {formatLabel(status)}
    </span>
  )
}

function MySessionsLoading() {
  const { t } = usePortal()

  return (
    <main className="rj-page flex min-h-[60vh] items-center justify-center">
      <div className="text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--rj-teal-100)]">
          <LoaderCircle
            size={30}
            className="animate-spin text-[var(--rj-teal-700)]"
          />
        </div>

        <p className="rj-body mt-4 text-[var(--rj-text-secondary)]">{t("Loading your sessions…")}</p>
      </div>
    </main>
  )
}

function getClientName(
  client: SessionClient | null
): string {
  return (
    client?.preferred_name?.trim() ||
    client?.first_name ||
    "Assigned client"
  )
}

function isSameLocalDay(dateValue:string|null,comparisonDate:Date,timezone:string):boolean { return !!dateValue&&!!timezone&&civilDate(dateValue,timezone)===civilDate(comparisonDate.toISOString(),timezone) }

function formatLabel(value: string): string {
  return value
    .split("_")
    .map(
      (word) =>
        word.charAt(0).toUpperCase() +
        word.slice(1)
    )
    .join(" ")
}

function formatDateRange(start:string|null,end:string|null,timezone:string):string { return timezone?`${zonedLabel(start,timezone)} – ${zonedLabel(end,timezone)}`:"Organization scheduling timezone not confirmed" }
