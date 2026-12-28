// Explicit public, record-free learning materials. Keep the public index and
// device-session exemption limited to these exact routes, not /resources/*.
export const directorResources = {
  daily: {
    path: "/resources/daycare-daily-operations-binder",
    title: "Daycare daily operations binder",
    description: "Free, printable opening and closing checklists and an attendance, meals and handoff follow-up sheet for childcare directors and staff.",
    summary: "A repeatable opening, mid-day and closing routine, plus a daily follow-up sheet.",
    label: "Daily operations",
    pages: "2 printable sheets",
    pdfPath: "/resources/downloads/daycare-daily-operations-binder.pdf",
  },
  inspection: {
    path: "/resources/texas-daycare-inspection-readiness-checklist",
    title: "Texas daycare inspection readiness checklist",
    description: "A free, printable self-check and follow-up organizer for directors of Texas licensed child-care centers. Includes official Texas minimum standards sources.",
    summary: "A quick self-check of care areas, staffing, postings and records, with official Texas sources.",
    label: "Texas checklist",
    pages: "1 printable sheet",
    pdfPath: "/resources/downloads/texas-daycare-inspection-readiness-checklist.pdf",
  },
  training: {
    path: "/resources/daycare-teacher-training-checklist",
    title: "First-week daycare teacher training checklist",
    description: "A free five-day onboarding checklist with classroom routines, fictional handoff practice and a director coaching checklist.",
    summary: "A five-day training plan, daily routine, practice scenario and coaching review.",
    label: "Staff onboarding",
    pages: "1 printable sheet",
    pdfPath: "/resources/downloads/daycare-teacher-training-checklist.pdf",
  },
} as const

export const directorResourceHub = "/resources"
export const directorResourcePaths = [directorResourceHub, ...Object.values(directorResources).map(resource => resource.path)]
export const shiftHandoffPath = "/resources/daycare-shift-handoff-checklist"
export const fictionalPracticeHref = "https://demo.rejoyceapp.com/"
