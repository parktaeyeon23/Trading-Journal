import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readBuyCheck } from '../../src/core/buyChecks'
import { openAppDb } from '../../src/data/db'
import { ensureDefaults } from '../../src/data/defaults'
import { GasAdapter } from '../../src/data/gasAdapter'
import { LocalRepo } from '../../src/data/repo'
import { readSavedViews, saveView } from '../../src/data/savedViews'
import { buyRulesFor, readRuleMeta, upgradeSetups, writeRuleMeta } from '../../src/data/setups'
import { SyncEngine } from '../../src/data/sync'
import { addFill, createPlannedTrade, deleteTrades, loadTrade, renameSetup, saveBuyCheck } from '../../src/data/trades'
import { loadGas } from '../gas/fakeGas'

let n = 0
const SECRET = 's'.repeat(32)
let gas: any
const engines: SyncEngine[] = []

async function device(upgrade = true) {
  const repo = new LocalRepo(await openAppDb(`setups-${++n}`))
  const engine = new SyncEngine(repo, { isOnline: () => true, onSynced: upgrade ? () => upgradeSetups(repo) : undefined })
  engine.setAdapter(new GasAdapter({ url: 'https://example.test/exec', secret: SECRET }, async (body: string) => gas.call('handleRequest', JSON.parse(body))))
  engines.push(engine)
  return { repo, engine }
}
const texts = async (repo: LocalRepo, setup: string) => (await buyRulesFor(repo, setup)).map((r) => r.text)
const tick = () => new Promise((r) => setTimeout(r, 3))

/** The account as it was on 2026-12-31: the 눌림목 tag replaced by a new Pullback tag, rules and trades left behind. */
async function oldAccount(repo: LocalRepo) {
  for (const [id, name] of [['tag-setup-vcp', 'VCP 돌파'], ['tag-setup-pullback', '눌림목'], ['tag-setup-ep', 'EP']]) await repo.put('Tags', { id, family: 'setup', name })
  const rules: [string, string, string][] = [
    ['rule-vcp-volume', 'VCP 돌파', '돌파일 거래량 50일 평균 2배 이상'],
    ['rule-pullback-count', '눌림목', '1·2차 눌림만 (3차 눌림 제외)'],
    ['rule-pullback-confirm', '눌림목', '반등 확인 후 진입, 실패 시 빠른 손절'],
    ['rule-ep-gap', 'EP', '갭 상승과 거래량 급증 동반'],
    ['own-news', 'EP', '갭 상승을 뒷받침하는 뉴스가 있는가'],
    ['own-orb', 'EP', '진입규칙(ORB)을 준수했는가'],
    ['own-trend', '눌림목', '주식이 상승세인가'],
  ]
  for (const [id, setup, text] of rules) await repo.put('Rules', { id, setup, text, active: true })
  const live = await createPlannedTrade(repo, { position: { ticker: 'A', market: 'KR', direction: 'long', setup: '눌림목', original_stop: 9 }, plan: { plan_entry: 10, plan_qty: 10 } })
  const gone = await createPlannedTrade(repo, { position: { ticker: 'B', market: 'KR', direction: 'long', setup: '눌림목', original_stop: 9 }, plan: {} })
  const other = await createPlannedTrade(repo, { position: { ticker: 'C', market: 'KR', direction: 'long', setup: 'Luk Pullback signal', original_stop: 9 }, plan: {} })
  await deleteTrades(repo, [gone.id])
  await saveView(repo, { name: '눌림', filters: { setup: '눌림목', market: 'KR' } })
  await repo.remove('Tags', 'tag-setup-pullback')
  await repo.put('Tags', { id: 'own-pullback', family: 'setup', name: 'Pullback' })
  return { live, gone, other }
}

beforeEach(() => {
  gas = loadGas()
  gas.call('setupSheets')
  gas.props.set('API_SECRET', SECRET)
})
afterEach(() => engines.splice(0).forEach((e) => e.stop()))

describe('buy checklists on an existing account', () => {
  it('moves 눌림목 to Pullback and gives each setup its timing list, keeping own rules', async () => {
    const { repo } = await device()
    const { live, gone, other } = await oldAccount(repo)
    await upgradeSetups(repo)
    expect((await repo.get('Positions', live.id))!.setup).toBe('Pullback')
    expect(await repo.get('Positions', gone.id)).toMatchObject({ setup: 'Pullback', deleted: true })
    expect((await repo.get('Positions', other.id))!.setup).toBe('Luk Pullback signal')
    expect((await repo.list('Rules')).filter((r) => r.setup === '눌림목')).toEqual([])
    expect((await readSavedViews(repo))[0].filters).toEqual({ setup: 'Pullback', market: 'KR' })
    expect(await texts(repo, 'Pullback')).toEqual(['지지선까지 급락한 뒤 직전 봉 고가를 돌파', '당일 저가에서 3% 넘게 뜨지 않음', '개장 후 15분이 지남', '지수와 섹터도 함께 반등'])
    expect((await buyRulesFor(repo, 'Pullback')).map((r) => r.must)).toEqual([true, true, true, false])
    expect(await texts(repo, 'EP')).toEqual(['개장 15–30분 안에 하루 평균 거래량 도달', '진입규칙(ORB)을 준수했는가', '손절은 당일 저가, 폭은 ADR 1배 이내 (최대 1.5배)'])
    expect(await texts(repo, 'VCP 돌파')).toEqual(['돌파일 거래량 50일 평균 2배 이상', '피벗에서 5% 넘게 뜨기 전에 매수', '손절은 당일 저가, 폭 7% 이내'])
    for (const id of ['own-news', 'own-orb', 'own-trend', 'rule-pullback-count']) expect(await repo.get('Rules', id)).toMatchObject({ active: true, deleted: false })
    for (const id of ['rule-pullback-confirm', 'rule-ep-gap']) expect(await repo.get('Rules', id)).toMatchObject({ active: false, deleted: false })
  })

  it('happens once: later edits, deletions and switching a rule back on stay', async () => {
    const { repo } = await device()
    await oldAccount(repo)
    await upgradeSetups(repo)
    await repo.remove('Rules', 'rule-pullback-open')
    await repo.put('Rules', { id: 'rule-ep-gap', active: true })
    await writeRuleMeta(repo, 'rule-pullback-sync', { must: true })
    const pending = await repo.pendingCount()
    await upgradeSetups(repo)
    expect(await repo.pendingCount()).toBe(pending)
    expect(await texts(repo, 'Pullback')).not.toContain('개장 후 15분이 지남')
    expect((await repo.get('Rules', 'rule-ep-gap'))!.active).toBe(true)
    expect((await readRuleMeta(repo))['rule-pullback-sync']).toEqual({ buy: true, must: true, sort: 3 })
  })

  it('leaves a reworded built-in rule on', async () => {
    const { repo } = await device()
    await oldAccount(repo)
    await repo.put('Rules', { id: 'rule-ep-gap', text: '갭 10% 이상' })
    await upgradeSetups(repo)
    expect((await repo.get('Rules', 'rule-ep-gap'))!.active).toBe(true)
  })

  it('a fresh install starts with the lists; an old 눌림목 tag still in use is renamed in place', async () => {
    const { repo } = await device()
    await ensureDefaults(repo)
    await upgradeSetups(repo)
    expect(await texts(repo, 'EP')).toContain('ORB(시가 범위) 고가 돌파에 매수')
    expect((await texts(repo, 'Pullback')).length).toBe(4)
    const { repo: r2 } = await device()
    await r2.put('Tags', { id: 'tag-setup-pullback', family: 'setup', name: '눌림목' })
    const p = await createPlannedTrade(r2, { position: { ticker: 'A', market: 'KR', direction: 'long', setup: '눌림목' }, plan: {} })
    await upgradeSetups(r2)
    expect((await r2.get('Tags', 'tag-setup-pullback'))!.name).toBe('Pullback')
    expect((await r2.get('Positions', p.id))!.setup).toBe('Pullback')
  })

  it('two devices: the second never writes over the first, and catches up its own old-name trade', async () => {
    const a = await device(false)
    const { live } = await oldAccount(a.repo)
    await a.engine.syncNow()
    const b = await device(false)
    await b.engine.syncNow()
    // b (still on the old version) plans a trade under the old name while a updates and is edited.
    const late = await createPlannedTrade(b.repo, { position: { ticker: 'D', market: 'US', direction: 'long', setup: '눌림목' }, plan: {} })
    await tick()
    await upgradeSetups(a.repo)
    await a.repo.put('Rules', { id: 'rule-ep-volume', text: '첫 30분 거래량이 하루 평균 이상' })
    await a.repo.put('Positions', { id: live.id, ticker_name: '가나다' })
    await a.engine.syncNow()
    await tick()
    const b2 = new SyncEngine(b.repo, { isOnline: () => true, onSynced: () => upgradeSetups(b.repo) })
    b2.setAdapter(new GasAdapter({ url: 'https://example.test/exec', secret: SECRET }, async (body: string) => gas.call('handleRequest', JSON.parse(body))))
    engines.push(b2)
    const r = await b2.syncNow()
    expect(r).toMatchObject({ rejected: 0, conflicts: 0 })
    await b2.syncNow()
    await a.engine.syncNow()
    for (const repo of [a.repo, b.repo]) {
      expect(await repo.get('Positions', live.id)).toMatchObject({ setup: 'Pullback', ticker_name: '가나다' })
      expect((await repo.get('Positions', late.id))!.setup).toBe('Pullback')
      expect((await repo.get('Rules', 'rule-ep-volume'))!.text).toBe('첫 30분 거래량이 하루 평균 이상')
    }
  })
})

describe('saving the answers', () => {
  it('keeps them with the plan next to the condition, through the backend', async () => {
    const { repo, engine } = await device()
    const p = await createPlannedTrade(repo, { position: { ticker: 'A', market: 'KR', direction: 'long', setup: 'EP', original_stop: 9 }, plan: { plan_entry: 10, plan_qty: 10, pre_condition: { sleep: 4 } } })
    await addFill(repo, p.id, { ts: '2026-12-31T01:00:00.000Z', side: 'buy', price: 10, qty: 10 })
    await saveBuyCheck(repo, p.id, { setup: 'EP', items: { a: true, b: false }, at: '2026-12-31T01:00:00.000Z' })
    const report = await engine.syncNow()
    expect(report!.rejected).toBe(0)
    const other = await device()
    await other.engine.syncNow()
    const plan = (await loadTrade(other.repo, p.id))!.plan!
    expect(plan.pre_condition).toMatchObject({ sleep: 4 })
    expect(readBuyCheck(plan.pre_condition)).toEqual({ setup: 'EP', items: { a: true, b: false }, at: '2026-12-31T01:00:00.000Z' })
  })

  it('does nothing without a plan, and renameSetup leaves other setups alone', async () => {
    const { repo } = await device()
    const p = await repo.put('Positions', { ticker: 'A', market: 'KR', direction: 'long', status: 'open', setup: 'EP' })
    await saveBuyCheck(repo, p.id, { setup: 'EP', items: {}, at: null })
    expect(await repo.list('Plans')).toEqual([])
    await renameSetup(repo, 'X', 'Y')
    expect((await repo.get('Positions', p.id))!.setup).toBe('EP')
  })
})
