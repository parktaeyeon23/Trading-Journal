import { describe, expect, it } from 'vitest'
import { valR, type AnaTrade } from '../../src/core/analysis'
import { answersFor, buyRules, inListOrder, isPlusOnly, mergeRuleMeta, missingMust, readBuyCheck, ruleGaps } from '../../src/core/buyChecks'

const meta = mergeRuleMeta({ a: { buy: true, must: true, sort: 1 }, b: { buy: true, must: false, sort: 0 } }, { a: { sort: 5 }, c: { buy: true, must: true }, bad: 3 })
const rules = [
  { id: 'a', text: 'A' },
  { id: 'b', text: 'B' },
  { id: 'c', text: 'C' },
  { id: 'review', text: '복기만' },
]
const trade = (id: string, r: number, x: Partial<AnaTrade>): AnaTrade => ({
  id, market: 'KR', setup: 'EP', regime: null, grade: null, noPlan: false, tagIds: [], emotionTagIds: [], checklist: null, buyChecks: null,
  entryDate: '2026-12-01', exitDate: '2026-12-02', holdDays: 1, net: r * 100, netKrw: r * 100, r, entryDeviationPct: null, qtyDeviationPct: null,
  stopWidened: 0, stopMoves: 0, mfeR: null, maeR: null, mfePct: null, maePct: null, ...x,
})

describe('buy checklist', () => {
  it('merges saved meta over the defaults and ignores junk', () => {
    expect(meta).toEqual({ a: { buy: true, must: true, sort: 5 }, b: { buy: true, must: false, sort: 0 }, c: { buy: true, must: true } })
    expect(mergeRuleMeta({ a: { buy: true } }, null)).toEqual({ a: { buy: true } })
    expect(mergeRuleMeta({ a: { buy: true } }, [1])).toEqual({ a: { buy: true } })
  })

  it('lists only buy rules, in order, unsorted ones last', () => {
    expect(buyRules(rules, meta)).toEqual([
      { id: 'b', text: 'B', must: false },
      { id: 'a', text: 'A', must: true },
      { id: 'c', text: 'C', must: true },
    ])
  })

  it('puts buy rules first and keeps the rest in place', () => {
    expect(inListOrder([{ id: 'x' }, { id: 'c' }, { id: 'y' }, { id: 'b' }], meta).map((r) => r.id)).toEqual(['b', 'c', 'x', 'y'])
  })

  it('counts unticked required items only, and saves unticked as not met', () => {
    const list = buyRules(rules, meta)
    expect(missingMust(list, { a: true }).map((r) => r.id)).toEqual(['c'])
    expect(answersFor(list, { a: true, gone: true })).toEqual({ b: false, a: true, c: false })
    expect([isPlusOnly(meta.b), isPlusOnly(meta.a), isPlusOnly(undefined)]).toEqual([true, false, false])
  })

  it('reads saved answers and nothing else', () => {
    expect(readBuyCheck({ sleep: 3 })).toBeNull()
    expect(readBuyCheck(null)).toBeNull()
    expect(readBuyCheck({ sleep: 3, buy_check: { setup: 'EP', items: { a: true }, at: '2026-12-31T00:00:00.000Z' } })).toEqual({ setup: 'EP', items: { a: true }, at: '2026-12-31T00:00:00.000Z' })
    expect(readBuyCheck({ buy_check: { items: { a: true } } })).toEqual({ setup: null, items: { a: true }, at: null })
  })

  it('compares met vs. not met per item; the review corrects the buy', () => {
    const T = [
      trade('1', 3, { buyChecks: { a: true, b: true } }),
      trade('2', 1, { buyChecks: { a: false }, checklist: { a: true, review: true } }),
      trade('3', -1, { buyChecks: { a: false, b: false } }),
      trade('4', 2, { setup: 'VCP 돌파', checklist: { c: true, 'builtin:stop': false } }),
      trade('5', 9, {}),
    ]
    expect(ruleGaps(T, meta, valR)).toEqual([
      { setup: 'EP', ruleId: 'b', kept: { count: 1, expectancy: 3 }, broke: { count: 1, expectancy: -1 }, gap: 4, ids: { kept: ['1'], broke: ['3'] } },
      { setup: 'EP', ruleId: 'a', kept: { count: 2, expectancy: 2 }, broke: { count: 1, expectancy: -1 }, gap: 3, ids: { kept: ['1', '2'], broke: ['3'] } },
      { setup: 'VCP 돌파', ruleId: 'c', kept: { count: 1, expectancy: 2 }, broke: { count: 0, expectancy: null }, gap: null, ids: { kept: ['4'], broke: [] } },
    ])
  })
})
