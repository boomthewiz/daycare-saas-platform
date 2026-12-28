import type { Metadata } from "next"
import Link from "next/link"
import { isDemoEnvironment } from "@/lib/demo-environment"
import styles from "./page.module.css"
import PrintChecklistButton from "./PrintChecklistButton"

const canonical = "https://www.rejoyceapp.com/resources/daycare-shift-handoff-checklist"
const title = "Daycare Shift Handoff Checklist | ReJoyce App"
const description = "A free, printable five-minute classroom handoff checklist for daycare teams. Pass on attendance, meal notes and unfinished work without another group chat."

export const metadata: Metadata = {
  title, description,
  alternates: { canonical },
  openGraph: { title, description, url: canonical, siteName: "ReJoyce", type: "article", images: [{ url: "https://www.rejoyceapp.com/icon-512.png", width: 512, height: 512, alt: "ReJoyce sun logo" }] },
  twitter: { card: "summary", title, description, images: ["https://www.rejoyceapp.com/icon-512.png"] },
  robots: isDemoEnvironment ? { index: false, follow: false } : undefined,
}

const steps = [
  { title: "Confirm who’s here", text: "Compare the room count with the attendance record. Flag any missing check-in or check-out and say who will reconcile it." },
  { title: "Check meals and transitions", text: "Note which meals are recorded, what still needs to be entered, and the next classroom transition. Keep child-specific details in your center’s approved records." },
  { title: "Hand off unfinished work", text: "Separate what’s done from what’s open. Give each open item one owner and a time or event to check it again." },
  { title: "Name the incoming teacher’s first step", text: "Before you leave, ask the incoming teacher to repeat the first action. If it can wait, agree on when you’ll check back." },
] as const

export default function DaycareShiftHandoffChecklist() {
  const home = isDemoEnvironment ? "https://www.rejoyceapp.com/" : "/"
  const demo = isDemoEnvironment ? "https://www.rejoyceapp.com/demo#classroom-handoff-walkthrough" : "/demo#classroom-handoff-walkthrough"
  return (
    <main className={styles.page}>
      <nav aria-label="ReJoyce" className={styles.screenOnly}><Link href={home} className="rj-button rj-button-secondary rj-button-action rounded-full">ReJoyce home</Link> <Link href={isDemoEnvironment ? "https://www.rejoyceapp.com/resources" : "/resources"} className="rj-button rj-button-secondary rj-button-action rounded-full">All free resources</Link></nav>
      <header>
        <p className={styles.eyebrow}>Free classroom resource</p>
        <h1>Daycare shift handoff checklist</h1>
        <p>When a teacher takes over a room, give them three things: what’s done, what’s still open, and what they should do first. Use this five-minute handoff during lunch coverage, staffing changes, or at the end of a shift.</p>
      </header>
      <section aria-labelledby="checklist-heading">
        <h2 id="checklist-heading">What to cover in five minutes</h2>
        <ol className={styles.checklist}>
          {steps.map(({ title, text }) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}
        </ol>
      </section>
      <section aria-labelledby="template-heading">
        <h2 id="template-heading">Printable classroom handoff</h2>
        <div className={styles.screenOnly}>
          <PrintChecklistButton />
          <p>Or use your browser’s Print command to print or save a PDF. No account is needed.</p>
        </div>
        <dl className={styles.template}>
          <div><dt>Classroom / date / shift</dt><dd aria-hidden="true" /></div>
          <div><dt>Attendance and meals confirmed</dt><dd aria-hidden="true" /></div>
          <div><dt>Still open / who owns it / when</dt><dd aria-hidden="true" /></div>
          <div><dt>Incoming teacher’s first step</dt><dd aria-hidden="true" /></div>
        </dl>
        <p className={styles.note}>Keep the sheet in an approved staff-only location. Use your center’s secure records for names, medical details, pickup changes, or incidents.</p>
      </section>
      <section className={styles.screenOnly} aria-labelledby="example-heading">
        <h2 id="example-heading">Example: lunch coverage in Sunshine Classroom</h2>
        <p><strong>Done:</strong> Room count matches the attendance record. <strong>Open:</strong> The incoming teacher confirms lunch participation before cleanup. <strong>First step:</strong> Open the classroom checklist and check the lunch entry.</p>
        <p>Want to see how that works without using a real roster? <Link href={demo} className="underline">See a ReJoyce classroom workflow</Link>.</p>
      </section>
    </main>
  )
}
