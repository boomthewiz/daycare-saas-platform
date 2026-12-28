/** Concise timestamp for contextual help; retain the source zone, or use explicit UTC. */
export function tooltipTimestamp(value: string | Date, timezone?: string | null): string {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) return String(value)
  const format = (zone: string) => new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "long", timeZone: zone,
  }).format(date)
  try { return format(timezone || "UTC") }
  catch { return format("UTC") }
}
