// Run analyses (src/lib/runAnalysis.ts), on made-up runs.

import { describe, expect, test } from 'vitest'
import { mergeSaved, rebase } from '../src/lib/merge'
import { ANSWERS, analyseRun, climbHeartRate, isClimb, similarRuns } from '../src/lib/runAnalysis'
import type { Saved } from '../src/lib/store'
import type { Lap, PlannedRun, Run } from '../src/lib/types'

/** An easy run on `day` (days into November 2026), at `pace` s/km and `hr` bpm. */
const run = (day: number, pace: number, hr: number, extra: Partial<Run> = {}): Run => {
  const km = extra.distanceKm ?? 8
  return {
    id: `r${day}`, start: `2026-11-${String(day).padStart(2, '0')}T06:00`, name: '', place: '', surface: 'outdoor', kind: 'easy',
    distanceKm: km, movingSec: km * pace, elapsedSec: km * pace, avgHr: hr, maxHr: null, cadence: null, strideM: null,
    gctMs: null, vertOscCm: null, elevGainM: 40, tempC: 27, calories: 0, zones: null, vo2max: null, efforts: {},
    ...extra,
  } as Run
}
/** Five ordinary easy runs before 20 November: 6:30 /km at 150 bpm, 5 m of climb per km, 27 °C. */
const usual = [2, 5, 9, 12, 16].map(d => run(d, 390, 150))
const lap = (sec: number, hr: number, extra: Partial<Lap> = {}): Lap =>
  ({ km: 1, sec, movingSec: sec, hr, maxHr: null, cadence: null, gainM: 0, lossM: 0, gapSec: sec, ...extra })

describe('comparing with your usual runs', () => {
  test('only earlier runs of the same kind and surface, newest first', () => {
    const today = run(20, 390, 150)
    const others = [...usual, run(18, 300, 170, { kind: 'tempo' }), run(19, 390, 150, { surface: 'treadmill' }), run(25, 390, 150)]
    expect(similarRuns(today, others).map(r => r.id)).toEqual(['r16', 'r12', 'r9', 'r5', 'r2'])
  })
  test('an ordinary run says so and asks nothing', () => {
    const a = analyseRun(run(20, 392, 151), usual, [])
    expect(a.headline).toMatch(/typical easy run/)
    expect(a.question).toBeNull()
  })
  test('slower at the same heart rate, with nothing to explain it, asks why', () => {
    const a = analyseRun(run(20, 450, 152), usual, [])
    expect(a.headline).toMatch(/Harder/)
    expect(a.points.some(p => /Not the terrain/.test(p.text))).toBe(true)
    expect(a.points.some(p => /Not the heat/.test(p.text))).toBe(true)
    expect(a.question?.key).toBe('harder')
  })
  test('a hilly route explains it, so there is no question', () => {
    const a = analyseRun(run(20, 450, 152, { elevGainM: 160 }), usual, [])
    expect(a.points.some(p => /A hilly route: 160 m/.test(p.text))).toBe(true)
    expect(a.question).toBeNull()
  })
  test('heat explains it too', () => {
    const a = analyseRun(run(20, 450, 152, { tempC: 32 }), usual, [])
    expect(a.points.some(p => /Warmer than usual: 32 °C/.test(p.text))).toBe(true)
    expect(a.question).toBeNull()
  })
  test('so do walk breaks', () => {
    const walks = [{ atKm: 3, atSec: 1200, km: 0.1, sec: 90, hr: 120, stand: false }]
    const a = analyseRun(run(20, 450, 152, { walks }), usual, [])
    expect(a.points.some(p => /1 walk break, 2 min/.test(p.text))).toBe(true)
    expect(a.question).toBeNull()
  })
  test('long stops are mentioned', () => {
    const a = analyseRun(run(20, 390, 150, { elapsedSec: 8 * 390 + 900 }), usual, [])
    expect(a.points.some(p => /stopped for 15 min/.test(p.text))).toBe(true)
  })
  test('more distance per heartbeat than usual reads as easier, and asks how it felt', () => {
    const a = analyseRun(run(20, 360, 145), usual, [])
    expect(a.headline).toMatch(/Easier/)
    expect(a.question?.key).toBe('easier')
  })
  test('too few similar runs: it says so rather than compare', () => {
    const a = analyseRun(run(20, 450, 152), usual.slice(0, 2), [])
    expect(a.points[0].text).toMatch(/Too few recent easy and long runs/)
    expect(a.question).toBeNull()
  })
})

describe('the laps', () => {
  test('heart rate rising at the same flat-ground pace is drift, and asks about drinks and heat', () => {
    const splits = [lap(390, 140), lap(390, 142), lap(390, 144), lap(390, 152), lap(390, 156), lap(390, 158)]
    const a = analyseRun(run(20, 390, 150, { splits, distanceKm: 6 }), usual, [])
    expect(a.points.some(p => /Heart rate rose/.test(p.text))).toBe(true)
    expect(a.question?.key).toBe('drift')
  })
  test('a faster second half on flat-ground pace is a strong finish', () => {
    const splits = [lap(400, 150), lap(400, 150), lap(400, 150), lap(370, 150), lap(370, 150), lap(370, 150)]
    expect(analyseRun(run(20, 385, 150, { splits, distanceKm: 6 }), usual, []).points.some(p => /A strong finish/.test(p.text))).toBe(true)
  })
  test('the biggest climb is named by its km, and elevation adds up the laps', () => {
    const splits = [lap(390, 150, { gainM: 2, lossM: 1 }), lap(430, 160, { gainM: 25, lossM: 0, gapSec: 380 }), lap(370, 150, { gainM: 0, lossM: 24 }), lap(390, 150)]
    const a = analyseRun(run(20, 395, 152, { splits, distanceKm: 4 }), usual, [])
    expect(a.points.some(p => /biggest climb was km 2: 25 m up, at 160 bpm/.test(p.text))).toBe(true)
    expect(a.elevation).toMatchObject({ gainM: 27, lossM: 25 })
  })
  test('each elevation lap keeps its heart rate and pace for the chart', () => {
    const splits = [lap(390, 148, { gainM: 2, lossM: 1 }), lap(430, 162, { gainM: 25, lossM: 0, gapSec: 380 })]
    const a = analyseRun(run(20, 410, 155, { splits, distanceKm: 2 }), usual, [])
    expect(a.elevation!.laps[1]).toMatchObject({ hr: 162, movingSec: 430, gapSec: 380 })
  })
  test('heart rate on climbing km against the rest, weighted by distance', () => {
    const el = (km: number, gainM: number, hr: number | null) => ({ km, gainM, lossM: 0, hr, movingSec: 390 * km, gapSec: null })
    expect(climbHeartRate([el(1, 2, 140), el(1, 20, 160), el(1, 9, 156), el(0.5, 0, 150)]))
      .toEqual({ climbKm: 2, climbHr: 158, otherHr: 143 })
    expect(climbHeartRate([el(1, 2, 140), el(1, 3, 142)])).toBeNull() // no climbs
    expect(climbHeartRate([el(1, 2, 140), el(1, 20, null)])).toBeNull() // no heart rate on the climb
    expect(isClimb(el(0.5, 4, 150))).toBe(true) // 8 m per km on a half-km lap
  })
  test('no laps: no elevation profile', () => {
    expect(analyseRun(run(20, 390, 150), usual, []).elevation).toBeNull()
  })
})

describe('the plan', () => {
  const plan = (kind: PlannedRun['kind'], km: number): PlannedRun[] => [{ id: 'p', date: '2026-11-20', kind, distanceKm: km, note: '', why: '' } as PlannedRun]
  test('a run that matches the planned session says so', () => {
    const a = analyseRun(run(20, 390, 150), usual, plan('easy', 8))
    expect(a.points.some(p => /As planned/.test(p.text))).toBe(true)
    expect(a.question).toBeNull()
  })
  test('a much longer run than planned asks why', () => {
    expect(analyseRun(run(20, 390, 150, { distanceKm: 14 }), usual, plan('easy', 8)).question?.key).toBe('plan')
  })
  test('a run on a strength day asks why', () => {
    const a = analyseRun(run(20, 390, 150), usual, plan('strength', 0))
    expect(a.points.some(p => /strength session that day/.test(p.text))).toBe(true)
    expect(a.question?.key).toBe('plan')
  })
})

describe('answers', () => {
  test('every option has words to show back', () => {
    expect(ANSWERS.harder.sleep).toBe('Short sleep')
    expect(ANSWERS.plan.swap).toBe('Swapped days')
  })
  test('answers from two browsers are combined key by key', () => {
    const base = { races: [], userRuns: [], planned: [], hiddenRunIds: [], hiddenRaceIds: [], profile: { name: 'Me' } } as unknown as Saved
    const a = { ...base, runNotes: { r1: { date: '2026-11-01', question: 'harder', answer: 'sleep' } } }
    const b = { ...base, runNotes: { r2: { date: '2026-11-02', question: 'plan', answer: 'swap' } } }
    expect(Object.keys(mergeSaved(a, b).runNotes!).sort()).toEqual(['r1', 'r2'])
    expect(Object.keys(rebase(base, a, b).runNotes!).sort()).toEqual(['r1', 'r2'])
  })
})
