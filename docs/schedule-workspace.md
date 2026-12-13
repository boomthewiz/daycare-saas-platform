# Schedule workspace

- **Calendar** (`/schedule`) is the default Schedule destination. Home keeps a shortcut, not a second calendar. Calendar read access is the same as when it was on Home; existing scope and write checks still apply.
- **Staff schedules** (`/schedule/staff`) starts with all scheduled work. Search by assigned staff name or recorded email. Group activities use their saved staff names. This is assigned work, not staffing availability, standalone shifts, or timecards.
- **Classes & activities** (`/schedule/activities`) holds individual and group activities, including scheduling from an existing class roster. Roster management stays in Classes and has a shortcut here.
- **ABA sessions** (`/schedule/aba`) is shown and opened only with both scheduling and clinical access. It keeps the existing clinical creation and review flows. Daycare activities do not use the clinical workflow.

Calendar selections carry draft date, range, timezone and workflow to the matching form; existing `/sessions` links and saved detail URLs still work. The schedule forms share the same saved-workflow logic, conflict review, and recovery behavior. No schema changes.
