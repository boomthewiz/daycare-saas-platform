"use client"
import { ContextTooltip } from "@/components/ContextHelp"
import DeepFocusLink from "@/components/DeepFocusLink"
import SchedulingTimezoneSettings from "@/components/SchedulingTimezoneSettings"
import ServiceModelSettings from "@/components/ServiceModelSettings"

import { usePortal } from "@/components/PortalProvider"
import SetupProgressChecklist from "@/components/SetupProgressChecklist"
import PageTour from "@/components/PageTour"
import Link from "next/link"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { useSetupAccess } from "@/lib/use-setup-access"
export default function SetupPage() {
  const { t } = usePortal()

  const access = useSetupAccess()
  const { data: capabilities } = useEffectiveCapabilities()
  return <div className="space-y-5"><header className="rj-workspace-banner"><h1 className="rj-heading-1" data-tour="setup-heading">Setup</h1></header>
    <p>Changes depend on your current permissions.</p>
    <PageTour family="setup" />
    {access.error && <p role="alert">{access.error}</p>}
    <ServiceModelSettings /><SchedulingTimezoneSettings /><div data-tour="setup-readiness"><SetupProgressChecklist /></div>
    <div className="grid gap-4 md:grid-cols-2">
      {capabilities?.accessRequests && <Link href="/access-requests" className="rj-card rj-card-interactive block p-5"><h2 className="rj-heading-3">Access Requests</h2></Link>}
      {(access.clients || access.sessions) && <div className="relative"><DeepFocusLink focus="people-clients" data-tour="setup-people" href="/team-management?tab=clients" className="rj-card rj-card-interactive block h-full p-5 pr-14"><h2 className="rj-heading-3">People roster</h2></DeepFocusLink><div className="absolute right-3 top-3"><ContextTooltip label="About People roster">Child profiles and branch membership.</ContextTooltip></div></div>}
      {capabilities?.reports && <div className="relative"><Link data-tour="setup-reports" href="/reports" className="rj-card rj-card-interactive block h-full p-5 pr-14"><h2 className="rj-heading-3">Operational reports</h2></Link><div className="absolute right-3 top-3"><ContextTooltip label="About Operational reports">Roster, staff readiness and scheduled activity.</ContextTooltip></div></div>}
      <div className="relative"><Link href="/setup/appearance" className="rj-card rj-card-interactive block h-full p-5 pr-14"><h2 className="rj-heading-3">Portal appearance and vocabulary</h2></Link><div className="absolute right-3 top-3"><ContextTooltip label="About Portal appearance and vocabulary">Personal themes and shared vocabulary.</ContextTooltip></div></div>
      {(access.clients || access.users) && <div className="relative"><Link href="/team-management/import" className="rj-card rj-card-interactive block h-full p-5 pr-14"><h2 className="rj-heading-3">Import people</h2></Link><div className="absolute right-3 top-3"><ContextTooltip label="About Import people">Import clients and staff from CSV.</ContextTooltip></div></div>}
      <div className="relative"><DeepFocusLink focus="preferences-locations" data-tour="setup-preferences" href="/setup/preferences?tab=locations" className="rj-card rj-card-interactive block h-full p-5 pr-14"><h2 className="rj-heading-3">Business and location preferences</h2><p className="rj-caption mt-2">{access.loading ? "Checking access…" : access.clients || access.sessions ? "Edit the settings your grants allow." : "View settings; management permission required to edit."}</p></DeepFocusLink><div className="absolute right-3 top-3"><ContextTooltip label="About Business and location preferences">{t("Branches, terminology and target categories.")}</ContextTooltip></div></div>
      <DeepFocusLink focus="preferences-session-types" href="/setup/preferences?tab=session-types" className="rj-card rj-card-interactive block p-5"><h2 className="rj-heading-3">{t("Session types and durations")}</h2><p className="rj-caption mt-2">{t("Manage sessions is required to edit.")}</p></DeepFocusLink>
      <Link data-tour="setup-roles" href="/setup/roles" className="rj-card rj-card-interactive block p-5"><h2 className="rj-heading-3">Roles and permissions</h2></Link>
      {(access.clients || access.sessions) && <div className="relative"><Link href="/classes" className="rj-card rj-card-interactive block h-full p-5 pr-14"><h2 className="rj-heading-3">Classes and activity groups</h2></Link><div className="absolute right-3 top-3"><ContextTooltip label="About Classes and activity groups">Reusable child rosters and suggested staff.</ContextTooltip></div></div>}
      <div className="relative"><Link href="/setup/care-teams" className="rj-card rj-card-interactive block h-full p-5 pr-14"><h2 className="rj-heading-3">Staff care groups</h2><p className="rj-caption mt-2">{t("Manage clients is required to edit.")}</p></Link><div className="absolute right-3 top-3"><ContextTooltip label="About staff care groups">Staff shortcuts; child rosters are in Classes.</ContextTooltip></div></div>
    </div>
  </div>
}
