const MAX_ISO = '9999-12-31T23:59:59.999Z'
const MAX_MS = Date.parse(MAX_ISO)

export function nowIso(): string {
  return new Date().toISOString()
}

/** Timestamp for changing a value: max(now, old + 1 ms), so a wrong clock never loses a change. */
export function bumpIso(old: string): string {
  const now = nowIso()
  if (old < now) return now
  const parsed = Date.parse(old)
  if (!Number.isFinite(parsed) || parsed >= MAX_MS) return MAX_ISO
  return new Date(parsed + 1).toISOString()
}

export function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString()
}
