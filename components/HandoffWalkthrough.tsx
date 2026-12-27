"use client"

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react"
import styles from "./HandoffWalkthrough.module.css"

const steps = [
  { role: "Director", title: "Assign the work", description: "The director assigns a lunch participation task to Jamie in Sunshine Classroom. Jamie can see it in their assigned work." },
  { role: "Outgoing teacher", title: "Complete, then hand off", description: "Jamie completes the lunch task. ReJoyce records who completed it and when. Jamie separately sends a classroom review cue to Alex." },
  { role: "Incoming teacher", title: "Review the handoff", description: "Alex receives a handoff alert, opens the review cue and can acknowledge receipt. That acknowledgment does not complete any work." },
  { role: "Director review", title: "Close the loop with reporting", description: "The director reviews whether Alex acknowledged the handoff, then runs authorized current roster, staff or schedule reports. Attendance and meal exports remain separate source records." },
]

const subscribe = () => () => {}
const clientSnapshot = () => true
const serverSnapshot = () => false

export default function HandoffWalkthrough() {
  const titleId = useId(), trackId = useId()
  const track = useRef<HTMLDivElement>(null)
  const activeRef = useRef(0)
  const [active, setActive] = useState(0)
  const [acknowledged, setAcknowledged] = useState(false)
  const interactive = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot)

  // Keep the selected user's phone aligned after rotation or resizing.
  useEffect(() => {
    const element = track.current
    if (!element) return
    let width = element.clientWidth
    const observer = new ResizeObserver(() => {
      const nextWidth = element.clientWidth
      // A sample acknowledgment changes content height, not phone width.
      // Do not interrupt a replay scroll just because that content reflows.
      if (nextWidth === width) return
      width = nextWidth
      element.scrollLeft = activeRef.current * nextWidth
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  function go(index: number) {
    const element = track.current
    if (!element || index < 0 || index >= steps.length) return
    element.scrollTo({
      left: element.clientWidth * index,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    })
  }

  function synced() {
    const element = track.current
    if (!element || !element.clientWidth) return
    const index = Math.min(steps.length - 1, Math.max(0, Math.round(element.scrollLeft / element.clientWidth)))
    if (index === activeRef.current) return
    activeRef.current = index
    setActive(index)
  }

  function replay() {
    setAcknowledged(false)
    go(0)
  }

  return <section id="classroom-handoff-walkthrough" className={styles.walkthrough} aria-labelledby={titleId} data-handoff-walkthrough>
    <header className={styles.storyHeader}>
      <div>
        <p className={styles.eyebrow}>A shift in Sunshine Classroom</p>
        <h2 id={titleId}>From one staff member to the next</h2>
        <p>Follow one fictional classroom example across four phones. Swipe or use the arrows to move through it.</p>
      </div>
      <span className={styles.sample}>Illustrated demo · fictional data</span>
    </header>

    <div className={styles.controls} hidden={!interactive}>
      <p className={styles.progress} aria-live="polite" aria-atomic="true">Step {active + 1} of {steps.length} · {steps[active].role}</p>
      <div className={styles.navigation}>
        <button type="button" aria-controls={trackId} aria-label="Previous step" aria-disabled={active === 0}
          className={styles.navButton} onClick={() => go(activeRef.current - 1)}>← <span>Back</span></button>
        <button type="button" aria-controls={trackId} aria-label="Replay walkthrough" className={styles.replay} onClick={replay}>Replay</button>
        <button type="button" aria-controls={trackId} aria-label="Next step" aria-disabled={active === steps.length - 1}
          className={`${styles.navButton} ${styles.primary}`} onClick={() => go(activeRef.current + 1)}><span>Next</span> →</button>
      </div>
    </div>

    <div className={styles.track} ref={track} id={trackId} role="region" aria-label="Classroom handoff phone walkthrough"
      tabIndex={0} onScroll={synced} onKeyDown={event => {
        if (event.target !== event.currentTarget) return
        const target = event.key === "ArrowRight" ? activeRef.current + 1 : event.key === "ArrowLeft" ? activeRef.current - 1 :
          event.key === "Home" ? 0 : event.key === "End" ? steps.length - 1 : undefined
        if (target === undefined) return
        event.preventDefault()
        go(target)
      }}>
      {steps.map((step, index) => <article key={step.role} className={styles.slide} data-active={active === index ? "true" : "false"}>
        <div className={styles.storyCopy}>
          <div className={styles.role}><span>{index + 1}</span>{step.role}</div>
          <h3>{step.title}</h3>
          <p>{step.description}</p>
          {index === 0 && <p className={styles.tip}>The task belongs to the assigned teacher, not every person in the classroom.</p>}
          {index === 1 && <p className={styles.tip}>A handoff shares a review cue; it does not change the completed task.</p>}
          {index === 2 && <p className={styles.tip}>Dismissed alerts remain in Classroom handoffs until the receipt is acknowledged.</p>}
          {index === 3 && <p className={styles.tip}>Handoff receipts are separate from reports. Reports and exports are permission checked; a schedule report is not attendance or compliance proof.</p>}
        </div>

        <div className={styles.phone} role="group" aria-label={`${step.role} sample phone`}>
          <div className={styles.phoneChrome} aria-hidden="true"><span>{["11:30", "11:42", "11:52", "12:00"][index]}</span><span className={styles.notch} /><span>● ◔ ▰</span></div>
          <div className={styles.phoneBrand}>
            <strong>ReJoyce</strong><span className={styles.identity}>{index === 0 || index === 3 ? "Director" : index === 1 ? "Jamie" : "Alex"}</span>
          </div>
          {index === 0 && <div className={styles.screen}>
            <p className={styles.screenEyebrow}>Tasks</p>
            <h4>Organization tasks</h4>
            <div className={styles.miniCard}>
              <div className={styles.row}><span className={styles.pending}>Pending</span><span className={styles.muted}>Today, noon</span></div>
              <strong>Confirm lunch participation</strong>
              <p>Sunshine Classroom</p>
              <div className={styles.field}>
                <span>Task assignee</span>
                <strong>Jamie Example</strong>
              </div>
              <p className={styles.receipt}>✓ Assignment saved</p>
            </div>
            <p className={styles.phoneNote}>Assigned staff see their own work in Tasks.</p>
          </div>}
          {index === 1 && <div className={styles.screen}>
            <p className={styles.screenEyebrow}>Tasks</p>
            <h4>My assigned tasks</h4>
            <div className={styles.miniCard}>
              <div className={styles.row}><span className={styles.done}>✓ Completed</span><span className={styles.muted}>11:42 AM</span></div>
              <strong>Confirm lunch participation</strong>
              <p>Completed by Jamie Example</p>
            </div>
            <div className={styles.miniCard}>
              <p className={styles.screenEyebrow}>Classroom handoffs</p>
              <strong>Send a classroom handoff</strong>
              <dl className={styles.fields}>
                <div><dt>Classroom</dt><dd>Sunshine Classroom</dd></div>
                <div><dt>Incoming staff</dt><dd>Alex Example</dd></div>
              </dl>
              <p>✓ Review outstanding tasks</p>
              <p className={styles.receipt}>Handoff sent · awaiting receipt</p>
            </div>
          </div>}
          {index === 2 && <div className={styles.screen}>
            <p className={styles.screenEyebrow}>Updates</p>
            <h4>Classroom handoffs</h4>
            {!acknowledged && <div className={styles.notification} data-sample-alert>
              <span className={styles.alertIcon} aria-hidden="true">●</span>
              <div><strong>A classroom handoff is waiting for you.</strong><p>Review it now or reopen from the bell.</p></div>
            </div>}
            <div className={styles.miniCard}>
              <div className={styles.row}><span className={acknowledged ? styles.done : styles.review}>{acknowledged ? "Acknowledged" : "Awaiting acknowledgment"}</span></div>
              <strong>Sunshine Classroom</strong>
              <p>Jamie Example → Alex Example</p>
              <strong className={styles.followup}>Review outstanding tasks</strong>
              <p>Review your assigned work with the outgoing staff member.</p>
              {interactive && <button type="button" className={styles.acknowledge} aria-label={acknowledged ? "Receipt acknowledged (sample)" : "Acknowledge receipt (sample)"}
                aria-disabled={acknowledged} tabIndex={active === 2 ? 0 : -1} onClick={() => { if (!acknowledged) setAcknowledged(true) }}>{acknowledged ? "Receipt acknowledged" : "Acknowledge receipt"}</button>}
              {acknowledged && <p className={styles.receipt} role="status">Receipt acknowledged — sample only.</p>}
              <p className={styles.phoneNote}>Acknowledgment records receipt only, not completion.</p>
            </div>
          </div>}
          {index === 3 && <div className={styles.screen}>
            <p className={styles.screenEyebrow}>Classroom handoffs</p>
            <h4>Recent handoffs</h4>
            <div className={styles.miniCard}>
              <div className={styles.row}><span className={acknowledged ? styles.done : styles.review} data-director-receipt>{acknowledged ? "Acknowledged 11:52 AM" : "Awaiting acknowledgment"}</span></div>
              <strong>Sunshine Classroom</strong>
              <p>Jamie Example → Alex Example</p>
              <p>Review outstanding tasks · Receipt only</p>
            </div>
            <div className={styles.miniCard}>
              <p className={styles.screenEyebrow}>Reports · D3</p>
              <strong>Schedule and activity overview</strong>
              <p>Scheduled activity, not attendance</p>
              <div className={styles.field}>
                <span>Example report row</span>
                <strong>Avery Example · Garden walk</strong>
                <span>Recorded status: completed · Scheduled 9:00–9:30 AM</span>
              </div>
              <p className={styles.reportExport}>Export this page as CSV</p>
              <p className={styles.phoneNote}>Up to 100 authorized records per page.</p>
            </div>
          </div>}
          <span className={styles.phoneHome} aria-hidden="true" />
        </div>
      </article>)}
    </div>

    <details className={styles.written}>
      <summary>Read the four steps</summary>
      <ol>{steps.map(step => <li key={step.role}><strong>{step.role}: {step.title}.</strong> {step.description}</li>)}</ol>
    </details>
    <p className={styles.disclaimer}>This illustrated walkthrough is not a live workspace. All names and records are fictional; actions here do not change data, transfer assignments or submit reports.</p>
  </section>
}
