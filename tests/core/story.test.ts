import { describe, expect, it } from 'vitest'
import { amountText, breakdownTitle, carrier, headlineText, objectParticle, periodStory, resultHeadline, sides, sidesTitle, signedAmount, type PeriodStoryInput, type StripRow } from '../../src/core/story'

/** Builds the curve from day → value so totals always agree. */
function month(days: [string, string, number][], over: Partial<PeriodStoryInput> = {}): PeriodStoryInput {
  let cum = 0
  const curve = days.map(([d, , v]) => ({ date: `2026-12-${d}`, cum: (cum += v), dd: 0 }))
  const by = new Map<string, { name: string; value: number; lastDate: string }>()
  for (const [d, name, v] of days) by.set(name, { name, value: (by.get(name)?.value ?? 0) + v, lastDate: `2026-12-${d}` })
  return { period: '12월', unit: 'KRW', basis: 'exit', total: cum, missing: 0, curve, trades: [...by.values()], ...over }
}

describe('amounts and particles', () => {
  it('writes each unit in words', () => {
    expect(amountText(7.89, 'R')).toBe('7.9R')
    expect(amountText(-1_762_800, 'KRW')).toBe('176만원')
    expect(amountText(8000, 'KRW')).toBe('8,000원')
    expect(amountText(124_000_000, 'KRW')).toBe('1.24억원')
    expect(amountText(1234.4, 'USD')).toBe('1,234달러')
    expect(amountText(2.44, 'PCT')).toBe('2.4%')
    expect(signedAmount(-460_000, 'KRW')).toBe('−46만원')
    expect(signedAmount(0.01, 'R')).toBe('0.0R')
  })
  it('picks 을/를 by the final sound', () => {
    expect(['12월', '2026년', '7.9R', '176만원'].map(objectParticle)).toEqual(['을', '을', '을', '을'])
    expect(['이 주', '1,234달러', '2.4%'].map(objectParticle)).toEqual(['를', '를', '를'])
  })
})

describe('periodStory', () => {
  it('tells when one day turned the period', () => {
    const s = periodStory(month([['01', 'A', -910_000], ['07', 'B', -550_000], ['16', 'SK하이닉스', 3_220_000]]))
    expect(headlineText(s.headline)).toBe('하루가 12월을 뒤집었다')
    expect(s.detail).toBe('12/7까지 −146만원이던 손익이 12/16 SK하이닉스 청산으로 플러스가 됐습니다.')
  })
  it('tells when one day erased the gains', () => {
    const s = periodStory(month([['01', 'A', 500_000], ['07', 'B', 200_000], ['16', 'C', -900_000]]))
    expect(headlineText(s.headline)).toBe('하루가 12월 수익을 지웠다')
    expect(s.detail).toContain('12/16 C 청산으로 마이너스')
  })
  it('does not claim a turn when the total crossed zero more than once', () => {
    const s = periodStory(month([['01', 'A', 100_000], ['02', 'B', -300_000], ['03', 'C', -100_000], ['16', 'D', 900_000]]))
    expect(headlineText(s.headline)).toBe('D 한 건이 12월을 살렸다')
    expect(s.detail).toBe('D +90만원, 나머지 3건 합계는 −30만원입니다.')
  })
  it('names the trade that sank the period', () => {
    const s = periodStory(month([['01', 'A', -900_000], ['02', 'B', 300_000]]))
    expect(headlineText(s.headline)).toBe('A 한 건이 12월 수익을 지웠다')
  })
  it('stays plain without a clear story, with missing rates, and when empty', () => {
    expect(headlineText(periodStory(month([['01', 'A', 100_000], ['02', 'B', 300_000]])).headline)).toBe('12월 손익은 플러스다')
    expect(periodStory(month([['01', 'A', 100_000], ['02', 'B', 300_000]])).detail).toBe('가장 큰 수익은 B +30만원입니다.')
    const partial = periodStory(month([['01', 'A', -910_000], ['07', 'B', -550_000], ['16', 'C', 3_220_000]], { missing: 1 }))
    expect(headlineText(partial.headline)).toBe('12월 손익은 플러스다')
    expect(headlineText(periodStory(month([])).headline)).toBe('12월 청산이 없다')
    expect(headlineText(periodStory(month([['01', 'A', -1000]], { period: '이 주' })).headline)).toBe('이 주 손익은 마이너스다')
    expect(headlineText(periodStory(month([['01', 'A', 1000], ['02', 'B', -1000]])).headline)).toBe('12월 손익은 본전이다')
  })
})

describe('analysis headlines', () => {
  const say = (v: number[], unit: 'R' | 'KRW' = 'R') => headlineText(resultHeadline(sides(v), unit))
  it('matches the result and the win count', () => {
    expect(say([5, -1, -1])).toBe('2번 지고도 3.0R을 벌었다')
    expect(say([2, 2, -1])).toBe('2번 이겨 3.0R을 벌었다')
    expect(say([1, 1, -5])).toBe('2번 이기고도 3.0R을 잃었다')
    expect(say([1, -2, -2])).toBe('2번 져서 3.0R을 잃었다')
    expect(say([1, -1])).toBe('번 만큼 잃었다')
    expect(say([11_460_000], 'KRW')).toBe('1번 이겨 1146만원을 벌었다')
  })
  it('compares the two sides in either direction', () => {
    expect(sidesTitle(sides([18, -10]))).toBe('이긴 1건이 진 1건보다 1.8배 컸다')
    expect(sidesTitle(sides([10, -9, -9]))).toBe('진 2건이 이긴 1건보다 1.8배 컸다')
    expect(sidesTitle(sides([10, -10]))).toContain('비슷했다')
    expect(sidesTitle(sides([1]))).toBe('이긴 1건, 진 트레이드는 없다')
    expect(sidesTitle(sides([-1]))).toBe('진 1건, 이긴 트레이드는 없다')
    expect(sidesTitle(sides([]))).toBe('이긴 트레이드도 진 트레이드도 없다')
  })
  const row = (label: string, ...values: number[]): StripRow => ({ key: label, label, total: values.reduce((a, b) => a + b, 0), points: values.map((value, i) => ({ id: `${label}${i}`, name: `${label}${i}`, value })) })
  it('finds the trade that carries a row', () => {
    expect(carrier(row('EP', 3.3, 1, -1, -2))?.id).toBe('EP0')
    expect(carrier(row('EP', 3, 2, -1))).toBeNull()
    expect(carrier(row('EP', 3, -1))).toBeNull()
    expect(carrier(row('EP', -3, 1, -1))).toBeNull()
  })
  it('titles the breakdown by the strongest true claim', () => {
    expect(breakdownTitle([row('VCP', 3, 1), row('EP', 3.3, 1, -1, -2)])).toBe('가장 많이 한 EP, EP0 한 건을 빼면 손실이다')
    expect(breakdownTitle([row('VCP', 3, 1), row('EP', -1, -2, 1)])).toBe('VCP에서 벌고 EP에서 잃었다')
    expect(breakdownTitle([row('VCP', 3, 1), row('EP', 1)])).toBe('VCP에서 가장 많이 벌었다')
    expect(breakdownTitle([row('VCP', -3), row('EP', -1)])).toBe('VCP에서 가장 많이 잃었다')
    expect(breakdownTitle([row('VCP', -3)])).toBe('어디서 벌고 어디서 잃었나')
  })
})
