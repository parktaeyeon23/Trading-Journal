import { useState } from 'react'
import { useData } from '../../data/dataStore'
import { loadDeletedTrades, restoreTrades, TRADE_ENTITIES } from '../../data/trades'
import { PnlText } from '../../ui/TradeBits'
import { currencyOf, shortDateTime, tradeName } from '../../ui/tradeText'
import { useRepoQuery } from '../../ui/useRepoQuery'
import { useDeleted } from './deletedStore'

const PAGE = 20

/** Deleted trades, newest deletion first, each restorable with everything it had. */
export function DeletedTrades() {
  const repo = useData((s) => s.repo)
  const clearUndo = useDeleted((s) => s.clear)
  const trades = useRepoQuery((r) => loadDeletedTrades(r), [], { on: TRADE_ENTITIES })
  const [shown, setShown] = useState(PAGE)
  if (!trades?.length || !repo) return null
  return (
    <details className="cal-more deleted-trades">
      <summary>삭제한 트레이드 {trades.length}</summary>
      <ul className="log card">
        {trades.slice(0, shown).map((t) => {
          const p = t.position
          return (
            <li key={p.id}>
              <b>{tradeName(p)}</b>
              <span className="faint">
                {p.market}
                {p.setup ? ` · ${p.setup}` : ''} · {t.fills.length ? `체결 ${t.fills.length}건` : '체결 없는 계획'}
              </span>
              {t.summary.pnl.exitQty > 0 && <PnlText value={t.summary.pnl.realizedNet} kind="money" currency={currencyOf(p.market)} />}
              <span className="faint num">{shortDateTime(p.updated_at)} 삭제</span>
              <button
                type="button"
                className="btn btn-secondary btn-small push-right"
                aria-label={`${tradeName(p)} 복구`}
                onClick={() => {
                  clearUndo()
                  void restoreTrades(repo, [p.id])
                }}
              >
                복구
              </button>
            </li>
          )
        })}
      </ul>
      {trades.length > shown && (
        <button type="button" className="btn btn-secondary" onClick={() => setShown((n) => n + PAGE)}>
          더 보기 ({trades.length - shown})
        </button>
      )}
    </details>
  )
}
