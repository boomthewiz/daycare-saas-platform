"use client"
import { ContextTooltip } from "@/components/ContextHelp"

import { useEffect, useRef, useState } from "react"
import { supabase } from "@/lib/supabase"
import type { EffectiveCapabilities } from "@/lib/effective-capabilities"
import { cueLabels, handoffLocalTime, handoffReportAvailable, handoffReportCsv, normalizeHandoffReport, receiptStatus, type HandoffReport } from "@/lib/handoff-report"

export default function ClassroomHandoffReport({ capabilities, close }: { capabilities: EffectiveCapabilities; close: () => void }) {
  const [from, setFrom] = useState(capabilities.reportingToday || "")
  const [to, setTo] = useState(capabilities.reportingToday || "")
  const [branch, setBranch] = useState("")
  const [classroom, setClassroom] = useState("")
  const [result, setResult] = useState<HandoffReport | null>(null)
  const [options, setOptions] = useState<Pick<HandoffReport, "choices" | "choicesTruncated"> | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const current = useRef(capabilities)
  current.current = capabilities
  useEffect(() => {
    const version = generation
    const clear = () => { version.current++; setResult(null); setOptions(null); setBusy(false); setNotice(""); setBranch(""); setClassroom("") }
    const device = (event: Event) => { if ((event as CustomEvent<string>).detail !== "unlocked") clear() }
    const visible = () => { if (!document.hidden) clear() }
    window.addEventListener("rejoyce:device-state", device)
    window.addEventListener("rejoyce:capabilities-changed", clear)
    document.addEventListener("visibilitychange", visible)
    window.addEventListener("focus", clear)
    const timer = window.setInterval(clear, 60000)
    return () => {
      version.current++; clearInterval(timer)
      window.removeEventListener("rejoyce:device-state", device)
      window.removeEventListener("rejoyce:capabilities-changed", clear)
      document.removeEventListener("visibilitychange", visible)
      window.removeEventListener("focus", clear)
    }
  }, [])
  const change = (setter: () => void, date = false) => {
    generation.current++; setBusy(false); setResult(null); setNotice(""); setError("")
    if (date) { setOptions(null); setBranch(""); setClassroom("") }
    setter()
  }
  const run = async (page = 0, download = false) => {
    if (!handoffReportAvailable(current.current) || busy) return
    const request = ++generation.current
    const access = current.current
    const f = { organizationId: access.organizationId, userId: access.userId, from, to, branch, class: classroom, page }
    setBusy(true); setResult(null); setOptions(null); setError(""); setNotice("")
    try {
      const { data, error: failure } = await supabase.rpc("classroom_handoff_report", { p_org: f.organizationId, p_user: f.userId, p_from: from, p_to: to, p_branch: branch || null, p_class: classroom || null, p_page: page })
      if (request !== generation.current || current.current !== access) return
      if (failure) throw new Error("Report could not be verified with your current access. Retry or choose a shorter date range.")
      const next = normalizeHandoffReport(data, f)
      setOptions(next)
      if ((f.branch && !next.choices.some(c => c.branch_id === f.branch)) ||
          (f.class && !next.choices.some(c => c.class_id === f.class && (!f.branch || c.branch_id === f.branch)))) {
        setBranch(""); setClassroom(""); setNotice("The selected historical filter is no longer available in the current choices. Review the filters and run again."); return
      }
      setResult(next)
      if (download && next.rows.length) {
        const url = URL.createObjectURL(new Blob([handoffReportCsv(next)], { type: "text/csv;charset=utf-8" }))
        const anchor = document.createElement("a"); anchor.href = url; anchor.download = `rejoyce-handoff-receipts-${from}-${to}-page-${page+1}.csv`; anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        setNotice(`Exported freshly checked page ${page+1} only.`)
      }
    } catch (cause) {
      if (request === generation.current) { setBranch(""); setClassroom(""); setError(cause instanceof Error ? cause.message : "Report unavailable.") }
    } finally { if (request === generation.current) setBusy(false) }
  }
  const branches = Array.from(new Map((options?.choices || []).map(c => [c.branch_id, c.branch_name])).entries())
  const classes = Array.from(new Map((options?.choices || []).filter(c => !branch || c.branch_id === branch).map(c => [c.class_id, c.class_name])).entries())
  return <section className="space-y-4" aria-label="Classroom handoff report">
    <header className="rj-card space-y-2 p-4"><button type="button" className="rj-button rj-button-secondary" onClick={close}>Back to other reports</button><div className="flex items-center gap-1"><h2 className="rj-heading-2">Classroom handoff receipts</h2><ContextTooltip label="About handoff receipt history">Original names, classroom, branch and publication timezone.</ContextTooltip></div><p>Acknowledgment means receipt only — not task completion, attendance, meals, licensing compliance or agency submission.</p><p className="text-sm">Current organization timezone: {capabilities.reportingTimezone || "Not configured"}; each row retains its original timezone.</p></header>
    <form className="rj-card grid min-w-0 gap-4 p-4 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void run() }}>
      <label>From publication date<input required type="date" className="mt-1 block min-h-11 w-full rounded border p-2" value={from} onChange={e => change(() => setFrom(e.target.value), true)} /></label>
      <label>Through publication date<input required type="date" className="mt-1 block min-h-11 w-full rounded border p-2" value={to} onChange={e => change(() => setTo(e.target.value), true)} /></label>
      <label>Original branch<select disabled={!options || busy} className="mt-1 block min-h-11 w-full rounded border p-2" value={branch} onChange={e => change(() => {setBranch(e.target.value); setClassroom("")})}><option value="">All visible branches</option>{branches.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label>Original classroom<select disabled={!options || busy} className="mt-1 block min-h-11 w-full rounded border p-2" value={classroom} onChange={e => change(() => setClassroom(e.target.value))}><option value="">All visible classrooms</option>{classes.map(([id,name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <p className="text-sm sm:col-span-2">Choose up to 31 publication dates. Run once to load filter choices from receipts you can currently access. {options?.choicesTruncated && "Only the first 100 class/branch combinations are listed; narrow the dates to find other options."}</p>
      <div className="flex flex-wrap gap-3 sm:col-span-2"><button className="rj-button rj-button-primary" disabled={busy || !from || !to || to<from}>{busy ? "Checking…" : "Run handoff report"}</button><button type="button" className="rj-button rj-button-secondary" disabled={busy || !result?.rows.length} onClick={() => void run(result!.page, true)}>Export this page as CSV</button></div>
    </form>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <section className="rj-card min-w-0 space-y-3 p-4" aria-label="Handoff report results" aria-busy={busy}>
      {!result ? <p>Run the report to view authorized receipts. Results clear when access is rechecked or filters change.</p> : <>
        <div role="status" className="flex flex-wrap items-center gap-1"><span>Page {result.page+1} · {result.rows.length} receipts on this page · </span><ContextTooltip label="Generated: receipt report generation time" text="Generated">{new Intl.DateTimeFormat("en-US",{timeZone:"UTC",dateStyle:"medium",timeStyle:"long"}).format(new Date(result.asOf))}</ContextTooltip></div>
        <p className="text-sm">{result.hasMore ? "More matching receipts at generation." : "No further matching receipts at generation."} Fresh page only, not a census; access/data may change. Export includes this page only.</p>
        {!result.rows.length ? <p>No matching visible receipts on this page. This does not establish whether all shifts were handed off or work completed.</p> : <><ul aria-label="Mobile handoff receipt cards" className="grid gap-3 md:hidden">{result.rows.map(row => <li key={row.id} className="rj-card min-w-0 space-y-2 p-3 break-words"><div className="flex flex-wrap items-start justify-between gap-2"><strong>{row.class_name}</strong><span className="rounded-full border px-2 py-1 text-xs font-semibold">{receiptStatus(row)}</span></div><p className="text-sm">{row.branch_name} · {row.local_date}</p><dl className="grid gap-2 text-sm"><div><dt className="font-semibold">Sender → recipient</dt><dd>{row.sender_name} → {row.recipient_name}</dd></div><div><dt className="font-semibold">Review cues</dt><dd>{row.cues.map(c => cueLabels[c]).join(", ")}</dd></div><div><dt className="font-semibold">Published</dt><dd>{handoffLocalTime(row.published_at,row.timezone)} ({row.timezone})</dd></div>{row.acknowledged_at && <div><dt className="font-semibold">Acknowledged</dt><dd>{handoffLocalTime(row.acknowledged_at,row.timezone)} ({row.timezone})</dd></div>}</dl></li>)}</ul><div className="hidden overflow-x-auto md:block" tabIndex={0} aria-label="Scrollable handoff receipts"><table className="w-full text-left text-sm"><caption className="sr-only">Classroom handoff receipts, page {result.page+1}</caption><thead><tr>{["Publication date / time", "Original branch / classroom", "Sender → recipient", "Review cues", "Receipt status"].map(label => <th scope="col" key={label} className="border-b p-3">{label}</th>)}</tr></thead><tbody>{result.rows.map(row => <tr key={row.id}><td className="border-b p-3"><p>{row.local_date}</p><p>{handoffLocalTime(row.published_at,row.timezone)} ({row.timezone})</p></td><td className="border-b p-3">{row.branch_name}<br/>{row.class_name}</td><td className="border-b p-3">{row.sender_name}<br/>→ {row.recipient_name}</td><td className="border-b p-3">{row.cues.map(c => cueLabels[c]).join(", ")}</td><td className="border-b p-3"><strong>{receiptStatus(row)}</strong>{row.acknowledged_at && <p>{handoffLocalTime(row.acknowledged_at,row.timezone)} ({row.timezone})</p>}</td></tr>)}</tbody></table></div></>}
        <div className="flex flex-wrap gap-3"><button type="button" className="rj-button rj-button-secondary" disabled={busy || result.page===0} onClick={() => void run(result.page-1)}>Previous page</button><button type="button" className="rj-button rj-button-secondary" disabled={busy || !result.hasMore || result.page>=10000} onClick={() => void run(result.page+1)}>Next page</button></div>
        {result.hasMore && result.page>=10000 && <p>Narrow the date range to see more receipts.</p>}
      </>}
    </section>
  </section>
}
