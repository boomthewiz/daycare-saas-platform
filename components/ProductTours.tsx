"use client"

import { useEffect, useRef, useState } from "react"
import { productTours, tourEmbedUrl, tourUrl, type ProductTour } from "@/lib/product-tours"
import styles from "./ProductTours.module.css"

export default function ProductTours({ compact = false }: { compact?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState<ProductTour | null>(null)
  const [guide, setGuide] = useState(false)
  const trigger = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!selected) return
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = previous }
  }, [selected])
  const close = () => { dialog.current?.close(); setSelected(null); trigger.current?.focus() }
  const contents = <>
    <p className="text-sm text-gray-600">Real ReJoyce screens with fictional sample data. Tours do not change your records. Available features depend on your plan and permissions.</p>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {productTours.map(tour => <article key={tour.key} className="rj-card flex flex-col gap-3 p-4">
        <h3 className="text-lg font-bold">{tour.title}</h3><p>{tour.description}</p>
        <button type="button" className="rj-button rj-button-primary mt-auto self-start" onClick={event => {
          trigger.current = event.currentTarget; setGuide(false); setSelected(tour); dialog.current?.showModal()
        }}>Watch: {tour.title}</button>
        <details><summary className="cursor-pointer underline">Read the steps</summary><ol className="mt-3 list-decimal space-y-2 pl-5">{tour.steps.map(step => <li key={step}>{step}</li>)}</ol></details>
        <a className="block text-sm underline" href={tourUrl(tour.id)} target="_blank" rel="noopener noreferrer">Open tour in a new tab</a>
      </article>)}
    </div>
  </>
  return <section aria-label="ReJoyce product tours" className="space-y-4">
    {compact ? <details className="rj-card p-4"><summary className="cursor-pointer font-bold">Product tours and quick guides</summary><div className="mt-4 space-y-4">{contents}</div></details> : contents}
    <dialog ref={dialog} aria-labelledby="product-tour-heading" onCancel={close} onClose={() => setSelected(null)} className={styles.dialog}>
      <header className={styles.header}><h2 id="product-tour-heading" className="min-w-0 text-lg font-bold">{selected?.title}</h2><button type="button" autoFocus className="rj-button rj-button-secondary shrink-0" onClick={close}>Close</button></header>
      {selected && <>
        <div className={styles.content}>
          <iframe hidden={guide} key={selected.id} src={tourEmbedUrl(selected.id)} title={`${selected.title} interactive tour`} referrerPolicy="no-referrer" allow="fullscreen" allowFullScreen className={styles.frame} />
          <section hidden={!guide} aria-label={`${selected.title} written guide`} className={styles.guide}>
            <h3 className="text-xl font-bold">{selected.title}: written guide</h3>
            <p className="mt-3">{selected.description}</p>
            <ol className="mt-5 list-decimal space-y-4 pl-6">{selected.steps.map(step => <li key={step}>{step}</li>)}</ol>
            <p className="mt-5 text-sm">Tours use fictional data. Features depend on your plan and permissions.</p>
          </section>
        </div>
        <footer className={styles.footer}>
          <p className="w-full pt-2 text-slate-600">Tour not loading? Try the written guide or open it in a new tab.</p>
          <button type="button" className="min-h-11 underline" aria-pressed={guide} onClick={() => setGuide(!guide)}>{guide ? "Back to tour" : "Read guide"}</button>
          <a className="flex min-h-11 items-center underline" href={tourUrl(selected.id)} target="_blank" rel="noopener noreferrer">Open full tour<span className="sr-only"> on Supademo in a new tab</span></a>
        </footer>
      </>}
    </dialog>
  </section>
}
