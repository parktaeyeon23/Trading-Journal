import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BackendError } from '../../src/data/backend'
import { openAppDb } from '../../src/data/db'
import { loadHoldings, refreshHoldings } from '../../src/data/holdings'
import { LocalRepo } from '../../src/data/repo'
import { addFill, createPlannedTrade } from '../../src/data/trades'

let repo: LocalRepo
let n = 0
beforeEach(async () => {
  repo = new LocalRepo(await openAppDb(`holdings-${++n}`))
})

async function open(ticker: string, market: 'KR' | 'US', ts: string, price: number, qty: number, stop: number) {
  const p = await createPlannedTrade(repo, { position: { ticker, market, direction: 'long', original_stop: stop }, plan: {} })
  await addFill(repo, p.id, { ts, side: 'buy', price, qty })
  return p.id
}
const bar = (symbol: string, date: string, close: number, high = close, low = close) => repo.put('MarketCache', { id: `${symbol}|${date}`, symbol, date, open: close, high, low, close })
const NOW = Date.parse('2026-12-16T08:00:00Z') // KR settled for 12/16; New York before the open

describe('holdings', () => {
  it('values only open positions, at the newest close since the entry', async () => {
    const a = await open('111111', 'KR', '2026-12-10T01:00:00.000Z', 1000, 10, 900)
    const b = await open('NEWB', 'US', '2026-12-15T15:00:00.000Z', 50, 4, 45)
    const sold = await open('SOLD', 'US', '2026-12-10T15:00:00.000Z', 10, 1, 9)
    await addFill(repo, sold, { ts: '2026-12-11T15:00:00.000Z', side: 'sell', price: 11, qty: 1 })
    await createPlannedTrade(repo, { position: { ticker: 'PLAN', market: 'US', direction: 'long' }, plan: {} })
    await bar('KR:111111', '2026-12-10', 1010, 1020, 990)
    await bar('KR:111111', '2026-12-15', 1200)
    await bar('US:NEWB', '2026-12-14', 48) // before the entry: says nothing
    const h = await loadHoldings(repo)
    expect(h.list.map((x) => x.trade.position.id).sort()).toEqual([a, b].sort())
    expect(h.byId.get(a)).toMatchObject({ units: false, price: { date: '2026-12-15', price: 1200 }, now: { money: 2000, pct: 20, r: 2 } })
    expect(h.byId.get(b)).toMatchObject({ price: null, now: null })
  })

  it('shows no number while the bars are in another share count', async () => {
    const a = await open('222222', 'KR', '2026-12-10T01:00:00.000Z', 3000, 10, 2700)
    await bar('KR:222222', '2026-12-10', 1010, 1020, 990) // restated after a 2-for-1 bonus issue
    await bar('KR:222222', '2026-12-15', 1100)
    expect((await loadHoldings(repo)).byId.get(a)).toMatchObject({ units: true, now: null })
  })

  it('asks once per symbol for missing closes, remembers it, and obeys force', async () => {
    await open('111111', 'KR', '2026-12-10T01:00:00.000Z', 1000, 10, 900)
    await open('111111', 'KR', '2026-12-11T01:00:00.000Z', 1000, 10, 900)
    await open('GONE', 'US', '2026-12-10T15:00:00.000Z', 10, 1, 9)
    await open('HAVE', 'US', '2026-12-10T15:00:00.000Z', 10, 1, 9)
    await bar('US:HAVE', '2026-12-15', 12)
    const calls: string[] = []
    const quote = async (s: string) => {
      calls.push(s)
      if (s === 'GONE') throw new BackendError('quote_not_found', 'x')
    }
    const now = () => NOW
    expect(await refreshHoldings(repo, quote, { now })).toEqual({ fetched: 1, unknown: ['GONE'], stopped: null })
    expect([...calls].sort()).toEqual(['111111', 'GONE'])
    expect((await refreshHoldings(repo, quote, { now })).fetched).toBe(0)
    expect(calls).toHaveLength(2)
    expect((await refreshHoldings(repo, quote, { now, force: true })).fetched).toBe(2)
  })

  it('stops on an outage without marking the symbol as asked', async () => {
    await open('AAA', 'US', '2026-12-10T15:00:00.000Z', 10, 1, 9)
    const down = async () => {
      throw new BackendError('network', 'offline')
    }
    expect(await refreshHoldings(repo, down, { now: () => NOW })).toMatchObject({ fetched: 0, stopped: 'offline' })
    expect((await refreshHoldings(repo, async () => {}, { now: () => NOW })).fetched).toBe(1)
  })
})
