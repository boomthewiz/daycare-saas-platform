import {
  LayoutDashboard,
  Settings2,
  CalendarDays,
  Users,
  Inbox,
  CreditCard,
  BarChart3,
  UserRound,
  ListChecks,
  ClipboardCheck,
  Utensils,
} from "lucide-react"

import type { CapabilityKey } from "@/lib/effective-capabilities"

export type NavigationItem = {
  name: string
  href: string
  icon: typeof LayoutDashboard
  permission: CapabilityKey | null
  clinicalOnly?: true
  waitForContent?: true
}

export const navigationItems: NavigationItem[] = [
  { name: "Classes", href: "/classes", icon: Users, permission: "clients" },
  { name: "Attendance", href: "/attendance", icon: ClipboardCheck, permission: "attendance", waitForContent: true },
  { name: "Meals", href: "/meals", icon: Utensils, permission: "meals" },
  {
    name: "Home",
    href: "/dashboard",
    icon: LayoutDashboard,
    permission: null,
    waitForContent: true,
  },

  /*
   * Frontline users can see their own sessions.
   * Administrative users with can_manage_sessions will
   * also receive the administrative Sessions link below.
   */
  {
    name: "My Sessions",
    href: "/my-sessions",
    icon: CalendarDays,
    permission: null,
    waitForContent: true,
  },

  {
    name: "Tasks",
    href: "/tasks",
    icon: ListChecks,
    permission: null,
    waitForContent: true,
  },

  {
    name: "Calendar",
    href: "/schedule",
    icon: CalendarDays,
    permission: null,
  },
  { name: "Staff schedules", href: "/schedule/staff", icon: Users, permission: "sessions" },
  { name: "Classes & activities", href: "/schedule/activities", icon: ListChecks, permission: "sessions" },
  { name: "ABA sessions", href: "/schedule/aba", icon: ClipboardCheck, permission: "sessions", clinicalOnly: true },

  {
    name: "Setup",
    href: "/setup",
    icon: Settings2,
    permission: null,
  },

  {
    name: "People",
    href: "/team-management",
    icon: Users,
    permission: "people",
  },

  {
    name: "Access Requests",
    href: "/access-requests",
    icon: Inbox,
    permission: "accessRequests",
  },

  {
    name: "Reviews",
    href: "/reviews",
    icon: ClipboardCheck,
    permission: "reviews",
    clinicalOnly: true,
  },

  {
    name: "Billing",
    href: "/billing",
    icon: CreditCard,
    permission: "billing",
  },

  {
    name: "Reports",
    href: "/reports",
    icon: BarChart3,
    permission: "reports",
  },

  {
    name: "Profile",
    href: "/profile",
    icon: UserRound,
    permission: null,
  },
]
