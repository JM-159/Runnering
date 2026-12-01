import type { Units } from './format'

export type RunKind = 'easy' | 'long' | 'tempo' | 'intervals' | 'race' | 'recovery'
export type EffortKey = '1k' | '1mi' | '5k' | '10k' | 'half' | 'full'

export interface Run {
  id: string
  /** Local start time, ISO without timezone: 2026-10-19T19:09 */
  start: string
  name: string
  place: string
  surface: 'outdoor' | 'treadmill'
  kind: RunKind
  distanceKm: number
  movingSec: number
  elapsedSec: number
  avgHr: number | null
  cadence: number | null // steps per minute
  strideM: number | null
  gctMs: number | null // ground contact time
  vertOscCm: number | null
  elevGainM: number | null
  tempC: number | null
  calories: number
  /** Seconds spent in heart-rate zones 1 to 5. */
  zones: number[] | null
  vo2max: number | null
  /** Fastest time (seconds) over each standard distance inside this run. */
  efforts: Partial<Record<EffortKey, number>>
  userAdded?: boolean
  /** Garmin's training-effect label, e.g. AEROBIC_BASE. */
  effect?: string | null
  /** Per-lap splits from Garmin (usually each kilometre), downloaded for races. */
  splits?: Lap[] | null
  /** Where you walked or stood still, from Garmin's run/walk detection, downloaded for races. */
  walks?: WalkBreak[] | null
}

/** A stretch of a run spent walking or standing, by the watch. */
export interface WalkBreak {
  /** Watch distance (km) and seconds into the run where it started. */
  atKm: number
  atSec: number
  /** How far and how long. */
  km: number
  sec: number
  hr: number | null
  /** Standing still rather than walking. */
  stand: boolean
}

/** One lap of a run, as Garmin recorded it: usually a kilometre by the watch's distance. */
export interface Lap {
  km: number
  sec: number
  movingSec: number
  hr: number | null
  maxHr: number | null
  /** Steps per minute. */
  cadence: number | null
  gainM: number | null
  lossM: number | null
  /** Garmin's grade-adjusted pace: what the lap was worth on the flat, in seconds per km. */
  gapSec: number | null
}

/** What scripts/garmin_sync.py writes to data/garmin.json. */
export interface GarminData {
  version: number
  syncedAt: string
  runs: Run[]
  races: Race[]
  profile: Partial<Profile>
  /** Daily heart rate and sleep, oldest first. Missing in files from before it was synced. */
  health?: DayHealth[]
  /** Where the dev server read the runs: the Supabase runs table, or data/garmin.json. */
  runsFrom?: 'supabase' | 'file'
  /** Where the dev server read the races: the Supabase races table, or data/garmin.json. */
  racesFrom?: 'supabase' | 'file'
  /** Where the dev server read heart rate and sleep: the Supabase daily_health table, or data/garmin.json. */
  healthFrom?: 'supabase' | 'file'
  /** Where the dev server read the profile: the Supabase profile table, or data/garmin.json. */
  profileFrom?: 'supabase' | 'file'
  /** Why some of the data came from the file although Supabase is set up. */
  supabaseNote?: string
  /** The most recent sync attempt (data/last-sync.json), added by the dev server. */
  lastAttempt?: { at: string; source: 'manual' | 'scheduled'; ok: boolean; message?: string; supabaseRuns?: number | null; supabaseRaces?: number | null; supabaseProfile?: boolean | null; supabaseHealth?: number | null } | null
}

export const EFFECT_LABEL: Record<string, string> = {
  RECOVERY: 'Recovery',
  AEROBIC_BASE: 'Aerobic base',
  TEMPO: 'Tempo',
  LACTATE_THRESHOLD: 'Lactate threshold',
  THRESHOLD: 'Threshold',
  VO2MAX: 'VO₂ max',
  ANAEROBIC_CAPACITY: 'Anaerobic',
  SPEED: 'Speed',
  SPRINT: 'Sprint',
}

/** One day from Garmin: that day's heart rate, and the sleep that ended that morning. */
export interface DayHealth {
  date: string // YYYY-MM-DD
  restingHr: number | null
  /** Lowest and highest of Garmin's two-minute heart-rate averages that day. */
  lowHr: number | null
  highHr: number | null
  /** Garmin's sleep score, 0 to 100. */
  sleepScore: number | null
  /** Garmin's label for the score: EXCELLENT, GOOD, FAIR or POOR. */
  sleepQuality: string | null
  sleepSec: number | null
  /** Last night's average HRV in ms. Missing in days synced before HRV was. */
  hrv?: number | null
  /** The 7-day average of nightly HRV, in ms. */
  hrvWeek?: number | null
  /** Garmin's normal range for this runner (its balanced baseline), in ms. */
  hrvLow?: number | null
  hrvHigh?: number | null
  /** Garmin's label: BALANCED, UNBALANCED, LOW or POOR. */
  hrvStatus?: string | null
}

export interface Race {
  id: string
  name: string
  date: string // YYYY-MM-DD
  startTime: string // HH:MM
  location: string
  distanceKm: number
  goalSec: number | null
  priority: 'A' | 'B' | 'C'
  status: 'upcoming' | 'completed'
  resultSec: number | null
  /** The synced run of this race, when Garmin linked one. */
  runId?: string | null
}

/** A race course from a GPX file, as distance along the course and height, every 50 m. */
export interface CoursePoint {
  /** Distance along the course in km, scaled to the race distance. */
  km: number
  /** Height in metres, smoothed. */
  ele: number
}

export interface Course {
  fileName: string
  /** The name inside the file, if it has one. */
  name: string
  /** How long the file's track measures, before it is scaled to the race distance. */
  measuredKm: number
  points: CoursePoint[]
  /** Total climb and descent in metres, from the smoothed heights. */
  gainM: number
  lossM: number
  /** False when the file has no heights, so the course counts as flat. */
  hasElevation: boolean
  /** The file's waypoints near the course, as suggested water stations. */
  waypoints: { km: number; name: string }[]
}

/**
 * How to share a target time over a course: the same effort on hills (Minetti et al. 2002), a
 * steady start, a negative split, or the same pace every kilometre.
 */
export type PacingScheme = 'effort' | 'steady' | 'negative' | 'even'

/** What you add to a finished race's review: its course, and where you took gels. */
export interface RaceLog {
  course?: Course | null
  /** Km of race distance where you took each gel. */
  gels?: number[]
  /** Grams of carbohydrate in each gel. */
  gelCarbs?: number
}

/** A race-day strategy: the course, target time, pacing and where the water stations are. */
export interface RaceStrategy {
  course?: Course | null
  /** The finish time to plan for; when unset, the race's goal or its realistic time. */
  targetSec?: number | null
  scheme: PacingScheme
  /** Water stations, in km from the start. */
  stations: number[]
  /** Seconds walking to drink at each station; 0 or unset runs through. */
  stopSec?: number | null
  /** Carbohydrate in one gel, in grams. */
  gelCarbs: number
  /** Carbohydrate to aim for an hour; when unset, a default from the race's length. */
  carbsPerHour?: number | null
}

/** What can go on the calendar: a run, or a strength session from a training plan. */
export type SessionKind = RunKind | 'strength'

export interface PlannedRun {
  id: string
  date: string // YYYY-MM-DD
  kind: SessionKind
  /** The session's own name when it says more than its kind, e.g. "Threshold run" or "5 km time trial". */
  name?: string
  /** 0 for a strength session. */
  distanceKm: number
  note: string
  /** Set on runs a training plan made. Rebuilding the plan replaces them from today on. */
  planId?: string
  /** Target pace range in seconds per km, fastest first. */
  paceLo?: number
  paceHi?: number
  /** Heart-rate zone to stay in, 1 to 5. */
  zone?: number
  /** For a hard session, the km at the target pace; the rest is easy running around it. */
  workKm?: number
  /** How hard it should feel on the 6–20 effort scale, lowest first. */
  effort?: [number, number]
  /** Why the plan put this session here, with the method's source. */
  why?: string
}

export type Intensity = 'easy' | 'balanced' | 'push'

/** How the runner felt after a run. Every answer is optional: soreness and tiredness 0–3, pain 0–2. */
/** Your answer to the question a run's analysis asked (src/lib/runAnalysis.ts). */
export interface RunNote {
  /** The run's day, YYYY-MM-DD. */
  date: string
  /** Which question, e.g. 'harder' or 'plan'. */
  question: string
  /** The option chosen. */
  answer: string
}

export interface CheckIn {
  /** The run's day, YYYY-MM-DD. */
  date: string
  /** None, mild, sore, very sore. */
  soreness?: 0 | 1 | 2 | 3
  /** Fresh, normal, tired, very tired. */
  tiredness?: 0 | 1 | 2 | 3
  /** None, a niggle, pain. */
  pain?: 0 | 1 | 2
  /** Where the pain or niggle is, when there is one. */
  where?: string
}

export const SORENESS_WORDS = ['None', 'Mild', 'Sore', 'Very sore'] as const
export const TIREDNESS_WORDS = ['Fresh', 'Normal', 'Tired', 'Very tired'] as const
export const PAIN_WORDS = ['None', 'Niggle', 'Pain'] as const
export const PAIN_PLACES = ['Foot', 'Ankle', 'Calf', 'Shin', 'Knee', 'Thigh', 'Hip', 'Back', 'Other'] as const

/** How big a share of the week a long run may grow to: 35%, 40% or 45% with 4 or more training days. */
export type LongRuns = 'shorter' | 'standard' | 'longer'

/** What the runner picked when setting up a training plan. */
export interface PlanSettings {
  methodId: string
  /** Weekdays to run on, 0 = Sunday to 6 = Saturday. */
  days: number[]
  longRunDay: number
  intensity: Intensity
  /** The race to build up to, or null for a set number of weeks. */
  raceId: string | null
  weeks: number
  /** Two strength sessions a week. Missing in settings saved before it existed. */
  strength?: boolean
  /** A running injury in the 12 months before the plan was set up. Missing in settings saved before it existed. */
  injured?: boolean
  /** How big a share of the week long runs may be. Missing means standard. */
  longRuns?: LongRuns
}

export type WeekKind = 'build' | 'hold' | 'cutback' | 'taper' | 'race' | 'recovery'

export interface PlanWeek {
  start: string // YYYY-MM-DD
  kind: WeekKind
  /** Distance the plan aims for that week, in km. */
  targetKm: number
}

/** The plan currently on the calendar, as it was built. */
export interface PlanSummary {
  id: string
  builtAt: string
  methodId: string
  methodName: string
  raceId: string | null
  raceName: string | null
  /** Last day of the plan: the race day, or the end of the last week. */
  end: string
  /** Average weekly distance over the 4 weeks before the plan, in km. */
  baseKm: number
  weeks: PlanWeek[]
  /** What the plan took into account, and where the method may not fit. */
  notes: string[]
  /** Races before the goal race that the plan tapers for and recovers from. Missing in plans built before it existed. */
  onTheWay?: { id: string; name: string; date: string; distanceKm: number }[]
}

export interface Profile {
  name: string
  dob: string // YYYY-MM-DD
  sex: 'male' | 'female' | 'unspecified'
  heightCm: number
  weightKg: number
  restingHr: number
  maxHr: number
  units: Units
  weekStart: 0 | 1
}

export const KIND_LABEL: Record<RunKind, string> = {
  easy: 'Easy run',
  long: 'Long run',
  tempo: 'Tempo',
  intervals: 'Intervals',
  race: 'Race',
  recovery: 'Recovery',
}

export const SESSION_LABEL: Record<SessionKind, string> = { ...KIND_LABEL, strength: 'Strength' }

/** What to call a planned session: its own name when it has one, otherwise its kind. */
export const sessionName = (p: Pick<PlannedRun, 'kind' | 'name'>) => p.name ?? SESSION_LABEL[p.kind]

export const EFFORTS: { key: EffortKey; label: string; km: number }[] = [
  { key: '1k', label: '1 km', km: 1 },
  { key: '1mi', label: '1 mile', km: 1.609344 },
  { key: '5k', label: '5 km', km: 5 },
  { key: '10k', label: '10 km', km: 10 },
  { key: 'half', label: 'Half marathon', km: 21.0975 },
  { key: 'full', label: 'Marathon', km: 42.195 },
]

export const RACE_DISTANCES = [
  { label: '5 km', km: 5 },
  { label: '10 km', km: 10 },
  { label: 'Half marathon', km: 21.1 },
  { label: 'Marathon', km: 42.2 },
]

export function distanceName(km: number): string {
  if (Math.abs(km - 42.2) < 0.3) return 'Marathon'
  if (Math.abs(km - 21.1) < 0.2) return 'Half marathon'
  return `${Number(km.toFixed(1))} km`
}
