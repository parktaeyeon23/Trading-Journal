/**
 * 마켓 컨디션(MCD) 서버 연결. 저널 백엔드와 별개의 GAS 웹앱이다.
 * 불변 규칙의 예외: 마켓 판정은 저널 시트에 저장하지 않고 이 파일에서만 MCD 서버를 부른다.
 * 접속 정보는 이 기기 localStorage `mcd.cfg`에만 둔다 (옛 MKT_Condition 페이지와 같은 키·같은 출처라 그대로 이어진다).
 */
import type { McdGrade, McdMarketId, McdRule, McdSessionAccount } from '../core/marketCondition'

export const MCD_DEFAULT_URL =
  'https://script.google.com/macros/s/AKfycbwMqXRWH8wnAU1M_sUIqIs_AxrWawkf3rYKccX00UdaTO1M-Tb1jlmQB_fLx4Q_NIdw/exec'
const URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/

export interface McdConfig {
  url: string
  token: string
}

function readLocal<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(`mcd.${key}`)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}
function writeLocal(key: string, v: unknown) {
  try {
    localStorage.setItem(`mcd.${key}`, JSON.stringify(v))
  } catch {
    /* 저장 공간이 막힌 브라우저: 이번 세션만 쓴다 */
  }
}

export function isMcdUrl(u: string): boolean {
  return URL_RE.test(u.replace(/\s+/g, ''))
}

/** 주소가 비었거나 잘못돼 있으면 기본 서버 주소를 쓴다. */
export function readMcdConfig(): McdConfig {
  const c = readLocal<Partial<McdConfig>>('cfg') ?? {}
  const u = String(c.url ?? '').replace(/\s+/g, '')
  return { url: isMcdUrl(u) ? u : MCD_DEFAULT_URL, token: String(c.token ?? '').trim() }
}

export function saveMcdConfig(c: McdConfig) {
  writeLocal('cfg', { url: c.url.replace(/\s+/g, ''), token: c.token.trim() })
  window.dispatchEvent(new Event('mcd-config'))
}

/** 마지막으로 받은 판정 전체. 새 판정이 나오기 전까지는 이걸 그대로 보여준다. */
export const readCachedLatest = () => readLocal<McdLatest>('latest')
export function saveCachedLatest(j: McdLatest) {
  const { latest, account, options, status } = j
  writeLocal('latest', { latest, account, options, status })
}
/** 판정 시각 (서버 state.updated와 같은 값). 비교용. */
export const judgedAt = (j: McdLatest | null | undefined) => j?.latest?.dashboard?.judged_at ?? null

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}
export const readChat = () => readLocal<ChatMessage[]>('chat') ?? []
export const saveChat = (m: ChatMessage[]) => writeLocal('chat', m.slice(-20))

// ---- 서버 응답 (필요한 필드만)

export interface McdBreaker {
  base_grade: McdGrade
  max_new_trades: number
  risk_per_trade_pct: number
  daily_stop_count: { limit: number; used?: number }
  daily_loss_pct: { limit: number }
  weekly_loss_pct: { limit: number }
  triggered?: boolean
  reason?: string | null
}

export interface McdLayer {
  layer: string
  /** null = 점수에 넣지 않는 참고 층 (코드 판정 서버부터). */
  score: number | null
  evidence?: string
  /** AI가 덧붙인 해설. 코드가 점수를 매긴 층에만 따로 온다. */
  note?: string | null
  /** 이 층의 비중(%)과 점수 기준. 코드가 점수를 매긴 층에만 온다. */
  weight?: number
  line?: string
  confidence?: string | null
}

export interface McdVolume {
  last_vs_50d_avg?: number
  last_day?: { chg_pct: number }
  avg5_vs_50d_avg?: number
  up_down_volume_ratio_50d?: number
  accumulation_days_25d?: number
  distribution_days_25d?: number
  breadth_ud_1d?: number | null
  breadth_ud_10d?: number | null
  obv?: { above_ema20: boolean; slope_10d: string; divergence_20d?: string | null }
  turnover?: { avg20: number; avg20_vs_avg60: number }
  anchored_vwap?: Record<string, { vwap: number; dist_pct: number; anchor: string } | undefined>
}

export interface McdMarket {
  id: McdMarketId
  grade: McdGrade
  total_score: number
  headline?: string
  layers?: McdLayer[]
  adjustment?: string | null
  /** 지수 종가로 계산한 코드 판정. 옛 서버의 판정에는 없다. */
  rule?: McdRule | null
  options_read?: string
  volume?: McdVolume
  key_levels?: { price: number; type: string; meaning: string }[]
  divergences?: { indicator: string; timeframe?: string; type: string; status: string }[]
  invalidation?: string
  overrides?: string[]
}

export interface McdDashboard {
  judged_at?: string
  /** AI 해설(옵션·일정·브리핑)을 쓴 시각. 등급만 새로 계산한 날에는 judged_at보다 앞선다. */
  commentary_at?: string | null
  markets?: McdMarket[]
  circuit_breaker?: Partial<Record<'KR' | 'US', McdBreaker>>
  account?: { drawdown_from_peak_pct?: number; grade_cap_from_drawdown?: string; weekly_grade_cap?: string }
  trade_rules?: { allowed_setups?: string[]; forbidden?: string[] }
  cross_market?: string
  events?: { date: string; name: string; impact?: string }[]
  missing_data?: { item: string; why?: string }[]
  web_filled?: { item: string; value: string; source: string; date?: string }[]
  collection_errors?: { item: string; error: string }[]
}

export interface McdAccount {
  equity?: number | string
  peak_equity?: number | string
  drawdown_from_peak_pct?: number | null
  kr?: McdSessionAccount
  us?: McdSessionAccount
}

export type McdOptionValues = Record<string, string | number | null | undefined> & { entered_at?: string; data_updated_at?: string; ticker?: string }

export interface McdStatus {
  state?: string
  step?: string
  error?: string
  at?: string
}

export interface McdLatest {
  /** 등급만 다시 계산하는 'rule' 호출을 아는 서버. 옛 서버에는 없다. */
  can_rule?: boolean
  latest?: { dashboard?: McdDashboard; briefing?: string } | null
  account?: McdAccount
  options?: Record<string, McdOptionValues>
  status?: McdStatus
}

/** 'status' 응답: 가벼운 확인용. latest_at이 저장된 판정 시각과 다를 때만 'latest'를 받는다. */
export interface McdStatusResponse {
  can_rule?: boolean
  status?: McdStatus
  latest_at?: string | null
  account?: McdAccount
  options?: Record<string, McdOptionValues>
}

/** MCD 서버 호출. 실패는 화면에 그대로 보여줄 한국어 메시지로 던진다. */
export async function mcdCall<T = Record<string, unknown>>(action: string, extra?: Record<string, unknown>): Promise<T> {
  const c = readMcdConfig()
  if (!c.token) throw new Error('설정 → 마켓 컨디션 연결에서 비밀번호를 먼저 넣어주세요')
  let res: Response
  try {
    res = await fetch(c.url, {
      method: 'POST',
      body: JSON.stringify({ action, token: c.token, ...extra }),
      credentials: 'omit',
      redirect: 'follow',
    })
  } catch (e) {
    throw new Error(`마켓 컨디션 서버에 연결하지 못했습니다 (${(e as Error).message}). 인터넷 연결이나 광고 차단 기능을 확인해 주세요`)
  }
  const text = await res.text()
  let j: { ok?: boolean; error?: string } & Record<string, unknown>
  try {
    j = JSON.parse(text)
  } catch {
    throw new Error(`서버 응답을 읽지 못했습니다: ${text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 120)}`)
  }
  if (!j.ok) throw new Error(j.error === 'unauthorized' ? '마켓 컨디션 비밀번호가 맞지 않습니다' : String(j.error ?? '알 수 없는 오류'))
  return j as T
}

/** 화면 캡처를 긴 변 1600px 이하 JPEG(base64)로 줄인다 (전송량·이미지 토큰 절약). */
export function shrinkImage(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * k)
      c.height = Math.round(img.height * k)
      c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(url)
      resolve(c.toDataURL('image/jpeg', 0.9).split(',')[1])
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('이미지를 열 수 없습니다'))
    }
    img.src = url
  })
}
