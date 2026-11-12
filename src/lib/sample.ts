// Sample data: one made-up training season ending in a marathon, generated
// from a fixed seed so it is identical on every load. Dates are laid out
// relative to the day the app was first opened, so the season always looks
// recent. Everything here is replaced by the user's own runs over time.

import { addDays, dayKey } from './format'
import type { DayHealth, EffortKey, PlannedRun, Profile, Race, Run, RunKind } from './types'
import { EFFORTS } from './types'

function seeded(a: number) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Races and planned runs that came with the sample season. They are hidden
// once real Garmin data is loaded.
export const SAMPLE_RACE_IDS = new Set(['r1', 'r2', 'r3', 'r4', 'r5', 'r6'])
export const SAMPLE_PLANNED_IDS = new Set(['p1', 'p2'])

export const defaultProfile: Profile = {
  name: 'Alex Lim',
  dob: '2001-03-14',
  sex: 'unspecified',
  heightCm: 172,
  weightKg: 59,
  restingHr: 52,
  maxHr: 192,
  units: 'km',
  weekStart: 1,
}

/** Garmin's label for a sleep score. */
export const sleepQuality = (score: number) => (score >= 90 ? 'EXCELLENT' : score >= 80 ? 'GOOD' : score >= 60 ? 'FAIR' : 'POOR')

/** A year of made-up daily heart rate and sleep up to the anchor day, with the odd day the watch wasn't worn. */
export function sampleHealth(anchor: Date): DayHealth[] {
  const r = seeded(20260214)
  const days: DayHealth[] = []
  for (let i = 364; i >= 0; i--) {
    if (r() < 0.08) continue // watch off all day
    const fitter = (364 - i) / 364 // resting heart rate drifts down as the season goes on
    const resting = Math.round(55 - fitter * 4 + (r() - 0.5) * 5)
    const slept = r() > 0.2 // the watch isn't always worn to bed
    const score = Math.round(Math.min(97, Math.max(42, 77 + (r() - 0.5) * 30)))
    days.push({
      date: dayKey(addDays(anchor, -i)),
      restingHr: resting,
      lowHr: resting - 2 - Math.floor(r() * 3),
      highHr: Math.round(r() < 0.55 ? 150 + r() * 28 : 100 + r() * 30),
      sleepScore: slept ? score : null,
      sleepQuality: slept ? sleepQuality(score) : null,
      sleepSec: slept ? Math.round((5.6 + (score - 42) / 55 * 2.4 + (r() - 0.5) * 0.8) * 3600) : null,
    })
  }
  return days
}

/**
 * Best time over each standard distance inside a run. The fastest stretch of
 * a run beats its average pace by a margin that depends on the session type,
 * and that margin shrinks as the stretch approaches the whole run.
 */
export function effortsFor(distanceKm: number, movingSec: number, kind: RunKind) {
  const pace = movingSec / distanceKm
  const surge = kind === 'intervals' ? 0.68 : kind === 'tempo' ? 0.9 : kind === 'race' ? 0.97 : 0.95
  const out: Partial<Record<EffortKey, number>> = {}
  for (const e of EFFORTS) {
    if (distanceKm + 0.06 < e.km) continue
    const share = Math.min(1, e.km / distanceKm)
    out[e.key] = Math.round(pace * e.km * (surge + (1 - surge) * share))
  }
  return out
}

const ZONE_SHAPE: Record<RunKind, number[]> = {
  easy: [0.3, 0.5, 0.18, 0.02, 0],
  long: [0.15, 0.5, 0.3, 0.05, 0],
  recovery: [0.55, 0.4, 0.05, 0, 0],
  tempo: [0.15, 0.2, 0.25, 0.37, 0.03],
  intervals: [0.2, 0.2, 0.2, 0.25, 0.15],
  race: [0.03, 0.07, 0.25, 0.5, 0.15],
}

const PLACES = ['Shah Alam', 'Subang Jaya', 'Putrajaya', 'Desa ParkCity', 'Bukit Jalil', 'Taman Tun']
const SESSION: Record<RunKind, string> = {
  easy: 'easy run', long: 'long run', recovery: 'recovery run', tempo: 'tempo', intervals: 'intervals', race: 'race',
}
const pad = (n: number) => String(n).padStart(2, '0')
const sundayOnOrBefore = (d: Date) => addDays(d, -d.getDay())
const sundayOnOrAfter = (d: Date) => addDays(d, (7 - d.getDay()) % 7)

interface Extra { treadmill?: boolean; pace?: number; name?: string; place?: string; hour?: number; vo2?: number }

export function buildSample(anchor: Date) {
  const r = seeded(20260104)
  const runs: Run[] = []

  const marathonDay = sundayOnOrBefore(addDays(anchor, -35))
  const seasonStart = addDays(marathonDay, -40 * 7 + 1) // a Monday

  function add(day: Date, kind: RunKind, km: number, f: number, x: Extra = {}) {
    const treadmill = !!x.treadmill
    const hour = x.hour ?? (kind === 'long' ? 5 + r() * 1.2 : r() < 0.3 ? 6 + r() * 1.2 : 18 + r() * 2.2)
    const temp = treadmill ? null : hour < 9 ? 24 + r() * 2.5 : hour < 17 ? 30 + r() * 3 : 28.5 + r() * 4.5
    const quality = kind === 'tempo' || kind === 'intervals' || kind === 'race'
    const base = { easy: 470 - 35 * f, long: 478 - 35 * f, recovery: 492 - 30 * f, tempo: 425 - 40 * f, intervals: 452 - 35 * f, race: 400 }[kind]
    const gps = r() * 0.12 // watches read slightly long; races keep their official distance
    const distanceKm = x.pace ? km : Math.round((km + gps) * 100) / 100
    const pace = x.pace ?? base + (temp ? (temp - 25) * 3.7 : 6) + (r() - 0.5) * 14
    const movingSec = Math.round(pace * distanceKm)
    const hrBase = { easy: 147 - 7 * f, long: 151 - 6 * f, recovery: 138 - 5 * f, tempo: 164, intervals: 162, race: km > 30 ? 163 : 170 }[kind]
    const cadence = Math.round(154 + 6 * f + (quality ? 5 : 0) + (r() - 0.5) * 4)
    const shape = ZONE_SHAPE[kind].map(s => s * (0.8 + r() * 0.4))
    const total = shape.reduce((a, b) => a + b, 0)
    const place = treadmill ? 'Treadmill' : x.place ?? PLACES[Math.floor(r() * PLACES.length)]
    runs.push({
      id: `s${dayKey(day)}`,
      start: `${dayKey(day)}T${pad(Math.floor(hour))}:${pad(Math.floor((hour % 1) * 60))}`,
      name: x.name ?? (treadmill ? 'Treadmill run' : `${place} ${SESSION[kind]}`),
      place,
      surface: treadmill ? 'treadmill' : 'outdoor',
      kind,
      distanceKm,
      movingSec,
      elapsedSec: movingSec + Math.round((kind === 'intervals' ? 240 : 45) + r() * distanceKm * 12),
      avgHr: Math.round(hrBase + (temp ? (temp - 25) * 0.7 : 0) + (r() - 0.5) * 6),
      cadence,
      strideM: Math.round((60000 / (movingSec / distanceKm) / cadence) * 100) / 100,
      gctMs: Math.round(286 - 20 * f - (quality ? 14 : 0) + (r() - 0.5) * 10),
      vertOscCm: Math.round((9.7 - 0.9 * f + (r() - 0.5) * 0.5) * 10) / 10,
      elevGainM: treadmill ? null : Math.round(distanceKm * (4 + r() * 6)),
      tempC: temp === null ? null : Math.round(temp),
      calories: Math.round(defaultProfile.weightKg * distanceKm * (1.02 + r() * 0.14)),
      zones: shape.map(s => Math.round((s / total) * movingSec)),
      vo2max: treadmill || x.vo2 === undefined ? null : Math.round((x.vo2 + (r() - 0.5) * 0.6) * 10) / 10,
      efforts: effortsFor(distanceKm, movingSec, kind),
    })
  }

  const tenKDay = addDays(seasonStart, 24 * 7 + 6)
  const halfDay = addDays(seasonStart, 31 * 7 + 6)

  for (let w = 0; w < 40; w++) {
    const f = w / 39
    const mon = addDays(seasonStart, w * 7)
    const vo2 = w <= 22 ? 50.5 + 4.5 * (w / 22) : 55 - 2 * ((w - 22) / 17)
    let weekKm = 22 + 28 * Math.min(1, w / 36)
    if (w % 4 === 3) weekKm *= 0.78
    if (w === 37) weekKm *= 0.7
    if (w === 38) weekKm *= 0.5

    if (w === 39) {
      add(addDays(mon, 1), 'easy', 6, f, { vo2 })
      add(addDays(mon, 3), 'easy', 4, f, { treadmill: true })
      add(marathonDay, 'race', 42.2, f, { pace: 472.5, name: 'Kuala Lumpur Marathon', place: 'Kuala Lumpur', hour: 4, vo2 })
      continue
    }
    if (r() > 0.08) add(addDays(mon, 1), 'easy', weekKm * 0.2, f, { treadmill: r() < 0.15, vo2 })
    if (w >= 6) {
      if (r() > 0.12) add(addDays(mon, 2), w % 2 ? 'tempo' : 'intervals', weekKm * 0.18, f, { vo2 })
    } else if (r() > 0.5) add(addDays(mon, 2), 'easy', weekKm * 0.15, f, { vo2 })
    if (r() > 0.25) add(addDays(mon, 3), 'easy', weekKm * 0.15, f, { treadmill: r() < 0.55, vo2 })

    if (w === 14) add(addDays(mon, 5), 'tempo', 5, f, { pace: 322, name: '5 km time trial', hour: 6.5, vo2 })
    else if (w !== 24 && w !== 31 && r() > 0.3) add(addDays(mon, 5), 'easy', weekKm * 0.17, f, { treadmill: r() < 0.1, vo2 })

    if (w === 24) add(tenKDay, 'race', 10, f, { pace: 331.3, name: 'Putrajaya 10K', place: 'Putrajaya', hour: 6.5, vo2 })
    else if (w === 31) add(halfDay, 'race', 21.1, f, { pace: 382.4, name: 'Shah Alam Half Marathon', place: 'Shah Alam', hour: 5, vo2 })
    else add(addDays(mon, 6), 'long', Math.min(32, weekKm * 0.33), f, { vo2 })
  }

  // Easing back in after the marathon: short, gentle runs up to yesterday.
  for (let d = addDays(marathonDay, 7); d < anchor; d = addDays(d, 1)) {
    const dow = d.getDay()
    const first = d.getTime() === addDays(marathonDay, 7).getTime()
    if (!first && !(dow === 2 || dow === 4 || dow === 0)) continue
    if (!first && r() < 0.2) continue
    add(d, first ? 'recovery' : dow === 0 ? 'long' : 'easy', first ? 4 : dow === 0 ? 8 + r() * 3 : 4 + r() * 3, 0.95, {
      treadmill: dow === 4 && r() < 0.6,
      vo2: 53,
    })
  }

  runs.sort((a, b) => (a.start < b.start ? 1 : -1))
  const time = (day: Date) => runs.find(x => x.start.startsWith(dayKey(day)))?.movingSec ?? null

  const races: Race[] = [
    { id: 'r1', name: 'Putrajaya 10K', date: dayKey(tenKDay), startTime: '06:30', location: 'Putrajaya', distanceKm: 10, goalSec: 56 * 60, priority: 'B', status: 'completed', resultSec: time(tenKDay) },
    { id: 'r2', name: 'Shah Alam Half Marathon', date: dayKey(halfDay), startTime: '05:00', location: 'Shah Alam', distanceKm: 21.1, goalSec: 2 * 3600 + 15 * 60, priority: 'B', status: 'completed', resultSec: time(halfDay) },
    { id: 'r3', name: 'Kuala Lumpur Marathon', date: dayKey(marathonDay), startTime: '04:00', location: 'Kuala Lumpur', distanceKm: 42.2, goalSec: 5 * 3600 + 30 * 60, priority: 'A', status: 'completed', resultSec: time(marathonDay) },
    { id: 'r4', name: 'Penang Bridge Half Marathon', date: dayKey(sundayOnOrAfter(addDays(anchor, 28))), startTime: '03:00', location: 'Penang', distanceKm: 21.1, goalSec: 2 * 3600 + 10 * 60, priority: 'B', status: 'upcoming', resultSec: null },
    { id: 'r5', name: 'Twin City Half Marathon', date: dayKey(sundayOnOrAfter(addDays(anchor, 70))), startTime: '05:00', location: 'Cyberjaya', distanceKm: 21.1, goalSec: 2 * 3600 + 5 * 60, priority: 'A', status: 'upcoming', resultSec: null },
    { id: 'r6', name: 'Melaka Sunrise 10K', date: dayKey(sundayOnOrAfter(addDays(anchor, 112))), startTime: '06:00', location: 'Melaka', distanceKm: 10, goalSec: null, priority: 'C', status: 'upcoming', resultSec: null },
  ]

  const planned: PlannedRun[] = [
    { id: 'p1', date: dayKey(addDays(anchor, 1)), kind: 'easy', distanceKm: 6, note: '' },
    { id: 'p2', date: dayKey(sundayOnOrAfter(addDays(anchor, 2))), kind: 'long', distanceKm: 14, note: 'Keep it conversational' },
  ]

  return { runs, races, planned }
}
