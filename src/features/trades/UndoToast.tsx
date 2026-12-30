import { useEffect } from 'react'
import { useData } from '../../data/dataStore'
import { restoreTrades } from '../../data/trades'
import { useDeleted } from './deletedStore'

const SHOW_MS = 10_000

/** "삭제했습니다 · 실행 취소", on whatever screen the user lands after deleting. */
export function UndoToast() {
  const repo = useData((s) => s.repo)
  const { last, clear } = useDeleted()
  useEffect(() => {
    if (!last) return
    const t = setTimeout(clear, SHOW_MS)
    return () => clearTimeout(t)
  }, [last, clear])
  if (!last || !repo) return null
  return (
    <div className="update-banner undo-toast" role="status">
      <span>{last.text}</span>
      <button
        type="button"
        className="btn btn-accent btn-small"
        onClick={() => {
          clear()
          void restoreTrades(repo, last.ids)
        }}
      >
        실행 취소
      </button>
    </div>
  )
}
