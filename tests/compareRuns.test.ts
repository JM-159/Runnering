// Comparing two runs (src/lib/compareRuns.ts), on made-up runs.

import { describe, expect, test } from 'vitest'
import { compareRuns, flatPace, suggestPartner } from '../src/lib/compareRuns'
import type { Lap, Run } from '../src/lib/types'

/** An easy run on `day` of November 2026, at `pace` s/km and `hr` bpm, 8 km, 5 m of climb per km, 27 °C. */
const run = (day: number, pace: number, hr: number, extra: Partial<Run> = {}): Run => {
  const km = extra.distanceKm ?? 8
  return {
    id: `r${day}`, start: `2026-11-${String(day).padStart(2, '0')}T06:00`, name: `Run ${day}`, place: '', surface: 'outdoor', kind: 'easy',
    distanceKm: km, movingSec: km * pace, elapsedSec: km * pace, avgHr: hr, maxHr: null, cadence: 170, strideM: 0.9,
    gctMs: 260, vertOscCm: 8, elevGainM: km * 5, tempC: 27, calories: 500, zones: [60, 1500, 600, 0, 0], vo2max: 45, efforts: {},
    ...extra,
  } as Run
}
const lap = (sec: number, hr: number, extra: Partial<Lap> = {}): Lap =>
  ({ km: 1, sec, movingSec: sec, hr, maxHr: null, cadence: null, gainM: 0, lossM: 0, gapSec: sec, ...extra })
const text = (c: ReturnType<typeof compareRuns>) => c.points.map(p => p.text).join('\n')

describe('comparing two runs', () => {
  test('the runs come out oldest first whichever way they are picked', () => {
    const a = run(2, 400, 150), b = run(20, 380, 148)
    expect(compareRuns(b, a).runs.map(r => r.id)).toEqual(['r2', 'r20'])
  })
  test('says how far apart, how much longer and how much faster', () => {
    const c = compareRuns(run(2, 400, 150), run(20, 380, 150, { distanceKm: 10 }))
    expect(c.points[0].text).toMatch(/came 18 days after.*2\.0 km longer and 20 s\/km faster/)
  })
  test('more distance per heartbeat on the later run, with nothing to explain it, points to fitness', () => {
    const c = compareRuns(run(2, 400, 150), run(20, 370, 148))
    expect(c.headline).toBe('More distance per heartbeat on the later run')
    expect(text(c)).toMatch(/Nov 20 run covered 10% more distance per heartbeat/)
    expect(text(c)).toMatch(/points to fitness/)
  })
  test('a hillier, hotter earlier run explains its lower distance per heartbeat', () => {
    const c = compareRuns(run(2, 420, 155, { elevGainM: 160, tempC: 32 }), run(20, 390, 150))
    expect(text(c)).toMatch(/Nov 2 route was hillier: 20 m of climb per km against 5 m/)
    expect(text(c)).toMatch(/Nov 2 run was warmer: 32 °C/)
    expect(text(c)).toMatch(/Nov 2 run was hillier and warmer, which likely explains much of the gap/)
  })
  test('less distance per heartbeat, unexplained, suggests the day rather than the route', () => {
    const c = compareRuns(run(2, 380, 148), run(20, 410, 152))
    expect(c.headline).toBe('Less distance per heartbeat on the later run')
    expect(text(c)).toMatch(/sleep, stress, tired legs or the day/)
  })
  test('within 3% per heartbeat reads as the same effort', () => {
    expect(compareRuns(run(2, 400, 150), run(20, 398, 150)).headline).toBe('Much the same effort for the pace')
  })
  test('different kinds of run are flagged', () => {
    const c = compareRuns(run(2, 400, 150), run(20, 300, 172, { kind: 'tempo' }))
    expect(c.headline).toBe('Two different kinds of run')
    expect(text(c)).toMatch(/different kinds of run \(Easy run and Tempo\)/)
  })
  test('how you felt counts as a reason', () => {
    const c = compareRuns(run(2, 380, 148), run(20, 410, 152), { checkIns: { r20: { date: '2026-11-20', tiredness: 3 }, r2: { date: '2026-11-02', tiredness: 1 } } })
    expect(text(c)).toMatch(/very tired after the Nov 20 run, and normal after the other/)
    expect(text(c)).toMatch(/Nov 20 run was more tired, which likely explains/)
  })
  test('heart-rate drift and pacing from the laps', () => {
    const steady = [lap(390, 148), lap(390, 148), lap(390, 149), lap(390, 149), lap(390, 150), lap(390, 150)]
    const drifting = [lap(390, 140), lap(390, 142), lap(390, 145), lap(390, 155), lap(390, 158), lap(390, 160)]
    const c = compareRuns(run(2, 390, 150, { splits: drifting, distanceKm: 6 }), run(20, 390, 149, { splits: steady, distanceKm: 6 }))
    expect(text(c)).toMatch(/Heart-rate drift from the first half to the second: \+11% on Nov 2, \+1% on Nov 20/)
  })
  test('the fastest effort both runs share', () => {
    const c = compareRuns(run(2, 400, 150, { efforts: { '1k': 370, '5k': 1950 } }), run(20, 390, 150, { efforts: { '1k': 360, '5k': 1900 } }))
    expect(text(c)).toMatch(/Fastest 5 km inside each run: 32:30 on Nov 2, 31:40 on Nov 20/)
  })
})

describe('the table', () => {
  const c = compareRuns(run(2, 400, 150, { cadence: 168 }), run(20, 380, 148, { cadence: 174, gctMs: 250 }))
  const row = (label: string) => c.sections.flatMap(s => s.rows).find(r => r.label === label)!
  test('a faster later pace is the later run doing better', () => {
    expect(row('Pace')).toMatchObject({ diff: '20 s/km faster', better: 1 })
  })
  test('measures with no better side say only the change', () => {
    expect(row('Average heart rate')).toMatchObject({ diff: '−2 bpm', better: null })
  })
  test('form: higher cadence and shorter ground contact are better', () => {
    expect(row('Cadence').better).toBe(1)
    expect(row('Ground contact').better).toBe(1)
  })
  test('equal values read as the same, and missing ones as a dash', () => {
    expect(row('Temperature')).toMatchObject({ diff: 'same', better: null })
    expect(c.sections.find(s => s.title === 'How you felt')).toBeUndefined()
  })
})

describe('helpers', () => {
  test('flat-ground pace needs laps over most of the run', () => {
    expect(flatPace(run(2, 400, 150, { distanceKm: 2, splits: [lap(400, 150, { gapSec: 380 }), lap(400, 150, { gapSec: 390 })] }))).toBe(385)
    expect(flatPace(run(2, 400, 150, { distanceKm: 8, splits: [lap(400, 150)] }))).toBeNull()
  })
  test('the suggested partner is the latest earlier run like it', () => {
    const runs = [run(2, 400, 150), run(9, 300, 170, { kind: 'tempo' }), run(12, 400, 150, { distanceKm: 20 }), run(16, 400, 150, { distanceKm: 7 }), run(20, 390, 150)]
    expect(suggestPartner(runs[4], runs)?.id).toBe('r16')
    expect(suggestPartner(runs[0], runs)?.id).toBe('r9') // nothing earlier: any other run
  })
})
