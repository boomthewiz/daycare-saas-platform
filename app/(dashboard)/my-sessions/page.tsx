"use client"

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
  return <VerifiedMySessions key={JSON.stringify([access.organizationId, access.userId])} userId={access.userId} />
}

function VerifiedMySessions({ userId }: { userId: string }) {
  const { t } = usePortal()
  const {data:clock}=useSchedulingTimezone()
  const timezone=clock?.timezone||""

  const [sessions, setSessions] =
    useState<AssignedSession[]>([])

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const [pageError, setPageError] =
    useState<string | null>(null)
  const generation = useRef(0)
  const pending = useRef(false)
  const verified = useRef(false)
  const unlocked = useRef(true)

  const loadSessions = useCallback(
    async (showRefreshState = false) => {
      if (!unlocked.current || pending.current) return
      const request = ++generation.current
      pending.current = true
      if (showRefreshState) setRefreshing(true)

      try {
        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser()

        if (request !== generation.current) return
        if (userError) throw userError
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
        if (result.error) throw Object.assign(new Error(result.error.message), { status: result.status })

        const assigned = [...(result.data || []), ...await readGroupActivities({assigned:true})] as unknown as AssignedSession[]
        if (request !== generation.current) return
        assigned.sort((a, b) =>
          new Date(a.scheduled_start || 0).getTime() - new Date(b.scheduled_start || 0).getTime() || a.id.localeCompare(b.id))
        verified.current = true
        setSessions(previous => JSON.stringify(previous) === JSON.stringify(assigned) ? previous : assigned)
        setPageError(null)
      } catch (error) {
        if (request !== generation.current) return
        const status = error && typeof error === "object" && "status" in error ? error.status : undefined
        if (status === 401 || status === 403) {
          verified.current = false
          setSessions([])
        }
        if (!showRefreshState && verified.current) return

        setPageError(
          error instanceof Error
            ? error.message
            : "Unable to load your sessions."
        )
      } finally {
        if (request === generation.current) {
          pending.current = false
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [userId]
  )

  const [now,setNow]=useState(()=>new Date())
  useEffect(() => {
    const counter = generation
    const inFlight = pending
    const refresh = () => {
      if (document.hidden || !unlocked.current) return
      setNow(new Date())
      void loadSessions()
    }
    const onDevice = (event: Event) => {
      unlocked.current = (event as CustomEvent<string>).detail === "unlocked"
      if (unlocked.current) { refresh(); return }
      counter.current++
      inFlight.current = false
      verified.current = false
      setSessions([])
      setPageError(null)
      setLoading(true)
      setRefreshing(false)
    }
    void loadSessions()
    const timer = window.setInterval(refresh, 60_000)
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    window.addEventListener("rejoyce:device-state", onDevice)
    return () => {
      counter.current++
      inFlight.current = false
      window.clearInterval(timer)
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
      window.removeEventListener("rejoyce:device-state", onDevice)
    }
  }, [loadSessions])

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
          <header className="relative overflow-hidden rounded-[var(--rj-radius-xl)] border border-[var(--rj-border)] bg-white p-6 shadow-[var(--rj-shadow-soft)]">
            <div className="pointer-events-none absolute -right-14 -top-16 h-44 w-44 rounded-full bg-[var(--rj-blue-100)] opacity-70" />

            <div className="pointer-events-none absolute -bottom-20 right-20 h-40 w-40 rounded-full bg-[var(--rj-lavender-100)] opacity-55" />

            <div className="relative">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="inline-flex items-center gap-2 rounded-full bg-[var(--rj-teal-50)] px-3 py-1.5 text-sm font-bold text-[var(--rj-teal-700)]">
                    <Sparkles size={15} />
                    Care Workspace
                  </span>

                  <h1 className="rj-heading-1 mt-4">{t("My Sessions")}</h1>

                  <p className="rj-body mt-2 text-[var(--rj-text-secondary)]">
                    See what is next and continue active
                    documentation.
                  </p>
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
            <div className="rounded-[var(--rj-radius-md)] bg-[var(--rj-danger-soft)] p-4">
              <div className="flex gap-3">
                <CircleAlert
                  size={21}
                  className="shrink-0 text-[var(--rj-danger)]"
                />

                <div>
                  <p className="font-bold text-[var(--rj-danger)]">
                    Unable to load everything
                  </p>

                  <p className="rj-caption mt-1">
                    {pageError}
                  </p>
                </div>
              </div>
            </div>
          )}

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
                session={nextSession}
              />
            ) : (
              <div className="rj-card p-7 text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--rj-mint-100)] text-[var(--rj-mint-700)]">
                  <CheckCircle2 size={28} />
                </div>

                <h3 className="rj-heading-3 mt-4">
                  You are caught up
                </h3>

                <p className="rj-caption mx-auto mt-2 max-w-sm">{t("Your next assigned session will appear here when it is scheduled.")}</p>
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
            emptyMessage="No other sessions remain today."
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
            emptyMessage="No additional sessions are scheduled."
          />

          {/* Completed */}
          <Link href="/my-sessions/history" className="rj-button rj-button-secondary">{t("Browse all session history")}</Link>
          <SessionSection
            title="Recently Completed"
            description={t("Open a completed session to finish or review its note")}
            sessions={completedSessions.slice(0, 5)}
            emptyMessage="Completed sessions will appear here."
            completed
          />
        </div>
      </div>
    </main>
  )
}

function FeaturedSessionCard({
  session,
}: {
  session: AssignedSession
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
    session.workflow_intent === "activity" ? <article className="rj-card p-5"><h3 className="rj-heading-3">{session.activity_title || getClientName(session.clients)}</h3><p>Activity scheduled · {formatLabel(session.session_type)}</p><p>No clinical targets or note required. Attendance is separate.</p><Link className="rj-button rj-button-primary mt-3" href={`/activity/${session.id}`}>View activity</Link></article> : <article className="relative overflow-hidden rounded-[var(--rj-radius-xl)] border border-[var(--rj-teal-100)] bg-white p-6 shadow-[var(--rj-shadow-medium)]">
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
            session.status === "completed"
              ? `/session/${session.id}/complete`
              : `/session/${session.id}`
          }
          className={`rj-button mt-6 w-full ${
            prepared || active
              ? "rj-button-primary"
              : "rj-button-secondary pointer-events-none opacity-55"
          }`}
          aria-disabled={!prepared && !active}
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
  completed = false,
}: {
  title: string
  description: string
  sessions: AssignedSession[]
  emptyMessage: string
  completed?: boolean
}) {
  return (
    <section>
      <div className="mb-3">
        <p className="rj-label">
          {description}
        </p>

        <h2 className="rj-heading-2 mt-1">
          {title}
        </h2>
      </div>

      {sessions.length === 0 ? (
        <div className="rj-card p-5 text-center">
          <p className="rj-caption">
            {emptyMessage}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {sessions.map((session) => (
            <CompactSessionCard
              key={session.id}
              session={session}
              completed={completed}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function CompactSessionCard({
  session,
  completed,
}: {
  session: AssignedSession
  completed: boolean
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
        session.workflow_intent === "activity" ? `/activity/${session.id}` : completed
          ? `/session/${session.id}/complete`
          : `/session/${session.id}`
      }
      className="rj-card rj-card-interactive block p-5"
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

      <p className="mt-1 font-bold">
        {label}
      </p>

      <p className="rj-caption mt-1">
        {description}
      </p>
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
