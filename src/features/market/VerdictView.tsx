import { useState, type CSSProperties } from 'react'
import {
  MCD_GRADES,
  MCD_LAYER_NAMES,
  MCD_MARKET_NAMES,
  assetAlerts,
  breakerState,
  gradeRank,
  layerBar,
  marketOrder,
  marketSession,
  optionAge,
  riskText,
  shortStamp,
  staleCommentary,
  type McdAssetGroup,
  type McdGrade,
  type McdSession,
  type McdState,
} from '../../core/marketCondition'
import type { McdAccount, McdDashboard, McdMarket, McdOptionValues, McdVolume } from '../../data/marketCondition'
import { MiniMarkdown } from './MiniMarkdown'

const GRADE_VAR: Record<McdGrade, string> = {
  공격: 'var(--grade-attack)',
  선별: 'var(--grade-select)',
  방어: 'var(--grade-defend)',
  관망: 'var(--grade-wait)',
}
/** 코드가 점수를 매기는 범위만 이름으로 쓴다 (옵션·수급은 해설로만 붙는다). */
const RULE_LAYER_NAMES: Record<string, string> = { L3: '변동성', L4: '거래량', L6: '다른 자산' }
const gradeStyle = (g: string): CSSProperties => ({ ['--gc' as string]: GRADE_VAR[g as McdGrade] ?? 'var(--grade-wait)' })

const fmt = (v: unknown, d = 2) => {
  const x = Number(v)
  return v === null || v === undefined || v === '' || !Number.isFinite(x) ? '–' : x.toLocaleString('ko-KR', { maximumFractionDigits: d })
}
const signed = (v: number, d = 2) => `${v > 0 ? '+' : ''}${fmt(v, d)}`

interface Props {
  dash: McdDashboard
  briefing: string
  session: McdSession
  account: McdAccount | null
  options: Record<string, McdOptionValues>
  onSession: (s: McdSession) => void
  onQuick: (field: 'today_new_trades' | 'today_stopouts') => void
  busy: boolean
}

export function VerdictView({ dash, briefing, session, account, options, onSession, onQuick, busy }: Props) {
  const acct = account?.[session === 'KR' ? 'kr' : 'us'] ?? {}
  const stale = staleCommentary(dash)
  const assets = dash.markets?.find((m) => marketSession(m.id) === session && m.rule?.assets?.length)?.rule?.assets
  return (
    <div className="stack">
      <div className="seg" role="group" aria-label="세션">
        {(['KR', 'US'] as McdSession[]).map((s) => (
          <button key={s} type="button" aria-pressed={session === s} onClick={() => onSession(s)}>
            {s === 'KR' ? '한국장' : '미국장'}
          </button>
        ))}
      </div>

      <VerdictCard dash={dash} session={session} acct={acct} />

      <div className="row mcd-quick">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => onQuick('today_new_trades')}>
          진입 기록 <span className="num">{Number(acct.today_new_trades) || 0}</span>
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => onQuick('today_stopouts')}>
          손절 기록 <span className="num">{Number(acct.today_stopouts) || 0}</span>
        </button>
      </div>

      <section aria-labelledby="mcd-markets">
        <h2 id="mcd-markets" className="section-title mcd-h">
          시장별 판정
        </h2>
        <div className="card mcd-list">
          {(dash.markets ?? [])
            .slice()
            .sort((a, b) => marketOrder(session).indexOf(a.id) - marketOrder(session).indexOf(b.id))
            .map((m) => (
              <MarketRow key={m.id} m={m} />
            ))}
        </div>
      </section>

      {assets && <AssetPanel groups={assets} />}

      {stale && (
        <p className="help">
          등급과 점수는 <span className="num">{shortStamp(dash.judged_at)}</span>에 새 종가로 다시 계산했습니다. 아래 해설과 일정은 <span className="num">{shortStamp(stale)}</span> 판정 때 쓴 것입니다.
        </p>
      )}

      <section className="card stack-tight" aria-labelledby="mcd-rules">
        <h2 id="mcd-rules" className="section-title">
          오늘의 매매 규칙
        </h2>
        <div className="mcd-rules">
          <div>
            <strong>허용</strong>
            <List items={dash.trade_rules?.allowed_setups} />
          </div>
          <div>
            <strong className="mcd-bad">금지</strong>
            <List items={dash.trade_rules?.forbidden} />
          </div>
        </div>
        {dash.cross_market && (
          <p className="help">
            <span className="faint">시장 간 연결</span> {dash.cross_market}
          </p>
        )}
      </section>

      <section className="card stack-tight" aria-labelledby="mcd-events">
        <h2 id="mcd-events" className="section-title">
          이번 주 일정
        </h2>
        {(dash.events ?? []).length ? (
          <ul className="mcd-events">
            {(dash.events ?? [])
              .slice()
              .sort((a, b) => (a.date < b.date ? -1 : 1))
              .map((e, i) => (
                <li key={i}>
                  <span className="num faint">{(e.date || '').slice(5).replace('-', '/')}</span>
                  <span>{e.name}</span>
                  <span className={`chip ${e.impact === '고' ? 'chip-bad' : ''}`}>영향 {e.impact ?? '–'}</span>
                </li>
              ))}
          </ul>
        ) : (
          <p className="help">일정 정보 없음</p>
        )}
      </section>

      <details className="card mcd-details">
        <summary className="section-title">전체 브리핑</summary>
        <MiniMarkdown text={briefing} />
      </details>

      <DataState dash={dash} options={options} />
    </div>
  )
}

function VerdictCard({ dash, session, acct }: { dash: McdDashboard; session: McdSession; acct: NonNullable<McdAccount['kr']> }) {
  const cb = dash.circuit_breaker?.[session]
  if (!cb) return <div className="card empty">이 세션의 판정이 없습니다.</div>
  const g = cb.base_grade
  const r = gradeRank(g)
  const st = breakerState(cb, acct)
  const markets = (dash.markets ?? []).filter((m) => marketSession(m.id) === session)
  const reasons = [...st.reasons]
  if (st.tradesLeft === 0 && cb.max_new_trades > 0 && !reasons.some((x) => /신규 진입/.test(x))) reasons.push('오늘 진입 한도 소진')
  const caps: string[] = []
  if (dash.account?.grade_cap_from_drawdown) caps.push(`계좌 낙폭 ${fmt(dash.account.drawdown_from_peak_pct)}%로 등급 상한 ${dash.account.grade_cap_from_drawdown}`)
  if (dash.account?.weekly_grade_cap) caps.push(`주간 손실 한도 도달로 등급 상한 ${dash.account.weekly_grade_cap}`)
  return (
    <section className="card mcd-verdict" style={gradeStyle(g)} aria-label="매매 허가 등급">
      <div className="help">{session === 'KR' ? '한국장' : '미국장'} 매매 허가 등급</div>
      <div className="mcd-grade">{g}</div>
      <div className="mcd-gate" aria-hidden="true">
        {MCD_GRADES.map((x, i) => (
          <span key={x} className={i <= r ? 'on' : ''} />
        ))}
      </div>
      <div className="mcd-gate-labels" aria-hidden="true">
        {MCD_GRADES.map((x) => (
          <span key={x} className={x === g ? 'cur' : ''}>
            {x}
          </span>
        ))}
      </div>
      <div className="mcd-allow">
        <div>
          <b className="num">{fmt(cb.risk_per_trade_pct)}%</b>
          <small>1거래 리스크</small>
        </div>
        <div>
          <b className="num">
            {st.tradesLeft}
            <span className="faint">/{cb.max_new_trades}</span>
          </b>
          <small>남은 신규 진입</small>
        </div>
        <div>
          <b className="num">
            {st.stopsLeft}
            <span className="faint">회</span>
          </b>
          <small>남은 손절 여유</small>
        </div>
      </div>
      {(st.triggered || st.tradesLeft === 0) && (
        <div className="notice notice-bad mcd-halt" role="alert">
          <strong>{g === '관망' ? '신규 진입 없음' : '오늘 매매 종료'}</strong>
          <span>{reasons.join(' / ')}</span>
        </div>
      )}
      <p className="help">
        {markets.map((m) => `${MCD_MARKET_NAMES[m.id] ?? m.id} ${m.grade}`).join(', ')}
        {caps.length ? `. ${caps.join('. ')}` : ''}. 손실 한도 당일 {cb.daily_loss_pct.limit}%, 주간 {cb.weekly_loss_pct.limit}%.
      </p>
      {markets.some((m) => m.rule) && <p className="help">등급은 지수가 크게 밀릴 위험을 나타냅니다. 오를지 내릴지의 예측이 아닙니다.</p>}
    </section>
  )
}

function MarketRow({ m }: { m: McdMarket }) {
  const [open, setOpen] = useState(false)
  const id = `mcd-m-${m.id}`
  return (
    <div className="mcd-mkt" style={gradeStyle(m.grade)}>
      <button type="button" className="mcd-mkt-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <span className="mcd-mkt-name">
          {MCD_MARKET_NAMES[m.id] ?? m.id}
          <small className="num faint">총점 {signed(Number(m.total_score) || 0)}</small>
        </span>
        <span className="chip mcd-chip">{m.grade}</span>
        <span className="mcd-mkt-hl">{m.headline}</span>
      </button>
      {open && (
        <div className="mcd-mkt-body" id={id}>
          {m.rule && <RuleBox m={m} />}
          {[...(m.layers ?? [])].sort((a, b) => Number(a.score === null) - Number(b.score === null)).map((l) => {
            const name = (m.rule && RULE_LAYER_NAMES[l.layer]) || MCD_LAYER_NAMES[l.layer] || ''
            if (l.score === null)
              return (
                <div className="mcd-layer mcd-layer-note" key={l.layer}>
                  <span className="faint">{l.layer}</span>
                  <span className="help">참고 (점수에 넣지 않음)</span>
                  <div className="mcd-ev">
                    <strong>{name}</strong> {l.evidence}
                  </div>
                </div>
              )
            const b = layerBar(l.score)
            const pos: CSSProperties = b.side === 'neg' ? { right: '50%', width: `${b.widthPct}%` } : { left: '50%', width: `${b.widthPct}%` }
            return (
              <div className="mcd-layer" key={l.layer}>
                <span className="faint">{l.layer}</span>
                <div className="mcd-bar" role="img" aria-label={`${name || l.layer} 점수 ${b.score}`}>
                  <i className={b.side} style={pos} />
                </div>
                <span className="num">{signed(b.score, 1)}</span>
                <div className="mcd-ev">
                  <strong>{name}</strong> {l.evidence}
                  {l.confidence && !m.rule ? ` (확신도 ${l.confidence})` : ''}
                  {l.line && (
                    <p className="mcd-line">
                      기준 (비중 {l.weight}%) {l.line}
                    </p>
                  )}
                  {l.note && <p className="mcd-note">{l.note}</p>}
                </div>
              </div>
            )
          })}
          {m.adjustment && <p className="help">조정: {m.adjustment}</p>}
          <h3 className="mcd-sub">옵션이 말하는 것</h3>
          <p className="mcd-para">{m.options_read}</p>
          <VolumeTable v={m.volume} />
          <h3 className="mcd-sub">핵심 가격대</h3>
          {(m.key_levels ?? []).length ? (
            <table className="mcd-table">
              <tbody>
                {(m.key_levels ?? [])
                  .slice()
                  .sort((a, b) => b.price - a.price)
                  .map((k, i) => (
                    <tr key={i}>
                      <td className="num">{fmt(k.price, 1)}</td>
                      <td className="faint">{k.type}</td>
                      <td>{k.meaning}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <p className="help">없음</p>
          )}
          <h3 className="mcd-sub">다이버전스</h3>
          <div className="row wrap">
            {(m.divergences ?? []).length ? (
              (m.divergences ?? []).map((x, i) => (
                <span key={i} className={`chip ${x.status === '확인' ? 'mcd-chip' : ''}`}>
                  {`${x.indicator} ${x.timeframe ?? ''} ${x.type}, ${x.status}`}
                </span>
              ))
            ) : (
              <span className="help">없음</span>
            )}
          </div>
          <h3 className="mcd-sub">판정을 뒤집을 조건</h3>
          <p className="mcd-para">{m.invalidation}</p>
          {(m.overrides ?? []).length > 0 && (
            <>
              <h3 className="mcd-sub">코드 규칙 적용</h3>
              <List items={m.overrides} />
            </>
          )}
        </div>
      )}
    </div>
  )
}

const STATE_CHIP: Record<McdState, string> = { 우호: 'chip-good', 보통: '', 주의: 'chip-warn', 위험: 'chip-bad' }

/** 채권·환율·유가와 원자재·가상화폐: 항목마다 지금 값, 상태, 기준선. */
function AssetPanel({ groups }: { groups: McdAssetGroup[] }) {
  const alerts = assetAlerts(groups)
  return (
    <section aria-labelledby="mcd-assets">
      <h2 id="mcd-assets" className="section-title mcd-h">
        다른 자산 {alerts && <small className="faint">{alerts}</small>}
      </h2>
      <div className="card mcd-assets">
        {groups.map((g) => (
          <div key={g.name} className="mcd-asset-group">
            <h3>
              {g.name}
              <span className={`chip ${STATE_CHIP[g.state] ?? ''}`}>{g.state}</span>
              <span className="num faint">{signed(g.score, 1)}</span>
            </h3>
            <ul>
              {g.items.map((x) => (
                <li key={x.name}>
                  <span className={`chip ${STATE_CHIP[x.state] ?? ''}`}>{x.state}</span>
                  <div>
                    <b>{x.name}</b> <span>{x.value}</span>
                    <p className="mcd-line">{x.line}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

/** 코드 판정: 과거 비율, 기준 종가, 다음 등급 조건. */
function RuleBox({ m }: { m: McdMarket }) {
  const r = m.rule!
  const text = riskText(r)
  return (
    <div className="mcd-rule">
      {text && <p>{text}</p>}
      <p className="help">
        <span className="num">{shortDay(r.asof)}</span> 종가 기준{r.since ? <>, {r.grade} 등급은 <span className="num">{shortDay(r.since)}</span>부터</> : ''}.
        {r.next_up ? ` ${r.next_up}.` : ''}
        {r.next_down ? ` ${r.next_down}.` : ''}
      </p>
    </div>
  )
}
const shortDay = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`

type Tone = 'good' | 'bad' | 'info' | 'warn' | null

function VolumeTable({ v }: { v?: McdVolume }) {
  if (!v) return null
  const rows: { k: string; val: string; note: string; tone: Tone }[] = []
  const x = (n: unknown) => (n === null || n === undefined ? '–' : `${fmt(n)}배`)
  const row = (k: string, val: string, note: string, tone: Tone = null) => rows.push({ k, val, note, tone })
  if (v.last_vs_50d_avg !== undefined)
    row('당일 거래량', x(v.last_vs_50d_avg), `50일 평균 대비${v.last_day ? `, 당일 ${signed(v.last_day.chg_pct)}%` : ''}`, v.last_vs_50d_avg >= 1.2 ? 'info' : null)
  if (v.avg5_vs_50d_avg !== undefined) row('5일 평균', x(v.avg5_vs_50d_avg), '50일 평균 대비')
  if (v.up_down_volume_ratio_50d !== undefined)
    row('업/다운 볼륨', x(v.up_down_volume_ratio_50d), '50일, 1 이상이면 매집 우위', v.up_down_volume_ratio_50d >= 1 ? 'good' : v.up_down_volume_ratio_50d < 0.8 ? 'bad' : null)
  if (v.accumulation_days_25d !== undefined)
    row('매집·분산일', `${v.accumulation_days_25d} / ${v.distribution_days_25d}`, '최근 25일', (v.distribution_days_25d ?? 0) - v.accumulation_days_25d >= 2 ? 'bad' : null)
  if (v.breadth_ud_1d !== undefined && v.breadth_ud_1d !== null) row('상승/하락 종목 거래대금', x(v.breadth_ud_1d), v.breadth_ud_10d ? `10일 ${x(v.breadth_ud_10d)}` : '당일')
  if (v.obv) row('OBV', `${v.obv.above_ema20 ? '20EMA 위' : '20EMA 아래'}, ${v.obv.slope_10d}`, v.obv.divergence_20d || '가격과 괴리 없음', v.obv.divergence_20d ? 'warn' : null)
  if (v.turnover) row('거래대금', `${fmt(v.turnover.avg20, 0)}억`, `20일 평균, 60일 평균의 ${x(v.turnover.avg20_vs_avg60)}`)
  const names: Record<string, string> = { from_swing_low: '스윙 저점 AVWAP', from_swing_high: '스윙 고점 AVWAP', from_max_volume_60d: '최대 거래량일 AVWAP' }
  for (const k of Object.keys(names)) {
    const a = v.anchored_vwap?.[k]
    if (a) row(names[k], `${signed(a.dist_pct)}%`, `${fmt(a.vwap, 1)} (${a.anchor.slice(5).replace('-', '/')}부터)`, a.dist_pct >= 0 ? 'good' : 'bad')
  }
  return (
    <>
      <h3 className="mcd-sub">거래량</h3>
      <table className="mcd-table mcd-vol">
        <tbody>
          {rows.map((r) => (
            <tr key={r.k}>
              <td>{r.k}</td>
              <td className={`num${r.tone ? ` mcd-tone-${r.tone}` : ''}`}>{r.val}</td>
              <td className="faint">{r.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

function DataState({ dash, options }: { dash: McdDashboard; options: Record<string, McdOptionValues> }) {
  const miss = dash.missing_data ?? []
  const web = dash.web_filled ?? []
  const errs = (dash.collection_errors ?? []).filter((e) => !/웹 검색 보완/.test(e.error))
  const [now] = useState(() => new Date())
  const ot = ['SPY', 'QQQ'].map((t) => {
    const o = options[t]
    const age = optionAge(o?.entered_at, now)
    if (!o?.entered_at || !age) return `${t} 미입력`
    return `${t} ${o.entered_at.slice(5, 16).replace('T', ' ').replace('-', '/')}${age.stale ? ' (지연)' : ''}`
  })
  return (
    <section className="card stack-tight" aria-labelledby="mcd-data">
      <h2 id="mcd-data" className="section-title">
        데이터 상태
      </h2>
      <p className="help">세이브티커 옵션: {ot.join(', ')}</p>
      <p className="help">
        웹 검색으로 채운 값 <span className="num">{web.length}</span>개, 자동 수집 실패 <span className="num">{errs.length}</span>개, 끝내 없는 값{' '}
        <span className="num">{miss.length}</span>개.
      </p>
      {errs.length > 0 && <p className="help faint">수집 실패: {errs.map((e) => e.item).join(', ')}</p>}
      {miss.length > 0 && <p className="help faint">없는 값: {miss.map((e) => e.item).join(', ')}</p>}
      {web.length > 0 && (
        <details className="mcd-details">
          <summary className="help">웹 검색 출처</summary>
          <ul className="help">
            {web.map((w, i) => (
              <li key={i}>
                {w.item}: {w.value} ({w.source}
                {w.date ? `, ${w.date}` : ''})
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function List({ items }: { items?: string[] }) {
  return items && items.length ? (
    <ul className="mcd-ul">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  ) : (
    <p className="help">없음</p>
  )
}
