import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { readAccountPoints, saveAccountPoints, setAccountSize } from '../../src/data/accounts'
import { openAppDb } from '../../src/data/db'
import { LocalRepo } from '../../src/data/repo'
import { readSetting, SETTING_KEYS, writeSetting } from '../../src/data/settings'
import { createPlannedTrade } from '../../src/data/trades'

let repo: LocalRepo
let now = new Date('2026-12-22T15:00:00.000Z')
let n = 0
beforeEach(async () => {
  now = new Date('2026-12-22T15:00:00.000Z')
  repo = new LocalRepo(await openAppDb(`accounts-${++n}`), () => now)
})

const calcPlan = (market: 'KR' | 'US', at: string, account: number) =>
  createPlannedTrade(repo, { position: { ticker: 'X', market, direction: 'long' }, plan: { calc_snapshot: { at, input: { market, account } } } })
const current = () => readSetting<number | null>(repo, SETTING_KEYS.accountSize('US'), null)

describe('account size history', () => {
  it('reads past changes from calculator plans when none were saved', async () => {
    await calcPlan('US', '2026-11-16T13:00:00.000Z', 20_000)
    await calcPlan('US', '2026-09-07T13:00:00.000Z', 50_000)
    const gone = await calcPlan('US', '2026-10-05T13:00:00.000Z', 50_000)
    await repo.remove('Positions', gone.id)
    await calcPlan('KR', '2026-12-22T00:00:00.000Z', 8_000_000)
    await writeSetting(repo, SETTING_KEYS.accountSize('US'), 25_000)
    expect(await readAccountPoints(repo, 'US')).toEqual([
      { date: '2026-09-07', size: 50_000 },
      { date: '2026-11-16', size: 20_000 },
      { date: '2026-12-22', size: 25_000 },
    ])
    expect(await readAccountPoints(repo, 'KR')).toEqual([{ date: '2026-12-22', size: 8_000_000 }])
  })

  it('works with only the current size, and with nothing', async () => {
    expect(await readAccountPoints(repo, 'US')).toEqual([])
    await writeSetting(repo, SETTING_KEYS.accountSize('US'), 25_000)
    expect(await readAccountPoints(repo, 'US')).toEqual([{ date: '2026-12-22', size: 25_000 }])
  })

  it('a new size starts today and keeps the past', async () => {
    await calcPlan('US', '2026-09-07T13:00:00.000Z', 50_000)
    await setAccountSize(repo, 'US', 20_000, '2026-11-16')
    await setAccountSize(repo, 'US', 22_000, '2026-11-16') // corrected the same day
    await setAccountSize(repo, 'US', 22_000, '2026-12-20') // unchanged
    expect(await readAccountPoints(repo, 'US')).toEqual([
      { date: '2026-09-07', size: 50_000 },
      { date: '2026-11-16', size: 22_000 },
    ])
    expect(await current()).toBe(22_000)
  })

  it('correcting the past does not touch the size used today', async () => {
    await setAccountSize(repo, 'US', 50_000, '2026-09-07')
    await setAccountSize(repo, 'US', 20_000, '2026-11-16')
    await saveAccountPoints(repo, 'US', [{ date: '2026-09-07', size: 50_000 }, { date: '2026-11-09', size: 20_000 }], '2026-12-22')
    expect(await readAccountPoints(repo, 'US')).toEqual([
      { date: '2026-09-07', size: 50_000 },
      { date: '2026-11-09', size: 20_000 },
    ])
    expect(await current()).toBe(20_000)
  })
})
