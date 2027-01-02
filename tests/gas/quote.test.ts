import { beforeEach, describe, expect, it } from 'vitest'
import { loadGas, type FakeGas } from './fakeGas'

const SECRET = 's'
let gas: FakeGas
const api = (req: Record<string, unknown>) => gas.call('handleRequest', { secret: SECRET, ...req })
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/'

/** A 200 Yahoo chart response (status, body) with daily bars at 00:00 exchange time. */
function chart(symbol: string, gmtoffset: number, days: [string, number, number, number, number | null][], extra: Record<string, unknown> = {}): [number, string] {
  return [200, JSON.stringify({
    chart: {
      result: [
        {
          meta: { symbol, gmtoffset, currency: gmtoffset === 32400 ? 'KRW' : 'USD', ...extra },
          timestamp: days.map(([d]) => Date.parse(d + 'T00:00:00Z') / 1000 - gmtoffset),
          indicators: { quote: [{ open: days.map((x) => x[1]), high: days.map((x) => x[2]), low: days.map((x) => x[3]), close: days.map((x) => x[4]) }] },
        },
      ],
    },
  })]
}

beforeEach(() => {
  gas = loadGas()
  gas.call('setupSheets')
  gas.props.set('API_SECRET', SECRET)
})

describe('getQuote', () => {
  it('finds a KOSDAQ code after KOSPI misses, with exchange-local dates', () => {
    gas.http.routes.set(
      YAHOO + '042700.KQ',
      chart('042700.KQ', 32400, [
        ['2026-10-06', 97000, 99000, 96500, 98000],
        ['2026-10-07', 98000, 99500, 97000, 98500],
      ], { longName: 'Hanmi Semiconductor', regularMarketPrice: 98600 }),
    )
    const r = api({ action: 'getQuote', symbol: '042700', market: 'KR' })
    expect(gas.http.requests.map((u) => u.split('?')[0])).toEqual([YAHOO + '042700.KS', YAHOO + '042700.KQ'])
    expect(r).toMatchObject({ ok: true, symbol: '042700.KQ', cacheSymbol: 'KR:042700', currency: 'KRW', price: 98600, asOf: '2026-10-07', name: 'Hanmi Semiconductor' })
    expect(r.bars).toEqual([
      { date: '2026-10-06', open: 97000, high: 99000, low: 96500, close: 98000 },
      { date: '2026-10-07', open: 98000, high: 99500, low: 97000, close: 98500 },
    ])
  })

  it('looks up US tickers as-is, skips empty bars, and falls back to the last close', () => {
    gas.http.routes.set(YAHOO + 'CRDO', chart('CRDO', -14400, [
      ['2026-10-06', 72, 74, 71, 73.123456],
      ['2026-10-07', 73, 74, 70, null],
    ]))
    const r = api({ action: 'getQuote', symbol: 'crdo', market: 'US' })
    expect(r).toMatchObject({ ok: true, price: 73.1235, asOf: '2026-10-06' })
    expect(r.bars).toHaveLength(1)
  })

  it('caches bars in MarketCache once, and syncs them to devices', () => {
    gas.http.routes.set(YAHOO + 'CRDO', chart('CRDO', -14400, [['2026-10-06', 72, 74, 71, 73]]))
    api({ action: 'getQuote', symbol: 'CRDO', market: 'US' })
    const first = api({ action: 'pullAll' })
    api({ action: 'getQuote', symbol: 'CRDO', market: 'US' }) // same bar again
    const rows = api({ action: 'pullAll' }).data.MarketCache
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'US:CRDO|2026-10-06', symbol: 'US:CRDO', close: 73 })
    // Unchanged bar was not rewritten, so it does not re-sync.
    expect(api({ action: 'pullAll', since: first.serverTime }).data.MarketCache).toHaveLength(0)
  })

  it('updates a cached bar when the source revises it', () => {
    gas.http.routes.set(YAHOO + 'CRDO', chart('CRDO', -14400, [['2026-10-06', 72, 74, 71, 73]]))
    api({ action: 'getQuote', symbol: 'CRDO', market: 'US' })
    gas.http.routes.set(YAHOO + 'CRDO', chart('CRDO', -14400, [['2026-10-06', 72, 75, 71, 74.5]]))
    api({ action: 'getQuote', symbol: 'CRDO', market: 'US' })
    expect(api({ action: 'pullAll' }).data.MarketCache[0]).toMatchObject({ high: 75, close: 74.5 })
  })

  it('reports unknown symbols, bad KR input, outages and bad requests distinctly', () => {
    expect(api({ action: 'getQuote', symbol: 'NOPE', market: 'US' }).error.code).toBe('quote_not_found')
    const kr = api({ action: 'getQuote', symbol: '한미반도체', market: 'KR' })
    expect(kr.error.code).toBe('quote_not_found')
    expect(kr.error.message).toMatch(/6자리/)
    gas.http.failNetwork = true
    expect(api({ action: 'getQuote', symbol: 'CRDO', market: 'US' }).error.code).toBe('quote_failed')
    gas.http.failNetwork = false
    gas.http.routes.set(YAHOO + 'CRDO', [429, 'Too Many Requests'])
    expect(api({ action: 'getQuote', symbol: 'CRDO', market: 'US' }).error.code).toBe('quote_failed')
    expect(api({ action: 'getQuote', symbol: '', market: 'US' }).error.code).toBe('bad_request')
    expect(api({ action: 'getQuote', symbol: 'CRDO', market: 'JP' }).error.code).toBe('bad_request')
  })
})

describe('index and FX series', () => {
  it('serves the fixed index/FX keys through getQuote and caches them as IDX:<key>', () => {
    gas.http.routes.set(YAHOO + '%5EKS11', chart('^KS11', 32400, [['2026-10-07', 2600, 2620, 2590, 2610]]))
    const r = api({ action: 'getQuote', symbol: 'kospi', market: 'IDX' })
    expect(r).toMatchObject({ ok: true, cacheSymbol: 'IDX:KOSPI', asOf: '2026-10-07' })
    expect(api({ action: 'pullAll' }).data.MarketCache[0]).toMatchObject({ id: 'IDX:KOSPI|2026-10-07', close: 2610 })
    expect(api({ action: 'getQuote', symbol: 'NIKKEI', market: 'IDX' }).error.code).toBe('quote_not_found')
  })

  it('refreshes every series, keeps going past a failing one, and installs one morning trigger', () => {
    gas.http.routes.set(YAHOO + 'KRW%3DX', chart('KRW=X', 3600, [['2026-10-06', 1400, 1412, 1398, 1410]]))
    for (const s of ['%5EKS11', '%5EKQ11', '%5EGSPC']) gas.http.routes.set(YAHOO + s, chart(s, -14400, [['2026-10-06', 1, 1, 1, 1]]))
    // NASDAQ has no route → 404 → not found
    const res = gas.call('refreshMarketSeries', '1y')
    expect(res.done).toEqual(['KOSPI', 'KOSDAQ', 'SPX', 'USDKRW'])
    expect(res.failed[0]).toMatch(/^NASDAQ/)
    expect(gas.http.requests.every((u) => u.includes('range=1y'))).toBe(true)
    const fx = api({ action: 'pullAll' }).data.MarketCache.find((b: { symbol: string }) => b.symbol === 'IDX:USDKRW')
    expect(fx).toMatchObject({ date: '2026-10-06', close: 1410 })

    gas.call('installMarketTrigger')
    gas.call('installMarketTrigger')
    expect(gas.triggers).toEqual([
      { handler: 'refreshMarketSeries', hour: 7, minute: 30 },
      { handler: 'refreshKrClose', hour: 16, minute: 15 },
    ])
  })
})

describe('open positions', () => {
  const position = (id: string, ticker: string, market: string, status: string, deleted = false) => ({
    id, ticker, market, status, deleted, direction: 'long', no_plan: false, schema_version: 1, created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z',
  })
  beforeEach(() => {
    api({
      action: 'batch',
      ops: [{ op: 'upsert', entity: 'Positions', rows: [
        position('p1', 'crdo', 'US', 'open'), position('p2', 'CRDO', 'US', 'open'), position('p3', '042700', 'KR', 'open'),
        position('p4', 'DONE', 'US', 'done'), position('p5', 'PLAN', 'US', 'planned'), position('p6', 'GONE', 'US', 'open'), position('p7', 'TRASH', 'US', 'open', true),
      ] }],
    })
    gas.http.routes.set(YAHOO + 'CRDO', chart('CRDO', -14400, [['2026-10-06', 72, 74, 71, 73]]))
    gas.http.routes.set(YAHOO + '042700.KS', chart('042700.KS', 32400, [['2026-10-07', 1, 2, 1, 2]]))
  })

  it('refreshes each open symbol once and keeps going past a failing one', () => {
    const r = gas.call('refreshHoldings')
    expect(r.done.sort()).toEqual(['KR:042700', 'US:CRDO'])
    expect(r.failed).toHaveLength(1)
    expect(r.failed[0]).toMatch(/^US:GONE/)
    expect(api({ action: 'pullAll' }).data.MarketCache.map((b: { id: string }) => b.id).sort()).toEqual(['KR:042700|2026-10-07', 'US:CRDO|2026-10-06'])
  })

  it('covers them in the morning run, and only KR after the KR close', () => {
    expect(gas.call('refreshMarketSeries').holdings.done).toHaveLength(2)
    expect(gas.call('refreshKrClose')).toEqual({ done: ['KR:042700'], failed: [] })
  })
})


describe('getBars', () => {
  it('fetches a date window, keeps only that window, and caches it under the trade symbol', () => {
    gas.http.routes.set(
      YAHOO + 'CRDO',
      chart('CRDO', -14400, [
        ['2026-09-01', 70, 72, 69, 71],
        ['2026-09-02', 71, 75, 70, 74],
        ['2026-09-03', 74, 76, 73, 75],
        ['2026-09-08', 75, 80, 74, 79],
      ]),
    )
    const r = api({ action: 'getBars', symbol: 'crdo', market: 'US', from: '2026-09-02', to: '2026-09-03' })
    expect(r).toMatchObject({ ok: true, cacheSymbol: 'US:CRDO', count: 2 })
    const url = gas.http.requests[0]
    expect(url).toContain('period1=' + (Date.parse('2026-09-01T00:00:00Z') / 1000))
    expect(url).toContain('period2=' + (Date.parse('2026-09-05T00:00:00Z') / 1000))
    expect(api({ action: 'pullAll' }).data.MarketCache.map((b: { id: string }) => b.id).sort()).toEqual(['US:CRDO|2026-09-02', 'US:CRDO|2026-09-03'])
  })

  it('refuses bad windows', () => {
    expect(api({ action: 'getBars', symbol: 'CRDO', market: 'US', from: '2026-09-03', to: '2026-09-02' }).error.code).toBe('bad_request')
    expect(api({ action: 'getBars', symbol: 'CRDO', market: 'US', from: '2020-01-01', to: '2026-09-02' }).error.code).toBe('bad_request')
    expect(api({ action: 'getBars', symbol: 'CRDO', market: 'IDX', from: '2026-09-01', to: '2026-09-02' }).error.code).toBe('bad_request')
    expect(api({ action: 'getBars', symbol: 'NOPE', market: 'US', from: '2026-09-01', to: '2026-09-02' }).error.code).toBe('quote_not_found')
  })
})

describe('getChartBars', () => {
  it('returns bars with time and volume for pictures, without caching them', () => {
    const body = JSON.parse(chart('CRDO', -14400, [
      ['2026-10-06', 72, 74, 71, 73],
      ['2026-10-07', 73, 75, 72, 74],
    ])[1])
    body.chart.result[0].indicators.quote[0].volume = [1000, 2500]
    gas.http.routes.set(YAHOO + 'CRDO', [200, JSON.stringify(body)])
    const r = api({ action: 'getChartBars', symbol: 'CRDO', market: 'US', from: '2026-10-07', to: '2026-10-07', interval: '5m' })
    expect(r).toMatchObject({ ok: true, interval: '5m', gmtoffset: -14400 })
    expect(r.bars).toEqual([{ date: '2026-10-07', open: 73, high: 75, low: 72, close: 74, t: Date.parse('2026-10-07T00:00:00Z') / 1000 + 14400, volume: 2500 }])
    expect(gas.http.requests.at(-1)).toMatch(/interval=5m/)
    expect(api({ action: 'pullAll' }).data.MarketCache ?? []).toHaveLength(0)
  })

  it('adds pre-market and after-hours bars only when asked, and says so', () => {
    gas.http.routes.set(YAHOO + 'CRDO', chart('CRDO', -14400, [['2026-10-07', 73, 75, 72, 74]]))
    const req = { action: 'getChartBars', symbol: 'CRDO', market: 'US', from: '2026-10-07', to: '2026-10-07' }
    expect(api({ ...req, interval: '5m' }).extended).toBe(false)
    expect(gas.http.requests.at(-1)).not.toMatch(/includePrePost/)
    expect(api({ ...req, interval: '5m', extended: true }).extended).toBe(true)
    expect(gas.http.requests.at(-1)).toMatch(/interval=5m&includePrePost=true/)
    // Daily bars have no extended version, and other quotes never ask for it.
    expect(api({ ...req, interval: '1d', extended: true }).extended).toBe(false)
    api({ action: 'getQuote', symbol: 'CRDO', market: 'US' })
    expect(gas.http.requests.at(-1)).not.toMatch(/includePrePost/)
  })

  it('explains missing intraday data and refuses bad requests', () => {
    gas.http.routes.set(YAHOO + 'CRDO', chart('CRDO', -14400, [['2026-10-06', 72, 74, 71, 73]]))
    const old = api({ action: 'getChartBars', symbol: 'CRDO', market: 'US', from: '2026-08-01', to: '2026-08-01', interval: '5m' })
    expect(old.error.code).toBe('quote_not_found')
    expect(old.error.message).toMatch(/60일/)
    expect(api({ action: 'getChartBars', symbol: 'CRDO', market: 'US', from: '2026-10-01', to: '2026-10-07', interval: '1m' }).error.code).toBe('bad_request')
    expect(api({ action: 'getChartBars', symbol: 'CRDO', market: 'US', from: '2026-09-01', to: '2026-10-07', interval: '5m' }).error.code).toBe('bad_request')
    expect(api({ action: 'getChartBars', symbol: 'CRDO', market: 'US', from: '2024-01-01', to: '2026-10-07', interval: '1d' }).error.code).toBe('bad_request')
  })
})
