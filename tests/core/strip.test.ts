import { describe, expect, it } from 'vitest'
import { niceTicks, swarm } from '../../src/core/strip'

describe('niceTicks', () => {
  it('uses round steps and always includes zero', () => {
    expect(niceTicks(-2.1, 3.3)).toEqual([-2, -1, 0, 1, 2, 3])
    expect(niceTicks(1, 4, 4)).toEqual([0, 1, 2, 3, 4])
    expect(niceTicks(-1_450_000, 5_320_000, 4)).toEqual([0, 2_000_000, 4_000_000])
    expect(niceTicks(0, 0)).toEqual([0])
  })
})

describe('swarm', () => {
  it('leaves separate dots on the centre line', () => {
    expect(swarm([0, 50, 100], 8)).toEqual([0, 0, 0])
  })
  it('never overlaps, even for 200 crowded dots', () => {
    const xs = Array.from({ length: 200 }, (_, i) => (i * 37) % 120)
    const ys = swarm(xs, 5)
    for (let i = 0; i < xs.length; i++) for (let j = 0; j < i; j++) expect(Math.hypot(xs[i] - xs[j], ys[i] - ys[j])).toBeGreaterThanOrEqual(10.99)
  })
})
