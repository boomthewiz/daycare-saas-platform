"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import BranchSelector from "@/components/BranchSelector"
import HandoffCenter from "@/components/HandoffCenter"
import AdminDailyChecklist from "@/components/AdminDailyChecklist"
import { useWorkspaceName } from "@/components/WorkspaceIdentity"
import WorkspaceWordmark from "@/components/WorkspaceWordmark"
import styles from "./WorkspaceChrome.module.css"

export default function Header({ navigation }: { navigation: ReactNode }) {
  const fullName = useWorkspaceName()
  return <header className={`${styles.header} ${styles.topbar} relative z-20 flex min-h-16 w-full items-center gap-2 border-b px-2 py-2 sm:gap-4 sm:px-4`}>
    <div className={`${styles.brand} flex shrink-0 items-center gap-1 sm:gap-2`}>
      {navigation}
      <Link href="/dashboard" className={`${styles.homeLink} flex min-h-11 items-center`}>
        <WorkspaceWordmark />
      </Link>
    </div>
    <BranchSelector />
    <div className={`${styles.actions} ml-auto flex shrink-0 items-center justify-end gap-1 sm:gap-3`}>
      <HandoffCenter />
      <AdminDailyChecklist fullName={fullName} />
    </div>
  </header>
}
