# ReJoyce motion

## Workspace defaults

### Sidebar selection

Keep one active background in the desktop sidebar. Slide it vertically to the selected row in about 180 ms with an ease-out curve. Track the clicked row as pending during navigation and move the active background when the destination commits. Update `aria-current="page"` with the committed route. Keep keyboard focus visible independently of the sliding background.

Keep navigation groups mounted across path changes and preserve their expanded state. When a destination is in a hidden group, reveal it before positioning the indicator. Reposition immediately on resize or sidebar collapse. Verify navigation between groups, direct links, nested routes, keyboard navigation, and browser Back and Forward.

### Dialogs and disclosures

For modal dialogs, fade the backdrop and pair a short panel fade with a small vertical movement. Start at 180 ms for opening and 140 ms for closing. Keep the native dialog’s focus containment and restore focus on dismissal. Escape, the close button, and existing cancel paths should behave consistently. Preserve any existing safeguards for unsaved changes.

For inline disclosures, animate the content height and chevron over about 180 ms where supported. Keep native disclosure semantics and allow an immediate open or close elsewhere. Honor `prefers-reduced-motion` with immediate state changes.

### Page navigation

Keep the header and sidebar visible. During ordinary navigation within the workspace and account scope, retain the current content until the destination can render its heading, access state, and primary content. Show a small pending indicator on the selected destination after a brief delay if the request is still running. Use the destination’s error or empty state as a valid result. Preserve browser history, deep links, focus behavior, and authorization boundaries. When the user signs out, locks the workspace, loses access, or changes account scope, hide the previous content immediately.

After the destination is ready, replace the old content and fade in the new main panel over about 160 ms with an optional 4 px upward settle. Keep the shell still. Use an immediate swap for reduced motion. Start with a CSS entry animation and add a crossfade only if testing shows it improves the experience.

### Adding sidebar destinations

Add new destinations in `config/navigation.ts`. The sidebar supplies the highlight, focus behavior, and shared navigation automatically. Use a permission entry to control whether the link appears. Existing active routes use the most specific visible match, including for nested pages.

If the route needs a client-side request before its primary content can render, set `waitForContent` and render `data-workspace-ready` with the route path when content, an empty result, or a recoverable error is available. Dashboard, Attendance, Tasks, and My Sessions use this signal. Other routes transition when their content first commits. Keep background refreshes in place and replace verified data only when it changes.

Desktop sidebar navigation animates within the shared layout when the browser supports same-document View Transitions. Separate workspace layouts, browser history, and reduced motion use normal route rendering. The mobile menu waits for the destination within the shared layout. An unsettled navigation releases after 2.5 seconds so the destination can show its normal recovery controls. Verify group expansion, nested routes, and keyboard focus, then test slow loads, failed requests, and reduced motion.
