import { describe, expect, it } from 'vitest'
import {
  MCD_GRADES,
  assetAlerts,
  breakerState,
  cleanOptionValue,
  defaultSession,
  gradeRank,
  isRunning,
  layerBar,
  marketOrder,
  marketSession,
  needsLatest,
  optionAge,
  riskText,
  staleCommentary,
  shortStamp,
} from '../../src/core/marketCondition'

describe('gradeRank', () => {
  it('orders 관망 < 방어 < 선별 < 공격 and rejects unknowns', () => {
    expect(MCD_GRADES.map(gradeRank)).toEqual([0, 1, 2, 3])
    expect(gradeRank('모름')).toBe(-1)
    expect(gradeRank(null)).toBe(-1)
  })
})

describe('defaultSession', () => {
  it('shows the KR session 07:00–16:59 KST and US otherwise', () => {
    expect(defaultSession(new Date('2026-11-30T22:00:00Z'))).toBe('KR') // 07:00 KST
    expect(defaultSession(new Date('2026-11-30T07:59:00Z'))).toBe('KR') // 16:59 KST
    expect(defaultSession(new Date('2026-11-30T08:00:00Z'))).toBe('US') // 17:00 KST
    expect(defaultSession(new Date('2026-11-30T21:59:00Z'))).toBe('US') // 06:59 KST
  })
})

describe('marketSession / marketOrder', () => {
  it('puts the chosen session first', () => {
    expect(marketSession('KOSDAQ')).toBe('KR')
    expect(marketSession('NDX')).toBe('US')
    expect(marketOrder('KR')[0]).toBe('KOSPI')
    expect(marketOrder('US')).toEqual(['SPX', 'NDX', 'KOSPI', 'KOSDAQ'])
  })
})

describe('breakerState', () => {
  it('stays open with room left', () => {
    const s = breakerState({ base_grade: '선별', max_new_trades: 2 }, { today_stopouts: 1, today_new_trades: 1 })
    expect(s).toMatchObject({ triggered: false, tradesLeft: 1, stopsLeft: 1, limits: { stops: 2, dayLossPct: 1.5, weekLossPct: 3 } })
  })
  it('trips on the stop count, daily loss, weekly loss and trade count', () => {
    expect(breakerState({ base_grade: '선별', max_new_trades: 2 }, { today_stopouts: 2 }).reasons).toEqual(['당일 손절 2회 ≥ 한도 2회'])
    expect(breakerState({ base_grade: '선별', max_new_trades: 2 }, { today_pnl_pct: -1.5 }).reasons).toEqual(['당일 손실 -1.5% ≤ -1.5%'])
    expect(breakerState({ base_grade: '공격', max_new_trades: 4 }, { week_pnl_pct: '-6' }).reasons).toEqual(['주간 손실 -6% ≤ -6%'])
    expect(breakerState({ base_grade: '방어', max_new_trades: 1 }, { today_new_trades: 1 })).toMatchObject({
      triggered: true,
      tradesLeft: 0,
      reasons: ['신규 진입 1건 = 한도 1건'],
    })
  })
  it('always stops new entries at 관망, even with no account data', () => {
    expect(breakerState({ base_grade: '관망', max_new_trades: 0 }, null)).toMatchObject({
      triggered: true,
      tradesLeft: 0,
      stopsLeft: 0,
      reasons: ['관망 등급: 신규 진입 없음'],
    })
  })
  it('ignores gains and unreadable numbers', () => {
    const s = breakerState({ base_grade: '방어', max_new_trades: 1 }, { today_pnl_pct: 2, week_pnl_pct: 'x', today_stopouts: '' })
    expect(s.triggered).toBe(false)
    expect(s.stopsLeft).toBe(1)
  })
})

describe('layerBar', () => {
  it('clamps to ±2 and maps to half-width percent', () => {
    expect(layerBar(1)).toEqual({ score: 1, side: 'pos', widthPct: 25 })
    expect(layerBar(-5)).toEqual({ score: -2, side: 'neg', widthPct: 50 })
    expect(layerBar(0)).toEqual({ score: 0, side: 'zero', widthPct: 0 })
    expect(layerBar(undefined).side).toBe('zero')
  })
})

describe('optionAge', () => {
  it('measures hours since a KST entry and flags past 72h as stale', () => {
    const now = new Date('2026-11-30T14:00:00Z') // 23:00 KST
    expect(optionAge('2026-11-30T20:00', now)).toEqual({ hours: 3, stale: false })
    expect(optionAge('2026-11-27T22:00', now)?.stale).toBe(true)
    expect(optionAge(null, now)).toBeNull()
    expect(optionAge('nonsense', now)).toBeNull()
  })
})

describe('shortStamp / isRunning / cleanOptionValue', () => {
  it('formats the judged-at stamp', () => {
    expect(shortStamp('2026-11-30T22:33')).toBe('11/30 22:33')
    expect(shortStamp('')).toBe('')
  })
  it('knows which server states are in progress', () => {
    expect(['queued', 'collecting', 'breadth', 'judging'].every(isRunning)).toBe(true)
    expect(isRunning('done')).toBe(false)
    expect(isRunning(undefined)).toBe(false)
  })
  it('strips currency, commas, percent and spaces from number fields only', () => {
    expect(cleanOptionValue('call_wall', '$ 1,720 ')).toBe('1720')
    expect(cleanOptionValue('vol_vs_30d_pct', '100.7%')).toBe('100.7')
    expect(cleanOptionValue('data_updated_at', ' 2026-11-28 03:05 ')).toBe('2026-11-28 03:05')
  })
})

describe('needsLatest', () => {
  it('fetches only when the server has a different judgment than the device', () => {
    expect(needsLatest(null, '2026-12-01T00:40')).toBe(true)
    expect(needsLatest('2026-11-30T23:21', '2026-12-01T00:40')).toBe(true)
    expect(needsLatest('2026-12-01T00:40', '2026-12-01T00:40')).toBe(false)
    expect(needsLatest('2026-12-01T00:40', null)).toBe(false)
  })
})

describe('코드 판정', () => {
  const r = { asof: '2026-12-30', grade: '관망' as const, odds_pct: 27, base_pct: 14, power: '높음' }
  it('등급을 과거 비율로 읽고, 구분력이 낮은 시장은 그렇게 말한다', () => {
    expect(riskText(r)).toBe('관망이던 날의 27%가 20거래일 안에 5% 넘게 빠졌습니다 (평소 14%)')
    expect(riskText({ ...r, power: '낮음' })).toContain('참고만')
    expect(riskText({ ...r, odds_pct: null })).toBeNull()
  })
  it('등급만 새로 계산한 날에는 해설 시각을 알린다', () => {
    expect(staleCommentary({ judged_at: '2026-12-31T07:10', commentary_at: '2026-12-27T21:08' })).toBe('2026-12-27T21:08')
    expect(staleCommentary({ judged_at: '2026-12-27T21:08', commentary_at: '2026-12-27T21:08' })).toBeNull()
    expect(staleCommentary({ judged_at: '2026-12-27T21:08' })).toBeNull()
  })
})

describe('assetAlerts', () => {
  const item = (state: '우호' | '보통' | '주의' | '위험') => ({ name: 'x', state, value: '', line: '' })
  it('조심할 항목만 센다', () => {
    expect(assetAlerts([{ name: '채권', score: 0, state: '보통', items: [item('우호'), item('주의')] }, { name: '환율', score: -1.5, state: '위험', items: [item('주의'), item('위험')] }])).toBe('위험 1 · 주의 2')
    expect(assetAlerts([{ name: '채권', score: 1, state: '우호', items: [item('우호'), item('보통')] }])).toBe('')
  })
})
