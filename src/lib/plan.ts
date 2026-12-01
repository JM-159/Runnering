// Builds a training plan from a method (method.ts) and the runner's own data,
// and checks each morning whether today's sessions should change.
//
// Everything here runs in the browser with no network, and the same data and
// choices always give the same plan. The method decides the kind of training;
// LIMITS below keep any method within safe bounds, and EVIDENCE names the
// studies the plan's own rules come from.

import { addDays, dayKey, daysBetween, fmtDate, fmtDist, fmtDuration, fmtPace, parseDay, startOfWeek, unit } from './format'
import { citation, workShare, type HardSession, type MethodSession, type TrainingMethod } from './method'
import { READINESS_SOURCE, raceReadiness, rangeText, weeklyText, type Readiness as RaceRange } from './readiness'
import { avg, fitness, lastDays, notNull, records, sum } from './stats'
import { uid } from './store'
import type { DayHealth, Intensity, LongRuns, PlanSettings, PlanSummary, PlanWeek, PlannedRun, Profile, Race, Run, RunKind, SessionKind, WeekKind } from './types'
import { SESSION_LABEL } from './types'
import { intensityAtPace, paceAtIntensity, raceIntensity } from './vdot'

/** Studies behind the plan's own rules, whichever method it follows. */
export const EVIDENCE = {
  singleRun: 'Frandsen et al. 2025',
  newRunners: 'Videbæk et al. 2015',
  taper: 'Wang et al. 2023',
  taperDepth: 'Bosquet et al. 2007',
  effort: 'Haugen et al. 2022',
  physiology: 'Joyner & Coyle 2008',
  strength: 'Eihara et al. 2022 and Llanos-Lagos et al. 2024',
  raceDistance: 'Alvero-Cruz et al. 2020',
  marathonPlans: 'Knopp et al. 2024',
  volume: 'Fokkema et al. 2020',
  marathonVolume: 'Doherty et al. 2020',
  fuel: 'Burke et al. 2011',
  load: 'Foster et al. 2001',
  injury: 'Correia et al. 2024',
  pacing: 'Sha et al. 2024',
  intervals: 'Seiler et al. 2013',
  split: 'Seiler & Kjerland 2006',
  hrv: 'Plews et al. 2013',
  hydration: 'Sawka et al. 2007',
}

/** Limits no method can change. */
export const LIMITS = {
  /**
   * No run is more than 10% longer than the longest run in the 30 days before it.
   * Frandsen et al. 2025 found overuse injuries rose once a single run went past
   * that, while changes in weekly distance showed no such link.
   */
  singleRun: 0.1,
  singleRunDays: 30,
  /** A week is never more than 10% above the biggest week before it in the plan. */
  growth: 0.1,
  /** At most 3 hard sessions a week, and never two on back-to-back days. */
  hardPerWeek: 3,
  /** No hard session in the last 3 days before a race. */
  hardBeforeRace: 3,
  /** No strength session in the last 4 days before a race. A precaution, not from a study. */
  strengthBeforeRace: 4,
  /** A plan covers at most 52 weeks. */
  maxWeeks: 52,
  /**
   * Weekly distance stops growing at 15 km for each training day, or your current average if
   * that is more. In the 92 marathon plans Knopp et al. 2024 studied, those with the least
   * distance peaked at 58.6 km with about 4 runs a week.
   */
  kmPerDay: 15,
}

const MIN_EASY_KM = 3
const MIN_HARD_KM = 4
/** The single-run limit never goes below the shortest session the plan makes. */
const SINGLE_RUN_FLOOR = MIN_HARD_KM
/** Runners whose history is shorter than this are new to running (Videbæk et al. 2015). */
const NEW_RUNNER_DAYS = 91
/** Strength sessions start light for this many weeks. */
const STRENGTH_LEARN_WEEKS = 3
/** The share of the method's weekly build-up used at each intensity. */
export const GROWTH_SCALE: Record<Intensity, number> = { easy: 0.5, balanced: 0.75, push: 1 }
/** The last weeks before a race, taper included, when race-pace work comes in. */
const RACE_PHASE_WEEKS = 8
/** Long runs expected to take longer than this, in minutes, include practising fuelling (Burke et al. 2011). */
const FUEL_MINUTES = 75
/** In a marathon's last weeks, long runs longer than this, in minutes, rehearse race-day fuelling (Burke et al. 2011). */
const FUEL_REHEARSE_MINUTES = 120
/** Races expected to take longer than this, in minutes, have carbohydrate loading before them (Burke et al. 2011). */
const LOAD_MINUTES = 90
/** Easy pace assumed for timing a long run when there is no VDOT, in seconds per km. */
const FALLBACK_EASY_PACE = 400
/** The most of a long run at marathon pace, in km. */
const MARATHON_PACE_MAX_KM = 14
/**
 * The last weeks before a marathon, taper included, when every long run has marathon-pace work:
 * a stretch at marathon pace, then a fast finish, in turn (BOOKS.racePace).
 */
const MARATHON_PACE_WEEKS = 12
/** The first stretch at marathon pace, in km, and how much each one after it adds. */
const MARATHON_PACE_FIRST_KM = 6
const MARATHON_PACE_STEP_KM = 2
/** A stretch at marathon pace is at most this share of its long run. */
const MARATHON_PACE_SHARE = 0.5
/** A fast-finish long run ends with this many km at marathon pace. */
const FAST_FINISH_KM = 3
/** A long run with a stretch at marathon pace is this share of the week's longest, so the hardest long runs alternate. */
const MARATHON_PACE_LONG = 0.9
/** A race on the way to the goal race needs this many days before the goal and after the race before it. */
const ON_THE_WAY_GAP_DAYS = 42
/**
 * Before a half marathon, the first stretch at half-marathon pace in a run, in km, how much each
 * one after it adds, and the most it gets (BOOKS.halfPace).
 */
const HALF_PACE_FIRST_KM = 4
const HALF_PACE_STEP_KM = 2
const HALF_PACE_MAX_KM = 12
/** A stretch at half-marathon pace is at most this share of its run; the rest is warm-up and cool-down. */
const HALF_PACE_SHARE = 0.75
/**
 * With no race in this many weeks, and none or no time trial in as many weeks before, a 5 km time
 * trial takes the place of a hard session, so paces keep coming from a recent result (BOOKS.trial).
 */
const TRIAL_EVERY_WEEKS = 8
const TRIAL_KM = 5
/** The easy warm-up and cool-down around a time trial, in km. */
const TRIAL_EXTRA_KM = 3
/** Long runs expected to take this many minutes or more include a sweat-rate test (EVIDENCE.hydration)... */
const SWEAT_TEST_MINUTES = 90
/** ...at most once in this many days. */
const SWEAT_TEST_DAYS = 42

/** Coaching books behind rules that studies don't settle. The plan says so wherever it uses one. */
export const BOOKS = {
  longCap: "Daniels' Running Formula and the Hansons Marathon Method",
  mediumLong: 'Advanced Marathoning by Pfitzinger and Douglas',
  strides: 'Daniels, Pfitzinger and Magness',
  racePace: 'Advanced Marathoning and the Hansons Marathon Method',
  shortRace: "Daniels' Running Formula, Faster Road Racing and The Science of Running",
  halfPace: 'the Hansons Half-Marathon Method',
  fastFinish: '80/20 Running by Fitzgerald',
  trial: "Daniels' Running Formula",
}
/** Weeks with a long run this long or longer, in km, have a medium-long run (BOOKS.mediumLong). */
const MEDIUM_LONG_FROM = 18
/** A medium-long run is about this share of the week's long run. */
const MEDIUM_LONG_SHARE = 0.6
/** ...as long as the week's other easy runs still average at least this, in km. */
const MEDIUM_LONG_OTHERS = 5
/** Up to this many easy runs a week finish with strides (BOOKS.strides). */
const STRIDES_PER_WEEK = 2
const MEDIUM_LONG: MethodSession = {
  name: 'Medium-long run', vdotPct: [0.62, 0.7], zone: 2,
  detail: 'Medium-long run: easy and steady. A second longer run in the week builds endurance without making the long run longer.',
}
const STRIDES_NOTE = ' Finish with 6 strides: 20 seconds each, building smoothly to fast but relaxed, walking back between them.'
/** A long run stops growing once it would take longer than this, in minutes (BOOKS.longCap). */
const LONG_MAX_MINUTES = 180
/** It also grows only while it is at most this share of its week (BOOKS.longCap). */
const LONG_MAX_SHARE = 0.4
/** Under this share of your earlier weekly average, you count as returning after a break. */
const RETURN_SHARE = 0.8
/** The runner's choice of long runs moves that share down or up by 5 percentage points. */
const LONG_SHARE_STEP: Record<LongRuns, number> = { shorter: -0.05, standard: 0, longer: 0.05 }
/** With few training days the long run may be a bigger share, so it can still be the week's longest run. */
export const longShareFor = (days: number, choice: LongRuns = 'standard') =>
  days <= 2 ? 1 : (days === 3 ? 0.5 : LONG_MAX_SHARE) + LONG_SHARE_STEP[choice]
/** The long-run pace, in seconds per km: the middle of the method's long-run range. */
const longPace = (method: TrainingMethod, vdot: number | null) =>
  vdot ? avg(method.long.vdotPct.map(p => paceAtIntensity(vdot, p))) : FALLBACK_EASY_PACE
/** The longest a long run may be: LONG_MAX_MINUTES at the long-run pace. */
const longTimeKm = (method: TrainingMethod, vdot: number | null) => floorHalf((LONG_MAX_MINUTES * 60) / longPace(method, vdot))

export type RaceType = '5k' | '10k' | 'half' | 'marathon'

/** Which kind of race a distance is, for choosing sessions. */
export function raceType(km: number): RaceType {
  if (km < 8) return '5k'
  if (km < 15) return '10k'
  if (km < 30) return 'half'
  return 'marathon'
}

const RACE_WORD: Record<RaceType, string> = { '5k': '5 km', '10k': '10 km', half: 'half-marathon', marathon: 'marathon' }

export interface RacePace {
  /** Fraction of VDOT for race-pace work. */
  pct: number
  /** Race pace in seconds per km, when there is a VDOT or a goal time. */
  sec: number | null
  /** The pace your best times predict, when there is a VDOT. */
  predicted: number | null
  /** The pace comes from the race's goal time. */
  fromGoal: boolean
  /** The goal pace was faster than the method's threshold pace, so the predicted pace is used. */
  capped: boolean
  /** What the predicted pace comes from, for a sentence: "your half marathon race result of 1:56:51". */
  basis: string | null
  /** The goal is faster than the fast end of the realistic range. */
  ahead: boolean
}

/**
 * Before a 5 or 10 km race, race-pace repeats use a goal at most this much faster than the pace
 * your results predict; past that, the predicted pace. A precaution, not from a study.
 */
const SHORT_GOAL_STRETCH = 0.05

/** Typical fractions of VDOT a race is run at, for effort when there is no VDOT. */
const TYPICAL_RACE_PCT: Record<RaceType, number> = { '5k': 0.94, '10k': 0.9, half: 0.85, marathon: 0.8 }

/**
 * Race pace: the goal time's pace when the race has one, otherwise the most likely time from
 * `ready`, the realistic range from your recent results (or your VDOT when there is none). A
 * half or full marathon goal faster than the method's threshold pace, or a 5 or 10 km goal more
 * than SHORT_GOAL_STRETCH faster than the predicted pace, is out of reach for now, so the predicted
 * pace is used instead. `pct` is a fraction of `vdot`, the VDOT the plan's session paces come
 * from, so race-pace sessions get the right pace.
 */
export function racePaceFor(race: Race, vdot: number | null, method: TrainingMethod, ready?: RaceRange | null): RacePace {
  const type = raceType(race.distanceKm)
  const goal = race.goalSec ? race.goalSec / race.distanceKm : null
  const ahead = !!(race.goalSec && ready && race.goalSec < ready.low - 1)
  const basis = ready?.basis ?? null
  if (!vdot) return { pct: TYPICAL_RACE_PCT[type], sec: goal ?? (ready ? ready.mid / race.distanceKm : null), predicted: ready ? ready.mid / race.distanceKm : null, fromGoal: !!goal, capped: false, basis, ahead }
  const predicted = ready ? ready.mid / race.distanceKm : paceAtIntensity(vdot, raceIntensity(vdot, race.distanceKm))
  const predictedPct = intensityAtPace(vdot, predicted)
  let pct = goal ? intensityAtPace(vdot, goal) : predictedPct
  const top = Math.max(...method.hard.filter(s => s.kind === 'tempo').map(s => s.vdotPct[1]), 0.88)
  const capped = isShortRace(type) ? !!goal && goal < predicted * (1 - SHORT_GOAL_STRETCH) : pct > top
  if (capped) pct = predictedPct
  return { pct, sec: paceAtIntensity(vdot, pct), predicted, fromGoal: !!goal && !capped, capped, basis, ahead: ahead && !capped }
}

const isShortRace = (type: RaceType | null) => type === '5k' || type === '10k'

/**
 * A session at race pace for the goal race. Before a half or full marathon it is a steady run,
 * built on the method's threshold run. Before a 5 or 10 km race it is repeats at race pace, with
 * easy jogging between (BOOKS.shortRace).
 */
function raceSession(type: RaceType, rp: RacePace): HardSession {
  const vdotPct: [number, number] = [Math.max(0.5, rp.pct - 0.01), rp.pct + 0.01]
  if (isShortRace(type)) {
    const five = type === '5k'
    return {
      kind: 'intervals',
      name: `${RACE_WORD[type]} pace repeats`,
      vdotPct,
      zone: five ? 5 : 4,
      share: 0.16,
      workShare: five ? 0.45 : 0.5,
      repeats: five ? { minutes: [2, 5], jog: 3 } : { minutes: [4, 10], jog: 2 },
      detail: `Easy warm-up, then repeats at your ${RACE_WORD[type]} pace with easy jogging between, then an easy cool-down.`,
    }
  }
  const half = type === 'half'
  return {
    kind: 'tempo',
    name: half ? 'Half-marathon pace run' : 'Marathon pace run',
    vdotPct,
    zone: half ? 4 : 3,
    share: 0.2,
    workShare: 0.55,
    detail: `Easy warm-up, then a steady stretch at your ${RACE_WORD[type]} pace, then an easy cool-down.`,
  }
}

/** Which hard sessions come in turn: one letter a session. I intervals, T threshold, R race pace. */
const ROTATION: Record<RaceType, { base: string; race: string }> = {
  '5k': { base: 'IIT', race: 'IRT' },
  '10k': { base: 'IT', race: 'RTI' },
  half: { base: 'TTI', race: 'RTRI' },
  marathon: { base: 'TTI', race: 'TTI' },
}

/**
 * The order of hard sessions. Toward a race the mix follows what limits that distance
 * (Alvero-Cruz et al. 2020): mostly intervals for 5 km, both for 10 km, mostly threshold
 * runs for a half or full marathon. In the last weeks before a 5 km, 10 km or half marathon,
 * sessions at race pace join them. Without a race, or when the method has only one kind, it is
 * the method's own order.
 */
function hardRotation(method: TrainingMethod, type: RaceType | null, race: HardSession | null): { base: HardSession[]; race: HardSession[] } {
  const tempo = method.hard.filter(s => s.kind === 'tempo')
  const intervals = method.hard.filter(s => s.kind === 'intervals')
  if (!type || !method.hard.length) return { base: method.hard, race: method.hard }
  const build = (pattern: string) => {
    const out: HardSession[] = []
    let t = 0
    let i = 0
    for (let n = 0; n < Math.max(tempo.length, intervals.length, 1); n++) {
      for (const ch of pattern) {
        if (ch === 'T' && tempo.length) out.push(tempo[t++ % tempo.length])
        else if (ch === 'I' && intervals.length) out.push(intervals[i++ % intervals.length])
        else if (ch === 'R' && race) out.push(race)
      }
    }
    return out.length ? out : method.hard
  }
  const both = tempo.length > 0 && intervals.length > 0
  const base = both ? build(ROTATION[type].base) : method.hard
  return { base, race: race ? build(ROTATION[type].race) : base }
}

/** How fast weekly distance grows with a method at an intensity, e.g. 0.06. */
export const weeklyGrowth = (method: TrainingMethod, intensity: Intensity) =>
  Math.min(LIMITS.growth, method.build.weeklyPct * GROWTH_SCALE[intensity])

/** How fast the long run grows toward a race of 10 km or more: up to the single-run limit. */
export const longGrowth = (intensity: Intensity) => LIMITS.singleRun * GROWTH_SCALE[intensity]

export const isHard = (k: SessionKind) => k === 'tempo' || k === 'intervals'
const floorHalf = (km: number) => Math.floor(km * 2) / 2
/** Distances round down to the half km, or to 0.1 km under 5 km, where a half km is more than the 10% a run may grow. */
const floorKm = (km: number) => (km < 5 ? Math.floor(km * 10) / 10 : floorHalf(km))
const round1 = (n: number) => Math.round(n * 10) / 10
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const andList = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '')
const fmtKm = (km: number) => `${Number(fmtDist(km, 1))} ${unit()}`
const gap = (a: Date, b: Date) => Math.abs(daysBetween(a, b))

export interface PlanContext {
  today: Date
  /** Newest first, as the store keeps them. */
  runs: Run[]
  health: DayHealth[]
  profile: Profile
  races: Race[]
  /** Runs already on the calendar. Ones the runner added stay, and the plan works around them. */
  planned: PlannedRun[]
}

export interface BuiltPlan {
  runs: PlannedRun[]
  summary: PlanSummary
}

/** Whether the runner's history is too short to count them as a regular runner yet. */
export function isNewRunner(runs: Run[], today: Date): boolean {
  if (!runs.length) return true
  const first = runs.reduce((a, r) => (r.start < a ? r.start : a), runs[0].start)
  return daysBetween(parseDay(first), today) < NEW_RUNNER_DAYS
}

// ---- fitness and paces ----------------------------------------------------

export interface PlanFitness {
  /** VDOT the paces come from, or null when there is nothing to work it out from. */
  vdot: number | null
  /** Where it came from, for a sentence: "your 10 km best in the last 6 months". */
  from: string
}

export function planFitness(runs: Run[], today: Date): PlanFitness {
  const recent = fitness(records(lastDays(runs, today, 182)))
  if (recent) return { vdot: recent.vdot, from: `your ${recent.label.toLowerCase()} best in the last 6 months` }
  const any = fitness(records(runs))
  if (any) return { vdot: any.vdot, from: `your ${any.label.toLowerCase()} best, which is over 6 months old` }
  const vo2 = runs.find(r => r.vo2max != null)?.vo2max
  if (vo2) return { vdot: vo2, from: 'your watch\'s VO₂ max estimate' }
  return { vdot: null, from: '' }
}

/** Target pace range in seconds per km, fastest first, rounded to 5 seconds. */
export function paceRange(vdot: number | null, pct: [number, number]): { paceLo?: number; paceHi?: number } {
  if (!vdot) return { paceLo: undefined, paceHi: undefined }
  const r5 = (s: number) => Math.round(s / 5) * 5
  return { paceLo: r5(paceAtIntensity(vdot, pct[1])), paceHi: r5(paceAtIntensity(vdot, pct[0])) }
}

// ---- effort -----------------------------------------------------------------

/** Haugen et al. 2022, Table 3: share of VO₂ max against effort on the 6–20 scale, zone by zone. */
const EFFORT_POINTS: [number, number][] = [[0.55, 9], [0.7, 12], [0.8, 14], [0.85, 16], [0.9, 18], [1, 20]]

function effortAt(pct: number): number {
  if (pct <= EFFORT_POINTS[0][0]) return EFFORT_POINTS[0][1]
  for (let i = 1; i < EFFORT_POINTS.length; i++) {
    const [x0, y0] = EFFORT_POINTS[i - 1]
    const [x1, y1] = EFFORT_POINTS[i]
    if (pct <= x1) return y0 + ((pct - x0) / (x1 - x0)) * (y1 - y0)
  }
  return 20
}

/** How hard a session at these fractions of VDOT should feel, on the 6–20 scale. */
export const effortRange = (pct: [number, number]): [number, number] => [Math.round(effortAt(pct[0])), Math.round(effortAt(pct[1]))]

const EFFORT_WORDS: [number, string][] = [
  [8, 'extremely light'], [10, 'very light'], [12, 'light'], [14, 'somewhat hard'],
  [16, 'hard'], [18, 'very hard'], [19, 'extremely hard'], [20, 'all-out'],
]

/** "light" for 10–12 on the 6–20 scale. */
export function effortWord(e: [number, number]): string {
  const mid = Math.floor((e[0] + e[1]) / 2)
  return EFFORT_WORDS.find(([top]) => mid <= top)?.[1] ?? 'all-out'
}

// ---- the single-run limit -----------------------------------------------------

/** A run as a date and a distance: one done, or one on the calendar. */
export interface Ran { date: string; km: number }

export const ranFrom = (runs: Run[]): Ran[] => runs.map(r => ({ date: r.start.slice(0, 10), km: r.distanceKm }))

/** The longest run in the 30 days before `date`. */
export function longestBefore(history: Ran[], date: Date): number {
  const from = dayKey(addDays(date, -LIMITS.singleRunDays))
  const to = dayKey(date)
  let best = 0
  for (const r of history) if (r.date >= from && r.date < to && r.km > best) best = r.km
  return best
}

/** The longest a run on `date` may be: 10% past the longest in the 30 days before it. */
export const runCap = (history: Ran[], date: Date) =>
  Math.max(SINGLE_RUN_FLOOR, (1 + LIMITS.singleRun) * longestBefore(history, date))

/** Runs the runner planned themselves from today on: the plan counts on them like its own. */
const manualAhead = (planned: PlannedRun[], todayKey: string): Ran[] =>
  planned.filter(p => !p.planId && p.kind !== 'strength' && p.date >= todayKey).map(p => ({ date: p.date, km: p.distanceKm }))

/** A planned run cut back to the single-run limit, keeping the same share of it at the target pace. */
export function shortenRun(p: PlannedRun, km: number): PlannedRun {
  const f = p.distanceKm > 0 ? km / p.distanceKm : 1
  return {
    ...p,
    distanceKm: km,
    workKm: p.workKm ? round1(p.workKm * f) : undefined,
    why: `${p.why ?? ''} Shortened from ${fmtKm(p.distanceKm)} to stay within ${LIMITS.singleRun * 100}% of your longest run in the last ${LIMITS.singleRunDays} days.`.trim(),
  }
}

/** The plan's next runs, up to a week ahead, that now go past the single-run limit, e.g. after a missed long run. */
export function overSingleRun(planned: PlannedRun[], planId: string, runs: Run[], today: Date): { run: PlannedRun; capKm: number; longestKm: number } | null {
  const from = dayKey(today)
  const to = dayKey(addDays(today, 6))
  const done = ranFrom(runs)
  for (const p of [...planned].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    if (p.planId !== planId || p.kind === 'strength' || p.date < from || p.date > to) continue
    const date = parseDay(p.date)
    const cap = floorKm(runCap(done, date))
    // Half a km of leeway, so a long run that came out a little short on the watch doesn't count as missed.
    if (p.distanceKm > cap + 0.5) return { run: p, capKm: cap, longestKm: longestBefore(done, date) }
  }
  return null
}

// ---- sleep and resting heart rate ------------------------------------------

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * A day's resting heart rate, only when the watch recorded that night's sleep. Without a night
 * on the wrist, Garmin works it out from the waking hours, which reads several beats higher.
 */
export const restingHrOf = (d: DayHealth | undefined): number | null =>
  d && d.restingHr != null && (d.sleepScore != null || d.sleepSec != null) ? d.restingHr : null

/**
 * The 7-day average of overnight HRV below the runner's normal range (Garmin's balanced
 * baseline), on the latest day with HRV from `from` up to and including `to`. A weekly average,
 * not a single night, as single nights vary a lot (Plews et al. 2013).
 */
export function hrvBelowRange(health: DayHealth[], from: string, to: string): { week: number; low: number; high: number | null } | null {
  const day = [...health].reverse().find(d => d.date >= from && d.date <= to && d.hrvWeek != null && d.hrvLow != null)
  return day && day.hrvWeek! < day.hrvLow! ? { week: day.hrvWeek!, low: day.hrvLow!, high: day.hrvHigh ?? null } : null
}

/** "your 7-day HRV average is 38 ms, below your normal range of 42–55 ms" */
export const hrvText = (h: { week: number; low: number; high: number | null }) =>
  `your 7-day HRV average is ${h.week} ms, below your normal range of ${h.high ? `${h.low}–${h.high}` : `${h.low} and up`} ms`

/** Usual resting heart rate: the median of the 28 days before `day`, when at least 7 are known. */
export function usualRestingHr(health: DayHealth[], day: Date): number | null {
  const from = dayKey(addDays(day, -28))
  const to = dayKey(day)
  const xs = health.filter(d => d.date >= from && d.date < to).map(restingHrOf).filter(notNull)
  return xs.length >= 7 ? median(xs) : null
}

/**
 * Poor sleep or a raised resting heart rate over the 7 days before `day`, as words for a
 * sentence ("your sleep score has averaged 55"), or null when the week looks normal.
 */
export function pastWeekStrain(health: DayHealth[], day: Date, method: TrainingMethod): string | null {
  const weekAgo = dayKey(addDays(day, -7))
  const dayK = dayKey(day)
  const pastWeek = health.filter(d => d.date >= weekAgo && d.date < dayK)
  const sleeps = pastWeek.map(d => d.sleepScore).filter(notNull)
  const rests = pastWeek.map(restingHrOf).filter(notNull)
  const usual = usualRestingHr(health, addDays(day, -7))
  const poorSleep = sleeps.length >= 4 && avg(sleeps) < method.readiness.sleepBelow
  const highHr = rests.length >= 4 && usual != null && avg(rests) - usual >= method.readiness.restingHrAbove
  const sleepText = `your sleep score has averaged ${Math.round(avg(sleeps))}`
  const hrText = `your resting heart rate is ${Math.round(avg(rests) - (usual ?? 0))} bpm above usual`
  const hrv = hrvBelowRange(health, weekAgo, dayKey(addDays(day, -1)))
  const parts = [poorSleep && sleepText, highHr && hrText, hrv && hrvText(hrv)].filter((x): x is string => !!x)
  return parts.length ? andList(parts) : null
}

export interface Readiness {
  /** Plain reasons, e.g. "last night's sleep score was 52". */
  reasons: string[]
}

/** Whether last night's sleep or this morning's resting heart rate says to take today easier. */
export function readinessToday(health: DayHealth[], today: Date, method: TrainingMethod): Readiness | null {
  const day = health.find(d => d.date === dayKey(today))
  if (!day) return null
  const reasons: string[] = []
  const { sleepBelow, restingHrAbove } = method.readiness
  if (day.sleepScore != null && day.sleepScore < sleepBelow) reasons.push(`last night's sleep score was ${day.sleepScore}`)
  const usual = usualRestingHr(health, today)
  const rest = restingHrOf(day)
  if (rest != null && usual != null && rest - usual >= restingHrAbove) {
    reasons.push(`your resting heart rate is ${rest} bpm, ${Math.round(rest - usual)} above your usual ${Math.round(usual)}`)
  }
  const hrv = hrvBelowRange(health, day.date, day.date)
  if (hrv) reasons.push(hrvText(hrv))
  return reasons.length ? { reasons } : null
}

/** "a tempo run", "an interval session", "a long run": a session kind inside a sentence. */
export function sessionPhrase(kind: SessionKind): string {
  if (kind === 'tempo') return 'a tempo run'
  if (kind === 'intervals') return 'an interval session'
  if (kind === 'strength') return 'a strength session'
  return `a ${SESSION_LABEL[kind].toLowerCase()}`
}

/** A hard or long session turned into a shorter easy run. */
export function easeSession(p: PlannedRun, method: TrainingMethod, fit: PlanFitness, reason: string): PlannedRun {
  const km = Math.max(MIN_EASY_KM, floorHalf(p.distanceKm * (p.kind === 'long' ? 0.6 : 0.8)))
  return {
    ...p,
    kind: 'easy',
    name: undefined,
    distanceKm: Math.min(km, p.distanceKm),
    zone: method.easy.zone,
    workKm: undefined,
    effort: effortRange(method.easy.vdotPct),
    ...paceRange(fit.vdot, method.easy.vdotPct),
    note: method.easy.detail,
    why: `Eased from ${sessionPhrase(p.kind)} because ${reason}.`,
  }
}

// ---- building a plan --------------------------------------------------------

/** How many repeats of how long fit a session's time at the target pace: four when they can (Seiler et al. 2013). */
function repeatsFor(def: MethodSession, workKm: number, vdot: number | null): { n: number; each: number; jog: number } | null {
  const reps = (def as Partial<HardSession>).repeats
  if (!reps || !vdot) return null
  const minutes = (workKm * avg(def.vdotPct.map(p => paceAtIntensity(vdot, p)))) / 60
  const [shortest, longest] = reps.minutes
  const each = Math.min(longest, Math.max(shortest, Math.round(minutes / 4)))
  return { n: Math.max(2, Math.round(minutes / each)), each, jog: reps.jog }
}

/** A hard session's note: how to run it, and how much of it is at the target pace. */
function hardNote(def: MethodSession, workKm: number, vdot: number | null): string {
  const r = repeatsFor(def, workKm, vdot)
  return r
    ? `Easy warm-up, then ${r.n} × ${r.each} minutes at the target pace with ${r.jog} minutes of jogging between, then an easy cool-down. About ${fmtKm(workKm)} at the target pace in all.`
    : `${def.detail} About ${fmtKm(workKm)} of it at the target pace.`
}

interface Slot { date: Date; kind: RunKind; km: number; def: MethodSession; workKm?: number; medium?: boolean }

/** The day in `days` that comes last in the runner's week. */
function lastOfWeek(days: number[], weekStart: 0 | 1): number {
  return [...days].sort((a, b) => ((a - weekStart + 7) % 7) - ((b - weekStart + 7) % 7)).pop() ?? 0
}

/** Picks up to `n` dates for hard sessions, as far apart as possible and never next to `avoid`. */
function pickHard(candidates: Date[], n: number, avoid: Date[]): Date[] {
  const picked: Date[] = []
  while (picked.length < n) {
    const taken = [...avoid, ...picked]
    let best: Date | null = null
    let bestGap = -1
    for (const d of candidates) {
      if (picked.includes(d)) continue
      const nearest = taken.length ? Math.min(...taken.map(t => gap(d, t))) : 7
      if (nearest <= 1) continue
      if (nearest > bestGap) { best = d; bestGap = nearest }
    }
    if (!best) break
    picked.push(best)
  }
  return picked.sort((a, b) => a.getTime() - b.getTime())
}

interface WeekInput {
  /** The week's distance; hard sessions take a share of it. */
  target: number
  /** What is left of it after runs already done or planned by hand. */
  room: number
  /** How long this week's long run aims to be. */
  long: number
  avail: Date[]
  longDate?: Date
  hardDates: Date[]
  hardDefs: HardSession[]
  method: TrainingMethod
  /** The longest a run on a date may be (the single-run limit). */
  cap: (d: Date) => number
  /** In a taper, room is kept for this many short easy runs, so you keep your usual number of runs. */
  keepEasy: number
  /** Last week's long run and hard days: an easy day right after them is the first to become a rest day. */
  recent: Date[]
  /** Last week's long run, which the medium-long run keeps away from. */
  prevLong?: Date
  /** A taper week has no medium-long run. */
  taper: boolean
}

interface Filled { slots: Slot[]; longMerged: boolean; longKm: number }

/** Shares a week's distance out over its days. Returns null when the hard sessions don't fit. */
function fillWeek(w: WeekInput): Filled | null {
  const { method, target, room, cap } = w
  const hardKeys = new Set(w.hardDates.map(dayKey))
  const longKey = w.longDate ? dayKey(w.longDate) : null
  let easyDates = w.avail.filter(d => !hardKeys.has(dayKey(d)) && dayKey(d) !== longKey)

  // Hard sessions take the method's share of the week, but are never shorter than MIN_HARD_KM.
  let hard = w.hardDefs.map((d, i) => Math.min(Math.max(d.share * target, MIN_HARD_KM), cap(w.hardDates[i])))
  const hardSum = () => sum(hard, k => k)
  // Only the part at the target pace counts as hard, and it stays within the method's hard share.
  const work = () => sum(hard.map((k, i) => k * workShare(w.hardDefs[i])), k => k)
  const workCap = (1 - method.easyShare) * room
  if (work() > workCap) { const f = workCap / work(); hard = hard.map(k => k * f) }
  if (hard.some(k => k < MIN_HARD_KM) || hardSum() > room) return null

  const reserve = MIN_EASY_KM * Math.min(w.keepEasy, easyDates.length)
  let long = w.longDate ? Math.max(0, Math.min(w.long, cap(w.longDate), room - hardSum() - reserve)) : 0
  let easy = room - hardSum() - long
  // An easy day too short to be worth running is left as a rest day, starting with the ones next to hard days.
  const busy = [...w.hardDates, ...(w.longDate ? [w.longDate] : []), ...w.recent]
  const nearBusy = (d: Date) => (busy.length ? Math.min(...busy.map(x => gap(d, x))) : 7)
  const spread = () => {
    while (easyDates.length && easy / easyDates.length < MIN_EASY_KM) {
      const crowded = [...easyDates].sort((a, b) => nearBusy(a) - nearBusy(b) || b.getTime() - a.getTime())[0]
      easyDates = easyDates.filter(d => d !== crowded)
    }
    return easyDates.length ? easy / easyDates.length : 0
  }
  let perEasy = spread()
  // While the long run is shorter than the shortest hard session, the long-run day is an easy run like the others.
  const longMerged = !!w.longDate && long < MIN_HARD_KM
  if (longMerged) {
    easyDates = [...easyDates, w.longDate!].sort((a, b) => a.getTime() - b.getTime())
    easy += long
    long = 0
    perEasy = spread()
  }
  // With a long run of MEDIUM_LONG_FROM km or more, the easy run furthest from this week's and last
  // week's long run is a medium-long run (BOOKS.mediumLong), never the day after a long run.
  let mediumDate: Date | undefined
  let mediumKm = 0
  if (!w.taper && w.longDate && long >= MEDIUM_LONG_FROM && easyDates.length >= 2) {
    const longs = [w.longDate, ...(w.prevLong ? [w.prevLong] : [])]
    const fromLong = (d: Date) => Math.min(...longs.map(x => gap(d, x)))
    const pick = easyDates.filter(d => fromLong(d) >= 2).sort((a, b) => fromLong(b) - fromLong(a) || a.getTime() - b.getTime())[0]
    if (pick) {
      const km = floorHalf(Math.min(long * MEDIUM_LONG_SHARE, cap(pick), easy - MEDIUM_LONG_OTHERS * (easyDates.length - 1)))
      if (km > perEasy * 1.2) {
        mediumDate = pick
        mediumKm = km
        perEasy = (easy - km) / (easyDates.length - 1)
      }
    }
  }
  // Easy runs are never longer than the long run, and never past the single-run limit.
  const easyKm = (d: Date) => (d === mediumDate ? mediumKm : floorKm(Math.min(perEasy, cap(d), long > 0 ? long : Infinity)))

  const planned = hardSum() + long + sum(easyDates, easyKm)
  // A little stricter than checkPlan's 5% leeway, so rounding distances down can't tip a week over.
  if (planned > 0 && (planned - work()) / planned < method.easyShare - 0.03) return null

  const slots: Slot[] = [
    ...w.hardDates.map((date, i) => {
      const km = floorKm(hard[i])
      return { date, kind: w.hardDefs[i].kind as RunKind, km, def: w.hardDefs[i] as MethodSession, workKm: round1(km * workShare(w.hardDefs[i])) }
    }),
    ...(w.longDate && long > 0 ? [{ date: w.longDate, kind: 'long' as RunKind, km: floorKm(long), def: method.long as MethodSession }] : []),
    ...easyDates.map(date => (date === mediumDate
      ? { date, kind: 'easy' as RunKind, km: mediumKm, def: { ...MEDIUM_LONG, vdotPct: method.easy.vdotPct, zone: method.easy.zone }, medium: true }
      : { date, kind: 'easy' as RunKind, km: easyKm(date), def: method.easy })),
  ]
  return {
    slots: slots.filter(s => s.km >= MIN_EASY_KM).sort((a, b) => a.date.getTime() - b.date.getTime()),
    longMerged,
    longKm: longMerged ? 0 : floorKm(long),
  }
}

const WEEK_WORDS: Record<WeekKind, string> = {
  build: 'building',
  hold: 'holding steady',
  cutback: 'a lighter week',
  taper: 'tapering',
  race: 'race week',
  recovery: 'recovering after a race',
}

const STRENGTH: Record<'learn' | 'heavy' | 'taper', string> = {
  learn: 'Start light while you learn the moves: 2 sets of 8–10 squats or deadlifts at a weight you could lift several more times, 2 sets of 8 split squats or step-ups on each leg, 2 sets of 12–15 calf raises on one leg at a time, then 2 sets of 10 small two-footed hops.',
  heavy: 'Heavy lifts, then jumps: 3 sets of 3–5 squats or deadlifts at a weight you could lift only 1 or 2 more times, resting 2–3 minutes between sets. Then 2 sets of 6–8 split squats or step-ups on each leg and 3 sets of 10–12 single-leg calf raises, holding a weight once they get easy. Finish with 3 sets of 6–8 box jumps or bounds.',
  taper: 'Lighter this week: 2 sets of the same lifts, calf raises and a few jumps, so your legs stay fresh.',
}

/** How one part of a plan is built: up to a race on the way, or up to the goal race. */
interface SegmentOptions {
  id: string
  /** The plan's first part, which carries the notes on where you start. */
  first: boolean
  /** This part builds to the plan's goal race (or has no race), not to a race on the way. */
  goal: boolean
  /** The goal race's kind, which sets the mix of hard sessions all the way. */
  goalType: RaceType | null
  /** The goal race, which the long run builds toward all the way. */
  goalRace: Race | null
  fit: PlanFitness
  /** The plan's last possible day. */
  maxEnd: Date
  /** Strength weeks in earlier parts, so the light start isn't repeated. */
  strengthWeeks: number
  /** Weeks before this part, and in the whole plan, for "Week 7 of 47". */
  weekOffset: number
  weekTotal?: number
  /**
   * After a race on the way: the biggest week before its taper, in km. The build picks up from
   * there rather than from the average of the taper, race and easy weeks just before this part.
   */
  resumeKm?: number
  /**
   * In a part after the first, the biggest week of the plan so far, in km, as checkPlan counts
   * it. This part's first week grows no more than a week may from it (LIMITS.growth).
   */
  biggestKm?: number
  /** The last sweat-rate test in earlier parts, YYYY-MM-DD, so tests stay SWEAT_TEST_DAYS apart. */
  lastSweatTest?: string | null
}

interface Segment {
  runs: PlannedRun[]
  weeks: PlanWeek[]
  notes: string[]
  end: string
  baseKm: number
  race: Race | null
  raceInPlan: boolean
  strengthWeeks: number
  /** The biggest week before the taper, in km, or the first week when the part starts in its taper. */
  peakKm: number
  lastSweatTest: string | null
}

function buildSegment(settings: PlanSettings, method: TrainingMethod, ctx: PlanContext, opt: SegmentOptions): Segment {
  const { today, profile } = ctx
  const todayKey = dayKey(today)
  const id = opt.id
  const notes: string[] = []

  const days = [...new Set(settings.days)].filter(d => Number.isInteger(d) && d >= 0 && d <= 6)
  const longDay = days.includes(settings.longRunDay) ? settings.longRunDay : lastOfWeek(days, profile.weekStart)
  // With a single training day a week there is no separate long run.
  const hasLong = days.length >= 2

  // ---- how long the plan runs
  const firstWeek = startOfWeek(today, profile.weekStart)
  const maxEnd = opt.maxEnd
  const race = settings.raceId
    ? ctx.races.find(r => r.id === settings.raceId && r.status === 'upcoming' && r.date > todayKey) ?? null
    : null
  if (settings.raceId && !race) notes.push('The race you picked is no longer upcoming, so the plan runs for a set number of weeks instead.')
  let raceInPlan = !!race
  let end = race ? parseDay(race.date) : addDays(firstWeek, Math.min(Math.max(1, Math.round(settings.weeks)), LIMITS.maxWeeks) * 7 - 1)
  if (end > maxEnd) {
    end = maxEnd
    raceInPlan = false
    notes.push(`${race!.name} is more than ${LIMITS.maxWeeks} weeks away, so this plan covers the next ${LIMITS.maxWeeks} weeks. Rebuild it nearer the time to add the taper.`)
  }
  const endKey = dayKey(end)
  // Weeks run up to the day before the race, so a race on the first day of a week doesn't leave
  // the days just before it as an ordinary week with a long run.
  const nWeeks = Math.floor(daysBetween(firstWeek, raceInPlan ? addDays(end, -1) : end) / 7) + 1

  // ---- where the runner is now
  const before = lastDays(ctx.runs, addDays(firstWeek, -1), 28)
  let base = sum(before, r => r.distanceKm) / 4
  const noRecent = base < 1 && !opt.resumeKm
  if (noRecent) base = Math.min(15, MIN_EASY_KM * Math.max(1, days.length))
  if (opt.resumeKm && opt.resumeKm > base) base = opt.resumeKm
  // A typical long run: the average of each recent week's longest run, races left out.
  const weekLongs = [1, 2, 3, 4].map(i => {
    const from = dayKey(addDays(firstWeek, -7 * i))
    const to = dayKey(addDays(firstWeek, -7 * (i - 1)))
    return Math.max(0, ...before.filter(r => r.kind !== 'race' && r.start.slice(0, 10) >= from && r.start.slice(0, 10) < to).map(r => r.distanceKm))
  }).filter(km => km > 0)
  const typicalLong = weekLongs.length ? avg(weekLongs) : 0
  // Your weekly average in the 12 weeks before the latest 4. After a break, the plan builds back toward it faster than for a new runner.
  const earlierKm = sum(lastDays(ctx.runs, addDays(firstWeek, -1), 84, 28), r => r.distanceKm) / 12
  const done = ranFrom(ctx.runs)
  const startCap = runCap(done, addDays(today, 1))
  const recentLong = Math.max(0, ...lastDays(ctx.runs, today, LIMITS.singleRunDays).filter(r => r.kind !== 'race').map(r => r.distanceKm))
  // The longest training run in the 8 weeks before, so after a taper and easy weeks the long run
  // picks up close to it instead of starting again from the short runs of those weeks.
  const priorLong = Math.max(0, ...lastDays(ctx.runs, addDays(firstWeek, -1), 56).filter(r => r.kind !== 'race').map(r => r.distanceKm))

  const newRunner = isNewRunner(ctx.runs, today)
  const injured = !!settings.injured
  // New runners, and runners injured in the last 12 months, build at the gentlest rate whatever intensity they pick.
  const gentle = newRunner || injured
  const pace: Intensity = gentle ? 'easy' : settings.intensity
  const growth = weeklyGrowth(method, pace)
  // A returning runner: well below their earlier level, but not new, injured or off for 4 weeks or more.
  const returning = opt.first && !gentle && !noRecent && base < RETURN_SHARE * earlierKm
  const wantHard = method.hard.length ? Math.min(LIMITS.hardPerWeek, method.hardPerWeek[settings.intensity], gentle ? 1 : LIMITS.hardPerWeek) : 0
  const type = race ? raceType(race.distanceKm) : null

  // ---- race pace and the mix of hard sessions
  const fit = opt.fit
  const easyMid = longPace(method, fit.vdot)
  const hasTempo = method.hard.some(s => s.kind === 'tempo')
  const hasIntervals = method.hard.some(s => s.kind === 'intervals')
  const shortRace = isShortRace(type)
  // Race-pace work is for the goal race only, not for races on the way. It builds on the kind of
  // session the method already has: intervals for 5 and 10 km, threshold runs for longer races.
  // The pace itself is set once the weekly distances are known, as a marathon's realistic time
  // depends on them.
  const wantsRaceSession = !!(opt.goal && race && type && (shortRace ? hasIntervals : hasTempo))

  const isCutback = (w: number) => method.build.cutbackEvery > 1 && (w + 1) % method.build.cutbackEvery === 0
  // Toward a race of 10 km or more the long run builds toward the race distance, as fast as the
  // single-run limit allows at this intensity. Otherwise it grows with the rest of the week.
  // Toward a half marathon it may go 1 km past the race distance: a longest run over 21 km went
  // with faster times and less slowing late in the race (Fokkema et al. 2020). Before a race on
  // the way, the long run keeps building toward the goal race.
  const buildTo = opt.goal ? (raceInPlan ? race : null) : opt.goalRace
  const longBuild = !!(buildTo && buildTo.distanceKm >= 10)
  const longWanted = longBuild ? Math.min(method.long.maxKm, buildTo!.distanceKm + (raceType(buildTo!.distanceKm) === 'half' ? 1 : 0)) : method.long.maxKm
  // No long run takes more than LONG_MAX_MINUTES at the long-run pace (BOOKS.longCap).
  const timeKm = longTimeKm(method, fit.vdot)
  const longMax = Math.min(longWanted, timeKm)
  // The long run grows only while it is at most this share of the week (BOOKS.longCap).
  const shareMax = longShareFor(days.length, settings.longRuns)
  let longHeld = false
  // When the goal race's own last weeks start, counted from this part's first week.
  const goalPhase = (opt.weekTotal ?? nWeeks) - opt.weekOffset - (opt.goalType === 'marathon' ? MARATHON_PACE_WEEKS : RACE_PHASE_WEEKS)
  const startLongAt = (rate: number) => Math.max(typicalLong, method.long.share * base, 0.9 * priorLong,
    longBuild && recentLong < longMax ? Math.min(longMax, recentLong * (1 + rate)) : 0)
  // The rest of the week has room for at least a short run or two on your other training days.
  const others = hasLong ? days.length - 1 : days.length
  const minOthers = sum([wantHard ? MIN_HARD_KM : MIN_EASY_KM, MIN_EASY_KM].slice(0, Math.min(2, others)), k => k)
  // After a race on the way, the first week grows no more than any week may on the plan's biggest
  // so far. That matters when the plan started in that race's taper: its biggest week is then a
  // taper week, which can be well under a long run near your recent longest plus the short runs.
  const startMax = opt.biggestKm != null ? opt.biggestKm * (1 + growth) : Infinity
  const firstLong = (rate: number) => (hasLong
    ? Math.min(startCap, method.long.maxKm, timeKm, startLongAt(rate), Math.max(MIN_EASY_KM, startMax - minOthers))
    : 0)
  // Toward a race far off, the long run spreads its build so it reaches its longest about when the
  // race-specific weeks start, instead of months early and then every week until the race.
  const buildWeeks = Array.from({ length: Math.max(0, goalPhase) }, (_, w) => w).filter(w => w > 0 && !isCutback(w)).length
  const fastest = longBuild ? longGrowth(pace) : growth
  const spread = longBuild && buildWeeks > 0 && firstLong(fastest) > 0 ? (longMax / firstLong(fastest)) ** (1 / buildWeeks) - 1 : fastest
  const longRate = longBuild ? Math.min(fastest, Math.max(0, spread)) : growth
  const L0 = firstLong(longRate)
  // The rest of the week starts from the rest of your recent running, and has room for at least
  // a short run or two on your other training days, so adding a day never shortens your long run.
  const R0 = Math.min(Math.max(base - L0, minOthers), Math.max(MIN_EASY_KM, startMax - L0))
  // Weekly distance stops growing at 15 km a training day, or your current average if more.
  const ceiling = Math.max(LIMITS.kmPerDay * days.length, base)
  let capped = false

  // Poor sleep or a raised resting heart rate over the past week holds the first two weeks steady.
  const strain = pastWeekStrain(ctx.health, today, method)
  const tired = !!strain

  // ---- weekly targets: the long run and the rest of the week each grow at their own pace
  const keep = method.taper.keep
  const taperLen = raceInPlan ? Math.min(keep.length, nWeeks) : 0
  // In the last weeks before a marathon, long runs take turns: a stretch at marathon pace, then a fast finish.
  const marathonPaceWeeks = opt.goal && type === 'marathon' && wantsRaceSession && raceInPlan && hasLong
  const inMarathonPhase = (w: number) => marathonPaceWeeks && w >= nWeeks - MARATHON_PACE_WEEKS
  let marathonPaceTurn = true
  // In the last weeks before a half marathon, every other long run finishes at half-marathon pace (BOOKS.fastFinish).
  const halfFinishWeeks = opt.goal && type === 'half' && wantsRaceSession && raceInPlan && hasLong
  let halfFinishTurn = true
  const targets: { start: Date; target: number; long: number; kind: WeekKind; marathonPace: boolean; fastFinish: boolean }[] = []
  let peakL = L0
  let peakR = R0
  let skippedCutback = false
  for (let w = 0; w < nWeeks; w++) {
    const start = addDays(firstWeek, w * 7)
    const t = w - (nWeeks - taperLen)
    let L = peakL
    let R = peakR
    let kind: WeekKind = 'build'
    const cutback = isCutback(w)
    if (t >= 0) {
      const k = keep[keep.length - taperLen + t]
      L = peakL * k
      R = peakR * k
      kind = 'taper'
    } else if (w === 0) {
      kind = tired ? 'hold' : 'build'
    } else if (cutback && !(taperLen && t === -1)) {
      L = peakL * (1 - method.build.cutbackPct)
      R = peakR * (1 - method.build.cutbackPct)
      kind = 'cutback'
    } else if (tired && w < 2) {
      kind = 'hold'
    } else if (inMarathonPhase(w) && marathonPaceTurn) {
      // A week with a marathon-pace long run holds steady rather than growing, so the week after
      // it never jumps more than 10% past the biggest one before.
      if (cutback) skippedCutback = true
      kind = 'hold'
    } else {
      // A harder week right before the taper helped in Wang et al. 2023, so it is never a lighter one.
      if (cutback) skippedCutback = true
      // Back toward your earlier level at up to the 10% limit, then at the usual rate.
      R = peakR * (1 + (returning && peakL + peakR < earlierKm ? Math.max(growth, LIMITS.growth) : growth))
      // A long run behind its share of the week, after waiting for the week to catch up, may grow
      // faster than its spread-out rate to reach that share, though never faster than `fastest`.
      const grown = peakL * (1 + longRate)
      const catchUp = shareMax < 1 ? Math.min(peakL * (1 + fastest), shareMax * (grown + R)) : 0
      L = peakL >= longMax ? peakL : Math.min(longMax, Math.max(grown, catchUp))
      // The week grows as before, but the long run grows only while it stays within its share of
      // the week, and the rest of the week takes what it can't. It never shrinks for it: one that is
      // already a bigger share waits for the rest of the week to catch up.
      const longCap = (week: number) => Math.max(peakL, shareMax * week)
      if (L > longCap(L + R)) {
        const week = L + R
        L = longCap(week)
        R = week - L
        longHeld = true
      }
      if (L + R > ceiling) {
        // The long run keeps growing up to its share of the most a week may be; the rest of the week gives way.
        if (L > longCap(ceiling)) {
          L = longCap(ceiling)
          longHeld = true
        }
        R = Math.max(minOthers, ceiling - L)
        L = Math.min(L, ceiling - R)
        capped = true
        if (L + R <= peakL + peakR + 0.05) kind = 'hold'
      }
      peakL = L
      peakR = R
    }
    if (raceInPlan && w === nWeeks - 1) kind = 'race'
    let marathonPace = false
    let fastFinish = false
    if (inMarathonPhase(w) && kind !== 'cutback' && kind !== 'race') {
      marathonPace = marathonPaceTurn
      fastFinish = !marathonPaceTurn
      marathonPaceTurn = !marathonPaceTurn
      // That week's long run is a little shorter, so the longest ones alternate with these.
      if (marathonPace) L *= MARATHON_PACE_LONG
    } else if (halfFinishWeeks && w >= nWeeks - RACE_PHASE_WEEKS && kind !== 'cutback' && kind !== 'race') {
      fastFinish = halfFinishTurn
      halfFinishTurn = !halfFinishTurn
    }
    targets.push({ start, target: L + R, long: L, kind, marathonPace, fastFinish })
  }

  // ---- race pace: from your goal, or the realistic range from your recent results and, for a
  // marathon, this plan's weekly distance over the 12 weeks before the taper (READINESS_SOURCE)
  const preTaper = targets.filter(t => t.kind !== 'taper' && t.kind !== 'race').slice(-12)
  const planWeeklyKm = opt.goal && raceInPlan && preTaper.length ? avg(preTaper.map(t => t.target)) : undefined
  const ready = race ? raceReadiness(race, { runs: ctx.runs, races: ctx.races, today, planWeeklyKm }) : null
  const rp = race ? racePaceFor(race, fit.vdot, method, ready) : null
  const rpSession = wantsRaceSession && rp ? raceSession(type!, rp) : null
  const rotation = hardRotation(method, opt.goalType ?? type, rpSession)

  // ---- notes on where the plan starts, in its first part
  const firstTarget = targets[0]?.target ?? 0
  if (opt.first) {
    if (noRecent) {
      notes.push(`There are no runs in the 4 weeks before this one, so the plan starts gently at about ${fmtKm(firstTarget)} a week.`)
    } else {
      notes.push(`It starts from your average of ${fmtKm(base)} a week over the last 4 weeks.`)
      if (firstTarget > base * (1 + LIMITS.growth) + 0.05) {
        notes.push(`Your first week is bigger, about ${fmtKm(firstTarget)}, because it keeps a long run near your recent longest and adds short runs on your other training days. ${EVIDENCE.singleRun} found injuries followed single runs that went well past the recent longest, not weeks that grew.`)
      }
      // Where the first long run comes from, so the numbers add up.
      const firstLongKm = floorKm(targets[0]?.long ?? 0)
      if (hasLong && firstLongKm > 0) {
        const longestOf = (rs: Run[]) => rs.reduce<Run | null>((a, r) => (!a || r.distanceKm > a.distanceKm ? r : a), null)
        const when = (r: Run) => fmtDate(parseDay(r.start.slice(0, 10)))
        const prior = longestOf(lastDays(ctx.runs, addDays(firstWeek, -1), 56).filter(r => r.kind !== 'race'))
        const recent = longestOf(lastDays(ctx.runs, today, LIMITS.singleRunDays))
        const terms = {
          prior: 0.9 * priorLong,
          typical: typicalLong,
          share: method.long.share * base,
          grow: longBuild && recentLong < longMax ? Math.min(longMax, recentLong * (1 + longRate)) : 0,
        }
        const top = (Object.keys(terms) as (keyof typeof terms)[]).reduce((a, k) => (terms[k] > terms[a] ? k : a))
        const why = {
          prior: prior ? `it picks up near your longest run of the last 8 weeks, ${fmtKm(prior.distanceKm)} on ${when(prior)}` : 'it picks up near your longest run of the last 8 weeks',
          typical: 'it is about the longest run of a typical recent week',
          share: `it is about ${Math.round(method.long.share * 100)}% of your weekly average`,
          grow: 'it builds on your longest run of the last 30 days',
        }[top]
        const held = recent && top !== 'grow' && startLongAt(longRate) > startCap + 0.05
          ? `, held to ${LIMITS.singleRun * 100}% past your longest run of the last ${LIMITS.singleRunDays} days, ${fmtKm(recent.distanceKm)} on ${when(recent)}`
          : ''
        notes.push(`Your first long run is ${fmtKm(firstLongKm)}: ${why}${held}.`)
      }
    }
    notes.push(`No run is more than ${LIMITS.singleRun * 100}% longer than the longest you ran in the ${LIMITS.singleRunDays} days before it: past that point ${EVIDENCE.singleRun} found more overuse injuries. If you miss a long run, the dashboard offers to shorten the next one.`)
    if (newRunner) {
      notes.push(`Your running history starts less than ${Math.round(NEW_RUNNER_DAYS / 7)} weeks ago. ${EVIDENCE.newRunners} found new runners get injured about twice as often, so distance builds at the gentlest rate and there is at most one hard session a week.`)
    }
    if (injured) {
      notes.push(`You had a running injury in the last 12 months. ${EVIDENCE.injury} found a previous injury is one of the risk factors for a new one, so distance builds at the gentlest rate and there is at most one hard session a week. The reviews behind that finding were of low quality.`)
    }
    if (returning) {
      notes.push(`Before the last 4 weeks you averaged about ${fmtKm(earlierKm)} a week, so the plan builds back toward that at up to ${LIMITS.growth * 100}% a week, faster than for someone new to running, then at the usual rate. The single-run limit still holds: ${EVIDENCE.singleRun} linked injuries to single runs well past the recent longest, not to weeks that grew.`)
    }
    if (fit.vdot) notes.push(`Paces come from a VDOT of ${fit.vdot.toFixed(1)}, from ${fit.from}.`)
    else notes.push('There is no timed run or VO₂ max estimate yet, so sessions have heart-rate zones and effort but no pace targets.')
  }

  const paceText = (sec: number | null) => (sec ? `${fmtPace(sec)} /${unit()}` : null)
  const rpText = paceText(rp?.sec ?? null)
  // A goal more than 2% faster than your result nearest the race distance predicts: on race day,
  // start nearer the predicted pace, as most runners who start fast slow down (EVIDENCE.pacing).
  const goalAhead = !!(rp?.fromGoal && rp.ahead && rp.predicted)
  const startAt = goalAhead
    ? `start at about ${paceText(rp!.predicted)}, what ${rp!.basis ?? 'your best times'} predicts, rather than your goal pace of ${rpText}. If you feel strong after halfway, pick it up`
    : `start at ${rpText ?? 'your race pace'} or a little slower, and hold it evenly`
  // How long the race should take, and whether that is long enough to load up on carbohydrate first.
  const raceSec = race ? (rp?.sec ? rp.sec * race.distanceKm : race.goalSec) : null
  const loading = !!raceSec && raceSec > LOAD_MINUTES * 60
  const loadGrams = profile.weightKg > 0 ? ` (about ${Math.round(profile.weightKg) * 10}–${Math.round((profile.weightKg * 12) / 10) * 10} g a day for you)` : ''
  const loadText = `for the 36–48 hours before the race, eat about 10–12 g of carbohydrate per kg of body weight a day${loadGrams}`
  if (opt.goal && race && type && method.hard.length) {
    const both = hasTempo && hasIntervals
    const every = Math.round(rotation.race.length / Math.max(1, rotation.race.filter(s => s === rpSession).length))
    const familiar = rpSession && shortRace
      ? ` In the last ${RACE_PHASE_WEEKS} weeks, ${every === 2 ? 'every other hard session' : `one hard session in ${['three', 'four', 'five'][every - 3] ?? every}`} is repeats at ${RACE_WORD[type]} pace${rpText ? `, about ${rpText}` : ''}, so race pace feels familiar on the day. Race-pace work in the last weeks follows coaching books such as ${BOOKS.shortRace}, not a study.`
      : ''
    const mix: Record<RaceType, string> = {
      '5k': 'Toward a 5 km race, two hard sessions in three are intervals.',
      '10k': 'Toward a 10 km race, intervals and threshold runs take turns.',
      half: `Toward a half marathon, most hard sessions are threshold runs${rpSession ? `, and in the last ${RACE_PHASE_WEEKS} weeks every other one is at half-marathon pace${rpText ? `, about ${rpText}` : ''}. Its stretch at that pace grows from ${fmtKm(HALF_PACE_FIRST_KM)} by ${fmtKm(HALF_PACE_STEP_KM)} a run, toward ${fmtKm(HALF_PACE_MAX_KM)} as far as your weeks allow, as in ${BOOKS.halfPace}` : ''}.`,
      marathon: `Toward a marathon, most hard sessions are threshold runs${rpSession ? `. In the last ${MARATHON_PACE_WEEKS} weeks your long runs take turns, as in ${BOOKS.racePace}: one has a stretch at marathon pace${rpText ? `, about ${rpText}` : ''}, growing from ${fmtKm(MARATHON_PACE_FIRST_KM)} toward ${fmtKm(MARATHON_PACE_MAX_KM)}${wantHard >= 2 ? `, in place of one of that week's ${wantHard} hard sessions` : wantHard === 1 ? ', in place of that week\'s hard session' : ''}, and the next finishes with its last ${fmtKm(FAST_FINISH_KM)} at marathon pace. The ones with a stretch are a little shorter, so the longest long runs come between them` : ''}.`,
    }
    const why: Record<RaceType, string> = {
      '5k': `${EVIDENCE.raceDistance} found 5 and 10 km times depend most on VO₂ max and the speed you reach at it.`,
      '10k': `${EVIDENCE.raceDistance} found 5 and 10 km times depend most on VO₂ max and the speed you reach at it.`,
      half: `${EVIDENCE.raceDistance} found VO₂ max explains less of half-marathon times than of 5 and 10 km times, and in the 92 marathon plans ${EVIDENCE.marathonPlans} studied, most running above easy was at a moderate effort.`,
      marathon: `${EVIDENCE.raceDistance} found marathon times depend most on how much you train, and in the 92 marathon plans ${EVIDENCE.marathonPlans} studied, most running above easy was at a moderate effort.`,
    }
    if (both) notes.push(`${mix[type]} ${why[type]}${familiar}`)
    else if (type === 'half' || type === 'marathon') notes.push(hasTempo ? `${mix[type]} ${why[type]}` : `This method has no threshold runs, so there is no ${RACE_WORD[type]}-pace work either.`)
    else if (familiar) notes.push(familiar.trim())
    const rpRuns = shortRace ? 'race-pace repeats' : 'race-pace runs'
    if (rpSession && rp && race.goalSec && rp.sec) {
      const goal = fmtDuration(race.goalSec)
      if (rp.capped) {
        notes.push(shortRace
          ? `Your goal of ${goal} needs ${paceText(race.goalSec / race.distanceKm)}, more than ${SHORT_GOAL_STRETCH * 100}% faster than your best times predict, so ${rpRuns} use ${rpText}, the pace they predict, until a faster race or time trial shows you're ready. The ${SHORT_GOAL_STRETCH * 100}% limit is a precaution, not from a study.`
          : `Your goal of ${goal} needs ${paceText(race.goalSec / race.distanceKm)}, faster than your threshold pace, so ${rpRuns} use ${rpText}, the pace your best times predict, until a faster race or time trial shows you're ready.`)
      }
      else if (rp.ahead && rp.predicted) {
        const source = rp.basis ? `${rp.basis.charAt(0).toUpperCase()}${rp.basis.slice(1)} predicts` : 'Your best times predict'
        notes.push(`${rpRuns.charAt(0).toUpperCase()}${rpRuns.slice(1)} use your goal of ${goal}, ${rpText}. ${source} about ${paceText(rp.predicted)} for now, so check your heart rate and effort on them.`)
      }
    } else if (rpSession && rp?.sec) {
      notes.push(`Race pace, ${rpText}, comes from ${rp.basis ?? 'your best times'}. Set a goal time on the race to use that instead.`)
    }
  }
  if (opt.goal && race && raceInPlan && ready) {
    const goal = race.goalSec ? fmtDuration(race.goalSec) : ''
    const where = !race.goalSec ? ''
      : race.goalSec < ready.low - 1 ? ` Your goal of ${goal} is faster than that.`
      : race.goalSec > ready.high + 1 ? ` Your goal of ${goal} is slower than that, so you may be able to aim higher.`
      : ` Your goal of ${goal} is within it.`
    const weekly = ready.weekly ? ` and ${weeklyText(ready)}` : ''
    notes.push(`A realistic time for ${race.name}: ${rangeText(ready)}, from ${ready.basis}${weekly} (${READINESS_SOURCE}).${where}${ready.notes.length ? ` ${ready.notes.join(' ')}` : ''}`)
  }
  const zonesOk = profile.maxHr > profile.restingHr
  if (opt.first) {
    const vo2 = ctx.runs.find(r => r.vo2max != null)?.vo2max
    if (fit.vdot && vo2 && !fit.from.includes('VO₂') && Math.abs(vo2 - fit.vdot) / fit.vdot > 0.1) {
      notes.push(vo2 > fit.vdot
        ? `Your watch's VO₂ max of ${vo2.toFixed(1)} is well above that. Paces follow the VDOT because it comes from what you have actually run. ${EVIDENCE.physiology} explain that race times also depend on how much of your VO₂ max you can hold and on running economy, so a gap like this suggests threshold runs and strength work may help you most. It can also mean your best timed run wasn't all-out.`
        : `Your watch's VO₂ max of ${vo2.toFixed(1)} is well below that. Paces follow the VDOT because it comes from what you have actually run.`)
    }
    notes.push(zonesOk
      ? `Heart-rate zones use the resting (${profile.restingHr} bpm) and max (${profile.maxHr} bpm) heart rate on your profile.`
      : 'Set your resting and max heart rate on your profile to get heart-rate zones.')
    notes.push(`Effort is on the 6–20 scale ${EVIDENCE.effort} use, where 6 is resting and 20 is all-out. Go by pace, heart rate and effort together: on a hot or tired day, slow down to keep your heart rate and effort in range.`)
    if (strain) notes.push(`Over the past week ${strain}, so the first two weeks hold your distance steady instead of building.`)
  }
  if (capped) {
    notes.push(ceiling > LIMITS.kmPerDay * days.length
      ? `Weekly distance stays near your current average of ${fmtKm(ceiling)}, which is already more than ${LIMITS.kmPerDay} km for each training day.`
      : `Weekly distance stops growing at ${fmtKm(ceiling)}, about ${LIMITS.kmPerDay} km for each training day. In the 92 marathon plans ${EVIDENCE.marathonPlans} studied, those with the least distance peaked at about 59 km with about 4 runs a week. More training days would raise it.`)
  }
  if (hasLong && (longHeld || longWanted > timeKm)) {
    const share = shareMax < 1 ? ` and grow only while they are at most ${Math.round(shareMax * 100)}% of the week, so at times one waits for the rest of the week to catch up` : ''
    const choice = settings.longRuns && settings.longRuns !== 'standard' && shareMax < 1
      ? ` You chose ${settings.longRuns} long runs, so that share is ${Math.round(shareMax * 100)}% rather than ${Math.round(longShareFor(days.length) * 100)}%.`
      : ''
    notes.push(`Long runs stay under ${LONG_MAX_MINUTES / 60} hours, about ${fmtKm(timeKm)} at your long-run pace,${share}. That follows ${BOOKS.longCap}, not a study.${choice}${longHeld && days.length < 7 ? ' More training days would let your weeks, and so your long run, grow further.' : ''}`)
  }

  // ---- sessions
  const manual = ctx.planned.filter(p => !p.planId)
  const manualDates = new Set(manual.map(p => p.date))
  // Hard runs the runner planned themselves count when keeping hard days apart.
  const manualHard = manual.filter(p => isHard(p.kind) && p.date >= todayKey).map(p => parseDay(p.date))
  const ranToday = ctx.runs.some(r => r.start.startsWith(todayKey))
  const lastHardBefore = race && raceInPlan ? dayKey(addDays(parseDay(race.date), -LIMITS.hardBeforeRace)) : null
  const ref = (page?: string) => citation(method, page)
  // Runs done, runs planned by hand, and the plan's own runs as they are placed: the single-run limit counts them all.
  const history: Ran[] = [...done, ...manualAhead(ctx.planned, todayKey)]
  const cap = (d: Date) => runCap(history, d)

  const out: PlannedRun[] = []
  const weeks: PlanWeek[] = []
  let prevHard: Date[] = []
  let prevLong: Date | null = null
  let hardIdx = 0
  let fewerHard = false
  let longMerged = false
  let restDays = false
  let longest = 0
  let lastEasyCount = 0
  let fuelRuns = 0
  let rehearseRuns = 0
  let repeatRuns = 0
  let mediumRuns = 0
  let stridesRuns = 0
  /** Long runs so far with a stretch at marathon pace, which each grow a little on the one before. */
  let stretches = 0
  /** Half-marathon-pace runs so far, which each grow a little on the one before. */
  let halfStretches = 0
  let halfFinishes = 0
  const weekTotal = opt.weekTotal ?? nWeeks

  // A time trial: when no race in the next TRIAL_EVERY_WEEKS weeks will show your fitness, and
  // there was no race or time trial in as many weeks before. Not for new or injured runners.
  const trialsOk = !gentle && wantHard > 0 && method.hard.length > 0
  const upcoming = ctx.races.filter(r => r.status === 'upcoming').map(r => r.date)
  const timed = [
    ...ctx.races.filter(r => r.status === 'completed').map(r => r.date),
    ...ctx.runs.filter(r => r.kind === 'race').map(r => r.start.slice(0, 10)),
    ...upcoming,
  ]
  const trialPct = fit.vdot ? raceIntensity(fit.vdot, TRIAL_KM) : TYPICAL_RACE_PCT['5k']
  const trialPace = fit.vdot ? paceText(paceAtIntensity(fit.vdot, trialPct)) : null
  let trials = 0
  // 2% of body weight: the most to lose by sweating on a long run or in a race (EVIDENCE.hydration).
  const dryKg = profile.weightKg > 0 ? (profile.weightKg * 0.02).toFixed(1) : null
  // Sweat-rate tests, at most one every SWEAT_TEST_DAYS days, counting the plan's earlier parts.
  let lastSweat = opt.lastSweatTest ? parseDay(opt.lastSweatTest) : null
  let sweatTests = 0

  const push = (p: Omit<PlannedRun, 'id' | 'planId'>) => {
    out.push({ id: `p${uid()}`, planId: id, ...p })
    history.push({ date: p.date, km: p.distanceKm })
  }
  /** Why a hard session is there: the method's own, or race-specific work. */
  const sessionWhy = (def: MethodSession) => {
    if (def !== rpSession) return `${def.name} from ${ref(def.source)}.`
    if (shortRace) return `${def.name}, for the last ${RACE_PHASE_WEEKS} weeks before ${race!.name}, as in ${BOOKS.shortRace}.`
    if (type === 'half') return `${def.name}, for the last ${RACE_PHASE_WEEKS} weeks before ${race!.name} (${EVIDENCE.raceDistance}). Each one is a little longer than the one before, as in ${BOOKS.halfPace}.`
    return `${def.name}, for the last ${RACE_PHASE_WEEKS} weeks before ${race!.name} (${EVIDENCE.raceDistance}).`
  }
  /** What a session is for, as a sentence after how to run it. */
  const purpose = (s: Slot): string => {
    if (s.medium) return ''
    if (s.def === rpSession) return shortRace ? ' Repeats let you practise race pace in pieces you can recover from.' : ' It gets you used to the pace you will race at.'
    if (s.kind === 'easy') return ' Easy running builds your aerobic fitness and lets you recover between harder days.'
    if (s.kind === 'long') return ' Long runs build the endurance to keep going late in a race.'
    if (s.kind === 'tempo') return ' This raises the pace you can hold for about an hour.'
    if (s.kind === 'intervals') return ' This raises your VO₂ max, the most oxygen your body can use.'
    return ''
  }

  targets.forEach((wk, w) => {
    const dates = Array.from({ length: 7 }, (_, i) => addDays(wk.start, i))
    const from = dayKey(dates[0])
    const to = dayKey(dates[6])
    const doneKm = sum(ctx.runs.filter(r => r.start.slice(0, 10) >= from && r.start.slice(0, 10) <= to), r => r.distanceKm)
    const manualKm = sum(manual.filter(p => p.date >= from && p.date <= to && (p.date > todayKey || (p.date === todayKey && !ranToday))), p => p.distanceKm)
    const avail = dates.filter(d => {
      const k = dayKey(d)
      return days.includes(d.getDay()) && k >= todayKey && k <= endKey && !(k === todayKey && ranToday)
        && !manualDates.has(k) && !(race && raceInPlan && k >= race.date)
    })
    const fullWeek = avail.length >= days.length
    weeks.push({ start: from, kind: wk.kind, targetKm: round1(wk.target) })
    const head = `Week ${w + 1 + opt.weekOffset} of ${weekTotal}, ${WEEK_WORDS[wk.kind]}.`
    const racePhase = raceInPlan && w >= nWeeks - RACE_PHASE_WEEKS
    const turn = racePhase ? rotation.race : rotation.base

    if (wk.kind === 'race' && race) {
      // Race week keeps your usual running days and one short faster session (Wang et al. 2023),
      // with less distance: at race pace before a half or full marathon. The race itself isn't
      // counted in the week's distance.
      const budget = Math.max(0, wk.target - doneKm - manualKm)
      const hardOk = wantHard > 0 && method.hard.length > 0
      const hardDate = hardOk ? pickHard(avail.filter(d => !lastHardBefore || dayKey(d) <= lastHardBefore), 1, [...prevHard, ...manualHard, ...(prevLong ? [prevLong] : [])])[0] : undefined
      const def = rpSession ?? turn[hardIdx % Math.max(1, turn.length)]
      const hardKm = hardDate ? floorKm(Math.min(cap(hardDate), Math.max(MIN_HARD_KM, def.share * wk.target))) : 0
      const easyDates = avail.filter(d => d !== hardDate)
      // The day before the race is a short shakeout at most.
      const easyKm = (d: Date) => floorKm(Math.min(daysBetween(d, parseDay(race.date)) <= 1 ? MIN_EASY_KM + 1 : 8, cap(d),
        Math.max(MIN_EASY_KM, easyDates.length ? (budget - hardKm) / easyDates.length : 0)))
      const total = hardKm + sum(easyDates, easyKm)
      // Fewer repeats than usual: the part at the target pace stays within the method's hard share.
      const workKm = hardDate ? Math.min(round1(hardKm * workShare(def)), Math.floor((1 - method.easyShare - 0.03) * total * 10) / 10) : 0
      for (const date of avail) {
        if (date === hardDate && workKm >= 1) {
          push({
            date: dayKey(date), kind: def.kind, name: def.name, distanceKm: hardKm, workKm,
            note: repeatsFor(def, workKm, fit.vdot)
              ? `${hardNote(def, workKm, fit.vdot)} Shorter than usual: enough to keep your legs used to it without tiring them.`
              : `${def.detail} Shorter than usual, with about ${fmtKm(workKm)} at the target pace: enough to keep your legs used to it without tiring them.`,
            ...paceRange(fit.vdot, def.vdotPct), zone: zonesOk ? def.zone : undefined, effort: effortRange(def.vdotPct),
            why: `Race week: ${race.name} is on ${fmtDate(parseDay(race.date), 'long')}. A short ${def.name.toLowerCase()} keeps the intensity in the taper (${EVIDENCE.taper}).`,
          })
        } else {
          const lastRun = date === avail[avail.length - 1]
          const toRace = daysBetween(date, parseDay(race.date))
          const load = loading && toRace >= 1 && toRace <= 2
            ? ` Carbohydrate loading: ${loadText}, mostly from easy-to-digest foods such as rice, bread, pasta, potatoes and sports drinks (${EVIDENCE.fuel}).`
            : ''
          push({
            date: dayKey(date), kind: 'easy', distanceKm: date === hardDate ? floorKm(Math.min(hardKm, 8)) : easyKm(date),
            note: `Short and relaxed, so you arrive at the race fresh.${lastRun ? ` On race day, ${startAt}.` : ''}${load}`,
            ...paceRange(fit.vdot, method.easy.vdotPct), zone: zonesOk ? method.easy.zone : undefined, effort: effortRange(method.easy.vdotPct),
            why: `Race week: ${race.name} is on ${fmtDate(parseDay(race.date), 'long')}. Easy run from ${ref(method.easy.source)}.`,
          })
        }
      }
      return
    }

    const room = Math.max(0, wk.target - doneKm - manualKm)
    const longDate = hasLong ? avail.find(d => d.getDay() === longDay) : undefined
    // A long run with a stretch at marathon pace takes the place of one of the week's hard sessions.
    const marathonPace = wk.marathonPace && !!longDate
    // The taper keeps the usual number of hard sessions, only shorter (Wang et al. 2023).
    const hardCap = marathonPace ? Math.max(0, wantHard - 1) : wantHard
    const candidates = avail.filter(d => d !== longDate && (!lastHardBefore || dayKey(d) <= lastHardBefore))
    const keepEasy = wk.kind === 'taper' ? lastEasyCount : 0
    // A time trial takes the place of the week's first hard session (BOOKS.trial): only in a full
    // week that is building or holding, from the third week on.
    const weekStart = dates[0]
    const sinceTimed = timed.filter(d => d < from).sort().pop()
    const trialWeek = trialsOk && w >= 2 && fullWeek && (wk.kind === 'build' || wk.kind === 'hold')
      && !upcoming.some(d => d >= from && daysBetween(weekStart, parseDay(d)) < TRIAL_EVERY_WEEKS * 7)
      && (!sinceTimed || daysBetween(parseDay(sinceTimed), weekStart) >= TRIAL_EVERY_WEEKS * 7)
    const trialDef: HardSession | null = trialWeek
      ? {
        kind: 'intervals', name: `${TRIAL_KM} km time trial`, vdotPct: [trialPct - 0.01, trialPct + 0.01], zone: 5,
        share: (TRIAL_KM + TRIAL_EXTRA_KM) / Math.max(1, wk.target), workShare: TRIAL_KM / (TRIAL_KM + TRIAL_EXTRA_KM), detail: '',
      }
      : null
    const tryFill = (trial: HardSession | null): { filled: Filled | null; used: number } => {
      let best: Filled | null = null
      let bestUsed = 0
      for (let h = Math.min(hardCap, candidates.length); h >= (trial ? 1 : 0); h--) {
        // First keep hard days away from long runs too; if they don't fit, only away from each other.
        let hardDates = pickHard(candidates, h, [...prevHard, ...manualHard, ...(prevLong ? [prevLong] : []), ...(longDate ? [longDate] : [])])
        if (hardDates.length < h) hardDates = pickHard(candidates, h, [...prevHard, ...manualHard])
        if (hardDates.length < h) continue
        const hardDefs = hardDates.map((_, i) => (trial && i === 0 ? trial : turn[(hardIdx + i - (trial ? 1 : 0)) % turn.length]))
        const f = fillWeek({
          target: wk.target, room, long: wk.long, avail, longDate, hardDates, hardDefs, method, cap, keepEasy,
          recent: [...prevHard, ...(prevLong ? [prevLong] : [])], prevLong: prevLong ?? undefined, taper: wk.kind === 'taper',
        })
        if (!f) continue
        // A time trial needs its whole distance; one the week's room for hard running squeezes isn't one.
        if (trial && (f.slots.find(s => s.def === trial)?.km ?? 0) < TRIAL_KM + TRIAL_EXTRA_KM - 0.05) continue
        // A hard session never squeezes the long run much below what it could be; drop the hard session instead.
        // A taper lets it squeeze more, since keeping the intensity matters more there than the long run.
        const could = longDate ? floorKm(Math.min(wk.long, cap(longDate), room)) : 0
        const squeezed = !!longDate && could >= MIN_EASY_KM && f.longKm < could * (wk.kind === 'taper' ? 0.7 : 0.9)
        if (!squeezed) return { filled: f, used: h }
        // A time trial is never worth a squeezed long run: the week goes without it.
        if (!trial && (!best || f.longKm > best.longKm)) { best = f; bestUsed = h }
      }
      return { filled: best, used: bestUsed }
    }
    let { filled, used } = trialDef ? tryFill(trialDef) : { filled: null as Filled | null, used: 0 }
    const trialPlaced = !!filled
    if (!filled) ({ filled, used } = tryFill(null))
    if (!filled) return
    // Only full weeks count: a part week, like this one, naturally has fewer.
    if (used < hardCap && fullWeek) fewerHard = true
    if (filled.longMerged) longMerged = true
    if (fullWeek && filled.slots.length < avail.length && wk.kind !== 'taper') restDays = true
    // A time trial takes a hard session's place without moving the turn of the others.
    hardIdx += used - (trialPlaced ? 1 : 0)
    const slots = filled.slots
    if (trialPlaced) {
      timed.push(dayKey(slots.find(s => s.def === trialDef)!.date))
      trials++
    }
    const hardRoom = () => (1 - method.easyShare) * sum(slots, s => s.km) - sum(slots, s => s.workKm ?? 0)

    // Half-marathon-pace stretches grow from one run to the next (BOOKS.halfPace), within the
    // week's share of harder running and leaving room for a warm-up and cool-down.
    if (type === 'half' && rpSession) {
      for (const s of slots.filter(x => x.def === rpSession)) {
        const hp = floorHalf(Math.min(HALF_PACE_FIRST_KM + HALF_PACE_STEP_KM * halfStretches, HALF_PACE_MAX_KM, s.km * HALF_PACE_SHARE, (s.workKm ?? 0) + hardRoom()))
        if (hp < 3) continue
        s.workKm = hp
        halfStretches++
        // A short stretch makes a shorter run, not a long warm-up and cool-down: the distance it
        // frees goes to the week's easy runs, within the single-run limit and never past the long run.
        const km = Math.max(MIN_HARD_KM, floorHalf(hp / workShare(rpSession)))
        const easy = slots.filter(x => x.kind === 'easy' && !x.medium)
        if (km >= s.km || !easy.length) continue
        const longKm = slots.find(x => x.kind === 'long')?.km ?? Infinity
        let freed = s.km - km
        const each = freed / easy.length
        s.km = km
        for (const e of easy) {
          const add = Math.max(0, floorKm(Math.min(e.km + each, cap(e.date), longKm)) - e.km)
          e.km += add
          freed -= add
        }
        // What the easy runs couldn't take stays with the session as easy running.
        s.km = floorKm(s.km + Math.max(0, freed))
      }
    }

    // Marathon-pace work stays inside the week's share of harder running. The stretches grow from
    // one long run to the next; a fast finish is the last few km, at marathon or half-marathon pace.
    const longSlot = slots.find(s => s.kind === 'long')
    let finishKm = 0
    if ((marathonPace || wk.fastFinish) && longSlot) {
      if (marathonPace) {
        const mp = floorHalf(Math.min(longSlot.km * MARATHON_PACE_SHARE, MARATHON_PACE_FIRST_KM + MARATHON_PACE_STEP_KM * stretches, MARATHON_PACE_MAX_KM, hardRoom()))
        if (mp >= 3) { longSlot.workKm = mp; stretches++ }
      } else {
        finishKm = floorHalf(Math.min(FAST_FINISH_KM, hardRoom()))
        if (finishKm >= 2) longSlot.workKm = finishKm
        else finishKm = 0
      }
    }
    const raceWord = type ? `${RACE_WORD[type]} pace` : 'race pace'

    // Up to STRIDES_PER_WEEK easy runs finish with strides (BOOKS.strides): never the medium-long run,
    // nor the day after a long run or hard session, and not after a recent injury.
    const tiring = [...slots.filter(s => s.kind === 'long' || isHard(s.kind)).map(s => s.date), ...prevHard, ...(prevLong ? [prevLong] : [])]
    const fresh = injured ? [] : slots.filter(s => s.kind === 'easy' && !s.medium && !tiring.some(t => daysBetween(t, s.date) === 1))
    const strides = new Set(fresh.length <= STRIDES_PER_WEEK ? fresh : [fresh[0], fresh[fresh.length - 1]])

    for (const s of slots) {
      let note = (s.workKm ? hardNote(s.def, s.workKm, fit.vdot) : s.def.detail) + purpose(s)
      if (s.def !== rpSession && repeatsFor(s.def, s.workKm ?? 0, fit.vdot)) repeatRuns++
      let why = `${head} ${sessionWhy(s.def)}`
      if (s.medium) {
        why = `${head} Medium-long run, as in ${BOOKS.mediumLong}.`
        mediumRuns++
      }
      if (s.def === trialDef) {
        note = `Easy warm-up of about ${fmtKm(2)} with a few strides, then ${fmtKm(TRIAL_KM)} as fast as you can hold evenly${trialPace ? `, starting at about ${trialPace}, what your current fitness predicts` : ''}, then an easy cool-down. A flat route or a track works best. It shows your fitness now, with no race coming to show it. If it's your best 5 km of the last 6 months, rebuild your plan so your paces move up.`
        why = `${head} ${TRIAL_KM} km time trial in place of a hard session: there's no race in the next ${TRIAL_EVERY_WEEKS} weeks, and paces should come from a recent race or time trial, as in ${BOOKS.trial}.`
      }
      if (strides.has(s)) {
        note += STRIDES_NOTE
        stridesRuns++
      }
      if (s.kind === 'long') {
        longest = Math.max(longest, s.km)
        if (s.workKm) {
          note = finishKm
            ? `Easy and steady, then the last ${fmtKm(s.workKm)} at ${raceWord}${rpText ? ` (about ${rpText})` : ''}, to practise holding it on tired legs.`
            : `Easy, with ${fmtKm(s.workKm)} at ${raceWord}${rpText ? ` (about ${rpText})` : ''} in the second half, then easy to the end, to practise holding it on tired legs.`
          if (type === 'half') {
            why += ` A fast finish for the last ${RACE_PHASE_WEEKS} weeks before ${race!.name}, as in ${BOOKS.fastFinish}.`
            halfFinishes++
          } else why += ` Marathon-pace work for the last ${MARATHON_PACE_WEEKS} weeks before ${race!.name}, as in ${BOOKS.racePace}.`
        }
        // Rough time for the run, to know whether it is long enough to practise fuelling.
        const minutes = ((s.km - (s.workKm ?? 0)) * easyMid + (s.workKm ?? 0) * (rp?.sec ?? easyMid)) / 60
        if (minutes >= FUEL_MINUTES) {
          if (inMarathonPhase(w) && minutes >= FUEL_REHEARSE_MINUTES) {
            note += ' Rehearse race-day fuelling with what you will race with: aim for 60 g of carbohydrate an hour, building toward 90 g from a mix of sugars if your stomach handles it.'
            rehearseRuns++
          } else {
            note += ' At over 75 minutes, practise fuelling: 30–60 g of carbohydrate an hour, such as a gel every 30–40 minutes from about half an hour in, with water.'
          }
          fuelRuns++
        }
        // A sweat-rate test now and then: how much you sweat an hour tells you how much to drink (EVIDENCE.hydration).
        if (minutes >= SWEAT_TEST_MINUTES && wk.kind !== 'taper' && (!lastSweat || daysBetween(lastSweat, s.date) >= SWEAT_TEST_DAYS)) {
          note += ` Sweat-rate test: weigh yourself without clothes just before and after, and note how much you drink. The weight you lose plus what you drink (1 kg is about 1 litre), divided by the hours you ran, is how much you sweat an hour. On long runs and race day, drink enough to lose less than ${dryKg ? `${dryKg} kg, ` : ''}2% of your body weight, but not so much that you gain weight.`
          lastSweat = s.date
          sweatTests++
        }
      }
      push({
        date: dayKey(s.date), kind: s.kind, name: s.medium ? MEDIUM_LONG.name : isHard(s.kind) ? s.def.name : undefined, distanceKm: s.km, note,
        ...paceRange(fit.vdot, s.def.vdotPct), zone: zonesOk ? s.def.zone : undefined, workKm: s.workKm, effort: effortRange(s.def.vdotPct),
        why,
      })
    }
    if (fullWeek && wk.kind !== 'taper') lastEasyCount = slots.filter(s => s.kind === 'easy').length
    const placedHard = slots.filter(s => isHard(s.kind)).map(s => s.date)
    if (placedHard.length) prevHard = placedHard
    const placedLong = slots.find(s => s.kind === 'long')
    if (placedLong) prevLong = placedLong.date
  })

  // ---- strength sessions, once the runs are in place
  let fewerStrength = false
  let strengthWeeks = opt.strengthWeeks
  if (settings.strength) {
    const kindsOn = new Map<string, SessionKind[]>()
    for (const p of [...out, ...manual.filter(p => p.date >= todayKey)]) kindsOn.set(p.date, [...(kindsOn.get(p.date) ?? []), p.kind])
    const on = (d: Date) => kindsOn.get(dayKey(d)) ?? []
    const raceDay = race && raceInPlan ? parseDay(race.date) : null
    let last: Date | null = null
    targets.forEach((wk, w) => {
      if (wk.kind === 'race') return
      const want = wk.kind === 'taper' ? 1 : 2
      const dates = Array.from({ length: 7 }, (_, i) => addDays(wk.start, i))
      const open = dates.filter(d => days.includes(d.getDay()) && dayKey(d) >= todayKey && dayKey(d) <= endKey)
      const candidates = open.filter(d => {
        if (raceDay && daysBetween(d, raceDay) < LIMITS.strengthBeforeRace) return false
        if (on(d).includes('long')) return false
        // Not the day before a hard session or a long run, so your legs are fresh for it.
        return !on(addDays(d, 1)).some(k => isHard(k) || k === 'long')
      })
      // Days with an easy run first, then training days the plan left free, then hard days.
      const rank = (d: Date) => (on(d).some(isHard) ? 2 : on(d).length ? 0 : 1)
      const picked: Date[] = []
      for (const d of [...candidates].sort((a, b) => rank(a) - rank(b) || a.getTime() - b.getTime())) {
        if (picked.length >= want) break
        if ([...picked, ...(last ? [last] : [])].some(x => gap(x, d) < 2)) continue
        picked.push(d)
      }
      if (picked.length < want && dates.every(d => dayKey(d) >= todayKey && dayKey(d) <= endKey)) fewerStrength = true
      if (!picked.length) return
      picked.sort((a, b) => a.getTime() - b.getTime())
      const phase = wk.kind === 'taper' ? 'taper' : strengthWeeks < STRENGTH_LEARN_WEEKS ? 'learn' : 'heavy'
      for (const d of picked) {
        out.push({
          id: `p${uid()}`, planId: id, date: dayKey(d), kind: 'strength', distanceKm: 0, note: STRENGTH[phase],
          why: `Week ${w + 1 + opt.weekOffset} of ${weekTotal}, ${WEEK_WORDS[wk.kind]}. Strength from ${EVIDENCE.strength}.`,
        })
      }
      strengthWeeks++
      last = picked[picked.length - 1]
    })
  }
  // By date, with a strength session after the day's run.
  out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : Number(a.kind === 'strength') - Number(b.kind === 'strength')))

  // ---- notes on what the plan does. A race on the way gets its own short note from buildPlan.
  if (opt.goal && raceInPlan && taperLen) {
    const drops = keep.slice(keep.length - taperLen).map(k => `${Math.round((1 - k) * 100)}%`)
    notes.push(`The last ${taperLen === 1 ? 'week tapers' : `${taperLen} weeks taper`}: distance drops by ${drops.join(' and then ')} from your peak, but you keep your usual running days and a short faster session up to ${LIMITS.hardBeforeRace} days before the race. ${EVIDENCE.taperDepth} found two-week tapers that cut distance by 41–60% on average, while keeping the intensity and the number of sessions, worked best, and ${EVIDENCE.taper} found the same.${skippedCutback ? ` The week before it is never a lighter one, since a harder week before the taper helped in ${EVIDENCE.taper}.` : ''}`)
  }
  // How much the plan runs, against what went with faster half and full marathons.
  if (opt.goal && race && raceInPlan && (type === 'half' || type === 'marathon')) {
    // The last 12 weeks before the taper, as Knopp et al. 2024 measured plans.
    const building = targets.filter(t => t.kind !== 'taper' && t.kind !== 'race').slice(-12)
    const avgWeek = building.length ? avg(building.map(t => t.target)) : 0
    const over = `over the ${plural(building.length, 'week')} before the taper`
    const parts: string[] = []
    if (type === 'half') {
      parts.push(`Your plan averages ${fmtKm(avgWeek)} a week ${over}${longest ? `, and its longest run is ${fmtKm(longest)}` : ''}. In ${EVIDENCE.volume}, half-marathon runners who averaged over 32 km a week finished about 4 minutes faster, and those whose longest run was over 21 km finished about 4 minutes faster and slowed less late in the race. Neither went with more injuries.`)
      if (avgWeek <= 32) parts.push('More training days would let your weeks grow past 32 km safely.')
      if (longest <= 21 && longest < longMax) parts.push('More weeks before the race would give your long run time to grow past 21 km.')
    } else {
      parts.push(`Your plan averages ${fmtKm(avgWeek)} a week ${over}${longest ? `, and its longest run is ${fmtKm(longest)}` : ''}. In ${EVIDENCE.volume}, marathon runners who averaged under 40 km a week finished about 6 minutes slower and those over 65 km about 14 minutes faster, and a longest run under 25 km went with finishing about 13 minutes slower. ${EVIDENCE.marathonVolume}, a review of 85 studies, found every measure of how much runners trained, runs a week included, went with faster marathon times.`)
      if (longest < 25 && longHeld) parts.push('More training days would let your long run pass 25 km while staying a sensible share of the week.')
      else if (longest < 25 && longest < longMax) parts.push('More weeks before the race would give your long run time to grow.')
    }
    if (days.length <= 3) parts.push('With 3 training days or fewer, a fourth short easy run is the gentlest way to add distance.')
    parts.push('These studies compared runners, so they show a link, not proof that the distance alone made the difference.')
    notes.push(parts.join(' '))
  }
  if (halfFinishes) {
    notes.push(`In the last ${RACE_PHASE_WEEKS} weeks, every other long run finishes with its last ${fmtKm(FAST_FINISH_KM)} at half-marathon pace, to practise holding it on tired legs, as in ${BOOKS.fastFinish}. That follows a coaching book, not a study.`)
  }
  if (trials) {
    notes.push(`With no race in the next ${TRIAL_EVERY_WEEKS} weeks to show your fitness, a ${fmtKm(TRIAL_KM)} time trial takes the place of a hard session about every ${TRIAL_EVERY_WEEKS} weeks, never in a lighter week or a taper. Paces should come from a recent race or time trial, as in ${BOOKS.trial}: if it's your best 5 km of the last 6 months, rebuild your plan so your paces move up.`)
  }
  if (sweatTests) {
    notes.push(`Long runs over about ${SWEAT_TEST_MINUTES} minutes include a sweat-rate test about every ${SWEAT_TEST_DAYS / 7} weeks, as sweat rates differ a lot between runners and with the weather. ${EVIDENCE.hydration} recommend weighing yourself before and after to find yours, and drinking enough to lose no more than 2% of your body weight${dryKg ? ` (${dryKg} kg for you)` : ''}, without drinking so much that you gain weight.`)
  }
  if (fuelRuns) {
    notes.push(`Long runs over about ${FUEL_MINUTES} minutes include practising fuelling. ${EVIDENCE.fuel} recommend 30–60 g of carbohydrate an hour in events of 1 to 2.5 hours, and up to 90 g an hour, from a mix of sugars, in longer ones. Practising in training gets your stomach used to it.${rehearseRuns ? ` In the last ${MARATHON_PACE_WEEKS} weeks, long runs over ${FUEL_REHEARSE_MINUTES / 60} hours rehearse race day: 60 g an hour, building toward 90 g, with what you will race with.` : ''}`)
  }
  if (opt.goal && race && raceInPlan && type) {
    const fade = type === 'half' ? ` In ${EVIDENCE.volume}, half-marathon runners slowed by 11% on average from start to finish.` : ''
    const fuel = raceSec && raceSec > 3600
      ? ` In a race over an hour, take 30–60 g of carbohydrate an hour${type === 'marathon' ? ', up to 90 g if you have practised it' : ''}, starting about half an hour in (${EVIDENCE.fuel}).`
      : ''
    const load = loading ? ` Before it, load up on carbohydrate: ${loadText}.` : ''
    const basis = rp && !rp.fromGoal && rp.basis ? `, from ${rp.basis}` : ''
    const start = goalAhead
      ? ` Your goal needs ${rpText}, but ${rp!.basis ?? 'your best times'} predicts about ${paceText(rp!.predicted)}, so start nearer that, slower again if it's hot, and pick it up after halfway only if you feel strong.`
      : " Start at your race pace or a little slower, and slower again if it's hot."
    notes.push(`On race day, aim for an even pace${rpText && !goalAhead ? `, about ${rpText}${basis}` : ''}. ${EVIDENCE.pacing} found most runners start faster than they finish, and the slowest runners slow down the most.${fade}${start}${fuel}${load}`)
  }
  if (mediumRuns) {
    notes.push(`In weeks with a long run of ${fmtKm(MEDIUM_LONG_FROM)} or more, one easy run is a medium-long run, about ${Math.round(MEDIUM_LONG_SHARE * 100)}% of the long run and away from it, as in ${BOOKS.mediumLong}. It builds endurance without making the long run longer.`)
  }
  const seiler = method.hard.find(s => s.kind === 'intervals' && s.repeats)
  if (repeatRuns && seiler?.repeats) {
    notes.push(`Interval sessions use repeats of up to ${seiler.repeats.minutes[1]} minutes at about your 10 km race pace, growing as your weeks do. In ${EVIDENCE.intervals}, 4 × 8 minutes improved fitness more than 4 × 4 minutes at a higher pace or 4 × 16 minutes at a lower one. That study was of trained cyclists.`)
  }
  if (stridesRuns) {
    notes.push(`Up to ${STRIDES_PER_WEEK} easy runs a week finish with strides: short, relaxed bursts of speed that keep your stride quick and smooth, as ${BOOKS.strides} recommend. They are too short to count as hard running.`)
  }
  if (fewerHard) notes.push('Some weeks have fewer hard sessions than the method asks for. That keeps hard days apart, your long run long and most of your running easy. More training days, or more weekly distance, would fit more in.')
  if (longMerged) notes.push('While your long run is short, the long-run day is an easy run like the others.')
  if (restDays) notes.push(`Every run is at least ${fmtKm(MIN_EASY_KM)}, so while your weeks are short some of your training days are rest days.`)
  if (race && raceInPlan) {
    const raceLongest = longestBefore(history, parseDay(race.date))
    const jump = raceLongest ? race.distanceKm / raceLongest - 1 : 0
    if (!raceLongest && race.distanceKm >= 10) {
      notes.push(`Your weeks are still short, so there are no long runs before this ${fmtKm(race.distanceKm)} race. More weeks would give them time to grow.`)
    } else if (jump > LIMITS.singleRun) {
      const how = jump > 1 ? 'more than twice' : `${Math.round(jump * 100)}% longer than`
      const risk = jump > 1 ? 'about 2.3 times' : jump > 0.3 ? 'about 1.5 times' : 'about 1.6 times'
      notes.push(`${race.name} is ${fmtKm(race.distanceKm)}, ${how} your longest run in the ${LIMITS.singleRunDays} days before it (${fmtKm(raceLongest)}). ${EVIDENCE.singleRun} found runs that much past the recent longest came with ${risk} the risk of an overuse injury, so start the race steady.${longest && race.distanceKm >= 21 ? ' More weeks before the race would let the long runs grow further.' : ''}`)
    }
  }
  if (opt.goal && settings.strength) {
    notes.push(`Strength sessions follow ${EVIDENCE.strength}: heavy lifts, combined with jumps, made running more economical without changing VO₂ max. They go on training days without a long run, and never the day before a hard run or long run. The first ${STRENGTH_LEARN_WEEKS} weeks start light. Calf raises and single-leg work, such as split squats and step-ups, are common additions for runners that those studies didn't test.`)
    if (raceInPlan) notes.push('In the taper there is one lighter strength session a week, and none in the last days before the race. That part is a precaution, not from the studies.')
    if (weekTotal < 10) notes.push(`In Eihara et al. 2022, programmes of 10 to 14 weeks did better than 6 to 8, so keep strength going after this ${weekTotal}-week plan ends.`)
    if (fewerStrength) notes.push('Some weeks have fewer than 2 strength sessions, because no other training day was free of a long run and not the day before a hard run or long run.')
  }
  if (opt.goal) notes.push(...method.notes)

  return {
    runs: out, weeks, notes, end: endKey, baseKm: round1(base), race, raceInPlan, strengthWeeks,
    peakKm: Math.max(0, ...building(targets).map(t => t.target)),
    lastSweatTest: lastSweat ? dayKey(lastSweat) : null,
  }
}

/**
 * The weeks a part's peak comes from: those before the taper. A part that starts in its taper,
 * a race on the way only days off, has none, so its first week stands in: the recovery weeks
 * and the build after them go from there rather than from nothing.
 */
function building<T extends { kind: WeekKind }>(weeks: T[]): T[] {
  const before = weeks.filter(t => t.kind !== 'taper' && t.kind !== 'race')
  return before.length ? before : weeks.slice(0, 1)
}

/** Easy weeks after a race on the way: two after an A race of 15 km or more, otherwise one or none. */
function recoveryWeeks(race: Race): number {
  if (race.distanceKm >= 15) return race.priority === 'A' ? 2 : 1
  return race.priority === 'A' ? 1 : 0
}

/** A plan run as if it had been run, so the next part of the plan builds on it. */
const asRun = (date: string, km: number, kind: RunKind, id: string): Run => ({
  id, start: `${date}T06:00`, name: '', place: '', surface: 'outdoor', kind, distanceKm: km, movingSec: km * FALLBACK_EASY_PACE,
  elapsedSec: km * FALLBACK_EASY_PACE, avgHr: null, cadence: null, strideM: null, gctMs: null, vertOscCm: null, elevGainM: null,
  tempC: null, calories: 0, zones: null, vo2max: null, efforts: {},
})

/**
 * Builds a plan. Toward a goal race, races on the way (at least 6 weeks apart, and 6 weeks before
 * the goal) each get their own build-up and taper, then easy weeks, and the plan carries on from
 * there toward the goal race. Each part starts from your running so far, the plan's earlier weeks
 * counted as if run.
 */
export function buildPlan(settings: PlanSettings, method: TrainingMethod, ctx: PlanContext): BuiltPlan {
  const id = `plan-${uid()}`
  const todayKey = dayKey(ctx.today)
  const firstWeek = startOfWeek(ctx.today, ctx.profile.weekStart)
  const maxEnd = addDays(firstWeek, LIMITS.maxWeeks * 7 - 1)
  const fit = planFitness(ctx.runs, ctx.today)
  const goal = settings.raceId
    ? ctx.races.find(r => r.id === settings.raceId && r.status === 'upcoming' && r.date > todayKey) ?? null
    : null
  const goalIn = !!goal && goal.date <= dayKey(addDays(maxEnd, 1))
  const goalType = goal ? raceType(goal.distanceKm) : null
  const notes: string[] = []

  // Races on the way, each far enough from the one before and from the goal race.
  const onTheWay: Race[] = []
  const tooClose: Race[] = []
  if (goal && goalIn) {
    const between = ctx.races
      .filter(r => r.status === 'upcoming' && r.id !== goal.id && r.date > todayKey && r.date < goal.date)
      .sort((a, b) => (a.date < b.date ? -1 : 1))
    for (const r of between) {
      const prev = onTheWay[onTheWay.length - 1]
      const farFromPrev = !prev || daysBetween(parseDay(prev.date), parseDay(r.date)) >= ON_THE_WAY_GAP_DAYS
      if (farFromPrev && daysBetween(parseDay(r.date), parseDay(goal.date)) >= ON_THE_WAY_GAP_DAYS) onTheWay.push(r)
      else tooClose.push(r)
    }
  }
  const weekTotal = goal && goalIn ? Math.floor(daysBetween(firstWeek, addDays(parseDay(goal.date), -1)) / 7) + 1 : undefined
  const weekNo = (start: string) => Math.round(daysBetween(firstWeek, parseDay(start)) / 7)

  let runs = ctx.runs
  let today = ctx.today
  let strengthWeeks = 0
  let baseKm = 0
  // The biggest week before the last race on the way's taper, where the next part picks up.
  let resumeKm: number | undefined
  let lastSweatTest: string | null = null
  const out: PlannedRun[] = []
  const weeks: PlanWeek[] = []
  const zonesOk = ctx.profile.maxHr > ctx.profile.restingHr
  const days = [...new Set(settings.days)].filter(d => Number.isInteger(d) && d >= 0 && d <= 6)
  const longDay = days.includes(settings.longRunDay) ? settings.longRunDay : lastOfWeek(days, ctx.profile.weekStart)
  // The biggest week so far, as checkPlan counts it: the first week, then any but a taper or race week.
  const biggestSoFar = () => (weeks.length
    ? Math.max(...weeks.map((w, i) => (i === 0 || (w.kind !== 'taper' && w.kind !== 'race') ? w.targetKm : 0)))
    : undefined)

  for (const race of onTheWay) {
    // A race on the way that isn't an A race tapers only in its race week.
    const partMethod = race.priority === 'A' ? method : { ...method, taper: { ...method.taper, keep: method.taper.keep.slice(0, 1) } }
    const part = buildSegment({ ...settings, raceId: race.id }, partMethod, { ...ctx, today, runs }, {
      id, first: !weeks.length, goal: false, goalType, goalRace: goal, fit, maxEnd, strengthWeeks, weekOffset: weekNo(dayKey(startOfWeek(today, ctx.profile.weekStart))), weekTotal, resumeKm, biggestKm: biggestSoFar(), lastSweatTest,
    })
    lastSweatTest = part.lastSweatTest
    if (!weeks.length) baseKm = part.baseKm
    out.push(...part.runs)
    weeks.push(...part.weeks)
    notes.push(...part.notes)
    strengthWeeks = part.strengthWeeks

    // Easy weeks after the race: no hard sessions, no runs on the race day or the 2 days after it.
    const n = recoveryWeeks(race)
    const raceDay = parseDay(race.date)
    const recStart = addDays(parseDay(part.weeks[part.weeks.length - 1].start), 7)
    const history: Ran[] = [...ranFrom(runs), ...part.runs.filter(p => p.kind !== 'strength').map(p => ({ date: p.date, km: p.distanceKm })), { date: race.date, km: race.distanceKm }]
    const recRuns: PlannedRun[] = []
    for (let i = 0; i < n; i++) {
      const start = addDays(recStart, i * 7)
      const target = part.peakKm * (n === 2 ? [0.5, 0.9][i] : 0.6)
      let dates = Array.from({ length: 7 }, (_, d) => addDays(start, d))
        .filter(d => days.includes(d.getDay()) && daysBetween(raceDay, d) > 2 && dayKey(d) >= todayKey)
      const weight = (d: Date) => (d.getDay() === longDay ? 1.5 : 1)
      // Too little for every training day: drop days, keeping the long-run day.
      while (dates.length && target / sum(dates, weight) < MIN_EASY_KM) {
        const drop = dates.find(x => x.getDay() !== longDay) ?? dates[0]
        dates = dates.filter(d => d !== drop)
      }
      const kms = dates.map(d => floorKm(Math.min((target * weight(d)) / sum(dates, weight), runCap(history, d))))
      dates.forEach((d, j) => {
        const p: PlannedRun = {
          id: `p${uid()}`, planId: id, date: dayKey(d), kind: 'easy', distanceKm: kms[j],
          note: `Easy, with no hard sessions while you recover from ${race.name}.`,
          ...paceRange(fit.vdot, method.easy.vdotPct), zone: zonesOk ? method.easy.zone : undefined, effort: effortRange(method.easy.vdotPct),
          why: `Week ${weekNo(dayKey(start)) + 1} of ${weekTotal ?? '?'}, ${WEEK_WORDS.recovery}. Easy weeks after a race are a precaution, not from the studies.`,
        }
        recRuns.push(p)
        history.push({ date: p.date, km: p.distanceKm })
      })
      weeks.push({ start: dayKey(start), kind: 'recovery', targetKm: round1(sum(kms, k => k)) })
    }
    out.push(...recRuns)
    const taper = race.priority === 'A' ? `tapers for it over ${plural(Math.min(method.taper.keep.length, part.weeks.length), 'week')}` : 'eases off in the week before it'
    resumeKm = part.peakKm
    notes.push(`${race.name} on ${fmtDate(raceDay, 'long')} is on the way to ${goal!.name}. The plan ${taper}${n ? `, then gives you ${plural(n, 'easy week')} with no hard sessions` : ''}, then picks up again at about ${fmtKm(resumeKm)} a week, where it was before the race.${n ? ' The easy weeks are a precaution, not from the studies.' : ''}`)

    // The next part starts from everything so far, the plan's runs and the race counted as run.
    runs = [
      ...[...part.runs, ...recRuns].filter(p => p.kind !== 'strength').map(p => asRun(p.date, p.distanceKm, p.kind as RunKind, p.id)),
      asRun(race.date, race.distanceKm, 'race', `race-${race.id}`),
      ...runs,
    ].sort((a, b) => (a.start < b.start ? 1 : -1))
    // The build-up carries on after the easy weeks, and never before the third day after the race.
    const after = addDays(recStart, n * 7)
    today = after > addDays(raceDay, 2) ? after : addDays(raceDay, 3)
  }
  if (tooClose.length) {
    notes.push(`${andList(tooClose.map(r => `${r.name} on ${fmtDate(parseDay(r.date), 'long')}`))} ${tooClose.length > 1 ? 'are' : 'is'} within ${ON_THE_WAY_GAP_DAYS / 7} weeks of another race, so the plan doesn't ease off for ${tooClose.length > 1 ? 'them' : 'it'}. Run ${tooClose.length > 1 ? 'them' : 'it'} as a training run, in place of that week's long run.`)
  }

  const last = buildSegment(settings, method, { ...ctx, today, runs }, {
    id, first: !weeks.length, goal: true, goalType, goalRace: goal, fit, maxEnd, strengthWeeks, weekOffset: weekNo(dayKey(startOfWeek(today, ctx.profile.weekStart))), weekTotal, resumeKm, biggestKm: biggestSoFar(), lastSweatTest,
  })
  if (!weeks.length) baseKm = last.baseKm
  out.push(...last.runs)
  weeks.push(...last.weeks)
  notes.push(...last.notes)
  out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : Number(a.kind === 'strength') - Number(b.kind === 'strength')))
  const split = intensitySplit(out, weeks, method.easyShare - 0.05)
  if (split) notes.push(split)

  return {
    runs: out,
    summary: {
      id, builtAt: new Date().toISOString(), methodId: method.id, methodName: method.name,
      raceId: last.race && last.raceInPlan ? last.race.id : null, raceName: last.race && last.raceInPlan ? last.race.name : null,
      end: last.end, baseKm, weeks, notes: [...new Set(notes)],
      onTheWay: onTheWay.map(r => ({ id: r.id, name: r.name, date: r.date, distanceKm: r.distanceKm })),
    },
  }
}

/**
 * The plan's easy and hard running counted two ways: by distance (only the fast part of a session
 * counts as hard) and by sessions (a session with any faster running counts as hard). Seiler &
 * Kjerland 2006 found the two ways give different splits for the same training.
 */
function intensitySplit(runs: PlannedRun[], weeks: PlanWeek[], floor: number): string | null {
  const easyShares: number[] = []
  const hardShares: number[] = []
  const patterns = new Map<string, number>()
  for (const wk of weeks) {
    if (wk.kind === 'race' || wk.kind === 'recovery') continue
    const to = dayKey(addDays(parseDay(wk.start), 6))
    const inWeek = runs.filter(p => p.kind !== 'strength' && p.date >= wk.start && p.date <= to)
    const total = sum(inWeek, p => p.distanceKm)
    if (!inWeek.length || total <= 0) continue
    const fast = sum(inWeek, p => (isHard(p.kind) ? p.workKm ?? p.distanceKm : p.workKm ?? 0))
    const hard = inWeek.filter(p => isHard(p.kind) || (p.workKm ?? 0) > 0).length
    easyShares.push(1 - fast / total)
    hardShares.push(hard / inWeek.length)
    const key = `${hard}/${inWeek.length}`
    patterns.set(key, (patterns.get(key) ?? 0) + 1)
  }
  if (!easyShares.length) return null
  const pct = (x: number) => Math.round(x * 100)
  const typical = (xs: number[]) => {
    const sorted = [...xs].sort((a, b) => a - b)
    const lo = pct(sorted[0]), hi = pct(sorted[sorted.length - 1]), mid = pct(sorted[sorted.length >> 1])
    return lo === hi ? `${mid}%` : `about ${mid}% (${lo}–${hi}%)`
  }
  const [mode] = [...patterns.entries()].sort((a, b) => b[1] - a[1])[0]
  const [h, n] = mode.split('/').map(Number)
  const most = `${h === 0 ? 'no' : h} harder session${h === 1 ? '' : 's'} in ${plural(n, 'run')}`
  return `Counted by distance, a typical week is ${typical(easyShares)} easy, since only the fast part of a session counts as hard. Counted by sessions, most weeks have ${most}: sessions with faster running are ${typical(hardShares)} of the runs. ${EVIDENCE.split} found counting by time and counting by sessions give different splits for the same training, so both are shown. The safety check keeps every week at least ${pct(floor)}% easy by distance.`
}

/** The calendar with a plan's sessions from today on replaced by a new plan's, or removed. */
export function withPlan(planned: PlannedRun[], built: BuiltPlan | null, today: Date): PlannedRun[] {
  const k = dayKey(today)
  const kept = planned.filter(p => !p.planId || p.date < k)
  return built ? [...kept, ...built.runs] : kept
}

/**
 * Checks a built plan against LIMITS and the method. Returns what breaks them,
 * in plain words; an empty list means the plan is safe to put on the calendar.
 */
export function checkPlan(built: BuiltPlan, settings: PlanSettings, method: TrainingMethod, ctx: PlanContext): string[] {
  const problems: string[] = []
  const { runs, summary } = built
  const todayKey = dayKey(ctx.today)
  const race = summary.raceId ? ctx.races.find(r => r.id === summary.raceId) : undefined
  const days = new Set(settings.days)
  const byDate = [...runs].sort((a, b) => (a.date < b.date ? -1 : 1))
  const onTheWay = summary.onTheWay ?? []
  const history: Ran[] = [
    ...ranFrom(ctx.runs),
    ...manualAhead(ctx.planned, todayKey),
    ...runs.filter(p => p.kind !== 'strength').map(p => ({ date: p.date, km: p.distanceKm })),
    // A race on the way counts like any other run toward the single-run limit.
    ...onTheWay.map(r => ({ date: r.date, km: r.distanceKm })),
  ]
  // The next race on or after a date: a race on the way, or the goal race.
  const races = [...onTheWay.map(r => r.date), ...(race ? [race.date] : [])].sort()
  const nextRace = (k: string) => races.find(d => d >= k)
  const longLimit = longTimeKm(method, planFitness(ctx.runs, ctx.today).vdot)

  for (const p of byDate) {
    const date = parseDay(p.date)
    const next = nextRace(p.date)
    if (!days.has(date.getDay())) problems.push(`${p.date} isn't one of your training days.`)
    if (p.date < todayKey || p.date > summary.end) problems.push(`${p.date} is outside the plan.`)
    if (race && p.date >= race.date) problems.push(`${p.date} is on or after the race.`)
    if (onTheWay.some(r => r.date === p.date)) problems.push(`${p.date} is a race day.`)
    if (next && isHard(p.kind) && daysBetween(date, parseDay(next)) < LIMITS.hardBeforeRace) {
      problems.push(`The hard session on ${p.date} is too close to a race.`)
    }
    if (p.kind === 'strength') {
      if (next && daysBetween(date, parseDay(next)) < LIMITS.strengthBeforeRace) problems.push(`The strength session on ${p.date} is too close to a race.`)
      if (runs.some(r => r.date === p.date && r.kind === 'long')) problems.push(`The strength session on ${p.date} is on a long-run day.`)
      continue
    }
    if (p.kind === 'long' && p.distanceKm > longLimit + 0.05) problems.push(`The long run on ${p.date} would take more than ${LONG_MAX_MINUTES / 60} hours.`)
    if (p.distanceKm > runCap(history, date) + 0.05) {
      problems.push(`The run on ${p.date} is more than ${LIMITS.singleRun * 100}% longer than the longest run in the ${LIMITS.singleRunDays} days before it.`)
    }
  }
  const hard = byDate.filter(p => isHard(p.kind))
  hard.forEach((p, i) => {
    if (i && daysBetween(parseDay(hard[i - 1].date), parseDay(p.date)) <= 1) problems.push(`Hard sessions on ${hard[i - 1].date} and ${p.date} are back to back.`)
  })
  const strength = byDate.filter(p => p.kind === 'strength')
  strength.forEach((p, i) => {
    if (i && daysBetween(parseDay(strength[i - 1].date), parseDay(p.date)) <= 1) problems.push(`Strength sessions on ${strength[i - 1].date} and ${p.date} are back to back.`)
  })

  // The first week may be above your average only by a long run within the single-run limit plus short runs.
  const firstLimit = Math.max(summary.baseKm * (1 + LIMITS.growth), runCap(ranFrom(ctx.runs), addDays(ctx.today, 1)) + MIN_HARD_KM + MIN_EASY_KM)
  let biggest = 0
  summary.weeks.forEach((wk, i) => {
    const to = dayKey(addDays(parseDay(wk.start), 6))
    if (i === 0 ? wk.targetKm > firstLimit + 0.05 : wk.targetKm > biggest * (1 + LIMITS.growth) + 0.05) {
      problems.push(i === 0 ? 'The first week is bigger than your recent running allows.' : `The week of ${wk.start} grows more than ${LIMITS.growth * 100}%.`)
    }
    if (i === 0 || (wk.kind !== 'taper' && wk.kind !== 'race')) biggest = Math.max(biggest, wk.targetKm)
    const inWeek = runs.filter(p => p.date >= wk.start && p.date <= to)
    const total = sum(inWeek, p => p.distanceKm)
    if (wk.kind !== 'race' && total > wk.targetKm + 0.05) problems.push(`The week of ${wk.start} has more than its ${wk.targetKm} km.`)
    if (inWeek.filter(p => isHard(p.kind)).length > LIMITS.hardPerWeek) problems.push(`The week of ${wk.start} has more than ${LIMITS.hardPerWeek} hard sessions.`)
    if (inWeek.filter(p => p.kind === 'strength').length > 2) problems.push(`The week of ${wk.start} has more than 2 strength sessions.`)
    // Warm-ups, cool-downs and jogs inside a hard session are easy running; only its workKm is hard.
    // A long run's stretch at marathon pace counts as harder running too.
    const easyKm = total - sum(inWeek, p => (isHard(p.kind) ? p.workKm ?? p.distanceKm : p.workKm ?? 0))
    if (total > 0 && easyKm / total < method.easyShare - 0.05) problems.push(`The week of ${wk.start} is only ${Math.round((easyKm / total) * 100)}% easy.`)
  })
  return problems
}
