#!/usr/bin/env node
/**
 * Drives the real ALPHA JOURNAL build in Chromium the way a user does.
 *   node .claude/skills/verify-alpha-journal/scripts/verify.mjs [doctor | all | <journey> ...] [--no-build]
 * Every journey gets a fresh browser profile. Any request that leaves localhost is blocked,
 * so a run can never reach the real Google Sheet, Drive or market server.
 * Evidence goes to .verify/<run>/ and is never deleted by this script.
 */
import { execSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const NOW = '2026-12-16T03:00:00Z' // Wed 12:00 KST, so "today" and the seed never drift
const args = process.argv.slice(2)
const noBuild = args.includes('--no-build')
const wanted = args.filter((a) => !a.startsWith('--'))
const RUN = join(ROOT, '.verify', new Date().toISOString().replace(/[:.]/g, '-'))

function loadPlaywright() {
  const require = createRequire(join(ROOT, 'package.json'))
  const tries = ['playwright']
  try {
    tries.push(join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'playwright'))
  } catch { /* npm missing: the message below covers it */ }
  for (const t of tries) {
    try { return require(t) } catch { /* next */ }
  }
  console.error('Playwright가 없습니다: npm i -g playwright && npx playwright install chromium')
  process.exit(2)
}

// ---------- journeys ----------
const field = (scope, name) => scope.getByLabel(name, { exact: false }).first()
const btn = (scope, name, exact = true) => scope.getByRole('button', { name, exact })
/** The same screen at phone width: picture, and nothing wider than the screen. */
async function phone(t, name) {
  await t.page.setViewportSize({ width: 390, height: 844 })
  await t.page.waitForTimeout(250)
  t.eq(`${name} 390px 가로 넘침 없음`, await t.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  await t.shot(`phone-${name}`)
  await t.page.setViewportSize({ width: 1280, height: 900 })
}
const won = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}₩${Math.abs(Math.round(n)).toLocaleString('en-US')}`

async function newPlan(t, { ticker, entry, stop, qty, setup = 'VCP 돌파', market }) {
  const { page } = t
  await page.goto(t.url('#/trades'))
  await btn(page, '+ 새 계획').click()
  const s = page.getByRole('dialog', { name: '새 계획' })
  if (market) await btn(s, market).click()
  await field(s, '티커').fill(ticker)
  await btn(s, setup).click()
  await field(s, '진입 근거').fill('피벗 돌파')
  await field(s, '무효화 조건').fill('당일 저가 이탈')
  await field(s, '계획 진입가').fill(String(entry))
  await field(s, '손절가').fill(String(stop))
  await field(s, '계획 수량').fill(String(qty))
  return s
}
async function fill(t, side, { price, qty, fee, prefill, when }) {
  const { page } = t
  await btn(page, `+ ${side}`).click()
  const s = page.getByRole('dialog')
  if (prefill) t.eq(`${side} 수량 자동 채움`, await field(s, '수량').inputValue(), String(prefill))
  await field(s, '체결가').fill(String(price))
  await field(s, '수량').fill(String(qty))
  if (when) await s.locator('input[type=datetime-local]').fill(when)
  if (fee !== undefined) {
    await s.getByText('수수료·메모').click()
    await s.getByLabel('수수료', { exact: true }).fill(String(fee))
  }
  await btn(s, `${side} 저장`).click()
  return s
}
/**
 * A made-up Apps Script for journeys that need prices: answers on the fake URL below, inside the
 * browser only. Bars are fixed so expected times can be worked out by hand (New York clock):
 *   12/14 regular 33.0–33.4 all day
 *   12/15 08:00–09:25 pre-market 30.0–30.2
 *   12/15 09:30 up 0.1 a bar from 31.0–31.1 (31.5–31.6 at 09:55), from 10:30 back down (31.5–31.6 at 11:00),
 *         11:30–14:25 flat 31.0–31.2, 14:30–15:55 30.6–30.8
 * It has no daily chart bars. Pictures it is sent are saved with the evidence and answered as stored.
 * opts.daily = { 'KR:654321': [[date, low, high, close, savedAt?]] }: getQuote puts them in the cache and
 * the next pull hands them out, like the real server. state.quotes lists what was asked.
 */
async function fakeServer(t, opts = {}) {
  const state = { extended: opts.extended ?? true, bars: [], pictures: 0, quotes: [], cache: {} }
  const cached = (symbol) => (opts.daily?.[symbol] ?? []).map(([date, low, high, close, at = `${date}T23:00:00.000Z`]) => ({ id: `${symbol}|${date}`, symbol, date, open: close, low, high, close, created_at: at, updated_at: at, synced_at: at, deleted: false, schema_version: 1 }))
  for (const s of opts.ready ?? []) state.cache[s] = cached(s)
  const day = (date, from, list) => list.map(([low, high], i) => ({ t: Date.parse(`${date}T${from}:00-05:00`) / 1000 + i * 300, date, open: low, high, low, close: high, volume: 1000 }))
  const r2 = (n) => Math.round(n * 100) / 100
  const up = (i) => [r2(31 + 0.1 * i), r2(31.1 + 0.1 * i)]
  const main = Array.from({ length: 78 }, (_, i) => (i < 12 ? up(i) : i < 24 ? up(23 - i) : i < 60 ? [31, 31.2] : [30.6, 30.8]))
  const all = [
    ...day('2026-12-14', '09:30', Array.from({ length: 78 }, () => [33, 33.4])),
    ...day('2026-12-15', '08:00', Array.from({ length: 18 }, () => [30, 30.2])).map((b) => ({ ...b, pre: true })),
    ...day('2026-12-15', '09:30', main),
  ]
  await t.page.route('https://script.google.com/macros/s/VERIFY/exec', async (route) => {
    const q = JSON.parse(route.request().postData())
    const say = (o) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) })
    const serverTime = new Date(NOW).toISOString()
    if (q.action === 'pullAll') return say({ ok: true, serverTime, data: { MarketCache: Object.values(state.cache).flat() } })
    if (q.action === 'getQuote' && opts.daily) {
      const symbol = `${q.market}:${q.symbol}`
      state.quotes.push(symbol)
      const rows = cached(symbol)
      if (!rows.length) return say({ ok: false, error: { code: 'quote_not_found', message: '시세를 찾지 못했습니다' } })
      state.cache[symbol] = rows
      return say({ ok: true, symbol: q.symbol, cacheSymbol: symbol, name: null, currency: null, price: rows.at(-1).close, asOf: rows.at(-1).date, bars: rows.map(({ date, open, high, low, close }) => ({ date, open, high, low, close })) })
    }
    if (q.action === 'batch') return say({ ok: true, serverTime, results: q.ops.map((o) => ({ op: 'upsert', entity: o.entity, inserted: o.rows.length, updated: 0, unchanged: 0, conflicts: [], rejected: [] })) })
    if (q.action === 'getChartBars') {
      if (q.interval === '1d') return say({ ok: false, error: { code: 'quote_not_found', message: '일봉 없음' } })
      state.bars.push(q)
      const ext = !!q.extended && state.extended
      const bars = all.filter((b) => b.date >= q.from && b.date <= q.to && (ext || !b.pre)).map((b) => ({ ...b, pre: undefined }))
      return say({ ok: true, interval: q.interval, ...(state.extended ? { extended: ext } : {}), gmtoffset: -18000, bars })
    }
    if (q.action === 'uploadImage') {
      writeFileSync(join(RUN, `times-picture-${++state.pictures}-${q.slot}.${q.mime.split('/')[1]}`), Buffer.from(q.data, 'base64'))
      const { id, position_id, slot, sort, created_at, updated_at } = q
      return say({ ok: true, row: { id, position_id, slot, sort, created_at, updated_at, deleted: false, schema_version: 1, file_id: null, thumb_file_id: null, annotation: { image: `data:${q.mime};base64,${q.data}` } } })
    }
    return say({ ok: false, error: { code: 'unknown_action', message: q.action } })
  })
  await t.page.goto(t.url('#/settings'))
  await t.page.getByLabel('웹앱 URL').fill('https://script.google.com/macros/s/VERIFY/exec')
  await t.page.getByPlaceholder('스크립트 속성의').fill('verify')
  await btn(t.page.getByRole('region', { name: '백엔드 연결' }), '저장').click()
  return state
}
async function restoreSeed(t, file) {
  await t.page.goto(t.url('#/settings'))
  await t.page.locator('input[type=file][accept*="json"]').setInputFiles(file)
}

const JOURNEYS = {
  async trade(t) {
    const { page } = t
    const s = await newPlan(t, { ticker: '042700', entry: 100000, stop: 105000, qty: 100 })
    await btn(s, '계획 만들기').click()
    await t.sees('손절가가 반대편이면 거부', s.getByRole('alert'), '손절가가 진입가의 반대편')
    await field(s, '손절가').fill('95000')
    await t.sees('계획 리스크 표시', s, '리스크 ₩500,000')
    await btn(s, '계획 만들기').click()
    await t.sees('계획 상태', page.locator('.trade-head'), '042700')
    // 100,000 + 3 × 5,000; a third of 100 shares
    await t.sees('계획에 3R 안내', page.getByRole('region', { name: '계획' }), '3R 도달 115,000에서 1/3 33주 매도')

    await fill(t, '매수', { price: 100000, qty: 50, prefill: 50 })
    await t.sees('보유 50주', page.locator('.trade-head'), '50주')
    const over = await fill(t, '매도', { price: 120000, qty: 51 })
    await t.sees('보유보다 많은 매도 거부', over.getByRole('alert'), '보유 수량(50)보다')
    await btn(over, '닫기').click()
    await fill(t, '매수', { price: 110000, qty: 30, prefill: 30 })
    await t.sees('이동평균 단가 103,750', page.locator('.trade-head'), '103,750')
    await btn(page, '+ 매수').click()
    const more = page.getByRole('dialog')
    await field(more, '수량').fill('20')
    t.eq('계획 안쪽이면 수량 경고 없음', await more.getByText('많습니다').count(), 0)
    await field(more, '수량').fill('50')
    await t.sees('계획보다 많으면 경고', more, '계획 100주보다 30주 많습니다 (합계 130주, 계획의 130%)')
    t.eq('경고해도 저장은 가능', await btn(more, '매수 저장').isEnabled(), true)
    await t.shot('over-plan')
    await phone(t, 'over-plan')
    await btn(more, '닫기').click()
    await t.shot('open')

    await btn(page, '손절 이동').click()
    const stop = page.getByRole('dialog', { name: '손절 이동' })
    await field(stop, '새 손절가').fill('100000')
    await btn(stop, '손절 이동 저장').click()
    await t.sees('원 손절은 그대로', page.getByRole('region', { name: '손절' }), '원 손절 95,000')

    await fill(t, '매도', { price: 120000, qty: 80, prefill: 80 })
    // (120000-100000)*50 + (120000-110000)*30 = 1,300,000 = 2.6R of 500,000
    await t.sees('실현손익', page.locator('.trade-head'), '+₩1,300,000')
    await t.until('청산한 트레이드에는 3R 안내 없음', async () => (await page.getByText('3R 도달').count()) === 0)
    await t.sees('R은 원 손절 기준', page.locator('.trade-head'), '+2.6R')

    const review = page.getByRole('region', { name: '복기' })
    const save = btn(review, '복기 저장')
    await review.locator('.check-row').first().waitFor() // .all() does not wait for the rules to load
    for (const b of await review.locator('.check-row').getByRole('button', { name: '지킴' }).all()) await b.click()
    await t.sees('체크리스트 전부 답함', review.locator('.grade-line'), /규칙 (\d+)\/\1 준수/)
    t.eq('③ 청산 차트 없으면 복기 저장 불가', await save.isDisabled(), true)
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^③ 청산/ }).click()])
    await chooser.setFiles(join(ROOT, 'public/icon-512.png'))
    await t.sees('차트 기기 보관', page.locator('.chartbook'), '이 기기에 보관 중')
    await t.until('청산 차트 있으면 저장 가능', () => save.isEnabled())
    await save.click()
    await t.sees('등급 A', page.locator('.trade-head').getByLabel('실행 등급 A'), 'A')

    await page.reload()
    await t.sees('새로고침 후 손익 유지', page.locator('.trade-head'), '+₩1,300,000')
    await t.sees('새로고침 후 등급 유지', page.locator('.trade-head').getByLabel('실행 등급 A'), 'A')
    await t.shot('done')
    await page.goto(t.url('#/calendar'))
    await t.until('캘린더 오늘 칸에 반영', () => page.getByRole('button', { name: /^12\/16 \+130만, 1건/ }).isVisible())
    await t.shot('calendar')
  },

  async checklist(t) {
    const { page } = t
    const box = (scope) => scope.locator('.buy-checks:not(.setup-checks)')
    const s = await newPlan(t, { ticker: '111111', entry: 10000, stop: 9500, qty: 100, setup: 'Pullback' })
    await t.sees('Pullback 목록', box(s), '직전 봉 고가를 돌파')
    t.eq('Pullback 4개', await box(s).getByRole('checkbox').count(), 4)
    await btn(s, 'EP').click()
    await t.sees('셋업을 바꾸면 EP 목록', box(s), '하루 평균 거래량 도달')
    t.eq('EP 3개', await box(s).getByRole('checkbox').count(), 3)
    await btn(s, 'VCP 돌파').click()
    await t.sees('VCP 목록', box(s), '피벗에서 5%')
    await btn(s, '직접 입력').click()
    await s.getByLabel('셋업 직접 입력').fill('일목균형표')
    await t.sees('목록 없는 셋업 안내', box(s), '매수 직전 항목이 없습니다')
    await btn(s, 'Pullback').click()
    await box(s).getByRole('checkbox', { name: '개장 후 15분이 지남' }).check()
    await t.sees('체크 수', box(s), '1/4')
    await t.shot('plan')
    await btn(s, '계획 만들기').click()
    const plan = page.getByRole('region', { name: '계획' })
    await t.sees('계획에 저장', plan, '매수 직전 체크 (매수 전) 1/4')

    await btn(page, '+ 매수').click()
    const buy = page.getByRole('dialog')
    await t.sees('매수 화면에 이어짐', box(buy), '1/4')
    await t.sees('필수 안내', buy, '필수 2개를 아직 체크하지 않았습니다')
    await box(buy).getByRole('checkbox', { name: '직전 봉 고가를 돌파' }).check()
    await t.sees('안내가 줄어듦', buy, '필수 1개를 아직')
    await t.shot('buy')
    await btn(buy, '매수 저장').click()
    await t.sees('빠진 항목이 있어도 저장', page.locator('.trade-head'), '50주')
    await t.sees('매수 때 체크로 남음', plan, /매수 직전 체크\s*2\/4/)
    await page.reload()
    await t.sees('새로고침 후 유지', plan, /매수 직전 체크\s*2\/4/)
    await btn(page, '+ 매수').click()
    await field(page.getByRole('dialog'), '체결가').waitFor()
    t.eq('추가 매수에는 안 나옴', await box(page.getByRole('dialog')).count(), 0)
    await btn(page.getByRole('dialog'), '닫기').click()
    await fill(t, '매도', { price: 11000, qty: 50, prefill: 50 })
    await t.sees('실현 +50,000', page.locator('.trade-head'), '+₩50,000')

    const review = page.getByRole('region', { name: '복기' })
    const row = (text) => review.locator('.check-row').filter({ hasText: text })
    await t.sees('복기에 충족 이어짐', row('직전 봉 고가를 돌파'), '매수 때 충족')
    t.eq('충족 → 지킴', await btn(row('직전 봉 고가를 돌파'), '지킴').getAttribute('aria-pressed'), 'true')
    t.eq('미충족 → 어김', await btn(row('3% 넘게 뜨지 않음'), '어김').getAttribute('aria-pressed'), 'true')
    t.eq('가점은 복기에서 묻지 않음', await row('지수와 섹터도').count(), 0)
    await btn(row('1·2차 눌림만'), '지킴').click()
    // builtin 3 (entry, size, stop all kept) + 3 timing (one missed) + 1 own rule = 6/7
    await t.sees('등급은 필수 항목으로만', review.locator('.grade-line'), '규칙 6/7 준수')
    await t.shot('review')

    await page.goto(t.url('#/analysis'))
    const timing = page.getByRole('region', { name: '매수 타이밍 항목별 성적' })
    // 50 × 1,000 profit on 100 × 500 planned risk = +1R
    await t.sees('분석: 충족한 항목', timing.locator('tr', { hasText: '직전 봉 고가를 돌파' }), /\+1\.00R\s*\(1\)\s*—\s*\(0\)/)
    await t.sees('분석: 미충족 항목', timing.locator('tr', { hasText: '3% 넘게 뜨지' }), /—\s*\(0\)\s*\+1\.00R\s*\(1\)/)
    await timing.scrollIntoViewIfNeeded()
    await t.shot('analysis')

    await page.goto(t.url('#/settings'))
    const rules = page.getByRole('region', { name: '규칙' })
    await rules.getByLabel('규칙 묶음').selectOption('EP')
    await rules.getByPlaceholder('새 규칙').fill('시가 위에서 버팀')
    await btn(rules, '추가').click()
    await t.sees('새 규칙 추가', rules, '시가 위에서 버팀')
    await btn(rules, '손절은 당일 저가, 폭은 ADR 1배 이내 (최대 1.5배) 필수').click()
    await t.until('필수 → 가점', async () => (await btn(rules, '손절은 당일 저가, 폭은 ADR 1배 이내 (최대 1.5배) 필수').innerText()) === '가점')
    await rules.scrollIntoViewIfNeeded()
    await t.shot('settings')
    await page.setViewportSize({ width: 390, height: 844 })
    await rules.scrollIntoViewIfNeeded()
    await t.shot('phone-settings')
    const s2 = await newPlan(t, { ticker: '222222', entry: 10000, stop: 9500, qty: 100, setup: 'EP' })
    await t.sees('설정에서 바꾼 목록이 계획에', box(s2), '시가 위에서 버팀')
    t.eq('EP 4개', await box(s2).getByRole('checkbox').count(), 4)
    const h = await box(s2).locator('.buy-check').evaluateAll((els) => Math.min(...els.map((e) => e.getBoundingClientRect().height)))
    t.eq('폰: 체크 줄 44px 이상', h >= 44, true)
    await box(s2).scrollIntoViewIfNeeded()
    await t.shot('phone-plan')
    await btn(s2, '계획 만들기').click()
    await btn(page, '+ 매수').click()
    await t.sees('폰: 매수 화면', box(page.getByRole('dialog')), '0/4')
    await t.shot('phone-buy')
    t.eq('폰: 가로 넘침 없음', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  },

  async grade(t) {
    const { page } = t
    const list = (scope) => scope.getByRole('group', { name: /^셋업 등급/ }).filter({ has: page.locator('input') })
    const mark = (scope) => list(scope).getByRole('status')
    const tick = (scope, name, on = true) => list(scope).getByRole('checkbox', { name }).setChecked(on)
    const head = page.locator('.trade-head')
    const s = await newPlan(t, { ticker: '111111', entry: 10000, stop: 9800, qty: 100, setup: 'VCP 돌파' })
    t.eq('5칸', await list(s).getByRole('checkbox').count(), 5)
    await t.sees('매기기 전 안내', mark(s), '5개 A+ · 4개 A · 3개 B')
    t.eq('매수 직전 목록 아래에 따로', await s.evaluate((el) => {
      const [buy, grade] = [el.querySelector('.buy-checks:not(.setup-checks)'), el.querySelector('.setup-checks')]
      return buy.getBoundingClientRect().bottom <= grade.getBoundingClientRect().top
    }), true)
    for (const n of ['시장', '주도주']) await tick(s, n)
    await t.sees('2개 → C', mark(s), /^C2\/5 충족 · 거래 보류 권장$/)
    await tick(s, '이평선')
    await t.sees('3개 → B', mark(s), /^B3\/5 충족$/)
    await tick(s, '거리')
    await t.sees('★ 없이 4개 → B', mark(s), /^B★ 수축 없이는 최고 B$/)
    await tick(s, '수축')
    await t.sees('5개 → A+', mark(s), /^A\+5개 모두 충족$/)
    await list(s).scrollIntoViewIfNeeded()
    await t.shot('plan')
    await phone(t, 'plan')
    await btn(s, 'EP').click()
    await t.sees('셋업을 바꾸면 새 목록, 체크는 비움', mark(s), /^–/)
    await t.sees('EP 목록', list(s), '재료 ★')
    await btn(s, '직접 입력').click()
    await s.getByLabel('셋업 직접 입력').fill('일목균형표')
    await t.sees('목록 없는 셋업 안내', s, '이 셋업에는 등급 항목이 없습니다')
    await btn(s, 'VCP 돌파').click()
    await tick(s, '거리', false)
    await t.sees('4개 → A', mark(s), /^A4\/5 충족$/)
    await btn(s, '계획 만들기').click()
    await t.sees('상세 머리에 등급', head, '셋업 A')
    const plan = page.getByRole('region', { name: '계획' })
    await t.sees('계획에 체크 내용', plan.getByRole('group', { name: '셋업 등급' }), /매수 전.*✓ 시장.*✓ 수축.*– 거리/)

    await btn(page, '+ 매수').click()
    const buy = page.getByRole('dialog')
    const fold = buy.locator('summary', { hasText: '셋업 등급' })
    await t.sees('매수 화면에는 접어서 표시', fold, '셋업 A')
    t.eq('접혀 있음', await list(buy).isVisible(), false)
    await fold.click()
    await tick(buy, '거리')
    await t.sees('매수 직전에 고치면 바뀜', fold, '셋업 A+')
    await t.shot('buy')
    await btn(buy, '매수 저장').click()
    await t.sees('보유', head, '50주')
    await t.sees('매수 때 등급으로 확정', head, '셋업 A+')
    t.eq('매수 전 표시가 사라짐', await plan.getByRole('group', { name: '셋업 등급' }).getByText('매수 전').count(), 0)
    await btn(plan, '편집').click()
    const edit = page.getByRole('dialog', { name: '계획 편집' })
    await field(edit, '진입 근거').fill('고친 근거')
    t.eq('매수 뒤 계획 편집에는 등급 목록 없음', await list(edit).count(), 0)
    await btn(edit, '계획 저장').click()
    await t.sees('편집 저장', plan, '고친 근거')
    await page.reload()
    await t.sees('새로고침·편집 뒤에도 그대로', head, '셋업 A+')
    await fill(t, '매도', { price: 10600, qty: 50, prefill: 50 })
    await t.sees('+₩30,000', head, '+₩30,000')
    const review = page.getByRole('region', { name: '복기' })
    await review.locator('.check-row').first().waitFor()
    t.eq('복기 규칙에는 안 섞임', await review.getByText('지수가 20일선 위').count(), 0)

    // Bought without a plan grade: the buy sheet shows the list open. Ticking nothing leaves no grade.
    const s2 = await newPlan(t, { ticker: '222222', entry: 10000, stop: 9800, qty: 100, setup: 'Pullback' })
    await btn(s2, '계획 만들기').click()
    await t.sees('등급 없는 계획', head, '222222')
    t.eq('매기지 않으면 등급 표시 없음', await head.getByText(/^셋업 /).count(), 0)
    await btn(page, '+ 매수').click()
    await t.sees('매수 화면에 펼쳐서 표시', list(page.getByRole('dialog')), '첫 눌림 ★')
    for (const n of ['시장', '첫 눌림', '손익비']) await tick(page.getByRole('dialog'), n)
    await phone(t, 'buy')
    await btn(page.getByRole('dialog'), '매수 저장').click()
    await t.sees('매수 화면에서 매긴 등급', head, '셋업 B')
    await fill(t, '매도', { price: 9800, qty: 50, prefill: 50 })
    await t.sees('−₩10,000', head, '−₩10,000')

    await page.goto(t.url('#/trades'))
    await t.sees('목록에 등급', page.locator('.trade-row', { hasText: '111111' }), '셋업 A+')
    await t.shot('list')
    await phone(t, 'list')
    await page.goto(t.url('#/analysis'))
    await btn(page.getByRole('group', { name: '분해 기준' }), '셋업 등급').click()
    // 30,000 and −10,000 on 100 × 200 planned risk
    await t.sees('분석: 등급별 결론', page.locator('#sec-break'), 'A+에서 벌고 B에서 잃었다')
    await page.locator('#sec-break').scrollIntoViewIfNeeded()
    await t.shot('analysis')

    await page.goto(t.url('#/settings'))
    const rules = page.getByRole('region', { name: '규칙' })
    await rules.getByLabel('규칙 묶음').selectOption('Pullback')
    await rules.getByPlaceholder('새 규칙').fill('섹터: 섹터 ETF가 21EMA 위')
    await btn(rules, '추가').click()
    await btn(rules, '섹터: 섹터 ETF가 21EMA 위 셋업 등급').click()
    await t.until('새 항목을 등급 목록으로', async () => (await btn(rules, '섹터: 섹터 ETF가 21EMA 위 매수 직전').getAttribute('aria-pressed')) === 'false')
    await rules.scrollIntoViewIfNeeded()
    await t.shot('settings')
    await phone(t, 'settings')
    const s3 = await newPlan(t, { ticker: '333333', entry: 10000, stop: 9800, qty: 100, setup: 'Pullback' })
    t.eq('추가한 항목까지 6칸', await list(s3).getByRole('checkbox').count(), 6)
    await t.sees('개수 안내도 따라감', mark(s3), '6개 A+ · 5개 A · 4개 B')
  },

  async times(t) {
    const { page } = t
    const server = await fakeServer(t)
    const fills = page.getByRole('region', { name: '체결' })
    const sheet = page.getByRole('dialog', { name: '시각 보정' })
    const card = (name) => sheet.getByRole('region', { name })
    const option = (scope, text) => scope.locator('.time-option').filter({ hasText: text })
    const trade = async (ticker, list) => {
      const s = await newPlan(t, { ticker, entry: 31, stop: 29, qty: 90, market: 'US' })
      await btn(s, '계획 만들기').click()
      for (const [side, price, qty, when] of list) await fill(t, side, { price, qty, when })
      await t.sees(`${ticker} 체결 ${list.length}건`, fills.locator('tbody tr').nth(list.length - 1), '')
    }

    // Typed the next noon (12/16 12:00 in Seoul = 12/15 22:00 in New York, when there are no bars).
    await trade('AAAA', [['매수', 31.55, 90], ['매도', 30.7, 90]])
    await btn(fills, '시각 보정').click()
    await t.sees('매수 후보 2곳', card('매수 $31.55'), '후보 2곳')
    await t.sees('첫 후보 09:55 뉴욕 = 23:55 한국', option(card('매수 $31.55'), '뉴욕 12/15 09:55 정규장'), '12/15 23:55–12/16 00:00')
    await t.sees('둘째 후보 11:00 뉴욕 = 01:00 한국', option(card('매수 $31.55'), '뉴욕 12/15 11:00 정규장'), '12/16 01:00–01:05')
    await t.sees('매도는 이어진 한 구간', card('매도 $30.7'), '후보 1곳')
    await t.sees('구간 04:30~06:00', option(card('매도 $30.7'), '14:30'), '12/16 04:30–06:00')
    t.eq('고르기 전에는 저장 불가', await btn(sheet, '바꿀 시각을 고르세요').isDisabled(), true)
    t.eq('시간외 봉을 요청', server.bars.every((q) => q.extended === true && q.interval === '5m'), true)
    await option(card('매수 $31.55'), '11:00').click()
    await option(card('매도 $30.7'), '14:30').click()
    await btn(card('매도 $30.7'), '5분 늦게').click()
    await t.sees('5분 옮김', card('매도 $30.7').locator('.time-step'), '12/16 04:35')
    await t.sees('바뀔 시각 미리 보기', sheet.locator('.time-changes'), /12\/16 12:0\d → 12\/16 01:00/)
    await t.shot('pick')
    await btn(sheet, '2건 시각 바꾸기').click()
    await t.sees('저장 안내', sheet, '체결 2건의 시각을 바꿨습니다')
    await btn(sheet, '그리기').click()
    await t.sees('진입 차트 새로 그림', sheet, '새로 그림')
    await t.shot('done')
    await btn(sheet, '닫기').last().click()
    await t.sees('매수 시각 저장', fills.locator('tbody tr').nth(0), '12/16 01:00')
    await t.sees('매도 시각 저장', fills.locator('tbody tr').nth(1), '12/16 04:35')
    await t.sees('손익은 그대로', page.locator('.trade-head'), '−$76.50') // (30.7 − 31.55) × 90
    await page.reload()
    await t.sees('새로고침 후 유지', fills.locator('tbody tr').nth(1), '12/16 04:35')
    await btn(fills, '시각 보정').click()
    await t.sees('다시 열면 고칠 것 없음', sheet, '체결 2건 모두 적힌 시각의 봉에 그 가격이 있습니다')
    await btn(sheet, '닫기').click()

    // A sale whose price only traded the day before, and one that never traded.
    await trade('BBBB', [['매수', 33.2, 90, '2026-12-14T23:40'], ['매도', 33.1, 40, '2026-12-15T21:00'], ['매도', 35.86, 50, '2026-12-15T23:35']])
    await btn(fills, '시각 보정').click()
    await t.sees('맞는 매수는 접어 둠', sheet, '가격이 맞는 체결 1건')
    await t.sees('없는 가격', card('매도 $35.86'), '가격 확인 필요')
    await t.sees('적힌 시각 봉의 범위', card('매도 $35.86'), '$31.1~$31.2')
    await option(card('매도 $33.1'), '뉴욕 12/14').click()
    await t.sees('거래일이 바뀐다고 알림', sheet.locator('.time-changes'), '거래일 12/15 → 12/14')
    await card('매도 $33.1').scrollIntoViewIfNeeded()
    await t.shot('day-before')
    await btn(sheet, '1건 시각 바꾸기').click()
    await t.sees('캘린더도 옮겨진다고 알림', sheet, '캘린더와 분석에서도')
    await btn(sheet, '닫기').last().click()
    // The first bar of that run holds the 23:40 entry's day start (23:30); the exit must stay after the entry.
    await t.sees('매도가 매수 뒤', fills.locator('tbody tr').nth(1), '12/14 23:40')
    await t.sees('순서 유지', fills.locator('tbody tr').nth(0), '매수')

    // Pre-market fill: found and drawn with extended bars; an old server only gives regular hours.
    await trade('CCCC', [['매수', 30.1, 90, '2026-12-15T23:35'], ['매도', 31.55, 90]])
    await btn(fills, '시각 보정').click()
    await t.sees('프리마켓 후보', card('매수 $30.1'), '뉴욕 12/15 08:00 프리마켓')
    await option(card('매수 $30.1'), '프리마켓').click()
    await option(card('매도 $31.55'), '09:55').click()
    await t.shot('premarket')
    await btn(sheet, '2건 시각 바꾸기').click()
    await btn(sheet, '그리기').click()
    await t.sees('프리마켓 차트', sheet, '새로 그림')
    await btn(sheet, '닫기').last().click()
    server.extended = false
    await trade('DDDD', [['매수', 30.1, 90, '2026-12-15T23:35']])
    await btn(fills, '시각 보정').click()
    await t.sees('옛 서버 안내', sheet, 'Apps Script를 새 버전으로 배포하면')
    await t.sees('옛 서버면 프리마켓은 못 찾음', card('매수 $30.1'), '가격 확인 필요')
    await btn(sheet, '닫기').click()

    // Redrawing takes the place of the old picture; an overnight sale can only be mentioned on it.
    server.extended = true
    await trade('FFFF', [['매수', 31.55, 90, '2026-12-15T23:35'], ['매도', 31, 90, '2026-12-16T11:00']])
    await btn(page, '자동 차트 만들기').click()
    await t.sees('자동 차트', page.locator('.chartbook'), '만듦: ② 진입')
    const old = await page.locator('.slot-filled img').getAttribute('src')
    await btn(fills, '시각 보정').click()
    await option(card('매수 $31.55'), '11:00').click()
    await btn(sheet, '1건 시각 바꾸기').click()
    await btn(sheet, '새로 그리기').click()
    await t.sees('차트 교체', sheet, '새로 그림')
    await btn(sheet, '닫기').last().click()
    await t.until('② 진입은 새 그림 한 장', async () => (await page.locator('.slot-filled').count()) === 1 && (await page.locator('.slot-filled').innerText()).trim() === '② 진입' && (await page.locator('.slot-filled img').getAttribute('src')) !== old)
    await t.shot('replaced')

    await page.setViewportSize({ width: 390, height: 844 })
    await trade('EEEE', [['매수', 31.55, 90]])
    await btn(fills, '시각 보정').click()
    await t.sees('폰: 후보', card('매수 $31.55'), '후보 2곳')
    const box = await card('매수 $31.55').locator('.time-chart svg').boundingBox()
    await page.mouse.click(box.x + (box.width - 58) * 0.24, box.y + 80) // 11:00 is 1.5h into 6.5h
    await t.sees('폰: 차트를 눌러 고름', sheet.locator('.time-changes'), '12/16 01:00')
    await t.shot('phone')
    const low = await sheet.locator('button:visible').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => e.textContent))
    t.eq('폰: 버튼 44px 이상', low.join(', '), '')
    t.eq('폰: 가로 넘침 없음', await sheet.evaluate((e) => e.scrollWidth <= e.clientWidth), true)
  },

  async delete(t) {
    const { page } = t
    const row = (name) => page.locator('.trade-row, .trade-card').filter({ hasText: name })
    const deleted = page.locator('.deleted-trades')
    for (const ticker of ['111111', '222222']) {
      const s = await newPlan(t, { ticker, entry: 10000, stop: 9000, qty: 100 })
      await btn(s, '계획 만들기').click()
      await t.sees(`${ticker} 계획 저장`, page.locator('.trade-head'), ticker)
    }
    const s = await newPlan(t, { ticker: '333333', entry: 10000, stop: 9000, qty: 100 })
    await btn(s, '계획 만들기').click()
    await fill(t, '매수', { price: 10000, qty: 50 })
    await t.sees('보유 50주', page.locator('.trade-head'), '50주')
    await fill(t, '매도', { price: 12000, qty: 50 })
    await t.sees('실현 +100,000', page.locator('.trade-head'), '+₩100,000')

    await btn(page, '이 트레이드 삭제').click()
    const sheet = page.getByRole('dialog')
    await t.sees('빠지는 손익 안내', sheet, '체결 2건, 실현손익 +₩100,000')
    await btn(sheet, '취소').click()
    await t.sees('취소하면 그대로', page.locator('.trade-head'), '333333')
    await btn(page, '이 트레이드 삭제').click()
    await t.shot('confirm')
    await btn(sheet, '삭제').click()
    await t.until('목록에서 사라짐', async () => (await row('111111').count()) === 1 && (await row('333333').count()) === 0)
    await page.goto(t.url('#/calendar'))
    await t.sees('캘린더 손익에서 빠짐', page.getByRole('heading', { level: 1 }), '12월 청산이 없다')
    await btn(page, '실행 취소').click()
    await t.sees('다른 화면에서 실행 취소', page.locator('.story-exact'), '+₩100,000')

    await page.goto(t.url('#/trades'))
    await btn(page, '선택').click()
    await page.getByRole('checkbox', { name: '111111 선택' }).check()
    await row('222222').click()
    await t.sees('2건 선택', page.locator('.select-bar'), '2건 선택')
    await t.shot('select')
    await btn(page.locator('.select-bar'), '삭제').click()
    await t.sees('계획은 손익 영향 없음', sheet, '체결이 없는 계획입니다')
    await btn(sheet, '삭제').click()
    await t.until('두 계획만 사라짐', async () => (await row('111111').count()) + (await row('222222').count()) === 0 && (await row('333333').count()) === 1)
    await page.reload()
    await t.sees('새로고침 후에도 삭제 유지', deleted, '삭제한 트레이드 2')
    await deleted.locator('summary').click()
    await btn(page, '111111 복구').click()
    await t.until('나중에 복구', async () => (await row('111111').count()) === 1)
    await t.shot('restored')
    await page.setViewportSize({ width: 390, height: 844 })
    await btn(page, '선택').click()
    await row('111111').click()
    await t.shot('phone-select')
    await t.until('폰: 선택 줄이 탭 위에 보임', async () => {
      const a = await page.locator('.select-bar').boundingBox()
      const b = await page.locator('.tabbar').boundingBox()
      return a.y + a.height <= b.y && a.y > 0
    })
    await btn(page.locator('.select-bar'), '삭제').click()
    await btn(sheet, '삭제').click()
    await t.sees('폰: 삭제', page.locator('.undo-toast'), '111111 삭제했습니다')
    await btn(page, '실행 취소').click()
    await t.until('폰: 실행 취소', async () => (await row('111111').count()) === 1)
  },

  async fees(t) {
    // Every fill at the same price: the only result can be minus every fee paid.
    const { page } = t
    const s = await newPlan(t, { ticker: '005930', entry: 10000, stop: 9000, qty: 200 })
    await btn(s, '계획 만들기').click()
    const held = (n) => t.sees(`보유 ${n}주`, page.locator('.trade-head'), `${n}주`)
    await fill(t, '매수', { price: 10000, qty: 100, fee: 1000 })
    await held(100)
    await fill(t, '매도', { price: 10000, qty: 50, fee: 0 })
    await held(50)
    await fill(t, '매수', { price: 10000, qty: 100, fee: 3000 })
    await held(150)
    await fill(t, '매도', { price: 10000, qty: 150, fee: 0 })
    await t.sees('비용 합계', page.getByRole('region', { name: '체결' }), '비용 ₩4,000')
    await t.sees('일부 매도 후 재매수: 손익 = 낸 수수료 전부', page.locator('.trade-head'), '−₩4,000')
  },

  async calculator(t) {
    const { page } = t
    await page.goto(t.url('#/calculator'))
    const input = page.getByRole('region', { name: '입력' })
    const out = page.getByRole('region', { name: '결과' })
    await field(input, '심볼').fill('042700')
    await field(input, '계좌 규모').fill('100000000')
    await field(input, '진입가').fill('100000')
    await field(input, '손절가').fill('101000')
    await t.sees('반대편 손절 안내', out, '손절가가 진입가의 반대편')
    await field(input, '손절가').fill('90000')
    // 100,000,000 * 1.25% / 10,000 = 125 shares, 12.5% of the account (under the cap)
    await t.sees('수량 125주', out.locator('.big-num'), '125주')
    await t.sees('리스크 금액', out, '₩1,250,000')
    await t.sees('피라미딩 합이 수량과 같음', out, '62 / 38 / 25')
    // 100,000 + 3 × 10,000; a third of 125
    await t.sees('3R 안내', out, '3R 도달 130,000에서 1/3 42주 매도')
    await btn(out, '트레이드로 보내기').click()
    await t.sees('셋업 없으면 물어봄', out.getByRole('alert'), '셋업을 고르면')
    await t.shot('setup')
    await out.getByRole('alert').scrollIntoViewIfNeeded()
    await phone(t, 'setup')
    await btn(out, 'EP').click()
    t.eq('고르면 안내가 사라짐', await out.getByRole('alert').count(), 0)
    for (const n of ['재료', '갭', '소외', '성장']) await out.getByRole('checkbox', { name: n }).check()
    await t.sees('계산기에서 셋업 등급', out.getByRole('status', { name: '셋업 등급' }), /^A4\/5 충족$/)
    await t.shot('grade')
    await btn(out, '트레이드로 보내기').click()
    await t.sees('저장 안내', out.getByRole('status').filter({ hasText: '저장했습니다' }), '125주 계획을')
    await t.shot('sent')
    await out.getByRole('link', { name: '계획 보기' }).click()
    await t.sees('트레이드 계획에 같은 수량', page.getByRole('region', { name: '계획' }), '125주')
    await t.sees('고른 셋업이 저장됨', page.locator('.trade-head'), 'EP')
    await t.sees('등급도 저장됨', page.locator('.trade-head'), '셋업 A')
    await page.goto(t.url('#/calculator'))
    await field(input, '심볼').fill('000660')
    await field(input, '진입가').fill('100000')
    await field(input, '손절가').fill('90000')
    await btn(out, '트레이드로 보내기').click()
    await btn(out, '셋업 없이 보내기').click()
    await t.sees('셋업 없이도 보낼 수 있음', out.getByRole('status').filter({ hasText: '저장했습니다' }), '000660 125주 계획을')
  },

  async split(t) {
    const { page } = t
    const s = await newPlan(t, { ticker: '123450', entry: 61000, stop: 59000, qty: 15 })
    await btn(s, '계획 만들기').click()
    const head = page.locator('.trade-head')
    const fills = page.getByRole('region', { name: '체결' })
    await t.sees('계획 상태', head, '123450')
    await fill(t, '매수', { price: 61000, qty: 15, when: '2026-12-14T10:00' })
    await t.sees('보유 15주', head, '15주')
    await btn(fills, '주식 수 환산').click()
    const d = page.getByRole('dialog', { name: '123450 주식 수 환산' })
    await field(d, '비율').fill('2')
    await d.locator('input[type=date]').fill('2026-12-14')
    await t.sees('권리락일 전 체결이 없으면 안내', d, '환산할 것이 없습니다')
    t.eq('환산할 것이 없으면 저장 불가', await btn(d, '환산하기').isDisabled(), true)
    await d.locator('input[type=date]').fill('2026-12-15')
    // 15 × 3 = 45 shares, 915,000 / 45 = 20,333; 59,000 / 3 = 19,667
    await t.sees('미리보기 체결', d, '15주 @ 61,000 → 45주 @ 20,333')
    await t.sees('미리보기 손절', d, '59,000 → 19,667')
    await t.shot('preview')
    await phone(t, 'preview')
    await btn(d, '환산하기').click()
    await t.sees('보유 45주', head, '45주')
    await t.sees('평균 단가', head, '@ 20,333')
    await t.sees('현재 손절', head, '손절 19,667')
    await t.sees('손절 시 −1R 그대로', head, '−1.0R')
    await t.sees('환산 기록', fills, '2026-12-15 기준 1주 → 3주 환산함')
    await t.sees('3R 안내도 환산', page.getByRole('region', { name: '계획' }), '3R 도달 22,333에서 1/3 15주')
    await t.shot('done')
    await btn(fills, '되돌리기').click()
    await t.sees('되돌리면 15주', head, '15주')
    await t.sees('되돌린 단가', head, '@ 61,000')
    t.eq('환산 기록도 사라짐', await fills.getByText('환산함').count(), 0)
    await btn(fills, '주식 수 환산').click()
    await field(d, '비율').fill('2')
    await d.locator('input[type=date]').fill('2026-12-15')
    await btn(d, '환산하기').click()
    await fill(t, '매도', { price: 21000, qty: 45, prefill: 45 })
    // 21,000 × 45 − 915,000
    await t.sees('새 주식 수로 매도', head, '+₩30,000')
  },

  async account(t) {
    const { page } = t
    await page.goto(t.url('#/settings'))
    const card = page.getByRole('region', { name: '계좌 규모 기록' })
    const kr = card.getByRole('group', { name: 'KR 계좌 규모' })
    const add = async (date, size) => {
      await kr.locator('input[type=date]').fill(date)
      await field(kr, 'KR 계좌 규모').fill(size)
      await btn(kr, 'KR 기록 추가').click()
    }
    await add('2026-10-01', '30,000,000')
    await t.sees('첫 기록', kr, '처음부터 (2026-10-01)')
    await add('2026-12-15', '10,000,000')
    await t.sees('출금 뒤 기록', kr, '2026-12-15부터')
    await t.shot('card')
    await card.scrollIntoViewIfNeeded()
    await phone(t, 'card')
    for (const [ticker, when] of [['111111', '2026-12-14'], ['222222', '2026-12-15']]) {
      const s = await newPlan(t, { ticker, entry: 10000, stop: 9500, qty: 100 })
      await btn(s, '계획 만들기').click()
      await t.sees(`${ticker} 계획`, page.locator('.trade-head'), ticker)
      await fill(t, '매수', { price: 10000, qty: 100, when: `${when}T10:00` })
      await t.sees(`${ticker} 보유`, page.locator('.trade-head'), '100주')
      await fill(t, '매도', { price: 7000, qty: 100, when: `${when}T11:00` })
      await t.sees(`${ticker} 손익`, page.locator('.trade-head'), '−₩300,000')
    }
    await page.goto(t.url('#/calendar'))
    await btn(page, '%').click()
    // The same −300,000: 1% of 30,000,000 before the withdrawal, 3% of 10,000,000 after it.
    await t.until('출금 전 손익은 그때 계좌로 −1%', () => page.getByRole('button', { name: /^12\/14 −1\.0%/ }).isVisible())
    await t.until('출금 후 손익은 −3%', () => page.getByRole('button', { name: /^12\/15 −3\.0%/ }).isVisible())
    await t.shot('calendar')
    await page.goto(t.url('#/calculator'))
    const input = page.getByRole('region', { name: '입력' })
    await t.until('계산기는 지금 규모', async () => (await field(input, '계좌 규모').inputValue()) === '10,000,000')
    await field(input, '계좌 규모').fill('12000000')
    await field(input, '진입가').click()
    await page.goto(t.url('#/settings'))
    await t.sees('계산기에서 바꾸면 오늘 날짜로 남음', kr, '2026-12-16부터₩12,000,000')
    await btn(kr, 'KR 2026-12-16 기록 삭제').click()
    await t.until('지운 기록이 사라짐', async () => (await kr.getByText('2026-12-16부터').count()) === 0)
    await page.goto(t.url('#/calculator'))
    await t.until('기록을 지우면 계산기도 돌아감', async () => (await field(input, '계좌 규모').inputValue()) === '10,000,000')
  },

  async calendar(t) {
    const { page } = t
    await restoreSeed(t, t.seedFile)
    await t.sees('복원 완료', page.getByRole('status').filter({ hasText: '복원했습니다' }), '복원했습니다')
    await page.goto(t.url('#/calendar'))
    await btn(page.getByRole('group', { name: '시장' }), 'KR').click()
    for (let back = 0; back < 3; back++) {
      if (back) await btn(page, '이전').click()
      const month = ['2026-12', '2026-11', '2026-10'][back]
      const want = krMonth(t.seed, month)
      await t.sees(`${month} KR 실현손익`, page.locator('.story-exact'), won(want.total))
    }
    await t.shot('month')
    await btn(page, '오늘').click()
    await t.sees('12월 한 줄 결론', page.getByRole('heading', { level: 1 }), '하루가 12월을 뒤집었다')
    await t.sees('결론의 근거', page.locator('.story-detail'), '12/14까지')
    const day = page.locator('.day-cell:not(.out)', { hasText: '건' }).first()
    await day.click()
    await t.until('날짜 상세에 트레이드', async () => (await page.locator('.day-trade').count()) > 0)
    for (const [v, sel] of [['주', '.cal-body'], ['연', '.cal-body']]) {
      await btn(page.getByRole('group', { name: '보기' }), v).click()
      t.eq(`${v} 보기 표시`, await page.locator(sel).isVisible(), true)
    }
  },

  async holdings(t) {
    const { page } = t
    // 12/16 12:00 KST: Seoul is trading, New York closed on 12/15. 654321's newest bar was saved at 11:30 today.
    const server = await fakeServer(t, {
      ready: ['IDX:USDKRW'],
      daily: {
        'IDX:USDKRW': [['2026-12-15', 1390, 1410, 1400]],
        'KR:654321': [['2026-12-10', 9800, 10200, 10100], ['2026-12-15', 11800, 12100, 12000], ['2026-12-16', 12000, 12400, 12300, '2026-12-16T02:30:00.000Z']],
        'US:HOLD': [['2026-12-11', 99, 102, 101], ['2026-12-15', 108, 111, 110]],
        'KR:777777': [['2026-12-10', 9900, 10300, 10000], ['2026-12-15', 9900, 10300, 10100]],
      },
    })
    const buy = async (ticker, market, entry, stop, qty, when, fee) => {
      const s = await newPlan(t, { ticker, market, entry, stop, qty })
      await btn(s, '계획 만들기').click()
      await fill(t, '매수', { price: entry, qty, when, fee })
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
    }
    await buy('654321', 'KR', 10000, 9000, 10, '2026-12-10T09:30', 100)
    // (12,300 − 10,000) × 10 − 100 = 22,900 = 22.9% of 100,000; 1R = 10,000
    await page.goto(t.url('#/trades'))
    const total = page.locator('.holdings-total')
    await page.clock.runFor(61_000)
    await t.sees('한국 1종목 평가손익', total, '+₩22,900')
    await t.sees('장중 가격은 저장 시각과 함께', total, '12/16 11:30 장중')
    await buy('HOLD', 'US', 100, 95, 4, '2026-12-11T23:40')
    await buy('777777', 'KR', 30000, 27000, 3, '2026-12-10T09:30')
    await page.goto(t.url('#/trades'))
    await page.clock.runFor(61_000)
    // US (110 − 100) × 4 = $40 = ₩56,000 → ₩78,900; R = 2.29 + 40/20 = 4.29
    await t.sees('원화 합계', total, '+₩78,900')
    await t.sees('R 합계', total, '+4.3R')
    await t.sees('시장별 금액', total, 'KR +₩22,900 · US +$40.00')
    await t.sees('환산 안 된 종목은 합계에서 뺌', total, '1종목 제외')
    const row = (name) => page.locator('.trade-row', { hasText: name })
    await t.sees('US 행 금액', row('HOLD'), '+$40.00')
    await t.sees('US 행 현재가', row('HOLD'), '$110.00 (+10.00%)')
    await t.sees('US 행 R', row('HOLD'), '+2.0R')
    await t.sees('손절 도달 시 결과', row('HOLD'), '95 (−1.0R)')
    await t.sees('주식 수가 다르면 숫자 대신 안내', row('777777'), '주식 수 환산 필요')
    await t.shot('list')
    const asked = server.quotes.length
    t.eq('종목마다 한 번만 물음', [...server.quotes].sort().join(' '), 'KR:654321 KR:777777 US:HOLD')
    await page.reload()
    await t.sees('새로고침 뒤에도 표시', total, '+₩78,900')
    await page.clock.runFor(61_000)
    t.eq('받은 종가가 있으면 다시 묻지 않음', server.quotes.length, asked)
    await btn(total, '시세 갱신').click()
    await t.until('누르면 모두 다시 받음', async () => server.quotes.length === asked + 3)
    await row('HOLD').click()
    const head = page.locator('.trade-head')
    await t.sees('상세 평가손익', head, '+$40.00')
    await t.sees('상세 기준일', head, '12/15 종가')
    await t.shot('detail')
    await page.goto(t.url('#/calendar'))
    const line = page.locator('.holdings-line')
    await t.sees('캘린더 한 줄', line, '보유 3종목 평가손익')
    await t.sees('캘린더 금액', line, '+₩78,900')
    await btn(page.getByRole('group', { name: '단위' }), 'R').click()
    await t.sees('단위를 따라감', line, '+4.29R') // the calendar writes R with two decimals
    await btn(page.getByRole('group', { name: '시장' }), 'US').click()
    await t.sees('시장 필터를 따라감', line, '보유 1종목')
    t.eq('실현 손익에는 섞이지 않음', /2\.0|4\.3/.test(await page.locator('.story-total').innerText()), false)
    await t.shot('calendar')
    await phone(t, 'calendar')
    await page.goto(t.url('#/trades'))
    await phone(t, 'list')
  },

  async market(t) {
    const { page } = t
    // Made-up verdicts in the shape the market server answers. First an old one (AI scores), then the coded one.
    const cb = (session, g, risk, max) => ({ session, base_grade: g, risk_per_trade_pct: risk, max_new_trades: max, daily_stop_count: { limit: 1 }, daily_loss_pct: { limit: 0.5 }, weekly_loss_pct: { limit: 1.5 } })
    const assets = [
      { name: '채권', score: 0.4, state: '보통', items: [{ name: '10년물 금리 수준', state: '주의', value: '5.06%', line: '4.5% 아래 우호, 5% 이상 주의' }, { name: '하이일드 스프레드', state: '우호', value: '3.56%p', line: '4%p 아래 우호, 4~8 주의, 8 이상 위험' }, { name: '채권 변동성(MOVE)', state: '보통', value: '89', line: '80 아래 우호, 80~120 보통, 120 이상 위험' }] },
      { name: '환율', score: -1, state: '주의', items: [{ name: '달러인덱스', state: '주의', value: '107.0 (200일선 위, 한 달 +2.5%)', line: '200일선 위(강달러)면 주의, 한 달 상승이 평소 폭의 2배를 넘으면 위험' }] },
      { name: '유가·원자재', score: 1, state: '우호', items: [{ name: '브렌트유', state: '우호', value: '$87.0 (한 달 −9.0%, 1년 +41%)', line: '100달러 이상 주의, 한 달 ±30%나 1년 2배면 위험' }] },
      { name: '가상화폐', score: -1.5, state: '위험', items: [{ name: '비트코인 추세', state: '위험', value: '$48,000 (200일선 아래, 한 달 −21.0%)', line: '200일선 위 우호, 아래 주의, 아래에서 한 달 20% 이상 떨어지면 위험' }] },
    ]
    const rule = (grade, odds, base, power, more = {}) => ({ asof: '2026-12-15', grade, since: '2026-12-01', next_up: '총점 0.5 이상이 이틀 연속이면 선별', next_down: '총점이 -0.7 아래로 내려가면 바로 관망', odds_pct: odds, base_pct: base, power, assets, ...more })
    const layers = [
      { layer: 'L1', score: -0.7, used: true, weight: 30, line: '종가가 200일선 위면 +', evidence: '종가가 200일선 아래', note: 'AI가 쓴 추세 해설' },
      { layer: 'L2', score: null, used: false, evidence: '50일선 위 52%' },
      { layer: 'L3', score: 1, used: true, evidence: '20일 변동성 연 15%', note: null },
      { layer: 'L6', score: -0.1, used: true, weight: 25, line: '네 묶음의 평균', evidence: '채권 보통, 환율 주의', note: null },
    ]
    const market = (id, grade, r) => ({ id, grade, total_score: -0.2, headline: `${grade} 12/01부터`, layers, options_read: '감마 플립 위', rule: r, overrides: [], adjustment: null, key_levels: [], divergences: [] })
    const dash = (judged, markets) => ({ judged_at: judged, commentary_at: '2026-12-14T21:00', markets, circuit_breaker: { KR: cb('KR', '방어', 0.25, 1), US: cb('US', '관망', 0, 0) }, trade_rules: { allowed_setups: [], forbidden: [] }, events: [] })
    const old = dash('2026-12-14T21:00', [{ ...market('KOSPI', '선별', undefined), layers: [{ layer: 'L1', score: 1, evidence: '옛 판정', confidence: '중' }] }])
    const fresh = dash('2026-12-16T07:10', [market('SPX', '관망', rule('관망', 27, 14, '높음')), market('KOSPI', '방어', rule('방어', 19, 20, '보통')), market('KOSDAQ', '방어', rule('방어', 32, 34, '낮음'))])
    let latest = old
    const calls = []
    await page.route('https://script.google.com/macros/s/MARKET/exec', async (route) => {
      const q = JSON.parse(route.request().postData())
      calls.push(q.action)
      const can_rule = latest === fresh
      const all = { ok: true, can_rule, latest: { dashboard: latest, briefing: '브리핑' }, status: { state: 'done' }, account: {}, options: {} }
      const body = q.action === 'status' ? { ok: true, can_rule, status: { state: 'done' }, latest_at: latest.judged_at, account: {}, options: {} } : q.action === 'rule' ? { ...all, result: { updated: false, reason: '새 종가 없음' } } : all
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
    })
    await page.goto(t.url('#/calendar'))
    await page.evaluate(() => localStorage.setItem('mcd.cfg', JSON.stringify({ url: 'https://script.google.com/macros/s/MARKET/exec', token: 'x' })))
    await page.goto(t.url('#/market'))
    await page.reload()
    const mkt = (name) => page.locator('.mcd-mkt', { hasText: name })
    await t.sees('옛 서버 판정도 그대로 보임', mkt('코스피'), '선별')
    t.eq('옛 서버에는 등급만 갱신 단추 없음', await btn(page, '등급만 갱신').count(), 0)
    t.eq('옛 서버에는 다른 자산 칸 없음', await page.locator('.mcd-assets').count(), 0)
    latest = fresh
    await page.reload()
    await t.sees('새 판정을 받아 옴', mkt('S&P 500'), '관망')
    await t.sees('해설이 오래됐음을 알림', page.locator('.mcd'), '12/14 21:00 판정 때 쓴 것')
    await mkt('S&P 500').getByRole('button').click()
    await t.sees('과거 비율', mkt('S&P 500'), '관망이던 날의 27%가 20거래일 안에 5% 넘게 빠졌습니다 (평소 14%)')
    await t.sees('다음 등급 조건', mkt('S&P 500'), '이틀 연속이면 선별')
    await t.sees('AI 해설은 따로', mkt('S&P 500'), 'AI가 쓴 추세 해설')
    await t.sees('점수에 안 쓰는 층', mkt('S&P 500'), '참고 (점수에 넣지 않음)')
    t.eq('막대는 점수 층만', await mkt('S&P 500').locator('.mcd-bar').count(), 3)
    await t.sees('층마다 비중과 기준', mkt('S&P 500'), '기준 (비중 25%) 네 묶음의 평균')
    const panel = page.getByRole('region', { name: '다른 자산' })
    await t.sees('다른 자산 요약', panel, '위험 1 · 주의 2')
    await t.sees('채권 값', panel, '5.06%')
    await t.sees('채권 기준선', panel, '5% 이상 주의')
    await t.sees('가상화폐', panel, '한 달 20% 이상 떨어지면 위험')
    await mkt('코스닥').getByRole('button').click()
    await t.sees('구분력이 낮은 시장 안내', mkt('코스닥'), '참고만 하세요')
    await t.shot('verdict')
    await btn(page, '등급만 갱신').click()
    await t.sees('새 종가가 없으면 그렇게 말함', page.getByRole('status'), '바뀐 것이 없습니다 (새 종가 없음)')
    t.eq('AI 판정은 부르지 않음', calls.includes('run'), false)
    await phone(t, 'verdict')
  },

  async analysis(t) {
    const { page } = t
    const q = quarter(t.seed)
    await restoreSeed(t, t.seedFile)
    await t.sees('복원 완료', page.getByRole('status').filter({ hasText: '복원했습니다' }), '복원했습니다')
    await page.goto(t.url('#/analysis'))
    await btn(page.getByRole('group', { name: '기간' }), '분기').click()
    const r1 = (n) => `${Math.abs(n) < 0.05 ? '' : n > 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}R`
    await t.sees(`4분기 청산 ${q.n}건`, page.locator('.page-kicker'), `2026년 4분기, 청산 ${q.n}건`)
    await t.sees('큰 숫자 = 시드에서 따로 계산한 R 합계', page.locator('.story-figure'), r1(q.win + q.loss))
    await t.sees('이긴 합계', page.locator('.side-win'), r1(q.win))
    await t.sees('진 합계', page.locator('.side-loss'), r1(q.loss))
    for (const [setup, want] of q.setups) await t.sees(`${setup} 합계`, page.locator('.strip-row', { hasText: setup }).locator('.strip-total'), r1(want.sum))
    t.eq('점 개수 = 트레이드 수', await page.locator('.strip-plot circle:not(.strip-ring)').count(), q.n)
    await page.getByRole('button', { name: /^EP .*트레이드 보기$/ }).click()
    await t.sees('셋업 이름을 누르면 목록', page.getByRole('dialog').getByRole('heading').first(), `EP · ${q.setups.get('EP').n}건`)
    await page.keyboard.press('Escape')
    await t.sees('크게 잃은 트레이드 건수', page.locator('.callout'), `1.1R 넘게 잃은 트레이드 ${q.big}건`)
    for (const tab of ['진입 근거', '시장', '요일', '보유기간', '국면']) {
      await btn(page.getByRole('group', { name: '분해 기준' }), tab).click()
      t.eq(`${tab} 분해에 점 표시`, (await page.locator('.strip-plot circle').count()) >= q.n, true)
    }
    await t.shot('r')
    await btn(page.getByRole('group', { name: '단위' }), '원화 환산').click()
    await t.sees('원화 단위', page.locator('.story-figure'), '만원')
    await t.shot('krw')
    await btn(page.getByRole('group', { name: '기간' }), '일').click()
    await btn(page, '이전 기간').click()
    await t.sees('청산 없는 날 안내', page.locator('.analysis'), '조건에 맞는 청산 트레이드가 없습니다')
  },

  async backup(t) {
    const { page } = t
    await page.goto(t.url('#/settings'))
    const bad = join(RUN, 'not-a-backup.json')
    writeFileSync(bad, '{"hello":1}')
    await page.locator('input[type=file][accept*="json"]').setInputFiles(bad)
    await t.until('엉뚱한 파일 거부', () => page.locator('.notice-bad').first().isVisible())
    await restoreSeed(t, t.seedFile)
    await t.sees('복원 완료', page.getByRole('status').filter({ hasText: '복원했습니다' }), '복원했습니다')
    const [dl] = await Promise.all([page.waitForEvent('download'), btn(page, '전체 내보내기 (JSON)').click()])
    const out = join(RUN, 'export.json')
    await dl.saveAs(out)
    const got = JSON.parse(readFileSync(out, 'utf8')).data
    const strip = (rows) => JSON.stringify([...rows].map(({ id, position_id, price, qty, side, ts, ticker, status, original_stop, grade }) => ({ id, position_id, price, qty, side, ts, ticker, status, original_stop, grade })).sort((a, b) => (a.id < b.id ? -1 : 1)))
    for (const e of ['Positions', 'Fills', 'Plans', 'Reviews']) t.eq(`내보낸 ${e} = 복원한 ${e} (${t.seed[e].length}건)`, strip(got[e]) === strip(t.seed[e]), true)
  },

  async layout(t) {
    const { page } = t
    await restoreSeed(t, t.seedFile)
    await t.sees('복원 완료', page.getByRole('status').filter({ hasText: '복원했습니다' }), '복원했습니다')
    const small = []
    for (const [w, h] of [[390, 844], [1280, 800]]) {
      await page.setViewportSize({ width: w, height: h })
      for (const r of ['calendar', 'market', 'trades', 'calculator', 'analysis', 'notes', 'settings', `trades/${t.seed.Positions.at(-1).id}`]) {
        await page.goto(t.url(`#/${r}`))
        await page.waitForFunction(() => document.querySelector('.main')?.textContent.length > 30 && ![...document.querySelectorAll('.main > .empty')].some((e) => e.textContent.includes('불러오는 중')))
        await page.waitForTimeout(250)
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        t.eq(`${w}px ${r.split('/')[0]}${r.includes('/') ? ' 상세' : ''} 가로 넘침 없음`, over <= 0, true)
        if (w === 390) {
          small.push(...(await page.evaluate((route) => [...document.querySelectorAll('button, select, input:not([type=checkbox]):not([type=file]), .tab-item, .icon-btn')]
            .map((e) => ({ route, e, b: e.getBoundingClientRect() }))
            .filter(({ b }) => b.width > 0 && b.height > 0 && b.height < 43.5)
            .map(({ e, b }) => ({ route, height: Math.round(b.height), cls: e.className || e.tagName, text: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 24) })), r.split('/')[0])))
        }
        await t.shot(`${w}-${r.split('/').length > 1 ? 'trade-detail' : r}`)
      }
    }
    writeFileSync(join(RUN, 'small-targets.json'), JSON.stringify(small, null, 1))
    t.note(`44px보다 낮은 터치 영역 후보 ${small.length}개 (small-targets.json, 판정 아님)`)
  },
}

/** Independent of src/: moving-average cost by hand from the raw seed fills (seed fees are 0). */
function krMonth(seed, month) {
  let total = 0
  for (const p of seed.Positions.filter((x) => x.market === 'KR')) {
    let held = 0, cost = 0
    for (const f of seed.Fills.filter((x) => x.position_id === p.id).sort((a, b) => (a.ts < b.ts ? -1 : 1))) {
      if (f.side === 'buy') { held += f.qty; cost += f.price * f.qty; continue }
      const avg = cost / held
      const kst = new Date(Date.parse(f.ts) + 9 * 3600e3).toISOString().slice(0, 7)
      if (kst === month) total += (f.price - avg) * f.qty
      held -= f.qty; cost -= avg * f.qty
    }
  }
  return { total }
}

/** Q4 2026 closed trades in R by hand (seed fees are 0): whole-trade result ÷ planned risk, else first entry × stop distance. */
function quarter(seed) {
  const out = { n: 0, win: 0, loss: 0, big: 0, setups: new Map() }
  for (const p of seed.Positions) {
    const fills = seed.Fills.filter((x) => x.position_id === p.id).sort((a, b) => (a.ts < b.ts ? -1 : 1))
    const sum = (side, f) => fills.filter((x) => x.side === side).reduce((s, x) => s + f(x), 0)
    if (sum('buy', (x) => x.qty) !== sum('sell', (x) => x.qty)) continue
    const last = new Date(Date.parse(fills.at(-1).ts) + (p.market === 'KR' ? 9 : -5) * 3600e3).toISOString().slice(0, 10)
    if (last < '2026-10-01' || last > '2026-12-31') continue
    const risk = seed.Plans.find((x) => x.position_id === p.id)?.risk_amount || fills[0].qty * Math.abs(fills[0].price - p.original_stop)
    const r = (sum('sell', (x) => x.qty * x.price) - sum('buy', (x) => x.qty * x.price)) / risk
    out.n++
    if (r > 0) out.win += r
    else out.loss += r
    if (r < -1.1) out.big++
    const s = out.setups.get(p.setup) ?? { sum: 0, n: 0 }
    out.setups.set(p.setup, { sum: s.sum + r, n: s.n + 1 })
  }
  return out
}

// ---------- runner ----------
const names = wanted.length === 0 || wanted[0] === 'all' ? Object.keys(JOURNEYS) : wanted
const unknown = names.filter((n) => n !== 'doctor' && !JOURNEYS[n])
if (unknown.length) {
  console.error(`모르는 이름: ${unknown.join(', ')}. 가능: doctor, all, ${Object.keys(JOURNEYS).join(', ')}`)
  process.exit(2)
}
const { chromium } = loadPlaywright()
if (!existsSync(join(ROOT, 'node_modules'))) { console.error('먼저 npm ci'); process.exit(2) }
mkdirSync(RUN, { recursive: true })
if (!noBuild) {
  const b = spawnSync('npm run build', { cwd: ROOT, shell: true, encoding: 'utf8' })
  if (b.status) { console.error(b.stdout + b.stderr); process.exit(2) }
}
const vite = await import(pathToFileURL(join(ROOT, 'node_modules/vite/dist/node/index.js')))
const server = await vite.preview({ root: ROOT, logLevel: 'error', preview: { host: '127.0.0.1', port: 0 } })
const base = `http://127.0.0.1:${server.httpServer.address().port}/Trading-Journal/`
const seedRun = spawnSync(process.execPath, ['--no-warnings', 'scripts/seed.ts', '150', NOW.slice(0, 10)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 })
const seedFile = join(RUN, 'seed.json')
writeFileSync(seedFile, seedRun.stdout)
const seed = JSON.parse(seedRun.stdout).data
const browser = await chromium.launch()
const report = []

for (const name of names) {
  const ctx = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', acceptDownloads: true })
  const checks = [], errors = [], blocked = new Set()
  await ctx.route((u) => u.hostname !== '127.0.0.1', (r) => { blocked.add(new URL(r.request().url()).hostname); return r.abort() })
  await ctx.tracing.start({ screenshots: true, snapshots: true })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  await page.clock.install({ time: new Date(NOW) })
  page.on('dialog', (d) => d.accept())
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(m.text()) && errors.push(m.text()))
  const add = (what, ok, detail = '') => { checks.push({ what, ok, detail }); console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` — ${detail}`}`) }
  const t = {
    page, seed, seedFile,
    url: (hash) => base + hash,
    eq: (what, got, want) => add(what, got === want, `기대 ${want}, 실제 ${got}`),
    note: (s) => console.log(`  note ${s}`),
    shot: (s) => page.screenshot({ path: join(RUN, `${name}-${s}.png`) }),
    async sees(what, loc, text) {
      try { await loc.filter({ hasText: text }).first().waitFor({ timeout: 6000 }); add(what, true) }
      catch { add(what, false, `"${text}" 없음. 화면: ${(await loc.first().innerText({ timeout: 500 }).catch(() => '(요소 없음)')).replace(/\s+/g, ' ').slice(0, 200)}`) }
    },
    async until(what, fn) {
      const end = Date.now() + 6000
      while (Date.now() < end) { if (await fn().catch(() => false)) return add(what, true); await new Promise((r) => setTimeout(r, 100)) }
      add(what, false, '6초 안에 되지 않음')
    },
  }
  console.log(`\n${name}`)
  try {
    if (name === 'doctor') {
      await page.goto(t.url('#/calendar'))
      await t.until('앱이 쓸 수 있는 상태', () => page.locator('.summary-bar').isVisible())
      t.eq('빈 프로필, 백엔드 미연결', await page.locator('.sync-badge').first().innerText().then((s) => /동기화됨/.test(s)), false)
    } else await JOURNEYS[name](t)
  } catch (e) { add('끝까지 진행', false, String(e).split('\n').slice(0, 3).join(' ')) }
  add('화면 오류 없음', errors.length === 0, errors.join(' | ').slice(0, 400))
  await t.shot('end').catch(() => {})
  await ctx.tracing.stop({ path: join(RUN, `${name}-trace.zip`) })
  await ctx.close()
  report.push({ name, ok: checks.every((c) => c.ok), checks, blocked: [...blocked] })
}
await browser.close()
await server.close()
writeFileSync(join(RUN, 'report.json'), JSON.stringify(report, null, 1))
console.log(`\n${report.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name} (${r.checks.filter((c) => c.ok).length}/${r.checks.length})`).join('\n')}\n증거: ${RUN}`)
process.exit(report.every((r) => r.ok) ? 0 : 1)
