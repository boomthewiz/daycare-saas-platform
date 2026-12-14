"use client"

import { Suspense, useEffect, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { getPinStatus } from "@/lib/pin-status"
import WorkspaceNavigation from "@/components/WorkspaceNavigation"
import { BranchProvider } from "@/components/BranchProvider"
import { SubscriptionWriteProvider } from "@/components/SubscriptionWriteControls"
import SchedulingTimezoneProvider from "@/components/SchedulingTimezoneProvider"
import ServiceModelProvider from "@/components/ServiceModelProvider"
import WorkspaceSunrise from "@/components/WorkspaceSunrise"
import PortalProvider, { usePortal } from "@/components/PortalProvider"
import { WorkspaceIdentityProvider, useWorkspaceIdentity } from "@/components/WorkspaceIdentity"
import WorkspaceDeepFocus from "@/components/WorkspaceDeepFocus"
import EffectiveCapabilitiesProvider, { useEffectiveCapabilities } from "@/components/EffectiveCapabilitiesProvider"

export default function WorkspaceLayout({
  children,
  stickySidebar = false,
}: {
  stickySidebar?: boolean
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()

  const [loading, setLoading] = useState(true)
  const [accountError, setAccountError] = useState<string | null>(null)

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const status = await getPinStatus()
        if (!status) {
          router.replace("/login")
          return
        }
        if (!status.hasPin || status.resetRequired) {
          router.replace("/set-pin")
          return
        }
        setLoading(false)
      } catch (error) {
        setAccountError(error instanceof Error ? error.message : "Unable to check your account.")
      }
    }

    checkAuth()
  }, [router])

  if (accountError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-gray-50 p-6">
        <p role="alert">{accountError}</p>
        <button onClick={() => window.location.reload()}>Try again</button>
        <a href="/login">Return to sign in</a>
      </div>
    )
  }

  if (loading) return <WorkspaceSunrise />

  return (
    <EffectiveCapabilitiesProvider><ServiceModelProvider><SchedulingTimezoneProvider><PortalProvider><BranchProvider><SubscriptionWriteProvider><WorkspaceIdentityProvider>
    <WorkspaceStartup>
    <div className="min-h-screen flex flex-col bg-gray-50">
      <WorkspaceNavigation sticky={stickySidebar}>
        <main data-workspace-content data-workspace-route={pathname} className="min-w-0 flex-1 p-3 sm:p-6">
          <Suspense fallback={null}><WorkspaceDeepFocus /></Suspense>
          {children}
        </main>
      </WorkspaceNavigation>
    </div>
    </WorkspaceStartup>
    </WorkspaceIdentityProvider></SubscriptionWriteProvider></BranchProvider></PortalProvider></SchedulingTimezoneProvider></ServiceModelProvider></EffectiveCapabilitiesProvider>
  )
}

function WorkspaceStartup({ children }: { children: React.ReactNode }) {
  const { data, loading } = useEffectiveCapabilities()
  const { appearanceReady } = usePortal()
  const { profile } = useWorkspaceIdentity()
  const ready = data ? appearanceReady && profile !== null : !loading

  return (
    <>
      <WorkspaceSunrise ready={ready} />
      <div data-workspace-startup inert={!ready} aria-busy={!ready} className={ready ? undefined : "invisible"}>{children}</div>
    </>
  )
}
