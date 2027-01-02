/**
 * "매수 직전" checklist — the setup's entry timing, answered when buying. Pure.
 *
 * A rule is an ordinary Rules row; what makes it a buy check is its meta
 * (Settings `rule_meta`). Answers are kept with the plan (pre_condition.buy_check).
 */
import { metrics, type AnaTrade, type Val } from './analysis'

export interface RuleMeta {
  /** Shown right before buying. Rules without it are asked in the review only. */
  buy?: boolean
  /** On the 셋업 등급 list (core/setupGrade.ts) instead: judged before buying, never asked in the review. */
  grade?: boolean
  /** Required (counts as a broken rule when missed). Not required = a plus, never graded. On the grade list: the ★ item. */
  must?: boolean
  sort?: number
}
export type RuleMetaMap = Record<string, RuleMeta>

export interface BuyRule {
  id: string
  text: string
  must: boolean
}

export interface BuyCheck {
  setup: string | null
  /** Every rule that was on screen → met or not. */
  items: Record<string, boolean>
  /** When the first buy was saved; null while it is still a plan. */
  at: string | null
}

export function mergeRuleMeta(defaults: RuleMetaMap, saved: unknown): RuleMetaMap {
  const out: RuleMetaMap = {}
  for (const [id, m] of Object.entries(defaults)) out[id] = { ...m }
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const [id, m] of Object.entries(saved as Record<string, unknown>)) if (m && typeof m === 'object') out[id] = { ...out[id], ...(m as RuleMeta) }
  }
  return out
}

/** Buy-check rules first, then the grade list, each in its own order; the rest keep the order they came in. */
export function inListOrder<T extends { id: string }>(rules: T[], meta: RuleMetaMap): T[] {
  const at = (r: T) => (meta[r.id]?.buy ? (meta[r.id].sort ?? 99) : meta[r.id]?.grade ? 500 + (meta[r.id].sort ?? 99) : 1000)
  return [...rules].sort((a, b) => at(a) - at(b))
}

/** The rules asked right before buying, in list order. */
export function buyRules(rules: { id: string; text: string }[], meta: RuleMetaMap): BuyRule[] {
  return rules
    .filter((r) => meta[r.id]?.buy)
    .sort((a, b) => (meta[a.id].sort ?? 99) - (meta[b.id].sort ?? 99) || (a.id < b.id ? -1 : 1))
    .map((r) => ({ id: r.id, text: r.text, must: !!meta[r.id].must }))
}

/** A plus item is a condition noted at the buy, not a rule kept or broken: the review does not ask it. */
export const isPlusOnly = (meta: RuleMeta | undefined): boolean => !!meta?.buy && !meta.must

/** The review asks about rules kept or broken: no plus items, and not how good the setup was. */
export const askedInReview = (meta: RuleMeta | undefined): boolean => !isPlusOnly(meta) && !meta?.grade

/** Answers for the rules on screen; anything not ticked is "not met". */
export function answersFor(rules: BuyRule[], ticked: Record<string, boolean>): Record<string, boolean> {
  return Object.fromEntries(rules.map((r) => [r.id, ticked[r.id] === true]))
}

export function missingMust(rules: BuyRule[], ticked: Record<string, boolean>): BuyRule[] {
  return rules.filter((r) => r.must && !ticked[r.id])
}

/** Reads the saved answers out of a plan's pre_condition. */
export function readBuyCheck(preCondition: unknown): BuyCheck | null {
  const c = (preCondition as { buy_check?: unknown } | null | undefined)?.buy_check as Partial<BuyCheck> | undefined
  if (!c || typeof c !== 'object' || !c.items || typeof c.items !== 'object') return null
  return { setup: c.setup ?? null, items: c.items, at: c.at ?? null }
}

export interface RuleGap {
  setup: string
  ruleId: string
  kept: { count: number; expectancy: number | null }
  broke: { count: number; expectancy: number | null }
  /** kept − broke expectancy; null unless both sides have trades. */
  gap: number | null
  ids: { kept: string[]; broke: string[] }
}

/**
 * Per buy-check item: trades that met it vs. those that did not. The review's
 * answer wins (it may correct the one ticked in a hurry), else the buy's.
 */
export function ruleGaps(trades: AnaTrade[], meta: RuleMetaMap, val: Val): RuleGap[] {
  const rows = new Map<string, { setup: string; ruleId: string; kept: AnaTrade[]; broke: AnaTrade[] }>()
  for (const t of trades) {
    const answers = { ...t.buyChecks, ...t.checklist }
    for (const [ruleId, ok] of Object.entries(answers)) {
      if (!meta[ruleId]?.buy) continue
      const setup = t.setup ?? '(셋업 없음)'
      const key = `${setup}|${ruleId}`
      const row = rows.get(key) ?? { setup, ruleId, kept: [], broke: [] }
      ;(ok ? row.kept : row.broke).push(t)
      rows.set(key, row)
    }
  }
  return [...rows.values()]
    .map((r) => {
      const ke = metrics(r.kept, val).expectancy
      const be = metrics(r.broke, val).expectancy
      return {
        setup: r.setup,
        ruleId: r.ruleId,
        kept: { count: r.kept.length, expectancy: ke },
        broke: { count: r.broke.length, expectancy: be },
        gap: ke !== null && be !== null ? ke - be : null,
        ids: { kept: r.kept.map((t) => t.id), broke: r.broke.map((t) => t.id) },
      }
    })
    .sort((a, b) => (a.setup < b.setup ? -1 : a.setup > b.setup ? 1 : (meta[a.ruleId]?.sort ?? 99) - (meta[b.ruleId]?.sort ?? 99)))
}
