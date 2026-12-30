/**
 * One-line conclusions for the calendar and analysis headlines — pure, by fixed
 * rules (no model call). A headline only claims what the numbers show; when no
 * rule fits, or part of the data could not be converted, it states the plain result.
 */
import { formatCompact, formatMoney, formatPct } from './format'
import type { CalUnit, DateBasis, EquityPoint } from './calendar'

/** Text with one stretch to highlight. */
export interface Headline {
  before: string
  mark: string
  after: string
}
const h = (before: string, mark = '', after = ''): Headline => ({ before, mark, after })
export const headlineText = (x: Headline) => x.before + x.mark + x.after

const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`

/** 을/를 for a word; a trailing R reads "알". */
export function objectParticle(word: string): '을' | '를' {
  const c = word.charCodeAt(word.length - 1)
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 ? '을' : '를'
  return /[RLMN]$/i.test(word) ? '을' : '를'
}

/** Size of an amount in words: 7.9R, 1146만원, 8,000원, 1,234달러, 2.4%. */
export function amountText(value: number, unit: CalUnit): string {
  const v = Math.abs(value)
  switch (unit) {
    case 'R':
      return `${v.toFixed(1)}R`
    case 'PCT':
      return formatPct(v, 1)
    case 'USD':
      return `${Math.round(v).toLocaleString('en-US')}달러`
    case 'KRW':
      return v >= 1e4 ? `${formatCompact(v, 'KRW').slice(1)}원` : `${formatMoney(v, 'KRW', false).slice(1)}원`
  }
}
export const signedAmount = (value: number, unit: CalUnit) => {
  const text = amountText(value, unit)
  return `${!/[1-9]/.test(text) ? '' : value > 0 ? '+' : '−'}${text}`
}

// ---------- calendar ----------

export interface PeriodStoryInput {
  /** 12월, 2026년, 이 주 */
  period: string
  unit: CalUnit
  /** Which day a result is booked on (changes the wording only). */
  basis: DateBasis
  total: number
  /** Exits left out because they could not be converted. */
  missing: number
  curve: EquityPoint[]
  /** Result in the period per position, with the name to show. */
  trades: { name: string; value: number; lastDate: string }[]
}

export interface Story {
  headline: Headline
  detail: string
}

export function periodStory(p: PeriodStoryInput): Story {
  const amount = (v: number) => signedAmount(v, p.unit)
  const obj = `${p.period}${objectParticle(p.period)}`
  if (!p.trades.length) return { headline: h(`${p.period} 청산이 없다`), detail: p.missing ? '손익을 환산할 수 없는 청산만 있습니다.' : '청산하면 여기에 결과가 정리됩니다.' }
  const byValue = [...p.trades].sort((a, b) => b.value - a.value)
  const best = byValue[0]
  const worst = byValue[byValue.length - 1]
  const plain: Story = {
    headline: h(`${p.period} 손익은 ${p.total > 0 ? '플러스다' : p.total < 0 ? '마이너스다' : '본전이다'}`),
    detail:
      p.trades.length === 1
        ? `${best.name} ${amount(best.value)}, 청산한 트레이드는 이 한 건입니다.`
        : [best.value > 0 && `가장 큰 수익은 ${best.name} ${amount(best.value)}`, worst.value < 0 && `가장 큰 손실은 ${worst.name} ${amount(worst.value)}`].filter(Boolean).join(', ') + '입니다.',
  }
  // A partial total can point the wrong way, so it gets no story.
  if (p.missing > 0 || p.total === 0) return plain

  // The last day the running total changed sides, after at least two days on the other side.
  const sign = Math.sign(p.total)
  let i = p.curve.length - 1
  while (i >= 0 && Math.sign(p.curve[i].cum) === sign) i--
  if (i >= 1 && i < p.curve.length - 1 && p.curve.slice(0, i + 1).every((d) => Math.sign(d.cum) === -sign)) {
    const prev = p.curve[i]
    const day = p.curve[i + 1]
    const cause = p.trades.filter((t) => t.lastDate === day.date && Math.sign(t.value) === sign).sort((a, b) => Math.abs(b.value) - Math.abs(a.value))[0]
    return {
      headline: h(sign > 0 ? `하루가 ${obj} 뒤집었다` : `하루가 ${p.period} 수익을 지웠다`),
      detail: `${md(prev.date)}까지 ${amount(prev.cum)}이던 손익이 ${md(day.date)}${cause ? ` ${cause.name} ${p.basis === 'exit' ? '청산' : '진입 건'}으로` : '에'} ${sign > 0 ? '플러스' : '마이너스'}가 됐습니다.`,
    }
  }

  // One trade outweighs all the others together.
  const top = sign > 0 ? best : worst
  const rest = p.total - top.value
  if (p.trades.length >= 2 && Math.sign(rest) === -sign) {
    return {
      headline: h(sign > 0 ? `${top.name} 한 건이 ${obj} 살렸다` : `${top.name} 한 건이 ${p.period} 수익을 지웠다`),
      detail: `${top.name} ${amount(top.value)}, 나머지 ${p.trades.length - 1}건 합계는 ${amount(rest)}입니다.`,
    }
  }
  return plain
}

// ---------- analysis ----------

export interface Sides {
  wins: number
  losses: number
  gain: number
  /** ≤ 0 */
  loss: number
  total: number
}

export function sides(values: number[]): Sides {
  const w = values.filter((v) => v > 0)
  const l = values.filter((v) => v < 0)
  const gain = w.reduce((s, v) => s + v, 0)
  const loss = l.reduce((s, v) => s + v, 0)
  return { wins: w.length, losses: l.length, gain, loss, total: gain + loss }
}

export function resultHeadline(s: Sides, unit: CalUnit): Headline {
  const text = amountText(s.total, unit)
  if (!/[1-9]/.test(text)) return h('번 만큼 잃었다')
  const verb = `${objectParticle(text)} ${s.total > 0 ? '벌었다' : '잃었다'}`
  const lead = s.total > 0 ? (s.losses > s.wins ? `${s.losses}번 지고도 ` : `${s.wins}번 이겨 `) : s.wins > s.losses ? `${s.wins}번 이기고도 ` : `${s.losses}번 져서 `
  return h(lead, text, verb)
}

/** Compares everything won with everything lost. */
export function sidesTitle(s: Sides): string {
  if (!s.wins && !s.losses) return '이긴 트레이드도 진 트레이드도 없다'
  if (!s.losses) return `이긴 ${s.wins}건, 진 트레이드는 없다`
  if (!s.wins) return `진 ${s.losses}건, 이긴 트레이드는 없다`
  const ratio = s.gain / -s.loss
  const up = ratio >= 1
  const times = (up ? ratio : 1 / ratio).toFixed(1)
  if (times === '1.0') return `이긴 ${s.wins}건과 진 ${s.losses}건의 크기가 비슷했다`
  return up ? `이긴 ${s.wins}건이 진 ${s.losses}건보다 ${times}배 컸다` : `진 ${s.losses}건이 이긴 ${s.wins}건보다 ${times}배 컸다`
}

export interface StripRow {
  key: string
  label: string
  total: number
  points: { id: string; name: string; value: number }[]
}

/** The trade without which a winning row (3+ trades) would be at or below zero. */
export function carrier(row: StripRow): StripRow['points'][number] | null {
  if (row.total <= 0 || row.points.length < 3) return null
  const top = row.points.reduce((a, b) => (b.value > a.value ? b : a))
  return row.total - top.value < 0 ? top : null
}

export function breakdownTitle(rows: StripRow[]): string {
  if (rows.length < 2) return '어디서 벌고 어디서 잃었나'
  const most = rows.reduce((a, b) => (b.points.length > a.points.length ? b : a))
  const c = carrier(most)
  if (c && rows.filter((r) => r.points.length === most.points.length).length === 1) return `가장 많이 한 ${most.label}, ${c.name} 한 건을 빼면 손실이다`
  const best = rows.reduce((a, b) => (b.total > a.total ? b : a))
  const worst = rows.reduce((a, b) => (b.total < a.total ? b : a))
  if (best.total > 0 && worst.total < 0) return `${best.label}에서 벌고 ${worst.label}에서 잃었다`
  if (best.total > 0) return `${best.label}에서 가장 많이 벌었다`
  return worst.total < 0 ? `${worst.label}에서 가장 많이 잃었다` : '어디서 벌고 어디서 잃었나'
}
