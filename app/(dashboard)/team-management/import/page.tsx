"use client"

import { ContextTooltip } from "@/components/ContextHelp"
import { workspaceHelpHref } from "@/lib/workspace-help"
import PlanLimitsNotice from "@/components/PlanLimitsNotice"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { supabase } from "@/lib/supabase"
import { useSetupAccess } from "@/lib/use-setup-access"
import { useBranches } from "@/components/BranchProvider"
import { usePortal } from "@/components/PortalProvider"
import SubscriptionWriteControls from "@/components/SubscriptionWriteControls"
import { clientFields, staffFields, importRoles, parseTable, normalizeHeader, importSources, suggestImportMapping, validateImportRows, invitationOutcome, csvReport, type ImportSource, type ImportKind, type ImportRow } from "@/lib/people-import"

import { capacityWarning, type ClassroomPlan } from "@/lib/classroom-plan"
import type { RosterWorkbook, WorkbookSheet, WorkbookTable } from "@/lib/people-workbook"

type PreviewRow = ImportRow & { status: string; disposition: "ready" | "skipped" | "needs-fix" | "completed" | "attention" }
function usablePlan(plan: ClassroomPlan | null | undefined, resource: "children" | "staff") {
  const limit = plan?.limits?.[resource], usage = plan?.usage?.[resource]
  return plan && Number.isSafeInteger(limit) && Number.isSafeInteger(usage) && limit! >= 0 && usage! >= 0 ? plan : null
}
function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }))
  const link = document.createElement("a"); link.href = url; link.download = name; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export default function PeopleImportPage() {
  const access = useSetupAccess(), branches = useBranches(), { terms, t } = usePortal()
  const [method, setMethod] = useState("file")
  const [pasted, setPasted] = useState(""), [delimiter, setDelimiter] = useState<"," | "\t">("\t")
  const [kind, setKind] = useState<ImportKind>("clients")
  const [source, setSource] = useState<ImportSource>("generic")
  const [idPrefix, setIdPrefix] = useState("")
  const [roleMapping, setRoleMapping] = useState<Record<string, string>>({})
  const [sourceStatus, setSourceStatus] = useState(-1), [activeReviewed, setActiveReviewed] = useState(false)
  const [combineName, setCombineName] = useState(false), [nameColumns, setNameColumns] = useState<[number, number]>([-1,-1])
  const [csv, setCsv] = useState<string[][]>([]), [mapping, setMapping] = useState<Record<string, number>>({})
  const [workbook, setWorkbook] = useState<RosterWorkbook | null>(null)
  const [workbookTable, setWorkbookTable] = useState<WorkbookTable | null>(null)
  const [worksheet, setWorksheet] = useState("")
  const [reading, setReading] = useState(false)
  const fileRead = useRef(0)
  const committing = useRef(false)
  const uncertainInvites = useRef(new Set<string>())
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [previewPlan, setPreviewPlan] = useState<ClassroomPlan | null>(null)
  const [preview, setPreview] = useState<PreviewRow[]>([]), [branch, setBranch] = useState("")
  const previewOrganization = useRef<string | null>(null)
  const previewBranchList = useRef<string | null>(null)
  const [verifiedPreviewBranch,setVerifiedPreviewBranch]=useState<string|null>(null)
  const [error, setError] = useState(""), [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false), [fileName, setFileName] = useState("")
  const mounted = useRef(true)
  useEffect(() => {
    const version = fileRead
    mounted.current = true
    return () => { mounted.current = false; version.current++ }
  }, [])
  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = "" }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [busy])
  useEffect(()=>{
    if(kind==="clients"&&branches.status!=="stale"&&(branches.status!=="verified"||previewBranchList.current!==null&&previewBranchList.current!==branches.listKey)){
      previewBranchList.current=null;setVerifiedPreviewBranch(null)
    }
  },[kind,branches.status,branches.listKey])
  const fields = kind === "clients" ? clientFields : staffFields
  const allowed = !access.loading && !access.error && (kind === "clients" ? access.clients : access.users)
  const importBranchVerified=kind==="staff"||(branches.status==="verified"&&!!branch&&branches.branches.some(item=>item.id===branch&&item.active))
  const resource = kind === "clients" ? "children" : "staff"
  const ready = preview.filter(row => row.disposition === "ready")
  const chosen = ready.filter(row => selected.has(row.row))
  const capacity = usablePlan(previewPlan, resource)
  const selectionWarning = chosen.length ? capacityWarning(capacity, resource, chosen.length) : null
  function clearInput() {
    fileRead.current++
    setWorkbook(null); setWorkbookTable(null); setWorksheet(""); setReading(false)
    setCsv([]); setPreview([]); setFileName(""); setError(""); setMessage("")
  }
  function reset(next: ImportKind) {
    clearInput(); setKind(next); setMapping({}); setPasted(""); setRoleMapping({}); setSourceStatus(-1)
    setActiveReviewed(false); setCombineName(false); setNameColumns([-1,-1])
  }
  function mapSource(headers: string[], next: ImportSource) {
    setMapping(suggestImportMapping(headers,kind,next)); setPreview([]); setRoleMapping({}); setActiveReviewed(false); setCombineName(false); setNameColumns([-1,-1])
    const statuses = headers.map((header,index)=>["status","enrollment_status"].includes(normalizeHeader(header)) ? index : -1).filter(index=>index >= 0)
    setSourceStatus(next !== "generic" && statuses.length === 1 ? statuses[0] : -1)
  }
  function loadRows(rows: string[][], name: string, table: WorkbookTable | null = null) {
    mapSource(rows[0], source)
    setCsv(rows); setFileName(name); setWorkbookTable(table)
  }
  function readPaste() {
    clearInput()
    try { loadRows(parseTable(pasted, delimiter), "Pasted spreadsheet") }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to read this table.") }
  }
  async function loadSheet(book: RosterWorkbook, sheet: WorkbookSheet, label: string, ticket: number) {
    const data = await book.read(sheet)
    if (ticket === fileRead.current) loadRows(data.rows, label, data)
  }
  async function read(file: File | undefined) {
    clearInput()
    if (!file) return
    const ticket = fileRead.current
    setReading(true)
    try {
      if (file.size > 1024 * 1024) throw new Error("Choose a file smaller than 1 MB.")
      if (/\.xlsx$/i.test(file.name)) {
        const { openRosterWorkbook } = await import("@/lib/people-workbook")
        if (ticket !== fileRead.current) return
        const book = await openRosterWorkbook(file)
        if (ticket !== fileRead.current) return
        setWorkbook(book); setFileName(file.name)
        if (book.sheets.length === 1) {
          const sheet = book.sheets[0]
          setWorksheet(sheet.path)
          await loadSheet(book, sheet, file.name, ticket)
        }
      } else if (/\.(csv|tsv)$/i.test(file.name)) {
        const contents = await file.text()
        if (ticket === fileRead.current) loadRows(parseTable(contents, /\.tsv$/i.test(file.name) ? "\t" : ","), file.name)
      } else throw new Error("Choose an .xlsx, CSV, or TSV file. Export older .xls workbooks as .xlsx or CSV first.")
    } catch (cause) {
      if (ticket === fileRead.current) setError(cause instanceof Error ? cause.message : "Unable to read this file.")
    } finally { if (ticket === fileRead.current) setReading(false) }
  }
  async function chooseSheet(path: string) {
    const ticket = ++fileRead.current
    const sheet = workbook?.sheets.find(item => item.path === path)
    setWorksheet(path); setError(""); setMessage(""); setCsv([]); setPreview([]); setWorkbookTable(null)
    setReading(Boolean(workbook && sheet))
    if (!workbook || !sheet) return
    try { await loadSheet(workbook, sheet, fileName, ticket) }
    catch (cause) {
      if (ticket === fileRead.current) setError(cause instanceof Error ? cause.message : "Unable to read this sheet.")
    } finally { if (ticket === fileRead.current) setReading(false) }
  }
  async function inspect() {
    previewOrganization.current = null;previewBranchList.current=null;setVerifiedPreviewBranch(null)
    setError(""); setMessage(""); setPreview([]); setBusy(true)
    try {
      if (!allowed) throw new Error("You do not have permission to import these people.")
      if (source !== "generic" && sourceStatus < 0 && !activeReviewed) throw new Error("Confirm that this roster contains only the people you intend to import or invite, or map a source status column.")
      if (kind === "clients" && (!branch || !branches.canUseBranches([branch],true,branches.listKey))) throw new Error(t("Choose an active branch for these clients. Create a branch in Setup if needed."))
      const rows = validateImportRows(csv, kind, mapping, { roleMapping: source !== "generic" && kind === "staff" ? roleMapping : undefined, statusColumn: sourceStatus, staffNameColumns: kind === "staff" && combineName ? nameColumns : undefined, idPrefix: kind === "clients" ? idPrefix : undefined,
        sourceRowNumbers: workbookTable?.rowNumbers.slice(1),
        checkCells: workbookTable ? (index, columns) => {
          const notes = workbookTable.notes[index + 1]
          if (columns.some(column => notes[column] === "formula")) return "A mapped cell contains a formula. Paste its result as plain text."
          if (kind === "clients" && notes[mapping.external_id]) return "Store the external ID as text in Excel (including any leading zeros) and reload the sheet."
          if (columns.some(column => notes[column] === "nontext")) return "A mapped cell is not a plain text or numeric value."
          return null
        } : undefined,
      })
      const org = await supabase.rpc("current_organization_id")
      if (org.error || !org.data) throw new Error("Unlock your session and try again.")
      const keys = rows.filter(row => !row.error).map(row => kind === "clients" ? row.values.external_id : row.values.email)
      const existing = keys.length ? await supabase.from(kind === "clients" ? "clients" : "users").select(kind === "clients" ? "import_external_id" : "email").eq("organization_id", org.data).in(kind === "clients" ? "import_external_id" : "email", keys) : { data: [], error: null }
      if (existing.error) throw new Error(existing.error.message)
      const planResult = await supabase.rpc("subscription_access", { p_session_id: null })
      if (planResult.error || typeof planResult.data?.canWrite !== "boolean" || (planResult.data.classroomPlan != null && !usablePlan(planResult.data.classroomPlan, resource))) throw new Error("Unable to verify plan limits. Try again before importing.")
      if(kind==="clients"&&!branches.canUseBranches([branch],true,branches.listKey))throw new Error("Branch access changed. Verify the branch and preview again.")
      previewOrganization.current = org.data
      if(kind==="clients"){previewBranchList.current=branches.listKey;setVerifiedPreviewBranch(branches.listKey)}
      const found = new Set((existing.data as unknown as Record<string, string>[] || []).map(item => kind === "clients" ? item.import_external_id : item.email?.toLowerCase()))
      const reviewed: PreviewRow[] = rows.map(row => row.error
        ? { ...row, status: row.error, disposition: row.excluded ? "skipped" : "needs-fix" }
        : found.has(kind === "clients" ? row.values.external_id : row.values.email)
          ? { ...row, status: "Already exists — skipped", disposition: "skipped" }
          : kind === "staff" && uncertainInvites.current.has(`${org.data}:${row.values.email}`)
            ? { ...row, status: "Previous invitation uncertain — review People before retrying", disposition: "attention" }
            : { ...row, status: "Ready", disposition: "ready" })
      setPreviewPlan(planResult.data?.classroomPlan ?? null)
      setPreview(reviewed)
      setSelected(new Set(kind === "clients" ? reviewed.filter(row => row.disposition === "ready").map(row => row.row) : []))
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to preview the import.") }
    finally { setBusy(false) }
  }
  function update(rowNumber: number, status: string, disposition: PreviewRow["disposition"]) {
    setPreview(current => current.map(row => row.row === rowNumber ? { ...row, status, disposition } : row))
  }
  async function commit() {
    if (!allowed || !chosen.length || selectionWarning || committing.current || (kind==="clients"&&(!branches.canUseBranches([branch],true,branches.listKey)||previewBranchList.current!==branches.listKey))) return
    committing.current = true
    let refreshCapacity = false
    setBusy(true); setError(""); setMessage("")
    try {
      const organization = await supabase.rpc("current_organization_id")
      if (organization.error || !previewOrganization.current || organization.data !== previewOrganization.current) throw new Error("Your business context changed or could not be verified. Preview the import again before confirming.")
      const currentPlan = await supabase.rpc("subscription_access", { p_session_id: null })
      if (currentPlan.error) throw new Error("Unable to verify plan limits. Try again before importing.")
      if (currentPlan.data?.canWrite !== true) throw new Error("This workspace can’t be edited right now.")
      const nextPlan = usablePlan(currentPlan.data?.classroomPlan, resource)
      if (currentPlan.data.classroomPlan != null && !nextPlan) throw new Error("Unable to verify plan limits. Try again before importing.")
      setPreviewPlan(nextPlan)
      const latestWarning = capacityWarning(nextPlan, resource, chosen.length)
      if (latestWarning) throw new Error(latestWarning)
      if (kind === "clients") {
        if(!branches.canUseBranches([branch],true,branches.listKey)||previewBranchList.current!==branches.listKey)throw new Error("Branch access changed. Preview the import again.")
        const result = await supabase.rpc("import_clients", { p_rows: chosen.map(row => row.values), p_location_id: branch })
        if (result.error) throw new Error(result.error.message)
        refreshCapacity = true
        for (const item of result.data as { external_id: string; status: string }[]) {
          const row = chosen.find(row => row.values.external_id === item.external_id)
          if (row) update(row.row, item.status === "created" ? "Created" : "Already exists — skipped", item.status === "created" ? "completed" : "skipped")
        }
        setMessage(t("Client import completed. Add care-team assignments in People when ready."))
      } else {
        let accepted = 0
        for (const row of chosen) {
          if (!mounted.current) break
          update(row.row, "Sending…", "attention")
          // Fetch a current token for each invitation; the existing endpoint checks device,
          // subscription, role delegation, conflicts and durable email limits again.
          const { data: { session } } = await supabase.auth.getSession()
          if (!session) { update(row.row, "Not sent — sign in before continuing", "attention"); throw new Error("Your login expired. Sign in before continuing.") }
          let response: Response
          const inviteKey = `${previewOrganization.current}:${row.values.email}`
          refreshCapacity = true
          uncertainInvites.current.add(inviteKey)
          try { response = await fetch("/api/invite-user", { method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ fullName: row.values.full_name, email: row.values.email, role: row.values.role, organizationId: previewOrganization.current }) }) }
          catch { update(row.row, "Delivery uncertain — check People and the inbox before resending", "attention"); throw new Error("Connection interrupted. Invitations paused; review the row report before continuing.") }
          let result: unknown
          try { result = await response.json() }
          catch { update(row.row, "Delivery uncertain — check People and the inbox before resending", "attention"); throw new Error("The invitation response was interrupted. Review People before retrying.") }
          const outcome = invitationOutcome(response.status, result)
          if (outcome.done) uncertainInvites.current.delete(inviteKey)
          update(row.row, outcome.status, outcome.done ? response.ok ? "completed" : "skipped" : "attention")
          if (outcome.pause) throw new Error("Invitations paused. Review People and the row report before retrying this person; remaining ready rows can be continued. Email delivery is unverified.")
          if (response.ok) accepted++
        }
        setMessage(`${accepted} invitation request(s) accepted. Delivery is unverified. Existing accounts were skipped.`)
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to finish the import. Review the row report.") }
    finally {
      if (refreshCapacity && mounted.current) {
        try {
          const currentPlan = await supabase.rpc("subscription_access", { p_session_id: null })
          setPreviewPlan(currentPlan.error ? null : currentPlan.data?.classroomPlan ?? null)
        } catch { setPreviewPlan(null) }
      }
      committing.current = false; setBusy(false)
    }
  }
  const template = kind === "clients" ? "external_id,first_name,last_name,preferred_name\r\nC-001,Sam,Example,Sam" : "full_name,email,role\r\nAlex Example,alex@example.invalid,teacher"
  return <div className="mx-auto max-w-5xl space-y-5">
    <Link href="/team-management" className="rj-button rj-button-secondary rj-button-action">Back to People</Link><header className="rj-workspace-banner"><div className="flex items-center gap-1"><h1 className="rj-heading-1">Import people</h1><ContextTooltip label="About people imports">Map columns and preview before confirming.</ContextTooltip></div><p className="text-xs">Up to 100 people per file.</p><Link className="rj-button rj-button-secondary rj-button-action" href={workspaceHelpHref("roster-import")} target="_blank" rel="noopener noreferrer">Import guide</Link></header><PlanLimitsNotice />
    <fieldset disabled={busy} className="rj-card space-y-3 p-5"><legend className="font-semibold">Import method</legend>
      <label className="block">Method<select className="rj-input mt-1 w-full" value={method} onChange={event => { setMethod(event.target.value); reset(kind) }}><option value="file">CSV / spreadsheet</option><option value="api">API — not configured</option><option value="sftp">SFTP — not configured</option></select></label>
    </fieldset>
    {method !== "file" && <section className="rj-card space-y-3 p-5"><h2 className="rj-heading-3">{method.toUpperCase()} requirements</h2>
      <p>No connection is configured. First choose the source system and confirm its supported export or integration access.</p>
      <ul className="list-disc pl-5 space-y-2"><li>Source system, account/site scope, and permission to read its data.</li><li>Sample data, format, stable IDs, field/role mapping, and branch mapping.</li><li>Import direction, create/update rules, frequency, and failure recovery.</li><li>{method === "api" ? "Official API documentation, authentication type, token scopes/expiry, pagination, and rate limits." : "Who hosts the SFTP server, hostname/port, folder and file naming, encoding/delimiter, delivery schedule, authentication type, and SSH host-key fingerprint."}</li></ul>
      <p>{t("All methods must validate and preview records before confirmation. Staff records, login accounts, invitation requests, and session readiness are separate steps.")}</p>
      <p>Use the CSV / spreadsheet method for an exported roster now. Connection credentials will require secure server-side storage once a connector is selected; do not paste credentials here.</p>
    </section>}
    {method === "file" && <>
    {(error || access.error || branches.error) && <p role="alert" className="rounded-xl bg-red-50 p-3">{error || access.error || branches.error}</p>}
    {kind==="clients"&&preview.length>0&&verifiedPreviewBranch!==branches.listKey&&branches.status==="verified"&&<p role="status">Branch access changed. Preview the import again before confirming.</p>}
    {message && <section className="rounded-xl bg-green-50 p-3 space-y-2"><p role="status">{message}</p><p>Next, <Link href="/team-management" className="underline">review your people</Link> and <Link href="/setup/care-teams" className="underline">set up staff branches and care assignments</Link>. When setup is ready, <Link href="/schedule" className="underline">open Schedule</Link>.</p></section>}
    <fieldset disabled={busy} className="rj-card space-y-4 p-5">
      <legend className="font-semibold">1. Choose a list</legend>
      <label className="block">People to import<select className="rj-input mt-1 w-full" value={kind} onChange={event => reset(event.target.value as ImportKind)}><option value="clients">{terms.client_plural}</option><option value="staff">{terms.frontline_plural}</option></select></label>
      <label className="block">Exported from<select className="rj-input mt-1 w-full" value={source} disabled={reading} onChange={event => { const next = event.target.value as ImportSource; setSource(next); mapSource(csv[0] || [],next); setError(""); setMessage("") }}>{importSources.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <p className="text-sm">{importSources.find(item=>item.id===source)?.guide}</p>
      {source !== "generic" && <p className="text-sm">Keep the original export headings and column order. Suggested mappings must be reviewed; extra columns are ignored. Missing IDs or email cannot be inferred. Files may contain up to 100 people and 1 MB.</p>}
      {!allowed && !access.loading && <p>Management permission is required for this list.</p>}
      <button className="rj-button rj-button-secondary" onClick={() => download(`rejoyce-${kind}-template.csv`, template)}>Download CSV template</button>
      {kind === "clients" ? <><p className="text-sm">{t("Use a stable, unique external ID from your existing system for each person. If you do not have IDs yet, assign one per person in your spreadsheet (for example C-001, C-002) and keep those IDs for future uploads. Repeat uploads skip matching IDs without overwriting records. People created manually should be reviewed before importing.")} Use distinct source prefixes when combining systems (for example brightwheel:C-001); keep the exact same ID on every upload. Preserve leading zeros by formatting ID columns as text.</p><label className="block">Branch for this list<select className="rj-input mt-1 w-full" value={branch} disabled={branches.status!=="verified"} onChange={event => { setBranch(event.target.value); setPreview([]) }}><option value="">Choose an active branch</option>{branches.branches.filter(item => item.active).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><Link className="rj-button rj-button-secondary rj-button-action" href="/setup/preferences">Manage branches in Setup</Link></> : <><p className="text-sm">Supported roles: {importRoles.join(", ")}. Review roles before sending. Invitations use the same permissions and email limits as individual invitations. Owner and admin accounts are added individually.</p><p className="text-sm">{t("Loading and previewing staff rows creates no records or accounts and sends no email. Confirming requests account invitations; record-only staff import is not available yet. An invitation request does not mean delivery, acceptance, or readiness for sessions. Review confirmed email, PIN setup, account status, branches, and care assignments in People.")}</p></>}
      <p className="text-sm">Upload an Excel (.xlsx), CSV, or TSV file under 1 MB, or paste cells with a header row. Excel workbooks stay in this browser. Preview checks IDs or emails for matches; only selected rows are submitted when you confirm. Format external IDs as text instead of numeric display formats.</p>
      <label className="block">Excel, CSV, or TSV file<input key={`${kind}-${method}`} className="mt-2 block w-full" type="file" accept=".xlsx,.csv,.tsv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/tab-separated-values" disabled={!allowed} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void read(file) }} /></label>
      {workbook && <label className="block">Worksheet<select className="rj-input mt-1 w-full" value={worksheet} onChange={event => void chooseSheet(event.target.value)}>
        <option value="">Choose one worksheet</option>{workbook.sheets.map(sheet => <option key={sheet.path} value={sheet.path}>{sheet.name}</option>)}
      </select></label>}
      <label className="block">Paste spreadsheet cells<textarea className="rj-input mt-1 w-full" rows={5} value={pasted} disabled={!allowed} onChange={event => { clearInput(); setPasted(event.target.value) }} /></label>
      <label className="block">Pasted format<select className="rj-input mt-1 w-full" value={delimiter} onChange={event => { clearInput(); setDelimiter(event.target.value as "," | "\t") }}><option value={"\t"}>Spreadsheet cells (tabs)</option><option value=",">CSV text (commas)</option></select></label>
      <button className="rj-button rj-button-secondary" disabled={!allowed || !pasted.trim()} onClick={readPaste}>Load pasted rows</button>
      {reading ? <p role="status">Reading roster…</p> : fileName && csv.length > 0 && <p className="text-sm">{fileName}: {csv.length - 1} rows loaded.</p>}
    </fieldset>
    {csv.length > 0 && <fieldset disabled={busy} className="rj-card space-y-4 p-5"><legend className="font-semibold">2. Match columns</legend>
      {fields.filter(field=>!(field === "full_name" && combineName)).map(field => <label className="block" key={field}>{field.replaceAll("_", " ")}{["external_id", "first_name", "full_name", "email", "role"].includes(field) ? " (required)" : " (optional)"}<select className="rj-input mt-1 w-full" value={mapping[field] ?? -1} onChange={event => { setMapping(current => ({ ...current, [field]: Number(event.target.value) })); setPreview([]); if(field === "role") setRoleMapping({}) }}><option value={-1}>Not mapped</option>{csv[0].map((header, index) => <option key={index} value={index}>{header || `Column ${index + 1}`}</option>)}</select></label>)}
      {kind === "clients" && <p className="text-sm">If the export contains only one name column, you may map its entire value to first name and leave last name unmapped. ReJoyce preserves that value without guessing where to split it. Keep the same ID column and source prefix on later imports.</p>}
      {kind === "clients" && <label className="block">ID namespace (optional)<input className="rj-input mt-1 w-full" value={idPrefix} maxLength={40} onChange={event=>{setIdPrefix(event.target.value);setPreview([])}} /><span className="block text-sm mt-1">For a new source/site, choose a stable prefix such as brightwheel.site1 to keep IDs distinct. Leave blank for existing imports that used raw IDs. Preview shows the final ID; changing its column or prefix can create duplicates.</span></label>}
      {kind === "staff" && <><label className="flex gap-2 items-start"><input type="checkbox" checked={combineName} onChange={event=>{setCombineName(event.target.checked);setMapping(current=>({...current,full_name:-1}));setPreview([])}} />Combine separate first and last name columns</label>{combineName && nameColumns.map((value,part)=><label className="block" key={part}>{part === 0 ? "Staff first name column" : "Staff last name column"}<select className="rj-input mt-1 w-full" value={value} onChange={event=>{setNameColumns(current=>part===0?[Number(event.target.value),current[1]]:[current[0],Number(event.target.value)]);setPreview([])}}><option value={-1}>Not mapped</option>{csv[0].map((header,index)=><option key={index} value={index}>{header}</option>)}</select></label>)}</>}
      {source !== "generic" && <>
        <label className="block">Source status column (optional)<select className="rj-input mt-1 w-full" value={sourceStatus} onChange={event=>{setSourceStatus(Number(event.target.value));setPreview([]);setActiveReviewed(false)}}><option value={-1}>Not included</option>{csv[0].map((header,index)=><option key={index} value={index}>{header}</option>)}</select></label>
        {sourceStatus >= 0 ? <p className="text-sm">Only active, current, or enrolled rows are eligible. Blank, inactive, archived, and unknown statuses are excluded. Source account activation does not establish ReJoyce readiness.</p> : <label className="flex gap-2 items-start"><input type="checkbox" checked={activeReviewed} onChange={event=>{setActiveReviewed(event.target.checked);setPreview([])}} />I reviewed the exported roster and included only the people I intend to import or invite.</label>}
        {kind === "staff" && mapping.role >= 0 && <div className="space-y-3"><h3 className="font-semibold">Map exported roles</h3><p className="text-sm">Choose a ReJoyce role for each exported role. Unmapped roles are invalid; owner/admin invitations require the individual invitation screen.</p>{[...new Set(csv.slice(1).map(cells=>cells[mapping.role] || ""))].filter(Boolean).map(role=><label className="block" key={role}>ReJoyce role for {role}<select className="rj-input mt-1 w-full" value={Object.hasOwn(roleMapping,role)?roleMapping[role]:""} onChange={event=>{setRoleMapping(current=>({...current,[role]:event.target.value}));setPreview([])}}><option value="">Do not import this role</option>{importRoles.map(value=><option key={value} value={value}>{value}</option>)}</select></label>)}</div>}
      </>}
      <button className="rj-button rj-button-secondary" disabled={!allowed || !importBranchVerified} onClick={() => void inspect()}>Preview import</button>
    </fieldset>}
    {preview.length > 0 && <section className="rj-card space-y-4 p-5"><h2 className="rj-heading-3">3. Review and confirm</h2>
      <p aria-live="polite">{chosen.length} selected of {ready.length} ready; {preview.filter(row => row.disposition === "needs-fix").length} need fixes; {preview.filter(row => row.disposition === "skipped").length} skipped; {preview.filter(row => row.disposition === "completed").length} completed; {preview.filter(row => row.disposition === "attention").length} need attention.</p>
      {capacity && <p aria-live="polite">Plan capacity: {capacity.usage[resource]} of {capacity.limits[resource]} {resource} counted now; {capacity.usage[resource] + chosen.length} after importing the selected rows.</p>}
      {selectionWarning && <p role="alert" className="rounded-xl bg-amber-50 p-3">{selectionWarning}</p>}
      <div className="flex flex-wrap gap-2"><button className="rj-button rj-button-secondary" disabled={busy || !ready.length || chosen.length === ready.length} onClick={() => setSelected(new Set(ready.map(row => row.row)))}>Select all ready</button><button className="rj-button rj-button-secondary" disabled={busy || !chosen.length} onClick={() => setSelected(new Set())}>Clear selection</button></div>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Import preview and results</caption><thead><tr><th className="p-2">Select</th><th className="p-2">Source row</th>{fields.map(field => <th className="p-2" key={field}>{field.replaceAll("_", " ")}</th>)}<th className="p-2">Status</th></tr></thead><tbody>{preview.map(row => <tr key={row.row} className="border-t">
        <td className="p-2">{row.disposition === "ready" && <label className="inline-flex min-h-11 min-w-11 items-center justify-center"><span className="sr-only">Select source row {row.row}</span><input type="checkbox" disabled={busy} checked={selected.has(row.row)} onChange={event => {
          const checked = event.target.checked
          setSelected(current => { const next = new Set(current); if (checked) next.add(row.row); else next.delete(row.row); return next })
        }} /></label>}</td>
        <td className="p-2">{row.row}</td>{fields.map(field => <td className="p-2" key={field}>{row.values[field]}</td>)}<td className="p-2">{row.status}</td></tr>)}</tbody></table></div>
      <p className="text-sm">{kind === "staff" ? t("Select the staff you want to invite, then confirm to request account setup invitations. Delivery is unverified. A failure or email limit pauses the batch; review uncertain rows in People before using the individual invitation screen to retry.") : t("Confirming creates the selected rows in the selected branch. Invalid and existing rows are excluded. Care-team assignments can be added afterward.")}</p>
      <div className="flex flex-wrap gap-3"><SubscriptionWriteControls><button className="rj-button rj-button-primary" disabled={!allowed || !importBranchVerified || (kind==="clients"&&verifiedPreviewBranch!==branches.listKey) || busy || !chosen.length || Boolean(selectionWarning)} onClick={() => void commit()}>{busy ? "Working…" : kind === "staff" ? `Request ${chosen.length} invitation(s)` : `Import ${chosen.length} ${terms.client_plural.toLowerCase()}`}</button></SubscriptionWriteControls><button className="rj-button rj-button-secondary" disabled={busy} onClick={() => download("rejoyce-import-report.csv", csvReport(preview.map(row => ({ row: row.row, status: row.disposition === "ready" && !selected.has(row.row) ? "Not selected" : row.status }))))}>Download row report</button></div>
    </section>}
    </>}
  </div>
}
