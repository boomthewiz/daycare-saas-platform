import { Suspense } from "react"
import AttendanceWorkspace from "@/components/AttendanceWorkspace"

export default function AttendancePage() {
  return <Suspense fallback={<p>Loading attendance…</p>}><AttendanceWorkspace /></Suspense>
}
