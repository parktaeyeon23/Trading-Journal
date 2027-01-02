import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { pendingWindows } from '../../src/data/barBackfill'
import { openAppDb } from '../../src/data/db'
import { LocalRepo } from '../../src/data/repo'
import { applySplit, SplitError, splitsOf, undoSplit } from '../../src/data/splits'
import { addFill, createPlannedTrade, loadAllTrades, loadTrade, moveStop, updateFill } from '../../src/data/trades'

let repo: LocalRepo
let n = 0
beforeEach(async () => {
  repo = new LocalRepo(await openAppDb(`splits-${++n}`))
})

const THIRD = { from: 1, to: 3 }
const view = async (id: string) => {
  const t = (await loadTrade(repo, id))!
  return {
    stop: t.position.original_stop,
    plan: [t.plan!.plan_entry, t.plan!.plan_stop, t.plan!.plan_qty, t.plan!.risk_amount, t.plan!.pyramid_plan],
    fills: t.fills.map((f) => [f.price, f.qty, f.fee, f.pyramid_stage]),
    stops: t.stops.map((m) => [m.old_stop, m.new_stop]),
  }
}

async function bought(risk: number | null = 30_000) {
  const p = await createPlannedTrade(repo, {
    position: { ticker: '123450', market: 'KR', direction: 'long', original_stop: 59_000 },
    plan: { plan_entry: 61_000, plan_stop: 59_000, plan_qty: 15, risk_amount: risk, pyramid_plan: { preset: '50/50', weights: [50, 50], stages: [7, 8] } },
  })
  await addFill(repo, p.id, { ts: '2026-12-08T01:00:00.000Z', side: 'buy', price: 61_000, qty: 7, fee: 64 })
  await addFill(repo, p.id, { ts: '2026-12-08T02:00:00.000Z', side: 'buy', price: 61_000, qty: 8, fee: 73 })
  return p.id
}

describe('share count conversion', () => {
  it('restates the trade, keeps 1R and the pyramid stages, and can sell the new count', async () => {
    const id = await bought()
    const before = (await loadTrade(repo, id))!
    await applySplit(repo, id, '2026-12-09', THIRD)
    const t = (await loadTrade(repo, id))!
    expect(t.summary.pnl.openQty).toBe(45)
    expect(t.summary.pnl.avgCost).toBeCloseTo(20_333.3333, 3)
    expect(t.currentStop).toBeCloseTo(19_666.6667, 3)
    expect(t.summary.oneR).toBe(before.summary.oneR)
    expect(t.summary.qtyDeviationPct).toBe(0)
    expect(t.fills.map((f) => [f.qty, f.fee, f.pyramid_stage])).toEqual([[21, 64, 1], [24, 73, 2]])
    expect(t.plan!.pyramid_plan).toEqual({ preset: '50/50', weights: [21, 24], stages: [21, 24] })
    await addFill(repo, id, { ts: '2026-12-10T01:00:00.000Z', side: 'sell', price: 21_000, qty: 45 })
    expect((await loadTrade(repo, id))!.summary.pnl.realizedGross).toBeCloseTo(45 * 21_000 - 915_000, 4)
  })

  it('keeps 1R when it comes from the first stage instead of a planned risk', async () => {
    const id = await bought(null)
    expect((await loadTrade(repo, id))!.summary.oneR).toBe(14_000) // 7 × 2,000
    await applySplit(repo, id, '2026-12-09', THIRD)
    expect((await loadTrade(repo, id))!.summary.oneR).toBeCloseTo(14_000, 4)
  })

  it('takes it back to the exact numbers', async () => {
    const id = await bought()
    await moveStop(repo, id, 61_000, '본전', '2026-12-08T05:00:00.000Z')
    const before = await view(id)
    await applySplit(repo, id, '2026-12-09', THIRD)
    expect(await splitsOf(repo, id)).toHaveLength(1)
    expect(await view(id)).not.toEqual(before)
    await undoSplit(repo, id)
    expect(await view(id)).toEqual(before)
    expect(await splitsOf(repo, id)).toEqual([])
    await expect(undoSplit(repo, id)).rejects.toThrow(SplitError)
  })

  it('does not overwrite edits or later records on undo', async () => {
    const id = await bought()
    await applySplit(repo, id, '2026-12-09', THIRD)
    const f = (await loadTrade(repo, id))!.fills[0]
    await updateFill(repo, f.id, { ts: f.ts, price: 20_500, qty: f.qty })
    await expect(undoSplit(repo, id)).rejects.toThrow('고친 내용')
    await updateFill(repo, f.id, { ts: f.ts, price: f.price, qty: f.qty })
    await new Promise((r) => setTimeout(r, 5))
    await addFill(repo, id, { ts: '2026-12-10T01:00:00.000Z', side: 'sell', price: 21_000, qty: 10 })
    await expect(undoSplit(repo, id)).rejects.toThrow('추가한')
    expect((await loadTrade(repo, id))!.summary.pnl.openQty).toBe(35)
  })

  it('refuses a date with nothing before it, on the market’s own calendar', async () => {
    const id = await bought()
    await expect(applySplit(repo, id, '2026-12-08', THIRD)).rejects.toThrow('체결이 없어')
    expect(await splitsOf(repo, id)).toEqual([])
  })

  it('reopens a trade whose later sale covered only part of the new shares, and closes it again on undo', async () => {
    const id = await bought()
    await addFill(repo, id, { ts: '2026-12-10T01:00:00.000Z', side: 'sell', price: 21_000, qty: 15 })
    expect((await loadTrade(repo, id))!.position.status).toBe('review_pending')
    await applySplit(repo, id, '2026-12-09', THIRD)
    const t = (await loadTrade(repo, id))!
    expect([t.position.status, t.summary.pnl.openQty]).toEqual(['open', 30])
    await undoSplit(repo, id)
    expect((await loadTrade(repo, id))!.position.status).toBe('review_pending')
  })

  it('refuses when a later sale would exceed the shares left', async () => {
    const p = await createPlannedTrade(repo, { position: { ticker: 'REV', market: 'US', direction: 'long', original_stop: 0.9 }, plan: {} })
    await addFill(repo, p.id, { ts: '2026-12-01T16:00:00.000Z', side: 'buy', price: 1, qty: 100 })
    await addFill(repo, p.id, { ts: '2026-12-10T16:00:00.000Z', side: 'sell', price: 1.1, qty: 50 })
    await expect(applySplit(repo, p.id, '2026-12-05', { from: 10, to: 1 })).rejects.toThrow('보유 수량보다')
    expect((await loadTrade(repo, p.id))!.summary.pnl.openQty).toBe(50)
    expect(await splitsOf(repo, p.id)).toEqual([])
  })

  it('asks again for bars cached in the old share count', async () => {
    const id = await bought()
    for (const date of ['2026-12-08', '2026-12-09']) await repo.put('MarketCache', { id: `KR:123450|${date}`, symbol: 'KR:123450', date, high: 62_000, low: 58_500, close: 60_000 })
    await applySplit(repo, id, '2026-12-09', THIRD)
    await addFill(repo, id, { ts: '2026-12-09T01:00:00.000Z', side: 'sell', price: 21_000, qty: 45 })
    expect(await pendingWindows(repo, await loadAllTrades(repo))).toEqual([{ cacheSymbol: 'KR:123450', from: '2026-12-08', to: '2026-12-09' }])
    for (const date of ['2026-12-08', '2026-12-09']) await repo.put('MarketCache', { id: `KR:123450|${date}`, high: 21_000, low: 19_500, close: 20_000 })
    expect(await pendingWindows(repo, await loadAllTrades(repo))).toEqual([])
  })
})
