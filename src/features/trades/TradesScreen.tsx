import { setupCheckFor } from '../../core/setupGrade'
import { useState, type ReactNode } from 'react'
import { formatPrice } from '../../core/format'
import { loadAllTrades, TRADE_ENTITIES, type TradeBundle } from '../../data/trades'
import { Gallery } from '../chartbook/Gallery'
import { postChartDays } from '../chartbook/postChart'
import { todayKst } from '../calendar/calText'
import type { Holding } from '../../data/holdings'
import type { PositionStatus } from '../../data/types'
import { GradeBadge, PnlText, SetupGradeChip } from '../../ui/TradeBits'
import { hrefFor } from '../../ui/routes'
import { currencyOf, shortDateTime, tradeName } from '../../ui/tradeText'
import { useMedia } from '../../ui/useMedia'
import { useRepoQuery } from '../../ui/useRepoQuery'
import { useRoute } from '../../ui/useRoute'
import { DeletedTrades } from './DeletedTrades'
import { DeleteSheet } from './DeleteSheet'
import { FillSheet } from './FillSheet'
import { PlanSheet } from './PlanSheet'
import { TradeDetail } from './TradeDetail'
import { stopOutR } from './stopOut'
import { HoldingsTotal } from './HoldingsTotal'
import { noValueText, priceNow } from './holdingsText'
import { useHoldings } from './useHoldings'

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
  const holdings = useHoldings()
  const [sheet, setSheet] = useState<null | 'plan' | 'fill' | 'delete'>(null)
  const [doneShown, setDoneShown] = useState(DONE_PAGE)
  const [view, setViewState] = useState<View>(savedView)
  const setView = (v: View) => {
    setSelection(null)
    setViewState(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* private mode: the choice just isn't remembered */
    }
  }

  // null = not selecting. Ids that vanish meanwhile (deleted on another device) simply drop out of `picked`.
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null)
  const picked = (trades ?? []).filter((t) => selection?.has(t.position.id))
  const setPicked = (ids: string[], on: boolean) =>
    setSelection((cur) => {
      const next = new Set(cur)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  const pickOf = (t: TradeBundle): Pick | undefined => (selection ? { on: selection.has(t.position.id), set: (on) => setPicked([t.position.id], on) } : undefined)

  const wide = useMedia('(min-width: 900px)')
  const byStatus = (s: PositionStatus) =>
    (trades ?? [])
      .filter((t) => t.position.status === s)
      .sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : -1))

  const allOn = (list: TradeBundle[]) => list.every((t) => selection?.has(t.position.id))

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
        {view === 'list' && !!trades?.length && (
          <button type="button" className="btn btn-secondary" aria-pressed={!!selection} onClick={() => setSelection(selection ? null : new Set())}>
            {selection ? '선택 끝내기' : '선택'}
          </button>
        )}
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
              <div className="row">
                <h2 id={`sec-${status}`} className="list-title">
                  {title} <span className={status === 'review_pending' ? 'count-alert' : 'faint'}>{list.length}</span>
                </h2>
                {selection && (
                  <button type="button" className="btn btn-secondary btn-small push-right" aria-label={`${title} ${allOn(shown) ? '선택 해제' : '모두 선택'}`} onClick={() => setPicked(shown.map((t) => t.position.id), !allOn(shown))}>
                    {allOn(shown) ? '선택 해제' : `보이는 ${shown.length}건 선택`}
                  </button>
                )}
              </div>
              {status === 'open' && holdings && <HoldingsTotal holdings={holdings} />}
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
                    <TradeRow key={t.position.id} t={t} held={holdings?.byId.get(t.position.id)} pick={pickOf(t)} />
                  ))}
                </div>
              ) : (
                <div className="trade-list">
                  {shown.map((t) => (
                    <TradeCard key={t.position.id} t={t} held={holdings?.byId.get(t.position.id)} pick={pickOf(t)} />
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

      {view === 'list' && <DeletedTrades />}

      {selection && (
        <div className="select-bar" role="region" aria-label="선택한 트레이드">
          <b role="status">{picked.length}건 선택</b>
          <button type="button" className="btn btn-on-ink" onClick={() => setSelection(null)}>
            취소
          </button>
          <button type="button" className="btn btn-danger" disabled={!picked.length} onClick={() => setSheet('delete')}>
            삭제
          </button>
        </div>
      )}

      {sheet === 'delete' && (
        <DeleteSheet
          trades={picked}
          onClose={() => setSheet(null)}
          onDeleted={() => {
            setSheet(null)
            setSelection(null)
          }}
        />
      )}
      {sheet === 'plan' && <PlanSheet onClose={() => setSheet(null)} />}
      {sheet === 'fill' && <FillSheet onClose={() => setSheet(null)} />}
    </>
  )
}

/** Desktop table headers per section: ticker · setup · flags · detail · when · grade · R · money. */
const COLUMNS: Record<PositionStatus, string[]> = {
  review_pending: ['종목', '셋업', '', '상태', '청산', '', 'R', '손익'],
  open: ['종목', '셋업', '', '보유', '손절 (도달 시)', '', '평가 R', '평가손익'],
  planned: ['종목', '셋업', '', '계획 진입 / 손절', '수량', '', '', ''],
  done: ['종목', '셋업', '', '규칙', '청산', '등급', 'R', '손익'],
}

/** Set while selecting: the row toggles instead of opening. */
interface Pick {
  on: boolean
  set: (on: boolean) => void
}

/** A list entry: a link to the trade, or a checkbox label while selecting. */
function Entry({ t, pick, className, role, children }: { t: TradeBundle; pick?: Pick; className: string; role?: string; children: ReactNode }) {
  if (!pick)
    return (
      <a className={className} role={role} href={hrefFor('trades', t.position.id)}>
        {children}
      </a>
    )
  return (
    <label className={`${className} picking${pick.on ? ' picked' : ''}`} role={role}>
      {children}
    </label>
  )
}

function PickBox({ t, pick }: { t: TradeBundle; pick?: Pick }) {
  if (!pick) return null
  return <input type="checkbox" className="pick-box" checked={pick.on} onChange={(e) => pick.set(e.target.checked)} aria-label={`${tradeName(t.position)} 선택`} />
}

function TradeRow({ t, held, pick }: { t: TradeBundle; held?: Holding; pick?: Pick }) {
  const p = t.position
  const s = t.summary
  const currency = currencyOf(p.market)
  const checklist = (t.review?.checklist ?? null) as Record<string, boolean> | null
  const rules = checklist ? Object.values(checklist) : null
  const last = t.fills.at(-1)
  const postDays = postChartDays(t, todayKst())
  const setupGrade = setupCheckFor(t.plan?.pre_condition, p.setup)?.grade
  const closed = p.status === 'review_pending' || p.status === 'done'
  const price = (n: number | null | undefined) => (n ? formatPrice(n, currency) : '—')

  return (
    <Entry t={t} pick={pick} className="trade-row" role="row">
      <span className="tr-ticker" role="cell">
        <PickBox t={t} pick={pick} />
        <b>{p.ticker}</b>
        <span className="faint small">
          {p.market} · {p.direction === 'long' ? '롱' : '숏'}
        </span>
      </span>
      <span className="small" role="cell">
        {p.setup ?? <span className="faint">—</span>}
      </span>
      <span className="tr-flags" role="cell">
        <SetupGradeChip grade={setupGrade} />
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
        {p.status === 'open' ? (
          <>
            {price(t.currentStop)} <StopOut t={t} />
          </>
        ) : p.status === 'planned' ? `${t.plan?.plan_qty ?? '—'}주` : last ? shortDateTime(last.ts) : ''}
      </span>
      <span role="cell">{closed && <GradeBadge grade={t.review?.grade} />}</span>
      <span className="tr-num" role="cell">
        {closed ? <PnlText value={s.r} kind="r" className="strong" /> : p.status === 'open' ? <PnlText value={held?.now?.r} kind="r" className="strong" /> : null}
      </span>
      <span className="tr-num" role="cell">
        {closed && <PnlText value={s.pnl.realizedNet} kind="money" currency={currency} />}
        {p.status === 'open' &&
          (held?.now ? (
            <span className="tr-two">
              <PnlText value={held.now.money} kind="money" currency={currency} />
              <span className="num small faint">{priceNow(held)}</span>
            </span>
          ) : (
            <span className="small faint">{noValueText(held)}</span>
          ))}
      </span>
    </Entry>
  )
}

/** What the stop would leave, next to the stop price. */
function StopOut({ t }: { t: TradeBundle }) {
  const r = stopOutR(t)
  return r === null ? null : (
    <>
      (<PnlText value={r} kind="r" />)
    </>
  )
}

/** Newest activity first: last fill, else last edit. */
function sortKey(t: TradeBundle): string {
  return t.fills.at(-1)?.ts ?? t.position.updated_at
}

function TradeCard({ t, held, pick }: { t: TradeBundle; held?: Holding; pick?: Pick }) {
  const p = t.position
  const s = t.summary
  const currency = currencyOf(p.market)
  const checklist = (t.review?.checklist ?? null) as Record<string, boolean> | null
  const rules = checklist ? Object.values(checklist) : null
  const last = t.fills.at(-1)
  const postDays = postChartDays(t, todayKst())
  const setupGrade = setupCheckFor(t.plan?.pre_condition, p.setup)?.grade

  return (
    <Entry t={t} pick={pick} className="trade-card">
      <PickBox t={t} pick={pick} />
      <div className="trade-card-main">
        <div className="row wrap tight">
          <b className="trade-card-ticker">{p.ticker}</b>
          <span className="faint small">
            {p.market} · {p.direction === 'long' ? '롱' : '숏'}
            {p.setup ? ` · ${p.setup}` : ''}
          </span>
          <SetupGradeChip grade={setupGrade} />
          {p.no_plan && <span className="chip chip-bad">무계획</span>}
          {postDays !== null && <span className="chip chip-warn">사후 차트 필요</span>}
        </div>
        <div className="small faint">
          {p.status === 'open' ? (
            <>
              {held?.now && <span className="num">현재 {priceNow(held)} · </span>}
              {`보유 ${s.pnl.openQty.toLocaleString()}주 @ ${formatPrice(s.pnl.avgCost, currency)} · 손절 ${t.currentStop ? formatPrice(t.currentStop, currency) : '—'} `}
              <StopOut t={t} />
            </>
          ) : p.status === 'planned' && t.plan
            ? `계획 ${t.plan.plan_entry ? formatPrice(t.plan.plan_entry, currency) : '—'} / 손절 ${p.original_stop ? formatPrice(p.original_stop, currency) : '—'} · ${t.plan.plan_qty ?? '—'}주`
            : rules
                ? `규칙 ${rules.filter(Boolean).length}/${rules.length}${last ? ` · ${shortDateTime(last.ts)}` : ''}`
                : `복기 전${last ? ` · ${shortDateTime(last.ts)} 청산` : ''}`}
        </div>
      </div>
      <div className="trade-card-side">
        <GradeBadge grade={t.review?.grade} />
        {p.status === 'open' &&
          (held?.now ? (
            <>
              <PnlText value={held.now.r} kind="r" className="strong" />
              <PnlText value={held.now.money} kind="money" currency={currency} className="small" />
            </>
          ) : (
            <span className="small faint">{noValueText(held)}</span>
          ))}
        {(p.status === 'review_pending' || p.status === 'done') && (
          <>
            <PnlText value={s.r} kind="r" className="strong" />
            <PnlText value={s.pnl.realizedNet} kind="money" currency={currency} className="small" />
          </>
        )}
      </div>
    </Entry>
  )
}
