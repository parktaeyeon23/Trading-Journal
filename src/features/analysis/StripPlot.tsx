import { carrier, type StripRow } from '../../core/story'
import { niceTicks, swarm } from '../../core/strip'
import { hrefFor } from '../../ui/routes'
import { useMedia } from '../../ui/useMedia'
import { useWidth } from '../../ui/useWidth'
import { toneClass } from '../calendar/calText'
import type { Fmt } from './parts'

const LABEL_H = 24

/**
 * One dot per trade on a shared value axis, one row per group. The row button
 * opens the group's trades (keyboard and touch); on wide screens a dot also
 * links to its own trade. Needs at least one point. A ring marks the one trade that carries a row.
 */
export function StripPlot({ rows, sub, fmt, tick, onOpen }: { rows: StripRow[]; sub: (key: string) => string; fmt: Fmt; tick: Fmt; onOpen: (title: string, ids: string[]) => void }) {
  const wide = useMedia('(min-width: 900px)')
  const [ref, width] = useWidth<HTMLDivElement>()
  const all = rows.flatMap((r) => r.points)

  const most = Math.max(...rows.map((r) => r.points.length))
  const r = most <= 12 ? (wide ? 13 : 9) : most <= 40 ? (wide ? 9 : 6) : wide ? 6 : 4
  const best = all.reduce((a, b) => (b.value > a.value ? b : a))
  const worst = all.reduce((a, b) => (b.value < a.value ? b : a))
  const lo = Math.min(0, worst.value)
  const hi = Math.max(0, best.value)
  const pad = r + 8
  const x = (v: number) => pad + ((v - lo) / (hi - lo || 1)) * (width - 2 * pad)
  const ticks = niceTicks(lo, hi, wide ? 6 : 4)

  return (
    <div className="strip">
      {rows.map((row) => {
        const xs = row.points.map((p) => x(p.value))
        const ys = swarm(xs, r)
        const reach = Math.max(0, ...ys.map(Math.abs)) + r + 6
        const height = LABEL_H + reach * 2
        const mid = LABEL_H + reach
        const key = carrier(row)
        // The carrying trade first, then the extremes of the whole chart; a second label only where it fits.
        const labels = [key, best, worst]
          .filter((p, k, list): p is StripRow['points'][number] => !!p && p.value !== 0 && row.points.includes(p) && list.indexOf(p) === k)
          .filter((p, k, list) => list.slice(0, k).every((q) => Math.abs(x(p.value) - x(q.value)) > 150))
        return (
          <div key={row.key} className="strip-row">
            <button type="button" className="strip-key" onClick={() => onOpen(row.label, row.points.map((p) => p.id))} aria-label={`${row.label} ${row.points.length}건 합계 ${fmt(row.total)}, 트레이드 보기`}>
              <span className="strip-name">{row.label}</span>
              <span className="strip-sub">{sub(row.key)}</span>
            </button>
            <span className={`strip-total ${toneClass(row.total)}`}>{fmt(row.total)}</span>
            <div className="strip-plot">
              <svg width={width} height={height} aria-hidden="true">
                {ticks.map((t) => (
                  <line key={t} x1={x(t)} x2={x(t)} y1={0} y2={height} className={t === 0 ? 'strip-zero' : 'strip-grid'} />
                ))}
                {row.points.map((p, k) => {
                  const dot = <circle cx={xs[k]} cy={mid + ys[k]} r={r} className={p.value > 0 ? 'dot-win' : p.value < 0 ? 'dot-loss' : 'dot-flat'} />
                  return wide ? (
                    <a key={p.id} href={hrefFor('trades', p.id)} tabIndex={-1}>
                      <title>{`${p.name} ${fmt(p.value)}`}</title>
                      {dot}
                    </a>
                  ) : (
                    <g key={p.id}>{dot}</g>
                  )
                })}
                {key && <circle cx={x(key.value)} cy={mid + ys[row.points.indexOf(key)]} r={r + 4} className="strip-ring" />}
                {labels.map((p) => {
                  const at = x(p.value)
                  const anchor = at < 70 ? 'start' : at > width - 70 ? 'end' : 'middle'
                  return (
                    <text key={p.id} x={anchor === 'start' ? 2 : anchor === 'end' ? width - 2 : at} y={17} textAnchor={anchor} className="strip-label">
                      {p.name} {tick(p.value)}
                    </text>
                  )
                })}
              </svg>
            </div>
          </div>
        )
      })}
      <div className="strip-row strip-axis" aria-hidden="true">
        <div className="strip-plot" ref={ref}>
          <svg width={width} height={24}>
            {ticks.map((t) => (
              <text key={t} x={x(t)} y={17} textAnchor={x(t) < 24 ? 'start' : x(t) > width - 24 ? 'end' : 'middle'}>
                {t === 0 ? '0' : tick(t)}
              </text>
            ))}
          </svg>
        </div>
      </div>
    </div>
  )
}
