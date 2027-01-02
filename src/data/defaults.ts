/**
 * Tags and rules a brand-new account starts with.
 *
 * A device cannot tell on its own whether the account is new, so defaults are
 * placeholders until the first sync: old-dated and not queued for upload.
 * settleDefaults then either uploads them (nothing in the sheet yet) or throws
 * them away (the account has its own tags and rules, with its own edits and
 * deletions).
 */
import type { LocalRepo } from './repo'
import { META_LAST_SERVER_TIME } from './sync'
import type { BaseRow, EntityName, Tag } from './types'

/** Older than any real row, so whatever the sheet has always wins. */
export const SEED_AT = '2026-01-01T00:00:00.000Z'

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

/** Asked in the review only. */
const REVIEW_RULES: { id: string; setup: string; text: string }[] = [
  { id: 'rule-vcp-regime', setup: 'VCP 돌파', text: '추세장 국면에서만 신규 진입' },
  { id: 'rule-pullback-count', setup: 'Pullback', text: '1·2차 눌림만 (3차 눌림 제외)' },
]

/**
 * Entry-timing rules ("매수 직전"). Pullback: Martin Luk. EP: Qullamaggie's entry
 * on Stockbee's episodic pivots. VCP 돌파: Mark Minervini.
 */
export const BUY_RULES: { id: string; setup: string; text: string; must: boolean }[] = [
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

/**
 * 셋업 등급: five boxes per setup, the number ticked is the grade (core/setupGrade.ts).
 * "이름: 기준" — the name is shown in bold. key = ★, what makes it that setup.
 * Breakout and EP: Qullamaggie's published setups, Minervini (contraction), Jeff Sun
 * (distance from the 50-day in ATRs), Stockbee's MAGNA 53 and Marios Stamatoudis (EP).
 * Pullback: Martin Luk.
 */
export const GRADE_RULES: { id: string; setup: string; text: string; key?: boolean }[] = [
  { id: 'grade-pullback-market', setup: 'Pullback', text: '시장: 지수가 20일선 위' },
  { id: 'grade-pullback-leader', setup: 'Pullback', text: '주도주: 주도 테마에서 상대강도 상위' },
  { id: 'grade-pullback-first', setup: 'Pullback', text: '첫 눌림: 상승 뒤 1차, 늦어도 2차', key: true },
  { id: 'grade-pullback-support', setup: 'Pullback', text: '지지 겹침: 9·21·50EMA·AVWAP 중 2개 이상' },
  { id: 'grade-pullback-reward', setup: 'Pullback', text: '손익비: 손절 2.5% 이내, 전고점까지 3R 이상' },
  { id: 'grade-ep-catalyst', setup: 'EP', text: '재료: 예상을 크게 넘은 실적·가이던스·뉴스', key: true },
  { id: 'grade-ep-gap', setup: 'EP', text: '갭: 10% 이상 갭 상승' },
  { id: 'grade-ep-neglect', setup: 'EP', text: '소외: 직전 3–6개월 크게 안 오름' },
  { id: 'grade-ep-growth', setup: 'EP', text: '성장: 이익과 매출이 함께 급증' },
  { id: 'grade-ep-fuel', setup: 'EP', text: '연료: 소형주·높은 공매도·새 테마 중 하나' },
  { id: 'grade-vcp-market', setup: 'VCP 돌파', text: '시장: 지수가 20일선 위' },
  { id: 'grade-vcp-leader', setup: 'VCP 돌파', text: '주도주: 최근 1–3개월 30% 이상 상승' },
  { id: 'grade-vcp-tight', setup: 'VCP 돌파', text: '수축: 저점은 높아지고 폭·거래량은 줄어듦', key: true },
  { id: 'grade-vcp-surf', setup: 'VCP 돌파', text: '이평선: 오르는 10·20일선을 타고 횡보' },
  { id: 'grade-vcp-room', setup: 'VCP 돌파', text: '거리: 50일선에서 4 ATR 이내' },
]

const ROWS: { Tags: { id: string }[]; Rules: { id: string }[] } = {
  Tags: DEFAULT_TAGS,
  Rules: [...REVIEW_RULES, ...[...BUY_RULES, ...GRADE_RULES].map(({ id, setup, text }) => ({ id, setup, text }))].map((r) => ({ ...r, active: true })),
}
const ENTITIES = ['Tags', 'Rules'] as const

/** Fills an empty device so the app is usable before (or without) a backend. A default the user deleted stays deleted. */
export async function ensureDefaults(repo: LocalRepo): Promise<void> {
  // Once synced, the account decides which defaults it still has.
  if (await repo.getMeta(META_LAST_SERVER_TIME)) return
  for (const e of ENTITIES) await repo.seed(e, ROWS[e].map((r) => ({ ...r, created_at: SEED_AT, updated_at: SEED_AT, deleted: false })))
}

/** Never touched by the user: a placeholder, or a default an older version queued on creation. */
const untouched = (r: BaseRow) => r.updated_at === SEED_AT || r.updated_at === r.created_at

/** Runs once per device, with everything the sheet has, before anything is uploaded. */
export async function settleDefaults(repo: LocalRepo, server: Partial<Record<EntityName, BaseRow[]>>): Promise<void> {
  const isNew = ENTITIES.every((e) => !server[e]?.length)
  for (const e of ENTITIES) {
    const there = new Set((server[e] ?? []).map((r) => r.id))
    const drop: string[] = []
    for (const { id } of ROWS[e]) {
      const local = await repo.get(e, id)
      if (!local || !untouched(local)) continue
      if (isNew) {
        if (local.updated_at === SEED_AT) await repo.put(e, { id })
      } else if (local.updated_at === SEED_AT || (there.has(id) && (await repo.hasPending(e, id)))) drop.push(id)
    }
    await repo.discard(e, drop)
  }
}
