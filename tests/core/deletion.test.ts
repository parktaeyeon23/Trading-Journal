import { describe, expect, it } from 'vitest'
import { deletionImpact } from '../../src/core/deletion'

describe('deletionImpact', () => {
  it('counts plans, fills and open trades, and keeps currencies apart', () => {
    expect(
      deletionImpact([
        { market: 'KR', fills: 0, openQty: 0, net: 0 },
        { market: 'KR', fills: 3, openQty: 0, net: 1_300_000 },
        { market: 'KR', fills: 2, openQty: 0, net: -300_000 },
        { market: 'US', fills: 1, openQty: 10, net: 0 },
        { market: 'US', fills: 2, openQty: 0, net: -84.6 },
      ]),
    ).toEqual({ trades: 5, plansOnly: 1, fills: 8, open: 1, netKRW: 1_000_000, netUSD: -84.6 })
    expect(deletionImpact([])).toEqual({ trades: 0, plansOnly: 0, fills: 0, open: 0, netKRW: 0, netUSD: 0 })
  })
})
