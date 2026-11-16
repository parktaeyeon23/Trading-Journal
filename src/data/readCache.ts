import type { LocalRepo } from './repo'
import type { EntityName } from './types'

const caches = new WeakMap<LocalRepo, Map<string, { key: string; value: Promise<unknown> }>>()

/**
 * Runs `read` once per change of the given entities and shares the result:
 * re-renders, other screens and unrelated writes (a setting, a note, upload
 * progress) reuse it instead of reading and recomputing everything again.
 * Results are shared — treat them as read-only.
 */
export function cachedRead<T>(repo: LocalRepo, name: string, entities: readonly EntityName[], read: (repo: LocalRepo) => Promise<T>): Promise<T> {
  let byName = caches.get(repo)
  if (!byName) caches.set(repo, (byName = new Map()))
  const key = repo.changeKey(entities)
  const hit = byName.get(name)
  if (hit && hit.key === key) return hit.value as Promise<T>
  const value = read(repo)
  byName.set(name, { key, value })
  // A failed read must not stick.
  value.catch(() => {
    if (byName.get(name)?.value === value) byName.delete(name)
  })
  return value
}
