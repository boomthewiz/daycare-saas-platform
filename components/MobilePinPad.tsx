"use client"

import { Delete } from "lucide-react"

const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"] as const
const keyStyle = "min-h-11 touch-manipulation rounded-2xl bg-teal-50 text-xl font-semibold tabular-nums text-teal-950 hover:bg-teal-100 active:bg-teal-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800 aria-disabled:opacity-50"

export default function MobilePinPad({ entered, busy, dial }: {
  entered: number
  busy: boolean
  dial: (key: string) => void
}) {
  return <fieldset className="m-0 min-w-0 border-0 p-0"
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key === "Backspace" || /^[0-9]$/.test(event.key)) {
        event.preventDefault()
        if (!event.repeat) dial(event.key === "Backspace" ? "delete" : event.key)
      }
    }}>
    <legend className="sr-only">Four-digit PIN keypad</legend>
    <p className="text-sm text-slate-600">Enter your four-digit PIN to continue.</p>
    <div className="mt-3 flex justify-center gap-3" aria-hidden="true">
      {[0, 1, 2, 3].map(index => <span key={index} className={`size-3.5 rounded-full border-2 ${index < entered ? "border-teal-700 bg-teal-700" : "border-slate-400"}`} />)}
    </div>
    <p className="mt-2 h-5 text-xs font-medium text-slate-600" role="status" aria-atomic="true">{busy ? "Checking…" : entered ? `${entered} of 4 digits entered` : ""}</p>
    <div className="mx-auto mt-2 grid max-w-64 grid-cols-3 gap-2">
      {digits.map(digit => <button key={digit} type="button" aria-disabled={busy} onClick={() => dial(digit)}
        className={`${keyStyle} ${digit === "0" ? "col-start-2" : ""}`}>{digit}</button>)}
      <button type="button" aria-label="Delete last digit" aria-disabled={busy || entered === 0}
        onClick={() => { if (entered > 0) dial("delete") }}
        className={`${keyStyle} grid place-items-center bg-slate-100 hover:bg-slate-200`}>
        <Delete size={21} aria-hidden="true" />
      </button>
    </div>
  </fieldset>
}
