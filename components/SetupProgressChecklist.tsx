"use client"
import { ContextTooltip } from "@/components/ContextHelp"
import { useServiceModel } from "@/components/ServiceModelProvider"
import Link from "next/link"
import { usePortal } from "@/components/PortalProvider"
import { useSetupProgress } from "@/lib/use-setup-progress"
export default function SetupProgressChecklist() {
  const { data: account } = useServiceModel()
  const { terms } = usePortal()
  const { data, loading, error, refresh } = useSetupProgress()
  const steps = data ? [
    { done: data.session_type, label: `Active ${terms.session_singular.toLowerCase()} type`, href: "/setup/preferences", allowed: data.can_sessions },
    { done: data.client, label: `Active ${terms.client_singular.toLowerCase()} added`, href: "/team-management", allowed: data.can_clients },
    { done: data.staff_ready, label: `${terms.frontline_plural} account ready`, href: "/team-management", allowed: data.can_users },
    { done: data.scheduled, label: `First ${terms.session_singular.toLowerCase()} scheduled`, href: "/schedule", allowed: data.can_sessions },
  ].filter(step => step.allowed) : []
  const next = steps.find(step => !step.done)
  return <section className="rj-card space-y-4 break-words p-5" aria-labelledby="setup-progress-title" aria-busy={loading}>
    <div className="flex items-center gap-1"><h2 id="setup-progress-title" className="rj-heading-3">Workspace readiness</h2><ContextTooltip label="About workspace readiness">Business records, not tutorial progress.</ContextTooltip></div>
    {account?.model === "unconfirmed" && <p>{account.canManage ? <Link className="rj-button rj-button-secondary rj-button-action" href="/setup">Review and confirm your business service model</Link> : "Business service model awaits confirmation by an authorized administrator."}</p>}
    <div aria-live="polite">
      {loading ? <p>Checking setup progress…</p> : error ? <p role="alert">{error}</p> : data && <>
        <p>{steps.filter(step => step.done).length} of {steps.length} applicable milestones complete</p>
        <ol className="mt-3 space-y-3">{steps.map(step => <li key={step.label} className="flex flex-wrap items-center justify-between gap-2">
          <span>{step.done ? "✓ Complete: " : "○ To do: "}{step.label}</span>
          {!step.done && (step.allowed ? <Link className="rj-button rj-button-secondary rj-button-action" href={step.href}>Review setup</Link> : <span>Needs administrator</span>)}
        </li>)}</ol>
        <p className="mt-4 font-semibold">{next ? `Next: ${next.label}` : "Your available workspace milestones are complete."}</p>
        {next && (next.allowed ? <Link className="rj-button rj-button-primary mt-2 max-w-full whitespace-normal text-center" href={next.href}>Continue setup</Link> : <p>Needs administrator — ask someone with management access to complete this step.</p>)}
        {!data.can_write && <p className="mt-2">Read-only access: an administrator must restore editing access before changes can be saved.</p>}
        <p className="mt-3 text-sm">Ready = confirmed active account + PIN setup; invitations alone do not count. Device unlock still required.</p>
        <div className="flex items-center gap-1"><p className="text-sm">Saved branch {data.branch ? "configured" : "not configured"}.</p><ContextTooltip label="About daycare setup">Clinical records are not daycare setup requirements.</ContextTooltip></div>
      </>}
    </div>
    <button className="rj-button rj-button-secondary rj-button-action" disabled={loading} onClick={() => void refresh()}>{error ? "Retry progress" : "Refresh progress"}</button>
  </section>
}
