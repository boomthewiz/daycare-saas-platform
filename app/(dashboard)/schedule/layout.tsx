import ScheduleNavigation from "@/components/ScheduleNavigation"

export default function ScheduleLayout({ children }: { children: React.ReactNode }) {
  return <div className="space-y-4"><ScheduleNavigation />{children}</div>
}
