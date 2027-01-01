"use client"

import { ContextTooltip } from "@/components/ContextHelp"
import PlanLimitsNotice from "@/components/PlanLimitsNotice"

import { usePortal } from "@/components/PortalProvider"

import { StaffReadinessLabel, useStaffReadiness } from "@/components/StaffReadiness"
import PageTour from "@/components/PageTour"
import SubscriptionWriteControls from "@/components/SubscriptionWriteControls"

import {
  FormEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import Link from "next/link"
import {
  Archive,
  ArrowRight,
  Baby,
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
  MailPlus,
  Plus,
  RefreshCw,
  UserRound,
  Users,
} from "lucide-react"

import { supabase } from "@/lib/supabase"
import { useRouter, useSearchParams } from "next/navigation"
import { useBranches } from "@/components/BranchProvider"
import ClientBranchPicker from "@/components/ClientBranchPicker"
import { initialClientBranches } from "@/lib/branches"
import CareTeamPicker from "@/components/CareTeamPicker"
import { CareContext, eligibleStaff } from "@/lib/care-team"

type Tab = "clients" | "team"

type ClientRecord = {
  id: string
  first_name: string
  last_name: string | null
  preferred_name: string | null
  status: string
  assigned_provider_id: string | null
  created_at: string
  client_locations: { location_id: string }[]
}

type TeamMemberRecord = {
  id: string
  full_name: string | null
  email: string | null
  role: string
  status: string
}

export default function PeopleManagementPage() {
  return <Suspense fallback={<p>Loading People…</p>}><PeopleRoute /></Suspense>
}
function PeopleRoute() {
  const params = useSearchParams()
  const initialTab: Tab = params.get("tab") === "team" ? "team" : "clients"
  return <PeopleContent key={initialTab} initialTab={initialTab} />
}
function PeopleContent({ initialTab }: { initialTab: Tab }) {
  const { t } = usePortal()
  const readiness = useStaffReadiness()

  const branchContext = useBranches()
  const {canUseBranches,listKey,selectedBranchName,status:branchStatus}=branchContext
  const [clientListKey,setClientListKey]=useState("")
  const peopleGeneration=useRef(0),loadedPeople=useRef(false),peoplePending=useRef(false)
  const branchVisible=branchStatus==="verified"||(branchStatus==="stale"&&selectedBranchName!==null)
  const clientViewReady=branchVisible&&!!listKey&&clientListKey===listKey
  const [clientBranchIds, setClientBranchIds] = useState<string[]>([])
  const [canManageClients, setCanManageClients] = useState(false)
  const [activeTab, setActiveTab] =
    useState<Tab>(initialTab)

  const [clients, setClients] =
    useState<ClientRecord[]>([])

  const [team, setTeam] =
    useState<TeamMemberRecord[]>([])

  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [preferredName, setPreferredName] =
    useState("")
  const [assignedProviderId, setAssignedProviderId] =
    useState("")
  const [careContext, setCareContext] = useState<CareContext | null>(null)
  const [careMemberIds, setCareMemberIds] = useState<string[]>([])
  const [careLoading, setCareLoading] = useState(false)
  const [careError, setCareError] = useState("")
  const [careAttempt, setCareAttempt] = useState(0)

  const [search, setSearch] = useState("")
  const [showClientForm, setShowClientForm] =
    useState(false)

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] =
    useState(false)

  const [pageError, setPageError] =
    useState<string | null>(null)

  const [successMessage, setSuccessMessage] =
    useState<string | null>(null)

    const router = useRouter()

  const loadPeople = useCallback(
    async (showRefresh = false) => {
      const request=++peopleGeneration.current;peoplePending.current=true
      const readClients=canUseBranches([],true,listKey)
      if (showRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }

      setPageError(null)

      try {
        const [clientResult, teamResult, clientPermission] =
          await Promise.all([
            readClients ? supabase
              .from("clients")
              .select(`
                id,
                first_name,
                last_name,
                preferred_name,
                status,
                assigned_provider_id,
                created_at,
                client_locations(location_id)
              `)
              .order("created_at", {
                ascending: false,
              }) : Promise.resolve({data:[],error:null}),

            supabase
              .from("users")
              .select(`
                id,
                full_name,
                email,
                role,
                status
              `)
              .order("full_name", {
                ascending: true,
                nullsFirst: false,
              }),
            supabase.rpc("can_manage_clients"),
          ])

        if(request!==peopleGeneration.current)return
        if (clientPermission.error) throw new Error(clientPermission.error.message)
        setCanManageClients(clientPermission.data === true)

        if (clientResult.error) {
          throw new Error(
            clientResult.error.message
          )
        }

        if (teamResult.error) {
          throw new Error(teamResult.error.message)
        }

        if(readClients&&canUseBranches([],true,listKey)){
          setClients((clientResult.data || []) as ClientRecord[])
          setClientListKey(listKey)
        }

        setTeam(
          (teamResult.data || []) as TeamMemberRecord[]
        )
      } catch (error) {
        if(request!==peopleGeneration.current)return
        console.error("Load people error:", error)

        setPageError(
          error instanceof Error
            ? error.message
            : "Unable to load people."
        )
      } finally {
        if(request===peopleGeneration.current){peoplePending.current=false;loadedPeople.current=true;setLoading(false);setRefreshing(false)}
      }
    },
    [canUseBranches,listKey]
  )

  useEffect(() => {
    void loadPeople(loadedPeople.current)
    return()=>{peopleGeneration.current++;peoplePending.current=false}
  }, [loadPeople])
  useEffect(()=>{
    if(!branchVisible){setClients([]);setClientListKey("")}
  },[branchVisible])
  useEffect(()=>{
    if(branchStatus==="verified"&&listKey&&clientListKey!==listKey&&loadedPeople.current&&!peoplePending.current)void loadPeople(true)
  },[branchStatus,listKey,clientListKey,loadPeople])

  useEffect(() => {
    if (!showClientForm || !canManageClients || branchStatus!=="verified") return
    let live = true
    setCareLoading(true); setCareError("")
    void supabase.rpc("care_context", { p_client_id: null }).then(result => {
      if (!live) return
      if (result.error) setCareError(result.error.message)
      else setCareContext(result.data as CareContext)
      setCareLoading(false)
    })
    return () => { live = false }
  }, [showClientForm, canManageClients, careAttempt,branchStatus])
  const activeClientBranches = clientBranchIds.filter(id => branchContext.branches.some(branch => branch.id === id && branch.active))
  const invalidCareSelection = careMemberIds.some(id => !careContext?.staff.some(person => person.id === id && eligibleStaff(person, activeClientBranches)))

  const filteredClients = useMemo(() => {
    const value = search.trim().toLowerCase()

    if(!clientViewReady)return []
    return clients.filter(client =>
      (!branchContext.selectedBranchId || client.client_locations.some(link => link.location_id === branchContext.selectedBranchId))
      && getClientName(client).toLowerCase().includes(value)
    )
  }, [clients, search, branchContext.selectedBranchId,clientViewReady])

  const filteredTeam = useMemo(() => {
    const value = search.trim().toLowerCase()

    if (!value) return team

    return team.filter((member) => {
      const searchable = [
        member.full_name,
        member.email,
        member.role,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()

      return searchable.includes(value)
    })
  }, [search, team])

  const createClient = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault()

    if (!firstName.trim()) {
      setPageError("A first name is required.")
      return
    }

    if (!clientBranchIds.length || !canUseBranches(clientBranchIds)) {
      setPageError("Verify at least one active branch for this client before saving.")
      return
    }
    if (!canManageClients || !careContext || careLoading || careError || invalidCareSelection) {
      setPageError("Load care-team setup and resolve unavailable selections before saving.")
      return
    }

    setSaving(true)
    setPageError(null)
    setSuccessMessage(null)

    try {
      const { data: clientId, error } = await supabase.rpc("create_client_with_care_team", {
        p_first_name: firstName.trim(),
        p_last_name: lastName.trim() || null,
        p_preferred_name: preferredName.trim() || null,
        p_primary_id: assignedProviderId || null,
        p_member_ids: careMemberIds,
        p_location_ids: clientBranchIds,
      })
      if (error) throw new Error(error.message)
      if (!clientId) throw new Error("The client could not be created. Please retry.")
      router.push(`/clients/${clientId}`)

      setFirstName("")
      setLastName("")
      setPreferredName("")
      setAssignedProviderId("")
      setCareMemberIds([])
      setShowClientForm(false)

      setSuccessMessage(
        "Client created successfully."
      )

      await loadPeople()
    } catch (error) {
      console.error("Create client error:", error)

      setPageError(
        error instanceof Error
          ? error.message
          : "Unable to create the client."
      )
    } finally {
      setSaving(false)
    }
  }

  const archiveClient = async (
    clientId: string
  ) => {
    if(!canUseBranches()||!clientViewReady)return
    const confirmed = window.confirm(
      "Archive this client? Their historical sessions will remain available."
    )

    if (!confirmed || !canUseBranches()) return

    setPageError(null)
    setSuccessMessage(null)

    const { error } = await supabase
      .from("clients")
      .update({
        status: "inactive",
      })
      .eq("id", clientId)

    if (error) {
      setPageError(error.message)
      return
    }

    setSuccessMessage("Client archived.")
    await loadPeople()
  }

  if (loading) {
    return (
      <div className="flex min-h-[65vh] items-center justify-center">
        <LoaderCircle
          size={34}
          className="animate-spin text-[var(--rj-teal-700)]"
        />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header data-tour="people-heading" className="rj-workspace-banner">
        <div className="relative flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div>
            <p className="rj-label">
              Organization Management
            </p>

            <div className="mt-1 flex items-center gap-1"><h1 className="rj-heading-1">People</h1><ContextTooltip label="About People">Child profiles and staff accounts.</ContextTooltip></div><PlanLimitsNotice />
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            <Link href="/team-management/import" className="rj-button rj-button-secondary">Import people</Link>
            {canManageClients && <Link href="/setup/care-teams" className="rj-button rj-button-secondary">Care-team setup</Link>}
            <button
              type="button"
              onClick={() => { void loadPeople(true); void readiness.refresh() }}
              className="rj-button rj-button-secondary"
            >
              {refreshing ? (
                <LoaderCircle
                  size={19}
                  className="animate-spin"
                />
              ) : (
                <RefreshCw size={19} />
              )}

              Refresh
            </button>

            {activeTab === "clients" ? (
              <SubscriptionWriteControls><button
                type="button"
                data-tour="people-add"
                disabled={branchStatus!=="verified" || !canManageClients}
                onClick={() => {
                  if (!showClientForm) setClientBranchIds(initialClientBranches(branchContext.selectedBranchId, branchContext.branches))
                  setShowClientForm(true)
                }}
                className="rj-button rj-button-primary"
              >
                <Plus size={19} />{t("Add Client")}</button></SubscriptionWriteControls>
            ) : (
              <SubscriptionWriteControls><Link
                href="/team-management/invite"
                className="rj-button rj-button-primary"
              >
                <MailPlus size={19} />{t("Invite Team Member")}</Link></SubscriptionWriteControls>
            )}
          </div>
        </div>
      </header>
      <PageTour family="people" blocked={showClientForm} />
      {activeTab === "team" && <div role="status">{readiness.loading ? "Checking invitations and readiness…" : readiness.error ? <>{readiness.error} <button className="rj-button rj-button-secondary rj-button-action" onClick={() => void readiness.refresh()}>Retry readiness</button></> : "Account status, invitation acceptance and session readiness are shown separately. Email delivery and invitation expiry are not tracked. Use Manage to resend through the existing invitation flow."}</div>}

      {branchContext.error && <div role="alert" className="rj-card p-4 text-red-700">
        {branchContext.error} <button type="button" className="rj-button rj-button-secondary rj-button-action" onClick={() => void branchContext.reload()}>Retry</button>
      </div>}

      {pageError && (
        <Message
          success={false}
          text={pageError}
        />
      )}

      {successMessage && (
        <Message
          success
          text={successMessage}
        />
      )}

      <section data-tour="people-tabs" className="rj-card p-2">
        <div className="grid grid-cols-2 gap-2">
          <TabButton
            target="people-clients"
            active={activeTab === "clients"}
            label={t("Clients")}
            count={clientViewReady?filteredClients.length:null}
            activeCount={clientViewReady?filteredClients.filter(client => client.status === "active").length:null}
            icon={Baby}
            onClick={() => setActiveTab("clients")}
          />

          <TabButton
            target="people-team"
            active={activeTab === "team"}
            label={t("Team Members")}
            count={filteredTeam.length}
            activeCount={filteredTeam.filter(member => member.status === "active").length}
            icon={Users}
            onClick={() => setActiveTab("team")}
          />
        </div>
      </section>

      {showClientForm &&
        activeTab === "clients" && branchVisible && (
          <section className="rj-card p-6">
            <h2 className="rj-heading-2">{t("Create Client")}</h2>

            <ContextTooltip label="About profile setup">Goals and behavior definitions are added after profile creation.</ContextTooltip>

            <SubscriptionWriteControls><form
              onSubmit={createClient}
              className="mt-6 grid gap-5 md:grid-cols-2"
            >
              <FormField label="First name">
                <input
                  value={firstName}
                  onChange={(event) =>
                    setFirstName(event.target.value)
                  }
                  className="rj-input"
                  required
                />
              </FormField>

              <FormField label="Last name">
                <input
                  value={lastName}
                  onChange={(event) =>
                    setLastName(event.target.value)
                  }
                  className="rj-input"
                />
              </FormField>

              <FormField label="Preferred name">
                <input
                  value={preferredName}
                  onChange={(event) =>
                    setPreferredName(
                      event.target.value
                    )
                  }
                  className="rj-input"
                />
              </FormField>

              <div className="md:col-span-2">
                <ClientBranchPicker branches={branchContext.branches} value={clientBranchIds}
                  onChange={setClientBranchIds} disabled={saving || branchStatus!=="verified"} />
              </div>
              <div className="space-y-3 md:col-span-2">
                <Link href="/setup/care-teams" className="rj-button rj-button-secondary rj-button-action">Set up staff branches and groups</Link>
                {careError && <p role="alert" className="text-red-700">{careError} <button type="button" className="rj-button rj-button-secondary rj-button-action" onClick={() => setCareAttempt(value => value + 1)}>Retry</button></p>}
                {careLoading ? <p>Loading care-team setup…</p> : careContext && <CareTeamPicker context={careContext} locationIds={activeClientBranches}
                  selected={careMemberIds} primaryId={assignedProviderId} disabled={saving || !!careError || branchStatus!=="verified"}
                  onChange={(ids, primary) => { setCareMemberIds(ids); setAssignedProviderId(primary) }} />}
              </div>

              <div className="flex gap-3 md:col-span-2">
                <button
                  type="submit"
                  disabled={saving || branchStatus!=="verified" || !clientBranchIds.length || activeClientBranches.length!==clientBranchIds.length || careLoading || !!careError || !careContext || invalidCareSelection}
                  className="rj-button rj-button-primary"
                >
                  {saving ? (
                    <LoaderCircle
                      size={19}
                      className="animate-spin"
                    />
                  ) : (
                    <CheckCircle2 size={19} />
                  )}{t("Create Client")}</button>

                <button
                  type="button"
                  onClick={() =>
                    setShowClientForm(false)
                  }
                  className="rj-button rj-button-secondary"
                >
                  Cancel
                </button>
              </div>
            </form></SubscriptionWriteControls>
          </section>
        )}

      <section className="rj-card overflow-hidden">
        <div className="border-b border-[var(--rj-border)] p-6">
          <div className="relative max-w-md">

            <input
              data-tour="people-search"
              type="search"
              value={search}
              onChange={(event) =>
                setSearch(event.target.value)
              }
              placeholder={
                activeTab === "clients"
                  ? t("Search clients…")
                  : t("Search team members…")
              }
              className="rj-input"
            />
          </div>
        </div>

        {activeTab === "clients" ? (
          !clientViewReady ? <p role="status" className="p-5">Verify the branch selection before viewing clients.</p> : filteredClients.length === 0 ? (
            <EmptyState
              icon={Baby}
              title={t("No clients found")}
              description={t("Create a client to begin assigning targets and sessions.")}
            />
          ) : (
            <div className="divide-y divide-[var(--rj-border)]">
              {filteredClients.map((client) => (
                <div
                  key={client.id}
                  className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center"
                >
                  <div className="flex items-center gap-4">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--rj-blue-100)] text-[var(--rj-blue-700)]">
                      <UserRound size={22} />
                    </div>

                    <div>
                      <h3 className="font-bold">
                        {getClientName(client)}
                      </h3>
                      <p className="rj-caption mt-1">
                        {client.client_locations.length
                          ? client.client_locations.map(link => branchContext.branches.find(branch => branch.id === link.location_id)?.name || "Branch").join(" · ")
                          : "No branch assigned"}
                      </p>

                      <span
                        className={`rj-badge mt-2 ${
                          client.status === "active"
                            ? "rj-badge-success"
                            : "rj-badge-warning"
                        }`}
                      >
                        {formatLabel(client.status)}
                      </span>
                    </div>
                  </div>

                  <div className="flex gap-3">
                    {branchStatus==="verified"?<Link
                      href={`/clients/${client.id}`}
                      className="rj-button rj-button-secondary"
                    >
                      Manage
                      <ArrowRight size={17} />
                    </Link>:<button type="button" className="rj-button rj-button-secondary" disabled>Manage</button>}

                    {client.status === "active" && (
                      <SubscriptionWriteControls><button
                        type="button"
                        disabled={branchStatus!=="verified"}
                        onClick={() =>
                          archiveClient(client.id)
                        }
                        className="rj-icon-button text-[var(--rj-danger)]"
                      >
                        <Archive size={18} />
                      </button></SubscriptionWriteControls>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : filteredTeam.length === 0 ? (
          <EmptyState
            icon={Users}
            title={t("No team members found")}
            description={t("Invite a frontline or administrative team member.")}
          />
        ) : (
          <div className="divide-y divide-[var(--rj-border)]">
            {filteredTeam.map((member) => (
              <div
                key={member.id}
                className="flex flex-wrap items-center justify-between gap-4 p-5"
              >
                <div className="flex min-w-0 items-center gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--rj-lavender-100)] text-[var(--rj-lavender-700)]">
                    <Users size={22} />
                  </div>

                  <div className="min-w-0">
                    <h3 className="truncate font-bold">
                      {member.full_name ||
                        member.email ||
                        "Unnamed user"}
                    </h3>

                    <p className="rj-caption mt-1 truncate">
                      {formatLabel(member.role)}
                      {member.email
                        ? ` · ${member.email}`
                        : ""}
                    </p>
                    {!readiness.loading && <StaffReadinessLabel staff={readiness.error ? undefined : readiness.data?.staff.find(person => person.id === member.id)} />}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-3">
  <span
    className={`rj-badge ${
      member.status === "active"
        ? "rj-badge-success"
        : "rj-badge-warning"
    }`}
  >
    Account: {formatLabel(member.status)}
  </span>

  <Link
    href={`/team-management/${member.id}`}
    className="rj-button rj-button-secondary"
  >
    Manage
    <ArrowRight size={17} />
  </Link>
</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function TabButton({
  target,
  active,
  label,
  count,
  activeCount,
  icon: Icon,
  onClick,
}: {
  target: string
  active: boolean
  label: string
  count: number | null
  activeCount: number | null
  icon: typeof Users
  onClick: () => void
}) {
  return (
    <button
      type="button"
      data-workspace-focus-target={active ? target : undefined}
      aria-pressed={active}
      onClick={onClick}
      className={`flex min-h-14 flex-wrap items-center justify-center gap-2 rounded-[var(--rj-radius-md)] px-3 py-2 font-bold ${
        active
          ? "bg-[var(--rj-teal-100)] text-[var(--rj-teal-700)]"
          : "text-[var(--rj-text-secondary)]"
      }`}
    >
      <Icon size={20} />
      {label}
      <span className="flex basis-full items-center justify-center gap-2 text-xs sm:basis-auto">
        <span className="rounded-full bg-white px-2 py-0.5">{count===null?"— total":count+" total"}</span>
        <span className="font-normal">{activeCount===null?"— active":activeCount+" active"}</span>
      </span>
    </button>
  )
}

function FormField({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <label>
      <span className="rj-label">
        {label}
      </span>

      <div className="mt-2">
        {children}
      </div>
    </label>
  )
}

function EmptyState({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof Users
  title: string
  description: string
}) {
  return (
    <div className="p-10 text-center">
      <Icon
        size={34}
        className="mx-auto text-[var(--rj-text-muted)]"
      />

      <h3 className="rj-heading-3 mt-4">
        {title}
      </h3>

      <p className="rj-caption mt-2">
        {description}
      </p>
    </div>
  )
}

function Message({
  success,
  text,
}: {
  success: boolean
  text: string
}) {
  return (
    <div
      className={`rounded-[var(--rj-radius-md)] p-4 ${
        success
          ? "bg-[var(--rj-success-soft)]"
          : "bg-[var(--rj-danger-soft)]"
      }`}
    >
      <div className="flex gap-3">
        {success ? (
          <CheckCircle2
            size={21}
            className="text-[var(--rj-mint-700)]"
          />
        ) : (
          <CircleAlert
            size={21}
            className="text-[var(--rj-danger)]"
          />
        )}

        <p className="font-semibold">
          {text}
        </p>
      </div>
    </div>
  )
}

function getClientName(
  client: ClientRecord
): string {
  return (
    client.preferred_name?.trim() ||
    [client.first_name, client.last_name]
      .filter(Boolean)
      .join(" ")
  )
}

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
