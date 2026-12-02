import { beforeEach, describe, expect, it } from 'vitest'
import { loadGas, type FakeGas } from './fakeGas'

const SECRET = 'test-secret'
const T0 = '2026-10-01T00:00:00.000Z'

let gas: FakeGas
const api = (req: Record<string, unknown>) => gas.call('handleRequest', { secret: SECRET, ...req })

function position(id: string, updated_at = T0, extra: Record<string, unknown> = {}) {
  return { id, created_at: T0, updated_at, ticker: '042700', market: 'KR', direction: 'long', status: 'open', ...extra }
}
function fill(id: string, position_id: string, extra: Record<string, unknown> = {}) {
  return { id, created_at: T0, updated_at: T0, position_id, ts: T0, side: 'buy', price: 98500, qty: 10, ...extra }
}

beforeEach(() => {
  gas = loadGas()
  gas.call('setupSheets')
  gas.props.set('API_SECRET', SECRET)
})

describe('setupSheets', () => {
  it('creates every entity sheet with headers and removes the default sheet', () => {
    const ss = [...gas.spreadsheets.values()][0]
    const names = ss.getSheets().map((s) => s.getName())
    expect(names).not.toContain('Sheet1')
    expect(names).toEqual(expect.arrayContaining(['Positions', 'Fills', 'Reviews', 'ChartImages', 'Settings']))
    const header = ss.getSheetByName('Fills')!.getRange(1, 1, 1, 6).getValues()[0]
    expect(header).toEqual(['id', 'created_at', 'updated_at', 'deleted', 'schema_version', 'synced_at'])
  })

  it('is idempotent', () => {
    const second = gas.call('setupSheets')
    expect(second.createdSheets).toEqual([])
    expect(second.addedColumns).toEqual({})
    expect(second.addedSettings).toEqual([])
  })

  it('adds a missing column without touching existing data', () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    const sheet = [...gas.spreadsheets.values()][0].getSheetByName('Positions')!
    // Simulate an older sheet that lacks the last column.
    const lastCol = sheet.getLastColumn()
    sheet.data.forEach((row) => row.splice(lastCol - 1, 1))
    const res = gas.call('setupSheets')
    expect(res.addedColumns.Positions).toEqual(['legacy_id'])
    const pulled = api({ action: 'pullAll' })
    expect(pulled.data.Positions[0].ticker).toBe('042700')
  })

  it('seeds default settings once', () => {
    const res = api({ action: 'getSettings' })
    expect(res.settings.default_rpt_pct).toBe(1.25)
    expect(res.settings.grade_bands).toEqual({ A: 1, B: 0.8, C: 0.6 })
  })

  it('generates an API secret when none exists', () => {
    const fresh = loadGas()
    fresh.call('setupSheets')
    expect(fresh.props.get('API_SECRET')).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('auth and routing', () => {
  it('rejects a wrong or missing secret', () => {
    expect(gas.call('handleRequest', { secret: 'nope', action: 'ping' }).error.code).toBe('unauthorized')
    expect(gas.call('handleRequest', { action: 'ping' }).error.code).toBe('unauthorized')
  })

  it('answers ping', () => {
    const res = api({ action: 'ping' })
    expect(res.ok).toBe(true)
    expect(res.schemaVersion).toBe(1)
  })

  it('rejects unknown actions and entities', () => {
    expect(api({ action: 'drop' }).error.code).toBe('unknown_action')
    expect(api({ action: 'upsert', entity: 'Nope', rows: [] }).error.code).toBe('unknown_entity')
  })

  it('doPost parses the body and returns JSON text', () => {
    const out = (gas.context as any).doPost({ postData: { contents: JSON.stringify({ secret: SECRET, action: 'ping' }) } })
    expect(JSON.parse(out.content).ok).toBe(true)
    const bad = (gas.context as any).doPost({ postData: { contents: 'not json' } })
    expect(JSON.parse(bad.content).error.code).toBe('bad_request')
  })
})

describe('upsert and pullAll', () => {
  it('round-trips a row and keeps text like leading zeros', () => {
    const res = api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    expect(res.results[0]).toMatchObject({ inserted: 1, updated: 0, rejected: [], conflicts: [] })
    const pulled = api({ action: 'pullAll' })
    expect(pulled.data.Positions).toHaveLength(1)
    expect(pulled.data.Positions[0]).toMatchObject({ id: 'p1', ticker: '042700', deleted: false, schema_version: 1 })
  })

  it('stores JSON fields as text and returns them parsed', () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    const plan = { id: 'pl1', created_at: T0, updated_at: T0, position_id: 'p1', pyramid_plan: { stages: [50, 30, 20] } }
    api({ action: 'upsert', entity: 'Plans', rows: [plan] })
    const raw = [...gas.spreadsheets.values()][0].getSheetByName('Plans')!.data[1]
    expect(raw).toContain('{"stages":[50,30,20]}')
    expect(api({ action: 'pullAll' }).data.Plans[0].pyramid_plan).toEqual({ stages: [50, 30, 20] })
  })

  it('pullAll(since) returns only rows the server wrote after since', async () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    const first = api({ action: 'pullAll' })
    await new Promise((r) => setTimeout(r, 5))
    api({ action: 'upsert', entity: 'Positions', rows: [position('p2')] })
    const res = api({ action: 'pullAll', since: first.serverTime })
    expect(res.data.Positions.map((p: any) => p.id)).toEqual(['p2'])
    expect(api({ action: 'pullAll', since: 'yesterday' }).error.code).toBe('bad_request')
  })

  it('still delivers rows edited offline long ago but uploaded after the last pull', async () => {
    const first = api({ action: 'pullAll' })
    await new Promise((r) => setTimeout(r, 5))
    // Edited on another device days before, uploaded only now.
    const old = '2026-01-01T00:00:00.000Z'
    api({ action: 'upsert', entity: 'Positions', rows: [{ ...position('old', old), created_at: old }] })
    const res = api({ action: 'pullAll', since: first.serverTime })
    expect(res.data.Positions.map((p: any) => p.id)).toEqual(['old'])
    expect(res.data.Positions[0].synced_at > first.serverTime).toBe(true)
  })

  it('stamps synced_at on the server and ignores a client-sent value', () => {
    api({ action: 'upsert', entity: 'Positions', rows: [{ ...position('p1'), synced_at: '2000-01-01T00:00:00.000Z' }] })
    const p = api({ action: 'pullAll' }).data.Positions[0]
    expect(p.synced_at > '2026-01-01').toBe(true)
  })

  it('updates in place when updated_at is newer and keeps created_at', () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    const res = api({
      action: 'upsert',
      entity: 'Positions',
      rows: [{ ...position('p1', '2026-10-02T00:00:00Z', { status: 'done' }), created_at: '2026-10-02T00:00:00Z' }],
    })
    expect(res.results[0].updated).toBe(1)
    const p = api({ action: 'pullAll' }).data.Positions
    expect(p).toHaveLength(1)
    expect(p[0]).toMatchObject({ status: 'done', created_at: T0 })
  })

  it('reports a conflict instead of overwriting with an older row', () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1', '2026-10-05T00:00:00Z', { status: 'done' })] })
    const res = api({ action: 'upsert', entity: 'Positions', rows: [position('p1', '2026-10-04T00:00:00Z')] })
    expect(res.results[0].updated).toBe(0)
    expect(res.results[0].conflicts).toEqual([{ id: 'p1', server: expect.objectContaining({ status: 'done' }) }])
  })

  it('treats a resend with the same updated_at as unchanged (idempotent outbox retries)', () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    const res = api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    expect(res.results[0]).toMatchObject({ inserted: 0, updated: 0, unchanged: 1 })
  })

  it('rejects invalid rows field by field and still writes the valid ones', () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    const res = api({
      action: 'upsert',
      entity: 'Fills',
      rows: [
        fill('f1', 'p1'),
        fill('f2', 'p1', { price: 0, side: 'hold' }),
        fill('f3', 'ghost'),
        { ...fill('f4', 'p1'), surprise: 1 },
        { id: 'f5' },
      ],
    })
    const r = res.results[0]
    expect(r.inserted).toBe(1)
    const byId = Object.fromEntries(r.rejected.map((x: any) => [x.id, x.errors.map((e: any) => `${e.field}:${e.code}`)]))
    expect(byId.f2).toEqual(expect.arrayContaining(['price:range', 'side:enum']))
    expect(byId.f3).toEqual(['position_id:ref_missing'])
    expect(byId.f4).toEqual(['surprise:unknown_field'])
    expect(byId.f5).toEqual(expect.arrayContaining(['created_at:required', 'position_id:required', 'price:required']))
  })

  it('validates dates and timestamps', () => {
    const res = api({
      action: 'upsert',
      entity: 'DailyNotes',
      rows: [
        { id: 'n1', created_at: T0, updated_at: T0, date: '2026-10-07' },
        { id: 'n2', created_at: T0, updated_at: T0, date: '10/7' },
        { id: 'n3', created_at: 'soon', updated_at: T0, date: '2026-10-07' },
      ],
    })
    expect(res.results[0].inserted).toBe(1)
    expect(res.results[0].rejected.map((x: any) => x.id)).toEqual(['n2', 'n3'])
  })

  it('caps rows per op', () => {
    const rows = Array.from({ length: 501 }, (_, i) => position('p' + i))
    expect(api({ action: 'upsert', entity: 'Positions', rows }).error.code).toBe('too_many_rows')
  })
})

describe('pull skips sheets with no new writes', () => {
  const sheet = (name: string) => [...gas.spreadsheets.values()][0].getSheetByName(name)!
  const wait = () => new Promise((r) => setTimeout(r, 5))

  it('reads only sheets written since the checkpoint, and still returns their new rows', async () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    await wait()
    const first = api({ action: 'pullAll' })
    await wait()
    const readsBefore = sheet('Fills').reads
    const second = api({ action: 'pullAll', since: first.serverTime })
    expect(second.skipped).toContain('Positions')
    expect(second.skipped).toContain('Fills')
    expect(sheet('Fills').reads).toBe(readsBefore)
    await wait()
    api({ action: 'upsert', entity: 'Fills', rows: [fill('f1', 'p1')] })
    const third = api({ action: 'pullAll', since: second.serverTime })
    expect(third.skipped).not.toContain('Fills')
    expect(third.data.Fills.map((f: any) => f.id)).toEqual(['f1'])
    expect(third.data.Positions).toEqual([])
  })

  it('stamps a sheet the first time it is read, so an older deployment starts skipping', async () => {
    for (const k of [...gas.props.keys()]) if (k.startsWith('changed:')) gas.props.delete(k)
    const first = api({ action: 'pullAll' })
    expect(gas.props.get('changed:Rules')! < first.serverTime).toBe(true)
    await wait()
    expect(api({ action: 'pullAll', since: first.serverTime }).skipped).toContain('Rules')
  })

  it('a full pull (no checkpoint) always reads everything', () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    const res = api({ action: 'pullAll' })
    expect(res.skipped).toEqual([])
    expect(res.data.Positions).toHaveLength(1)
  })

  it('bar caching marks MarketCache as changed', async () => {
    const first = api({ action: 'pullAll' })
    await wait()
    gas.call('cacheBars_', 'KR:042700', [{ date: '2026-10-01', open: 1, high: 2, low: 0.5, close: 1.5 }])
    const res = api({ action: 'pullAll', since: first.serverTime })
    expect(res.skipped).not.toContain('MarketCache')
    expect(res.data.MarketCache).toHaveLength(1)
  })
})

describe('row updates are written in blocks', () => {
  const sheet = (name: string) => [...gas.spreadsheets.values()][0].getSheetByName(name)!
  const later = '2026-10-02T00:00:00.000Z'

  it('writes neighbouring updated rows with one range write and keeps every row right', () => {
    const rows = Array.from({ length: 30 }, (_, i) => position('p' + i))
    api({ action: 'upsert', entity: 'Positions', rows })
    const before = sheet('Positions').rangeWrites
    api({ action: 'upsert', entity: 'Positions', rows: rows.slice(5, 15).map((r) => ({ ...r, updated_at: later, status: 'done' })) })
    expect(sheet('Positions').rangeWrites - before).toBe(1)
    const pulled = api({ action: 'pullAll' }).data.Positions
    expect(pulled).toHaveLength(30)
    for (const p of pulled) expect(p.status).toBe(Number(p.id.slice(1)) >= 5 && Number(p.id.slice(1)) < 15 ? 'done' : 'open')
  })

  it('rewrites the span once when updates are scattered (a restore)', () => {
    const rows = Array.from({ length: 100 }, (_, i) => position('p' + i))
    api({ action: 'upsert', entity: 'Positions', rows })
    const before = sheet('Positions').rangeWrites
    const every3rd = rows.filter((_, i) => i % 3 === 0).map((r) => ({ ...r, updated_at: later, status: 'done' }))
    api({ action: 'upsert', entity: 'Positions', rows: every3rd })
    expect(sheet('Positions').rangeWrites - before).toBe(1)
    const pulled = api({ action: 'pullAll' }).data.Positions
    expect(pulled.filter((p: any) => p.status === 'done')).toHaveLength(every3rd.length)
    expect(pulled.find((p: any) => p.id === 'p1')).toMatchObject({ status: 'open', created_at: T0 })
  })
})

describe('softDelete and batch', () => {
  it('soft-deletes, bumps updated_at, and lists unknown ids', () => {
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1')] })
    const res = api({ action: 'softDelete', entity: 'Positions', ids: ['p1', 'nope'] })
    expect(res.results[0]).toMatchObject({ deleted: 1, notFound: ['nope'] })
    const p = api({ action: 'pullAll', since: T0 }).data.Positions
    expect(p).toHaveLength(1)
    expect(p[0].deleted).toBe(true)
  })

  it('runs ops in order so a child can reference a parent from the same batch', () => {
    const res = api({
      action: 'batch',
      ops: [
        { op: 'upsert', entity: 'Positions', rows: [position('p1')] },
        { op: 'upsert', entity: 'Fills', rows: [fill('f1', 'p1')] },
        { op: 'softDelete', entity: 'Fills', ids: ['f1'] },
      ],
    })
    expect(res.results.map((r: any) => r.inserted ?? r.deleted)).toEqual([1, 1, 1])
  })
})

describe('in-editor test suite', () => {
  it('testApi_all passes against the fake services', () => {
    expect(() => gas.call('testApi_all')).not.toThrow()
  })
})

describe('pullAll(since) on a big sheet', () => {
  const sheetOf = (name: string) => [...gas.spreadsheets.values()][0].getSheetByName(name)!
  const bars = (sym: string, n: number, close = 1) =>
    Array.from({ length: n }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}x${Math.floor(i / 28)}`, open: close, high: close, low: close, close }))
  const sleep = () => new Promise((r) => setTimeout(r, 3))

  it('reads only the stamp columns and the changed rows, and returns what a full read would', async () => {
    for (let s = 0; s < 10; s++) gas.call('cacheBars_', `KR:00000${s}`, bars(`KR:00000${s}`, 200))
    const first = api({ action: 'pullAll' })
    expect(first.data.MarketCache).toHaveLength(2000)
    await sleep()
    // A quote lookup revises today's bar of two symbols and adds one new bar.
    gas.call('cacheBars_', 'KR:000003', [{ ...bars('KR:000003', 1)[0], close: 9 }])
    gas.call('cacheBars_', 'KR:000007', [{ ...bars('KR:000007', 1)[0], close: 9 }, { date: '2026-02-01', open: 1, high: 1, low: 1, close: 1 }])
    const sheet = sheetOf('MarketCache')
    const fullReads = sheet.reads
    const res = api({ action: 'pullAll', since: first.serverTime })
    expect(sheet.reads).toBe(fullReads) // no whole-sheet read
    expect(res.data.MarketCache.map((r: any) => r.id).sort()).toEqual(['KR:000003|2026-01-01x0', 'KR:000007|2026-01-01x0', 'KR:000007|2026-02-01'])
    // Same rows, same shape as the old full-read filter.
    const all = api({ action: 'pullAll' }).data.MarketCache
    const expected = all.filter((r: any) => (r.synced_at || r.updated_at) > first.serverTime)
    expect(res.data.MarketCache).toEqual(expected)
  })

  it('falls back to one full read when much of the sheet changed', async () => {
    gas.call('cacheBars_', 'KR:000001', bars('KR:000001', 100))
    const first = api({ action: 'pullAll' })
    await sleep()
    gas.call('cacheBars_', 'KR:000001', bars('KR:000001', 100, 2))
    const sheet = sheetOf('MarketCache')
    const fullReads = sheet.reads
    const res = api({ action: 'pullAll', since: first.serverTime })
    expect(res.data.MarketCache).toHaveLength(100)
    expect(sheet.reads).toBe(fullReads + 1)
  })

  it('handles empty and header-only sheets and rows from before synced_at', async () => {
    const first = api({ action: 'pullAll' })
    await sleep()
    api({ action: 'upsert', entity: 'Positions', rows: [position('p1', '2030-01-01T00:00:00.000Z')] })
    // An old row without synced_at counts by updated_at.
    const sheet = sheetOf('Positions')
    const col = sheet.data[0].indexOf('synced_at') + 1
    sheet.set(2, col, '')
    const res = api({ action: 'pullAll', since: first.serverTime })
    expect(res.data.Positions.map((r: any) => r.id)).toEqual(['p1'])
    expect(res.data.Fills).toEqual([])
  })
})
