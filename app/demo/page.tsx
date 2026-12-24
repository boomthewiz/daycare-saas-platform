import type { Metadata } from "next"
import Link from "next/link"
import { publicSearchOrigin } from "@/lib/public-search"
import ProductTours from "@/components/ProductTours"
import { isDemoEnvironment } from "@/lib/demo-environment"

const pageTitle = "Childcare Software Demo | ReJoyce App"
const pageDescription = "Take a guided tour of ReJoyce attendance, meals, daily tasks, and child roster imports using fictional data."
const canonical = `${publicSearchOrigin}/demo`

export const metadata: Metadata = {
  title: pageTitle,
  description: pageDescription,
  alternates: { canonical },
  openGraph: { title: pageTitle, description: pageDescription, url: canonical, siteName: "ReJoyce", type: "website", images: [{ url: `${publicSearchOrigin}/icon-512.png`, width: 512, height: 512, alt: "ReJoyce sun logo" }] },
  twitter: { card: "summary", title: pageTitle, description: pageDescription, images: [`${publicSearchOrigin}/icon-512.png`] },
}

function StartFreeLink() {
  return <Link className="rj-button rj-button-primary inline-flex w-fit" href={isDemoEnvironment ? "https://www.rejoyceapp.com/onboarding-owner" : "/onboarding-owner"}>Start free with one classroom</Link>
}

export default function DemoPage() {
  return <main className="mx-auto min-h-screen max-w-6xl space-y-8 px-4 py-8 sm:px-8">
    <nav aria-label="Demo navigation" className="flex flex-wrap justify-between gap-4"><Link className="inline-flex min-h-11 items-center font-bold underline" href="/">{isDemoEnvironment ? "Demo welcome" : "ReJoyce home"}</Link><Link className="inline-flex min-h-11 items-center underline" href="/login">{isDemoEnvironment ? "Start a demo session" : "Sign in"}</Link></nav>
    <header className="max-w-3xl space-y-4"><p className="font-bold text-teal-800">See ReJoyce in action</p><h1 className="text-4xl font-bold">More time for the children.<br />Less time managing the details.</h1><p className="text-lg">Explore the real interface at your own pace, from importing a child list to reviewing everyday work.</p><div className="space-y-2"><StartFreeLink /><p className="text-sm text-slate-600">For childcare centers and schools. No credit card required.</p></div></header>
    {!isDemoEnvironment && <section className="rj-card space-y-3 p-5 sm:p-6" aria-labelledby="demo-practice-heading">
      <h2 id="demo-practice-heading" className="text-xl font-bold">Try the real daycare workspace</h2>
      <p>Choose an owner, administrator or teacher and explore a private practice workspace with fictional classroom data. No signup or real child information is needed.</p>
      <a href="https://demo.rejoyceapp.com/" className="rj-button rj-button-secondary inline-flex w-fit">Try the daycare demo (no signup)</a>
    </section>}
    <ProductTours />
    {!isDemoEnvironment && <p>Need a template for your team? <Link className="underline" href="/resources/daycare-shift-handoff-checklist">Get the free daycare shift handoff checklist</Link>.</p>}
    <section className="rj-card space-y-3 p-5 sm:p-6" aria-labelledby="demo-start-heading"><h2 id="demo-start-heading" className="text-xl font-bold">Ready to try it with your team?</h2><StartFreeLink /></section>
    <section className="rj-card space-y-3 p-5 sm:p-6" aria-labelledby="demo-aba-heading">
      <h2 id="demo-aba-heading" className="text-xl font-bold">Looking for the ABA workflow?</h2>
      <p>See a fictional ABA session and its reviewed report. These read-only examples are separate from the hands-on daycare demo.</p>
      <Link href="/demo/aba" className="rj-button rj-button-secondary inline-flex w-fit">See ABA examples</Link>
    </section>
    {!isDemoEnvironment && <p><Link className="underline" href="/product">Explore ReJoyce features and the free plan</Link></p>}
    <p>Questions about your workflow? <a className="underline" href="mailto:support@rejoyceapp.com">Contact ReJoyce support</a>.</p>
  </main>
}
