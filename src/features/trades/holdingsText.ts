import { formatMoney, formatSignedPct } from '../../core/format'
import { asOfLabel, type HoldingRow, type HoldingTotal } from '../../core/holdings'
import type { Holding } from '../../data/holdings'
import { currencyOf, shortDateTime } from '../../ui/tradeText'

export const rowsOf = (list: Holding[]): HoldingRow[] => list.map((h) => ({ market: h.trade.position.market, now: h.now, date: h.price?.date ?? null }))
/** "12/30 종가" for the prices behind these positions' P&L. */
export const asOf = (list: Holding[]) => asOfLabel(list.flatMap((h) => (h.now && h.price ? [h.price] : [])), shortDateTime)

/** Money of a total: one currency as it is, both markets together in won (with the parts behind it). */
export function totalMoney(t: HoldingTotal): { value: number | null; currency: 'KRW' | 'USD'; parts: string | null } {
  if (t.USD === null) return { value: t.KRW, currency: 'KRW', parts: null }
  if (t.KRW === null) return { value: t.USD, currency: 'USD', parts: null }
  return { value: t.inKrw, currency: 'KRW', parts: `KR ${formatMoney(t.KRW, 'KRW')} · US ${formatMoney(t.USD, 'USD')}` }
}

/** Why a position has no unrealized P&L yet. */
export const noValueText = (h: Holding | undefined) => (h?.units ? '주식 수 환산 필요' : '시세 없음')

/** "$48.21 (+3.10%)" */
export function priceNow(h: Holding): string {
  return `${formatMoney(h.price!.price, currencyOf(h.trade.position.market), false)} (${formatSignedPct(h.now!.pct)})`
}
