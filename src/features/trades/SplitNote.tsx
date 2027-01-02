import { useState } from 'react'
import { useData } from '../../data/dataStore'
import { SplitError, splitsOf, undoSplit } from '../../data/splits'
import type { TradeBundle } from '../../data/trades'
import { useRepoQuery } from '../../ui/useRepoQuery'

/** Share-count conversions of this trade, the undo for the latest, and the way to a new one. */
export function SplitNote({ trade, onConvert }: { trade: TradeBundle; onConvert: () => void }) {
  const repo = useData((s) => s.repo)
  const id = trade.position.id
  const done = useRepoQuery((r) => splitsOf(r, id), [id], { on: ['Settings'] })
  const [error, setError] = useState<string | null>(null)

  async function undo() {
    if (!repo || !window.confirm('마지막 주식 수 환산을 되돌릴까요?')) return
    try {
      await undoSplit(repo, id)
      setError(null)
    } catch (err) {
      setError(err instanceof SplitError ? err.message : String(err))
    }
  }

  return (
    <>
      {done?.map((e, i) => (
        <div key={e.id} className="row wrap">
          <span className="help" style={{ margin: 0 }}>
            <span className="num">{e.exDate}</span> 기준 <b className="num">{e.ratio.from.toLocaleString()}주 → {e.ratio.to.toLocaleString()}주</b> 환산함
          </span>
          {i === done.length - 1 && (
            <button type="button" className="btn btn-secondary btn-small push-right" onClick={() => void undo()}>
              되돌리기
            </button>
          )}
        </div>
      ))}
      {error && (
        <p className="notice notice-bad" role="alert">
          {error}
        </p>
      )}
      <div className="row wrap">
        <span className="help" style={{ margin: 0 }}>
          무상증자·분할로 주식 수가 바뀌었다면
        </span>
        <button type="button" className="btn btn-secondary btn-small push-right" onClick={onConvert}>
          주식 수 환산
        </button>
      </div>
    </>
  )
}
