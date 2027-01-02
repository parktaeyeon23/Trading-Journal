/**
 * 마켓 컨디션(MCD) 판정 화면에서 쓰는 순수 계산.
 * 판정 자체는 별도 GAS(마켓 컨디션 서버)가 하고, 여기서는 받은 판정과 이 기기에서 바꾼
 * 계좌 입력(손절·진입 횟수, 손익 %)으로 서킷브레이커 상태를 즉시 다시 계산한다.
 * 한도 표는 서버(Core.gs LIMITS)와 같아야 한다.
 */

export type McdGrade = '관망' | '방어' | '선별' | '공격'
export type McdSession = 'KR' | 'US'
export type McdMarketId = 'SPX' | 'NDX' | 'KOSPI' | 'KOSDAQ'

/** 낮은 등급 → 높은 등급. 게이지 순서. */
export const MCD_GRADES: McdGrade[] = ['관망', '방어', '선별', '공격']

/** 등급별 [당일 손절 횟수, 당일 손실 %, 주간 손실 %] 한도. 0은 "신규 진입 없음". */
export const MCD_LIMITS: Record<McdGrade, [number, number, number]> = {
  공격: [3, 3, 6],
  선별: [2, 1.5, 3],
  방어: [1, 0.5, 1.5],
  관망: [0, 0, 0],
}

export const MCD_MARKET_NAMES: Record<McdMarketId, string> = {
  SPX: 'S&P 500',
  NDX: '나스닥 100',
  KOSPI: '코스피',
  KOSDAQ: '코스닥',
}

export const MCD_LAYER_NAMES: Record<string, string> = {
  L1: '추세',
  L2: '시장 폭',
  L3: '옵션·변동성',
  L4: '수급',
  L5: '모멘텀',
  L6: '매크로',
}

export function gradeRank(g: string | null | undefined): number {
  return MCD_GRADES.indexOf(g as McdGrade)
}

/** 07:00–16:59 KST면 한국장, 아니면 미국장을 먼저 보여준다. */
export function defaultSession(now: Date): McdSession {
  const h = (now.getUTCHours() + 9) % 24
  return h >= 7 && h < 17 ? 'KR' : 'US'
}

export function marketSession(id: string): McdSession {
  return id === 'KOSPI' || id === 'KOSDAQ' ? 'KR' : 'US'
}

/** 고른 세션의 지수를 먼저, 그다음 다른 세션. */
export function marketOrder(session: McdSession): McdMarketId[] {
  return session === 'KR' ? ['KOSPI', 'KOSDAQ', 'SPX', 'NDX'] : ['SPX', 'NDX', 'KOSPI', 'KOSDAQ']
}

export interface McdSessionAccount {
  today_stopouts?: number | string
  today_new_trades?: number | string
  today_pnl_pct?: number | string
  week_pnl_pct?: number | string
}

export interface BreakerInput {
  base_grade: McdGrade
  max_new_trades?: number
}

export interface BreakerState {
  triggered: boolean
  reasons: string[]
  tradesLeft: number
  stopsLeft: number
  limits: { stops: number; dayLossPct: number; weekLossPct: number }
}

const n = (v: unknown) => {
  const x = typeof v === 'string' ? Number(v.replace(/,/g, '')) : Number(v)
  return Number.isFinite(x) ? x : 0
}

/** 서버와 같은 규칙으로 서킷브레이커를 계산한다 (Main.gs sessionBreaker와 동일). */
export function breakerState(cb: BreakerInput, acct: McdSessionAccount | null | undefined): BreakerState {
  const L = MCD_LIMITS[cb.base_grade] ?? MCD_LIMITS['관망']
  const a = acct ?? {}
  const stops = n(a.today_stopouts)
  const trades = n(a.today_new_trades)
  const day = n(a.today_pnl_pct)
  const week = n(a.week_pnl_pct)
  const max = n(cb.max_new_trades)
  const reasons: string[] = []
  if (cb.base_grade === '관망') reasons.push('관망 등급: 신규 진입 없음')
  if (L[0] && stops >= L[0]) reasons.push(`당일 손절 ${stops}회 ≥ 한도 ${L[0]}회`)
  if (L[1] && -day >= L[1]) reasons.push(`당일 손실 ${day}% ≤ -${L[1]}%`)
  if (L[2] && -week >= L[2]) reasons.push(`주간 손실 ${week}% ≤ -${L[2]}%`)
  if (max && trades >= max) reasons.push(`신규 진입 ${trades}건 = 한도 ${max}건`)
  return {
    triggered: reasons.length > 0,
    reasons,
    tradesLeft: Math.max(max - trades, 0),
    stopsLeft: Math.max(L[0] - stops, 0),
    limits: { stops: L[0], dayLossPct: L[1], weekLossPct: L[2] },
  }
}

/** 층 점수(−2..+2) 막대: 가운데 0 기준 좌우로 뻗는 폭(%)과 방향. */
export function layerBar(score: unknown): { score: number; side: 'pos' | 'neg' | 'zero'; widthPct: number } {
  const s = Math.max(-2, Math.min(2, n(score)))
  return { score: s, side: s > 0 ? 'pos' : s < 0 ? 'neg' : 'zero', widthPct: (Math.abs(s) / 2) * 50 }
}

/** 'YYYY-MM-DDTHH:mm' (KST, 서버 표기) 입력 후 지난 시간. 72시간 넘으면 지연. */
export function optionAge(enteredAt: string | null | undefined, now: Date): { hours: number; stale: boolean } | null {
  if (!enteredAt) return null
  const t = Date.parse(`${enteredAt.slice(0, 16)}:00+09:00`)
  if (!Number.isFinite(t)) return null
  const hours = (now.getTime() - t) / 3_600_000
  return { hours, stale: hours > 72 }
}

/** 'YYYY-MM-DDTHH:mm' → 'MM/DD HH:mm'. */
export function shortStamp(iso: string | null | undefined): string {
  if (!iso || iso.length < 16) return ''
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)} ${iso.slice(11, 16)}`
}

/** 판정 진행 중인 서버 상태. */
export function isRunning(state: string | null | undefined): boolean {
  return state === 'queued' || state === 'collecting' || state === 'breadth' || state === 'judging'
}

/** 세이브티커 입력 칸 정리: 통화·쉼표·%·공백 제거. 날짜·만기 칸은 그대로 둔다. */
export function cleanOptionValue(name: string, raw: string): string {
  if (name === 'data_updated_at' || name === 'nearest_expiry') return raw.trim()
  return raw.replace(/[$,%\s]/g, '')
}

/** 저장된 판정을 새로 받아야 하는가: 서버의 마지막 판정 시각이 있고, 기기에 저장된 것과 다를 때만. */
export function needsLatest(cachedAt: string | null | undefined, serverAt: string | null | undefined): boolean {
  return !!serverAt && serverAt !== cachedAt
}

/** 서버의 코드 판정 (Code.gs ruleJudge). */
export interface McdRule {
  /** 계산에 쓴 마지막 종가 날짜. */
  asof: string
  grade: McdGrade
  /** 이 등급이 시작된 날. */
  since?: string | null
  next_up?: string | null
  next_down?: string | null
  /** 2013년 이후 같은 등급이던 날, 20거래일 안에 5% 넘게 빠진 비율(%). */
  odds_pct?: number | null
  /** 등급과 상관없는 전체 평균(%). */
  base_pct?: number | null
  /** 등급이 위험을 가른 정도. */
  power?: string | null
  /** 다른 자산 묶음별 상태 (L6의 근거). */
  assets?: McdAssetGroup[] | null
}

export type McdState = '우호' | '보통' | '주의' | '위험'

/** 다른 자산 한 항목: 값, 통상 쓰는 기준선, 그 기준으로 본 상태. */
export interface McdAssetItem {
  name: string
  state: McdState
  value: string
  line: string
}

/** 채권·환율·유가와 원자재·가상화폐 중 한 묶음. 점수는 항목 평균. */
export interface McdAssetGroup {
  name: string
  score: number
  state: McdState
  items: McdAssetItem[]
}

/** 상태별 항목 수: "위험 1 · 주의 4". 둘 다 없으면 빈 문자열. */
export function assetAlerts(groups: McdAssetGroup[]): string {
  const all = groups.flatMap((g) => g.items)
  const n = (s: McdState) => all.filter((x) => x.state === s).length
  return (['위험', '주의'] as const).filter((s) => n(s)).map((s) => `${s} ${n(s)}`).join(' · ')
}

/** 등급을 숫자로 읽는 한 줄. 예측이 아니라 과거 비율이다. */
export function riskText(r: McdRule): string | null {
  if (typeof r.odds_pct !== 'number' || typeof r.base_pct !== 'number') return null
  const weak = r.power === '낮음' ? '. 이 시장은 등급이 위험을 잘 가르지 못했으니 참고만 하세요' : ''
  return `${r.grade}이던 날의 ${r.odds_pct}%가 20거래일 안에 5% 넘게 빠졌습니다 (평소 ${r.base_pct}%)${weak}`
}

/** 해설이 등급보다 오래됐으면 그 시각, 같으면 null. */
export function staleCommentary(d: { judged_at?: string; commentary_at?: string | null } | null | undefined): string | null {
  return d?.commentary_at && d.judged_at && d.commentary_at < d.judged_at ? d.commentary_at : null
}
