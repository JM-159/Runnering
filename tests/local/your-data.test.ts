// Checks on your own data: your synced Garmin runs, your saved plan and strategy, and your race
// GPX files. Your data stays on this PC, so these are skipped wherever it isn't there (on
// GitHub, say). Nothing is saved. Data is read from DATA_DIR (default data) and GPX files from
// GPX_DIR (default D:/GPX Route).

import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { courseFrom, parseGpx } from '../../src/lib/course'
import { DEFAULT_METHOD } from '../../src/lib/method'
import { buildPlan, checkPlan, type PlanContext } from '../../src/lib/plan'
import { officialKm, reviewRace } from '../../src/lib/review'
import { planRace } from '../../src/lib/strategy'
import type { PlanSettings } from '../../src/lib/types'

const DATA_DIR = process.env.DATA_DIR ?? 'data'
const GARMIN = `${DATA_DIR}/garmin.json`
const STATE = `${DATA_DIR}/app-state.json`
const GPX_DIR = process.env.GPX_DIR ?? 'D:/GPX Route'
const haveData = existsSync(GARMIN) && existsSync(STATE)
const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'))
const garmin = haveData ? read(GARMIN) : null
const state = haveData ? read(STATE).state : null

/** Your finished halves and how you ran them, as worked out on 23 Nov 2026. */
const HALVES: { run: string; gpx: string; breaks: number; start: string; finish: string; scheme: string | null }[] = [
  { run: 'g23647052254', gpx: `${GPX_DIR}/score-marathon-by-aia-vitality-2026-presint-3-2026-track.gpx`, breaks: 6, start: 'steady', finish: 'fast', scheme: 'negative' },
  { run: 'g23817674605', gpx: `${DATA_DIR}/tracks/23817674605.gpx`, breaks: 11, start: 'quick', finish: 'fast', scheme: null },
  { run: 'g24595839058', gpx: `${GPX_DIR}/Standard Chartered Half Marathon 2026.gpx`, breaks: 7, start: 'even', finish: 'fast', scheme: 'negative' },
]

describe.skipIf(!haveData)('your race reviews', () => {
  test.each(HALVES)('$run', h => {
    const run = garmin.runs.find((r: { id: string }) => r.id === h.run)
    expect(run?.splits?.length).toBeGreaterThan(0)
    const course = existsSync(h.gpx) ? courseFrom(parseGpx(readFileSync(h.gpx, 'utf8')), officialKm(21.1), 'f.gpx') : null
    const rv = reviewRace(run.splits, officialKm(21.1), null, { walks: run.walks, course, watchGainM: run.elevGainM })!
    expect(rv.blocks.reduce((s, b) => s + b.sec, 0)).toBeCloseTo(rv.totalSec, 0)
    expect(rv.breaks).toHaveLength(h.breaks)
    expect(rv.breaks!.every(b => b.atKm > 0 && b.atKm < 21.0975)).toBe(true)
    expect([rv.ran!.start, rv.ran!.finish, rv.ran!.scheme]).toEqual([h.start, h.finish, h.scheme])
  })
})

describe.skipIf(!haveData)('your saved plan settings', () => {
  const hidden = new Set(state?.hiddenRunIds ?? [])
  const runs = haveData ? [...garmin.runs.filter((r: { id: string }) => !hidden.has(r.id)), ...state.userRuns] : []
  const edited = new Set((state?.races ?? []).map((r: { id: string }) => r.id))
  const races = haveData ? [...garmin.races.filter((r: { id: string }) => !edited.has(r.id)), ...state.races.filter((r: { id: string }) => !/^r\d$/.test(r.id))] : []
  const ctx: PlanContext = { today: new Date(), runs, health: garmin?.health ?? [], profile: state?.profile, races, planned: (state?.planned ?? []).filter((p: { planId?: string }) => !p.planId) }
  const base: PlanSettings | undefined = state?.planSettings
  const variants: [string, Partial<PlanSettings>][] = [
    ['as saved', {}], ['3 days', { days: [2, 4, 6] }], ['injured', { injured: true }], ['pushing', { intensity: 'push' }], ['no race, 12 weeks', { raceId: null, weeks: 12 }],
  ]
  test.skipIf(!base).each(variants)('%s builds with no problems', (_, change) => {
    const s = { ...base!, ...change }
    const built = buildPlan(s, DEFAULT_METHOD, ctx)
    expect(built.runs.length).toBeGreaterThan(0)
    expect(checkPlan(built, s, DEFAULT_METHOD, ctx)).toEqual([])
  })
})

describe.skipIf(!haveData)('your Penang strategy', () => {
  const st = state?.strategies?.['g-2026-12-13-penang-bridge-international-marathon-half-marathon']
  test.skipIf(!st)('adds up to its target, with gels at stations', () => {
    const plan = planRace(21.1, st.targetSec, st)!
    expect(plan.blocks[plan.blocks.length - 1].elapsedSec).toBeCloseTo(st.targetSec, 0)
    expect(plan.gels.gels.length).toBeGreaterThan(0)
    for (const g of plan.gels.gels) expect(st.stations).toContain(g.km)
  })
})
