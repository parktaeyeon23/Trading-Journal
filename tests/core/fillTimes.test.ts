import { describe, expect, it } from 'vitest'
import { extendedSessions, regularVwap, sessionOf, sessionVwap } from '../../src/core/chartData'
import { barWindows, checkFillTimes, nearestBar, placeInBar, type TimeBar } from '../../src/core/fillTimes'

const sec = (iso: string) => Date.parse(iso) / 1000
/** 5-minute US bars from a New York clock time (December: UTC−5). */
const bars = (date: string, from: string, ranges: [number, number][]): TimeBar[] => ranges.map(([low, high], i) => ({ t: sec(`${date}T${from}:00-05:00`) + i * 300, date, low, high }))
const ny = (t: number) => new Date((t - 5 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ')
const fill = (id: string, side: 'buy' | 'sell', ts: string, price: number, created_at = ts, qty = 10) => ({ id, side, ts: new Date(ts).toISOString(), created_at: new Date(created_at).toISOString(), price, qty })
const input = { direction: 'long' as const, market: 'US' as const, today: '2026-12-30' }

describe('sessionOf', () => {
  it('splits the US day by the New York clock, daylight saving included', () => {
    expect(['04:00', '09:29', '09:30', '15:59', '16:00', '19:59', '20:00', '03:59'].map((h) => sessionOf(sec(`2026-12-29T${h}:00-05:00`), 'US'))).toEqual(['pre', 'pre', 'regular', 'regular', 'post', 'post', 'closed', 'closed'])
    expect(sessionOf(sec('2026-10-06T13:30:00Z'), 'US')).toBe('regular') // 09:30 EDT
    expect(sessionOf(sec('2026-12-06T10:00:00-05:00'), 'US')).toBe('closed') // Sunday
  })
  it('keeps KR to the regular session with the closing auction', () => {
    expect(['08:59', '09:00', '15:30', '15:31'].map((h) => sessionOf(sec(`2026-12-29T${h}:00+09:00`), 'KR'))).toEqual(['closed', 'regular', 'regular', 'closed'])
  })
  it('asks for extended sessions only on days with a fill there', () => {
    const f = [{ ts: '2026-12-29T14:35:00Z' }, { ts: '2026-12-30T12:00:00Z' }] // 09:35 on the 29th, 07:00 on the 30th
    expect(extendedSessions(f, 'US', '2026-12-29')).toEqual([])
    expect(extendedSessions(f, 'US', '2026-12-30')).toEqual(['pre'])
  })
})

describe('regularVwap', () => {
  it('ignores extended bars, so the line is the same with or without them', () => {
    const b = (h: string, p: number, volume: number) => ({ t: sec(`2026-12-29T${h}:00-05:00`), date: '2026-12-29', high: p, low: p, close: p, volume })
    const reg = [b('09:30', 10, 100), b('09:35', 12, 300)]
    const v = regularVwap([b('09:25', 50, 900), ...reg, b('16:00', 50, 900)], 'US')
    expect(v).toEqual([null, ...sessionVwap(reg), null])
  })
})

describe('barWindows', () => {
  it('covers the days around each fill, merges close ones and stays inside what is kept', () => {
    const f = (d: string) => ({ ts: `${d}T15:00:00Z` })
    expect(barWindows([f('2026-12-28')], 'US', '2026-12-30')).toEqual([{ from: '2026-12-24', to: '2026-12-30' }])
    expect(barWindows([f('2026-12-14'), f('2026-12-14'), f('2026-12-28')], 'US', '2026-12-30')).toEqual([
      { from: '2026-12-10', to: '2026-12-17' },
      { from: '2026-12-24', to: '2026-12-30' },
    ])
    expect(barWindows([f('2026-12-28'), f('2026-12-29')], 'US', '2026-12-30')).toHaveLength(1)
    // 58 days before 12-30 is 11-02; older fills are not requested at all.
    expect(barWindows([f('2026-11-03'), f('2026-10-20')], 'US', '2026-12-30')).toEqual([{ from: '2026-11-02', to: '2026-11-06' }])
  })
  it('never asks for more than the backend limit', () => {
    const all = Array.from({ length: 40 }, (_, i) => ({ ts: new Date(Date.parse('2026-11-10T15:00:00Z') + i * 86400000).toISOString() }))
    for (const w of barWindows(all, 'US', '2026-12-30')) expect((Date.parse(w.to) - Date.parse(w.from)) / 86400000).toBeLessThanOrEqual(7)
  })
})

describe('checkFillTimes', () => {
  // 12-29 regular: 100–101, 101–102, 102–103, 101–102, 99–100 · 12-30 from 09:30: 104–105, 105–106, 99–100
  const day1 = bars('2026-12-29', '09:30', [[100, 101], [101.2, 102], [102.1, 103], [101.2, 102], [99, 99.9]])
  const day2 = bars('2026-12-30', '09:30', [[104, 105], [105.1, 106], [99, 99.9]])
  const all = [...day1, ...day2]

  it('leaves a fill alone when its own bar traded at the price', () => {
    const [c] = checkFillTimes({ ...input, bars: all, fills: [fill('b', 'buy', '2026-12-29T09:37:20-05:00', 101.5)] })
    expect(c.status).toBe('match')
    expect(c.runs).toEqual([])
  })

  it('accepts a price rounded to the cent at the edge of the bar', () => {
    const edge = [{ ...day1[0], high: 101.4958 }]
    expect(checkFillTimes({ ...input, bars: edge, fills: [fill('b', 'buy', '2026-12-29T09:31:00-05:00', 101.5)] })[0].status).toBe('match')
    expect(checkFillTimes({ ...input, bars: edge, fills: [fill('b', 'buy', '2026-12-29T09:31:00-05:00', 101.52)] })[0].status).toBe('missing')
  })

  it('offers the stretches that traded at the price, only before the fill was recorded', () => {
    // Typed the next morning before the open: 12-30 bars come later, so only 12-29 can be right.
    const [, s] = checkFillTimes({ ...input, bars: all, fills: [fill('b', 'buy', '2026-12-29T09:31:00-05:00', 100.5), fill('s', 'sell', '2026-12-30T07:49:00-05:00', 101.6)] })
    expect(s.status).toBe('pick')
    expect(s.session).toBe('pre')
    expect(s.runs.map((r) => [r.date, r.session, r.bars.map(ny)])).toEqual([
      ['2026-12-29', 'regular', ['12-29 09:35']],
      ['2026-12-29', 'regular', ['12-29 09:45']],
    ])
    expect(s.dates).toEqual(['2026-12-29'])
  })

  it('drops exits before the entry, and follows an entry time as it is picked', () => {
    // The entry's bar (09:50) never traded at 102.5; the only bar that did is 09:40.
    const fills = [fill('b', 'buy', '2026-12-29T09:50:00-05:00', 102.5), fill('s', 'sell', '2026-12-29T09:52:00-05:00', 101.6)]
    const open = checkFillTimes({ ...input, bars: all, fills })
    expect(open[0].runs.flatMap((r) => r.bars).map(ny)).toEqual(['12-29 09:40'])
    expect(open[1].runs.flatMap((r) => r.bars).map(ny)).toEqual(['12-29 09:35', '12-29 09:45'])
    const after = checkFillTimes({ ...input, bars: all, fills, picked: new Map([['b', day1[2].t]]) })
    expect(after[1].runs.flatMap((r) => r.bars).map(ny)).toEqual(['12-29 09:45'])
  })

  it('says when no bar traded at the price, with the bar it was recorded in', () => {
    const [c] = checkFillTimes({ ...input, bars: all, fills: [fill('b', 'buy', '2026-12-30T09:36:00-05:00', 95.5)] })
    expect(c.status).toBe('missing')
    expect(c.at).toMatchObject({ low: 105.1, high: 106 })
  })

  it('marks overnight fills and fills older than the bars kept', () => {
    const [night] = checkFillTimes({ ...input, bars: all, fills: [fill('b', 'buy', '2026-12-29T20:55:00-05:00', 95.5)] })
    expect([night.status, night.session, night.at]).toEqual(['missing', 'closed', null])
    expect(checkFillTimes({ ...input, bars: all, fills: [fill('b', 'buy', '2026-10-20T10:00:00-04:00', 95.5)] })[0].status).toBe('expired')
  })

  it('does not blame the price when there are no bars for those days', () => {
    expect(checkFillTimes({ ...input, bars: day2, fills: [fill('b', 'buy', '2026-12-14T10:00:00-05:00', 95.5)] })[0].status).toBe('nodata')
    expect(checkFillTimes({ ...input, bars: [], fills: [fill('b', 'buy', '2026-12-29T10:00:00-05:00', 95.5)] })[0].status).toBe('nodata')
  })

  it('splits a stretch where bars are missing or the session changes', () => {
    const gap = [...bars('2026-12-29', '09:20', [[50, 51], [50, 51], [50, 51]]), ...bars('2026-12-29', '09:45', [[50, 51]])]
    const [c] = checkFillTimes({ ...input, bars: gap, fills: [fill('b', 'buy', '2026-12-29T11:00:00-05:00', 50.5)] })
    expect(c.runs.map((r) => [r.session, r.bars.length])).toEqual([['pre', 2], ['regular', 1], ['regular', 1]])
    expect(ny(nearestBar(c.runs, sec('2026-12-29T09:39:00-05:00'))!)).toBe('12-29 09:45')
  })

  it('works for shorts, where the sell is the entry', () => {
    const fills = [fill('s', 'sell', '2026-12-29T09:41:00-05:00', 102.5), fill('b', 'buy', '2026-12-29T09:52:00-05:00', 101.6)]
    const r = checkFillTimes({ ...input, direction: 'short', bars: all, fills })
    expect(r.map((c) => c.status)).toEqual(['match', 'pick'])
    expect(r[1].runs.flatMap((x) => x.bars).map(ny)).toEqual(['12-29 09:45'])
  })
})

describe('placeInBar', () => {
  it('uses the bar start, but keeps an exit after an entry in the same bar', () => {
    expect(placeInBar(3000, true, [])).toBe(3000)
    expect(placeInBar(3000, false, [2900])).toBe(3000)
    expect(placeInBar(3000, false, [2900, 3100.4])).toBe(3101)
    expect(placeInBar(3000, false, [3299.9])).toBe(3299)
  })
})
