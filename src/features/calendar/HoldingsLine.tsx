import { eventValue, type CalUnit, type UnitContext } from '../../core/calendar'
import type { MarketFilter } from '../../ui/filterStore'
import { hrefFor } from '../../ui/routes'
import { useHoldings } from '../trades/useHoldings'
import { asOf } from '../trades/holdingsText'
import { full, toneClass } from './calText'

/** Open positions in one line, in the calendar's unit. Kept out of the realized totals around it. */
export function HoldingsLine({ unit, market, ctx }: { unit: CalUnit; market: MarketFilter; ctx: UnitContext }) {
  const list = useHoldings()?.list.filter((h) => market === 'ALL' || h.trade.position.market === market)
  if (!list?.length) return null
  const values = list.map((h) => (h.now ? eventValue({ tradeId: h.trade.position.id, market: h.trade.position.market, date: h.price!.date, net: h.now.money, r: h.now.r }, unit, ctx) : null))
  const known = values.filter((v): v is number => v !== null)
  const total = known.reduce((a, b) => a + b, 0)
  const left = list.length - known.length
  return (
    <a className="holdings-line" href={hrefFor('trades')}>
      <span>
        보유 <b className="num">{list.length}</b>종목 평가손익
      </span>
      {known.length ? <b className={`num ${toneClass(total)}`}>{full(total, unit)}</b> : <span className="faint">시세 없음</span>}
      <span className="small faint">
        {asOf(list)}
        {left > 0 && known.length > 0 ? ` · ${left}종목 제외` : ''} · 아래 실현 손익과 별개
      </span>
    </a>
  )
}
