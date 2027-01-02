import { describe, expect, it } from 'vitest'
import { positionPnl } from '../../src/core/pnl'
import { restateForSplit, restateQtys, splitRatio, type SplitInput } from '../../src/core/split'

const fill = (id: string, side: 'buy' | 'sell', price: number, qty: number, day: number, before = true) => ({ id, side, price, qty, ts: `2026-12-${String(day).padStart(2, '0')}T01:00:00.000Z`, before })
const base: SplitInput = { direction: 'long', originalStop: null, plan: null, fills: [], stops: [] }

describe('ratios', () => {
  it('reads bonus issues, splits and reverse splits in lowest terms', () => {
    expect(splitRatio('bonus', 2)).toEqual({ from: 1, to: 3 })
    expect(splitRatio('bonus', 0.5)).toEqual({ from: 2, to: 3 })
    expect(splitRatio('bonus', 0.35)).toEqual({ from: 20, to: 27 })
    expect(splitRatio('split', 10)).toEqual({ from: 1, to: 10 })
    expect(splitRatio('split', 1.5)).toEqual({ from: 2, to: 3 })
    expect(splitRatio('reverse', 10)).toEqual({ from: 10, to: 1 })
  })
  it('refuses what is no ratio', () => {
    for (const n of [0, -1, NaN, Infinity]) expect(splitRatio('bonus', n)).toBeNull()
    expect(splitRatio('split', 1)).toBeNull()
    expect(splitRatio('reverse', 1)).toBeNull()
  })
})

describe('restating a trade', () => {
  it('1 → 3: 15 shares at 61,000 become 45 at 20,333.33, stop and plan follow', () => {
    const r = restateForSplit({ ...base, originalStop: 59_000, plan: { plan_entry: 60_500, plan_stop: 59_000, plan_qty: 16 }, fills: [fill('a', 'buy', 61_000, 15, 8)] }, { from: 1, to: 3 })!
    expect(r.fills).toHaveLength(1)
    expect(r.fills[0].qty).toBe(45)
    expect(r.fills[0].price).toBeCloseTo(20_333.3333, 3)
    expect(r.fills[0].price * 45).toBeCloseTo(915_000, 4) // the money paid
    expect(r.originalStop).toBeCloseTo(19_666.6667, 3)
    expect(r.plan).toMatchObject({ plan_qty: 48 })
    expect(r.plan!.plan_entry).toBeCloseTo(20_166.6667, 3)
  })
  it('leaves fills from the ex-date on alone, and the P&L adds up across it', () => {
    const fills = [fill('a', 'buy', 100, 10, 1), fill('b', 'sell', 110, 4, 2), fill('c', 'sell', 60, 12, 5, false)]
    const r = restateForSplit({ ...base, fills }, { from: 1, to: 2 })!
    expect(r.fills).toEqual([
      { id: 'a', price: 50, qty: 20 },
      { id: 'b', price: 55, qty: 8 },
    ])
    const after = fills.map((f) => ({ ...f, ...r.fills.find((x) => x.id === f.id) }))
    const p = positionPnl('long', after)
    expect(p.oversold).toBe(false)
    expect(p.openQty).toBe(0)
    expect(p.realizedGross).toBe(40 + 120) // (110 − 100) × 4, then (60 − 50) × 12
  })
  it('rounds odd lots down on the running total and keeps each amount', () => {
    // 2 → 3: 5 + 4 = 9 shares become 7 + 6 = 13 (13.5 rounded down)
    const r = restateForSplit({ ...base, fills: [fill('a', 'buy', 30, 5, 1), fill('b', 'buy', 33, 4, 2)] }, { from: 2, to: 3 })!
    expect(r.fills.map((f) => f.qty)).toEqual([7, 6])
    expect(r.fills[0].price * 7).toBeCloseTo(150, 8)
    expect(r.fills[1].price * 6).toBeCloseTo(132, 8)
  })
  it('restates stage sizes so they still add up', () => {
    expect(restateQtys([5, 6], { from: 1, to: 3 })).toEqual([15, 18])
    expect(restateQtys([5, 4], { from: 2, to: 3 })).toEqual([7, 6])
  })
  it('refuses a reverse split that leaves a fill with no shares', () => {
    expect(restateForSplit({ ...base, fills: [fill('a', 'buy', 1, 5, 1)] }, { from: 10, to: 1 })).toBeNull()
  })
  it('restates stop moves before the ex-date, and where the next one came from', () => {
    const r = restateForSplit(
      {
        ...base,
        originalStop: 90,
        fills: [fill('a', 'buy', 100, 10, 1)],
        stops: [
          { id: 's1', old_stop: 90, new_stop: 100, before: true },
          { id: 's2', old_stop: 100, new_stop: 52, before: false },
          { id: 's3', old_stop: 52, new_stop: 55, before: false },
        ],
      },
      { from: 1, to: 2 },
    )!
    expect(r.stops).toEqual([
      { id: 's1', old_stop: 45, new_stop: 50 },
      { id: 's2', old_stop: 50, new_stop: 52 },
    ])
    // No earlier move: the first one after the ex-date replaced the original stop.
    expect(restateForSplit({ ...base, originalStop: 90, fills: [fill('a', 'buy', 100, 10, 1)], stops: [{ id: 's', old_stop: 90, new_stop: 52, before: false }] }, { from: 1, to: 2 })!.stops).toEqual([{ id: 's', old_stop: 45, new_stop: 52 }])
  })
})
