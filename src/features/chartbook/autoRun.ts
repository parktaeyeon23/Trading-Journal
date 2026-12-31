/**
 * "자동 차트 만들기": plans the charts a trade can get, fetches bars from the
 * backend, draws each picture and puts it in the upload queue (fills empty
 * slots only; extra entry days become free attachments). With `redo` it draws
 * just those slots again; the caller removes the old pictures.
 */
import { marketTime, tradeDate } from '../../core/calendar'
import { BAR_SECONDS, extendedSessions, fillMarks, fillsWithoutBar, planCharts, sessionOf, type AutoSlot, type ChartJob, type SkipReason } from '../../core/chartData'
import { BackendError, type ChartBarsResult, type ChartInterval } from '../../data/backend'
import { nextFreeSort } from '../../data/charts'
import { newId } from '../../data/repo'
import type { TradeBundle } from '../../data/trades'
import type { PendingUpload, UploadQueue } from '../../data/uploads'
import { priceText } from '../trades/fillTimeText'
import { MAX_FREE, slotLabel } from './chartItems'
import { prepareImage } from './image'

export const SKIP_TEXT: Record<SkipReason, string> = {
  filled: '이미 차트가 있음',
  no_entry: '진입 체결이 없음',
  not_closed: '전량 청산 후 가능',
  post_not_due: '청산 후 10거래일이 지나야 가능',
  intraday_expired: '분봉 보관 기간(약 60일)이 지남',
}

export interface AutoResult {
  made: string[]
  skipped: string[]
  failed: string[]
  madeSlots: AutoSlot[]
}

export type FixedSlot = Exclude<AutoSlot, 'free'>

type GetBars = (symbol: string, market: 'KR' | 'US', from: string, to: string, interval: ChartInterval, extended?: boolean) => Promise<ChartBarsResult>

export function autoPlan(trade: TradeBundle, pending: PendingUpload[], redo?: FixedSlot[], now = new Date().toISOString()) {
  const p = trade.position
  const filled = new Set<AutoSlot>([...trade.charts.map((c) => c.slot), ...pending.map((u) => u.slot)].filter((s) => s !== 'free') as AutoSlot[])
  for (const s of redo ?? []) filled.delete(s)
  const closed = p.status === 'review_pending' || p.status === 'done'
  const plan = planCharts({ market: p.market, direction: p.direction, fills: trade.fills, closed, filled, today: tradeDate(now, p.market) })
  const wanted = (x: { slot: AutoSlot }) => !redo || redo.includes(x.slot as FixedSlot)
  return { jobs: plan.jobs.filter(wanted), skipped: plan.skipped.filter(wanted) }
}

/** What the entry-day picture says about its bars, and the fills it cannot place. */
function intradayNote(trade: TradeBundle, date: string, bars: ChartBarsResult['bars'], extended: string): string {
  const { market } = trade.position
  const lost = fillsWithoutBar(trade.fills, market, date, bars).map((f) => {
    const sec = Date.parse(f.ts) / 1000
    const why = market === 'US' && sessionOf(sec, market) === 'closed' ? '주간거래' : '봉 없음'
    return `${f.side === 'buy' ? '매수' : '매도'} ${priceText(f.price, market)} (${marketTime(sec, market)}, ${why})`
  })
  return `5분봉 ${date} · 거래소 시각 · VWAP${extended}${lost.length ? ` · 차트에 없는 체결: ${lost.join(', ')}` : ''}`
}

const jobName = (j: ChartJob) => (j.slot === 'free' ? `자유 첨부 (${j.date} 분봉)` : slotLabel(j.slot))

export async function makeAutoCharts(trade: TradeBundle, pending: PendingUpload[], uploads: UploadQueue, getBars: GetBars, onProgress: (text: string) => void, redo?: FixedSlot[]): Promise<AutoResult> {
  const p = trade.position
  const plan = autoPlan(trade, pending, redo)
  const out: AutoResult = { made: [], skipped: [], failed: [], madeSlots: [] }
  for (const s of plan.skipped) if (s.reason !== 'filled') out.skipped.push(`${slotLabel(s.slot)}${s.date ? ` ${s.date}` : ''}: ${SKIP_TEXT[s.reason]}`)

  const { renderChartPng } = await import('./autoChart')
  const precision = p.market === 'KR' ? 0 : 2
  const originalStop = p.original_stop ?? trade.plan?.plan_stop ?? null
  const stopSteps = [...trade.stops].sort((a, b) => (a.ts < b.ts ? -1 : 1)).map((s) => ({ date: tradeDate(s.ts, p.market), stop: s.new_stop }))
  const name = [p.ticker.toUpperCase(), p.ticker_name].filter(Boolean).join(' ')
  let freeCount = trade.charts.filter((c) => c.slot === 'free').length + pending.filter((u) => u.slot === 'free').length
  let sort = nextFreeSort(trade.charts, pending)

  for (const [i, job] of plan.jobs.entries()) {
    const label = jobName(job)
    if (job.slot === 'free' && freeCount >= MAX_FREE) {
      out.skipped.push(`${label}: 자유 첨부 ${MAX_FREE}장이 다 참`)
      continue
    }
    onProgress(`${i + 1}/${plan.jobs.length} ${label} 만드는 중…`)
    try {
      // Extended hours only for a day with a fill there; other pictures stay as they were.
      const extra = job.kind === 'intraday' ? extendedSessions(trade.fills, p.market, job.date!) : []
      const res = await getBars(p.ticker, p.market, job.fetchFrom, job.fetchTo, job.kind === 'daily' ? '1d' : '5m', extra.length > 0)
      const extended = extra.length > 0 && res.extended
      const bars = extended ? res.bars.filter((b) => ['regular', ...extra].includes(sessionOf(b.t, p.market))) : res.bars
      const marks = fillMarks(trade.fills, p.direction, p.market, job.kind === 'daily' ? { kind: 'daily' } : { kind: 'intraday', date: job.date!, barSeconds: BAR_SECONDS })
      const blob = await renderChartPng({
        kind: job.kind,
        title: `${name} · ${slotLabel(job.slot === 'free' ? 'entry' : job.slot)}${job.slot === 'free' ? ' (추가 진입일)' : ''}`,
        subtitle: job.kind === 'daily' ? `일봉 ${job.showFrom} ~ ${job.showTo}` : intradayNote(trade, job.date!, bars, extended ? ` · ${extra.map((s) => (s === 'pre' ? '프리마켓' : '애프터마켓')).join('·')} 포함` : ''),
        bars,
        extended,
        market: p.market,
        showFrom: job.showFrom,
        showTo: job.showTo,
        marks,
        originalStop,
        stopSteps,
        precision,
      })
      const img = await prepareImage(blob)
      await uploads.add({ id: newId(), position_id: p.id, slot: job.slot, sort: job.slot === 'free' ? sort++ : null, ...img })
      if (job.slot === 'free') freeCount++
      out.made.push(label)
      out.madeSlots.push(job.slot)
    } catch (e) {
      const why = e instanceof BackendError || e instanceof Error ? e.message : String(e)
      out.failed.push(`${label}: ${why}`)
    }
  }
  return out
}
