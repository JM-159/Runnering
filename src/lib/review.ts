// A finished race, looked back on: how you paced it by the race's own distance markers, where you
// walked, how your heart rate and finish went, and how it compares with your race strategy. With
// Garmin's walk breaks and the course, it also works out the strategy you actually ran.

import { paceSteps } from './strategy'
import type { Course, Lap, PacingScheme, WalkBreak } from './types'

/** A lap counts as walked in part when its cadence is this far below your usual race cadence... */
const WALK_CADENCE_DROP = 8
/** ...and it is this much slower than your usual lap. Both are rules of thumb, not from a study. */
const WALK_SLOWER = 1.06
/** Blocks for the table, in km of race distance. */
export const REVIEW_BLOCK_KM = 5
/** Walk breaks this close together, in seconds of running between them, count as one. */
const BREAK_MERGE_SEC = 45
/** Breaks shorter than this, in seconds, are a stumble or a crossing, not a walk break. */
const MIN_BREAK_SEC = 5
/** A lap with a walk break at least this long, in seconds, is marked as walked in part. */
const WALKED_LAP_SEC = 10
/** The finish is the last this many km of race distance. */
export const FINISH_KM = 3
/**
 * How much faster or slower, as a share of your middle-of-the-race running pace, counts as a
 * steady start, a fast finish or a negative split. These are this app's choices, set at about
 * 5 to 10 seconds per km at a half marathon pace, not from a study.
 */
const START_SHARE = 0.015
const FINISH_SHARE = 0.03
const HALVES_SHARE = 0.01
/** A course needs this much climbing, in metres, before even effort on the hills can tell apart from even pace. */
const HILLY_GAIN_M = 30
/**
 * A course file whose climb is this many times what your watch measured, or less than its
 * inverse, doesn't match the race you ran well enough to judge your effort on its hills.
 */
export const CLIMB_MISMATCH = 1.6

/** Whether a course file's climb is far from your watch's: 'more', 'less' or null when close (or unknown). */
export function climbMismatch(course: Course | null | undefined, watchGainM: number | null | undefined): 'more' | 'less' | null {
  if (!course?.hasElevation || !watchGainM || watchGainM < 20) return null
  return course.gainM > watchGainM * CLIMB_MISMATCH ? 'more' : course.gainM < watchGainM / CLIMB_MISMATCH ? 'less' : null
}

/** A race's official distance: entries of 21 or 42 km mean the half and full marathon. */
export const officialKm = (km: number) => (Math.abs(km - 21.0975) < 0.15 ? 21.0975 : Math.abs(km - 42.195) < 0.3 ? 42.195 : km)

export interface ReviewLap extends Lap {
  /** Which lap, from 1. */
  n: number
  /** Seconds per km by the watch's distance. */
  paceSec: number
  /** Walked in part: from Garmin's walk breaks when there are any, else from a drop in cadence. */
  walked: boolean
}

/** A walk break by the race's distance: where it started, how long it lasted and how far it went. */
export interface Break {
  n: number
  /** Km of race distance, and seconds into the race, where it started. */
  atKm: number
  atSec: number
  sec: number
  /** Race distance covered while walking. */
  km: number
  hr: number | null
  /** Mostly standing still rather than walking. */
  stood: boolean
}

export interface ReviewBlock {
  /** Km of race distance. */
  fromKm: number
  toKm: number
  sec: number
  /** Seconds per km of race distance. */
  paceSec: number
  elapsedSec: number
  hr: number | null
  gainM: number
  lossM: number
  /** Laps in this block that were walked in part. */
  walked: number
  /** The plan for the block, when the race had a strategy. */
  planSec?: number
  /** Walk breaks that started in this block, and the seconds they took. */
  breaks: number
  breakSec: number
  /** Seconds per km while running: the block without its walk breaks. */
  runPaceSec: number
  /**
   * With a course: the running pace worth the same effort on the flat, from the climbs and
   * descents in the block (Minetti et al. 2002). Similar numbers in each block mean even effort.
   */
  flatPaceSec?: number
}

/** The strategy you ran, read from your pace and walk breaks. */
export interface Ran {
  /** Running pace (walk breaks left out) at the start, in the middle and over the finish. */
  startPaceSec: number
  middlePaceSec: number
  finishPaceSec: number
  start: 'steady' | 'quick' | 'even'
  finish: 'fast' | 'faded' | 'held'
  /** Running pace in the first and second half. */
  halfPaceSec: [number, number]
  /** The planner's pacing scheme closest to how you ran; none fits a quick start. */
  scheme: PacingScheme | null
  /** With a hilly course: whether your effort or your pace stayed more even over the hills. */
  hills: 'effort' | 'pace' | null
}

export interface Review {
  laps: ReviewLap[]
  /** Distance by the watch, and the race's own. */
  watchKm: number
  raceKm: number
  totalSec: number
  blocks: ReviewBlock[]
  /** Seconds for the first and second half of the race distance. */
  halves: [number, number]
  /** Average heart rate in each half. */
  halfHr: [number | null, number | null]
  walked: { laps: number[]; lostSec: number }
  /** The fastest lap, and the pace over about the last 2 km. */
  fastest: ReviewLap | null
  lastTwoPaceSec: number | null
  /** Seconds per km of your typical running lap: the median of laps not walked. */
  typicalPaceSec: number
  /** Garmin's walk breaks, when it detected run and walk for this race (null when it didn't). */
  breaks: Break[] | null
  breakSec: number
  /** Seconds per km of race distance while running, walk breaks left out. */
  runPaceSec: number
  ran: Ran | null
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  if (!s.length) return 0
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

/** Garmin's walk and stand pieces as breaks: pieces with only a few seconds of running between them are one break. */
export function mergeBreaks(walks: WalkBreak[]): Omit<Break, 'n'>[] {
  const sorted = [...walks].filter(w => w.sec > 0).sort((a, b) => a.atSec - b.atSec)
  const out: (Omit<Break, 'n'> & { endSec: number; endKm: number; stoodSec: number; hrSec: number; hrSum: number })[] = []
  for (const w of sorted) {
    const last = out[out.length - 1]
    const hrPart = w.hr != null ? { hrSec: w.sec, hrSum: w.hr * w.sec } : { hrSec: 0, hrSum: 0 }
    if (last && w.atSec - last.endSec <= BREAK_MERGE_SEC) {
      last.endSec = Math.max(last.endSec, w.atSec + w.sec)
      last.endKm = Math.max(last.endKm, w.atKm + w.km)
      last.stoodSec += w.stand ? w.sec : 0
      last.hrSec += hrPart.hrSec
      last.hrSum += hrPart.hrSum
    } else {
      out.push({ atKm: w.atKm, atSec: w.atSec, sec: 0, km: 0, hr: null, stood: false, endSec: w.atSec + w.sec, endKm: w.atKm + w.km, stoodSec: w.stand ? w.sec : 0, ...hrPart })
    }
  }
  return out
    .map(b => ({ atKm: b.atKm, atSec: b.atSec, sec: b.endSec - b.atSec, km: b.endKm - b.atKm, hr: b.hrSec ? Math.round(b.hrSum / b.hrSec) : null, stood: b.stoodSec > (b.endSec - b.atSec) / 2 }))
    .filter(b => b.sec >= MIN_BREAK_SEC)
}

/**
 * The review of a race from its laps. Distances are scaled from the watch's to the race's, as a
 * watch usually reads a little long (corners, weaving, GPS), so blocks line up with the race's
 * km markers. `plan`, when given, is the planned seconds for each block of the race distance.
 * `walks` are Garmin's walk breaks and `course` the race course, when there are any, and
 * `watchGainM` the climb your watch measured, to check the course's heights against.
 */
export function reviewRace(
  splits: Lap[], raceKm: number, plan?: { toKm: number; elapsedSec: number }[] | null,
  more: { walks?: WalkBreak[] | null; course?: Course | null; watchGainM?: number | null } = {},
): Review | null {
  const laps0 = splits.filter(l => l.km > 0 && l.sec > 0)
  if (!laps0.length || !(raceKm > 0)) return null
  const watchKm = laps0.reduce((s, l) => s + l.km, 0)
  const totalSec = laps0.reduce((s, l) => s + l.sec, 0)
  const scale = raceKm / watchKm

  // Garmin's walk breaks, by the race's distance. Its walk pieces add up to about the watch's distance.
  const breaks: Break[] | null = more.walks
    ? mergeBreaks(more.walks).map((b, i) => ({ ...b, n: i + 1, atKm: b.atKm * scale, km: b.km * scale }))
    : null
  const breakSec = breaks?.reduce((s, b) => s + b.sec, 0) ?? 0

  const full = laps0.filter(l => l.km >= 0.9)
  const cadence = median(full.map(l => l.cadence).filter((c): c is number => c != null))
  const pace = median(full.map(l => l.sec / l.km))
  let lapStart = 0
  const laps: ReviewLap[] = laps0.map((l, i) => {
    const paceSec = l.sec / l.km
    const from = lapStart
    lapStart += l.km
    const walked = breaks
      ? breaks.some(b => b.sec >= WALKED_LAP_SEC && b.atKm / scale >= from && b.atKm / scale < from + l.km)
      : l.km >= 0.5 && l.cadence != null && cadence > 0 && l.cadence < cadence - WALK_CADENCE_DROP && paceSec > pace * WALK_SLOWER
    return { ...l, n: i + 1, paceSec, walked }
  })
  const running = laps.filter(l => !l.walked && l.km >= 0.9)
  const typicalPaceSec = median(running.map(l => l.paceSec)) || pace
  const walked = laps.filter(l => l.walked)
  const lostSec = breaks
    ? breaks.reduce((s, b) => s + Math.max(0, b.sec - typicalPaceSec * (b.km / scale)), 0)
    : walked.reduce((s, l) => s + Math.max(0, l.sec - typicalPaceSec * l.km), 0)

  // Cumulative race distance and time at the end of each lap.
  const marks: { km: number; sec: number }[] = [{ km: 0, sec: 0 }]
  for (const l of laps) marks.push({ km: marks[marks.length - 1].km + l.km * scale, sec: marks[marks.length - 1].sec + l.sec })
  const timeAt = (km: number) => {
    if (km <= 0) return 0
    for (let i = 1; i < marks.length; i++) {
      if (km <= marks[i].km) return marks[i - 1].sec + ((marks[i].sec - marks[i - 1].sec) * (km - marks[i - 1].km)) / (marks[i].km - marks[i - 1].km)
    }
    return totalSec
  }
  // The laps overlapping a stretch of race distance, each with the share of it that falls inside.
  const overlap = (from: number, to: number) => laps.map((l, i) => {
    const a = Math.max(from, marks[i].km)
    const b = Math.min(to, marks[i + 1].km)
    return { l, f: b > a ? (b - a) / (marks[i + 1].km - marks[i].km) : 0 }
  }).filter(x => x.f > 0)
  const avgHr = (from: number, to: number) => {
    const parts = overlap(from, to).filter(x => x.l.hr != null)
    const w = parts.reduce((s, x) => s + x.f * x.l.sec, 0)
    return w > 0 ? Math.round(parts.reduce((s, x) => s + x.f * x.l.sec * x.l.hr!, 0) / w) : null
  }
  // Walk breaks starting in a stretch, and running pace over it without them.
  const breaksIn = (from: number, to: number) => (breaks ?? []).filter(b => b.atKm >= from && (b.atKm < to || (to >= raceKm && b.atKm <= to)))
  const runPace = (from: number, to: number) => {
    const bs = breaksIn(from, to)
    const sec = timeAt(to) - timeAt(from) - bs.reduce((s, b) => s + b.sec, 0)
    const km = to - from - bs.reduce((s, b) => s + b.km, 0)
    return km > 0 ? sec / km : (timeAt(to) - timeAt(from)) / (to - from)
  }

  const blocks: ReviewBlock[] = []
  for (let from = 0; from < raceKm - 1e-9; from += REVIEW_BLOCK_KM) {
    let to = Math.min(raceKm, from + REVIEW_BLOCK_KM)
    // A last bit under 1 km joins the block before it, as on the strategy page.
    if (raceKm - to > 1e-9 && raceKm - to < 1) to = raceKm
    const parts = overlap(from, to)
    const sec = timeAt(to) - timeAt(from)
    const planEnd = plan?.find(p => Math.abs(p.toKm - to) < 0.05)
    const planStart = from === 0 ? { elapsedSec: 0 } : plan?.find(p => Math.abs(p.toKm - from) < 0.05)
    const bs = breaksIn(from, to)
    blocks.push({
      fromKm: from, toKm: to, sec, paceSec: sec / (to - from), elapsedSec: timeAt(to), hr: avgHr(from, to),
      gainM: Math.round(parts.reduce((s, x) => s + x.f * (x.l.gainM ?? 0), 0)),
      lossM: Math.round(parts.reduce((s, x) => s + x.f * (x.l.lossM ?? 0), 0)),
      walked: parts.filter(x => x.l.walked && x.f >= 0.5).length,
      planSec: planEnd && planStart ? planEnd.elapsedSec - planStart.elapsedSec : undefined,
      breaks: bs.length,
      breakSec: bs.reduce((s, b) => s + b.sec, 0),
      runPaceSec: runPace(from, to),
    })
    if (to === raceKm) break
  }

  const runKm = raceKm - (breaks?.reduce((s, b) => s + b.km, 0) ?? 0)
  const runPaceSec = (totalSec - breakSec) / runKm
  const hilly = !!more.course?.hasElevation && more.course.gainM >= HILLY_GAIN_M && !climbMismatch(more.course, more.watchGainM)
  if (more.course?.hasElevation) {
    // Even effort over the course at your running pace: how long each block "should" take.
    const steps = paceSteps(raceKm, runPaceSec * raceKm, 'effort', more.course)
    for (const b of blocks) {
      const sec = steps.reduce((s, st) => s + st.sec * Math.max(0, Math.min(b.toKm, st.toKm) - Math.max(b.fromKm, st.fromKm)) / (st.toKm - st.fromKm), 0)
      const effortPace = sec / (b.toKm - b.fromKm)
      b.flatPaceSec = b.runPaceSec * (runPaceSec / effortPace)
    }
  }

  const half = timeAt(raceKm / 2)
  const full1 = laps.filter(l => l.km >= 0.9)
  const fastest = full1.reduce<ReviewLap | null>((a, l) => (!a || l.paceSec < a.paceSec ? l : a), null)
  const lastTwo = Math.min(2, raceKm / 4)
  const lastTwoPaceSec = raceKm > 4 ? (totalSec - timeAt(raceKm - lastTwo)) / lastTwo : null

  // The strategy you ran: start, middle and finish, from running pace so walk breaks don't count.
  let ran: Ran | null = null
  if (breaks && raceKm >= 4 * FINISH_KM / 1.5) {
    const startKm = Math.min(REVIEW_BLOCK_KM, raceKm / 4)
    const finishKm = Math.min(FINISH_KM, raceKm / 4)
    const startPaceSec = runPace(0, startKm)
    const middlePaceSec = runPace(startKm, raceKm - finishKm)
    const finishPaceSec = runPace(raceKm - finishKm, raceKm)
    const halfPaceSec: [number, number] = [runPace(0, raceKm / 2), runPace(raceKm / 2, raceKm)]
    const start = startPaceSec > middlePaceSec * (1 + START_SHARE) ? 'steady' : startPaceSec < middlePaceSec * (1 - START_SHARE) ? 'quick' : 'even'
    const finish = finishPaceSec < middlePaceSec * (1 - FINISH_SHARE) ? 'fast' : finishPaceSec > middlePaceSec * (1 + FINISH_SHARE) ? 'faded' : 'held'
    // On a hilly course: which fits your block paces better, even effort or even pace.
    let hills: Ran['hills'] = null
    if (hilly) {
      const mid = blocks.filter(b => b.fromKm >= startKm - 1e-9 && b.toKm <= raceKm - finishKm + 1e-9)
      const use = mid.length >= 2 ? mid : blocks
      const spread = (xs: number[]) => { const m = xs.reduce((s, x) => s + x, 0) / xs.length; return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) }
      hills = spread(use.map(b => b.flatPaceSec ?? b.runPaceSec)) < spread(use.map(b => b.runPaceSec)) ? 'effort' : 'pace'
    }
    const scheme: PacingScheme | null = start === 'quick'
      ? null
      // A negative split by the second half against the first after the start, so a steady
      // start alone doesn't count as one.
      : halfPaceSec[1] < runPace(startKm, raceKm / 2) * (1 - HALVES_SHARE)
        ? 'negative'
        : start === 'steady' ? 'steady' : hills === 'effort' ? 'effort' : 'even'
    ran = { startPaceSec, middlePaceSec, finishPaceSec, start, finish, halfPaceSec, scheme, hills }
  }

  return {
    laps, watchKm, raceKm, totalSec, blocks,
    halves: [half, totalSec - half],
    halfHr: [avgHr(0, raceKm / 2), avgHr(raceKm / 2, raceKm)],
    walked: { laps: walked.map(l => l.n), lostSec },
    fastest, lastTwoPaceSec, typicalPaceSec,
    breaks, breakSec, runPaceSec, ran,
  }
}

/** Seconds into the race at a km of race distance, from the review's blocks and laps. */
export function reviewTimeAt(review: Review, km: number): number {
  const scale = review.raceKm / review.watchKm
  let atKm = 0
  let atSec = 0
  for (const l of review.laps) {
    const next = atKm + l.km * scale
    if (km <= next) return atSec + (l.sec * (km - atKm)) / (next - atKm)
    atKm = next
    atSec += l.sec
  }
  return review.totalSec
}
