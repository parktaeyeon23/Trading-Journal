import { describe, expect, it } from 'vitest'
import { firstTarget, overPlan, targetTaken } from '../../src/core/target'

describe('first target (3R, a third)', () => {
  it('long: entry + 3 × (entry − stop)', () => {
    expect(firstTarget({ direction: 'long', entry: 100, stop: 95, qty: 90 })).toEqual({ price: 115, qty: 30 })
    expect(firstTarget({ direction: 'long', entry: 61_000, stop: 59_000, qty: 16 })).toEqual({ price: 67_000, qty: 5 })
  })
  it('short: entry − 3 × (stop − entry), null when that is below zero', () => {
    expect(firstTarget({ direction: 'short', entry: 100, stop: 105, qty: 10 })).toEqual({ price: 85, qty: 3 })
    expect(firstTarget({ direction: 'short', entry: 10, stop: 14, qty: 10 })).toBeNull()
  })
  it('sells at least one share; null without a stop, a size, or with the stop on the wrong side', () => {
    expect(firstTarget({ direction: 'long', entry: 100, stop: 95, qty: 1 })!.qty).toBe(1)
    expect(firstTarget({ direction: 'long', entry: 100, stop: null, qty: 10 })).toBeNull()
    expect(firstTarget({ direction: 'long', entry: 100, stop: 95, qty: NaN })).toBeNull()
    expect(firstTarget({ direction: 'long', entry: NaN, stop: 95, qty: 10 })).toBeNull()
    expect(firstTarget({ direction: 'long', entry: 100, stop: 105, qty: 10 })).toBeNull()
  })
  it('is taken once something sold at the target or better', () => {
    const buy = { id: 'b', ts: '2026-10-01T00:00:00Z', side: 'buy' as const, price: 100, qty: 9 }
    const sell = (price: number) => ({ id: 's', ts: '2026-10-02T00:00:00Z', side: 'sell' as const, price, qty: 3 })
    expect(targetTaken('long', [buy], 115)).toBe(false)
    expect(targetTaken('long', [buy, sell(114)], 115)).toBe(false)
    expect(targetTaken('long', [buy, sell(115)], 115)).toBe(true)
    expect(targetTaken('short', [{ ...sell(100) }, { ...buy, price: 85 }], 85)).toBe(true)
  })
})

describe('more than planned', () => {
  it('counts shares past the planned size', () => {
    expect(overPlan(100, 62, 38)).toBe(0)
    expect(overPlan(100, 62, 40)).toBe(2)
    expect(overPlan(100, 0, 150)).toBe(50)
  })
  it('says nothing without a plan or a quantity', () => {
    expect(overPlan(null, 0, 150)).toBe(0)
    expect(overPlan(0, 0, 150)).toBe(0)
    expect(overPlan(100, 120, NaN)).toBe(0)
  })
})
