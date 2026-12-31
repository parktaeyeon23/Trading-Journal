/**
 * Finding when a fill really happened — pure.
 *
 * Fills are typed in by hand, so their time is often the moment of typing. A
 * fill's price is reliable, though: only the 5-minute bars that traded through
 * it can hold the fill. A fill whose own bar holds its price is left alone;
 * for the others the matching stretches of bars are offered to pick from.
 */
import { addDays, tradeDate, type CalMarket } from './calendar'
import { BAR_SECONDS, INTRADAY_DAYS, sessionOf, type Session } from './chartData'
import { compareFills, entrySide, type PnlFill } from './pnl'
import type { Direction } from './sizing'

export interface TimeBar {
  /** Bar start, epoch seconds. */
  t: number
  /** Exchange-local date. */
  date: string
  low: number
  high: number
}

/** A stretch of touching bars (one session, one date) that all traded at the price. */
export interface TimeRun {
  /** Bar starts, in order. */
  bars: number[]
  date: string
  session: Session
}

/**
 * - match: the bar at the recorded time traded at the price.
 * - pick: it didn't, but other bars did.
 * - missing: no bar around that day traded at the price (a typo, or no bars for that session).
 * - nodata: no bars at all for those days, so nothing can be said.
 * - expired: too old, 5-minute bars are no longer kept.
 */
export type FillTimeStatus = 'match' | 'pick' | 'missing' | 'nodata' | 'expired'

export interface FillTimeCheck {
  fill: PnlFill
  status: FillTimeStatus
  /** Session of the recorded time ('closed' = no bars exist then, e.g. the overnight market). */
  session: Session
  /** The bar at the recorded time, when there is one. */
  at: TimeBar | null
  runs: TimeRun[]
  /** Dates searched, oldest first. */
  dates: string[]
}

const DAYS_BACK = 4
const DAYS_AHEAD = 3
/** Longest 5-minute window the backend answers in one request (days between from and to). */
export const MAX_SPAN = 7

const secOf = (iso: string) => Date.parse(iso) / 1000
const daysBetween = (a: string, b: string) => (Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000

export const isExpired = (ts: string, market: CalMarket, today: string) => daysBetween(tradeDate(ts, market), today) > INTRADAY_DAYS

/** Date windows to fetch so every fill has its day and the trading days next to it. */
export function barWindows(fills: Pick<PnlFill, 'ts'>[], market: CalMarket, today: string): { from: string; to: string }[] {
  const oldest = addDays(today, -INTRADAY_DAYS)
  const days = [...new Set(fills.filter((f) => !isExpired(f.ts, market, today)).map((f) => tradeDate(f.ts, market)))].sort()
  const out: { from: string; to: string }[] = []
  for (const d of days) {
    const from = addDays(d, -DAYS_BACK) < oldest ? oldest : addDays(d, -DAYS_BACK)
    const to = addDays(d, DAYS_AHEAD) > today ? today : addDays(d, DAYS_AHEAD)
    const last = out[out.length - 1]
    if (last && daysBetween(last.from, to) <= MAX_SPAN) last.to = to
    else out.push({ from, to: to < from ? from : to })
  }
  return out
}

/** Half a tick, so an average price rounded to the cent still matches its bar. */
function tolerance(price: number, market: CalMarket): number {
  return market === 'KR' ? 0.5 : price >= 1 ? 0.0051 : 0.00006
}

const holds = (b: TimeBar, price: number, tol: number) => b.low - tol <= price && price <= b.high + tol

export function barAt<T extends { t: number }>(bars: T[], sec: number): T | null {
  return bars.find((b) => b.t <= sec && sec < b.t + BAR_SECONDS) ?? null
}

export interface FillTimeInput {
  fills: PnlFill[]
  direction: Direction
  market: CalMarket
  bars: TimeBar[]
  /** Today on the market's calendar. */
  today: string
  /** Times picked so far (epoch seconds by fill id); a picked entry moves the earliest possible exit. */
  picked?: ReadonlyMap<string, number>
}

/**
 * Checks each fill's time against the bars. A fill can only have happened
 * before it was recorded, on its recorded trading day or the one next to it,
 * and an exit only after the first entry.
 */
export function checkFillTimes({ fills, direction, market, bars, today, picked }: FillTimeInput): FillTimeCheck[] {
  const side = entrySide(direction)
  const sorted = [...bars].sort((a, b) => a.t - b.t)
  const allDates = [...new Set(sorted.map((b) => b.date))]

  const check = (fill: PnlFill, notBefore: number): FillTimeCheck => {
    const ts = secOf(fill.ts)
    const session = sessionOf(ts, market)
    const base = { fill, session, at: null, runs: [], dates: [] }
    if (isExpired(fill.ts, market, today)) return { ...base, status: 'expired' }
    const tol = tolerance(fill.price, market)
    const at = barAt(sorted, ts)
    if (at && holds(at, fill.price, tol)) return { ...base, at, status: 'match' }

    const day = tradeDate(fill.ts, market)
    const recorded = Math.max(ts, fill.created_at ? secOf(fill.created_at) : ts)
    const dates = [allDates.filter((d) => d < day).at(-1), allDates.find((d) => d === day), allDates.find((d) => d > day)].filter((d): d is string => !!d)
    const runs: TimeRun[] = []
    for (const b of sorted) {
      if (!dates.includes(b.date) || b.t > recorded || b.t + BAR_SECONDS <= notBefore || !holds(b, fill.price, tol)) continue
      const s = sessionOf(b.t, market)
      const run = runs[runs.length - 1]
      if (run && run.date === b.date && run.session === s && b.t - run.bars[run.bars.length - 1] <= BAR_SECONDS) run.bars.push(b.t)
      else runs.push({ bars: [b.t], date: b.date, session: s })
    }
    const searched = dates.filter((d) => sorted.some((b) => b.date === d && b.t <= recorded))
    return { ...base, at, runs, dates: searched, status: runs.length ? 'pick' : searched.length ? 'missing' : 'nodata' }
  }

  const ordered = [...fills].sort(compareFills)
  const entries = new Map(ordered.filter((f) => f.side === side).map((f) => [f.id, check(f, -Infinity)]))
  // Until a wrong entry time is settled it can't rule out any exit.
  const starts = [...entries.values()].map((c) => picked?.get(c.fill.id) ?? (c.status === 'pick' ? -Infinity : secOf(c.fill.ts)))
  const firstEntry = starts.length ? Math.min(...starts) : -Infinity
  return ordered.map((f) => entries.get(f.id) ?? check(f, firstEntry))
}

/**
 * The instant to store for a fill placed in a bar: the bar's start, or for an
 * exit just after the last entry of the same bar, so it never sells first.
 */
export function placeInBar(barStart: number, isEntry: boolean, entryTimes: number[]): number {
  if (isEntry) return barStart
  const inBar = entryTimes.filter((t) => t >= barStart && t < barStart + BAR_SECONDS)
  return inBar.length ? Math.min(Math.floor(Math.max(...inBar)) + 1, barStart + BAR_SECONDS - 1) : barStart
}

/** The candidate bar closest to the recorded time. */
export function nearestBar(runs: TimeRun[], sec: number): number | null {
  let best: number | null = null
  for (const r of runs) for (const t of r.bars) if (best === null || Math.abs(t - sec) < Math.abs(best - sec)) best = t
  return best
}
