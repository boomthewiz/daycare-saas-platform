"use client"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { usePortal } from "@/components/PortalProvider"

const sections = [
  ["/setup", "Setup home"],
  ["/setup/preferences", "Business, branches & sessions"],
  ["/setup/appearance", "Appearance & vocabulary"],
  ["/setup/roles", "Roles & permissions"],
  ["/setup/care-teams", "Teams, groups & classes"],
] as const

export default function SetupLayout({ children }: { children: React.ReactNode }) {
  const { t } = usePortal()
  const pathname = usePathname()
  return <div className="mx-auto max-w-7xl space-y-4">
    <nav aria-label="Setup navigation" className="rj-card flex flex-wrap gap-1 p-2 text-sm font-semibold">
      {sections.map(([href, label]) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname === href ? "page" : undefined}
          className="flex min-h-11 min-w-0 items-center rounded-xl px-3 hover:bg-[var(--rj-lavender-50)] focus-visible:outline-2 aria-[current=page]:bg-[var(--rj-teal-100)]"
        >
          {t(label)}
        </Link>
      ))}
    </nav>{children}
  </div>
}
