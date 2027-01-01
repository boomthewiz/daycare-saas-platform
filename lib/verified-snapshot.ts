/** Retain the actual snapshot object for visually identical verified responses.
 * Callers must verify request generation, identity and current scope first.
 */
export function retainVerifiedSnapshot<T>(previous: T, next: T, signature: (value:T)=>string = value => JSON.stringify(value) ?? ""): T {
  return signature(previous) === signature(next) ? previous : next
}

/** Only transport/server outages qualify for last-verified display. An
 * explicit authorization failure must never be treated as a temporary outage,
 * even if a proxy reports a 5xx status. Callers disable writes while stale.
 */
export function transientReadFailure(status: number | undefined, code?: string | null): boolean {
  if (status === 401 || status === 403 || code === "42501" || code?.startsWith("28") || /^PGRST30[123]$/.test(code || "")) return false
  return status === 0 || (typeof status === "number" && status >= 500 && status < 600)
}
