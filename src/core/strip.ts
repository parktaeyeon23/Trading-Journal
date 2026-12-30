/** Layout for the strip plot (one dot per trade on a shared value axis) — pure. */

/** Round tick values covering [lo, hi], always including 0. */
export function niceTicks(lo: number, hi: number, target = 6): number[] {
  const min = Math.min(0, lo)
  const max = Math.max(0, hi)
  if (max === min) return [0]
  const raw = (max - min) / Math.max(1, target)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999)!
  const out: number[] = []
  for (let k = Math.ceil(min / step - 1e-9); k * step <= max + step * 1e-9; k++) out.push(Number((k * step).toPrecision(12)) || 0)
  return out
}

/**
 * Vertical offsets that keep dots of radius r apart while x stays exact:
 * each dot takes the free spot closest to the centre line (offset 0).
 */
export function swarm(xs: number[], r: number, gap = 1): number[] {
  const d = 2 * r + gap
  const order = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b] || a - b)
  const placed: { x: number; y: number }[] = []
  const out = new Array<number>(xs.length).fill(0)
  for (const i of order) {
    const near = placed.filter((p) => xs[i] - p.x < d)
    const spots = [0]
    for (const p of near) {
      const dy = Math.sqrt(Math.max(0, d * d - (xs[i] - p.x) ** 2))
      spots.push(p.y + dy, p.y - dy)
    }
    const free = spots.filter((y) => near.every((p) => (xs[i] - p.x) ** 2 + (y - p.y) ** 2 >= d * d - 1e-6))
    const y = free.reduce((a, b) => (Math.abs(b) < Math.abs(a) - 1e-9 ? b : a), free[0])
    placed.push({ x: xs[i], y })
    out[i] = y
  }
  return out
}
