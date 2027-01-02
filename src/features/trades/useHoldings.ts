import { useEffect } from 'react'
import { create } from 'zustand'
import { useData } from '../../data/dataStore'
import { HOLDING_ENTITIES, loadHoldings, refreshHoldings, type Holdings } from '../../data/holdings'
import { useRepoQuery } from '../../ui/useRepoQuery'

/** Open positions with their latest close, shared by every screen that shows them. */
export function useHoldings(): Holdings | undefined {
  return useRepoQuery(loadHoldings, [], { on: HOLDING_ENTITIES })
}

interface RefreshState {
  busy: boolean
  /** What went wrong with a refresh the user asked for. */
  error: string | null
  run: (force: boolean) => Promise<void>
}

/** After an outage the automatic refresh waits this long. */
const BACKOFF_MS = 15 * 60_000
let pausedUntil = 0

export const useHoldingRefresh = create<RefreshState>((set, get) => ({
  busy: false,
  error: null,
  run: async (force) => {
    const { repo, getQuote } = useData.getState()
    if (!repo || get().busy || (!force && Date.now() < pausedUntil)) return
    set({ busy: true, error: null })
    try {
      const res = await refreshHoldings(repo, getQuote, { force })
      if (res.stopped) pausedUntil = Date.now() + BACKOFF_MS
      if (force) set({ error: res.stopped ?? (res.unknown.length ? `시세를 찾지 못한 종목: ${res.unknown.join(', ')}` : null) })
    } finally {
      set({ busy: false })
    }
  },
}))

/**
 * Keeps closes of open positions current while the app is open: once the first
 * sync is done (the server may already have them), then whenever `now` ticks past
 * a market close. Asks for nothing when everything is up to date.
 */
export function useHoldingAutoRefresh(now: string) {
  const synced = useData((s) => s.status.state === 'idle' && !!s.status.lastSyncAt)
  useEffect(() => {
    if (synced && document.visibilityState === 'visible') void useHoldingRefresh.getState().run(false)
  }, [synced, now])
}
