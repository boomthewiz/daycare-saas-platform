"use client"

import { useRef, useState } from "react"
import { productTours, tourEmbedUrl, tourUrl, type ProductTour } from "@/lib/product-tours"

export default function ProductTours({ compact = false }: { compact?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState<ProductTour | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const close = () => { dialog.current?.close(); setSelected(null); trigger.current?.focus() }
  const contents = <>
    <p className="text-sm text-gray-600">Real ReJoyce screens with fictional sample data. Tours do not change your records. Available features depend on your plan and permissions.</p>
    <div className="grid gap-4 md:grid-cols-3">
      {productTours.map(tour => <article key={tour.key} className="rj-card space-y-3 p-4">
        <h3 className="text-lg font-bold">{tour.title}</h3><p>{tour.description}</p>
        <button type="button" className="rj-button rj-button-primary" onClick={event => {
          trigger.current = event.currentTarget; setSelected(tour); dialog.current?.showModal()
        }}>Watch: {tour.title}</button>
        <details><summary className="cursor-pointer underline">Read the steps</summary><ol className="mt-3 list-decimal space-y-2 pl-5">{tour.steps.map(step => <li key={step}>{step}</li>)}</ol></details>
        <a className="block text-sm underline" href={tourUrl(tour.id)} target="_blank" rel="noopener noreferrer">Open tour in a new tab</a>
      </article>)}
    </div>
  </>
  return <section aria-label="ReJoyce product tours" className="space-y-4">
    {compact ? <details className="rj-card p-4"><summary className="cursor-pointer font-bold">Product tours and quick guides</summary><div className="mt-4 space-y-4">{contents}</div></details> : contents}
    <dialog ref={dialog} aria-labelledby="product-tour-heading" onCancel={close} onClose={() => setSelected(null)} className="m-auto max-h-[94dvh] w-[96vw] max-w-6xl overflow-auto rounded-2xl bg-white p-3 text-gray-900 shadow-xl backdrop:bg-black/60 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 id="product-tour-heading" className="text-xl font-bold">{selected?.title}</h2><button type="button" autoFocus className="rj-button rj-button-secondary" onClick={close}>Close tour</button></div>
      {selected && <><iframe key={selected.id} src={tourEmbedUrl(selected.id)} title={`${selected.title} interactive tour`} referrerPolicy="no-referrer" allow="fullscreen" allowFullScreen className="h-[65dvh] min-h-80 w-full rounded-xl border sm:aspect-video sm:h-auto" /><p className="mt-3 text-sm">If the tour does not load, close it to read the steps or <a className="underline" href={tourUrl(selected.id)} target="_blank" rel="noopener noreferrer">open it in a new tab</a>. Loading a tour connects to Supademo.</p></>}
    </dialog>
  </section>
}
