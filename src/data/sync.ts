import { BackendError, type BackendAdapter, type UpsertResult } from './backend'
import type { LocalRepo } from './repo'
import { backoffMs, buildBatch } from './syncPlan'
import { ENTITY_ORDER, type BaseRow, type EntityName } from './types'

export type SyncState = 'unconfigured' | 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncStatus {
  state: SyncState
  pending: number
  lastSyncAt: string | null
  /** Human-readable reason for the last failure, if any. */
  lastError: string | null
  /** Error code of the last failure (e.g. 'unauthorized'), if any. */
  lastErrorCode: string | null
  conflicts: number
}

export interface SyncReport {
  pushed: number
  pulled: number
  conflicts: number
  rejected: number
}

export interface SyncEngineOptions {
  onStatus?: (s: SyncStatus) => void
  /** Delay after a local write before syncing, so a burst of edits goes in one batch. */
  debounceMs?: number
  /** Background sync interval while the app is open. */
  intervalMs?: number
  isOnline?: () => boolean
  /** Background syncs only run while the app is on screen. */
  isVisible?: () => boolean
  now?: () => Date
  /** Runs on this device's first sync, with everything the server has, before anything is applied or uploaded. */
  onFirstPull?: (server: Partial<Record<EntityName, BaseRow[]>>) => Promise<void>
  /** Runs after every successful sync, when this device has caught up with the server. */
  onSynced?: () => Promise<void>
}

/** Ops per request — keeps each Apps Script execution short. */
const OPS_PER_REQUEST = 10
/** The pull checkpoint; absent until this device's first sync. */
export const META_LAST_SERVER_TIME = 'lastServerTime'
const META_LAST_SYNC_AT = 'lastSyncAt'

/**
 * Push local changes, then pull remote ones. One sync runs at a time; calls
 * during a run share it. Retryable failures back off exponentially.
 */
export class SyncEngine {
  private repo: LocalRepo
  private adapter: BackendAdapter | null = null
  private opts: Required<SyncEngineOptions>
  private running: Promise<SyncReport | null> | null = null
  /** A sync was asked for while one was running: run once more after it. */
  private again = false
  private failures = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private intervalTimer: ReturnType<typeof setInterval> | null = null
  private cleanup: (() => void)[] = []
  status: SyncStatus = {
    state: 'unconfigured',
    pending: 0,
    lastSyncAt: null,
    lastError: null,
    lastErrorCode: null,
    conflicts: 0,
  }

  constructor(repo: LocalRepo, opts: SyncEngineOptions = {}) {
    this.repo = repo
    this.opts = {
      onStatus: opts.onStatus ?? (() => {}),
      debounceMs: opts.debounceMs ?? 1500,
      intervalMs: opts.intervalMs ?? 5 * 60 * 1000,
      isOnline: opts.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine)),
      isVisible: opts.isVisible ?? (() => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden')),
      now: opts.now ?? (() => new Date()),
      onFirstPull: opts.onFirstPull ?? (async () => {}),
      onSynced: opts.onSynced ?? (async () => {}),
    }
  }

  /** Sets (or clears) the backend. Resets the failure count so the next sync runs right away. */
  setAdapter(adapter: BackendAdapter | null) {
    this.adapter = adapter
    this.failures = 0
    this.clearRetry()
    void this.refreshStatus({ state: adapter ? 'idle' : 'unconfigured', lastError: null, lastErrorCode: null })
  }

  /** Wires automatic syncing: after local writes, when coming back online, and on an interval. */
  start() {
    this.cleanup.push(
      this.repo.onChange((_entity, origin) => {
        void this.refreshStatus({})
        // Rows that just came from the server need no push; syncing again would only re-pull.
        if (origin === 'local') this.scheduleSoon()
      }),
    )
    if (typeof window !== 'undefined') {
      const online = () => void this.syncNow()
      const offline = () => void this.refreshStatus({ state: 'offline' })
      // Back on screen (phone unlocked, tab switched back): catch up right away.
      const visible = () => {
        if (document.visibilityState === 'visible') void this.syncNow()
      }
      window.addEventListener('online', online)
      window.addEventListener('offline', offline)
      document.addEventListener('visibilitychange', visible)
      this.cleanup.push(() => {
        window.removeEventListener('online', online)
        window.removeEventListener('offline', offline)
        document.removeEventListener('visibilitychange', visible)
      })
    }
    this.intervalTimer = setInterval(() => {
      if (this.opts.isVisible()) void this.syncNow()
    }, this.opts.intervalMs)
    void this.refreshStatus({})
    void this.syncNow()
  }

  stop() {
    this.cleanup.forEach((fn) => fn())
    this.cleanup = []
    if (this.intervalTimer) clearInterval(this.intervalTimer)
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.clearRetry()
  }

  /** Runs a sync now (or joins the one in progress). Resolves null when nothing could run. */
  syncNow(): Promise<SyncReport | null> {
    if (this.running) return this.running
    this.running = this.run().finally(() => {
      this.running = null
      if (this.again) {
        this.again = false
        void this.syncNow()
      }
    })
    return this.running
  }

  private scheduleSoon() {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      // A sync already running may have read the outbox before this write: go again after it.
      if (this.running) this.again = true
      void this.syncNow()
    }, this.opts.debounceMs)
  }

  private clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
  }

  private async run(): Promise<SyncReport | null> {
    if (!this.adapter) {
      await this.refreshStatus({ state: 'unconfigured' })
      return null
    }
    if (!this.opts.isOnline()) {
      await this.refreshStatus({ state: 'offline' })
      return null
    }
    this.clearRetry()
    await this.refreshStatus({ state: 'syncing' })
    try {
      const report = await this.pushThenPull(this.adapter)
      // Its own failure must not turn a finished sync into an error; it runs again next time.
      await this.opts.onSynced().catch((err) => console.error('onSynced', err))
      this.failures = 0
      const at = this.opts.now().toISOString()
      await this.repo.setMeta(META_LAST_SYNC_AT, at)
      await this.refreshStatus({ state: 'idle', lastSyncAt: at, lastError: null, lastErrorCode: null })
      return report
    } catch (err) {
      const be = err instanceof BackendError ? err : new BackendError('internal', String((err as Error)?.message ?? err))
      this.failures++
      if (be.retryable) {
        this.retryTimer = setTimeout(() => void this.syncNow(), backoffMs(this.failures))
      }
      await this.refreshStatus({ state: be.code === 'network' && !this.opts.isOnline() ? 'offline' : 'error', lastError: describe(be), lastErrorCode: be.code })
      return null
    }
  }

  private async pushThenPull(adapter: BackendAdapter): Promise<SyncReport> {
    const report: SyncReport = { pushed: 0, pulled: 0, conflicts: 0, rejected: 0 }

    // ---- first sync: see what the account has before sending anything ----
    if (!(await this.repo.getMeta<string>(META_LAST_SERVER_TIME))) {
      const all = await adapter.pullAll(null)
      await this.opts.onFirstPull(all.data as Partial<Record<EntityName, BaseRow[]>>)
      await this.applyPulled(all, report)
    }

    // ---- push ----
    const entries = await this.repo.pendingEntries()
    if (entries.length) {
      const { ops, seqs } = buildBatch(entries)
      const maxSeq = Math.max(...seqs)
      const results: UpsertResult[] = []
      for (let i = 0; i < ops.length; i += OPS_PER_REQUEST) {
        results.push(...(await adapter.batch(ops.slice(i, i + OPS_PER_REQUEST))))
      }
      await this.repo.clearOutbox(seqs)
      const at = this.opts.now().toISOString()
      for (let i = 0; i < results.length; i++) {
        const op = ops[i]
        const res = results[i]
        report.pushed += res.inserted + res.updated + res.unchanged
        for (const rej of res.rejected) {
          report.rejected++
          await this.repo.addConflict({ kind: 'rejected', entity: op.entity, id: rej.id, local: op.rows[rej.index] ?? null, server: null, errors: rej.errors, at })
        }
        for (const c of res.conflicts) {
          report.conflicts++
          const sent = op.rows.find((r) => r.id === c.id) ?? null
          await this.repo.addConflict({ kind: 'conflict', entity: op.entity, id: c.id, local: sent, server: c.server, at })
          // The server's newer version wins locally too, unless the user edited again meanwhile.
          if (!(await this.repo.hasPending(op.entity, c.id, maxSeq))) {
            await this.repo.applyServerRows(op.entity, [c.server])
          }
        }
      }
    }

    // ---- pull ----
    const since = (await this.repo.getMeta<string>(META_LAST_SERVER_TIME)) ?? null
    await this.applyPulled(await adapter.pullAll(since), report)
    return report
  }

  private async applyPulled(pulled: Awaited<ReturnType<BackendAdapter['pullAll']>>, report: SyncReport): Promise<void> {
    for (const entity of ENTITY_ORDER) {
      const rows = (pulled.data[entity] ?? []) as BaseRow[]
      report.pulled += await this.repo.applyServerRows(entity, rows)
    }
    await this.repo.setMeta(META_LAST_SERVER_TIME, pulled.serverTime)
  }

  /** Forgets the pull checkpoint so the next sync downloads everything again. */
  async resetCheckpoint() {
    await this.repo.setMeta(META_LAST_SERVER_TIME, null)
  }

  private async refreshStatus(patch: Partial<SyncStatus>) {
    const [pending, conflicts, lastSyncAt] = await Promise.all([
      this.repo.pendingCount(),
      this.repo.conflictCount(),
      this.repo.getMeta<string>(META_LAST_SYNC_AT),
    ])
    this.status = { ...this.status, lastSyncAt: lastSyncAt ?? this.status.lastSyncAt, ...patch, pending, conflicts }
    if (!this.adapter && this.status.state !== 'unconfigured') this.status.state = 'unconfigured'
    this.opts.onStatus(this.status)
  }
}

function describe(err: BackendError): string {
  switch (err.code) {
    case 'unauthorized':
      return 'API Secret이 맞지 않습니다.'
    case 'not_setup':
      return 'GAS에서 setupSheets()를 먼저 실행하세요.'
    case 'network':
      return '서버에 연결할 수 없습니다. 네트워크나 웹앱 URL을 확인하세요.'
    case 'busy':
      return '서버가 다른 저장을 처리 중입니다. 잠시 후 다시 시도합니다.'
    default:
      return err.message
  }
}
