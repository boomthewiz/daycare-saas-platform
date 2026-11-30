import type { Metadata } from "next"
import Link from "next/link"
import ProductTours from "@/components/ProductTours"

export const metadata: Metadata = {
  title: "See ReJoyce in action | Product tours",
  description: "Explore real ReJoyce workflows for daily tasks, child roster imports, attendance and meals using fictional sample data.",
}

export default function DemoPage() {
  return <main className="mx-auto min-h-screen max-w-6xl space-y-8 px-4 py-8 sm:px-8">
    <nav aria-label="Demo navigation" className="flex flex-wrap justify-between gap-4"><Link className="font-bold underline" href="/">ReJoyce home</Link><Link className="underline" href="/login">Sign in</Link></nav>
    <header className="max-w-3xl space-y-4"><p className="font-bold text-teal-800">See ReJoyce in action</p><h1 className="text-4xl font-bold">More time for the children.<br />Less time managing the details.</h1><p className="text-lg">Explore the real interface at your own pace, from importing a child list to reviewing everyday work.</p></header>
    <ProductTours />
    <p>Questions about your workflow? <a className="underline" href="mailto:support@rejoyceapp.com">Contact ReJoyce support</a>.</p>
  </main>
}
