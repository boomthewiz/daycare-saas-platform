import type { Metadata } from "next"
import Link from "next/link"
import type { ReactNode } from "react"
import { directorResourceHub, directorResources, fictionalPracticeHref, shiftHandoffPath } from "@/lib/director-resources"
import { publicSearchOrigin } from "@/lib/public-search"
import { isDemoEnvironment } from "@/lib/demo-environment"
import ResourcePrintButton from "./ResourcePrintButton"
import styles from "./resource-kits.module.css"

const action = "rj-button rj-button-secondary rj-button-action rounded-full"
const primary = "rj-button rj-button-primary rj-button-action rounded-full"
const hubTitle = "Free daycare director resources"
const hubDescription = "Free printable daycare opening and closing checklists, a Texas inspection-readiness worksheet, staff handoff resources and a first-week teacher training checklist. No signup needed."
type Kit = keyof typeof directorResources

function href(path: string) { return isDemoEnvironment ? `${publicSearchOrigin}${path}` : path }
export function resourceMetadata(path: string, title: string, description: string, type: "website" | "article" = "article"): Metadata {
  const canonical = `${publicSearchOrigin}${path}`
  const fullTitle = `${title} | ReJoyce App`
  const logo = `${publicSearchOrigin}/icon-512.png`
  return {
    title: fullTitle, description, alternates: { canonical },
    openGraph: { title: fullTitle, description, url: canonical, siteName: "ReJoyce", type, images: [{ url: logo, width: 512, height: 512, alt: "ReJoyce sun logo" }] },
    twitter: { card: "summary", title: fullTitle, description, images: [logo] },
    robots: isDemoEnvironment ? { index: false, follow: false } : undefined,
  }
}
export const hubMetadata = resourceMetadata(directorResourceHub, hubTitle, hubDescription, "website")

export function DirectorResourcesHub() {
  return <main className={styles.page}>
    <nav className={styles.nav} aria-label="ReJoyce"><Link href={href("/")} className={action}>ReJoyce home</Link></nav>
    <header className={styles.hero}>
      <p className={styles.eyebrow}>For childcare directors and staff</p>
      <h1>{hubTitle}</h1>
      <p className={styles.subtitle}>Practical checklists and coaching tools for a smoother childcare day. Use them with any center’s approved record system.</p>
      <div className={styles.tags}><span className={styles.tag}>Free to use</span><span className={styles.tag}>Print or save PDF</span><span className={styles.tag}>No signup</span></div>
    </header>
    <section aria-label="Choose a printable resource" className={styles.grid}>
      {Object.values(directorResources).map(resource => <article className={styles.card} key={resource.path}>
        <span className={styles.tag}>{resource.pages}</span>
        <h2>{resource.title}</h2><p>{resource.summary}</p>
        <Link href={href(resource.path)} className={action} aria-label={`Open ${resource.title.toLowerCase()}`}>Open resource</Link>
      </article>)}
      <article className={styles.card}>
        <span className={styles.tag}>1 printable sheet</span>
        <h2>Daycare shift handoff checklist</h2>
        <p>A five-minute handoff: confirm what’s done, what’s still open and what comes next.</p>
        <Link href={href(shiftHandoffPath)} className={action} aria-label="Open daycare shift handoff checklist">Open resource</Link>
      </article>
    </section>
    <section className={styles.practice} aria-labelledby="practice-heading">
      <p className={styles.eyebrow}>Optional: try the digital workflow</p>
      <h2 id="practice-heading">Put a routine into practice</h2>
      <p>Explore ReJoyce attendance, daily tasks, meals and handoffs with fictional records. Choose a role in a private practice workspace; no account signup or real child information needed.</p>
      <div className={styles.actions}><a className={primary} href={fictionalPracticeHref}>Try the daycare demo</a><Link className={action} href={href("/demo#tour-daily")}>See the daily checklist</Link><Link className={action} href={href("/onboarding-owner")}>Start free</Link></div>
    </section>
  </main>
}

function BlankLines({ labels }: { labels: readonly string[] }) {
  return <dl className={styles.lines}>{labels.map(label => <div key={label}><dt>{label}</dt><dd aria-hidden="true" /></div>)}</dl>
}
function Checklist({ items }: { items: readonly string[] }) {
  return <ul className={styles.checks}>{items.map(item => <li key={item}><span className={styles.box} aria-hidden="true" /><span>{item}</span></li>)}</ul>
}
function CheckGroup({ title, items }: { title: string; items: readonly string[] }) {
  return <section><h3>{title}</h3><Checklist items={items} /></section>
}
function FollowUpTable({ title, labels, rows = 3 }: { title: string; labels: readonly string[]; rows?: number }) {
  return <table className={styles.table}><caption>{title}</caption><thead><tr>{labels.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{Array.from({ length: rows }, (_, i) => <tr key={i}>{labels.map(label => <td key={label}><span className="sr-only">Blank {label.toLowerCase()}</span></td>)}</tr>)}</tbody></table>
}
function Sheet({ id, title, subtitle, children, path }: { id: string; title: string; subtitle: string; children: ReactNode; path: string }) {
  return <section id={id} className={styles.sheet} aria-labelledby={`${id}-title`}>
    <header className={styles.sheetHeader}><h2 id={`${id}-title`}>{title}</h2><p>{subtitle}</p></header>
    {children}
    <p className={`${styles.printOnly} ${styles.note}`}>Free resource from ReJoyce · <a href={`${publicSearchOrigin}${path}`}>{`${publicSearchOrigin}${path}`}</a><br />Try fictional daycare workflows: <a href={fictionalPracticeHref}>{fictionalPracticeHref}</a> (no signup)</p>
  </section>
}
const privacy = "Fill in these sheets offline and keep them in an approved staff-only location. Do not include children’s or staff members’ personal or health information. Use your center’s secure records for individual attendance, meals, incidents, pickup authorizations and other sensitive details."
const dailyGroups = [
  { title: "Opening", items: ["Walk the care area and flag any safety or supply issues.", "Confirm today’s staff assignments and actual room coverage with the director.", "Review the attendance record, classroom routine, menu and assigned tasks."] },
  { title: "During the day", items: ["Record actual arrivals and departures as they occur; reconcile missing entries.", "Review actual meal service and record participant outcomes in the approved record.", "Complete assigned tasks after doing the work; flag blockers before shift change."] },
  { title: "Closing", items: ["Review attendance exceptions, remaining meals or tasks, and next-day priorities.", "Follow your center’s closing and child-release procedures; verify the care area is clear.", "Give any unfinished item a responsible role and a next review time."] },
] as const
function DailyBinder() {
  return <>
    <Sheet id="opening-closing" title="Daily opening and closing checklist" subtitle="Use with your center’s current policies; check items only after verifying or doing the work." path={directorResources.daily.path}>
      <BlankLines labels={["Date", "Classroom / shift"]} />
      {dailyGroups.map(group => <CheckGroup key={group.title} {...group} />)}
      <BlankLines labels={["Next action", "Follow-up role / time", "Supplies / room issue (non-identifying)", "Director review time"]} />
      <p className={styles.note}>{privacy}</p>
    </Sheet>
    <Sheet id="daily-follow-up" title="Attendance, meals and handoff follow-up" subtitle="An aggregate operational review sheet, not an individual attendance, meal or licensing record." path={directorResources.daily.path}>
      <BlankLines labels={["Date", "Classroom / shift", "Actual room count / time", "Attendance records reviewed at"]} />
      <CheckGroup title="Attendance review" items={["Compare the room count with the attendance record.", "Assign an authorized reviewer to missing or uncertain records; do not guess."]} />
      <CheckGroup title="Meal review" items={["Review the planned menu, actual service and any substitutions.", "Check whether meal outcomes are recorded; keep the individual records in the approved system."]} />
      <FollowUpTable title="Open items before shift change" labels={["Area / open item", "Next action", "Owner role / by when"]} rows={4} />
      <BlankLines labels={["Incoming teacher’s first action", "Handoff review time"]} />
      <p className={styles.note}>Acknowledging a handoff confirms receipt, not completion. Keep individual records separate. {privacy}</p>
    </Sheet>
  </>
}
const texasSources = [
  { name: "Texas HHSC minimum standards index", url: "https://www.hhs.texas.gov/providers/child-care-regulation/minimum-standards" },
  { name: "Chapter 746 minimum standards for child-care centers (Dec 2025)", url: "https://www.hhs.texas.gov/sites/default/files/documents/doing-business-with-hhs/provider-portal/protective-services/ccl/min-standards/chapter-746-centers.pdf" },
  { name: "Health and Safety Audit Checklist (Aug 2026)", url: "https://www.hhs.texas.gov/sites/default/files/documents/health-and-safety-audit-checklist-chp-746.pdf" },
  { name: "CCR Inspection Handbook §4131.4 and §4173", url: "https://fhb.hhs.texas.gov/handbooks/child-care-regulation-handbook/4100-inspecting-child-care-operations" },
  { name: "Texas HHSC provider news and rule updates", url: "https://www.hhs.texas.gov/providers/child-care-regulation/ccr-provider-news" },
] as const
function InspectionKit() {
  return <Sheet id="inspection-worksheet" title={directorResources.inspection.title} subtitle="For Texas licensed child-care centers under Chapter 746. A self-audit aid, not an official inspection form, complete requirements list or compliance guarantee." path={directorResources.inspection.path}>
    <BlankLines labels={["Review date", "Site / responsible role"]} />
    <CheckGroup title="Quick walk-through" items={[
      "Walk care areas, food prep, restrooms, sleep and outdoor spaces; address hazards and applicable sanitation, safe sleep and transport requirements.",
      "Count children physically present and caregivers actually supervising by group. Check applicable age, ratio, group-size and licensed-capacity rules, not just assignments.",
      "Verify actual child arrivals/departures and recorder identifiers; confirm records are accessible at shift changes and emergencies.",
      "Review actual employee hours, qualifications, training and background-check evidence in secure personnel files.",
      "Locate the current permit, latest inspection or investigation notice, evacuation diagram, applicable postings, menu and activity plans.",
      "Review emergency plans, drill and playground records, food safety and allergy safeguards; compare actual menu substitutions with the posted menu.",
      "Confirm applicable enrollment, authorized pickup, incident and insurance records are retrievable during operating hours. Preserve originals and transparent corrections.",
    ]} />
    <FollowUpTable title="Follow-up record organizer" labels={["Area needing attention", "Next action", "Responsible role / due date"]} rows={3} />
    <p className={styles.note}>Licensing, CACFP meal reimbursement and child-care subsidy reporting have separate requirements. This sheet is not an agency submission. Keep it securely offline, without personal or health details.</p>
    <section className={styles.sources} aria-labelledby="texas-sources-title">
      <h3 id="texas-sources-title">Official sources to review</h3>
      <p>Checked December 28, 2026. Confirm the latest standards and your facility type before each review.</p>
      <ul>{texasSources.map(source => <li key={source.url}><a href={source.url}>{source.name}</a></li>)}</ul>
    </section>
  </Sheet>
}
const trainingDays = [
  { title: "Day 1 · Get oriented", items: ["Review routines, where to find policies, and who to ask for help.", "Walk through opening and closing with a coach."] },
  { title: "Day 2 · Daily records", items: ["Practice finding the correct room/date and recording sample attendance and meal outcomes.", "Flag a missing or uncertain entry and ask an authorized reviewer instead of guessing."] },
  { title: "Day 3 · Classroom tasks", items: ["Review assigned work and due times; record completion after doing the work.", "Flag or escalate items you cannot finish."] },
  { title: "Day 4 · Shift handoff", items: ["State what is done, what remains and who should follow up.", "Practice a fictional handoff, confirming receipt separately from completion."] },
  { title: "Day 5 · Review together", items: ["Demonstrate the daily routine and identify a skill to practice next week."] },
] as const
function TrainingKit() {
  return <Sheet id="training-worksheet" title={directorResources.training.title} subtitle="Practice using fictional information with a coach. This is an onboarding aid, not a replacement for required training or your center’s procedures." path={directorResources.training.path}>
    <BlankLines labels={["Week of", "Classroom / coaching role"]} />
    {trainingDays.map(group => <CheckGroup key={group.title} {...group} />)}
    <p className={styles.note}><strong>Daily routine:</strong> Check the room, schedule and tasks; record events as they occur; review unfinished work before handoff.</p>
    <section><h3>Practice: Sunshine Classroom (fictional)</h3><p>12:00 shift change. Supply check is complete; lunch records need review. Outgoing teacher explains what remains and the next step. Receiving teacher acknowledges receipt. Director reviews the receipt and pending work separately.</p><p><strong>Discuss:</strong> Does acknowledgment close the lunch record? <strong>No.</strong> An authorized person must review or update the source record.</p></section>
    <CheckGroup title="Coach review (not a certification)" items={["Orientation and daily records practiced.", "Task recording and handoff demonstrated.", "Follow-up coaching planned."]} />
    <BlankLines labels={["Next skill to practice", "Review date"]} />
    <p className={styles.note}>Keep the worksheet in approved staff-only files. Never enter real records into the public demo.</p>
  </Sheet>
}
const intro = {
  daily: "Use a simple routine before children arrive, throughout the day and when the next shift takes over. Keep your center’s actual records in its approved system.",
  inspection: "A short director self-check for licensed Texas child-care centers. Find gaps, assign a next action and review current official requirements. Not an inspection or certification.",
  training: "Coach new teachers through five short daily learning goals and a fictional handoff example. Repeat any item that needs more practice.",
}
const demoGuides = {
  daily: [{ label: "See the daily checklist", path: "/demo#tour-daily" }, { label: "See attendance and meal records", path: "/demo#tour-care" }],
  inspection: [{ label: "See attendance and meal records", path: "/demo#tour-care" }, { label: "See the handoff example", path: "/demo#classroom-handoff-walkthrough" }],
  training: [{ label: "See the daily checklist", path: "/demo#tour-daily" }, { label: "See the handoff example", path: "/demo#classroom-handoff-walkthrough" }],
} as const
export function DirectorResourceKit({ kit }: { kit: Kit }) {
  const resource = directorResources[kit]
  const practiceNote = kit === "inspection"
    ? "Practice attendance, meals and handoffs with fictional records. Production room coverage records manual observations, not verified live ratios or compliance. Room coverage is not part of the public demo."
    : kit === "training" ? "Choose a teacher or owner role and practice the everyday classroom workflow with fictional records."
      : "Try a daily checklist, review attendance and meals, and see what a classroom handoff looks like with fictional records."
  return <main className={styles.page} data-director-resource={kit}>
    <nav className={`${styles.nav} ${styles.screenOnly}`} aria-label="Resource navigation"><Link href={href(directorResourceHub)} className={action}>All free resources</Link><Link href={href("/")} className={action}>ReJoyce home</Link></nav>
    <header className={`${styles.hero} ${styles.screenOnly}`}>
      <p className={styles.eyebrow}>Free director resource · {resource.pages}</p>
      <h1>{resource.title}</h1><p className={styles.subtitle}>{intro[kit]}</p>
      <div className={styles.actions}><a href={href(resource.pdfPath)} className={primary} download>Download PDF</a><ResourcePrintButton /></div>
      <p className={styles.printHint}>Or use your browser’s Print command to save a PDF. No account is needed.</p>
      {kit === "daily" && <div className={styles.actions}><a className={action} href="#opening-closing">Opening &amp; closing</a><a className={action} href="#daily-follow-up">Daily follow-up</a></div>}
    </header>
    {kit === "daily" ? <DailyBinder /> : kit === "inspection" ? <InspectionKit /> : <TrainingKit />}
    <section className={`${styles.practice} ${styles.screenOnly}`} aria-labelledby="try-workflow-heading">
      <p className={styles.eyebrow}>Optional: try a digital version</p><h2 id="try-workflow-heading">Try the ReJoyce workflow</h2>
      <p>{practiceNote}</p>
      <div className={styles.actions}>{demoGuides[kit].map(guide => <Link key={guide.path} className={action} href={href(guide.path)}>{guide.label}</Link>)}<a className={primary} href={fictionalPracticeHref}>Try the daycare demo (no signup)</a></div>
      <p className={styles.printHint}>Ready for your own workspace? <Link href={href("/onboarding-owner")} className={styles.inlineLink}>Start free with one classroom</Link>.</p>
    </section>
    <section className={styles.screenOnly}><h2>Keep learning</h2><div className={styles.actions}><Link href={href(shiftHandoffPath)} className={action}>Daycare shift handoff checklist</Link><Link href={href(directorResourceHub)} className={action}>All free director resources</Link></div></section>
  </main>
}
