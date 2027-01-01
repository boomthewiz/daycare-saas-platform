"use client"
import { ContextTooltip } from "@/components/ContextHelp"
import Link from "next/link"
import { isDemoEnvironment } from "@/lib/demo-environment"
import { useEffect, useRef, useState } from "react"
import { supabase } from "@/lib/supabase"
import { reports } from "@/lib/feature-registry"
import { reportAvailable, type EffectiveCapabilities } from "@/lib/effective-capabilities"
import { reportCell, reportColumns, reportCsv, type ReportId, type ReportResult } from "@/lib/operational-reports"
import { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"
import { useBranches } from "@/components/BranchProvider"
import { usePortal } from "@/components/PortalProvider"
import PageTour from "@/components/PageTour"
import ClassroomHandoffReport from "@/components/ClassroomHandoffReport"
import { handoffReportAvailable } from "@/lib/handoff-report"

export default function OperationalReports() {
  const { data: capabilities, loading: checking, error: accessError, refresh } = useEffectiveCapabilities()
  const { branches,status:branchStatus,error:branchError,canUseBranches,listKey:branchListKey,reload:retryBranches,selectedBranchName } = useBranches()
  const { t } = usePortal()
  const [handoffSelected, setHandoffSelected] = useState(false)
  const [selected, setSelected] = useState<ReportId | null>(null)
  const [branch, setBranch] = useState("")
  const [status, setStatus] = useState("")
  const [search, setSearch] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [page, setPage] = useState(0)
  const [result, setResult] = useState<{ key: string; data: ReportResult } | null>(null)
  const [busyScope, setBusyScope] = useState<{ capabilities: EffectiveCapabilities | null; key: string } | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [zone, setZone] = useState("")
  const requests = useRef(0)
  const available = reports.filter(report => reportAvailable(report.id, capabilities))
  const report = selected && available.some(report => report.id === selected) ? selected : available[0]?.id as ReportId | undefined
  const definition = available.find(item => item.id === report)
  const start = from || capabilities?.reportingToday || ""
  const end = to || capabilities?.reportingToday || ""
  const branchFilterAvailable=!!branchListKey&&(!branch||branches.some(item=>item.id===branch))
  const branchReadAllowed=branchStatus==="verified"&&branchFilterAvailable
  const branchDisplayAllowed=branchFilterAvailable&&(branchReadAllowed||branchStatus==="stale"&&selectedBranchName!==null)
  const key = JSON.stringify([branchListKey,capabilities?.userId, capabilities?.organizationId, capabilities?.reportingTimezone, report, branch, status, search, start, end, page])
  const busy = busyScope !== null && busyScope.capabilities === capabilities && busyScope.key === key
  const current = branchDisplayAllowed && result?.key === key ? result.data : null
  useEffect(() => {
    const counter = requests
    // Permission/identity changes invalidate pending screen and download work.
    counter.current++
    return () => { counter.current++ }
  }, [capabilities])
  useEffect(()=>{
    // A changed authorized list cannot resurrect an old report (including an
    // All-branches snapshot after a grant is removed and later restored).
    requests.current++;setBusyScope(null);setResult(null)
  },[branchListKey])
  useEffect(()=>{
    requests.current++;setBusyScope(null)
    if(!branchDisplayAllowed)setResult(null)
  },[branchDisplayAllowed,branchReadAllowed])
  useEffect(() => {
    const counter = requests
    const device = (event: Event) => { if ((event as CustomEvent<string>).detail !== "unlocked") counter.current++ }
    window.addEventListener("rejoyce:device-state", device)
    return () => window.removeEventListener("rejoyce:device-state", device)
  }, [])
  const run = async (download = false, requestedPage = page) => {
    if (!report || !reportAvailable(report, capabilities) || !canUseBranches(branch?[branch]:[],false,branchListKey)) return
    const request = ++requests.current
    const responseKey = JSON.stringify([branchListKey,capabilities?.userId, capabilities?.organizationId, capabilities?.reportingTimezone, report, branch, status, search, start, end, requestedPage])
    setBusyScope({ capabilities, key: responseKey }); setError(""); setNotice(""); setResult(null)
    try {
      const { data, error: failure } = await supabase.rpc("operational_report", {
        p_report: report, p_from: report === "D3" ? start || null : null, p_to: report === "D3" ? end || null : null,
        p_branch: branch || null, p_status: status || null, p_search: search, p_page: requestedPage,
      })
      if (request !== requests.current || !canUseBranches(branch?[branch]:[],false,branchListKey)) return
      if (failure) throw new Error(failure.message)
      if (!data || data.report !== report || !Array.isArray(data.rows) || data.rows.length>100 || typeof data.hasMore !== "boolean") throw new Error("Unexpected report response. Please retry.")
      const next = data as ReportResult
      setResult({ key: responseKey, data: next })
      if (download) {
        const url = URL.createObjectURL(new Blob([reportCsv(next, { branch: branches.find(item => item.id === branch)?.name || branch, status, search })], { type: "text/csv;charset=utf-8" }))
        const anchor = document.createElement("a")
        anchor.href = url; anchor.download = `rejoyce-${report}-page-${requestedPage+1}.csv`; anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        setNotice(`Exported page ${requestedPage+1}. The export was freshly checked against your current access.`)
      }
    } catch (cause) { if (request === requests.current) setError(cause instanceof Error ? cause.message : "Unable to load report. Retry.") }
    finally { if (request === requests.current) setBusyScope(null) }
  }
  const change = (update: () => void) => { requests.current++; setBusyScope(null); setError(""); setNotice(""); setPage(0); update() }
  const saveZone = async () => {
    const request = ++requests.current
    setBusyScope({ capabilities, key }); setError(""); setNotice("")
    try {
      const { error } = await supabase.rpc("set_reporting_timezone", { p_timezone: zone.trim() })
      if (request !== requests.current) return
      if (error) throw new Error(error.message)
      setNotice("Organization reporting timezone saved.")
      await refresh()
    } catch (cause) { if (request === requests.current) setError(cause instanceof Error ? cause.message : "Unable to save timezone.") }
    finally { setBusyScope(null) }
  }
  if (checking) return <p role="status">Checking report access…</p>
  if (accessError || !capabilities) return <div role="alert">{accessError || "Unlock your device to load reports."} <button type="button" className="rj-button rj-button-secondary rj-button-action mt-2" onClick={() => void refresh()}>Retry access</button></div>
  if (!capabilities.reports) return <p>Report access is required. Ask an administrator about your permissions.</p>
  return <div className="space-y-5">
    <header className="rj-workspace-banner" data-tour="reports-heading"><div className="flex items-center gap-1"><h1 className="rj-heading-1">Reports</h1><ContextTooltip label="About reports">Current people/staff snapshots and scheduled activity.</ContextTooltip></div></header>
    <PageTour family="reports" />
    {capabilities.owner && !isDemoEnvironment && <Link href="/room-coverage" className="rj-card block w-full p-4 text-left ring-1 ring-teal-700"><span className="block font-semibold">Room coverage observations</span><span className="mt-1 block text-sm">Owner pilot: manually recorded room headcounts and history, not live ratios.</span></Link>}
    {handoffReportAvailable(capabilities) && !handoffSelected && <button type="button" className="rj-card w-full p-4 text-left ring-1 ring-teal-700" onClick={() => { change(() => setHandoffSelected(true)) }}><span className="block font-semibold">Classroom handoff receipts</span></button>}
    {handoffSelected && handoffReportAvailable(capabilities) ? <ClassroomHandoffReport key={JSON.stringify(capabilities)} capabilities={capabilities} close={() => setHandoffSelected(false)} /> : <>
    {available.length === 0 ? <p>Your report grant does not include source management access. Ask an administrator about People, staff or schedule authority.</p> : <>
      <section aria-label="Report library" data-tour="reports-library" className="grid gap-3 md:grid-cols-3">{available.map(item => <button key={item.id} type="button" aria-pressed={report === item.id} onClick={() => change(() => { setSelected(item.id as ReportId); setStatus("") })} className={`rj-card p-4 text-left ${report === item.id ? "ring-2 ring-teal-700" : ""}`}><span className="text-sm">{item.id}</span><span className="mt-1 block font-semibold">{t(item.title)}</span><span className="mt-1 block text-sm text-slate-600">{item.id === "D3" ? "Scheduled activity, not attendance" : "Current snapshot"}</span></button>)}</section>
      <section className="rj-card space-y-3 p-5" data-tour="reports-definition"><h2 className="rj-heading-2">{t(definition?.title || "Report")}</h2><p>{definition?.interpretation}</p><div className="flex items-center gap-1 text-sm"><span>Current branch membership · up to 100 records per page</span><ContextTooltip label="About report source access">Access rechecked on every run and export.</ContextTooltip></div></section>
      <section className="rj-card space-y-3 p-5" aria-label="Reporting timezone" data-tour="reports-timezone">
        <p><strong>Organization reporting timezone:</strong> {capabilities.reportingTimezone || "Not configured"}</p>
        <div className="flex items-center gap-1 text-sm"><span>Report dates only; calendar and Tasks are unchanged.</span><ContextTooltip label="About reporting dates">Schedule date boundaries honor daylight saving time.</ContextTooltip></div>
        {capabilities.sessions && <details><summary className="rj-button rj-button-secondary rj-button-action list-item! list-inside w-fit">Configure reporting timezone</summary><p className="mt-3">Choose the IANA timezone your organization uses for reporting, such as America/Chicago or Europe/London. This affects report date boundaries for everyone.</p><label className="mt-3 block">IANA timezone<input className="mt-1 block w-full max-w-md rounded border p-2" placeholder="Area/City" value={zone} onChange={event => setZone(event.target.value)} disabled={busy || !capabilities.canWrite} /></label><button className="rj-button rj-button-secondary mt-3" disabled={busy || !capabilities.canWrite || !zone.trim()} onClick={() => void saveZone()}>Save reporting timezone</button>{!capabilities.canWrite && <p>Read-only subscription access prevents setting changes.</p>}</details>}
        {report === "D3" && !capabilities.reportingTimezone && <p role="status">A schedule manager must configure the organization reporting timezone before this report can run.</p>}
      </section>
      <form className="rj-card grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3" data-tour="reports-filters" onSubmit={event => { event.preventDefault(); void run() }}>
        <label>Current branch membership<select className="mt-1 block min-h-11 w-full rounded border p-2" value={branch} disabled={branchStatus!=="verified"} onChange={event => change(() => setBranch(event.target.value))}><option value="">All current branches</option>{branch&&!branches.some(item=>item.id===branch)&&<option value={branch} disabled>Unavailable branch — choose another</option>}{branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Name contains<input type="search" maxLength={100} className="mt-1 block min-h-11 w-full rounded border p-2" value={search} onChange={event => change(() => setSearch(event.target.value))} /></label>
        <label>{report === "D3" ? "Recorded activity status" : "Current status"}<select className="mt-1 block min-h-11 w-full rounded border p-2" value={status} onChange={event => change(() => setStatus(event.target.value))}><option value="">All statuses</option>{(report === "D3" ? ["scheduled", "confirmed", "in_progress", "paused", "completed", "canceled", "client_absent", "provider_absent", "no_show"] : report === "D2" ? ["active", "inactive", "invited", "disabled", "locked"] : ["active", "inactive", "archived"]).map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select></label>
        {report === "D3" && <><label>From local date<input type="date" required className="mt-1 block min-h-11 w-full rounded border p-2" value={start} onChange={event => change(() => setFrom(event.target.value))} /></label><label>Through local date<input type="date" required className="mt-1 block min-h-11 w-full rounded border p-2" value={end} onChange={event => change(() => setTo(event.target.value))} /></label></>}
        <div className="flex flex-wrap items-end gap-3"><button className="rj-button rj-button-primary" disabled={busy || !branchReadAllowed || (report === "D3" && !capabilities.reportingTimezone)}>{busy ? "Working…" : "Run report"}</button><button type="button" data-tour="reports-export" className="rj-button rj-button-secondary" disabled={busy || !branchReadAllowed || !current || current.rows.length === 0} onClick={() => void run(true)}>Export this page as CSV</button><ContextTooltip label="What does the CSV export include?">This filtered page only, up to 100 rows.</ContextTooltip></div>
      </form>
      {branchError&&<p role="alert">{branchError} <button className="rj-button rj-button-secondary" type="button" onClick={()=>void retryBranches()}>Retry branches</button></p>}
      {branchStatus==="verified"&&!branchFilterAvailable&&<p role="alert">Choose an available branch before running the report.</p>}
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      <section className="rj-card space-y-3 p-5" data-tour="reports-results" aria-busy={busy} aria-label="Report results">
        {!current ? <p role="status">Choose filters and run the report. Changing filters clears the displayed results.</p> : <>
          <div className="flex flex-wrap items-center gap-1"><span>Page {current.page+1} · {current.rows.length} records on this page · </span><ContextTooltip label="Generated: report generation time" text="Generated">{new Intl.DateTimeFormat("en-US",{timeZone:current.timezone||"UTC",dateStyle:"medium",timeStyle:"long"}).format(new Date(current.asOf))}</ContextTooltip><span> · {current.timezone || "Current snapshot"}</span></div>
          {current.rows.length === 0 ? <p>No matching records. This is not evidence of attendance or completed setup.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">{definition?.title}, page {page+1}</caption><thead><tr>{reportColumns[current.report].map(column => <th key={column.key} scope="col" className="border-b p-3">{t(column.label)}</th>)}</tr></thead><tbody>{current.rows.map(row => <tr key={String(row.id)}>{reportColumns[current.report].map(column => <td key={column.key} className="border-b p-3">{reportCell(row[column.key], column.key, current.timezone)}</td>)}</tr>)}</tbody></table></div>}
          <div className="flex flex-wrap gap-3"><button className="rj-button rj-button-secondary" disabled={busy || !branchReadAllowed || page === 0} onClick={() => { setPage(page-1); void run(false,page-1) }}>Previous page</button><button className="rj-button rj-button-secondary" disabled={busy || !branchReadAllowed || !current.hasMore} onClick={() => { setPage(page+1); void run(false,page+1) }}>Next page</button></div><p className="text-sm">Fresh snapshots; records may change between pages.</p>
        </>}
      </section>
    </>}
    </>}
  </div>
}
