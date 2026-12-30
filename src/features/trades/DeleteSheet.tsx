import { useState } from 'react'
import { deletionImpact } from '../../core/deletion'
import { formatMoney } from '../../core/format'
import { useData } from '../../data/dataStore'
import { deleteTrades, type TradeBundle } from '../../data/trades'
import { Sheet } from '../../ui/Sheet'
import { tradeName } from '../../ui/tradeText'
import { useDeleted } from './deletedStore'

const NAMES_SHOWN = 5

/** Confirms deleting one or more trades and says what leaves the statistics. */
export function DeleteSheet({ trades, onClose, onDeleted }: { trades: TradeBundle[]; onClose: () => void; onDeleted: () => void }) {
  const repo = useData((s) => s.repo)
  const showUndo = useDeleted((s) => s.show)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const x = deletionImpact(trades.map((t) => ({ market: t.position.market, fills: t.fills.length, openQty: t.summary.pnl.openQty, net: t.summary.pnl.realizedNet })))
  const names = trades.map((t) => tradeName(t.position))
  const what = trades.length === 1 ? names[0] : `트레이드 ${trades.length}건`
  const money = [x.netKRW && formatMoney(x.netKRW, 'KRW'), x.netUSD && formatMoney(x.netUSD, 'USD')].filter(Boolean).join(', ')

  async function run() {
    if (!repo) return
    setBusy(true)
    try {
      const ids = trades.map((t) => t.position.id)
      await deleteTrades(repo, ids)
      showUndo(ids, `${what} 삭제했습니다.`)
      onDeleted()
    } catch (e) {
      setError(`삭제하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
      setBusy(false)
    }
  }

  return (
    <Sheet title={`${what} 삭제`} onClose={onClose}>
      <div className="stack">
        {trades.length > 1 && (
          <p className="para">
            {names.slice(0, NAMES_SHOWN).join(', ')}
            {names.length > NAMES_SHOWN && ` 외 ${names.length - NAMES_SHOWN}건`}
          </p>
        )}
        {x.fills === 0 ? (
          <p className="para">체결이 없는 계획입니다. 손익에는 영향이 없습니다.</p>
        ) : (
          <p className="notice notice-warn">
            체결 {x.fills}건{money && `, 실현손익 ${money}`}이 캘린더와 분석에서 빠집니다.
            {x.open > 0 && ` 보유 중인 트레이드 ${x.open}건은 오픈 리스크에서도 빠집니다.`}
            {x.plansOnly > 0 && ` 체결 없는 계획 ${x.plansOnly}건도 함께 삭제됩니다.`}
          </p>
        )}
        <p className="help">체결·복기·차트 기록은 남아 있어서, 트레이드 탭 맨 아래 "삭제한 트레이드"에서 언제든 복구할 수 있습니다.</p>
        {error && (
          <p className="notice notice-bad" role="alert">
            {error}
          </p>
        )}
        <div className="field-pair">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            취소
          </button>
          <button type="button" className="btn btn-danger" onClick={() => void run()} disabled={busy}>
            삭제
          </button>
        </div>
      </div>
    </Sheet>
  )
}
