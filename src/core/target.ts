/**
 * First profit target (3R, sell a third) and the planned-size check. Pure.
 */
import { entrySide, type PnlFill } from './pnl'
import type { Direction } from './sizing'

/** The first partial exit: how many R from the entry, and the share of the position to sell there. */
export const TARGET_R = 3
export const TARGET_SHARE = 1 / 3

export interface FirstTarget {
  price: number
  qty: number
}

/**
 * Price and size of the first partial exit. 1R per share is the distance from
 * the first entry to the original stop, so a later add does not move the
 * target. null when the entry, stop or size cannot give one.
 */
export function firstTarget(t: { direction: Direction; entry: number | null | undefined; stop: number | null | undefined; qty: number | null | undefined }): FirstTarget | null {
  const { direction, entry, stop, qty } = t
  if (!entry || !stop || !qty || !(qty > 0)) return null
  const perShare = direction === 'long' ? entry - stop : stop - entry
  if (!(perShare > 0)) return null
  const price = direction === 'long' ? entry + TARGET_R * perShare : entry - TARGET_R * perShare
  if (!(price > 0)) return null
  return { price, qty: Math.max(1, Math.round(qty * TARGET_SHARE)) }
}

/** True once shares were sold (covered) at the target or better. */
export function targetTaken(direction: Direction, fills: PnlFill[], price: number): boolean {
  const side = entrySide(direction)
  return fills.some((f) => f.side !== side && (direction === 'long' ? f.price >= price : f.price <= price))
}

/** Shares beyond the plan once `adding` more are entered; 0 when within it or without a planned size. */
export function overPlan(planQty: number | null | undefined, entered: number, adding: number): number {
  if (!planQty || !(planQty > 0) || !(adding > 0)) return 0
  return Math.max(0, entered + adding - planQty)
}
