import type { Metadata } from "next"
import Link from "next/link"
import { publicSearchOrigin } from "@/lib/public-search"

const pageTitle = "ABA Session and Reviewed Report Examples | ReJoyce"
const pageDescription = "See fictional, read-only examples of an ABA session and its reviewed report. The ABA add-on is separate from the hands-on childcare demo."
const canonical = `${publicSearchOrigin}/demo/aba`

export const metadata: Metadata = {
  title: pageTitle,
  description: pageDescription,
  alternates: { canonical },
  openGraph: { title: pageTitle, description: pageDescription, url: canonical, siteName: "ReJoyce", type: "website" },
  twitter: { card: "summary", title: pageTitle, description: pageDescription },
}

export default function ABAExamples() {
  return (
    <main className="mx-auto min-h-screen max-w-4xl space-y-8 px-4 py-8 sm:px-8">
      <nav aria-label="Demo navigation">
        <Link href="/demo" className="rj-button rj-button-secondary rj-button-action rounded-full">Back to the ReJoyce walkthrough</Link>
      </nav>
      <header className="space-y-3">
        <p className="font-semibold">Separate ABA add-on preview</p>
        <h1 className="text-4xl font-bold">From ABA session to reviewed report</h1>
        <p>See how observations from a session can be organized for review. These read-only examples use fictional people and data. They’re separate from the hands-on daycare demo.</p>
      </header>
      <section aria-labelledby="sample-session" className="rj-card space-y-4 p-5 sm:p-6">
        <h2 id="sample-session" className="text-2xl font-bold">1. Example session</h2>
        <dl className="grid gap-4 sm:grid-cols-2">
          <div><dt className="font-semibold">Learner</dt><dd>Jordan Sample</dd></div>
          <div><dt className="font-semibold">Session</dt><dd>Tuesday, 10:00–10:30 a.m.</dd></div>
          <div><dt className="font-semibold">Practice activity</dt><dd>Requesting materials during a sorting game</dd></div>
          <div><dt className="font-semibold">Recorded observations</dt><dd>5 opportunities: 3 independent requests, 2 with a prompt</dd></div>
        </dl>
      </section>
      <section aria-labelledby="sample-report" className="rj-card space-y-4 p-5 sm:p-6">
        <h2 id="sample-report" className="text-2xl font-bold">2. Example reviewed report</h2>
        <dl className="space-y-4">
          <div><dt className="font-semibold">Session summary</dt><dd>Jordan independently requested materials in 3 of 5 recorded opportunities. A prompt was recorded in the other 2.</dd></div>
          <div><dt className="font-semibold">Review note</dt><dd>This is a summary of one fictional session, not a conclusion about progress over time.</dd></div>
        </dl>
      </section>
      <Link href="/demo" className="rj-button rj-button-secondary inline-flex">Back to the daycare walkthrough</Link>
    </main>
  )
}
