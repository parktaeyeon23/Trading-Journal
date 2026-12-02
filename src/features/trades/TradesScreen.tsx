import { useState } from 'react'
import { formatPrice } from '../../core/format'
import { loadAllTrades, TRADE_ENTITIES, type TradeBundle } from '../../data/trades'
import { Gallery } from '../chartbook/Gallery'
import { postChartDays } from '../chartbook/postChart'
import { todayKst } from '../calendar/calText'
import type { PositionStatus } from '../../data/types'
import { GradeBadge, PnlText } from '../../ui/TradeBits'
import { hrefFor } from '../../ui/routes'
import { currencyOf, shortDateTime } from '../../ui/tradeText'
import { useMedia } from '../../ui/useMedia'
import { useRepoQuery } from '../../ui/useRepoQuery'
import { useRoute } from '../../ui/useRoute'
import { FillSheet } from './FillSheet'
import { PlanSheet } from './PlanSheet'
import { TradeDetail } from './TradeDetail'
import { stopOutR } from './stopOut'

const SECTIONS: { status: PositionStatus; title: string; empty?: string }[] = [
  { status: 'review_pending', title: '복기 대기' },
  { status: 'open', title: '보유 중' },
  { status: 'planned', title: '계획' },
  { status: 'done', title: '완료' },
]
const DONE_PAGE = 20
const VIEW_KEY = 'aj.trades.view'

type View = 'list' | 'gallery'
function savedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'gallery' ? 'gallery' : 'list'
  } catch {
    return 'list'
  }
}

export function TradesScreen() {
  const route = useRoute()
  if (route.param) return <TradeDetail id={route.param} />
  return <TradeList />
}

function TradeList() {
  const trades = useRepoQuery((r) => loadAllTrades(r), [], { on: TRADE_ENTITIES })
  const [sheet, setSheet] = useState<null | 'plan' | 'fill'>(null)
  const [doneShown, setDoneShown] = useState(DONE_PAGE)
  const [view, setViewState] = useState<View>(savedView)
  const setView = (v: View) => {
    setViewState(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* private mode: the choice just isn't remembered */
    }
  }

  const wide = useMedia('(min-width: 900px)')
  const byStatus = (s: PositionStatus) =>
    (trades ?? [])
      .filter((t) => t.position.status === s)
      .sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : -1))

  return (
    <>
      <div className="row wrap">
        <h1 className="page-title">트레이드</h1>
        <div className="seg seg-small" role="group" aria-label="보기">
          <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
            목록
          </button>
          <button type="button" aria-pressed={view === 'gallery'} onClick={() => setView('gallery')}>
            갤러리
          </button>
        </div>
        <div className="row wrap push-right">
          <button type="button" className="btn btn-secondary" onClick={() => setSheet('fill')}>
            체결부터 입력
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setSheet('plan')}>
            + 새 계획
          </button>
        </div>
      </div>

      {trades === undefined ? (
        <p className="empty">불러오는 중…</p>
      ) : trades.length === 0 ? (
        <section className="card stack">
          <p className="empty" style={{ margin: 0 }}>
            아직 트레이드가 없습니다. 계산기에서 "트레이드로 보내기"를 누르거나, 위의 "+ 새 계획"으로 시작하세요.
          </p>
        </section>
      ) : view === 'gallery' ? (
        <Gallery trades={trades} />
      ) : (
        SECTIONS.map(({ status, title }) => {
          const list = byStatus(status)
          if (!list.length) return null
          const shown = status === 'done' ? list.slice(0, doneShown) : list
          return (
            <section key={status} aria-labelledby={`sec-${status}`} className="stack-tight">
              <h2 id={`sec-${status}`} className="list-title">
                {title} <span className={status === 'review_pending' ? 'count-alert' : 'faint'}>{list.length}</span>
              </h2>
              {wide ? (
                <div className="trade-table" role="table" aria-labelledby={`sec-${status}`}>
                  <div className="trade-row trade-row-head" role="row">
                    {COLUMNS[status].map((c, i) => (
                      <span key={i} role="columnheader">
                        {c}
                      </span>
                    ))}
                  </div>
                  {shown.map((t) => (
                    <TradeRow key={t.position.id} t={t} />
                  ))}
                </div>
              ) : (
                <div className="trade-list">
                  {shown.map((t) => (
                    <TradeCard key={t.position.id} t={t} />
                  ))}
                </div>
              )}
              {status === 'done' && list.length > doneShown && (
                <button type="button" className="btn btn-secondary" onClick={() => setDoneShown((n) => n + DONE_PAGE)}>
                  더 보기 ({list.length - doneShown})
                </button>
              )}
            </section>
          )
        })
      )}

      {sheet === 'plan' && <PlanSheet onClose={() => setSheet(null)} />}
      {sheet === 'fill' && <FillSheet onClose={() => setSheet(null)} />}
    </>
  )
}

/** Desktop table headers per section: ticker · setup · flags · detail · when · grade · R · money. */
const COLUMNS: Record<PositionStatus, string[]> = {
  review_pending: ['종목', '셋업', '', '상태', '청산', '', 'R', '손익'],
  open: ['종목', '셋업', '', '보유', '손절', '', '손절 시', ''],
  planned: ['종목', '셋업', '', '계획 진입 / 손절', '수량', '', '', ''],
  done: ['종목', '셋업', '', '규칙', '청산', '등급', 'R', '손익'],
}

function TradeRow({ t }: { t: TradeBundle }) {
  const p = t.position
  const s = t.summary
  const currency = currencyOf(p.market)
  const checklist = (t.review?.checklist ?? null) as Record<string, boolean> | null
  const rules = checklist ? Object.values(checklist) : null
  const last = t.fills.at(-1)
  const postDays = postChartDays(t, todayKst())
  const closed = p.status === 'review_pending' || p.status === 'done'
  const price = (n: number | null | undefined) => (n ? formatPrice(n, currency) : '—')

  return (
    <a className="trade-row" role="row" href={hrefFor('trades', p.id)}>
      <span className="tr-ticker" role="cell">
        <b>{p.ticker}</b>
        <span className="faint small">
          {p.market} · {p.direction === 'long' ? '롱' : '숏'}
        </span>
      </span>
      <span className="small" role="cell">
        {p.setup ?? <span className="faint">—</span>}
      </span>
      <span className="tr-flags" role="cell">
        {p.no_plan && <span className="chip chip-bad">무계획</span>}
        {postDays !== null && <span className="chip chip-warn">사후 차트</span>}
      </span>
      <span className="small num" role="cell">
        {p.status === 'open'
          ? `${s.pnl.openQty.toLocaleString()}주 @ ${price(s.pnl.avgCost)}`
          : p.status === 'planned'
            ? `${price(t.plan?.plan_entry)} / ${price(p.original_stop)}`
            : rules
              ? `${rules.filter(Boolean).length}/${rules.length}`
              : <span className="chip chip-warn">복기 전</span>}
      </span>
      <span className="small num faint" role="cell">
        {p.status === 'open' ? price(t.currentStop) : p.status === 'planned' ? `${t.plan?.plan_qty ?? '—'}주` : last ? shortDateTime(last.ts) : ''}
      </span>
      <span role="cell">{closed && <GradeBadge grade={t.review?.grade} />}</span>
      <span className="tr-num" role="cell">
        {closed ? <PnlText value={s.r} kind="r" className="strong" /> : p.status === 'open' ? <PnlText value={stopOutR(t)} kind="r" /> : null}
      </span>
      <span className="tr-num" role="cell">
        {closed && <PnlText value={s.pnl.realizedNet} kind="money" currency={currency} />}
      </span>
    </a>
  )
}

/** Newest activity first: last fill, else last edit. */
function sortKey(t: TradeBundle): string {
  return t.fills.at(-1)?.ts ?? t.position.updated_at
}

function TradeCard({ t }: { t: TradeBundle }) {
  const p = t.position
  const s = t.summary
  const currency = currencyOf(p.market)
  const checklist = (t.review?.checklist ?? null) as Record<string, boolean> | null
  const rules = checklist ? Object.values(checklist) : null
  const last = t.fills.at(-1)
  const postDays = postChartDays(t, todayKst())

  return (
    <a className="trade-card" href={hrefFor('trades', p.id)}>
      <div className="trade-card-main">
        <div className="row wrap tight">
          <b className="trade-card-ticker">{p.ticker}</b>
          <span className="faint small">
            {p.market} · {p.direction === 'long' ? '롱' : '숏'}
            {p.setup ? ` · ${p.setup}` : ''}
          </span>
          {p.no_plan && <span className="chip chip-bad">무계획</span>}
          {postDays !== null && <span className="chip chip-warn">사후 차트 필요</span>}
        </div>
        <div className="small faint">
          {p.status === 'planned' && t.plan
            ? `계획 ${t.plan.plan_entry ? formatPrice(t.plan.plan_entry, currency) : '—'} / 손절 ${p.original_stop ? formatPrice(p.original_stop, currency) : '—'} · ${t.plan.plan_qty ?? '—'}주`
            : p.status === 'open'
              ? `보유 ${s.pnl.openQty.toLocaleString()}주 @ ${formatPrice(s.pnl.avgCost, currency)} · 손절 ${t.currentStop ? formatPrice(t.currentStop, currency) : '—'}`
              : rules
                ? `규칙 ${rules.filter(Boolean).length}/${rules.length}${last ? ` · ${shortDateTime(last.ts)}` : ''}`
                : `복기 전${last ? ` · ${shortDateTime(last.ts)} 청산` : ''}`}
        </div>
      </div>
      <div className="trade-card-side">
        <GradeBadge grade={t.review?.grade} />
        {p.status === 'open' && (
          <>
            <PnlText value={stopOutR(t)} kind="r" className="strong" />
            <span className="small faint">손절 시</span>
          </>
        )}
        {(p.status === 'review_pending' || p.status === 'done') && (
          <>
            <PnlText value={s.r} kind="r" className="strong" />
            <PnlText value={s.pnl.realizedNet} kind="money" currency={currency} className="small" />
          </>
        )}
      </div>
    </a>
  )
}
