import { Suspense } from "react"
import TasksWorkspace from "@/components/TasksWorkspace"
export default function TasksPage(){return <Suspense fallback={<p>Loading tasks…</p>}><TasksWorkspace /></Suspense>}
