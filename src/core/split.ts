/**
 * Bonus issues, splits and reverse splits: restates what was recorded before
 * the ex-date in the new share count. Money amounts stay the same, so P&L and
 * R do not change. Pure.
 */
import { compareFills, entrySide, type PnlFill } from './pnl'
import type { Direction } from './sizing'

/** `from` shares became `to` shares, in lowest terms: two bonus shares per share is 1 → 3, a 10:1 reverse split 10 → 1. */
export interface SplitRatio {
  from: number
  to: number
}

/** bonus: n new shares per share held. split: one share becomes n. reverse: n shares become one. */
export type SplitKind = 'bonus' | 'split' | 'reverse'

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
/** Broker notices give ratios like 0.35 shares per share; more digits than this are typos. */
const SCALE = 10_000

/** null when the number cannot be a ratio (0, negative, or nothing changes). */
export function splitRatio(kind: SplitKind, n: number): SplitRatio | null {
  const scaled = Math.round(n * SCALE)
  if (!Number.isFinite(n) || scaled <= 0) return null
  const [from, to] = kind === 'bonus' ? [SCALE, SCALE + scaled] : kind === 'split' ? [SCALE, scaled] : [scaled, SCALE]
  if (from === to) return null
  const g = gcd(from, to)
  return { from: from / g, to: to / g }
}

export interface SplitPlan {
  plan_entry: number | null
  plan_stop: number | null
  plan_qty: number | null
}

export interface SplitStop {
  id: string
  old_stop: number | null
  new_stop: number
}

export interface SplitInput {
  direction: Direction
  originalStop: number | null
  plan: SplitPlan | null
  /** `before`: recorded before the ex-date, so still in old shares. */
  fills: (PnlFill & { before: boolean })[]
  /** In time order. */
  stops: (SplitStop & { before: boolean })[]
}

export interface SplitResult {
  originalStop: number | null
  plan: SplitPlan | null
  /** Changed rows only. */
  fills: { id: string; price: number; qty: number }[]
  stops: SplitStop[]
}

/** Quantities in order, restated on their running total so they add up to the restated total. */
export function restateQtys(qtys: number[], { from, to }: SplitRatio): number[] {
  let old = 0
  let now = 0
  return qtys.map((q) => {
    old += q
    const q2 = Math.floor((old * to) / from + 1e-9) - now
    now += q2
    return q2
  })
}

/** Prices keep enough digits that price × quantity still gives the amount paid. */
const tidy = (n: number) => Number(n.toPrecision(12))

/**
 * null when a fill would shrink to no shares. Shares are rounded down on the
 * running total of each side, the way a broker books them, and every fill
 * keeps its amount (price × quantity).
 */
export function restateForSplit(t: SplitInput, { from, to }: SplitRatio): SplitResult | null {
  const shares = (n: number) => Math.floor((n * to) / from + 1e-9)
  const px = (n: number | null) => (n === null ? null : tidy((n * from) / to))
  const inSide = entrySide(t.direction)
  const sum = { in: { old: 0, now: 0 }, out: { old: 0, now: 0 } }
  const fills: SplitResult['fills'] = []
  for (const f of t.fills.filter((x) => x.before).sort(compareFills)) {
    const s = f.side === inSide ? sum.in : sum.out
    s.old += f.qty
    const qty = shares(s.old) - s.now
    if (qty <= 0) return null
    s.now += qty
    fills.push({ id: f.id, qty, price: tidy((f.price * f.qty) / qty) })
  }
  const stops: SplitStop[] = []
  t.stops.forEach((m, i) => {
    if (m.before) return void stops.push({ id: m.id, old_stop: px(m.old_stop), new_stop: px(m.new_stop)! })
    // The first move after the ex-date still points back at the old stop.
    const replaced = i > 0 ? (t.stops[i - 1].before ? t.stops[i - 1].new_stop : null) : t.originalStop
    if (replaced !== null && m.old_stop === replaced) stops.push({ id: m.id, old_stop: px(replaced), new_stop: m.new_stop })
  })
  return {
    originalStop: px(t.originalStop),
    plan: t.plan && { plan_entry: px(t.plan.plan_entry), plan_stop: px(t.plan.plan_stop), plan_qty: t.plan.plan_qty === null ? null : Math.max(1, shares(t.plan.plan_qty)) },
    fills,
    stops,
  }
}
