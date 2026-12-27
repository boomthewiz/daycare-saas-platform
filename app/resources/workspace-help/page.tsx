import type { Metadata } from "next"
import Link from "next/link"
import { workspaceHelpArticles } from "@/lib/workspace-help"
import { isDemoEnvironment } from "@/lib/demo-environment"

export const metadata: Metadata = {
  title: "Workspace help | ReJoyce",
  description: "Step-by-step reference for setting up and using ReJoyce workspaces.",
  robots: { index: false, follow: false },
}

export default function WorkspaceHelp() {
  const home = isDemoEnvironment ? "https://www.rejoyceapp.com/" : "/"
  return <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-8 sm:py-10">
    <nav aria-label="ReJoyce"><Link href={home} className="rj-button rj-button-secondary rj-button-action rounded-full">ReJoyce home</Link></nav>
    <header className="rj-workspace-banner space-y-2">
      <h1 className="rj-heading-1">Workspace help</h1>
      <p>Use these reference steps alongside your own workspace. Available actions depend on your plan and account permissions. No sign-in or real records are needed to read this guide.</p>
    </header>
    <nav aria-label="Help topics" className="rj-card space-y-2 p-4">
      <h2 className="rj-heading-3">Jump to a guide</h2>
      <ul className="grid gap-2 sm:grid-cols-2">{workspaceHelpArticles.map(article => <li key={article.id}><a className="rj-button rj-button-secondary rj-button-action rounded-full w-full" href={"#"+article.id}>{article.title}</a></li>)}</ul>
    </nav>
    {workspaceHelpArticles.map(article => <article key={article.id} id={article.id} aria-labelledby={article.id+"-title"} className="rj-card space-y-4 p-5 scroll-mt-4">
      <h2 id={article.id+"-title"} className="rj-heading-2">{article.title}</h2>
      <ol className="list-decimal space-y-3 pl-5">{article.steps.map(step => <li key={step}>{step}</li>)}</ol>
      {"visual" in article && <Link href={article.visual.href} className="rj-button rj-button-secondary rj-button-action rounded-full">{article.visual.label}</Link>}
    </article>)}
    <p>For the daily classroom workflows, see <Link href="/demo#tour-daily" className="underline">the checklist visual</Link>, <Link href="/demo#tour-care" className="underline">the attendance and meal visual</Link>, or <Link href={isDemoEnvironment ? "https://www.rejoyceapp.com/demo#classroom-handoff-walkthrough" : "/demo#classroom-handoff-walkthrough"} className="underline">the classroom handoff example</Link>. These use fictional records.</p>
  </main>
}
