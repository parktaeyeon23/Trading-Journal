/**
 * Trade operations: everything that changes a position goes through here so
 * the status always follows the fills.
 */
import { pyramidState } from '../core/pyramid'
import type { BuyCheck } from '../core/buyChecks'
import { compareFills, entrySide, positionPnl } from '../core/pnl'
import { deriveStatus, summarizeTrade, type TradeSummary } from '../core/trade'
import { cachedRead } from './readCache'
import type { LocalRepo, RowInput } from './repo'
import type { ChartImage, Fill, Market, Plan, Position, PositionTag, Review, Rule, StopChange, Tag } from './types'

// ---------- defaults ----------

/** Rule.setup value for the "하지 말아야 할 것" list. */
export const DONT_RULES = '__dont__'

const DEFAULT_TAGS: { id: string; family: Tag['family']; name: string }[] = [
  { id: 'tag-setup-vcp', family: 'setup', name: 'VCP 돌파' },
  { id: 'tag-setup-pullback', family: 'setup', name: 'Pullback' },
  { id: 'tag-setup-ep', family: 'setup', name: 'EP' },
  { id: 'tag-mistake-chase', family: 'mistake', name: '추격매수' },
  { id: 'tag-mistake-late-stop', family: 'mistake', name: '손절 지연' },
  { id: 'tag-mistake-early-exit', family: 'mistake', name: '조기 익절' },
  { id: 'tag-mistake-oversize', family: 'mistake', name: '과대 사이즈' },
  { id: 'tag-mistake-no-plan', family: 'mistake', name: '무계획 진입' },
  { id: 'tag-mistake-fomo', family: 'mistake', name: 'FOMO' },
  { id: 'tag-mistake-early-stop-move', family: 'mistake', name: '조기 손절 이동' },
  { id: 'tag-emotion-confident', family: 'emotion', name: '확신' },
  { id: 'tag-emotion-calm', family: 'emotion', name: '침착' },
  { id: 'tag-emotion-impatient', family: 'emotion', name: '조급함' },
  { id: 'tag-emotion-fear', family: 'emotion', name: '두려움' },
  { id: 'tag-emotion-greed', family: 'emotion', name: '탐욕' },
  { id: 'tag-emotion-bored', family: 'emotion', name: '지루함' },
  { id: 'tag-reason-volume', family: 'reason', name: '거래량 급증' },
  { id: 'tag-reason-rs', family: 'reason', name: '상대강도 상위' },
  { id: 'tag-reason-tight', family: 'reason', name: '변동성 수축' },
  { id: 'tag-reason-earnings', family: 'reason', name: '실적·가이던스' },
  { id: 'tag-reason-theme', family: 'reason', name: '테마·뉴스' },
  { id: 'tag-reason-ma', family: 'reason', name: '이평선 지지' },
]

/** The buy-timing rules are added by upgradeSetups (setups.ts), once per account. */
const DEFAULT_RULES: { id: string; setup: string; text: string }[] = [
  { id: 'rule-vcp-volume', setup: 'VCP 돌파', text: '돌파일 거래량 50일 평균 2배 이상' },
  { id: 'rule-vcp-regime', setup: 'VCP 돌파', text: '추세장 국면에서만 신규 진입' },
  { id: 'rule-pullback-count', setup: 'Pullback', text: '1·2차 눌림만 (3차 눌림 제외)' },
]

/**
 * Seeds default tags and rules once. Fixed ids mean two devices seeding before
 * their first sync end up with the same rows, not duplicates. A default the
 * user deleted stays deleted.
 */
export async function ensureDefaults(repo: LocalRepo): Promise<void> {
  for (const t of DEFAULT_TAGS) {
    if (!(await repo.get('Tags', t.id))) await repo.put('Tags', { ...t })
  }
  for (const r of DEFAULT_RULES) {
    if (!(await repo.get('Rules', r.id))) await repo.put('Rules', { ...r, active: true })
  }
}

// ---------- reading ----------

export interface TradeBundle {
  position: Position
  plan: Plan | null
  fills: Fill[]
  stops: StopChange[]
  review: Review | null
  tags: PositionTag[]
  /** Uploaded/linked chart images, by slot order then sort. */
  charts: ChartImage[]
  summary: TradeSummary
  /** Latest stop: the last move, else the original stop. */
  currentStop: number | null
}

interface Children {
  plans: Plan[]
  fills: Fill[]
  stops: StopChange[]
  reviews: Review[]
  tags: PositionTag[]
  charts: ChartImage[]
}

function bundleOf(position: Position, c: Children): TradeBundle {
  const plan = latest(c.plans)
  const sortedFills = [...c.fills].sort(compareFills)
  const sortedStops = [...c.stops].sort((a, b) => (a.ts < b.ts ? -1 : 1))
  return {
    position,
    plan,
    fills: sortedFills,
    stops: sortedStops,
    review: latest(c.reviews),
    tags: c.tags,
    charts: [...c.charts].sort((a, b) => SLOT_ORDER[a.slot] - SLOT_ORDER[b.slot] || (a.sort ?? 0) - (b.sort ?? 0) || (a.created_at < b.created_at ? -1 : 1)),
    summary: summarizeTrade({ direction: position.direction, originalStop: position.original_stop, plan, fills: sortedFills }),
    currentStop: sortedStops.length ? sortedStops[sortedStops.length - 1].new_stop : (position.original_stop ?? null),
  }
}

export async function loadTrade(repo: LocalRepo, positionId: string): Promise<TradeBundle | null> {
  const position = await repo.get('Positions', positionId)
  return !position || position.deleted ? null : bundleById(repo, position)
}

async function bundleById(repo: LocalRepo, position: Position): Promise<TradeBundle> {
  const [plans, fills, stops, reviews, tags, charts] = await Promise.all([
    repo.listByPosition('Plans', position.id),
    repo.listByPosition('Fills', position.id),
    repo.listByPosition('StopHistory', position.id),
    repo.listByPosition('Reviews', position.id),
    repo.listByPosition('PositionTags', position.id),
    repo.listByPosition('ChartImages', position.id),
  ])
  return bundleOf(position, { plans, fills, stops, reviews, tags, charts })
}

/** Every trade, read with one scan per entity (not per position) so it stays quick with thousands of trades. */
/** Entities a TradeBundle is built from. */
export const TRADE_ENTITIES = ['Positions', 'Plans', 'Fills', 'StopHistory', 'Reviews', 'PositionTags', 'ChartImages'] as const

/**
 * Every trade with its children. Shared: callers reading while nothing
 * trade-related changed (the badge counts, the screen, the weekly numbers) get
 * the same result instead of each reading the stores again. Treat it as read-only.
 */
export function loadAllTrades(repo: LocalRepo): Promise<TradeBundle[]> {
  return cachedRead(repo, 'allTrades', TRADE_ENTITIES, readAllTrades)
}

async function readAllTrades(repo: LocalRepo): Promise<TradeBundle[]> {
  const [positions, plans, fills, stops, reviews, tags, charts] = await Promise.all([
    repo.list('Positions'),
    repo.list('Plans'),
    repo.list('Fills'),
    repo.list('StopHistory'),
    repo.list('Reviews'),
    repo.list('PositionTags'),
    repo.list('ChartImages'),
  ])
  const groups = new Map<string, Children>()
  for (const p of positions) groups.set(p.id, { plans: [], fills: [], stops: [], reviews: [], tags: [], charts: [] })
  const add = <K extends keyof Children>(key: K, rows: Children[K]) => {
    for (const r of rows) (groups.get(r.position_id)?.[key] as { position_id: string }[] | undefined)?.push(r)
  }
  add('plans', plans)
  add('fills', fills)
  add('stops', stops)
  add('reviews', reviews)
  add('tags', tags)
  add('charts', charts)
  return positions.map((p) => bundleOf(p, groups.get(p.id)!))
}

// ---------- deleting ----------

/**
 * Deletes trades by marking only the position row. Fills, review, tags and
 * charts stay as they are: every read starts from live positions, so they drop
 * out with it, no Drive picture is trashed, and restoring brings it all back.
 */
export async function deleteTrades(repo: LocalRepo, positionIds: string[]): Promise<void> {
  for (const id of positionIds) await repo.remove('Positions', id)
}

export async function restoreTrades(repo: LocalRepo, positionIds: string[]): Promise<void> {
  for (const id of positionIds) {
    const p = await repo.get('Positions', id)
    if (p?.deleted) await repo.put('Positions', { id, deleted: false })
  }
}

/** Deleted trades with their records, newest deletion first. */
export async function loadDeletedTrades(repo: LocalRepo): Promise<TradeBundle[]> {
  const gone = (await repo.list('Positions', { includeDeleted: true })).filter((p) => p.deleted).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
  return Promise.all(gone.map((p) => bundleById(repo, p)))
}

export const SLOT_ORDER: Record<ChartImage['slot'], number> = { setup: 0, entry: 1, exit: 2, post: 3, free: 4 }

function latest<T extends { updated_at: string }>(rows: T[]): T | null {
  return rows.length ? [...rows].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))[0] : null
}

// ---------- writing ----------

export interface NewPlanInput {
  position: Omit<RowInput<'Positions'>, 'status' | 'no_plan'> & { ticker: string; market: Market; direction: Position['direction'] }
  plan: Omit<RowInput<'Plans'>, 'position_id'>
}

export async function createPlannedTrade(repo: LocalRepo, input: NewPlanInput): Promise<Position> {
  const position = await repo.put('Positions', { ...input.position, status: 'planned', no_plan: false })
  await repo.put('Plans', { ...input.plan, position_id: position.id })
  return position
}

export async function updatePlan(repo: LocalRepo, position: Position, plan: Plan | null, changes: { position?: RowInput<'Positions'>; plan?: RowInput<'Plans'> }) {
  if (changes.position) await repo.put('Positions', { ...changes.position, id: position.id })
  if (changes.plan) {
    await repo.put('Plans', { ...changes.plan, id: plan?.id, position_id: position.id })
    // Adding a plan to a no-plan trade does not erase the fact it started without one.
  }
}

/** Keeps the "매수 직전" answers with the plan, next to the pre-market condition. */
export async function saveBuyCheck(repo: LocalRepo, positionId: string, check: BuyCheck): Promise<void> {
  const t = await loadTrade(repo, positionId)
  if (!t?.plan) return
  await repo.put('Plans', { id: t.plan.id, pre_condition: { ...(t.plan.pre_condition as object | null), buy_check: check } })
}

/** Moves every trade (deleted ones too, they can be restored) and rule from one setup name to another. */
export async function renameSetup(repo: LocalRepo, from: string, to: string): Promise<void> {
  for (const r of await repo.list('Rules')) if (r.setup === from) await repo.put('Rules', { id: r.id, setup: to })
  for (const p of await repo.list('Positions', { includeDeleted: true })) if (p.setup === from) await repo.put('Positions', { id: p.id, setup: to })
}

export interface FillInput {
  ts: string
  side: Fill['side']
  price: number
  qty: number
  fee?: number | null
  tax?: number | null
  memo?: string | null
}

/** The pyramid stage a new entry fill belongs to, from the plan's split. */
export function nextPyramidStage(plan: Plan | null, fills: Fill[], direction: Position['direction']): number | null {
  const pp = plan?.pyramid_plan as { weights?: number[] } | undefined
  if (!pp?.weights?.length || !plan?.plan_qty) return null
  const side = entrySide(direction)
  const st = pyramidState(plan.plan_qty, pp.weights, fills.filter((f) => f.side === side))
  return st.nextStage ?? pp.weights.length
}

/** A fill change that would sell (or cover) more than was held at that moment. */
export class FillOrderError extends Error {}

/** Refuses a set of fills in which an exit, in time order, exceeds the shares held then. */
function assertNoOversell(direction: Position['direction'], fills: Pick<Fill, 'id' | 'ts' | 'created_at' | 'side' | 'price' | 'qty'>[]) {
  if (positionPnl(direction, fills).oversold) {
    throw new FillOrderError('이 시각이면 그때 보유 수량보다 많이 팔게 됩니다. 매수보다 늦은 시각인지, 수량이 맞는지 확인하세요.')
  }
}

/**
 * Re-numbers the pyramid stages of the entry fills in time order. A fill
 * entered late, or whose time was edited, lands in the stage it really was.
 */
export async function restage(repo: LocalRepo, positionId: string): Promise<void> {
  const t = await loadTrade(repo, positionId)
  if (!t) return
  const side = entrySide(t.position.direction)
  const prior: Fill[] = []
  for (const f of t.fills) {
    if (f.side !== side) continue
    const stage = nextPyramidStage(t.plan, prior, t.position.direction)
    if ((f.pyramid_stage ?? null) !== stage) await repo.put('Fills', { id: f.id, pyramid_stage: stage })
    prior.push({ ...f, pyramid_stage: stage })
  }
}

export async function addFill(repo: LocalRepo, positionId: string, input: FillInput): Promise<Fill> {
  const t = await loadTrade(repo, positionId)
  if (!t) throw new Error('포지션을 찾을 수 없습니다.')
  const isEntry = input.side === entrySide(t.position.direction)
  assertNoOversell(t.position.direction, [...t.fills, { ...input, id: '__new__', created_at: '\uffff' }])
  const fill = await repo.put('Fills', {
    ...input,
    position_id: positionId,
    pyramid_stage: isEntry ? nextPyramidStage(t.plan, t.fills, t.position.direction) : null,
  })
  // A back-dated entry may belong before existing ones.
  if (isEntry && t.fills.some((f) => f.ts > input.ts)) await restage(repo, positionId)
  await refreshStatus(repo, positionId)
  return fill
}

/** Changes a saved fill (time, price, quantity, costs, memo). Side and position stay. */
export async function updateFill(repo: LocalRepo, fillId: string, changes: Omit<FillInput, 'side'>): Promise<Fill> {
  const f = await repo.get('Fills', fillId)
  if (!f || f.deleted) throw new Error('체결을 찾을 수 없습니다.')
  const t = await loadTrade(repo, f.position_id)
  if (!t) throw new Error('포지션을 찾을 수 없습니다.')
  assertNoOversell(
    t.position.direction,
    t.fills.map((x) => (x.id === fillId ? { ...x, ...changes } : x)),
  )
  const saved = await repo.put('Fills', { id: fillId, ...changes })
  await restage(repo, f.position_id)
  await refreshStatus(repo, f.position_id)
  return saved
}

export async function removeFill(repo: LocalRepo, fillId: string): Promise<void> {
  const f = await repo.get('Fills', fillId)
  if (!f) return
  const t = await loadTrade(repo, f.position_id)
  // Removing a buy that later sells depended on would leave an oversold trade.
  if (t) assertNoOversell(t.position.direction, t.fills.filter((x) => x.id !== fillId))
  await repo.remove('Fills', fillId)
  await restage(repo, f.position_id)
  await refreshStatus(repo, f.position_id)
}

/** A fill typed before any plan exists: opens a new no-plan position. */
export async function createUnplannedTrade(
  repo: LocalRepo,
  input: { ticker: string; market: Market; direction: Position['direction']; ticker_name?: string | null; fill: FillInput },
): Promise<Position> {
  const position = await repo.put('Positions', {
    ticker: input.ticker,
    ticker_name: input.ticker_name ?? null,
    market: input.market,
    direction: input.direction,
    status: 'open',
    no_plan: true,
  })
  await addFill(repo, position.id, input.fill)
  return position
}

export async function moveStop(repo: LocalRepo, positionId: string, newStop: number, reason: string | null, ts: string = new Date().toISOString()): Promise<StopChange> {
  const t = await loadTrade(repo, positionId)
  if (!t) throw new Error('포지션을 찾을 수 없습니다.')
  // The stop in force at that moment: the last move before it, else the original stop.
  const before = t.stops.filter((m) => m.ts <= ts).at(-1)
  const old = before ? before.new_stop : (t.position.original_stop ?? null)
  return repo.put('StopHistory', { position_id: positionId, ts, old_stop: old, new_stop: newStop, reason })
}

/** Corrects a recorded stop move (time, price, reason). */
export async function updateStopMove(repo: LocalRepo, moveId: string, changes: { ts: string; new_stop: number; reason: string | null }): Promise<StopChange> {
  return repo.put('StopHistory', { id: moveId, ...changes })
}

export async function removeStopMove(repo: LocalRepo, moveId: string): Promise<void> {
  await repo.remove('StopHistory', moveId)
}

/** Re-derives status from fills and review. Never touches a planned trade's other fields. */
export async function refreshStatus(repo: LocalRepo, positionId: string): Promise<void> {
  const t = await loadTrade(repo, positionId)
  if (!t) return
  const pnl = positionPnl(t.position.direction, t.fills)
  const next = deriveStatus(pnl.entryQty, pnl.openQty, !!t.review)
  if (next !== t.position.status) await repo.put('Positions', { id: positionId, status: next })
}

export interface ReviewInput {
  checklist: Record<string, boolean>
  grade: Review['grade']
  good: string | null
  improve: string | null
  next_rule: string | null
  promoted_rule: boolean
  /** Selected tag ids by family; emotion tags carry their phase. */
  mistakeTagIds: string[]
  emotionTags: { tagId: string; phase: 'entry' | 'hold' | 'exit' }[]
}

export async function saveReview(repo: LocalRepo, positionId: string, input: ReviewInput): Promise<Review> {
  const t = await loadTrade(repo, positionId)
  if (!t) throw new Error('포지션을 찾을 수 없습니다.')
  const review = await repo.put('Reviews', {
    id: t.review?.id,
    position_id: positionId,
    checklist: input.checklist,
    grade: input.grade,
    good: input.good,
    improve: input.improve,
    next_rule: input.next_rule,
    promoted_rule: input.promoted_rule,
  })

  // Sync mistake/emotion tags: keep matches, add new, soft-delete removed.
  const allTags = await repo.list('Tags', { includeDeleted: true })
  const family = new Map(allTags.map((x) => [x.id, x.family]))
  // The review owns every tag that is not known to be a setup/regime/reason tag —
  // including ones whose Tag row has not synced to this device yet.
  const managed = t.tags.filter((pt) => {
    const f = family.get(pt.tag_id)
    return f !== 'setup' && f !== 'regime' && f !== 'reason' && !pt.tag_id.startsWith('tag-reason-')
  })
  const want = new Set([...input.mistakeTagIds.map((id) => `${id}|`), ...input.emotionTags.map((e) => `${e.tagId}|${e.phase}`)])
  const have = new Set<string>()
  for (const pt of managed) {
    const key = `${pt.tag_id}|${pt.phase ?? ''}`
    if (want.has(key)) have.add(key)
    else await repo.remove('PositionTags', pt.id)
  }
  for (const key of want) {
    if (have.has(key)) continue
    const [tagId, phase] = key.split('|')
    await repo.put('PositionTags', { position_id: positionId, tag_id: tagId, phase: (phase || null) as PositionTag['phase'] })
  }

  // Promote the next-action rule to the "하지 말아야 할 것" list once.
  const text = input.next_rule?.trim()
  if (input.promoted_rule && text) {
    const id = `rule-dont-${positionId}`
    const existing = await repo.get('Rules', id)
    if (!existing || existing.text !== text || existing.deleted) await repo.put('Rules', { id, setup: DONT_RULES, text, active: true, deleted: false })
  }

  await refreshStatus(repo, positionId)
  return review
}

/**
 * Sets a trade's 진입 근거 tags (picked on the plan): keeps matches, adds new,
 * soft-deletes removed. Other families are left alone.
 */
export async function setReasonTags(repo: LocalRepo, positionId: string, tagIds: string[]): Promise<void> {
  const reasonIds = new Set((await repo.list('Tags', { includeDeleted: true })).filter((x) => x.family === 'reason').map((x) => x.id))
  const current = (await repo.listByPosition('PositionTags', positionId)).filter((pt) => reasonIds.has(pt.tag_id))
  const want = new Set(tagIds)
  for (const pt of current) if (!want.has(pt.tag_id)) await repo.remove('PositionTags', pt.id)
  for (const id of want) if (!current.some((pt) => pt.tag_id === id)) await repo.put('PositionTags', { position_id: positionId, tag_id: id, phase: null })
}

/** Active checklist rules for a setup (setup-specific first), excluding the don't-list. */
export function rulesForSetup(rules: Rule[], setup: string | null | undefined): Rule[] {
  return rules.filter((r) => r.active !== false && r.setup !== DONT_RULES && r.setup && r.setup === setup)
}
