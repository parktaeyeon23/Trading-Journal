import type { AccountPoint } from '../../core/account'
import { buildAnaTrade, type AnaTrade } from '../../core/analysis'
import { readBuyCheck, type RuleMetaMap } from '../../core/buyChecks'
import type { Bar } from '../../core/risk'
import { setupCheckFor } from '../../core/setupGrade'
import { readAllAccountPoints } from '../../data/accounts'
import { cacheSymbolOf } from '../../data/barBackfill'
import type { LocalRepo } from '../../data/repo'
import { cachedRead } from '../../data/readCache'
import { readRuleMeta } from '../../data/setups'
import { loadAllTrades, TRADE_ENTITIES, type TradeBundle } from '../../data/trades'
import type { Market, Rule, Tag } from '../../data/types'
import { useRepoQuery } from '../../ui/useRepoQuery'
import { FX_SYMBOL } from '../calendar/useCalendarData'

export interface AnalysisBase {
  /** Closed trades only, ready for the metrics. */
  trades: AnaTrade[]
  bundles: Map<string, TradeBundle>
  /** Every bundle (open ones too) — for the bar backfill and reconciliation. */
  allBundles: TradeBundle[]
  tags: Tag[]
  /** Deleted and switched-off rules too: old answers still need their text. */
  rules: Rule[]
  ruleMeta: RuleMetaMap
  /** Account size over time, per market. */
  accounts: Record<Market, AccountPoint[]>
  usdkrw: Record<string, number>
}

/** Shared until trades, market data, tags, rules or settings change. */
export const ANALYSIS_BASE_ENTITIES = [...TRADE_ENTITIES, 'MarketCache', 'Tags', 'Rules', 'Settings'] as const

export function loadAnalysisBase(repo: LocalRepo): Promise<AnalysisBase> {
  return cachedRead(repo, 'analysisBase', ANALYSIS_BASE_ENTITIES, readBase)
}

async function readBase(repo: LocalRepo): Promise<AnalysisBase> {
  const [bundles, fx, tags, rules, ruleMeta, accounts] = await Promise.all([
    loadAllTrades(repo),
    repo.listSymbol(FX_SYMBOL),
    repo.list('Tags'),
    repo.list('Rules', { includeDeleted: true }),
    readRuleMeta(repo),
    readAllAccountPoints(repo),
  ])
  const usdkrw: Record<string, number> = {}
  for (const b of fx) if (typeof b.close === 'number') usdkrw[b.date] = b.close
  // Only the traded symbols' bars, each through the symbol index (not the whole cache with every index series).
  const symbols = [...new Set(bundles.filter((t) => t.position.status === 'done' || t.position.status === 'review_pending').map(cacheSymbolOf))]
  const bars = new Map<string, Bar[]>(await Promise.all(symbols.map(async (s) => [s, await repo.listSymbol(s)] as [string, Bar[]])))
  const trades: AnaTrade[] = []
  for (const t of bundles) {
    const buy = readBuyCheck(t.plan?.pre_condition)
    const graded = setupCheckFor(t.plan?.pre_condition, t.position.setup)
    const a = buildAnaTrade({
      id: t.position.id,
      market: t.position.market,
      direction: t.position.direction,
      setup: t.position.setup,
      regime: t.position.regime,
      grade: t.review?.grade,
      noPlan: t.position.no_plan,
      checklist: (t.review?.checklist ?? null) as Record<string, boolean> | null,
      buyChecks: buy?.at && buy.setup === (t.position.setup ?? null) ? buy.items : null,
      setupGrade: graded?.at ? graded.grade : null,
      tags: t.tags.map((x) => ({ tagId: x.tag_id, phase: x.phase })),
      fills: t.fills,
      oneR: t.summary.oneR,
      originalStop: t.position.original_stop,
      planEntry: t.plan?.plan_entry,
      planQty: t.plan?.plan_qty,
      stopMoves: t.stops.map((s) => ({ oldStop: s.old_stop, newStop: s.new_stop })),
      bars: bars.get(cacheSymbolOf(t)) ?? [],
      usdkrw,
    })
    if (a) trades.push(a)
  }
  return { trades, bundles: new Map(bundles.map((b) => [b.position.id, b])), allBundles: bundles, tags, rules, ruleMeta, accounts, usdkrw }
}

/** Rebuilt only when local data changes; filters work on this in memory. */
export function useAnalysisBase(): AnalysisBase | undefined {
  return useRepoQuery(loadAnalysisBase, [], { on: ANALYSIS_BASE_ENTITIES })
}
