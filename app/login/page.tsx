import type { Metadata } from "next"
import AccountLogin from "@/components/AccountLogin"
import DemoGuestLogin from "@/components/DemoGuestLogin"
import { isDemoEnvironment } from "@/lib/demo-environment"

export function generateMetadata(): Metadata {
  return isDemoEnvironment ? { title: "Welcome to the ReJoyce Demo" } : {}
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ mode?: string | string[] }> }) {
  if (!isDemoEnvironment) return <AccountLogin />
  const { mode } = await searchParams
  return mode === "staff" ? <AccountLogin demoStaff /> : <DemoGuestLogin />
}
