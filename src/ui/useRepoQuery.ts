import { useEffect, useState } from 'react'
import { useData } from '../data/dataStore'
import type { LocalRepo } from '../data/repo'
import type { EntityName } from '../data/types'

const sameDeps = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]))

export interface RepoQueryOptions {
  /**
   * Every entity the read touches (directly or through helpers). The query
   * re-runs only when one of these changes, so a missing entity means a stale
   * screen. Upload-queue-only reads pass [] with `uploads: true`.
   */
  on: readonly EntityName[]
  /** Re-run when the chart upload queue changes too. */
  uploads?: boolean
}

/**
 * Runs an async read against the local repo and re-runs it whenever one of the
 * entities it reads changes (writes, sync pulls) or a dependency changes.
 * undefined while loading. A result read for other dependencies (say, the
 * previous day) is never returned for the new ones; a data change keeps showing
 * the last result until the fresh one lands, so screens don't flicker on every write.
 */
export function useRepoQuery<T>(fn: (repo: LocalRepo) => Promise<T>, deps: unknown[], opts: RepoQueryOptions): T | undefined {
  const repo = useData((s) => s.repo)
  // Re-evaluated on every store update, but only a change to one of these
  // entities gives a new key (and so a re-render and a re-read).
  const changeKey = useData((s) => (s.repo ? s.repo.changeKey(opts.on) : ''))
  // Only queries that read the upload queue re-run on its changes.
  const uploadsVersion = useData((s) => (opts.uploads ? s.uploadsVersion : 0))
  const [state, setState] = useState<{ deps: unknown[]; value: T } | undefined>(undefined)
  useEffect(() => {
    if (!repo) return
    let alive = true
    const forDeps = deps
    void fn(repo).then((value) => {
      if (alive) setState({ deps: forDeps, value })
    })
    return () => {
      alive = false
    }
    // fn is recreated each render; the caller's deps say when it really changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, changeKey, uploadsVersion, ...deps])
  return state && sameDeps(state.deps, deps) ? state.value : undefined
}
