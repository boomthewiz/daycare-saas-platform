"use client"

export default function PrintChecklistButton() {
  return <button type="button" className="rj-button rj-button-secondary mb-2" onClick={() => window.print()}>Print or save checklist</button>
}
