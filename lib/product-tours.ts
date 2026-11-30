export const productTours = [
  {
    key: "daily", id: "cmx2vrj3s007myf0j0iqv5als", title: "Start your day",
    description: "Review the daily checklist and organization tasks.",
    steps: ["Open Today's checklist from the top bar.", "Review attendance, pending tasks and meal records in their own workspaces.", "Record task completion after doing the work. A staff-hours reminder does not calculate payroll."],
  },
  {
    key: "roster", id: "cmx2v744t007cyf0jr6s33n8o", title: "Import your child roster",
    description: "Bring in a spreadsheet, match columns and review results.",
    steps: ["Open People, then Import people. Select Children and the correct branch.", "Upload a CSV or paste spreadsheet rows, then match each column to its field.", "Preview the rows and correct any flagged issues before importing. Your plan limits still apply.", "Review the import results, then review classroom assignments separately."],
  },
  {
    key: "care", id: "cmx2vtrds028g4m0jqtdb6djv", title: "Record attendance and meals",
    description: "Review branch visits and record each child's meal outcome.",
    steps: ["In Attendance, select the branch and date and load visits and child choices.", "Choose a child and confirm check-in or check-out when the event occurs. Recorded visits do not verify authorized pickup or staffing ratios.", "In Meals, open or start a service for the correct class and date. Review the roster.", "Record served, not served or unable to confirm for each child. Review incomplete records; features depend on your plan and permissions."],
  },
] as const

export type ProductTour = typeof productTours[number]
export const tourUrl = (id: string) => `https://app.supademo.com/demo/${id}`
export const tourEmbedUrl = (id: string) => `https://app.supademo.com/embed/${id}?embed_v=2&utm_source=embed`
