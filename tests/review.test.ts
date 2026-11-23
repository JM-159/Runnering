// Race reviews (src/lib/review.ts): blocks by the race's km markers, Garmin's walk breaks, and
// reading back the strategy you ran, on made-up races.

import { describe, expect, test } from 'vitest'
import { mergeBreaks, reviewRace, reviewTimeAt } from '../src/lib/review'
import type { Lap, WalkBreak } from '../src/lib/types'

const lap = (sec: number, km = 1, extra: Partial<Lap> = {}): Lap =>
  ({ km, sec, movingSec: sec, hr: 160, maxHr: 170, cadence: 170, gainM: 0, lossM: 0, gapSec: null, ...extra })
const piece = (atKm: number, atSec: number, sec: number, stand = false): WalkBreak => ({ atKm, atSec, km: sec * 0.0015, sec, hr: 150, stand })

/** A made-up half: 1 km laps at 5:30, 30 s walk breaks at km 5 and 10, the first 5 and last 3 laps at the paces given. */
function half(start: number, finish: number) {
  const laps: Lap[] = []
  for (let k = 0; k < 21; k++) laps.push(lap((k < 5 ? start : k >= 18 ? finish : 330) + (k === 5 || k === 10 ? 30 : 0)))
  laps.push(lap(0.0975 * finish, 0.0975))
  const walks: WalkBreak[] = [
    { atKm: 5, atSec: 5 * start, km: 0.03, sec: 30, hr: 140, stand: false },
    { atKm: 10, atSec: 5 * start + 5 * 330 + 30, km: 0.03, sec: 30, hr: 140, stand: false },
  ]
  return reviewRace(laps, 21.0975, null, { walks })!
}

describe('merging Garmin walk pieces into breaks', () => {
  const m = mergeBreaks([piece(5, 1800, 18), piece(5.02, 1819, 1, true), piece(5.03, 1821, 7), piece(8, 2900, 3), piece(10, 3600, 50), piece(10.2, 3690, 20), piece(15, 5000, 30)])
  test('pieces under 45 s apart join, and a 3 s blip is dropped', () => {
    expect(m).toHaveLength(3)
    expect(m[0].sec).toBeCloseTo(28)
    expect(m[1].sec).toBeCloseTo(110)
    expect(m[1].atKm).toBe(10)
  })
  test('a break spent mostly standing is marked', () => {
    expect(mergeBreaks([piece(1, 100, 10, true), piece(1.01, 111, 2)])[0].stood).toBe(true)
  })
})

describe('reviewing a race', () => {
  const a = half(330, 300)
  test('blocks add up to the finish time and end at the race distance', () => {
    expect(a.blocks.reduce((s, b) => s + b.sec, 0)).toBeCloseTo(a.totalSec, 0)
    expect(a.halves[0] + a.halves[1]).toBeCloseTo(a.totalSec, 0)
    expect(a.blocks[a.blocks.length - 1].toKm).toBeCloseTo(21.0975, 6)
  })
  test('finds the walk breaks, each in its block, and the laps they fall in', () => {
    expect(a.breaks).toHaveLength(2)
    expect(a.breakSec).toBe(60)
    expect(a.blocks[1].breaks).toBe(1)
    expect(a.blocks[2].breaks).toBe(1)
    expect(a.laps[5].walked && a.laps[10].walked && !a.laps[6].walked).toBe(true)
  })
  test('running pace leaves the walk breaks out', () => {
    expect(Math.abs(a.blocks[1].runPaceSec - 330)).toBeLessThan(6)
  })
  test('time at a km of race distance', () => {
    expect(reviewTimeAt(a, 21.0975)).toBeCloseTo(a.totalSec, 2)
    expect(Math.abs(reviewTimeAt(a, 1) - 330)).toBeLessThan(1)
  })
  test('a strategy plan lines up with the blocks', () => {
    const laps = Array.from({ length: 21 }, () => lap(330)).concat(lap(32, 0.0975))
    const plan = [5, 10, 15, 20, 21.0975].map((k, i) => ({ toKm: k, elapsedSec: [1650, 3300, 4950, 6600, 6970][i] }))
    expect(reviewRace(laps, 21.0975, plan)!.blocks.map(b => b.planSec)).toEqual([1650, 1650, 1650, 1650, 370])
  })
  test('no laps gives no review; no walk data gives no breaks and no reading', () => {
    expect(reviewRace([], 21.1)).toBeNull()
    const plain = reviewRace([lap(330), lap(330)], 2)!
    expect(plain.breaks).toBeNull()
    expect(plain.ran).toBeNull()
  })
  test('without walk data, a lap with a cadence drop and a slower pace counts as walked', () => {
    const laps = Array.from({ length: 10 }, (_, i) => lap(i === 4 ? 380 : 330, 1, { cadence: i === 4 ? 150 : 170 }))
    expect(reviewRace(laps, 10)!.walked.laps).toEqual([5])
  })
})

describe('the strategy you ran', () => {
  test('even start and fast finish read as a negative split', () => {
    const r = half(330, 300).ran!
    expect([r.start, r.finish, r.scheme]).toEqual(['even', 'fast', 'negative'])
  })
  test('a steady start alone is a steady start, not a negative split', () => {
    const r = half(345, 330).ran!
    expect([r.start, r.finish, r.scheme]).toEqual(['steady', 'held', 'steady'])
  })
  test('a quick start that fades fits none of the planner schemes', () => {
    const r = half(310, 360).ran!
    expect([r.start, r.finish, r.scheme]).toEqual(['quick', 'faded', null])
  })
})
