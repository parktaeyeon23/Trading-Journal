import type { RowError } from './backend'
import { CONFLICTS, META, OUTBOX, type AppDb } from './db'
import { shouldApplyServerRow, type OutboxEntry } from './syncPlan'
import { ENTITY_ORDER, type BaseRow, type EntityMap, type EntityName } from './types'

/** What a caller passes to put(): any subset of fields, id optional for new rows. */
export type RowInput<E extends EntityName> = Partial<Omit<EntityMap[E], 'created_at' | 'updated_at'>> & { id?: string }

export interface ConflictRecord {
  seq?: number
  /** conflict: the server had a newer version and won. rejected: the server refused the row. */
  kind: 'conflict' | 'rejected'
  entity: EntityName
  id: string | null
  local: BaseRow | null
  server: BaseRow | null
  errors?: RowError[]
  at: string
}

export interface ListOptions {
  includeDeleted?: boolean
}

/** local: a write made on this device (needs pushing). server: rows applied from a pull. */
export type ChangeOrigin = 'local' | 'server'
type Listener = (entity: EntityName | null, origin: ChangeOrigin) => void

export function newId(): string {
  return crypto.randomUUID()
}

/** Drops undefined so rows stay JSON-clean and match what the server stores. */
function clean<T extends object>(row: T): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) if (v !== undefined) out[k] = v
  return out as T
}

/**
 * Local-first data access. Every write lands in IndexedDB and the outbox in one
 * transaction, so a change is never saved without also being queued for sync.
 * Screens read only through this class.
 */
export class LocalRepo {
  readonly db: AppDb
  private now: () => Date
  private listeners = new Set<Listener>()
  /** Bumped on every change to an entity (all of them for imports), for read caches. */
  private changes = new Map<EntityName, number>()

  constructor(db: AppDb, now: () => Date = () => new Date()) {
    this.db = db
    this.now = now
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(entity: EntityName | null, origin: ChangeOrigin = 'local') {
    for (const e of entity ? [entity] : ENTITY_ORDER) this.changes.set(e, (this.changes.get(e) ?? 0) + 1)
    this.listeners.forEach((fn) => fn(entity, origin))
  }

  /** A key that changes whenever any of these entities changes — for caching reads. */
  changeKey(entities: readonly EntityName[]): string {
    return entities.map((e) => this.changes.get(e) ?? 0).join('.')
  }

  // ---------- reads ----------

  async get<E extends EntityName>(entity: E, id: string): Promise<EntityMap[E] | undefined> {
    return this.db.get(entity, id)
  }

  async list<E extends EntityName>(entity: E, opts: ListOptions = {}): Promise<EntityMap[E][]> {
    const rows = (await this.db.getAll(entity)) as EntityMap[E][]
    return opts.includeDeleted ? rows : rows.filter((r) => !r.deleted)
  }

  /** MarketCache rows of one symbol (e.g. "IDX:USDKRW", "KR:042700"), oldest first, via the symbol/date index. */
  async listSymbol(symbol: string): Promise<EntityMap['MarketCache'][]> {
    const range = IDBKeyRange.bound([symbol, ''], [symbol, '\uffff'])
    const rows = (await this.db.getAllFromIndex('MarketCache', 'symbol_date', range)) as EntityMap['MarketCache'][]
    return rows.filter((r) => !r.deleted)
  }

  async listByIndex<E extends EntityName>(entity: E, index: string, value: IDBValidKey): Promise<EntityMap[E][]> {
    const rows = (await this.db.getAllFromIndex(entity, index, value)) as EntityMap[E][]
    return rows.filter((r) => !r.deleted)
  }

  async listByPosition<E extends EntityName>(entity: E, positionId: string, opts: ListOptions = {}): Promise<EntityMap[E][]> {
    const rows = (await this.db.getAllFromIndex(entity, 'position_id', positionId)) as EntityMap[E][]
    return opts.includeDeleted ? rows : rows.filter((r) => !r.deleted)
  }

  // ---------- writes ----------

  /**
   * Creates or patches a row. Fields not given keep their current values.
   * updated_at always moves forward, even for two writes in the same millisecond,
   * so the server's last-write-wins ordering matches the order of local edits.
   */
  async put<E extends EntityName>(entity: E, input: RowInput<E>): Promise<EntityMap[E]> {
    const id = input.id ?? newId()
    const tx = this.db.transaction([entity, OUTBOX], 'readwrite')
    const existing = (await tx.objectStore(entity).get(id)) as BaseRow | undefined
    const now = this.now()
    let updatedMs = now.getTime()
    if (existing && Date.parse(existing.updated_at) >= updatedMs) updatedMs = Date.parse(existing.updated_at) + 1
    const nowIso = now.toISOString()
    const row = clean({
      deleted: false,
      ...existing,
      ...input,
      id,
      created_at: existing?.created_at ?? nowIso,
      updated_at: new Date(updatedMs).toISOString(),
    }) as unknown as EntityMap[E]
    await tx.objectStore(entity).put(row)
    const entry: Omit<OutboxEntry, 'seq'> = { entity, id, row: row as BaseRow, at: nowIso }
    await tx.objectStore(OUTBOX).add(entry)
    await tx.done
    this.emit(entity)
    return row
  }

  /** Soft delete: the row stays (deleted = true) so the deletion syncs like any edit. */
  async remove(entity: EntityName, id: string): Promise<void> {
    const existing = await this.get(entity, id)
    if (!existing || existing.deleted) return
    await this.put(entity, { id, deleted: true } as RowInput<typeof entity>)
  }

  // ---------- defaults ----------

  /** Writes placeholder rows that are not on this device yet, without queueing them (see defaults.ts). */
  async seed(entity: EntityName, rows: BaseRow[]): Promise<void> {
    const tx = this.db.transaction(entity, 'readwrite')
    let n = 0
    for (const row of rows) {
      if (await tx.store.get(row.id)) continue
      await tx.store.put(row)
      n++
    }
    await tx.done
    if (n) this.emit(entity, 'server')
  }

  /** Forgets rows (and their queued uploads) as if they had never been on this device. Only for untouched defaults. */
  async discard(entity: EntityName, ids: string[]): Promise<void> {
    if (!ids.length) return
    const tx = this.db.transaction([entity, OUTBOX], 'readwrite')
    const outbox = tx.objectStore(OUTBOX)
    for (const id of ids) {
      await tx.objectStore(entity).delete(id)
      for (const seq of await outbox.index('entity_id').getAllKeys([entity, id])) await outbox.delete(seq)
    }
    await tx.done
    this.emit(entity, 'server')
  }

  // ---------- export / restore ----------

  /** Every row of every entity, deleted ones included. */
  async exportAll(): Promise<Partial<Record<EntityName, BaseRow[]>>> {
    const out: Partial<Record<EntityName, BaseRow[]>> = {}
    for (const e of ENTITY_ORDER) out[e] = (await this.db.getAll(e)) as BaseRow[]
    return out
  }

  /**
   * Replaces all local data with a dump in one transaction and queues every
   * row for upload. Unsent local changes are dropped (the caller confirms
   * this with the user first). Rows keep their own updated_at, so the server
   * keeps any version newer than the file and reports it as a conflict.
   */
  async importAll(data: Partial<Record<EntityName, BaseRow[]>>): Promise<number> {
    const stores = [...ENTITY_ORDER, OUTBOX]
    const tx = this.db.transaction(stores, 'readwrite')
    const at = this.now().toISOString()
    const outbox = tx.objectStore(OUTBOX)
    // Requests are queued without awaiting each one: IndexedDB runs them in
    // order inside the transaction, and one round trip per row made a large
    // restore take minutes. Any failure still aborts the whole transaction.
    const requests: Promise<unknown>[] = [outbox.clear()]
    let n = 0
    for (const e of ENTITY_ORDER) {
      const store = tx.objectStore(e)
      requests.push(store.clear())
      for (const row of data[e] ?? []) {
        const r = clean(row)
        requests.push(store.put(r), outbox.add({ entity: e, id: r.id, row: r, at }))
        n++
      }
    }
    await Promise.all([...requests, tx.done])
    this.emit(null)
    return n
  }

  // ---------- sync support ----------

  async pendingEntries(): Promise<OutboxEntry[]> {
    return (await this.db.getAll(OUTBOX)) as OutboxEntry[]
  }

  async pendingCount(): Promise<number> {
    return this.db.count(OUTBOX)
  }

  async clearOutbox(seqs: number[]): Promise<void> {
    if (!seqs.length) return
    const tx = this.db.transaction(OUTBOX, 'readwrite')
    await Promise.all(seqs.map((s) => tx.store.delete(s)))
    await tx.done
  }

  /** Is there an unsent change for this row (optionally newer than a given seq)? */
  async hasPending(entity: EntityName, id: string, afterSeq = 0): Promise<boolean> {
    const keys = (await this.db.getAllKeysFromIndex(OUTBOX, 'entity_id', [entity, id])) as number[]
    return keys.some((k) => k > afterSeq)
  }

  /**
   * Writes rows that came from the server, skipping any that would clobber an
   * unsent local change or a newer local copy. Does not touch the outbox.
   */
  async applyServerRows(entity: EntityName, rows: BaseRow[]): Promise<number> {
    if (!rows.length) return 0
    const tx = this.db.transaction([entity, OUTBOX], 'readwrite')
    const store = tx.objectStore(entity)
    // Requests are queued together rather than one round trip per row (a first
    // sync can bring tens of thousands of MarketCache rows); IndexedDB still
    // runs them in order inside the transaction.
    const range = IDBKeyRange.bound([entity, ''], [entity, '￿'])
    const [pendingKeys, locals] = await Promise.all([
      tx.objectStore(OUTBOX).index('entity_id').getAllKeys(range),
      Promise.all(rows.map((r) => store.get(r.id) as Promise<BaseRow | undefined>)),
    ])
    const pendingIds = new Set<string>()
    if (pendingKeys.length) {
      const entries = await Promise.all(pendingKeys.map((k) => tx.objectStore(OUTBOX).get(k) as Promise<OutboxEntry | undefined>))
      for (const e of entries) if (e) pendingIds.add(e.id)
    }
    const writes: Promise<unknown>[] = []
    rows.forEach((row, i) => {
      if (shouldApplyServerRow(locals[i], row, pendingIds.has(row.id))) writes.push(store.put(clean(row)))
    })
    const applied = writes.length
    await Promise.all([...writes, tx.done])
    if (applied) this.emit(entity, 'server')
    return applied
  }

  async addConflict(rec: ConflictRecord): Promise<void> {
    await this.db.add(CONFLICTS, rec)
  }

  async conflictCount(): Promise<number> {
    return this.db.count(CONFLICTS)
  }

  async listConflicts(): Promise<ConflictRecord[]> {
    return ((await this.db.getAll(CONFLICTS)) as ConflictRecord[]).reverse()
  }

  async clearConflicts(): Promise<void> {
    await this.db.clear(CONFLICTS)
  }

  /**
   * Sends the server-refused rows again as they are now on this device (e.g.
   * after a backend update that accepts them), then clears those records.
   * @return how many rows were queued
   */
  async resendRejected(): Promise<number> {
    const tx = this.db.transaction([...ENTITY_ORDER, OUTBOX, CONFLICTS], 'readwrite')
    const at = this.now().toISOString()
    const seen = new Set<string>()
    let n = 0
    let cursor = await tx.objectStore(CONFLICTS).openCursor()
    while (cursor) {
      const c = cursor.value as ConflictRecord
      if (c.kind === 'rejected') {
        const key = `${c.entity}|${c.id}`
        const row = c.id ? ((await tx.objectStore(c.entity).get(c.id)) as BaseRow | undefined) : undefined
        if (row && !seen.has(key)) {
          seen.add(key)
          await tx.objectStore(OUTBOX).add({ entity: c.entity, id: row.id, row, at })
          n++
        }
        await cursor.delete()
      }
      cursor = await cursor.continue()
    }
    await tx.done
    if (n) this.emit(null)
    return n
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return this.db.get(META, key)
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.db.put(META, value, key)
  }
}
