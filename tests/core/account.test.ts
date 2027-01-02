import { describe, expect, it } from 'vitest'
import { accountAt, combinedPoints, normalizePoints, sizeChanges } from '../../src/core/account'

const US = [
  { date: '2026-09-07', size: 50_000 },
  { date: '2026-11-16', size: 20_000 },
]

describe('account size over time', () => {
  it('gives the size in force that day; before the first entry, the first size', () => {
    expect(accountAt(US, '2026-11-15')).toBe(50_000)
    expect(accountAt(US, '2026-11-16')).toBe(20_000)
    expect(accountAt(US, '2026-12-31')).toBe(20_000)
    expect(accountAt(US, '2026-09-01')).toBe(50_000)
    expect(accountAt([], '2026-12-31')).toBeNull()
  })
  it('sorts, keeps the last entry of a day and drops broken ones', () => {
    expect(
      normalizePoints([{ date: '2026-12-11', size: 9 }, { date: '2026-10-08', size: 30 }, { date: '2026-12-11', size: 10 }, { date: 'x', size: 1 }, { date: '2026-01-01', size: 0 }, null, { date: '2026-01-02', size: '5' }]),
    ).toEqual([
      { date: '2026-10-08', size: 30 },
      { date: '2026-12-11', size: 10 },
    ])
    expect(normalizePoints('nonsense')).toEqual([])
  })
  it('keeps only real changes', () => {
    expect(sizeChanges([...US, { date: '2026-10-05', size: 50_000 }, { date: '2026-12-20', size: 20_000 }])).toEqual(US)
  })
  it('adds both markets in KRW, changing when either does', () => {
    const KR = [{ date: '2026-10-12', size: 8_000_000 }]
    expect(combinedPoints(KR, US, 1400)).toEqual([
      { date: '2026-09-07', size: 8_000_000 + 70_000_000 },
      { date: '2026-10-12', size: 78_000_000 },
      { date: '2026-11-16', size: 36_000_000 },
    ])
    expect(combinedPoints(KR, US, null)).toEqual(KR)
    expect(combinedPoints([], [], 1400)).toEqual([])
  })
})
