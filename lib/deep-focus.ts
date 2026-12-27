// Explicit selector token, never an arbitrary CSS selector or a fragment.
export const deepFocusRepeatEvent = "rejoyce:repeat-deep-focus"

export function isDeepFocusToken(value: string | null): value is string {
  return !!value && /^[a-z][a-z0-9-]{0,79}$/.test(value)
}

export function deepFocusHref(href: string, focus: string) {
  const [pathAndQuery, hash] = href.split("#", 2)
  const [path, query] = pathAndQuery.split("?", 2)
  if (!path.startsWith("/") || path.startsWith("//") || !isDeepFocusToken(focus)) return href
  const params = new URLSearchParams(query)
  params.set("focus", focus)
  return `${path}?${params}${hash ? `#${hash}` : ""}`
}

export function deepFocusTarget(value: string) {
  return { "data-workspace-focus-target": value, tabIndex: -1 }
}

export function taskFocusToken(id: unknown) {
  return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? "task-" + id.toLowerCase() : null
}

export function parseTaskDate(value: string | null) {
  if (!value || !/^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) return ""
  const instant = new Date(value)
  return !Number.isNaN(instant.valueOf()) && instant.toISOString().slice(0, 10) === value ? value : ""
}

// Links to a source use only bound page numbers and validated UUID/date tokens.
export function workspacePage(value: string | null) {
  if (!value || !/^(0|[1-9][0-9]{0,5})$/.test(value)) return 0
  const number = Number(value)
  return number <= 100000 ? number : 0
}
export function mealFocusToken(id: unknown) {
  return taskFocusToken(id)?.replace(/^task-/, "meal-") ?? null
}
