"use client"

import { useEffect, useState } from "react"
import styles from "./WorkspaceSunrise.module.css"

export default function WorkspaceSunrise({ ready = false }: { ready?: boolean }) {
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    if (ready) return
    const timer = window.setTimeout(() => setSlow(true), 3500)
    return () => window.clearTimeout(timer)
  }, [ready])

  return (
    <div className={styles.screen} data-ready={ready} aria-hidden={ready}>
      <div className={styles.mark}>
        <svg viewBox="130 190 995 820" aria-hidden="true">
          <g fill="none" strokeLinecap="round" strokeWidth="96">
            <path className={styles.ray} stroke="#6de4a0" d="M198 542l117 70" />
            <path className={styles.ray} stroke="#a58af9" d="M373 346l67 108" />
            <path className={styles.ray} stroke="#6de4a0" d="M627 258v138" />
            <path className={styles.ray} stroke="#a58af9" d="M879 346l-67 108" />
            <path className={styles.ray} stroke="#6de4a0" d="M1053 540l-112 73" />
          </g>
          <svg x="130" y="480" width="995" height="253" viewBox="130 480 995 253" overflow="hidden">
            <path className={styles.sun} fill="#6de4a0" d="M401 702C421 589 518 502 627 502s205 87 225 197q4 18-17 15-207-52-419 5-18 2-15-17Z" />
          </svg>
          <path fill="#6bcdd5" d="M200 909C282 808 497 728 653 739c169 1 345 67 401 144q4 8-5 3c-231-130-571-90-783 89-42 38-105-3-66-66Z" />
        </svg>
      </div>
      <p role="status">{slow ? "Still opening your workspace…" : "Opening your workspace…"}</p>
    </div>
  )
}
