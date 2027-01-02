/**
 * Applies a bonus issue or split to a recorded trade, and takes it back. What
 * was written and what it replaced is kept in the `split_log` setting, so an
 * undo restores the exact numbers — and only while nothing was edited since.
 */
import { tradeDate } from '../core/calendar'
import { positionPnl } from '../core/pnl'
import { splitStages } from '../core/pyramid'
import { restateForSplit, restateQtys, type SplitRatio, type SplitResult } from '../core/split'
import type { LocalRepo } from './repo'
import { newId } from './repo'
import { readSetting, writeSetting } from './settings'
import { loadTrade, refreshStatus, restage, type TradeBundle } from './trades'
import type { Plan } from './types'

const SPLIT_LOG_KEY = 'split_log'

export interface SplitLogEntry {
  id: string
  position_id: string
  /** First day traded in the new share count (YYYY-MM-DD, market's calendar). */
  exDate: string
  ratio: SplitRatio
  at: string
  before: SplitResult
  after: SplitResult
  /** The plan's pyramid split before the conversion. */
  pyramidBefore?: unknown
}

export class SplitError extends Error {}

async function readLog(repo: LocalRepo): Promise<SplitLogEntry[]> {
  const v = await readSetting<unknown>(repo, SPLIT_LOG_KEY, [])
  return Array.isArray(v) ? (v as SplitLogEntry[]) : []
}

/** Conversions of one trade, oldest first. */
export async function splitsOf(repo: LocalRepo, positionId: string): Promise<SplitLogEntry[]> {
  return (await readLog(repo)).filter((e) => e.position_id === positionId).sort((a, b) => (a.at < b.at ? -1 : 1))
}

const planPart = (p: Plan) => ({ plan_entry: p.plan_entry ?? null, plan_stop: p.plan_stop ?? null, plan_qty: p.plan_qty ?? null })

/** The trade's numbers in the new share count. Throws SplitError with a message fit for the user. */
export function previewSplit(t: TradeBundle, exDate: string, ratio: SplitRatio): SplitResult {
  const before = (ts: string) => tradeDate(ts, t.position.market) < exDate
  if (!t.fills.some((f) => before(f.ts))) throw new SplitError('이 날짜 전에 체결이 없어 환산할 것이 없습니다.')
  const out = restateForSplit(
    {
      direction: t.position.direction,
      originalStop: t.position.original_stop ?? null,
      plan: t.plan && planPart(t.plan),
      fills: t.fills.map((f) => ({ ...f, before: before(f.ts) })),
      stops: t.stops.map((m) => ({ id: m.id, old_stop: m.old_stop ?? null, new_stop: m.new_stop, before: before(m.ts) })),
    },
    ratio,
  )
  if (!out) throw new SplitError('이 비율이면 1주가 안 되는 체결이 생깁니다. 비율을 확인하세요.')
  const merged = t.fills.map((f) => ({ ...f, ...out.fills.find((x) => x.id === f.id) }))
  if (positionPnl(t.position.direction, merged).oversold) throw new SplitError('환산하면 그 뒤의 매도가 보유 수량보다 많아집니다. 날짜와 비율, 그 뒤 체결 수량을 확인하세요.')
  return out
}

/** The same rows as `like`, with the values the trade holds now. */
function current(t: TradeBundle, like: SplitResult): SplitResult {
  return {
    originalStop: t.position.original_stop ?? null,
    plan: t.plan && like.plan && planPart(t.plan),
    fills: like.fills.flatMap((x) => t.fills.filter((f) => f.id === x.id).map((f) => ({ id: f.id, price: f.price, qty: f.qty }))),
    stops: like.stops.flatMap((x) => t.stops.filter((m) => m.id === x.id).map((m) => ({ id: m.id, old_stop: m.old_stop ?? null, new_stop: m.new_stop }))),
  }
}

function sameNumbers(a: SplitResult, b: SplitResult): boolean {
  const flat = (r: SplitResult) => [
    r.originalStop,
    r.plan?.plan_entry ?? null,
    r.plan?.plan_stop ?? null,
    r.plan?.plan_qty ?? null,
    ...r.fills.flatMap((f) => [f.price, f.qty]),
    ...r.stops.flatMap((m) => [m.old_stop, m.new_stop]),
  ]
  const [x, y] = [flat(a), flat(b)]
  return x.length === y.length && x.every((v, i) => v === y[i] || (v !== null && y[i] !== null && Math.abs(v - y[i]!) <= 1e-9 * Math.abs(v)))
}

/**
 * The stage sizes restated one by one and kept as the weights: splitting the
 * new total by the old percentages could round a share into another stage, and
 * with it change which fills count as the first stage (and so 1R).
 */
function restatePyramid(plan: Plan, planQty: number | null, ratio: SplitRatio): unknown {
  const pp = plan.pyramid_plan as { weights?: number[] } | null | undefined
  if (!pp?.weights?.length || !plan.plan_qty || !planQty) return pp ?? null
  const stages = restateQtys(splitStages(plan.plan_qty, pp.weights), ratio)
  return { ...pp, weights: stages, stages }
}

async function write(repo: LocalRepo, t: TradeBundle, r: SplitResult, pyramid: unknown): Promise<void> {
  if (r.originalStop !== null) await repo.put('Positions', { id: t.position.id, original_stop: r.originalStop })
  if (t.plan && r.plan) await repo.put('Plans', { id: t.plan.id, ...r.plan, pyramid_plan: pyramid })
  for (const f of r.fills) await repo.put('Fills', f)
  for (const m of r.stops) await repo.put('StopHistory', m)
  await restage(repo, t.position.id)
  await refreshStatus(repo, t.position.id)
}

export async function applySplit(repo: LocalRepo, positionId: string, exDate: string, ratio: SplitRatio): Promise<void> {
  const t = await loadTrade(repo, positionId)
  if (!t) throw new SplitError('포지션을 찾을 수 없습니다.')
  const after = previewSplit(t, exDate, ratio)
  const entry: SplitLogEntry = { id: newId(), position_id: positionId, exDate, ratio, at: new Date().toISOString(), before: current(t, after), after, pyramidBefore: t.plan?.pyramid_plan ?? null }
  // Logged first: if writing stops half way, the old numbers are not lost.
  await writeSetting(repo, SPLIT_LOG_KEY, [...(await readLog(repo)), entry])
  await write(repo, t, after, t.plan && restatePyramid(t.plan, after.plan?.plan_qty ?? null, ratio))
}

/** Takes back the latest conversion of a trade. */
export async function undoSplit(repo: LocalRepo, positionId: string): Promise<void> {
  const t = await loadTrade(repo, positionId)
  const last = (await splitsOf(repo, positionId)).at(-1)
  if (!t || !last) throw new SplitError('되돌릴 환산이 없습니다.')
  if (!sameNumbers(current(t, last.after), last.after)) throw new SplitError('환산한 뒤에 고친 내용이 있어 자동으로 되돌릴 수 없습니다. 체결과 계획을 직접 고치세요.')
  if ([...t.fills, ...t.stops].some((r) => r.created_at > last.at)) throw new SplitError('환산한 뒤에 추가한 체결이나 손절 이동이 있어 되돌릴 수 없습니다. 그 기록을 먼저 지우세요.')
  await write(repo, t, last.before, last.pyramidBefore ?? null)
  await writeSetting(repo, SPLIT_LOG_KEY, (await readLog(repo)).filter((e) => e.id !== last.id))
}
