import { describe, expect, it } from 'vitest'
import { asOfLabel, holdingTotal, lastPrice, lastSession, needsQuote, settledAt, unrealized } from '../../src/core/holdings'
import { positionPnl } from '../../src/core/pnl'

const at = (s: string) => Date.parse(s)
const H = 3600_000

describe('sessions', () => {
  it('knows when a close is settled, in both New York offsets', () => {
    expect(new Date(settledAt('2026-12-30', 'KR')).toISOString()).toBe('2026-12-30T06:50:00.000Z')
    expect(new Date(settledAt('2026-12-30', 'US')).toISOString()).toBe('2026-12-30T21:20:00.000Z') // −5h
    expect(new Date(settledAt('2026-07-01', 'US')).toISOString()).toBe('2026-07-01T20:20:00.000Z') // −4h
  })

  it('finds the latest settled weekday', () => {
    expect(lastSession('KR', at('2026-12-30T06:49:00Z'))).toBe('2026-12-29')
    expect(lastSession('KR', at('2026-12-30T06:50:00Z'))).toBe('2026-12-30')
    // Saturday 08:00 in Seoul = Friday 18:00 in New York
    expect(lastSession('US', at('2026-12-18T23:00:00Z'))).toBe('2026-12-18')
    expect(lastSession('KR', at('2026-12-20T03:00:00Z'))).toBe('2026-12-18') // Sunday → Friday
    expect(lastSession('US', at('2026-12-21T14:00:00Z'))).toBe('2026-12-18') // Monday before the open
  })
})

describe('lastPrice', () => {
  const bar = (date: string, close: number | null, updated_at: string) => ({ date, close, updated_at })
  it('takes the newest close and tells a close from a price saved during the session', () => {
    const bars = [bar('2026-12-29', 90, '2026-12-29T08:00:00Z'), bar('2026-12-30', 100, '2026-12-30T05:00:00Z'), bar('2026-12-31', null, '2026-12-31T00:00:00Z')]
    expect(lastPrice(bars, 'KR')).toEqual({ date: '2026-12-30', price: 100, final: false, savedAt: '2026-12-30T05:00:00Z' })
    expect(lastPrice([bar('2026-12-30', 100, '2026-12-30T07:00:00Z')], 'KR')).toMatchObject({ final: true })
    // Same bar asked again after the close: nothing changed on the server, but it is the close now.
    expect(lastPrice(bars, 'KR', at('2026-12-30T07:00:00Z'))).toMatchObject({ final: true })
    expect(lastPrice([], 'KR')).toBeNull()
  })
})

describe('needsQuote', () => {
  const now = at('2026-12-30T07:30:00Z') // KR 12/30 settled at 06:50Z
  const fin = { date: '2026-12-30', price: 1, final: true, savedAt: '' }
  it('asks only while the latest close is missing', () => {
    expect(needsQuote('KR', fin, 0, now)).toBe(false)
    expect(needsQuote('KR', { ...fin, final: false }, 0, now)).toBe(true)
    expect(needsQuote('KR', { ...fin, date: '2026-12-29' }, 0, now)).toBe(true)
    expect(needsQuote('KR', null, 0, now)).toBe(true)
  })
  it('does not ask for a price during the session', () => {
    expect(needsQuote('KR', { ...fin, date: '2026-12-29' }, 0, at('2026-12-30T03:00:00Z'))).toBe(false)
  })
  it('waits an hour between tries and gives up on holidays until the next session', () => {
    const old = { ...fin, date: '2026-12-29' }
    expect(needsQuote('KR', old, now - 0.5 * H, now)).toBe(false)
    expect(needsQuote('KR', old, now - 0.5 * H, now + 0.6 * H)).toBe(true)
    const holiday = at('2026-12-30T10:00:00Z') // asked 3 h after the close, still no bar
    expect(needsQuote('KR', old, holiday, holiday + 5 * H)).toBe(false)
    expect(needsQuote('KR', old, holiday, at('2026-12-31T07:00:00Z'))).toBe(true)
  })
})

describe('unrealized', () => {
  it('counts the entry costs still carried, in money, percent and R', () => {
    const fills = [
      { id: 'a', ts: '2026-12-01T01:00:00Z', side: 'buy' as const, price: 100, qty: 10, fee: 10 },
      { id: 'b', ts: '2026-12-02T01:00:00Z', side: 'sell' as const, price: 110, qty: 4, fee: 1 },
    ]
    const p = positionPnl('long', fills)
    expect(p.openFees).toBe(6)
    // (120 − 100) × 6 − 6 = 114; cost 600; 1R = 50
    expect(unrealized({ direction: 'long', openQty: p.openQty, avgCost: p.avgCost, openFees: p.openFees, oneR: 50 }, 120)).toEqual({ money: 114, pct: 19, r: 2.28 })
    // Realized + unrealized at 120 = selling the rest at 120 for free.
    expect(p.realizedNet + 114).toBeCloseTo(positionPnl('long', [...fills, { id: 'c', ts: '2026-12-03T01:00:00Z', side: 'sell', price: 120, qty: 6 }]).realizedNet, 9)
  })
  it('flips for shorts and refuses nonsense', () => {
    expect(unrealized({ direction: 'short', openQty: 5, avgCost: 20, openFees: 0, oneR: null }, 18)).toEqual({ money: 10, pct: 10, r: null })
    expect(unrealized({ direction: 'long', openQty: 0, avgCost: 0, openFees: 0, oneR: 1 }, 18)).toBeNull()
  })
})

describe('holdingTotal', () => {
  const kr = { market: 'KR' as const, now: { money: 50_000, pct: 1, r: 0.5 }, date: '2026-12-30' }
  const us = { market: 'US' as const, now: { money: -20, pct: -1, r: null }, date: '2026-12-30' }
  it('keeps currencies apart and converts at the price date', () => {
    expect(holdingTotal([kr, us, { market: 'US', now: null, date: null }], { '2026-12-29': 1400 })).toEqual({ count: 3, valued: 2, KRW: 50_000, USD: -20, inKrw: 22_000, r: 0.5 })
  })
  it('has no won total without a rate, and no totals without prices', () => {
    expect(holdingTotal([kr, us], {})).toMatchObject({ inKrw: null, USD: -20 })
    expect(holdingTotal([{ market: 'KR', now: null, date: null }], {})).toEqual({ count: 1, valued: 0, KRW: null, USD: null, inKrw: null, r: null })
  })
})

it('labels the price dates, with a clock time for prices that are not a close yet', () => {
  const clock = (iso: string) => `<${iso}>`
  const c = (date: string, final = true, savedAt = 'x') => ({ date, final, savedAt })
  expect(asOfLabel([], clock)).toBe('')
  expect(asOfLabel([c('2026-12-30')], clock)).toBe('12/30 종가')
  expect(asOfLabel([c('2026-12-31'), c('2026-12-30'), c('2026-12-31')], clock)).toBe('12/30–12/31 종가')
  expect(asOfLabel([c('2026-12-31', false, 't2'), c('2026-12-31', false, 't1'), c('2026-12-30')], clock)).toBe('12/30 종가 · <t1> 장중')
})
