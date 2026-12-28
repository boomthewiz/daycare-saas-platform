"use client"

export default function ResourcePrintButton() {
  return <button type="button" className="rj-button rj-button-secondary rj-button-action rounded-full" onClick={() => window.print()}>Print or save PDF</button>
}
