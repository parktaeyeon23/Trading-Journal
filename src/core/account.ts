/**
 * Account size over time. Percent results divide each day's P&L by the size the
 * account had that day, so a deposit or withdrawal does not rewrite the past. Pure.
 */

export interface AccountPoint {
  /** First day this size applies (YYYY-MM-DD). */
  date: string
  size: number
}

/** Oldest first, one entry per day (the later one in the list wins), invalid entries dropped. */
export function normalizePoints(points: unknown): AccountPoint[] {
  if (!Array.isArray(points)) return []
  const byDate = new Map<string, number>()
  for (const p of points as Partial<AccountPoint>[]) {
    if (p && typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && typeof p.size === 'number' && p.size > 0) byDate.set(p.date, p.size)
  }
  return [...byDate].map(([date, size]) => ({ date, size })).sort((a, b) => (a.date < b.date ? -1 : 1))
}

/** Same, keeping only the entries where the size changed. */
export function sizeChanges(points: unknown): AccountPoint[] {
  return normalizePoints(points).filter((p, i, all) => i === 0 || all[i - 1].size !== p.size)
}

/** The entry in force on a date. Before the first one, the first is used; null without any. */
export function pointAt(points: AccountPoint[], date: string): AccountPoint | null {
  let at: AccountPoint | null = points[0] ?? null
  for (const p of points) {
    if (p.date > date) break
    at = p
  }
  return at
}

export const accountAt = (points: AccountPoint[], date: string): number | null => pointAt(points, date)?.size ?? null

/** Both accounts in KRW, changing whenever either does (US at one given rate). */
export function combinedPoints(kr: AccountPoint[], us: AccountPoint[], usdkrw: number | null): AccountPoint[] {
  const usKrw = usdkrw ? us.map((p) => ({ date: p.date, size: p.size * usdkrw })) : []
  return normalizePoints([...kr, ...usKrw].map(({ date }) => ({ date, size: (accountAt(kr, date) ?? 0) + (accountAt(usKrw, date) ?? 0) })))
}
