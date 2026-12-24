import { Suspense } from "react"
import MealsWorkspace from "@/components/MealsWorkspace"

export default function MealsPage() {
  return <Suspense fallback={<p>Loading meals…</p>}><MealsWorkspace /></Suspense>
}
