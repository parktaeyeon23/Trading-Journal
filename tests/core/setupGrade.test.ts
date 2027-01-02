import { describe, expect, it } from 'vitest'
import { askedInReview, inListOrder, type RuleMetaMap } from '../../src/core/buyChecks'
import { gradeRules, gradeSetup, readSetupCheck, setupCheckFor, setupCheckOf, splitName } from '../../src/core/setupGrade'

const META: RuleMetaMap = {
  m: { grade: true, must: false, sort: 0 },
  l: { grade: true, must: false, sort: 1 },
  k: { grade: true, must: true, sort: 2 },
  s: { grade: true, sort: 3 },
  r: { grade: true, sort: 4 },
  buy: { buy: true, must: true, sort: 0 },
  off: { grade: false },
}
const ROWS = [
  { id: 'r', text: '거리: 50일선에서 4 ATR 이내' },
  { id: 'buy', text: '당일 저가에서 3% 이내' },
  { id: 'k', text: '수축: 폭이 줄어듦' },
  { id: 'l', text: '주도주: 30% 이상 상승' },
  { id: 'off', text: '꺼진 항목' },
  { id: 'own', text: '직접 쓴 복기 규칙' },
  { id: 's', text: '이평선을 타고 횡보' },
  { id: 'm', text: '시장: 지수가 20일선 위' },
]
const RULES = gradeRules(ROWS, META)
const tick = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, true]))

describe('the grade list', () => {
  it('takes only grade items, in order, with the name split off', () => {
    expect(RULES.map((r) => r.id)).toEqual(['m', 'l', 'k', 's', 'r'])
    expect(RULES[2]).toEqual({ id: 'k', name: '수축', text: '폭이 줄어듦', key: true })
    expect(RULES[3]).toEqual({ id: 's', name: '', text: '이평선을 타고 횡보', key: false })
  })
  it('splits only a short name before a colon', () => {
    expect(splitName('지지 겹침: 2개 이상')).toEqual({ name: '지지 겹침', text: '2개 이상' })
    expect(splitName('주도주：상위')).toEqual({ name: '주도주', text: '상위' })
    expect(splitName('개장 시각이 지난 뒤 09:30')).toEqual({ name: '', text: '개장 시각이 지난 뒤 09:30' })
    expect(splitName(':')).toEqual({ name: '', text: ':' })
  })
  it('is listed after the buy checks in settings and never asked in the review', () => {
    expect(inListOrder(ROWS, META).map((r) => r.id)).toEqual(['buy', 'm', 'l', 'k', 's', 'r', 'off', 'own'])
    expect(ROWS.filter((r) => askedInReview(META[r.id])).map((r) => r.id)).toEqual(['buy', 'off', 'own'])
  })
})

describe('grading', () => {
  it('counts boxes: 5 A+, 4 A, 3 B, fewer C', () => {
    expect(gradeSetup(RULES, tick('m', 'l', 'k', 's', 'r'))).toMatchObject({ grade: 'A+', met: 5, total: 5 })
    expect(gradeSetup(RULES, tick('m', 'l', 'k', 's')).grade).toBe('A')
    expect(gradeSetup(RULES, tick('m', 'l', 'k')).grade).toBe('B')
    expect(gradeSetup(RULES, tick('m', 'k')).grade).toBe('C')
    expect(gradeSetup(RULES, tick('k')).grade).toBe('C')
  })
  it('stops at B without the ★ item', () => {
    const r = gradeSetup(RULES, tick('m', 'l', 's', 'r'))
    expect(r.grade).toBe('B')
    expect(r.cappedBy?.name).toBe('수축')
    expect(gradeSetup(RULES, tick('m', 'l', 's'))).toMatchObject({ grade: 'B', cappedBy: null }) // B anyway
    expect(gradeSetup(RULES, tick('m', 'l')).grade).toBe('C')
  })
  it('gives no grade to an untouched list, an empty one, or ticks of another setup', () => {
    expect(gradeSetup(RULES, {}).grade).toBeNull()
    expect(gradeSetup([], tick('m')).grade).toBeNull()
    expect(gradeSetup(RULES, tick('other')).grade).toBeNull()
  })
  it('works with a list the user shortened', () => {
    const two = RULES.slice(1, 3)
    expect(gradeSetup(two, tick('l', 'k')).grade).toBe('A+')
    expect(gradeSetup(two, tick('k')).grade).toBe('A')
    expect(gradeSetup(two, tick('l')).grade).toBe('B')
  })
})

describe('saved answers', () => {
  it('round-trips every item on screen', () => {
    const c = setupCheckOf('VCP 돌파', RULES, tick('m', 'l', 'k', 's', 'other'), null)!
    expect(c).toEqual({ setup: 'VCP 돌파', items: { m: true, l: true, k: true, s: true, r: false }, grade: 'A', at: null })
    expect(readSetupCheck({ sleep: 3, setup_check: c })).toEqual(c)
    expect(setupCheckOf('VCP 돌파', RULES, {}, null)).toBeNull()
  })
  it('reads nothing out of nothing and drops an unknown grade', () => {
    for (const x of [null, undefined, {}, { setup_check: null }, { setup_check: { grade: 'A' } }]) expect(readSetupCheck(x)).toBeNull()
    expect(readSetupCheck({ setup_check: { items: { a: true }, grade: 'S' } })).toEqual({ setup: null, items: { a: true }, grade: null, at: null })
  })
  it('does not carry over to another setup', () => {
    const pre = { setup_check: setupCheckOf('EP', RULES, tick('m'), null) }
    expect(setupCheckFor(pre, 'EP')?.grade).toBe('C')
    expect(setupCheckFor(pre, 'Pullback')).toBeNull()
    expect(setupCheckFor(pre, null)).toBeNull()
  })
})
