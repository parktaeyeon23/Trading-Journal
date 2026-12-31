/**
 * Setups and their "매수 직전" checklists: which rules are asked before buying,
 * and the one-time update that brings existing data to them.
 */
import { buyRules, mergeRuleMeta, type BuyRule, type RuleMeta, type RuleMetaMap } from '../core/buyChecks'
import type { LocalRepo } from './repo'
import { SAVED_VIEWS_KEY, readSavedViews } from './savedViews'
import { readSetting, writeSetting } from './settings'
import { renameSetup, rulesForSetup } from './trades'

export const RULE_META_KEY = 'rule_meta'
const UPGRADE_KEY = 'setup_upgrade'
const UPGRADE = 1

/**
 * Entry-timing rules. Pullback: Martin Luk. EP: Qullamaggie's entry on
 * Stockbee's episodic pivots. VCP 돌파: Mark Minervini.
 */
const BUY_RULES: { id: string; setup: string; text: string; must: boolean }[] = [
  { id: 'rule-pullback-trigger', setup: 'Pullback', text: '지지선까지 급락한 뒤 직전 봉 고가를 돌파', must: true },
  { id: 'rule-pullback-chase', setup: 'Pullback', text: '당일 저가에서 3% 넘게 뜨지 않음', must: true },
  { id: 'rule-pullback-open', setup: 'Pullback', text: '개장 후 15분이 지남', must: true },
  { id: 'rule-pullback-sync', setup: 'Pullback', text: '지수와 섹터도 함께 반등', must: false },
  { id: 'rule-ep-volume', setup: 'EP', text: '개장 15–30분 안에 하루 평균 거래량 도달', must: true },
  { id: 'rule-ep-orb', setup: 'EP', text: 'ORB(시가 범위) 고가 돌파에 매수', must: true },
  { id: 'rule-ep-stop', setup: 'EP', text: '손절은 당일 저가, 폭은 ADR 1배 이내 (최대 1.5배)', must: true },
  { id: 'rule-vcp-volume', setup: 'VCP 돌파', text: '돌파일 거래량 50일 평균 2배 이상', must: true },
  { id: 'rule-vcp-chase', setup: 'VCP 돌파', text: '피벗에서 5% 넘게 뜨기 전에 매수', must: true },
  { id: 'rule-vcp-stop', setup: 'VCP 돌파', text: '손절은 당일 저가, 폭 7% 이내', must: true },
]

const DEFAULT_META: RuleMetaMap = Object.fromEntries(BUY_RULES.map((r, i) => [r.id, { buy: true, must: r.must, sort: i }]))

/** Earlier built-in rules these replace. Switched off (not deleted), and only if never reworded. */
const RETIRED: Record<string, string> = {
  'rule-pullback-confirm': '반등 확인 후 진입, 실패 시 빠른 손절',
  'rule-ep-gap': '갭 상승과 거래량 급증 동반',
}

const RENAMED: [from: string, to: string][] = [['눌림목', 'Pullback']]

// ---------- reading ----------

export async function readRuleMeta(repo: LocalRepo): Promise<RuleMetaMap> {
  return mergeRuleMeta(DEFAULT_META, await readSetting<unknown>(repo, RULE_META_KEY, {}))
}

export async function writeRuleMeta(repo: LocalRepo, id: string, patch: RuleMeta): Promise<void> {
  const saved = mergeRuleMeta({}, await readSetting<unknown>(repo, RULE_META_KEY, {}))
  await writeSetting(repo, RULE_META_KEY, { ...saved, [id]: { ...saved[id], ...patch } })
}

/** The entities buyRulesFor reads. */
export const BUY_RULE_ENTITIES = ['Rules', 'Settings'] as const

export async function buyRulesFor(repo: LocalRepo, setup: string | null | undefined): Promise<BuyRule[]> {
  return buyRules(rulesForSetup(await repo.list('Rules'), setup), await readRuleMeta(repo))
}

// ---------- one-time update ----------

/**
 * Brings the account to the buy checklists. Runs after a successful sync (or at
 * start without a backend): on a device that has not caught up yet it would
 * write old copies over newer ones. The flag is synced, so it happens once per
 * account and later edits or deletions stay.
 */
export async function upgradeSetups(repo: LocalRepo): Promise<void> {
  if ((await readSetting<number>(repo, UPGRADE_KEY, 0)) < UPGRADE) {
    const tags = (await repo.list('Tags')).filter((t) => t.family === 'setup')
    const old = tags.find((t) => t.id === 'tag-setup-pullback' && t.name === '눌림목')
    if (old && !tags.some((t) => t.name === 'Pullback')) await repo.put('Tags', { id: old.id, name: 'Pullback' })

    const rules = await repo.list('Rules')
    // An ORB rule the user already wrote for EP is the ORB check.
    const ownOrb = rules.find((r) => r.setup === 'EP' && r.active !== false && r.id !== 'rule-ep-orb' && /ORB/i.test(r.text))
    if (ownOrb) await writeRuleMeta(repo, ownOrb.id, DEFAULT_META['rule-ep-orb'])
    for (const r of BUY_RULES) {
      if (r.id === 'rule-ep-orb' && ownOrb) continue
      if (!(await repo.get('Rules', r.id))) await repo.put('Rules', { id: r.id, setup: r.setup, text: r.text, active: true })
    }
    for (const [id, text] of Object.entries(RETIRED)) {
      const r = rules.find((x) => x.id === id)
      if (r && r.active !== false && r.text === text) await repo.put('Rules', { id, active: false })
    }
    await writeSetting(repo, UPGRADE_KEY, UPGRADE)
  }
  await followRenames(repo)
}

/** Moves rules, trades and saved views to a setup's new name once the old name is gone from the setup list. */
async function followRenames(repo: LocalRepo): Promise<void> {
  const live = new Set((await repo.list('Tags')).filter((t) => t.family === 'setup').map((t) => t.name))
  for (const [from, to] of RENAMED) {
    if (live.has(from) || !live.has(to)) continue
    await renameSetup(repo, from, to)
    const views = await readSavedViews(repo)
    if (views.some((v) => v.filters.setup === from)) {
      await writeSetting(repo, SAVED_VIEWS_KEY, views.map((v) => (v.filters.setup === from ? { ...v, filters: { ...v.filters, setup: to } } : v)))
    }
  }
}
