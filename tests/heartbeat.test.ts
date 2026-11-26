// Distance per heartbeat on easy runs (src/lib/heartbeat.ts), on made-up runs.

import { describe, expect, test } from 'vitest'
import { heartbeatTrend, metresPerBeat } from '../src/lib/heartbeat'
import type { Run } from '../src/lib/types'
import { dayKey } from './fixtures'

const TODAY = new Date(2026, 10, 26)

/** An easy run `daysAgo` days before TODAY, at `pace` s/km and `hr` bpm. */
const run = (daysAgo: number, pace: number, hr: number, extra: Partial<Run> = {}): Run => {
  const d = new Date(TODAY)
  d.setDate(d.getDate() - daysAgo)
  const km = extra.distanceKm ?? 8
  return {
    id: `r${daysAgo}`, start: `${dayKey(d)}T06:00`, name: '', place: '', surface: 'outdoor', kind: 'easy',
    distanceKm: km, movingSec: km * pace, elapsedSec: km * pace, avgHr: hr, maxHr: null, cadence: null, strideM: null,
    gctMs: null, vertOscCm: null, elevGainM: null, tempC: null, calories: 0, zones: null, vo2max: null, efforts: {},
    ...extra,
  } as Run
}

describe('which runs count', () => {
  test('metres per beat is speed divided by heart rate', () => {
    // 6:00 /km is 166.7 m a minute; at 150 bpm that is 1.11 m a beat.
    expect(metresPerBeat(run(1, 360, 150))).toBeCloseTo(1000 / 6 / 150, 6)
  })
  test('treadmill runs, runs under 4 km, hard sessions and runs without heart rate are left out', () => {
    expect(metresPerBeat(run(1, 360, 150, { surface: 'treadmill' }))).toBeNull()
    expect(metresPerBeat(run(1, 360, 150, { distanceKm: 3.5 }))).toBeNull()
    expect(metresPerBeat(run(1, 300, 170, { kind: 'tempo' }))).toBeNull()
    expect(metresPerBeat(run(1, 360, null as unknown as number))).toBeNull()
  })
  test('long and recovery runs count', () => {
    expect(metresPerBeat(run(1, 380, 145, { kind: 'long', distanceKm: 18 }))).not.toBeNull()
    expect(metresPerBeat(run(1, 420, 130, { kind: 'recovery' }))).not.toBeNull()
  })
})

describe('the two-month comparison', () => {
  test('the same pace at a lower heart rate reads as improving', () => {
    const runs = [5, 15, 25, 35].map(d => run(d, 360, 140)).concat([70, 80, 90, 100].map(d => run(d, 360, 152)))
    const t = heartbeatTrend(runs, TODAY)
    expect(t.verdict).toBe('up')
    expect(t.change!).toBeGreaterThan(0.02)
  })
  test('one odd run does not swing it: the middle value is used', () => {
    const steady = [5, 15, 25, 35].map(d => run(d, 360, 150))
    const before = [70, 80, 90, 100].map(d => run(d, 360, 150))
    const odd = run(45, 480, 150) // a much slower day, same heart rate
    expect(heartbeatTrend([...steady, odd, ...before], TODAY).verdict).toBe('flat')
  })
  test('with fewer than 3 runs in either window it says too few, not slipping', () => {
    const runs = [5, 40].map(d => run(d, 420, 160)).concat([70, 80, 90].map(d => run(d, 360, 140)))
    const t = heartbeatTrend(runs, TODAY)
    expect(t.verdict).toBe('few')
    expect(t.change).toBeNull()
    expect(t.nNow).toBe(2)
  })
  test('treadmill runs do not count towards the 3', () => {
    const runs = [5, 15].map(d => run(d, 360, 150)).concat(run(25, 330, 140, { surface: 'treadmill' }), ...[70, 80, 90].map(d => run(d, 360, 150)))
    expect(heartbeatTrend(runs, TODAY).verdict).toBe('few')
  })
  test('small changes count as no change', () => {
    const runs = [5, 15, 25].map(d => run(d, 360, 149)).concat([70, 80, 90].map(d => run(d, 360, 150)))
    expect(heartbeatTrend(runs, TODAY).verdict).toBe('flat')
  })
})

describe('the monthly line', () => {
  test('only months with at least 2 runs appear, oldest first', () => {
    // TODAY is 26 Nov: 3 runs in November, 1 in October, 2 in September.
    const runs = [2, 10, 20, 30, 60, 62].map(d => run(d, 360, 150))
    const m = heartbeatTrend(runs, TODAY).months
    expect(m.map(x => x.runs)).toEqual([2, 3])
    expect(m[m.length - 1].label).toMatch(/Nov/)
  })
})
