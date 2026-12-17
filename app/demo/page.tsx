import type { Metadata } from "next"
import Link from "next/link"
import ProductTours from "@/components/ProductTours"
import { isDemoEnvironment } from "@/lib/demo-environment"

export const metadata: Metadata = {
  title: "See ReJoyce in action | Product tours",
  description: "Explore real ReJoyce workflows for daily tasks, child roster imports, attendance and meals using fictional sample data.",
}

function StartFreeLink() {
  return <Link className="rj-button rj-button-primary inline-flex w-fit" href={isDemoEnvironment ? "https://www.rejoyceapp.com/onboarding-owner" : "/onboarding-owner"}>Start free with one classroom</Link>
}

export default function DemoPage() {
  return <main className="mx-auto min-h-screen max-w-6xl space-y-8 px-4 py-8 sm:px-8">
    <nav aria-label="Demo navigation" className="flex flex-wrap justify-between gap-4"><Link className="inline-flex min-h-11 items-center font-bold underline" href="/">{isDemoEnvironment ? "Demo welcome" : "ReJoyce home"}</Link><Link className="inline-flex min-h-11 items-center underline" href="/login">{isDemoEnvironment ? "Start a demo session" : "Sign in"}</Link></nav>
    <header className="max-w-3xl space-y-4"><p className="font-bold text-teal-800">See ReJoyce in action</p><h1 className="text-4xl font-bold">More time for the children.<br />Less time managing the details.</h1><p className="text-lg">Explore the real interface at your own pace, from importing a child list to reviewing everyday work.</p><div className="space-y-2"><StartFreeLink /><p className="text-sm text-slate-600">For childcare centers and schools. No credit card required.</p></div></header>
    <ProductTours />
    {!isDemoEnvironment && <p>Need a template for your team? <Link className="underline" href="/resources/daycare-shift-handoff-checklist">Get the free daycare shift handoff checklist</Link>.</p>}
    <section className="rj-card space-y-3 p-5 sm:p-6" aria-labelledby="demo-start-heading"><h2 id="demo-start-heading" className="text-xl font-bold">Ready to try it with your team?</h2><StartFreeLink /></section>
    <section className="rj-card space-y-3 p-5 sm:p-6" aria-labelledby="demo-aba-heading">
      <h2 id="demo-aba-heading" className="text-xl font-bold">Looking for the ABA workflow?</h2>
      <p>See a fictional ABA session and its reviewed report. These read-only examples are separate from the hands-on daycare demo.</p>
      <Link href="/demo/aba" className="rj-button rj-button-secondary inline-flex w-fit">See ABA examples</Link>
    </section>
    <p>Questions about your workflow? <a className="underline" href="mailto:support@rejoyceapp.com">Contact ReJoyce support</a>.</p>
  </main>
}
