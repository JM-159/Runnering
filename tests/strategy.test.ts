// The race strategy: reading a GPX course, pacing schemes, splits, stops and gels
// (src/lib/course.ts, src/lib/strategy.ts), on a made-up half-marathon course with a bridge.

import { describe, expect, test } from 'vitest'
import { courseFrom, isStation, parseGpx } from '../src/lib/course'
import {
  blocks, elapsedAt, gelPlan, paceSteps, parseStations, runningCost, stationsEvery, stationsIn, steadyKm, timeAt, type Step,
} from '../src/lib/strategy'
import type { PacingScheme } from '../src/lib/types'
import { bridgeHalfGpx } from './fixtures'

const gpx = bridgeHalfGpx()
const course = courseFrom(parseGpx(gpx), 21.1, 'bridge.gpx')
const TARGET = 7020 // 1:57:00
const sum = (s: Step[]) => s.reduce((a, x) => a + x.sec, 0)
const span = (bl: { fromKm: number; toKm: number }[]) => bl.map(b => `${b.fromKm}-${b.toKm}`).join(',')

describe('reading a GPX file', () => {
  const parsed = parseGpx(gpx)
  test('reads the points, the name and the waypoints', () => {
    expect(parsed.points).toHaveLength(2131)
    expect(parsed.name).toBe('Test Bridge Half')
    expect(parsed.waypoints).toHaveLength(9)
  })
  test('gives plain errors for a file without points, or not a GPX file', () => {
    expect(() => parseGpx('<gpx></gpx>')).toThrow('This file has no track or route points.')
    expect(() => parseGpx('hello')).toThrow("This isn't a GPX file.")
  })
  test('reads route points and self-closing tags', () => {
    const r = parseGpx('<gpx><rte><rtept lat="1" lon="2"/><rtept lat="1.01" lon="2"/></rte></gpx>')
    expect(r.points).toHaveLength(2)
    expect(r.points[0].ele).toBeNull()
  })
})

describe('the course', () => {
  test('measures the file and scales it to the race distance', () => {
    expect(course.measuredKm).toBeCloseTo(21.3, 1)
    expect(course.points[course.points.length - 1].km).toBe(21.1)
  })
  test('finds a climb close to the real 50 m despite the GPS noise', () => {
    expect(Math.abs(course.gainM - 50)).toBeLessThanOrEqual(10)
  })
  test('places station waypoints on the course and leaves out one far from it', () => {
    expect(course.waypoints).toHaveLength(8)
    expect(course.waypoints[0].km).toBeCloseTo(2.5, 1)
  })
  test('a file without heights counts as flat', () => {
    const flat = courseFrom(parseGpx('<gpx><trk><trkseg>' + Array.from({ length: 50 }, (_, i) => `<trkpt lat="5" lon="${100 + i * 0.001}"/>`).join('') + '</trkseg></trk></gpx>'), 5, 'flat.gpx')
    expect(flat.hasElevation).toBe(false)
    expect(flat.gainM).toBe(0)
  })
  test('turn directions, the finish and roundabouts are not water stations; named stations are', () => {
    expect(isStation({ name: 'Turn right', desc: 'Turn right onto Jalan Flora 3' })).toBe(false)
    expect(isStation({ name: 'FINISH', desc: 'FINISH' })).toBe(false)
    expect(isStation({ name: 'At roundab', desc: 'At roundabout, take exit 2 onto Jalan Sultan Ismail' })).toBe(false)
    for (const name of ['Water station 3', 'WS2', 'Hydration Station 4', '100PLUS']) expect(isStation({ name, desc: '' })).toBe(true)
  })
})

describe('pacing', () => {
  const schemes: PacingScheme[] = ['effort', 'steady', 'negative', 'even']
  test.each(schemes)('%s: the steps and the 5 km blocks add up to the target', scheme => {
    const steps = paceSteps(21.1, TARGET, scheme, course)
    expect(sum(steps)).toBeCloseTo(TARGET, 0)
    expect(blocks(steps, 21.1, course).reduce((a, b) => a + b.sec, 0)).toBeCloseTo(TARGET, 0)
  })
  test('blocks are 5 km, with a last bit under 1 km joined to the block before', () => {
    expect(span(blocks(paceSteps(21.1, TARGET, 'even', course), 21.1, course))).toBe('0-5,5-10,10-15,15-20,20-21.1')
    expect(span(blocks(paceSteps(20.5, 6000, 'even', null), 20.5))).toBe('0-5,5-10,10-15,15-20.5')
  })
  test('even pace is the same in every block', () => {
    for (const b of blocks(paceSteps(21.1, TARGET, 'even', course), 21.1, course)) expect(Math.abs(b.paceSec - TARGET / 21.1)).toBeLessThan(0.5)
  })
  test('even effort is slower up the bridge (5-10) and faster down it (10-15)', () => {
    const [b0, b1, b2] = blocks(paceSteps(21.1, TARGET, 'effort', course), 21.1, course)
    expect(b1.paceSec).toBeGreaterThan(b0.paceSec + 3)
    expect(b2.paceSec).toBeLessThan(b1.paceSec)
  })
  test('a steady start runs the first 5 km 2% slower, relative to the rest, than even effort', () => {
    const first = (s: Step[]) => timeAt(s, 5) / 5
    const rest = (s: Step[]) => (sum(s) - timeAt(s, 5)) / 16.1
    const st = paceSteps(21.1, TARGET, 'steady', course)
    const ef = paceSteps(21.1, TARGET, 'effort', course)
    expect(Math.abs(first(st) / rest(st) / (first(ef) / rest(ef)) - 1.02)).toBeLessThan(0.002)
  })
  test('a negative split runs the second half about 2% faster than even effort', () => {
    const halves = (s: Step[]) => [timeAt(s, 10.55), sum(s) - timeAt(s, 10.55)]
    const [n1, n2] = halves(paceSteps(21.1, TARGET, 'negative', course))
    const [e1, e2] = halves(paceSteps(21.1, TARGET, 'effort', course))
    expect(Math.abs(n1 / n2 / (e1 / e2) - 1.0202)).toBeLessThan(0.002)
  })
  test('a steady start lasts 5 km, or a quarter of a shorter race', () => {
    expect(steadyKm(10)).toBe(2.5)
    expect(steadyKm(42.195)).toBe(5)
  })
  test('running cost (Minetti et al. 2002) is 3.6 on the level, more uphill and less downhill', () => {
    expect(runningCost(0)).toBe(3.6)
    expect(runningCost(0.02)).toBeGreaterThan(3.6)
    expect(runningCost(-0.02)).toBeLessThan(3.6)
  })
  test('without a course, even effort is even pace', () => {
    const paces = paceSteps(21.1, TARGET, 'effort', null).map(s => s.sec / (s.toKm - s.fromKm))
    expect(Math.max(...paces) - Math.min(...paces)).toBeLessThan(1e-6)
  })
})

describe('gels', () => {
  const steps = paceSteps(21.1, TARGET, 'effort', course)
  const st = course.waypoints.map(w => w.km)
  const plan = gelPlan(steps, st, 25, 45)
  test('are only at stations, at least 15 min apart, and not too early or late', () => {
    expect(plan.gels.length).toBeGreaterThan(0)
    plan.gels.forEach((g, i) => {
      expect(st).toContain(g.km)
      if (i) expect(g.sec - plan.gels[i - 1].sec).toBeGreaterThanOrEqual(15 * 60)
      expect(g.sec).toBeLessThanOrEqual(TARGET - 20 * 60)
      expect(g.sec).toBeGreaterThanOrEqual(20 * 60)
    })
  })
  test('the totals add up', () => {
    expect(plan.totalCarbs).toBe(plan.gels.length * 25)
    expect(plan.perHour).toBeCloseTo(plan.totalCarbs / (TARGET / 3600), 2)
  })
  test('a 1:57 half at 45 g an hour wants 4 gels; stations 14 min apart fit 3, at km 5, 10 and 15', () => {
    expect(plan.wanted).toBe(4)
    expect(plan.gels.map(g => g.km)).toEqual([5, 10, 15])
  })
  test('with no usable station there is no gel, and the window is still given', () => {
    const sparse = gelPlan(steps, [2.5, 20], 25, 45)
    expect(sparse.gels).toHaveLength(0)
    expect(sparse.wanted).toBe(4)
    expect(sparse.short).toBe(false)
  })
  test('a 1:50 half at 45 g an hour fits all 3 gels it wants', () => {
    const fast = gelPlan(paceSteps(21.1, 6600, 'effort', course), st, 25, 45)
    expect(fast.wanted).toBe(3)
    expect(fast.gels).toHaveLength(3)
    expect(fast.perHour).toBeGreaterThan(40)
  })
  test('a 4:13 marathon at 60 g an hour fits all 10 gels, close to 60 g an hour', () => {
    const m = gelPlan(paceSteps(42.195, 4 * 3600 + 13 * 60, 'steady', null), stationsEvery(2.5, 42.195), 25, 60)
    expect(m.wanted).toBe(10)
    expect(m.gels).toHaveLength(10)
    expect(m.perHour).toBeGreaterThan(55)
  })
  test('a 50-minute 10 km needs no gel', () => {
    const tenK = gelPlan(paceSteps(10, 50 * 60, 'even', null), stationsEvery(2.5, 10), 25, 45)
    expect(tenK.gels).toHaveLength(0)
    expect(tenK.short).toBe(true)
  })
})

describe('water stations and stops', () => {
  test('reads a typed list of stations, and fills them every few km', () => {
    expect(parseStations('2.5, 5;7.5  10 x')).toEqual([2.5, 5, 7.5, 10])
    expect(stationsEvery(5, 21.1)).toEqual([5, 10, 15, 20])
  })
  const st = course.waypoints.map(w => w.km)
  const at = stationsIn(st, 21.1)
  const runOnly = paceSteps(21.1, TARGET - 15 * at.length, 'steady', course)
  const withStops = blocks(runOnly, 21.1, course, { at, sec: 15 })
  test('with 15 s at each of 8 stations, the splits still add up to the target', () => {
    expect(withStops.reduce((a, b) => a + b.sec, 0)).toBeCloseTo(TARGET, 0)
    expect(withStops[withStops.length - 1].elapsedSec).toBeCloseTo(TARGET, 0)
  })
  test('running time is the target less the walking, 30 s of it in the first 5 km', () => {
    expect(withStops.reduce((x, y) => x + (y.sec - y.stopSec), 0)).toBeCloseTo(TARGET - 120, 0)
    expect(withStops[0].stopSec).toBe(30)
  })
  test('gel times count the stops before each station', () => {
    const g = gelPlan(runOnly, st, 25, 45, 15).gels[0]
    expect(g.sec).toBeCloseTo(timeAt(runOnly, g.km) + 15 * at.filter(k => k < g.km).length, 2)
    expect(g.sec).toBeCloseTo(elapsedAt(runOnly, g.km, { at, sec: 15 }, false), 2)
  })
})
