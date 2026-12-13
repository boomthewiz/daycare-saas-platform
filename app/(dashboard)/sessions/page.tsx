import ScheduleNavigation from "@/components/ScheduleNavigation"
import ScheduleWork from "@/components/ScheduleWork"

// Keep existing bookmarks, calendar drafts, and client deep links working.
export default function LegacySchedulePage() {
  return <div className="space-y-4"><ScheduleNavigation /><ScheduleWork /></div>
}
