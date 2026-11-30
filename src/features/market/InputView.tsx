import { useEffect, useRef, useState, type DragEvent } from 'react'
import { cleanOptionValue, type McdSessionAccount } from '../../core/marketCondition'
import type { McdAccount, McdOptionValues } from '../../data/marketCondition'

const OPT_MAIN: [string, string, string?][] = [
  ['call_wall', '콜월'],
  ['put_wall', '풋월'],
  ['gamma_flip', '감마 플립'],
  ['net_gex_b', 'Net GEX (B, 음수 가능)', '예: -2.0'],
  ['price', '현재가'],
  ['max_pain', '맥스 페인'],
  ['pc_volume', '풋/콜 (거래량)'],
  ['pc_oi', '풋/콜 (미결제)'],
]
const OPT_MORE: [string, string, string?][] = [
  ['total_volume_m', '옵션 거래량 (M)'],
  ['vol_vs_30d_pct', '30일 평균 대비 %'],
  ['vol_vs_3d_pct', '3일 평균 대비 %'],
  ['vol_vs_7d_pct', '7일 평균 대비 %'],
  ['call_share_volume_pct', '거래량 콜 비중 %'],
  ['call_share_oi_pct', '미결제 콜 비중 %'],
  ['call_share_premium_pct', '프리미엄 콜 비중 %'],
  ['nearest_expiry', '가장 가까운 만기', '11/27'],
]
const OPT_ALL = [...OPT_MAIN, ...OPT_MORE, ['data_updated_at', '세이브티커 갱신 시각', '2026-11-28 03:05'] as [string, string, string]]

export type Ticker = 'SPY' | 'QQQ'
type SessKey = 'kr' | 'us'
type SessForm = { today_pnl_pct: string; week_pnl_pct: string; today_stopouts: number; today_new_trades: number }

const str = (v: unknown) => (v === null || v === undefined || v === 0 || v === '0' ? '' : String(v))
const sessForm = (a?: McdSessionAccount): SessForm => ({
  today_pnl_pct: str(a?.today_pnl_pct),
  week_pnl_pct: str(a?.week_pnl_pct),
  today_stopouts: Number(a?.today_stopouts) || 0,
  today_new_trades: Number(a?.today_new_trades) || 0,
})

interface Props {
  account: McdAccount | null
  options: Record<string, McdOptionValues>
  ticker: Ticker
  onTicker: (t: Ticker) => void
  /** 스크린샷에서 읽어 온 값과 읽은 순번 (화면에 채우기만 하고 저장은 사용자가 한다). */
  read: { seq: number; values: McdOptionValues } | null
  busy: boolean
  onSaveAccount: (patch: McdAccount) => void
  onSaveOptions: (ticker: Ticker, values: Record<string, string>) => void
  onShot: (file: File) => void
}

export function InputView({ account, options, ticker, onTicker, read, busy, onSaveAccount, onSaveOptions, onShot }: Props) {
  // 서버 값이 바뀌면 key가 바뀌어 폼을 새 값으로 다시 연다 (props를 effect로 state에 복사하지 않기).
  return (
    <div className="stack">
      <AccountCard key={JSON.stringify(account ?? {})} account={account} busy={busy} onSave={onSaveAccount} />
      <OptionsCard
        key={`${ticker}|${read?.seq ?? 0}|${JSON.stringify(options[ticker] ?? {})}`}
        ticker={ticker}
        onTicker={onTicker}
        saved={options[ticker]}
        read={read?.values ?? null}
        busy={busy}
        onSave={onSaveOptions}
        onShot={onShot}
      />
    </div>
  )
}

function AccountCard({ account, busy, onSave }: { account: McdAccount | null; busy: boolean; onSave: (p: McdAccount) => void }) {
  const [equity, setEquity] = useState(() => str(account?.equity))
  const [peak, setPeak] = useState(() => str(account?.peak_equity))
  const [sess, setSess] = useState<Record<SessKey, SessForm>>(() => ({ kr: sessForm(account?.kr), us: sessForm(account?.us) }))
  const setS = (s: SessKey, k: keyof SessForm, v: string | number) => setSess((p) => ({ ...p, [s]: { ...p[s], [k]: v } }))
  const save = () =>
    onSave({
      equity: equity.replace(/,/g, ''),
      peak_equity: peak.replace(/,/g, ''),
      kr: { ...sess.kr, today_pnl_pct: sess.kr.today_pnl_pct || 0, week_pnl_pct: sess.kr.week_pnl_pct || 0 },
      us: { ...sess.us, today_pnl_pct: sess.us.today_pnl_pct || 0, week_pnl_pct: sess.us.week_pnl_pct || 0 },
    })
  return (
    <section className="card stack" aria-labelledby="mcd-acct">
      <div>
        <h2 id="mcd-acct" className="section-title">
          계좌 상태
        </h2>
        <p className="help">서킷브레이커 판정에 쓰입니다. 당일 값은 날짜가 바뀌면, 주간 값은 주가 바뀌면 자동으로 0이 됩니다. 손실은 음수로 적어요.</p>
      </div>
      <div className="field-pair">
        <label className="field">
          <span className="field-label">계좌 평가금액 (₩)</span>
          <input className="input num" inputMode="decimal" placeholder="예: 52000000" value={equity} onChange={(e) => setEquity(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">계좌 최고점 (₩)</span>
          <input className="input num" inputMode="decimal" placeholder="예: 56000000" value={peak} onChange={(e) => setPeak(e.target.value)} />
        </label>
      </div>
      {account?.drawdown_from_peak_pct !== null && account?.drawdown_from_peak_pct !== undefined && (
        <p className="help">
          고점 대비 <span className="num">{account.drawdown_from_peak_pct}%</span>
        </p>
      )}
      {(['kr', 'us'] as SessKey[]).map((s) => (
        <fieldset key={s} className="mcd-fieldset stack-tight">
          <legend className="field-label">{s === 'kr' ? '한국장' : '미국장'}</legend>
          <div className="field-pair">
            <label className="field">
              <span className="field-label">당일 손익 %</span>
              <input className="input num" inputMode="decimal" value={sess[s].today_pnl_pct} onChange={(e) => setS(s, 'today_pnl_pct', e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">주간 손익 %</span>
              <input className="input num" inputMode="decimal" value={sess[s].week_pnl_pct} onChange={(e) => setS(s, 'week_pnl_pct', e.target.value)} />
            </label>
            <Stepper label="당일 손절 횟수" value={sess[s].today_stopouts} onChange={(v) => setS(s, 'today_stopouts', v)} />
            <Stepper label="당일 신규 진입" value={sess[s].today_new_trades} onChange={(v) => setS(s, 'today_new_trades', v)} />
          </div>
        </fieldset>
      ))}
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
          계좌 상태 저장
        </button>
      </div>
    </section>
  )
}

interface OptionsProps {
  ticker: Ticker
  onTicker: (t: Ticker) => void
  saved?: McdOptionValues
  read: McdOptionValues | null
  busy: boolean
  onSave: (ticker: Ticker, values: Record<string, string>) => void
  onShot: (file: File) => void
}

const toForm = (r: McdOptionValues | undefined | null) =>
  Object.fromEntries(OPT_ALL.map(([k]) => [k, r?.[k] === null || r?.[k] === undefined ? '' : String(r[k])]))

function OptionsCard({ ticker, onTicker, saved, read, busy, onSave, onShot }: OptionsProps) {
  const [vals, setVals] = useState<Record<string, string>>(() => toForm(read ?? saved))
  const [drag, setDrag] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const ref = useRef<HTMLElement>(null)
  const note = read
    ? '읽은 값이에요. 화면과 같은지 확인하고 저장하세요.'
    : saved?.entered_at
      ? `마지막 저장 ${String(saved.entered_at).replace('T', ' ')}${saved.data_updated_at ? `, 세이브티커 갱신 ${saved.data_updated_at}` : ''}`
      : '아직 저장한 값이 없어요.'

  // 읽은 값으로 새로 열렸을 때 이 카드로 스크롤 (DOM만 만지는 외부 동기화).
  useEffect(() => {
    if (read) ref.current?.scrollIntoView({ behavior: 'smooth' })
  }, [read])

  const save = () => onSave(ticker, Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, cleanOptionValue(k, v)])))
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDrag(false)
    const f = e.dataTransfer.files?.[0]
    if (f) onShot(f)
  }
  const optField = ([k, label, ph]: [string, string, string?]) => (
    <label className="field" key={k}>
      <span className="field-label">{label}</span>
      <input
        className="input num"
        inputMode={k === 'nearest_expiry' || k === 'data_updated_at' ? 'text' : 'decimal'}
        placeholder={ph}
        value={vals[k] ?? ''}
        onChange={(e) => setVals((p) => ({ ...p, [k]: e.target.value }))}
      />
    </label>
  )

  return (
    <section className="card stack" ref={ref} aria-labelledby="mcd-opt-title">
      <div>
        <h2 id="mcd-opt-title" className="section-title">
          미국 옵션 (세이브티커)
        </h2>
        <p className="help">세이브티커 옵션 화면 값을 넣으면 자동 계산값 대신 이 값으로 판정합니다. 하루 한 번, 미국장 판정 전에 넣으면 충분해요.</p>
      </div>
      <div className="seg" role="group" aria-label="옵션 종목">
        {(['SPY', 'QQQ'] as Ticker[]).map((t) => (
          <button key={t} type="button" aria-pressed={ticker === t} onClick={() => onTicker(t)}>
            {t}
          </button>
        ))}
      </div>
      <p className="help">{note}</p>
      <div
        className={`mcd-paste${drag ? ' drag' : ''}`}
        tabIndex={0}
        role="button"
        aria-label="캡처 이미지 붙여넣기"
        onDragEnter={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
      >
        <strong>캡처를 붙여넣으세요</strong>
        <span className="help">Win+Shift+S로 캡처한 뒤 이 화면에서 Ctrl+V. 이미지 파일을 끌어다 놓아도 돼요.</span>
      </div>
      <div className="row">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
          파일에서 고르기
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) onShot(f)
          }}
        />
      </div>
      <div className="field-pair">{OPT_MAIN.map(optField)}</div>
      <details className="mcd-details">
        <summary className="help">거래량·비중 (선택)</summary>
        <div className="field-pair mcd-more">{OPT_MORE.map(optField)}</div>
      </details>
      {optField(['data_updated_at', '세이브티커 갱신 시각', '2026-11-28 03:05'])}
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
          {ticker} 옵션 값 저장
        </button>
      </div>
    </section>
  )
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="mcd-stepper">
        <button type="button" className="icon-btn" aria-label={`${label} 줄이기`} onClick={() => onChange(Math.max(0, value - 1))}>
          −
        </button>
        <output className="num" aria-live="polite">
          {value}
        </output>
        <button type="button" className="icon-btn" aria-label={`${label} 늘리기`} onClick={() => onChange(value + 1)}>
          +
        </button>
      </div>
    </div>
  )
}
