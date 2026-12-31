import { useEffect, useMemo, useState } from 'react'
import { tradeDate, type CalMarket } from '../../core/calendar'
import { extendedSessions, sessionOf } from '../../core/chartData'
import { barWindows, checkFillTimes, nearestBar, placeInBar, type FillTimeCheck, type TimeRun } from '../../core/fillTimes'
import { entrySide } from '../../core/pnl'
import { BackendError, type ChartBar } from '../../data/backend'
import { removeChart } from '../../data/charts'
import { useData } from '../../data/dataStore'
import { FillOrderError, updateFillTimes, type TradeBundle } from '../../data/trades'
import type { Fill } from '../../data/types'
import { Sheet } from '../../ui/Sheet'
import { localDateTimeValue } from '../../ui/tradeText'
import { useRepoQuery } from '../../ui/useRepoQuery'
import type { FixedSlot } from '../chartbook/autoRun'
import { itemsFromTrade, objectUrlsFor, slotLabel } from '../chartbook/chartItems'
import { FallbackImg } from '../chartbook/FallbackImg'
import { FillTimeChart } from './FillTimeChart'
import { exchangeText, localTime, priceText, rangeText, shortDate } from './fillTimeText'
import { isFuture } from './stickyWhen'

/** A new time for a fill: a bar that traded at its price, or a time typed by hand. */
type Choice = { bar: number } | { typed: string }

interface Props {
  trade: TradeBundle
  onClose: () => void
  onEdit: (fill: Fill) => void
}

const NO_CHOICES: ReadonlyMap<string, Choice> = new Map()

/** 시각 보정: finds when fills really happened from their price, and redraws the pictures that showed the old times. */
export function FillTimeSheet({ trade, onClose, onEdit }: Props) {
  const repo = useData((s) => s.repo)
  const getChartBars = useData((s) => s.getChartBars)
  const { market, direction, ticker } = trade.position
  const [today] = useState(() => tradeDate(new Date().toISOString(), market))
  const [bars, setBars] = useState<ChartBar[] | null>(null)
  const [extended, setExtended] = useState(true)
  const [choices, setChoices] = useState(NO_CHOICES)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<{ count: number; dateMoved: boolean } | null>(null)

  // Bars are fetched once per opening: changing times inside the sheet stays within the same days.
  const [windows] = useState(() => barWindows(trade.fills, market, today))
  useEffect(() => {
    let gone = false
    Promise.allSettled(windows.map((w) => getChartBars(ticker, market, w.from, w.to, '5m', true))).then((results) => {
      if (gone) return
      const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
      const failed = results.find((r) => r.status === 'rejected')
      if (failed && !ok.length) {
        const e: unknown = failed.reason
        setError(e instanceof BackendError ? e.message : `시세를 받지 못했습니다: ${String(e)}`)
      }
      setExtended(ok.every((r) => r.extended))
      setBars([...new Map(ok.flatMap((r) => r.bars).map((b) => [b.t, b])).values()].sort((a, b) => a.t - b.t))
    })
    return () => {
      gone = true
    }
  }, [windows, getChartBars, ticker, market])

  const inSide = entrySide(direction)
  const times = useMemo(() => {
    const out = new Map<string, number>()
    const at = (f: Fill) => {
      const c = choices.get(f.id)
      return c && ('bar' in c ? c.bar : Date.parse(c.typed) / 1000)
    }
    for (const f of trade.fills) if (f.side === inSide && at(f) !== undefined) out.set(f.id, at(f)!)
    const entries = trade.fills.filter((f) => f.side === inSide).map((f) => out.get(f.id) ?? Date.parse(f.ts) / 1000)
    for (const f of trade.fills) {
      const t = at(f)
      if (f.side !== inSide && t !== undefined) out.set(f.id, 'bar' in choices.get(f.id)! ? placeInBar(t, false, entries) : t)
    }
    return out
  }, [choices, trade.fills, inSide])

  const checks = useMemo(() => (bars ? checkFillTimes({ fills: trade.fills, direction, market, bars, today, picked: times }) : []), [bars, trade.fills, direction, market, today, times])
  const by = (status: FillTimeCheck['status']) => checks.filter((c) => c.status === status)
  const review = checks.filter((c) => c.status === 'pick' || c.status === 'missing')
  const right = by('match')
  const expired = by('expired')

  const choose = (id: string, c: Choice | null) => {
    setError(null)
    setChoices((prev) => {
      const next = new Map(prev)
      if (c) next.set(id, c)
      else next.delete(id)
      return next
    })
  }

  const changes = trade.fills.flatMap((f) => {
    const t = times.get(f.id)
    return t === undefined ? [] : [{ fill: f, to: t, dates: [tradeDate(f.ts, market), tradeDate(new Date(t * 1000).toISOString(), market)] }]
  })

  async function save() {
    if (!repo || !changes.length) return
    if ([...choices.values()].some((c) => 'typed' in c && isFuture(c.typed))) return setError('미래 시각으로는 기록할 수 없습니다.')
    setSaving(true)
    setError(null)
    try {
      await updateFillTimes(repo, trade.position.id, new Map(changes.map((c) => [c.fill.id, new Date(c.to * 1000).toISOString()])))
      setSaved({ count: changes.length, dateMoved: changes.some((c) => c.dates[0] !== c.dates[1]) })
      setChoices(NO_CHOICES)
    } catch (e) {
      setError(e instanceof FillOrderError ? '이 시각대로면 산 것보다 먼저 팔게 됩니다. 매수와 매도의 순서를 확인하세요.' : String(e))
    } finally {
      setSaving(false)
    }
  }

  if (saved) return <Done trade={trade} {...saved} onClose={onClose} />

  return (
    <Sheet title="시각 보정" onClose={onClose}>
      <div className="stack">
        {!bars ? (
          <p className="help" role="status" style={{ margin: 0 }}>
            5분봉을 받는 중…
          </p>
        ) : (
          <>
            {error && !bars.length ? null : review.length ? (
              <p className="help" style={{ margin: 0 }}>
                적힌 시각의 5분봉에 체결가가 없는 체결입니다. 실제로 체결된 구간을 고르면 그 가격에 처음 닿은 봉으로 잡습니다. 5분 단위 추정입니다.
              </p>
            ) : (
              right.length > 0 && (
                <p className="notice notice-good" role="status">
                  체결 {right.length}건 모두 적힌 시각의 봉에 그 가격이 있습니다. 고칠 것이 없습니다.
                </p>
              )
            )}
            {!extended && market === 'US' && (
              <p className="notice notice-warn">지금 서버는 정규장 봉만 보냅니다. Apps Script를 새 버전으로 배포하면 프리마켓과 애프터마켓도 찾습니다.</p>
            )}
            {review.map((c) => (
              <FillCard key={c.fill.id} check={c} bars={bars} market={market} choice={choices.get(c.fill.id) ?? null} onChoose={(v) => choose(c.fill.id, v)} onEdit={() => onEdit(c.fill as Fill)} />
            ))}
            {expired.length > 0 && <p className="help" style={{ margin: 0 }}>{expired.length}건은 약 60일이 지나 5분봉이 없어 확인하지 못합니다.</p>}
            {by('nodata').length > 0 && <p className="help" style={{ margin: 0 }}>{by('nodata').length}건은 그 날짜의 5분봉을 받지 못해 확인하지 못합니다.</p>}
            {review.length > 0 && right.length > 0 && (
              <details className="more">
                <summary>가격이 맞는 체결 {right.length}건</summary>
                <ul className="log">
                  {right.map((c) => (
                    <li key={c.fill.id}>
                      <span className="num">{localTime(Date.parse(c.fill.ts) / 1000)}</span>
                      <span>
                        {c.fill.side === 'buy' ? '매수' : '매도'} <span className="num">{priceText(c.fill.price, market)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        {error && (
          <p className="notice notice-bad" role="alert">
            {error}
          </p>
        )}
        {changes.length > 0 && (
          <div className="time-changes" role="status">
            {changes.map((c) => (
              <div key={c.fill.id}>
                {c.fill.side === 'buy' ? '매수' : '매도'} <span className="num">{priceText(c.fill.price, market)}</span>: <span className="num">{localTime(Date.parse(c.fill.ts) / 1000)}</span> → <b className="num">{localTime(c.to)}</b>
                {c.dates[0] !== c.dates[1] && (
                  <div className="help" style={{ margin: 0 }}>
                    거래일 {shortDate(c.dates[0])} → {shortDate(c.dates[1])}, 캘린더의 {c.fill.side === inSide ? '진입일' : '손익 날짜'}도 옮겨집니다.
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {review.length > 0 && (
          <button type="button" className="btn btn-primary btn-block" onClick={() => void save()} disabled={!changes.length || saving}>
            {changes.length ? `${changes.length}건 시각 바꾸기` : '바꿀 시각을 고르세요'}
          </button>
        )}
      </div>
    </Sheet>
  )
}

function FillCard({ check, bars, market, choice, onChoose, onEdit }: { check: FillTimeCheck; bars: ChartBar[]; market: CalMarket; choice: Choice | null; onChoose: (c: Choice | null) => void; onEdit: () => void }) {
  const { fill, runs, dates } = check
  const ts = Date.parse(fill.ts) / 1000
  const near = nearestBar(runs, ts)
  const picked = choice && 'bar' in choice ? choice.bar : null
  const run = runs.find((r) => picked !== null && r.bars.includes(picked))
  const [day, setDay] = useState<string | null>(null)
  const runDay = (sec: number | null) => runs.find((r) => sec !== null && r.bars.includes(sec))?.date
  const shown = day && dates.includes(day) ? day : (runDay(picked) ?? runDay(near) ?? dates.at(-1))
  const dayRuns = runs.filter((r) => r.date === shown)
  const runDays = dates.filter((d) => runs.some((r) => r.date === d))
  const sessions = new Set<string>(['regular', ...extendedSessions([fill], market, shown ?? ''), ...dayRuns.map((r) => r.session)])
  const dayBars = bars.filter((b) => b.date === shown && sessions.has(sessionOf(b.t, market)))
  const pick = (bar: number) => {
    onChoose({ bar })
    setDay(null)
  }
  const step = (by: number) => run && pick(run.bars[Math.min(run.bars.length - 1, Math.max(0, run.bars.indexOf(picked!) + by))])
  const overnight = check.session === 'closed' && market === 'US'
  const where = check.at ? `적힌 시각의 봉은 ${priceText(check.at.low, market)}~${priceText(check.at.high, market)}입니다. ` : ''

  return (
    <section className="time-card" aria-label={`${fill.side === 'buy' ? '매수' : '매도'} ${priceText(fill.price, market)}`}>
      <div className="row wrap">
        <b className={fill.side === 'buy' ? 'profit' : 'loss'}>{fill.side === 'buy' ? '매수' : '매도'}</b>
        <b className="num">{priceText(fill.price, market)}</b>
        <span className="num">{fill.qty.toLocaleString()}주</span>
        <span className="help push-right" style={{ margin: 0 }}>
          적힌 시각 <span className="num">{localTime(ts)}</span>
        </span>
      </div>

      {check.status === 'missing' ? (
        <div className="notice notice-warn">
          <b>가격 확인 필요.</b> {where}가까운 거래일의 봉에도 {priceText(fill.price, market)}에 거래된 구간이 없습니다.
          {overnight && ' 적힌 시각은 주간거래 시간이라 봉이 없습니다. 주간거래였다면 그대로 두세요.'}
        </div>
      ) : (
        <p className="help" style={{ margin: 0 }}>
          {where}후보 {runs.length}곳.{overnight && ' 적힌 시각은 주간거래 시간이라 봉이 없습니다. 주간거래였다면 그대로 두세요.'}
        </p>
      )}

      {runDays.length > 1 && (
        <div className="seg" role="group" aria-label="차트 날짜">
          {runDays.map((d) => (
            <button key={d} type="button" aria-pressed={d === shown} onClick={() => setDay(d)}>
              {market === 'US' ? '뉴욕 ' : ''}
              {shortDate(d)}
            </button>
          ))}
        </div>
      )}
      {dayBars.length > 1 && <FillTimeChart bars={dayBars} market={market} price={fill.price} candidates={dayRuns.flatMap((r) => r.bars)} selected={picked} recorded={ts} onPick={pick} />}

      {runs.length > 0 && (
        <div className="time-options" role="group" aria-label="체결 구간">
          {runs.map((r) => (
            <RunButton key={r.bars[0]} run={r} market={market} pressed={r === run} near={runs.length > 1 && near !== null && r.bars.includes(near)} onClick={() => pick(r.bars[0])} />
          ))}
          <button type="button" className="time-option" aria-pressed={!choice} onClick={() => onChoose(null)}>
            <span>그대로 두기</span>
            <span className="help">
              <span className="num">{localTime(ts)}</span>
            </span>
          </button>
        </div>
      )}
      {run && run.bars.length > 1 && (
        <div className="row time-step">
          <button type="button" className="btn btn-secondary" onClick={() => step(-1)} disabled={picked === run.bars[0]} aria-label="5분 이르게">
            −5분
          </button>
          <b className="num" role="status">
            {localTime(picked!)}
          </b>
          <button type="button" className="btn btn-secondary" onClick={() => step(1)} disabled={picked === run.bars[run.bars.length - 1]} aria-label="5분 늦게">
            +5분
          </button>
        </div>
      )}

      <details className="more">
        <summary>{check.status === 'missing' ? '가격을 고치거나 시각을 직접 입력' : '직접 입력'}</summary>
        <div className="row wrap">
          <input
            className="input num"
            type="datetime-local"
            aria-label="체결 시각 직접 입력"
            max={localDateTimeValue()}
            value={choice && 'typed' in choice ? choice.typed : localDateTimeValue(new Date((picked ?? ts) * 1000))}
            onChange={(e) => e.target.value && onChoose({ typed: e.target.value })}
          />
          <button type="button" className="btn btn-secondary" onClick={onEdit}>
            체결 수정 열기
          </button>
        </div>
      </details>
    </section>
  )
}

function RunButton({ run, market, pressed, near, onClick }: { run: TimeRun; market: CalMarket; pressed: boolean; near: boolean; onClick: () => void }) {
  return (
    <button type="button" className="time-option" aria-pressed={pressed} onClick={onClick}>
      <span className="num">{rangeText(run.bars[0], run.bars[run.bars.length - 1])}</span>
      <span className="help">
        {exchangeText(run.bars[0], market, run.session)}
        {near && ' · 기록과 가까움'}
      </span>
    </button>
  )
}

/** After saving: the pictures that still show the old times, each redrawn only when asked. */
function Done({ trade, count, dateMoved, onClose }: { trade: TradeBundle; count: number; dateMoved: boolean; onClose: () => void }) {
  const repo = useData((s) => s.repo)
  const uploads = useData((s) => s.uploads)
  const getChartBars = useData((s) => s.getChartBars)
  const positionId = trade.position.id
  const pending = useRepoQuery(async () => (uploads ? uploads.list(positionId) : []), [uploads, positionId], { on: [], uploads: true }) ?? []
  const items = itemsFromTrade(trade, pending, objectUrlsFor(pending))
  const [busy, setBusy] = useState<FixedSlot | null>(null)
  const [done, setDone] = useState<FixedSlot[]>([])
  const [error, setError] = useState<string | null>(null)
  // Daily pictures mark fills by date, so they are only out of date when a date moved.
  const daily = (['setup', 'exit', 'post'] as const).filter((s) => dateMoved && items.some((i) => i.slot === s))
  const slots: FixedSlot[] = ['entry', ...daily]

  async function redraw(slot: FixedSlot) {
    if (!repo || !uploads || busy) return
    setBusy(slot)
    setError(null)
    try {
      const old = items.filter((i) => i.slot === slot)
      const { makeAutoCharts } = await import('../chartbook/autoRun')
      const r = await makeAutoCharts(trade, pending, uploads, getChartBars, () => {}, [slot])
      if (!r.madeSlots.includes(slot)) return setError([...r.failed, ...r.skipped].join(' ') || '차트를 만들지 못했습니다.')
      for (const o of old) await removeChart(repo, uploads, o)
      setDone((d) => [...d, slot])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Sheet title="시각 보정" onClose={onClose}>
      <div className="stack">
        <p className="notice notice-good" role="status">
          체결 {count}건의 시각을 바꿨습니다.{dateMoved && ' 거래일이 바뀐 체결은 캘린더와 분석에서도 그 날짜로 옮겨집니다.'}
        </p>
        <p className="help" style={{ margin: 0 }}>
          이미 있는 차트에는 예전 시각이 남아 있습니다. 새로 그리면 지금 그림을 대신하니, 직접 올린 차트라면 그대로 두세요.
        </p>
        <ul className="time-pictures">
          {slots.map((s) => {
            const now = items.filter((i) => i.slot === s).at(-1)
            return (
              <li key={s}>
                {now ? <FallbackImg srcs={now.thumb} alt={`${slotLabel(s)} 차트`} /> : <span className="time-no-picture">없음</span>}
                <span>{slotLabel(s)}</span>
                {done.includes(s) ? (
                  <b className="push-right">새로 그림</b>
                ) : (
                  <button type="button" className="btn btn-secondary push-right" onClick={() => void redraw(s)} disabled={busy !== null}>
                    {busy === s ? '그리는 중…' : now ? '새로 그리기' : '그리기'}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
        {error && (
          <p className="notice notice-bad" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="btn btn-primary btn-block" onClick={onClose} disabled={busy !== null}>
          닫기
        </button>
      </div>
    </Sheet>
  )
}
