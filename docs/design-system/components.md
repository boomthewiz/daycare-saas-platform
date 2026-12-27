# Form fields

Text entries use the shared `.rj-input` treatment: a plain surface, rounded border, normal `0.875rem 1rem` inset, muted placeholder and visible focus ring. This is the approved default for new and edited forms (October 21, 2026).

- Keep decorative icons outside text, search, email, password, number and multiline entry fields. Use the same plain treatment for adjacent date/time and status-filter controls.
- Keep visible labels, existing useful placeholders, help/error text, accessible names and required/disabled/readonly semantics. A placeholder does not replace a label.
- Preserve functional controls: native date/time pickers, select arrows, search clear controls and password reveal buttons. Keep their hit areas clear of text.
- Use the normal shared inset; do not add icon-only `pl-10`/`pl-11`/`pl-12`, global padding increases or `!important` fixes. If a functional adornment needs space, design and verify its layout explicitly.
- Navigation, action-button, card and status icons remain appropriate outside entry fields.

Verify empty, populated and disabled states at narrow mobile and desktop widths, keyboard focus and relevant native controls. `tests/form-fields.browser.cjs` covers the affected routes with synthetic data; `docs/form-field-cleanup-2026-10-20.md` records its coverage limits.

### Workspace links to a specific item

Use `DeepFocusLink` and a matching `deepFocusTarget` on a heading when a link has an unambiguous destination. For naturally focusable tabs or controls, give the active control `data-workspace-focus-target` without changing its tab order. Apply the target only after scoped access and data are ready. Keep normal route navigation as a normal link, and preserve any existing query parameters. If a checklist section covers multiple records, focus the group heading instead of choosing a record. The workspace waits for the target, moves keyboard focus, respects reduced motion, and does not override browser history restoration.

### Standalone actions

Use `.rj-button.rj-button-secondary.rj-button-action` for a standalone supporting action that would be easy to miss in a form, card, or recovery message. Schedule’s “Create and save a new activity type in Setup” is the example: it still links to the exact Setup destination, but has a filled and bordered treatment, hover feedback, and the shared keyboard focus ring. Keep ordinary navigation and explanatory links as text. A link that changes pages stays a link, and a control that acts on the current page stays a button. Reserve the primary style for the main action and the danger style for destructive actions.

### Contextual help and metadata (site-wide default)

Keep the first view focused on actions and meaningful values. Use the named `ContextTooltip` export from `components/ContextHelp.tsx` for new or migrated supplementary explanations. Place a subtle nearby info symbol for explanatory copy; put a contextual timestamp, version or supporting detail behind the text it describes using the dotted-underline trigger. Use a recognizable contextual symbol (such as a clock next to Refresh) where text is not appropriate. Do not use a native `title` attribute alone: it is unreliable on touch and for keyboard/screen-reader users.

The trigger reveals non-interactive, the shortest useful plain text on hover **and keyboard focus**; click/tap opens or toggles it on touch. Keep the pointer able to enter the popup; Escape dismisses only the tooltip, and clicking/tapping or focusing elsewhere dismisses it. The shared component bounds/flips the popup to the visual viewport, uses the native popover top layer with a fixed themed-portal fallback, and uses immediate state changes rather than motion. It supplies a descriptive accessible button label and stable `aria-describedby`. For dotted triggers, include the visible wording in the accessible name. Use a phrase or short sentence, not a paragraph; omit context already obvious from its trigger or surrounding page. Time-only tooltips contain only the formatted date/time and its timezone once (e.g. Dec 27, 2026, 8:34:55 AM CST), with no trailing restatement, duplicated timezone or help copy. Never nest a tooltip button in another button, link or label control. For complex, interactive or lengthy content, use the established disclosure/dialog pattern instead.

**Do not hide essential information.** Critical status, uncertainty (unknown versus zero or no record), stale/earlier-day or changed configuration, assignment versus verified presence, warnings, limitations that change the meaning of a value, required instructions/errors, and reasons a user cannot act must remain plainly readable without hover. Exact timestamps can move behind contextual triggers where date/time precision is merely metadata, but must remain visible when necessary to select or correct a specific historical event. Avoid duplicating long explanations under the main content as default flavor text. Preserve meaningful labels, visible focus, touch hit areas and theme contrast.

Room coverage is the first adopter; existing inline `ContextHelp` callers remain supported until deliberately migrated. Apply this rule during future UI work rather than rewriting unrelated screens without testing. Test actual hover, keyboard focus/Escape, pointer transfer into the popup, touch tap/outside dismissal, viewport edges, scroll/clipped containers, dialog use, reduced motion, theme contrast, and fallback behavior.
