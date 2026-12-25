export function nowIso(): string {
  return new Date().toISOString()
}

/** Timestamp for changing a value: max(now, old + 1 ms), so a wrong clock never loses a change. */
export function bumpIso(old: string): string {
  const now = nowIso()
  return old < now ? now : new Date(Date.parse(old) + 1).toISOString()
}

export function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString()
}
