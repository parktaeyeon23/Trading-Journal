import { stopOutR } from './stopOut'
import { useState } from 'react'
import { readBuyCheck } from '../../core/buyChecks'
import { formatMoney, formatPct, formatPrice } from '../../core/format'
import { entrySide } from '../../core/pnl'
import { setupCheckFor } from '../../core/setupGrade'
import { firstTarget, TARGET_R, targetTaken } from '../../core/target'
import { Chartbook } from '../chartbook/Chartbook'
import { useData } from '../../data/dataStore'
import { loadTrade, TRADE_ENTITIES } from '../../data/trades'
import type { Fill, StopChange } from '../../data/types'
import { PencilIcon } from '../../ui/icons'
import { hrefFor, navigate } from '../../ui/routes'
import { GradeBadge, PnlText, SetupGradeChip } from '../../ui/TradeBits'
import { currencyOf, shortDateTime, STATUS_LABEL } from '../../ui/tradeText'
import { useRepoQuery } from '../../ui/useRepoQuery'
import { BuyCheckSummary } from './BuyChecklist'
import { DeleteSheet } from './DeleteSheet'
import { FillSheet } from './FillSheet'
import { FillTimeSheet } from './FillTimeSheet'
import { asOf, noValueText, priceNow } from './holdingsText'
import { PlanSheet } from './PlanSheet'
import { ReviewForm } from './ReviewForm'
import { SetupCheckSummary } from './SetupChecklist'
import { SplitNote } from './SplitNote'
import { SplitSheet } from './SplitSheet'
import { StopSheet } from './StopSheet'
import { useHoldings } from './useHoldings'

type Open = null | { kind: 'plan' } | { kind: 'fill'; side: 'buy' | 'sell'; fill?: Fill } | { kind: 'stop'; move?: StopChange } | { kind: 'times' } | { kind: 'split' } | { kind: 'delete' }

export function TradeDetail({ id }: { id: string }) {
  const trade = useRepoQuery((r) => loadTrade(r, id), [id], { on: TRADE_ENTITIES })
  const [open, setOpen] = useState<Open>(null)
  const configured = useData((s) => !!s.config)
  const held = useHoldings()?.byId.get(id)

  if (trade === undefined) return <p className="empty">불러오는 중…</p>
  if (trade === null)
    return (
      <>
        <a href={hrefFor('trades')} className="back-link">
          ‹ 트레이드 목록
        </a>
        <p className="empty">이 트레이드를 찾을 수 없습니다. 삭제됐거나 아직 동기화되지 않았을 수 있습니다.</p>
      </>
    )

  const { position: p, summary: s } = trade
  const currency = currencyOf(p.market)
  const closed = p.status === 'review_pending' || p.status === 'done'
  const inSide = entrySide(p.direction)
  const outSide = inSide === 'buy' ? 'sell' : 'buy'
  const close = () => setOpen(null)
  const buyCheck = readBuyCheck(trade.plan?.pre_condition)
  const setupCheck = setupCheckFor(trade.plan?.pre_condition, p.setup)
  // Planned size until the first fill, then what was actually bought.
  const target = closed ? null : firstTarget({ direction: p.direction, entry: s.firstEntry ?? trade.plan?.plan_entry, stop: p.original_stop, qty: s.pnl.entryQty || trade.plan?.plan_qty })
  const targetDone = !!target && targetTaken(p.direction, trade.fills, target.price)
  const hasStages = trade.fills.some((f) => f.pyramid_stage)

  return (
    <>
      <a href={hrefFor('trades')} className="back-link">
        ‹ 트레이드 목록
      </a>

      <header className="card trade-head">
        <div>
          <div className="row wrap">
            <h1 className="trade-title">{p.ticker}</h1>
            <span className="chip">
              {p.market} · {p.direction === 'long' ? '롱' : '숏'}
            </span>
            {p.setup && <span className="chip">{p.setup}</span>}
            <SetupGradeChip grade={setupCheck?.grade} />
            <span className={`chip chip-status-${p.status}`}>{STATUS_LABEL[p.status]}</span>
            {p.no_plan && <span className="chip chip-bad">무계획 진입</span>}
          </div>
          {p.ticker_name && <div className="help">{p.ticker_name}</div>}
        </div>
        <div className="trade-head-stats">
          {trade.review?.grade && (
            <div className="stat-box">
              <div className="field-label">실행 등급</div>
              <GradeBadge grade={trade.review.grade} size="large" />
            </div>
          )}
          {s.pnl.openQty > 0 && (
            <>
              <div className="stat-box">
                <div className="field-label">보유</div>
                <span className="num stat-big">{s.pnl.openQty.toLocaleString()}주</span>
                <span className="num small faint">@ {formatPrice(s.pnl.avgCost, currency)}</span>
              </div>
              <div className="stat-box">
                <div className="field-label">평가손익{held?.now ? ` · ${asOf([held])}` : ''}</div>
                {held?.now ? (
                  <>
                    <PnlText value={held.now.r} kind="r" className="stat-big" />
                    <PnlText value={held.now.money} kind="money" currency={currency} />
                    <span className="num small faint">{priceNow(held)}</span>
                  </>
                ) : (
                  <span className="small faint">{noValueText(held)}</span>
                )}
              </div>
              <div className="stat-box">
                <div className="field-label">손절 시</div>
                <PnlText value={stopOutR(trade)} kind="r" className="stat-big" />
                <span className="num small faint">손절 {trade.currentStop ? formatPrice(trade.currentStop, currency) : '—'}</span>
              </div>
            </>
          )}
          {(closed || s.pnl.exitQty > 0) && (
            <div className="stat-box">
              <div className="field-label">{closed ? '결과' : '실현'}</div>
              <PnlText value={s.r} kind="r" className="stat-big" />
              <PnlText value={s.pnl.exitQty ? s.pnl.realizedNet : null} kind="money" currency={currency} />
            </div>
          )}
        </div>
      </header>

      <div className="detail-grid">
        <div className="stack">
          <section className="card stack" aria-labelledby="plan-title">
            <div className="row">
              <h2 id="plan-title" className="section-title">
                계획
              </h2>
              <button type="button" className="btn btn-secondary btn-small push-right" onClick={() => setOpen({ kind: 'plan' })}>
                {trade.plan ? '편집' : '계획 추가'}
              </button>
            </div>
            {trade.plan ? (
              <>
                {trade.plan.thesis && (
                  <p className="para">
                    <span className="faint">진입 근거</span> · {trade.plan.thesis}
                  </p>
                )}
                {trade.plan.invalidation && (
                  <p className="para">
                    <span className="faint">무효화</span> · {trade.plan.invalidation}
                  </p>
                )}
                <dl className="tiles">
                  <Tile label="계획 진입" value={trade.plan.plan_entry ? formatPrice(trade.plan.plan_entry, currency) : '—'} />
                  <Tile label="원 손절" value={p.original_stop ? formatPrice(p.original_stop, currency) : '—'} />
                  <Tile label="계획 수량" value={trade.plan.plan_qty ? `${trade.plan.plan_qty.toLocaleString()}주` : '—'} />
                  <Tile label="RPT · 1R" value={`${trade.plan.rpt_pct ? formatPct(trade.plan.rpt_pct) : '—'} · ${s.oneR ? formatMoney(s.oneR, currency, false) : '—'}`} />
                </dl>
                {target && (
                  <p className="help">
                    {targetDone ? (
                      <>
                        {TARGET_R}R 익절 완료 · 목표가 <b className="num">{formatPrice(target.price, currency)}</b>
                      </>
                    ) : (
                      <>
                        {TARGET_R}R 도달 <b className="num">{formatPrice(target.price, currency)}</b>에서 1/3 <b className="num">{(s.pnl.openQty ? Math.min(target.qty, s.pnl.openQty) : target.qty).toLocaleString()}주</b>{' '}
                        {outSide === 'buy' ? '매수' : '매도'}
                      </>
                    )}
                  </p>
                )}
                {trade.plan.target_rule && <p className="help">목표·익절: {trade.plan.target_rule}</p>}
                {buyCheck && <BuyCheckSummary check={buyCheck} />}
                {setupCheck && <SetupCheckSummary check={setupCheck} />}
              </>
            ) : (
              <p className="help">계획 없이 시작한 트레이드입니다. 지금 계획을 적어도 무계획 진입 표시는 남습니다.</p>
            )}
          </section>

          <section className="card stack" aria-labelledby="fills-title">
            <div className="row wrap">
              <h2 id="fills-title" className="section-title">
                체결
              </h2>
              <button type="button" className="btn btn-secondary btn-small push-right accent-outline" onClick={() => setOpen({ kind: 'fill', side: inSide })}>
                + {inSide === 'buy' ? '매수' : '매도'}
              </button>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setOpen({ kind: 'fill', side: outSide })} disabled={s.pnl.openQty <= 0}>
                + {outSide === 'buy' ? '매수' : '매도'}
              </button>
            </div>
            {trade.fills.length ? (
              <div className="table-wrap">
                <table className="table fills-table">
                  <thead>
                    <tr>
                      <th>일시</th>
                      <th>구분</th>
                      <th className="r">가격</th>
                      <th className="r">수량</th>
                      {hasStages && <th>단계</th>}
                      <th aria-label="수정" />
                    </tr>
                  </thead>
                  <tbody>
                    {trade.fills.map((f) => (
                      <tr key={f.id}>
                        <td className="num">{shortDateTime(f.ts)}</td>
                        <td className={f.side === 'buy' ? 'profit' : 'loss'}>{f.side === 'buy' ? '매수' : '매도'}</td>
                        <td className="num r">{formatPrice(f.price, currency)}</td>
                        <td className="num r">{f.qty.toLocaleString()}</td>
                        {hasStages && <td>{f.side === inSide && f.pyramid_stage ? `${f.pyramid_stage}차` : ''}</td>}
                        <td className="r">
                          <button type="button" className="icon-btn small-icon edit-btn" aria-label={`${shortDateTime(f.ts)} ${f.side === 'buy' ? '매수' : '매도'} 수정`} onClick={() => setOpen({ kind: 'fill', side: f.side, fill: f })}>
                            <PencilIcon size={15} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="help">아직 체결이 없습니다. 진입하면 + {inSide === 'buy' ? '매수' : '매도'}로 기록하세요.</p>
            )}
            <div className="row wrap help">
              {s.pnl.openQty > 0 && (
                <span>
                  보유 <b className="num">{s.pnl.openQty.toLocaleString()}주</b> · 평균 <b className="num">{formatPrice(s.pnl.avgCost, currency)}</b>
                </span>
              )}
              {s.entryDeviationPct !== null && (
                <span>
                  진입가 괴리 <b className="num">{s.entryDeviationPct >= 0 ? '+' : ''}{formatPct(s.entryDeviationPct, 1)}</b>
                </span>
              )}
              {s.qtyDeviationPct !== null && (
                <span>
                  수량 괴리 <b className="num">{s.qtyDeviationPct >= 0 ? '+' : ''}{formatPct(s.qtyDeviationPct, 0)}</b>
                </span>
              )}
              {s.pnl.feesTotal > 0 && (
                <span>
                  비용 <b className="num">{formatMoney(s.pnl.feesTotal, currency, false)}</b>
                </span>
              )}
            </div>
            {trade.fills.length > 0 && <SplitNote trade={trade} onConvert={() => setOpen({ kind: 'split' })} />}
            {configured && trade.fills.length > 0 && (
              <div className="row wrap">
                <span className="help" style={{ margin: 0 }}>
                  체결가로 실제 체결 시각을 찾습니다.
                </span>
                <button type="button" className="btn btn-secondary btn-small push-right" onClick={() => setOpen({ kind: 'times' })}>
                  시각 보정
                </button>
              </div>
            )}
          </section>

          <section className="card stack" aria-labelledby="stop-title">
            <div className="row">
              <h2 id="stop-title" className="section-title">
                손절
              </h2>
              <button type="button" className="btn btn-secondary btn-small push-right" onClick={() => setOpen({ kind: 'stop' })} disabled={closed}>
                손절 이동
              </button>
            </div>
            <p className="help" style={{ margin: 0 }}>
              지금 <b className="num">{trade.currentStop ? formatPrice(trade.currentStop, currency) : '—'}</b> · 원 손절{' '}
              <b className="num">{p.original_stop ? formatPrice(p.original_stop, currency) : '—'}</b> (R 기준)
            </p>
            {trade.stops.length > 0 && (
              <ul className="log">
                {trade.stops.map((m, i) => {
                  // The stop it replaced, in time order (a move recorded later may sit in between).
                  const prev = i > 0 ? trade.stops[i - 1].new_stop : (p.original_stop ?? null)
                  return (
                    <li key={m.id}>
                      <span className="num faint">{shortDateTime(m.ts)}</span>
                      <span className="num">
                        {prev ? formatPrice(prev, currency) : '—'} → {formatPrice(m.new_stop, currency)}
                      </span>
                      {m.reason && <span className="log-detail">{m.reason}</span>}
                      <button type="button" className="icon-btn small-icon edit-btn push-right" aria-label={`${shortDateTime(m.ts)} 손절 이동 수정`} onClick={() => setOpen({ kind: 'stop', move: m })}>
                        <PencilIcon size={15} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>

        <div className="stack">
          <Chartbook trade={trade} />

          <section className="card stack" aria-labelledby="review-title">
            <h2 id="review-title" className="section-title">
              복기
            </h2>
            {closed ? <ReviewForm key={p.id} trade={trade} /> : <p className="help">전량 청산하면 복기를 쓸 수 있습니다.</p>}
          </section>
        </div>
      </div>

      <div className="delete-zone">
        <p className="help">잘못 입력했거나 실행하지 않은 트레이드는 삭제할 수 있습니다. 나중에 복구할 수 있습니다.</p>
        <button type="button" className="btn btn-secondary danger-outline" onClick={() => setOpen({ kind: 'delete' })}>
          이 트레이드 삭제
        </button>
      </div>

      {open?.kind === 'delete' && <DeleteSheet trades={[trade]} onClose={close} onDeleted={() => navigate('trades')} />}
      {open?.kind === 'plan' && <PlanSheet trade={trade} onClose={close} />}
      {open?.kind === 'fill' && <FillSheet key={open.fill?.id ?? open.side} trade={trade} side={open.side} fill={open.fill} onClose={close} />}
      {open?.kind === 'split' && <SplitSheet trade={trade} onClose={close} />}
      {open?.kind === 'times' && <FillTimeSheet trade={trade} onClose={close} onEdit={(fill) => setOpen({ kind: 'fill', side: fill.side, fill })} />}
      {open?.kind === 'stop' && <StopSheet key={open.move?.id ?? 'new'} trade={trade} move={open.move} onClose={close} />}
    </>
  )
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="tile">
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
    </div>
  )
}
