"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import BranchSelector from "@/components/BranchSelector"
import AdminDailyChecklist from "@/components/AdminDailyChecklist"
import { useWorkspaceName } from "@/components/WorkspaceIdentity"

export default function Header({ navigation }: { navigation: ReactNode }) {
  const fullName = useWorkspaceName()
  return <header className="relative z-20 flex min-h-16 w-full items-center gap-2 border-b border-gray-200 bg-white px-2 py-2 sm:gap-4 sm:px-4">
    <div className="flex shrink-0 items-center gap-1 sm:gap-2">
      {navigation}
      <Link href="/dashboard" className="flex min-h-11 items-center text-lg font-bold text-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2">
        ReJoyce
      </Link>
    </div>
    <BranchSelector />
    <div className="ml-auto flex shrink-0 items-center justify-end gap-1 sm:gap-3">
      <AdminDailyChecklist fullName={fullName} />
    </div>
  </header>
}
