import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { gradeExecution } from '../../src/core/grade'
import { autoChecks, BUILTIN_CHECKS } from '../../src/core/trade'
import { openAppDb } from '../../src/data/db'
import { ensureDefaults } from '../../src/data/defaults'
import { openRiskItems } from '../../src/data/queries'
import { LocalRepo } from '../../src/data/repo'
import {
  addFill,
  createPlannedTrade,
  createUnplannedTrade,
  deleteTrades,
  loadDeletedTrades,
  restoreTrades,
  DONT_RULES,
  loadAllTrades,
  loadTrade,
  moveStop,
  removeFill,
  updateFill,
  updateFillTimes,
  updateStopMove,
  FillOrderError,
  rulesForSetup,
  saveReview,
  setReasonTags,
} from '../../src/data/trades'

let repo: LocalRepo
let n = 0
beforeEach(async () => {
  repo = new LocalRepo(await openAppDb(`trades-${++n}`))
})

const ts = (d: string) => `2026-10-0${d}T13:00:00.000Z`

async function crdoPlan() {
  return createPlannedTrade(repo, {
    position: { ticker: 'CRDO', market: 'US', direction: 'long', setup: 'VCP 돌파', original_stop: 69.8 },
    plan: { thesis: '3주 수축 후 피벗 돌파', plan_entry: 72.4, plan_stop: 69.8, plan_qty: 162, rpt_pct: 1.25, risk_amount: 421, pyramid_plan: { weights: [50, 30, 20] } },
  })
}

describe('trade lifecycle', () => {
  it('plan → pyramid buys → stop move → scaled exits → review → done', async () => {
    const p = await crdoPlan()
    expect((await loadTrade(repo, p.id))!.position.status).toBe('planned')

    await addFill(repo, p.id, { ts: ts('2'), side: 'buy', price: 72.55, qty: 81 })
    await addFill(repo, p.id, { ts: ts('5'), side: 'buy', price: 74.1, qty: 49 })
    let t = (await loadTrade(repo, p.id))!
    expect(t.position.status).toBe('open')
    expect(t.fills.map((f) => f.pyramid_stage)).toEqual([1, 2])

    await moveStop(repo, p.id, 71.9, '2차 진입 후 본전 근처')
    t = (await loadTrade(repo, p.id))!
    expect(t.currentStop).toBe(71.9)
    expect(t.position.original_stop).toBe(69.8) // R stays on the original stop
    expect(t.stops[0]).toMatchObject({ old_stop: 69.8, new_stop: 71.9 })

    await addFill(repo, p.id, { ts: ts('6'), side: 'sell', price: 75, qty: 60 })
    expect((await loadTrade(repo, p.id))!.position.status).toBe('open')
    await addFill(repo, p.id, { ts: ts('7'), side: 'sell', price: 72.05, qty: 70 })
    t = (await loadTrade(repo, p.id))!
    expect(t.position.status).toBe('review_pending')
    expect(t.summary.oneR).toBe(421)
    expect(t.summary.r).toBeCloseTo(t.summary.pnl.realizedNet / 421, 12)

    const auto = autoChecks({ direction: 'long', originalStop: 69.8, plan: t.plan, fills: t.fills })
    const checklist = { ...auto, 'rule-vcp-volume': true } as Record<string, boolean>
    const g = gradeExecution(checklist, false)
    await saveReview(repo, p.id, {
      checklist,
      grade: g.grade,
      good: '계획 가격 근처 진입',
      improve: '손절을 너무 빨리 올림',
      next_rule: '2차 진입 직후 손절 올리지 않기',
      promoted_rule: true,
      mistakeTagIds: ['tag-mistake-early-stop-move'],
      emotionTags: [{ tagId: 'tag-emotion-impatient', phase: 'hold' }],
    })
    t = (await loadTrade(repo, p.id))!
    expect(t.position.status).toBe('done')
    expect(t.review).toMatchObject({ grade: 'A', checklist: { [BUILTIN_CHECKS.entry]: true } })
    expect(t.tags.map((x) => [x.tag_id, x.phase ?? null]).sort()).toEqual([
      ['tag-emotion-impatient', 'hold'],
      ['tag-mistake-early-stop-move', null],
    ])
    const dont = (await repo.list('Rules')).filter((r) => r.setup === DONT_RULES)
    expect(dont.map((r) => r.text)).toEqual(['2차 진입 직후 손절 올리지 않기'])
  })

  it('editing a review swaps tags instead of piling them up', async () => {
    const p = await crdoPlan()
    await addFill(repo, p.id, { ts: ts('2'), side: 'buy', price: 72.4, qty: 10 })
    await addFill(repo, p.id, { ts: ts('3'), side: 'sell', price: 74, qty: 10 })
    const base = { checklist: {}, grade: null, good: null, improve: null, next_rule: null, promoted_rule: false, emotionTags: [] }
    await saveReview(repo, p.id, { ...base, mistakeTagIds: ['tag-mistake-chase', 'tag-mistake-fomo'] })
    await saveReview(repo, p.id, { ...base, mistakeTagIds: ['tag-mistake-fomo'] })
    const t = (await loadTrade(repo, p.id))!
    expect(t.tags.map((x) => x.tag_id)).toEqual(['tag-mistake-fomo'])
    expect((await repo.listByPosition('Reviews', p.id)).length).toBe(1)
  })

  it('deleting the exit reopens the position', async () => {
    const p = await crdoPlan()
    await addFill(repo, p.id, { ts: ts('2'), side: 'buy', price: 72.4, qty: 10 })
    const sell = await addFill(repo, p.id, { ts: ts('3'), side: 'sell', price: 74, qty: 10 })
    expect((await loadTrade(repo, p.id))!.position.status).toBe('review_pending')
    await removeFill(repo, sell.id)
    const t = (await loadTrade(repo, p.id))!
    expect(t.position.status).toBe('open')
    expect(t.fills).toHaveLength(1)
  })

  it('a fill typed without a plan opens a no-plan position', async () => {
    const p = await createUnplannedTrade(repo, { ticker: '042700', market: 'KR', direction: 'long', fill: { ts: ts('7'), side: 'buy', price: 98500, qty: 10 } })
    const t = (await loadTrade(repo, p.id))!
    expect(t.position).toMatchObject({ no_plan: true, status: 'open' })
    expect(t.fills[0].pyramid_stage).toBeNull()
    expect(gradeExecution(autoChecks({ direction: 'long', originalStop: null, plan: null, fills: t.fills }) as never, true).grade).not.toBe('A')
  })

  it('lists every live trade', async () => {
    await crdoPlan()
    await crdoPlan()
    expect(await loadAllTrades(repo)).toHaveLength(2)
  })
})

describe('defaults', () => {
  it('seeds tags and rules once with fixed ids and respects deletions', async () => {
    await ensureDefaults(repo)
    await ensureDefaults(repo)
    const tags = await repo.list('Tags')
    expect(tags.filter((t) => t.family === 'mistake').map((t) => t.name)).toContain('추격매수')
    expect(new Set(tags.map((t) => t.id)).size).toBe(tags.length)
    await repo.remove('Tags', 'tag-mistake-fomo')
    await ensureDefaults(repo)
    expect((await repo.get('Tags', 'tag-mistake-fomo'))!.deleted).toBe(true)
    const rules = await repo.list('Rules')
    expect(rulesForSetup(rules, 'Pullback').map((r) => r.text)).toContain('1·2차 눌림만 (3차 눌림 제외)')
    expect(rulesForSetup(rules, null)).toEqual([])
  })
})

describe('reason tags', () => {
  it('are set on the plan and survive a review that edits mistake tags', async () => {
    await ensureDefaults(repo)
    const p = await createPlannedTrade(repo, {
      position: { ticker: 'CRDO', market: 'US', direction: 'long', setup: 'VCP 돌파', original_stop: 69.8 },
      plan: { plan_entry: 72.4, plan_qty: 10 },
    })
    await setReasonTags(repo, p.id, ['tag-reason-volume', 'tag-reason-rs'])
    await setReasonTags(repo, p.id, ['tag-reason-rs', 'tag-reason-tight'])
    const ids = async () => (await loadTrade(repo, p.id))!.tags.map((t) => t.tag_id).sort()
    expect(await ids()).toEqual(['tag-reason-rs', 'tag-reason-tight'])
    await addFill(repo, p.id, { ts: ts('2'), side: 'buy', price: 72.4, qty: 10 })
    await addFill(repo, p.id, { ts: ts('3'), side: 'sell', price: 75, qty: 10 })
    await saveReview(repo, p.id, { checklist: { a: true }, grade: 'A', good: null, improve: null, next_rule: null, promoted_rule: false, mistakeTagIds: ['tag-mistake-chase'], emotionTags: [] })
    expect(await ids()).toEqual(['tag-mistake-chase', 'tag-reason-rs', 'tag-reason-tight'])
  })
})

describe('editing fills and stop moves later', () => {
  it('re-stages entries in time order and re-derives status when a time is fixed', async () => {
    const p = await crdoPlan()
    // Entered the next day, out of order: the 2nd buy first, then the 1st.
    await addFill(repo, p.id, { ts: ts('5'), side: 'buy', price: 74.1, qty: 49 })
    await addFill(repo, p.id, { ts: ts('2'), side: 'buy', price: 72.55, qty: 81 })
    let t = (await loadTrade(repo, p.id))!
    expect(t.fills.map((f) => [f.price, f.pyramid_stage])).toEqual([
      [72.55, 1],
      [74.1, 2],
    ])
    await addFill(repo, p.id, { ts: ts('7'), side: 'sell', price: 75, qty: 130 })
    expect((await loadTrade(repo, p.id))!.position.status).toBe('review_pending')

    // Fix the first buy's time to after the second: the stages follow the new order.
    // (Stage 1 is 81 shares of the 162 plan, so 49 first leaves stage 1 still open.)
    const first = t.fills[0]
    await updateFill(repo, first.id, { ts: ts('6'), price: 72.55, qty: 81 })
    t = (await loadTrade(repo, p.id))!
    expect(t.fills.map((f) => [f.price, f.pyramid_stage])).toEqual([
      [74.1, 1],
      [72.55, 1],
      [75, null],
    ])
    // Quantity fix that leaves shares open → back to open.
    await updateFill(repo, t.fills[2].id, { ts: ts('7'), price: 75, qty: 100 })
    expect((await loadTrade(repo, p.id))!.position.status).toBe('open')
  })

  it('refuses edits that would sell more than was held at that time', async () => {
    const p = await crdoPlan()
    const buy = await addFill(repo, p.id, { ts: ts('2'), side: 'buy', price: 72, qty: 100 })
    const sell = await addFill(repo, p.id, { ts: ts('4'), side: 'sell', price: 75, qty: 100 })
    await expect(updateFill(repo, sell.id, { ts: ts('1'), price: 75, qty: 100 })).rejects.toBeInstanceOf(FillOrderError)
    await expect(updateFill(repo, buy.id, { ts: ts('2'), price: 72, qty: 50 })).rejects.toBeInstanceOf(FillOrderError)
    await expect(addFill(repo, p.id, { ts: ts('1'), side: 'sell', price: 70, qty: 10 })).rejects.toBeInstanceOf(FillOrderError)
    await expect(removeFill(repo, buy.id)).rejects.toBeInstanceOf(FillOrderError)
    // Nothing changed.
    expect((await loadTrade(repo, p.id))!.fills.map((f) => f.qty)).toEqual([100, 100])
  })

  it('moves the times of several fills together, and only if the order still works', async () => {
    const p = await crdoPlan()
    const b1 = await addFill(repo, p.id, { ts: ts('3'), side: 'buy', price: 72.55, qty: 81, memo: '1차' })
    const b2 = await addFill(repo, p.id, { ts: ts('4'), side: 'buy', price: 74.1, qty: 49 })
    const s = await addFill(repo, p.id, { ts: ts('5'), side: 'sell', price: 75, qty: 130 })
    // One by one this would sell first: the exit moves before the entries' old times.
    await expect(updateFillTimes(repo, p.id, new Map([[s.id, ts('2')]]))).rejects.toBeInstanceOf(FillOrderError)
    await updateFillTimes(repo, p.id, new Map([[s.id, '2026-10-02T15:00:00.000Z'], [b1.id, '2026-10-02T14:00:00.000Z'], [b2.id, ts('2')]]))
    const t = (await loadTrade(repo, p.id))!
    expect(t.fills.map((f) => [f.price, f.qty, f.memo ?? null, f.pyramid_stage])).toEqual([
      [74.1, 49, null, 1],
      [72.55, 81, '1차', 1],
      [75, 130, null, null],
    ])
    expect(t.position.status).toBe('review_pending')
    // Same times again: nothing is written.
    const pendingBefore = (await repo.get('Fills', b1.id))!.updated_at
    await updateFillTimes(repo, p.id, new Map([[b1.id, '2026-10-02T14:00:00.000Z']]))
    expect((await repo.get('Fills', b1.id))!.updated_at).toBe(pendingBefore)
  })

  it('records a back-dated stop move against the stop in force then, and can fix it', async () => {
    const p = await crdoPlan()
    await addFill(repo, p.id, { ts: ts('2'), side: 'buy', price: 72.55, qty: 81 })
    await moveStop(repo, p.id, 71.9, '본전 근처', ts('5'))
    const early = await moveStop(repo, p.id, 70.5, '1차 상향', ts('3'))
    expect(early.old_stop).toBe(69.8)
    let t = (await loadTrade(repo, p.id))!
    expect(t.stops.map((m) => m.new_stop)).toEqual([70.5, 71.9])
    expect(t.currentStop).toBe(71.9)
    await updateStopMove(repo, early.id, { ts: ts('6'), new_stop: 72.2, reason: '고점 갱신 후' })
    t = (await loadTrade(repo, p.id))!
    expect(t.currentStop).toBe(72.2)
    expect(t.position.original_stop).toBe(69.8) // R stays on the original stop
  })
})

describe('shared reads', () => {
  it('loadAllTrades hands back the same result until a trade entity changes', async () => {
    const p = await createUnplannedTrade(repo, { ticker: '042700', market: 'KR', direction: 'long', fill: { side: 'buy', price: 100, qty: 10, ts: '2026-10-01T01:00:00.000Z' } })
    const a = loadAllTrades(repo)
    expect(loadAllTrades(repo)).toBe(a)
    // Unrelated entities (settings, market data) don't invalidate it.
    await repo.put('Settings', { key: 'x', value: '1' })
    await repo.put('MarketCache', { id: 'IDX:USDKRW|2026-10-01', symbol: 'IDX:USDKRW', date: '2026-10-01', open: 1, high: 1, low: 1, close: 1 })
    expect(loadAllTrades(repo)).toBe(a)
    await addFill(repo, p.id, { side: 'sell', price: 110, qty: 10, ts: '2026-10-02T01:00:00.000Z' })
    const b = loadAllTrades(repo)
    expect(b).not.toBe(a)
    expect((await b)[0].fills).toHaveLength(2)
  })

  it('rows pulled from the server also invalidate it', async () => {
    const a = loadAllTrades(repo)
    expect(await a).toHaveLength(0)
    const t = '2026-10-01T00:00:00.000Z'
    await repo.applyServerRows('Positions', [{ id: 'p1', created_at: t, updated_at: t, deleted: false, ticker: 'CRDO', market: 'US', direction: 'long', status: 'open' } as any])
    expect(await loadAllTrades(repo)).toHaveLength(1)
  })

  it('listSymbol reads one symbol through the index, oldest first, without deleted rows', async () => {
    const bar = (symbol: string, date: string) => ({ id: `${symbol}|${date}`, symbol, date, open: 1, high: 1, low: 1, close: 1 })
    await repo.put('MarketCache', bar('KR:042700', '2026-10-02'))
    await repo.put('MarketCache', bar('KR:042700', '2026-10-01'))
    await repo.put('MarketCache', bar('KR:0427001', '2026-10-01'))
    await repo.put('MarketCache', bar('IDX:USDKRW', '2026-10-01'))
    await repo.remove('MarketCache', 'KR:042700|2026-10-02')
    await repo.put('MarketCache', bar('KR:042700', '2026-10-03'))
    expect((await repo.listSymbol('KR:042700')).map((b) => b.date)).toEqual(['2026-10-01', '2026-10-03'])
  })
})

describe('deleting trades', () => {
  it('takes the trade out of every read, keeps its records, and restores it whole', async () => {
    const p = await crdoPlan()
    await addFill(repo, p.id, { ts: ts('2'), side: 'buy', price: 72.55, qty: 81 })
    await addFill(repo, p.id, { ts: ts('3'), side: 'sell', price: 75, qty: 81 })
    await repo.put('ChartImages', { position_id: p.id, slot: 'exit', file_id: 'drive-1' })
    const keep = await crdoPlan()
    const before = (await loadTrade(repo, p.id))!

    await deleteTrades(repo, [p.id])
    expect(await loadTrade(repo, p.id)).toBeNull()
    expect((await loadAllTrades(repo)).map((t) => t.position.id)).toEqual([keep.id])
    const gone = await loadDeletedTrades(repo)
    expect(gone.map((t) => t.position.id)).toEqual([p.id])
    expect(gone[0].fills).toHaveLength(2)
    // The server trashes a Drive picture when its ChartImages row is deleted, so that row must stay live.
    expect(await repo.listByPosition('ChartImages', p.id)).toHaveLength(1)

    await restoreTrades(repo, [p.id])
    const { position, ...rest } = (await loadTrade(repo, p.id))!
    const { position: was, ...restBefore } = before
    expect(rest).toEqual(restBefore)
    expect(position).toEqual({ ...was, updated_at: position.updated_at })
    expect(await loadDeletedTrades(repo)).toEqual([])
  })

  it('leaves an open trade out of open risk and queues the change for sync', async () => {
    const p = await crdoPlan()
    await addFill(repo, p.id, { ts: ts('2'), side: 'buy', price: 72.55, qty: 81 })
    const accounts = { KR: 0, US: 50_000 }
    expect(await openRiskItems(repo, accounts)).toHaveLength(1)
    await deleteTrades(repo, [p.id])
    expect(await openRiskItems(repo, accounts)).toHaveLength(0)
    const last = (await repo.pendingEntries()).at(-1)!
    expect([last.entity, last.id, last.row.deleted]).toEqual(['Positions', p.id, true])
  })

  it('ignores trades that are already deleted, live or unknown', async () => {
    const p = await crdoPlan()
    await restoreTrades(repo, [p.id, 'nope'])
    await deleteTrades(repo, [p.id, p.id, 'nope'])
    expect(await loadDeletedTrades(repo)).toHaveLength(1)
  })
})
