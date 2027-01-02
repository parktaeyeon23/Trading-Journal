/**
 * Account size over time, per market. `account_size_<market>` stays the current
 * size; `account_history_<market>` holds when it changed, so percent results can
 * use the size of their own day.
 */
import { accountAt, normalizePoints, sizeChanges, type AccountPoint } from '../core/account'
import { tradeDate } from '../core/calendar'
import type { LocalRepo } from './repo'
import { readSetting, SETTING_KEYS, writeSetting } from './settings'
import type { Market } from './types'

/** Entities the history is read from. */
export const ACCOUNT_ENTITIES = ['Settings', 'Plans'] as const

interface Snapshot {
  at?: unknown
  input?: { market?: unknown; account?: unknown }
}

/**
 * Nothing saved yet (records from before the history existed): every calculator
 * plan kept the account size it was sized with, so the changes are read from
 * those, ending with the current size. Deleted plans count too — the size was real.
 */
async function fromPlans(repo: LocalRepo, market: Market, current: number | null): Promise<AccountPoint[]> {
  const points = (await repo.list('Plans', { includeDeleted: true }))
    .map((p) => p.calc_snapshot as Snapshot | null | undefined)
    .filter((s): s is { at: string; input: { account: number } } => typeof s?.at === 'string' && s.input?.market === market && typeof s.input.account === 'number')
    .sort((a, b) => (a.at < b.at ? -1 : 1))
    .map((s) => ({ date: tradeDate(s.at, market), size: s.input.account }))
  if (current && current > 0 && points.at(-1)?.size !== current) {
    const row = await repo.get('Settings', `setting-${SETTING_KEYS.accountSize(market)}`)
    const changed = tradeDate(row?.updated_at ?? new Date().toISOString(), market)
    const last = points.at(-1)?.date
    points.push({ date: last && last > changed ? last : changed, size: current })
  }
  return sizeChanges(points)
}

export async function readAccountPoints(repo: LocalRepo, market: Market): Promise<AccountPoint[]> {
  const saved = normalizePoints(await readSetting<unknown>(repo, SETTING_KEYS.accountHistory(market), null))
  return saved.length ? saved : fromPlans(repo, market, await readSetting<number | null>(repo, SETTING_KEYS.accountSize(market), null))
}

export async function readAllAccountPoints(repo: LocalRepo): Promise<Record<Market, AccountPoint[]>> {
  const [KR, US] = await Promise.all([readAccountPoints(repo, 'KR'), readAccountPoints(repo, 'US')])
  return { KR, US }
}

/** Saves the whole list; the size in force today becomes the calculator's account size. */
export async function saveAccountPoints(repo: LocalRepo, market: Market, points: AccountPoint[], today: string): Promise<void> {
  const clean = normalizePoints(points)
  await writeSetting(repo, SETTING_KEYS.accountHistory(market), clean)
  const now = accountAt(clean, today)
  if (now !== (await readSetting<number | null>(repo, SETTING_KEYS.accountSize(market), null))) await writeSetting(repo, SETTING_KEYS.accountSize(market), now)
}

/** The account has this size from `today` on. */
export async function setAccountSize(repo: LocalRepo, market: Market, size: number, today: string): Promise<void> {
  await saveAccountPoints(repo, market, sizeChanges([...(await readAccountPoints(repo, market)), { date: today, size }]), today)
}
