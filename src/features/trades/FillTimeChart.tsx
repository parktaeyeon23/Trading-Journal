import type { CalMarket } from '../../core/calendar'
import { BAR_SECONDS, sessionOf } from '../../core/chartData'
import type { TimeBar } from '../../core/fillTimes'
import { useWidth } from '../../ui/useWidth'
import { localTime, priceText } from './fillTimeText'

const H = 190
const TOP = 18
const BOTTOM = 22

interface Props {
  /** One day's bars, in order. */
  bars: TimeBar[]
  market: CalMarket
  price: number
  /** Starts of the bars that traded at the price. */
  candidates: number[]
  selected: number | null
  /** The time on record (epoch seconds). */
  recorded: number
  onPick: (barStart: number) => void
}

/**
 * A day of 5-minute high–low bars with the ones that traded at the fill price
 * in ink. A tap picks the nearest of those; the list under it does the same
 * for keyboards, so the drawing itself is hidden from screen readers.
 */
export function FillTimeChart({ bars, market, price, candidates, selected, recorded, onPick }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>(500)
  const right = 58
  const plot = width - right
  const t0 = bars[0].t
  const t1 = bars[bars.length - 1].t + BAR_SECONDS
  const lo = Math.min(price, ...bars.map((b) => b.low))
  const hi = Math.max(price, ...bars.map((b) => b.high))
  const x = (t: number) => ((t - t0) / (t1 - t0)) * plot
  const y = (p: number) => TOP + ((hi - p) / (hi - lo || 1)) * (H - TOP - BOTTOM)
  const step = plot / ((t1 - t0) / BAR_SECONDS)
  const hit = new Set(candidates)
  const inDay = recorded >= t0 && recorded < t1

  // Hour marks, thinned to what fits.
  const hours: number[] = []
  const every = 3600 * Math.max(1, Math.ceil(((t1 - t0) / 3600) * (60 / plot)))
  for (let t = Math.ceil(t0 / 3600) * 3600; t < t1; t += every) hours.push(t)

  return (
    <div ref={ref} className="time-chart">
      <svg
        width={width}
        height={H}
        aria-hidden="true"
        onClick={(e) => {
          if (!candidates.length) return
          const at = t0 + ((e.clientX - e.currentTarget.getBoundingClientRect().left) / plot) * (t1 - t0) - BAR_SECONDS / 2
          onPick(candidates.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a)))
        }}
      >
        {bars.map((b) => sessionOf(b.t, market) !== 'regular' && <rect key={`s${b.t}`} x={x(b.t)} y={TOP} width={step + 0.5} height={H - TOP - BOTTOM} className="time-extended" />)}
        {candidates.map((t) => (
          <rect key={`c${t}`} x={x(t)} y={TOP} width={Math.max(step, 2)} height={H - TOP - BOTTOM} className="time-band" />
        ))}
        {hours.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={TOP} y2={H - BOTTOM} className="time-grid" />
            <text x={x(t)} y={H - 6} textAnchor={x(t) < 18 ? 'start' : 'middle'} className="time-label">
              {localTime(t).split(' ')[1]}
            </text>
          </g>
        ))}
        {bars.map((b) => (
          <line key={b.t} x1={x(b.t) + step / 2} x2={x(b.t) + step / 2} y1={y(b.high) - 0.5} y2={y(b.low) + 0.5} strokeWidth={Math.min(5, Math.max(1, step * 0.65))} className={hit.has(b.t) ? 'time-hit' : 'time-bar'} />
        ))}
        <line x1={0} x2={plot} y1={y(price)} y2={y(price)} className="time-price" />
        <text x={plot + 5} y={y(price) + 4} className="time-price-label">
          {priceText(price, market)}
        </text>
        {inDay && (
          <g>
            <line x1={x(recorded)} x2={x(recorded)} y1={TOP} y2={H - BOTTOM} className="time-recorded" />
            <text x={Math.min(Math.max(x(recorded), 26), plot - 26)} y={12} textAnchor="middle" className="time-label">
              적힌 시각
            </text>
          </g>
        )}
        {selected !== null && selected >= t0 && selected < t1 && <circle cx={x(selected) + step / 2} cy={y(price)} r={7} className="time-selected" />}
      </svg>
    </div>
  )
}
