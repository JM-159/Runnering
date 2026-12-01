// Training plans (src/lib/plan.ts) for a made-up runner at about 45 km a week: every plan passes
// the plan's own safety check, and each race distance gets its race-specific sessions.

import { describe, expect, test } from 'vitest'
import { DEFAULT_METHOD } from '../src/lib/method'
import { buildPlan, checkPlan, type PlanContext } from '../src/lib/plan'
import { defaultProfile } from '../src/lib/sample'
import type { PlanSettings, Race } from '../src/lib/types'
import { TODAY, fiveDays, race, steadyRunner } from './fixtures'

const runs = steadyRunner()
const ctx = (races: Race[]): PlanContext => ({ today: TODAY, runs, health: [], profile: { ...defaultProfile, weightKg: 65 }, races, planned: [] })

const cases: [string, Race[], PlanSettings][] = [
  ['5K with a goal', [race('a', 'Spring 5K', '2027-03-06', 5, 21 * 60 + 30)], { ...fiveDays, raceId: 'a' }],
  ['5K, pushing', [race('a', 'Spring 5K', '2027-03-06', 5)], { ...fiveDays, raceId: 'a', intensity: 'push' }],
  ['5K with a goal too fast', [race('a', 'Spring 5K', '2027-03-06', 5, 19 * 60)], { ...fiveDays, raceId: 'a' }],
  ['10K with a goal', [race('a', 'Spring 10K', '2027-03-06', 10, 46 * 60)], { ...fiveDays, raceId: 'a' }],
  ['half with a goal', [race('a', 'Spring Half', '2027-03-20', 21.1, 100 * 60)], { ...fiveDays, raceId: 'a' }],
  ['half, pushing', [race('a', 'Spring Half', '2027-03-20', 21.1)], { ...fiveDays, raceId: 'a', intensity: 'push' }],
  ['marathon, long build', [race('a', 'Autumn Marathon', '2027-09-26', 42.2, 225 * 60)], { ...fiveDays, raceId: 'a' }],
  ['no race, 30 weeks', [], { ...fiveDays, weeks: 30 }],
  ['no race, injured', [], { ...fiveDays, weeks: 30, injured: true }],
  ['no race, easy', [], { ...fiveDays, weeks: 30, intensity: 'easy' }],
  ['no race, 3 days', [], { ...fiveDays, weeks: 12, days: [2, 4, 6] }],
  ['no race, 2 days', [], { ...fiveDays, weeks: 12, days: [3, 6] }],
  ['no race, no strength', [], { ...fiveDays, weeks: 12, strength: false }],
]
const plans = new Map(cases.map(([name, races, s]) => [name, { s, races, built: buildPlan(s, DEFAULT_METHOD, ctx(races)) }]))
const sessions = (name: string) => plans.get(name)!.built.runs.filter(p => p.kind !== 'strength')
const named = (name: string, re: RegExp) => sessions(name).filter(p => re.test(`${p.name ?? ''} ${p.note}`))

describe('every plan passes its own safety check', () => {
  test.each(cases.map(c => c[0]))('%s', name => {
    const { s, races, built } = plans.get(name)!
    expect(built.runs.length).toBeGreaterThan(0)
    expect(checkPlan(built, s, DEFAULT_METHOD, ctx(races))).toEqual([])
  })
})

describe('race-specific sessions', () => {
  test('a 5K plan has 5 km pace repeats', () => expect(named('5K with a goal', /5 km pace repeats/).length).toBeGreaterThan(0))
  test('a 10K plan has 10 km pace repeats', () => expect(named('10K with a goal', /10 km pace repeats/).length).toBeGreaterThan(0))
  test('a half plan has half-marathon pace runs', () => expect(named('half with a goal', /Half-marathon pace run/).length).toBeGreaterThan(0))
  test('a marathon plan has marathon pace runs, time trials and sweat-rate tests', () => {
    expect(named('marathon, long build', /Marathon pace run/).length).toBeGreaterThan(0)
    expect(named('marathon, long build', /time trial/).length).toBeGreaterThanOrEqual(3)
    expect(named('marathon, long build', /Sweat-rate test/).length).toBeGreaterThanOrEqual(3)
  })
  test('the marathon plan builds to the race and ends with it', () => {
    const { built } = plans.get('marathon, long build')!
    expect(built.summary.weeks[built.summary.weeks.length - 1].kind).toBe('race')
    // The race itself is in the race list, not a session: the last session comes in race week.
    const last = sessions('marathon, long build').map(p => p.date).sort().pop()!
    expect(last <= '2027-09-26' && last >= '2027-09-20').toBe(true)
  })
})

describe('a race on the way only days off', () => {
  // The plan starts in the half's taper, so it has no build weeks before it. The runner has run
  // little in the last 4 weeks but for one 11 km run, so a long run near that plus short runs
  // would be well past the plan's biggest week, its first, a taper week.
  const quiet = steadyRunner().filter(r => r.start < '2026-10-17' || r.start.startsWith('2026-11-07'))
    .map(r => (r.start.startsWith('2026-11-07') ? { ...r, distanceKm: 11 } : r))
  const races = [race('h', 'Bridge Half', '2026-11-22', 21.1), race('m', 'Autumn Marathon', '2027-10-10', 42.2)]
  const c: PlanContext = { ...ctx(races), runs: quiet }
  const s: PlanSettings = { ...fiveDays, raceId: 'm' }
  const built = buildPlan(s, DEFAULT_METHOD, c)

  test('passes its own safety check: no week grows more than 10% after the race', () => {
    expect(built.summary.weeks.slice(0, 3).map(w => w.kind)).toEqual(['taper', 'race', 'recovery'])
    expect(checkPlan(built, s, DEFAULT_METHOD, c)).toEqual([])
  })
  test('the easy weeks after the race have runs, picking up from the plan\'s first week', () => {
    const recovery = built.summary.weeks.filter(w => w.kind === 'recovery')
    expect(recovery).toHaveLength(2)
    for (const w of recovery) expect(w.targetKm).toBeGreaterThan(0)
    expect(built.summary.notes.some(n => n.includes('picks up again at about 12'))).toBe(true)
  })
})

describe('the runner is looked after', () => {
  test('an injured runner gets no time trials', () => expect(named('no race, injured', /time trial/)).toHaveLength(0))
  test('an easy plan has no threshold runs or intervals', () => expect(named('no race, easy', /Threshold run|Intervals/)).toHaveLength(0))
  test('a plan without strength has no strength sessions', () => {
    expect(plans.get('no race, no strength')!.built.runs.filter(p => p.kind === 'strength')).toHaveLength(0)
  })
  test('sessions only fall on the chosen days', () => {
    for (const name of ['no race, 3 days', 'no race, 2 days']) {
      const days = new Set(plans.get(name)!.s.days)
      for (const p of sessions(name)) expect(days.has(new Date(`${p.date}T12:00`).getDay())).toBe(true)
    }
  })
  test('plans come out the same each time they are built (apart from new ids)', () => {
    const [, races, s] = cases[6]
    const content = (b: ReturnType<typeof buildPlan>) => JSON.stringify(b.runs.map(({ id: _id, planId: _plan, ...rest }) => rest))
    expect(content(buildPlan(s, DEFAULT_METHOD, ctx(races)))).toBe(content(plans.get('marathon, long build')!.built))
  })
})
