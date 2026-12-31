import { create } from 'zustand'
import { BackendError, type BackendAdapter, type ChartBarsResult, type ChartInterval, type QuoteMarket, type QuoteResult } from './backend'
import { openAppDb } from './db'
import { GasAdapter, type GasConfig } from './gasAdapter'
import { LocalRepo } from './repo'
import { upgradeSetups } from './setups'
import { SyncEngine, type SyncStatus } from './sync'
import { ensureDefaults } from './trades'
import { UploadQueue } from './uploads'

const META_BACKEND = 'backend'

interface DataState {
  ready: boolean
  repo: LocalRepo | null
  engine: SyncEngine | null
  uploads: UploadQueue | null
  config: GasConfig | null
  status: SyncStatus
  /** Bumped on every local data change (writes, sync pulls), so screens can re-read. */
  version: number
  /** Bumped when the chart upload queue changes (kept apart so upload progress doesn't re-read every screen). */
  uploadsVersion: number
  init: () => Promise<void>
  saveConfig: (cfg: GasConfig | null) => Promise<void>
  /** Live quote through the backend. Throws BackendError('not_setup') when no backend is set. */
  getQuote: (symbol: string, market: QuoteMarket) => Promise<QuoteResult>
  /** Bars for a closed trade's window; they arrive locally with the next sync pull. */
  getBars: (symbol: string, market: 'KR' | 'US', from: string, to: string) => Promise<{ cacheSymbol: string; count: number }>
  getChartBars: (symbol: string, market: 'KR' | 'US', from: string, to: string, interval: ChartInterval) => Promise<ChartBarsResult>
}

let initPromise: Promise<void> | null = null

export function makeAdapter(cfg: GasConfig | null): BackendAdapter | null {
  return cfg && cfg.url && cfg.secret ? new GasAdapter(cfg) : null
}

export const useData = create<DataState>((set, get) => ({
  ready: false,
  repo: null,
  engine: null,
  uploads: null,
  config: null,
  status: { state: 'unconfigured', pending: 0, lastSyncAt: null, lastError: null, lastErrorCode: null, conflicts: 0 },
  version: 0,
  uploadsVersion: 0,

  init: () => {
    initPromise ??= (async () => {
      const db = await openAppDb()
      const repo = new LocalRepo(db)
      const engine = new SyncEngine(repo, { onStatus: (status) => set({ status: { ...status } }), onSynced: () => upgradeSetups(repo) })
      repo.onChange(() => set((s) => ({ version: s.version + 1 })))
      await ensureDefaults(repo)
      const config = (await repo.getMeta<GasConfig>(META_BACKEND)) ?? null
      if (!makeAdapter(config)) await upgradeSetups(repo)
      engine.setAdapter(makeAdapter(config))
      const uploads = new UploadQueue(repo, () => makeAdapter(get().config))
      uploads.onChange(() => set((s) => ({ uploadsVersion: s.uploadsVersion + 1 })))
      window.addEventListener('online', () => void uploads.run())
      // Images waiting from an earlier session go out as soon as possible.
      setInterval(() => void uploads.run(), 60_000)
      set({ repo, engine, uploads, config, ready: true })
      engine.start()
      void uploads.run()
    })()
    return initPromise
  },

  saveConfig: async (cfg) => {
    const { repo, engine } = get()
    if (!repo || !engine) return
    const clean = cfg ? { url: cfg.url.trim(), secret: cfg.secret.trim() } : null
    await repo.setMeta(META_BACKEND, clean)
    set({ config: clean })
    engine.setAdapter(makeAdapter(clean))
    if (clean) {
      void engine.syncNow()
      void get().uploads?.run()
    }
  },

  getBars: async (symbol, market, from, to) => {
    const adapter = makeAdapter(get().config)
    if (!adapter) throw new BackendError('not_setup', '설정에서 백엔드를 먼저 연결하세요.')
    return adapter.getBars(symbol, market, from, to)
  },

  getChartBars: async (symbol, market, from, to, interval) => {
    const adapter = makeAdapter(get().config)
    if (!adapter) throw new BackendError('not_setup', '설정에서 백엔드를 먼저 연결하세요.')
    return adapter.getChartBars(symbol, market, from, to, interval)
  },

  getQuote: async (symbol, market) => {
    const adapter = makeAdapter(get().config)
    if (!adapter) throw new BackendError('not_setup', '설정에서 백엔드를 먼저 연결하세요.')
    const quote = await adapter.getQuote(symbol, market)
    // The server cached the bars; pull them so they are available offline too.
    void get().engine?.syncNow()
    return quote
  },
}))
