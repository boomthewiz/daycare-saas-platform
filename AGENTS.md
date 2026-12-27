<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Text-entry design convention

For new or edited forms, follow `docs/design-system/components.md`: keep text entries free of decorative inset icons, use the normal shared `.rj-input` spacing, retain visible labels/help/errors, and preserve functional native/select/search-clear/password-reveal controls. This cleaner field style is the user's approved project default as of October 21, 2026.

# Contextual help convention

For new or edited UI, follow the site-wide contextual help default in `docs/design-system/components.md`: concise nonessential explanatory copy appears through the shared `ContextTooltip` info trigger, and contextual metadata uses a dotted-underlined text trigger or appropriate symbol. Use the fewest useful words; time tooltips contain only the formatted date/time and timezone once. Hover, keyboard focus and mobile tap must all work; keep critical status, warnings, blocked-action reasons and instructions visible. Do not use hover-only or native title-only help. Apply during deliberate UI edits; preserve unrelated legacy behavior until tested.
