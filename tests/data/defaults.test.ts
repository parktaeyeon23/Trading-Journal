import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openAppDb } from '../../src/data/db'
import { ensureDefaults, SEED_AT } from '../../src/data/defaults'
import { GasAdapter } from '../../src/data/gasAdapter'
import { LocalRepo } from '../../src/data/repo'
import { buyRulesFor, syncHooks, writeRuleMeta } from '../../src/data/setups'
import { SyncEngine } from '../../src/data/sync'
import { createPlannedTrade, setReasonTags } from '../../src/data/trades'
import { loadGas } from '../gas/fakeGas'

let n = 0
const SECRET = 's'.repeat(32)
let gas: any
const engines: SyncEngine[] = []

/** A device as the app starts it: defaults in place, backend not connected until the first syncNow. */
async function device() {
  const repo = new LocalRepo(await openAppDb(`defaults-${++n}`))
  await ensureDefaults(repo)
  const engine = new SyncEngine(repo, { isOnline: () => true, ...syncHooks(repo) })
  engine.setAdapter(new GasAdapter({ url: 'https://example.test/exec', secret: SECRET }, async (body: string) => gas.call('handleRequest', JSON.parse(body))))
  engines.push(engine)
  return { repo, engine }
}
const server = (entity: string) => new Map((gas.call('handleRequest', { secret: SECRET, action: 'pullAll' }).data[entity] as any[]).map((r) => [r.id, r]))
const tick = () => new Promise((r) => setTimeout(r, 3))
/** Everything a sync has to get out of the way. */
async function settle(d: Awaited<ReturnType<typeof device>>) {
  const first = await d.engine.syncNow()
  await d.engine.syncNow()
  expect(first).toMatchObject({ conflicts: 0, rejected: 0 })
  expect(await d.repo.pendingCount()).toBe(0)
  expect(await d.repo.conflictCount()).toBe(0)
}

beforeEach(() => {
  gas = loadGas()
  gas.call('setupSheets')
  gas.props.set('API_SECRET', SECRET)
})
afterEach(() => engines.splice(0).forEach((e) => e.stop()))

describe('defaults on a brand-new account', () => {
  it('are usable offline without waiting for upload, then go up with the first sync', async () => {
    const a = await device()
    expect((await a.repo.list('Tags')).length).toBe(22)
    expect(await a.repo.pendingCount()).toBe(0)
    // Used before the backend is connected: the tag must reach the sheet before what points to it.
    const p = await createPlannedTrade(a.repo, { position: { ticker: 'A', market: 'KR', direction: 'long', setup: 'EP' }, plan: {} })
    await setReasonTags(a.repo, p.id, ['tag-reason-rs'])
    await settle(a)
    expect(server('Tags').size).toBe(22)
    expect([...server('PositionTags').values()]).toHaveLength(1)
    expect([...server('Rules').values()].every((r) => r.updated_at > SEED_AT)).toBe(true)
    expect((await buyRulesFor(a.repo, 'EP')).length).toBe(3)
  })
})

describe('a new device on an existing account', () => {
  async function existing() {
    const a = await device()
    await settle(a)
    await tick()
    await a.repo.remove('Tags', 'tag-mistake-fomo')
    await a.repo.remove('Rules', 'rule-vcp-regime')
    await a.repo.put('Rules', { id: 'rule-ep-volume', text: '첫 30분 거래량이 하루 평균 이상' })
    await a.repo.put('Tags', { id: 'tag-setup-pullback', name: '눌림' })
    await writeRuleMeta(a.repo, 'rule-ep-stop', { must: false })
    await settle(a)
    await tick()
    return a
  }

  it('takes the account\'s tags and rules as they are, and sends none of its own', async () => {
    await existing()
    const before = JSON.stringify([...server('Tags').values(), ...server('Rules').values(), ...server('Settings').values()])
    const b = await device()
    await settle(b)
    expect(JSON.stringify([...server('Tags').values(), ...server('Rules').values(), ...server('Settings').values()])).toBe(before)
    expect((await b.repo.get('Tags', 'tag-mistake-fomo'))!.deleted).toBe(true)
    expect((await b.repo.get('Rules', 'rule-vcp-regime'))!.deleted).toBe(true)
    expect((await b.repo.get('Rules', 'rule-ep-volume'))!.text).toBe('첫 30분 거래량이 하루 평균 이상')
    expect((await b.repo.get('Tags', 'tag-setup-pullback'))!.name).toBe('눌림')
    expect((await buyRulesFor(b.repo, 'EP')).map((r) => r.must)).toEqual([true, true, false])
  })

  it('drops a default the account never had (own ORB rule instead of the built-in one)', async () => {
    const a = await existing()
    // As on the real account: no rule-ep-orb row at all.
    await a.repo.discard('Rules', ['rule-ep-orb'])
    const rows = gas.call('handleRequest', { secret: SECRET, action: 'pullAll' }).data
    const fresh = await device()
    const without = { ...rows, Rules: rows.Rules.filter((r: any) => r.id !== 'rule-ep-orb') }
    await syncHooks(fresh.repo).onFirstPull!(without)
    expect(await fresh.repo.get('Rules', 'rule-ep-orb')).toBeUndefined()
    expect(await fresh.repo.pendingCount()).toBe(0)
  })

  it('also when an older version had already queued the defaults for upload', async () => {
    await existing()
    const b = await device()
    // 1.11.0 and earlier: created with the current time and put in the outbox.
    await b.repo.discard('Tags', ['tag-mistake-fomo'])
    await b.repo.put('Tags', { id: 'tag-mistake-fomo', family: 'mistake', name: 'FOMO' })
    await b.repo.discard('Rules', ['rule-ep-volume'])
    await b.repo.put('Rules', { id: 'rule-ep-volume', setup: 'EP', text: '옛 문구', active: true })
    expect(await b.repo.pendingCount()).toBe(2)
    await settle(b)
    expect(server('Tags').get('tag-mistake-fomo').deleted).toBe(true)
    expect(server('Rules').get('rule-ep-volume').text).toBe('첫 30분 거래량이 하루 평균 이상')
  })

  it('keeps what the user really changed on the new device before connecting', async () => {
    await existing()
    const b = await device()
    await b.repo.put('Rules', { id: 'rule-vcp-chase', text: '피벗에서 3% 안에서만' })
    await b.repo.put('Tags', { id: 'own', family: 'mistake', name: '새 실수' })
    await settle(b)
    expect(server('Rules').get('rule-vcp-chase').text).toBe('피벗에서 3% 안에서만')
    expect(server('Tags').get('own').name).toBe('새 실수')
  })

  it('a synced device is not given defaults again, and 전체 다시 받기 changes nothing', async () => {
    const a = await existing()
    await a.repo.discard('Tags', ['tag-emotion-calm'])
    await ensureDefaults(a.repo)
    expect(await a.repo.get('Tags', 'tag-emotion-calm')).toBeUndefined()
    const before = JSON.stringify([...server('Tags').values(), ...server('Rules').values()])
    await a.engine.resetCheckpoint()
    await settle(a)
    expect((await a.repo.get('Tags', 'tag-emotion-calm'))!.name).toBe('침착')
    expect(JSON.stringify([...server('Tags').values(), ...server('Rules').values()])).toBe(before)
  })
})
