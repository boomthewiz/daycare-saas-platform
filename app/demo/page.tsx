import type { Metadata } from "next"
import Link from "next/link"
import { publicSearchOrigin } from "@/lib/public-search"
import ProductTours from "@/components/ProductTours"
import HandoffWalkthrough from "@/components/HandoffWalkthrough"
import { isDemoEnvironment } from "@/lib/demo-environment"
import styles from "./demo-page.module.css"

const pageTitle = "Childcare Software Demo | ReJoyce App"
const pageDescription = "Take a guided tour of ReJoyce attendance, meals, daily tasks, classroom handoffs, operational reports, and child roster imports using fictional data."
const canonical = `${publicSearchOrigin}/demo`

export const metadata: Metadata = {
  title: pageTitle,
  description: pageDescription,
  alternates: { canonical },
  openGraph: { title: pageTitle, description: pageDescription, url: canonical, siteName: "ReJoyce", type: "website", images: [{ url: `${publicSearchOrigin}/icon-512.png`, width: 512, height: 512, alt: "ReJoyce sun logo" }] },
  twitter: { card: "summary", title: pageTitle, description: pageDescription, images: [`${publicSearchOrigin}/icon-512.png`] },
}

function StartFreeLink() {
  return <Link className={styles.primary} href={isDemoEnvironment ? "https://www.rejoyceapp.com/onboarding-owner" : "/onboarding-owner"}>Start free with one classroom</Link>
}

export default function DemoPage() {
  return <main className={styles.page}>
    <div className={styles.content}>
      <nav aria-label="Demo navigation" className="flex flex-wrap justify-between gap-4"><Link className="rj-button rj-button-secondary rj-button-action rounded-full" href="/">{isDemoEnvironment ? "Demo welcome" : "ReJoyce home"}</Link><Link className="rj-button rj-button-secondary rj-button-action rounded-full" href="/login">{isDemoEnvironment ? "Start a demo session" : "Sign in"}</Link></nav>
      <header className={styles.hero}>
        <p className={styles.eyebrow}>See ReJoyce in action</p>
        <h1>More time for the children.<br /><span>Less time managing the details.</span></h1>
        <p className={styles.lede}>{isDemoEnvironment ? "Explore daily work at your own pace, from importing a child list to reviewing everyday work." : "Explore daily work from the director’s dashboard to the classroom and the next shift. See the illustrated example below, then try the real interface with fictional data."}</p>
        <div className={styles.heroActions}>
          {!isDemoEnvironment && <a href="https://demo.rejoyceapp.com/" className={styles.primary}>Try the daycare demo (no signup)</a>}
          {!isDemoEnvironment
            ? <Link className={styles.secondary} href="/onboarding-owner">Start free with one classroom</Link>
            : <StartFreeLink />}
        </div>
        {!isDemoEnvironment && <p className={styles.fine}>Choose an owner, administrator or teacher in a private fictional practice workspace. No real child information or account signup needed.</p>}
        <p className={styles.fine}>For childcare centers and schools. Free classroom plan · No credit card required.</p>
      </header>
      {!isDemoEnvironment && <HandoffWalkthrough />}
      <section aria-labelledby="real-tours-heading" className={styles.toursHeader}>
        <h2 id="real-tours-heading">Explore more of the real workspace</h2>
        <p>Walk through useful everyday features at your own pace using the real ReJoyce interface and fictional records.</p>
      </section>
      <ProductTours />
      {!isDemoEnvironment && <p>Need a template for your team? <Link className="underline" href="/resources/daycare-shift-handoff-checklist">Get the free daycare shift handoff checklist</Link>, or <Link className="underline" href="/resources">browse free director resources</Link>.</p>}
      <section className="rj-card space-y-3 p-5 sm:p-6" aria-labelledby="demo-start-heading"><h2 id="demo-start-heading" className="text-xl font-bold">Ready to try it with your team?</h2><StartFreeLink /></section>
      <section className="rj-card space-y-3 p-5 sm:p-6" aria-labelledby="demo-aba-heading">
        <h2 id="demo-aba-heading" className="text-xl font-bold">Looking for the ABA workflow?</h2>
        <p>See a fictional ABA session and its reviewed report. These read-only examples are separate from the hands-on daycare demo.</p>
        <Link href="/demo/aba" className={styles.secondary}>See ABA examples</Link>
      </section>
      {!isDemoEnvironment && <p><Link className="rj-button rj-button-secondary rj-button-action rounded-full" href="/product">Explore ReJoyce features and the free plan</Link></p>}
      <p>Questions about your workflow? <a className="underline" href="mailto:support@rejoyceapp.com">Contact ReJoyce support</a>.</p>
    </div>
  </main>
}
