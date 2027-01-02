import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BackendError } from '../../src/data/backend'
import { openAppDb } from '../../src/data/db'
import { ensureDefaults } from '../../src/data/defaults'
import { GasAdapter } from '../../src/data/gasAdapter'
import { LocalRepo } from '../../src/data/repo'
import { SyncEngine } from '../../src/data/sync'
import { loadGas, type FakeGas } from '../gas/fakeGas'
import { addFill, createPlannedTrade, moveStop, saveReview } from '../../src/data/trades'
import { saveDailyNote } from '../../src/data/notes'
import { writeSetting } from '../../src/data/settings'

const SECRET = 'test-secret'
let dbCounter = 0
let gas: FakeGas
const engines: SyncEngine[] = []

/** A "device": its own IndexedDB, clock offset and sync engine, all talking to one fake server. */
async function device(opts: { clockOffsetMs?: number; online?: () => boolean } = {}) {
  const db = await openAppDb(`test-${++dbCounter}`)
  const offset = opts.clockOffsetMs ?? 0
  const now = () => new Date(Date.now() + offset)
  const repo = new LocalRepo(db, now)
  const calls: string[] = []
  const transport = async (body: string) => {
    const req = JSON.parse(body)
    calls.push(req.action)
    return gas.call('handleRequest', req)
  }
  const engine = new SyncEngine(repo, { isOnline: opts.online ?? (() => true), now })
  engine.setAdapter(new GasAdapter({ url: 'https://example.test/exec', secret: SECRET }, transport))
  engines.push(engine)
  return { repo, engine, calls }
}

const serverRows = (entity: string) => gas.call('handleRequest', { secret: SECRET, action: 'pullAll' }).data[entity] as any[]
const tick = () => new Promise((r) => setTimeout(r, 3))

beforeEach(() => {
  gas = loadGas()
  gas.call('setupSheets')
  gas.props.set('API_SECRET', SECRET)
})

afterEach(() => {
  engines.splice(0).forEach((e) => e.stop())
})

describe('change keys (what screen queries re-run on)', () => {
  it('moves only for the entities that changed; a restore moves all', async () => {
    const { repo } = await device()
    const settings = repo.changeKey(['Settings'])
    const trades = repo.changeKey(['Positions', 'Fills'])
    await repo.put('Tags', { family: 'mistake', name: 'x' })
    expect(repo.changeKey(['Settings'])).toBe(settings)
    expect(repo.changeKey(['Positions', 'Fills'])).toBe(trades)
    await repo.put('Fills', { position_id: 'p', side: 'buy', price: 1, qty: 1, ts: '2026-10-01T00:00:00.000Z' } as any)
    expect(repo.changeKey(['Positions', 'Fills'])).not.toBe(trades)
    expect(repo.changeKey(['Settings'])).toBe(settings)
    await repo.importAll({})
    expect(repo.changeKey(['Settings'])).not.toBe(settings)
  })
})

describe('local writes', () => {
  it('saves locally first and queues the change', async () => {
    const { repo } = await device()
    const p = await repo.put('Positions', { ticker: '042700', market: 'KR', direction: 'long', status: 'open' })
    expect(p.id).toMatch(/[0-9a-f-]{36}/)
    expect(p.deleted).toBe(false)
    expect(await repo.get('Positions', p.id)).toEqual(p)
    expect(await repo.pendingCount()).toBe(1)
  })

  it('patches existing rows and keeps updated_at strictly increasing', async () => {
    const { repo } = await device()
    const a = await repo.put('Positions', { ticker: 'CRDO', market: 'US', direction: 'long', status: 'open' })
    const b = await repo.put('Positions', { id: a.id, status: 'done' })
    expect(b).toMatchObject({ ticker: 'CRDO', status: 'done', created_at: a.created_at })
    expect(b.updated_at > a.updated_at).toBe(true)
  })

  it('soft-deletes and hides deleted rows from list()', async () => {
    const { repo } = await device()
    const a = await repo.put('Tags', { family: 'mistake', name: '추격매수' })
    await repo.remove('Tags', a.id)
    expect(await repo.list('Tags')).toEqual([])
    expect(await repo.list('Tags', { includeDeleted: true })).toHaveLength(1)
  })
})

describe('sync with the Apps Script backend', () => {
  it('pushes a position and its fills in one batch (parents first) and clears the outbox', async () => {
    const { repo, engine } = await device()
    const fillFirst = await repo.put('Positions', { ticker: 'CRDO', market: 'US', direction: 'long', status: 'open' })
    await repo.put('Fills', { position_id: fillFirst.id, ts: new Date().toISOString(), side: 'buy', price: 72.55, qty: 81 })
    const report = await engine.syncNow()
    expect(report).toMatchObject({ pushed: 2, conflicts: 0, rejected: 0 })
    expect(await repo.pendingCount()).toBe(0)
    expect(serverRows('Fills')).toHaveLength(1)
    expect(engine.status).toMatchObject({ state: 'idle', pending: 0 })
  })

  it('does nothing while offline and catches up when back online', async () => {
    let online = false
    const { repo, engine, calls } = await device({ online: () => online })
    await repo.put('DailyNotes', { date: '2026-10-08', premarket: '반도체 약세' })
    expect(await engine.syncNow()).toBeNull()
    expect(engine.status).toMatchObject({ state: 'offline', pending: 1 })
    expect(calls).toEqual([])
    online = true
    await engine.syncNow()
    expect(serverRows('DailyNotes')).toHaveLength(1)
    expect(engine.status.pending).toBe(0)
  })

  it('gets rows from another device, including ones edited offline long before upload', async () => {
    const a = await device()
    const b = await device()
    await b.engine.syncNow() // B's checkpoint is now "now"
    await tick()
    // A wrote this an hour "ago" by its own clock, and uploads only now.
    const old = await device({ clockOffsetMs: -3600_000 })
    const row = await old.repo.put('Positions', { ticker: 'OLD', market: 'KR', direction: 'long', status: 'done' })
    await old.engine.syncNow()
    await a.engine.syncNow()
    await b.engine.syncNow()
    expect(await b.repo.get('Positions', row.id)).toMatchObject({ ticker: 'OLD' })
    expect(await a.repo.get('Positions', row.id)).toMatchObject({ ticker: 'OLD' })
  })

  it('resolves an edit-edit conflict by last write and keeps the losing version in the log', async () => {
    const a = await device()
    const b = await device()
    const p = await a.repo.put('Positions', { ticker: 'CRDO', market: 'US', direction: 'long', status: 'open' })
    await a.engine.syncNow()
    await b.engine.syncNow()
    expect(await b.repo.get('Positions', p.id)).toBeTruthy()

    await b.repo.put('Positions', { id: p.id, setup: 'B가 먼저 고침' })
    await tick()
    await a.repo.put('Positions', { id: p.id, setup: 'A가 나중에 고침' })
    await a.engine.syncNow() // A's newer edit reaches the server first
    const report = await b.engine.syncNow() // B's older edit comes back as a conflict

    expect(report?.conflicts).toBe(1)
    expect(await b.repo.get('Positions', p.id)).toMatchObject({ setup: 'A가 나중에 고침' })
    const log = await b.repo.listConflicts()
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ kind: 'conflict', entity: 'Positions', id: p.id, local: expect.objectContaining({ setup: 'B가 먼저 고침' }) })
    expect(b.engine.status.conflicts).toBe(1)
    expect(serverRows('Positions')[0].setup).toBe('A가 나중에 고침')
  })

  it('records rows the server rejects and does not retry them forever', async () => {
    const { repo, engine } = await device()
    await repo.put('Fills', { position_id: 'no-such-position', ts: new Date().toISOString(), side: 'buy', price: 1, qty: 1 })
    const report = await engine.syncNow()
    expect(report?.rejected).toBe(1)
    expect(await repo.pendingCount()).toBe(0)
    const [rec] = await repo.listConflicts()
    expect(rec).toMatchObject({ kind: 'rejected', entity: 'Fills', errors: [{ field: 'position_id', code: 'ref_missing' }] })
  })

  it('keeps an edit made while a sync is in flight queued for the next sync', async () => {
    const { repo, engine } = await device()
    const p = await repo.put('Positions', { ticker: 'CRDO', market: 'US', direction: 'long', status: 'open' })
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let sent!: () => void
    const inFlight = new Promise<void>((r) => (sent = r))
    const realBatch = (engine as any).adapter.batch.bind((engine as any).adapter)
    ;(engine as any).adapter.batch = async (ops: any) => {
      sent()
      await gate
      return realBatch(ops)
    }
    const running = engine.syncNow()
    await inFlight
    await repo.put('Positions', { id: p.id, status: 'done' })
    release()
    await running
    expect(await repo.pendingCount()).toBe(1)
    expect((await repo.get('Positions', p.id))?.status).toBe('done')
    await engine.syncNow()
    expect(serverRows('Positions')[0].status).toBe('done')
  })

  it('does not sync again just because a pull brought rows in', async () => {
    const a = await device()
    const b = await device()
    await a.repo.put('Tags', { family: 'setup', name: 'VCP 돌파' })
    await a.engine.syncNow()
    b.engine.start()
    await b.engine.syncNow()
    expect(await b.repo.list('Tags')).toHaveLength(1)
    const before = b.calls.length
    await new Promise((r) => setTimeout(r, 1700)) // longer than the 1.5s write debounce
    expect(b.calls.length).toBe(before)
  })

  it('pushes a write made during a running sync right after it, without waiting for the interval', async () => {
    const { repo, engine } = await device()
    ;(engine as any).opts.debounceMs = 5
    engine.start()
    await engine.syncNow()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const realPull = (engine as any).adapter.pullAll.bind((engine as any).adapter)
    ;(engine as any).adapter.pullAll = async (since: any) => {
      await gate
      return realPull(since)
    }
    const running = engine.syncNow()
    await tick()
    await repo.put('Tags', { family: 'setup', name: 'EP' })
    await new Promise((r) => setTimeout(r, 20)) // debounce fires while the sync is still waiting
    ;(engine as any).adapter.pullAll = realPull
    release()
    await running
    await new Promise((r) => setTimeout(r, 30))
    expect(await repo.pendingCount()).toBe(0)
    expect(serverRows('Tags').some((t) => t.name === 'EP')).toBe(true)
  })

  it('skips interval syncs while the app is hidden', async () => {
    const { repo, engine, calls } = await device()
    let visible = false
    ;(engine as any).opts.isVisible = () => visible
    ;(engine as any).opts.intervalMs = 10
    await repo.put('Tags', { family: 'setup', name: 'VCP 돌파' })
    engine.start()
    await engine.syncNow()
    const before = calls.length
    await new Promise((r) => setTimeout(r, 60))
    expect(calls.length).toBe(before)
    visible = true
    await new Promise((r) => setTimeout(r, 40))
    expect(calls.length).toBeGreaterThan(before)
  })

  it('joins concurrent syncNow() calls into one run', async () => {
    const { repo, engine, calls } = await device()
    await repo.put('Tags', { family: 'setup', name: 'VCP 돌파' })
    await Promise.all([engine.syncNow(), engine.syncNow(), engine.syncNow()])
    expect(calls.filter((c) => c === 'batch')).toHaveLength(1)
  })

  it('reports a wrong secret as an error without losing local changes', async () => {
    const { repo, engine } = await device()
    gas.props.set('API_SECRET', 'rotated')
    await repo.put('Tags', { family: 'setup', name: 'EP' })
    expect(await engine.syncNow()).toBeNull()
    expect(engine.status).toMatchObject({ state: 'error', lastErrorCode: 'unauthorized', pending: 1 })
  })

  it('reports an unconfigured backend', async () => {
    const { engine } = await device()
    engine.setAdapter(null)
    expect(await engine.syncNow()).toBeNull()
    expect(engine.status.state).toBe('unconfigured')
  })
})

describe('own pushes are not pulled back', () => {
  it('does not re-apply or announce rows this device just pushed', async () => {
    const { repo, engine } = await device()
    await engine.syncNow()
    await repo.put('Positions', { ticker: '042700', market: 'KR', direction: 'long', status: 'open' })
    for (let i = 0; i < 3; i++) await repo.put('Tags', { family: 'mistake', name: 't' + i })
    const events: string[] = []
    repo.onChange((e, o) => events.push(`${e}:${o}`))
    const report = await engine.syncNow()
    expect(report).toMatchObject({ pushed: 4, pulled: 0 })
    expect(events).toEqual([])
  })

  it('a full trade (plan, fills, stop, review, tags, note, setting) does not echo', async () => {
    const { repo, engine } = await device()
    await ensureDefaults(repo)
    await engine.syncNow()
    const p = await createPlannedTrade(repo, {
      position: { ticker: 'CRDO', market: 'US', direction: 'long', setup: 'VCP 돌파', original_stop: 69.8 },
      plan: { thesis: '돌파', plan_entry: 72.4, plan_stop: 69.8, plan_qty: 162, rpt_pct: 1.25, risk_amount: 421, pyramid_plan: { weights: [50, 30, 20] } },
    })
    await addFill(repo, p.id, { ts: '2026-10-02T13:00:00.000Z', side: 'buy', price: 72.55, qty: 81 })
    await moveStop(repo, p.id, 71.9, '본전')
    await addFill(repo, p.id, { ts: '2026-10-07T13:00:00.000Z', side: 'sell', price: 75, qty: 81 })
    await saveReview(repo, p.id, { checklist: {}, grade: 'B', good: null, improve: null, next_rule: null, promoted_rule: false, mistakeTagIds: [], emotionTags: [] })
    await saveDailyNote(repo, '2026-10-07', { premarket: '관망' })
    await writeSetting(repo, 'account_size_KR', 10_000_000)
    const events: string[] = []
    repo.onChange((e, o) => events.push(`${e}:${o}`))
    const report = await engine.syncNow()
    expect(report?.rejected).toBe(0)
    expect(report?.pushed).toBeGreaterThan(5)
    expect(report?.pulled).toBe(0)
    expect(events).toEqual([])
  })

  it('still applies another device\'s change', async () => {
    const a = await device()
    const b = await device()
    const t = await a.repo.put('Tags', { family: 'mistake', name: '추격' })
    await a.engine.syncNow()
    await b.engine.syncNow()
    await b.repo.put('Tags', { id: t.id, name: '추격매수' })
    await b.engine.syncNow()
    const report = await a.engine.syncNow()
    expect(report?.pulled).toBe(1)
    expect((await a.repo.get('Tags', t.id))?.name).toBe('추격매수')
  })
})

describe('applying pulled rows in bulk', () => {
  it('applies thousands of rows at once, skipping rows with unsent edits and older copies', async () => {
    const { repo } = await device()
    const mine = await repo.put('Tags', { family: 'mistake', name: '내 수정' })
    const at = '2026-01-01T00:00:00.000Z'
    const bars = Array.from({ length: 3000 }, (_, i) => ({ id: `KR:000${i % 30}|d${i}`, symbol: `KR:000${i % 30}`, date: `d${i}`, close: i, deleted: false, created_at: at, updated_at: at }))
    expect(await repo.applyServerRows('MarketCache', bars as any)).toBe(3000)
    expect(await repo.listSymbol('KR:0007')).toHaveLength(100)
    // Same rows again: nothing to do, no change announced.
    const events: string[] = []
    repo.onChange((e) => events.push(String(e)))
    expect(await repo.applyServerRows('MarketCache', bars as any)).toBe(0)
    expect(events).toEqual([])
    const other = { id: 'x', family: 'mistake', name: '서버 새것', deleted: false, created_at: at, updated_at: '2030-01-01T00:00:00.000Z' }
    const theirs = { ...mine, name: '서버 것', updated_at: '2030-01-01T00:00:00.000Z' }
    const older = { ...other, id: 'x', name: '옛것', updated_at: '2020-01-01T00:00:00.000Z' }
    expect(await repo.applyServerRows('Tags', [theirs, other] as any)).toBe(1)
    expect((await repo.get('Tags', mine.id))?.name).toBe('내 수정')
    expect(await repo.applyServerRows('Tags', [older] as any)).toBe(0)
    expect((await repo.get('Tags', 'x'))?.name).toBe('서버 새것')
  })
})

describe('resending rejected rows', () => {
  it('queues refused rows again as they are now, once, and clears their records', async () => {
    const { repo, engine } = await device()
    // A fill whose position never reached the server is refused (broken reference).
    const pos = { id: 'p-late', ticker: 'CRDO', market: 'US' as const, direction: 'long' as const, status: 'open' as const }
    await repo.put('Fills', { position_id: pos.id, ts: new Date().toISOString(), side: 'buy', price: 72, qty: 1 })
    expect(await engine.syncNow()).toMatchObject({ rejected: 1 })
    expect(await repo.pendingCount()).toBe(0)
    await repo.put('Positions', pos)
    await engine.syncNow()
    expect(serverRows('Fills')).toHaveLength(0)

    expect(await repo.resendRejected()).toBe(1)
    expect(await repo.listConflicts()).toEqual([])
    expect(await engine.syncNow()).toMatchObject({ rejected: 0 })
    expect(serverRows('Fills')).toHaveLength(1)
    expect(await repo.resendRejected()).toBe(0)
  })
})

describe('GasAdapter over fetch', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('posts text/plain JSON including the secret', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, serverTime: 't', schemaVersion: 1 })))
    vi.stubGlobal('fetch', fetchMock)
    await new GasAdapter({ url: 'https://example.test/exec', secret: 's3' }).ping()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://example.test/exec')
    expect((init.headers as Record<string, string>)['Content-Type']).toMatch(/^text\/plain/)
    expect(JSON.parse(init.body as string)).toEqual({ secret: 's3', action: 'ping' })
  })

  it('maps an HTML page (wrong URL or access) to bad_response and a fetch failure to network', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Sign in</html>', { status: 200 })))
    await expect(new GasAdapter({ url: 'u', secret: 's' }).ping()).rejects.toMatchObject({ code: 'bad_response' })
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    const err = await new GasAdapter({ url: 'u', secret: 's' }).ping().catch((e) => e)
    expect(err).toBeInstanceOf(BackendError)
    expect(err.code).toBe('network')
    expect(err.retryable).toBe(true)
  })

  it('maps server error codes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { code: 'unauthorized', message: 'x' } }))))
    await expect(new GasAdapter({ url: 'u', secret: 's' }).ping()).rejects.toMatchObject({ code: 'unauthorized', retryable: false })
  })
})
