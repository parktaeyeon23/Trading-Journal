import { holdingTotal } from '../../core/holdings'
import { useData } from '../../data/dataStore'
import type { Holdings } from '../../data/holdings'
import { PnlText } from '../../ui/TradeBits'
import { asOf, rowsOf, totalMoney } from './holdingsText'
import { useHoldingRefresh } from './useHoldings'

/** Under the 보유 중 heading: what the open positions are worth against their cost, apart from realized P&L. */
export function HoldingsTotal({ holdings }: { holdings: Holdings }) {
  const configured = useData((s) => !!s.config)
  const { busy, error, run } = useHoldingRefresh()
  const { list, usdkrw } = holdings
  const t = holdingTotal(rowsOf(list), usdkrw)
  const m = totalMoney(t)
  const left = t.count - t.valued
  return (
    <div className="holdings-total">
      <span className="field-label">평가손익</span>
      {t.valued > 0 ? (
        <>
          <PnlText value={m.value} kind="money" currency={m.currency} className="holdings-sum" />
          <PnlText value={t.r} kind="r" className="strong" />
          <span className="small faint">
            {m.parts && <span className="num">{m.parts} · </span>}
            {asOf(list)} 기준{left > 0 ? ` · ${left}종목 제외` : ''}
          </span>
        </>
      ) : (
        <span className="small faint">{busy ? '시세를 받는 중…' : configured ? '아직 받은 시세가 없습니다' : '설정에서 백엔드를 연결하면 종가를 받아 계산합니다'}</span>
      )}
      {configured && (
        <button type="button" className="btn btn-secondary btn-small push-right" disabled={busy} onClick={() => void run(true)}>
          {busy ? '받는 중…' : '시세 갱신'}
        </button>
      )}
      {error && (
        <p className="help holdings-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
