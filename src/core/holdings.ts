/**
 * Unrealized P&L of open positions from daily closes — pure.
 *
 * A bar counts as a close only when it was saved after that session ended;
 * one saved during the session is shown as 장중. Prices come from the daily
 * bars other screens already use, so nothing new is stored.
 */
import { tradeDate, weekdayMon0, zoneOffsetSec, addDays, type CalMarket } from './calendar'
import { toKrw } from './fx'
import type { Direction } from './sizing'

/** Minutes after midnight (exchange clock) when the day's close has settled in the quote source (~20 min delay). */
const SETTLED: Record<CalMarket, number> = { KR: 15 * 60 + 50, US: 16 * 60 + 20 }

/** The instant (ms) a session's close is settled. */
export function settledAt(date: string, market: CalMarket): number {
  const wall = Date.parse(date + 'T00:00:00Z') + SETTLED[market] * 60_000
  return wall - zoneOffsetSec(wall / 1000, market) * 1000
}

/** Latest weekday whose close is settled. Holidays are not known here: the bar for such a day simply never comes. */
export function lastSession(market: CalMarket, now: number): string {
  let d = tradeDate(new Date(now).toISOString(), market)
  if (now < settledAt(d, market)) d = addDays(d, -1)
  while (weekdayMon0(d) > 4) d = addDays(d, -1)
  return d
}

export interface QuoteBar {
  date: string
  close?: number | null
  updated_at: string
}

export interface LastPrice {
  date: string
  price: number
  /** False while the session was still trading when the price was saved. */
  final: boolean
  savedAt: string
}

/** Newest bar with a close. `askedAt` = when this device last asked for the symbol (an unchanged bar keeps its old updated_at). */
export function lastPrice(bars: QuoteBar[], market: CalMarket, askedAt = 0): LastPrice | null {
  let last: QuoteBar | null = null
  for (const b of bars) if (typeof b.close === 'number' && b.close > 0 && (!last || b.date > last.date)) last = b
  if (!last) return null
  return { date: last.date, price: last.close!, savedAt: last.updated_at, final: Math.max(Date.parse(last.updated_at), askedAt) >= settledAt(last.date, market) }
}

/** Asking again sooner than this after a failed or empty answer is pointless. */
const RETRY_MS = 60 * 60_000
/** Two hours after the close, a missing bar means a holiday. */
const HOLIDAY_MS = 2 * 60 * 60_000

/** Whether the latest settled close is missing and worth asking for. */
export function needsQuote(market: CalMarket, last: LastPrice | null, askedAt: number, now: number): boolean {
  const want = lastSession(market, now)
  if (last && (last.date > want || (last.date === want && last.final))) return false
  return askedAt < settledAt(want, market) + HOLIDAY_MS && now - askedAt >= RETRY_MS
}

export interface HoldingInput {
  direction: Direction
  openQty: number
  avgCost: number
  /** Entry costs the open shares still carry. */
  openFees: number
  oneR: number | null
}

export interface Unrealized {
  /** After the entry costs already paid; selling costs are not guessed. */
  money: number
  pct: number
  r: number | null
}

export function unrealized(h: HoldingInput, price: number): Unrealized | null {
  const cost = h.avgCost * h.openQty
  if (!(cost > 0) || !(price > 0)) return null
  const money = (price - h.avgCost) * h.openQty * (h.direction === 'long' ? 1 : -1) - h.openFees
  return { money, pct: (money / cost) * 100, r: h.oneR ? money / h.oneR : null }
}

/**
 * Which prices a total stands on: "12/30 종가", "12/30–12/31 종가", "12/30 종가 · 12/31 10:03 장중".
 * A price saved during the session gets its own clock time (the oldest one), since it keeps moving.
 */
export function asOfLabel(prices: Pick<LastPrice, 'date' | 'final' | 'savedAt'>[], clock: (iso: string) => string): string {
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`
  const closes = [...new Set(prices.filter((p) => p.final).map((p) => p.date))].sort()
  const live = prices.filter((p) => !p.final).map((p) => p.savedAt).sort()
  const parts: string[] = []
  if (closes.length) parts.push(`${closes.length > 1 ? `${md(closes[0])}–` : ''}${md(closes.at(-1)!)} 종가`)
  if (live.length) parts.push(`${clock(live[0])} 장중`)
  return parts.join(' · ')
}

export interface HoldingRow {
  market: CalMarket
  now: Unrealized | null
  /** Trading day of the price (converts USD at that day's rate). */
  date: string | null
}

export interface HoldingTotal {
  count: number
  /** How many had a usable price; the others are left out of every sum. */
  valued: number
  KRW: number | null
  USD: number | null
  /** Everything in won; null when a dollar position has no exchange rate. */
  inKrw: number | null
  /** Sum over positions with a known 1R, null when there are none. */
  r: number | null
}

export function holdingTotal(rows: HoldingRow[], usdkrw: Record<string, number>): HoldingTotal {
  const t: HoldingTotal = { count: rows.length, valued: 0, KRW: null, USD: null, inKrw: 0, r: null }
  for (const { market, now, date } of rows) {
    if (!now || !date) continue
    t.valued++
    const c = market === 'KR' ? 'KRW' : 'USD'
    t[c] = (t[c] ?? 0) + now.money
    const won = toKrw(now.money, c, date, usdkrw)
    t.inKrw = won === null || t.inKrw === null ? null : t.inKrw + won
    if (now.r !== null) t.r = (t.r ?? 0) + now.r
  }
  if (!t.valued) t.inKrw = null
  return t
}
