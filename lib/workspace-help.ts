/** Public, record-free help. Keep these stable IDs synchronized with the actual article sections. */
export const workspaceHelpArticles = [
  { id: "setup", title: "Set up your workspace", steps: [
    "Open Setup. Review the service model and business preferences; use the defaults that fit your center.",
    "Create or review branches, then add children in People. Branches group records; they are not licensed sites, classes or billing units.",
    "Invite staff and assign access under Roles and permissions. Review the setup checklist for saved readiness facts. Completing walkthroughs does not change readiness.",
  ] },
  { id: "business-preferences", title: "Business preferences", steps: [
    "Open Setup, then Business preferences. Choose Branches to add or retire organizational groups.",
    "Review Session Types or Activity Types and default duration. New scheduling forms suggest the end time; saved bookings do not change.",
    "Review categories and terminology if relevant. Vocabulary changes display labels, not permissions or record meaning.",
  ] },
  { id: "care-teams", title: "Staff branches and care teams", steps: [
    "In Setup, open Staff care groups. Select active staff and assign their branches, then save.",
    "Optionally create staff selection groups within a branch. Child rosters are managed separately in Classes.",
    "Open the child or client profile to select and explicitly save eligible care-team members. Clinical care access requires explicit authorization; groups alone do not grant it.",
  ] },
  { id: "roles-permissions", title: "Roles, invitations and access", steps: [
    "Open Setup → Roles and permissions. Choose a staff account or Invite team member. Enter their email and choose the appropriate role.",
    "The invited person must finish sign-in and set their device PIN. Invitation accepted, active status and PIN readiness are separate.",
    "Review per-person grants and save only if authorized to delegate. Owner, self and administrator grants have additional protections. Assign staff branches and care access separately.",
  ] },
  { id: "people", title: "Find and manage people", steps: [
    "Open People; use the child list for profiles and Team Members for staff accounts. Filter the list with the branch selector and search by name.",
    "Use Add Child or Invite Team Member if you have the necessary access. Check active branch membership and save deliberately.",
    "For a spreadsheet, open Import people, map fields and preview rows before confirming. Check results and assign classes separately. A current roster is not attendance or authorized pickup.",
  ], visual: { href: "/demo#tour-roster", label: "Roster import visual and steps" } },
  { id: "roster-import", title: "Import a roster and choose rows", steps: [
    "Open People → Import people. Choose children or staff and the original export source. For children, choose an active branch.",
    "Upload a standard .xlsx, CSV or TSV file under 1 MB, or paste cells with headings. For an Excel workbook, choose one visible worksheet. Use up to 100 people per batch.",
    "Match the columns and preview. Keep stable external IDs as text (including leading zeros); fix required fields or mapped formulas. Review the status of inactive, duplicate or invalid rows.",
    "Select only the ready rows you intend to add. Reduce the selection if your plan limit would be exceeded. Confirm the selected rows, then review results and download the row report if needed.",
    "Staff starts unselected; confirming staff requests invitations, not verified email delivery or account readiness. If delivery is uncertain or the batch pauses, review People before retrying that person. Class and care-team assignments are separate.",
  ], visual: { href: "/demo#tour-roster", label: "Roster introduction" } },
  { id: "child-profile", title: "Review a child profile", steps: [
    "Find the child in People, open the profile, and check active branch membership.",
    "Review Classes and scheduled activities. Current memberships are not evidence of historical enrollment or actual presence.",
    "Record actual attendance in Attendance if authorized; do not infer arrival, departure or pickup from the child profile or schedule.",
  ] },
  { id: "clinical-client", title: "Prepare an authorized clinical client", steps: [
    "Open the client record with clinical access. Check saved branches and explicit care-team assignments.",
    "Review reusable targets and categories. Add behavior definitions only when appropriate to the care plan.",
    "Create the authorized session and review its prepared target copies. Client access, session assignment and note review have separate permissions.",
  ], visual: { href: "/demo/aba#sample-session", label: "Fictional session example" } },
  { id: "activities", title: "Plan individual and group activities", steps: [
    "Open Schedule → Activities. Choose individual work or a group using a reusable Class roster.",
    "Select activity type, children or class, assigned staff and date/time in the organization timezone. Review overlapping work before confirming.",
    "Check the saved activity details or view the Calendar. A scheduled or rostered activity does not record attendance.",
  ] },
  { id: "clinical-scheduling", title: "Schedule an authorized clinical session", steps: [
    "Open Schedule → ABA if your center and account have access. Select client, provider, active service type and time.",
    "Review the suggested duration and any overlap; confirm and save. Changed defaults do not reschedule existing work.",
    "Review the prepared target copies in the saved session. Assigned providers use My Sessions to deliver care, and eligible reviewers use Reviews after submission.",
  ] },
  { id: "clinical-session", title: "Review prepared session details", steps: [
    "Open the saved session. Review provider, saved service type, start and end times and prepared targets.",
    "Use Edit to make permitted changes; existing times remain unless explicitly changed. Reusable targets do not silently replace saved copies.",
    "Started and historical sessions have additional restrictions. Use the separately authorized session workspace for delivery and Reviews for submitted notes.",
  ], visual: { href: "/demo/aba#sample-report", label: "Fictional reviewed report example" } },
  { id: "reporting", title: "Run and export operational reports", steps: [
    "Open Reports and select an available source. Current roster, staff readiness, schedule, attendance and classroom handoff records have different meanings and permissions.",
    "For schedule reports, confirm the organization timezone. Choose dates and filters, then Run report. A filter change clears older results.",
    "Review the returned page; missing information remains unknown. Export this page as CSV runs a fresh authorized query for the current page, up to 100 rows, not the entire dataset.",
    "A handoff receipt acknowledges review; it does not finish tasks. Scheduled work is not attendance or payroll.",
  ] },
] as const
export type WorkspaceHelpTopic = typeof workspaceHelpArticles[number]["id"]
export function workspaceHelpHref(topic: WorkspaceHelpTopic) {
  return "/resources/workspace-help#" + topic
}
