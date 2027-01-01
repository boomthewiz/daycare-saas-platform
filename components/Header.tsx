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
  return <header className={`${styles.header} ${styles.topbar} relative z-20 min-h-16 border-b`}>
    <div className={styles.brand}>
      {navigation}
      <Link href="/dashboard" className={`${styles.homeLink} flex min-h-11 items-center`}>
        <WorkspaceWordmark />
      </Link>
    </div>
    <BranchSelector />
    <div className={styles.actions}>
      <HandoffCenter />
      <AdminDailyChecklist fullName={fullName} />
    </div>
  </header>
}
