// How fast a race is realistic: a range of finish times from your recent results and, for a
// marathon, how much you run.
//
// Up to a half marathon, Riegel's formula with an exponent of 1.07 predicted finish times well
// (Vickers & Vertosick 2016). For a marathon it was about 10 minutes too fast for half of the
// runners, so a marathon uses their two models instead, which add typical weekly mileage. Their
// formulas and the spread of actual times around them (Table 4) are in the paper's Additional
// file 1. Training paces still come from VDOT; this only sets what a race is likely to take.

import { addDays, dayKey, fmtDist, fmtDuration, unit } from './format'
import { lastDays, personalBests, sum } from './stats'
import type { Race, Run } from './types'

export const READINESS_SOURCE = 'Vickers & Vertosick 2016'

const MARATHON_M = 42195
/** Riegel's exponent in Vickers & Vertosick 2016, well calibrated for races up to a half marathon. */
const RIEGEL_K = 1.07
const KM_PER_MILE = 1.609344
/** Results older than this aren't a guide to a race now. */
const RECENT_DAYS = 182

/**
 * Vickers & Vertosick 2016, Table 4: the 25th, 50th and 75th centiles of predicted minus actual
 * marathon time, in seconds. A negative value means the prediction was too fast. The middle half
 * of runners finished between the prediction minus the 75th centile and minus the 25th.
 */
const SPREAD = {
  model1: [-(9 * 60 + 55), -(60 + 47), 6 * 60 + 28],
  model2: [-(7 * 60 + 31), 23, 7 * 60 + 20],
}

/** Most runners in the study ran 20 to 42 miles a week (Vickers & Vertosick 2016). */
const STUDY_MILES: [number, number] = [20, 42]

export interface Readiness {
  /** Finish times in seconds: the fast end, the most likely, and the slow end. */
  low: number
  mid: number
  high: number
  /** What it comes from, for a sentence: "your half marathon race result in the last 6 months". */
  basis: string
  /** The weekly distance a marathon range assumes, and where it comes from. */
  weekly?: { km: number; from: 'plan' | 'recent' }
  /** Anything that bears on it, as sentences. */
  notes: string[]
  /** A marathon, and no marathon has been run before. */
  firstMarathon: boolean
}

export interface ReadinessInput {
  runs: Run[]
  races: Race[]
  today: Date
  /** The plan's typical weekly km before the taper, when the plan builds to this race. */
  planWeeklyKm?: number
  /** Marathon-pace long runs in the last 6 weeks that went harder than planned with no clear cause. */
  marathonPaceStruggles?: number
}

interface Result { km: number; sec: number; label: string; official: boolean }

/** Your best at each distance from 5 km up in the last 6 months, an official result before a watch split. */
function recentResults(runs: Run[], races: Race[], today: Date): Result[] {
  const from = dayKey(addDays(today, -RECENT_DAYS))
  const recent = races.filter(r => r.date >= from && r.date <= dayKey(today))
  return personalBests(lastDays(runs, today, RECENT_DAYS), recent)
    .filter(b => b.km >= 5 && b.best)
    .map(b => ({ km: b.km, sec: b.best!.sec, label: b.label.toLowerCase(), official: b.source === 'race' }))
}

const riegel = (r: Result, km: number) => r.sec * (km / r.km) ** RIEGEL_K
const describe = (r: Result) => `your ${r.label} ${r.official ? 'race result' : 'best'} of ${fmtDuration(r.sec)}`

/** The realistic finish time for a race, or null when there is no result of 5 km or more in the last 6 months. */
export function raceReadiness(race: Pick<Race, 'distanceKm'>, input: ReadinessInput): Readiness | null {
  const { runs, races, today } = input
  const results = recentResults(runs, races, today)
  if (!results.length) return null
  const km = race.distanceKm
  const marathon = Math.abs(km * 1000 - MARATHON_M) < 1000
  const firstMarathon = marathon
    && !races.some(r => r.status === 'completed' && r.distanceKm >= 40)
    && !runs.some(r => r.distanceKm >= 40)
  const notes: string[] = []

  // A marathon from shorter races: Vickers & Vertosick's models, with weekly mileage.
  const shorter = results.filter(r => r.km < 40).sort((a, b) => a.km - b.km)
  if (marathon && shorter.length && !results.some(r => r.km >= 40)) {
    const weekly = input.planWeeklyKm != null && input.planWeeklyKm > 0
      ? { km: input.planWeeklyKm, from: 'plan' as const }
      : { km: sum(lastDays(runs, today, 56), r => r.distanceKm) / 8, from: 'recent' as const }
    const tens = weekly.km / KM_PER_MILE / 10
    // The study's runners gave race times. Model 2 needs two of them; a fastest split inside a
    // longer run or race isn't a race, so without two race results Model 1 uses the longest one.
    const raced = shorter.filter(r => r.official)
    const r2 = raced[raced.length - 1] ?? shorter[shorter.length - 1]
    const r1 = raced.length > 1 ? raced[raced.length - 2] : null
    let pred: number
    let spread: number[]
    // Model 2 from the two longest results, unless they give an exponent outside what races
    // usually do (say, a fast 5 km split inside a training run); then Model 1 from the longest.
    const k21 = r1 ? Math.log(r2.sec / r1.sec) / Math.log(r2.km / r1.km) : NaN
    if (r1 && k21 >= 1 && k21 <= 1.25) {
      const k = 1.4510756 - 0.23797948 * k21 - 0.01410023 * tens
      pred = r2.sec * ((MARATHON_M / 1000) / r2.km) ** k
      spread = SPREAD.model2
    } else {
      const vRiegel = MARATHON_M / riegel(r2, MARATHON_M / 1000)
      const v = 0.16018617 + 0.83076202 * vRiegel + 0.06423826 * tens
      pred = MARATHON_M / v
      spread = SPREAD.model1
    }
    const [q25, q50, q75] = spread
    const basis = r1 && spread === SPREAD.model2 ? `${describe(r1)}, ${describe(r2)}` : describe(r2)
    const miles = weekly.km / KM_PER_MILE
    if (miles < STUDY_MILES[0]) {
      notes.push(`At ${fmtDist(weekly.km, 0)} ${unit()} a week you run less than most runners in ${READINESS_SOURCE}, who ran about ${fmtDist(STUDY_MILES[0] * KM_PER_MILE, 0)}–${fmtDist(STUDY_MILES[1] * KM_PER_MILE, 0)} ${unit()}, so treat the range as rough.`)
    }
    if (firstMarathon) notes.push('This would be your first marathon. Aiming for the slower half of the range is common coaching advice, not a finding of the study.')
    if ((input.marathonPaceStruggles ?? 0) >= 2) notes.push('Two of your recent marathon-pace runs were harder than planned with no clear cause, so the slower end of the range is the safer goal.')
    return { low: pred - q75, mid: pred - q50, high: pred - q25, basis, weekly, notes, firstMarathon }
  }

  // A race of this distance or shorter: Riegel from the result nearest the distance, with the
  // range across all your recent results.
  const apart = (r: Result) => Math.abs(Math.log(r.km / km))
  const near = results.reduce((a, b) => (apart(b) < apart(a) - 1e-9 || (Math.abs(apart(b) - apart(a)) <= 1e-9 && b.km > a.km) ? b : a))
  const times = results.map(r => riegel(r, km))
  if (marathon && firstMarathon) notes.push('This would be your first marathon. Aiming for the slower half of the range is common coaching advice, not a finding of the study.')
  return { low: Math.min(...times), mid: riegel(near, km), high: Math.max(...times), basis: describe(near), notes, firstMarathon }
}

/** A goal time outside the realistic range, and what to aim for instead. */
export interface GoalAdvice {
  kind: 'ahead' | 'behind'
  suggestSec: number
}

/** Rounds a suggested goal: to the minute for a half or more, to 10 seconds below that. */
const roundGoal = (sec: number, km: number) => (km >= 20 ? Math.round(sec / 60) * 60 : Math.round(sec / 10) * 10)

export function goalAdvice(race: Race, r: Readiness, marathonPaceStruggles = 0): GoalAdvice | null {
  if (!race.goalSec) return null
  if (race.goalSec < r.low - 1) {
    const aim = marathonPaceStruggles >= 2 || r.firstMarathon ? (r.mid + r.high) / 2 : r.mid
    return { kind: 'ahead', suggestSec: roundGoal(aim, race.distanceKm) }
  }
  if (race.goalSec > r.high + 1) return { kind: 'behind', suggestSec: roundGoal(r.mid, race.distanceKm) }
  return null
}

/** A finish time for display: to the minute from an hour up, where seconds would be false precision. */
export const roughTime = (sec: number) => fmtDuration(sec >= 3600 ? Math.round(sec / 60) * 60 : Math.round(sec))

/** "1:53:00–1:57:00, most likely about 1:57:00", or "about 1:57:00" when the range is one time. */
export function rangeText(r: Readiness): string {
  const low = roughTime(r.low), mid = roughTime(r.mid), high = roughTime(r.high)
  if (low === high) return `about ${mid}`
  return mid === high || mid === low ? `${low}–${high}` : `${low}–${high}, most likely about ${mid}`
}

/** Where the weekly distance in a marathon range comes from, as a phrase. */
export function weeklyText(r: Readiness): string {
  if (!r.weekly) return ''
  const km = `${fmtDist(r.weekly.km, 0)} ${unit()} a week`
  return r.weekly.from === 'plan' ? `about ${km} if you follow your plan` : `your recent ${km}`
}
