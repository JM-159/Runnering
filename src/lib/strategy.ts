// A race-day strategy: the target time shared out over the course, the pace for each 5 km, and
// which water stations to take gels at. Pure functions, so they can be tested without the app.

import { climb, heightAt } from './course'
import type { Course, PacingScheme, RaceStrategy } from './types'

export const STRATEGY_SOURCES = {
  hills: 'Minetti et al. 2002',
  fuel: 'Burke et al. 2011',
  pacing: 'Sha et al. 2024',
  fluid: 'Sawka et al. 2007',
}

/** The target time is shared out in steps of this many km... */
const STEP_KM = 0.05
/** ...each step's gradient measured over this many km around it. */
const GRADE_KM = 0.2
/** Splits are given for blocks of this many km. */
export const BLOCK_KM = 5
/** A steady start runs this many km (or a quarter of a shorter race) this much slower. A choice, not from a study. */
export const STEADY_START_KM = 5
export const STEADY_START = 0.02
/** A negative split runs the second half this much faster than the first. A coaching convention, not from a study. */
export const NEGATIVE_SPLIT = 0.02
/** The first gel is due this far in, in seconds (Burke et al. 2011 advise starting early)... */
export const FIRST_GEL_SEC = 30 * 60
/** ...and none in the last this many seconds, when it would hardly help. A precaution, not from a study. */
export const LAST_GEL_GAP_SEC = 20 * 60
/** Two gels are never closer than this, in seconds (with half a minute's leeway for rounding). */
export const MIN_GEL_GAP_SEC = 15 * 60
/** A gel at a station further than this from when it was due, in seconds, is pointed out. */
export const NEAR_STATION_SEC = 10 * 60
/** Races shorter than this, in seconds, need no carbohydrate during them (Burke et al. 2011). */
export const NO_GEL_UNDER_SEC = 75 * 60
/** Races expected to take longer than this, in seconds, aim for more carbohydrate an hour. */
const LONG_RACE_SEC = 2.5 * 3600

export const SCHEMES: { id: PacingScheme; name: string; text: string }[] = [
  { id: 'effort', name: 'Even effort', text: 'The same effort all the way: slower up hills, a little faster down them.' },
  { id: 'steady', name: 'Steady start', text: 'Even effort, with the first 5 km 2% slower so you don\'t start too fast.' },
  { id: 'negative', name: 'Negative split', text: 'Even effort, with the second half 2% faster than the first.' },
  { id: 'even', name: 'Even pace', text: 'The same pace every kilometre, whatever the hills.' },
]

/**
 * The energy cost of running on a gradient `i` (rise over distance, 0.05 is 5%), in J per kg per
 * metre. Minetti et al. 2002 measured it from −45% to +45%; past that it is held at the ends.
 */
export function runningCost(i: number): number {
  const g = Math.max(-0.45, Math.min(0.45, i))
  return 155.4 * g ** 5 - 30.4 * g ** 4 - 43.3 * g ** 3 + 46.3 * g ** 2 + 19.5 * g + 3.6
}
const LEVEL_COST = runningCost(0)

export interface Step {
  fromKm: number
  toKm: number
  /** Seconds for this step. */
  sec: number
  /** The gradient around it, as a fraction. */
  grade: number
}

/** The km a steady start runs slower: 5 km, or the first quarter of a race shorter than 20 km. */
export const steadyKm = (distanceKm: number) => Math.min(STEADY_START_KM, distanceKm / 4)

/**
 * The target time shared out over the course in STEP_KM steps, which add up to `targetSec`.
 * Even effort scales each step by the energy cost of its gradient against the level (Minetti et
 * al. 2002), so equal effort takes longer uphill. Without a course, the course counts as flat.
 */
export function paceSteps(distanceKm: number, targetSec: number, scheme: PacingScheme, course?: Course | null): Step[] {
  const n = Math.max(1, Math.ceil(distanceKm / STEP_KM - 1e-9))
  const hilly = !!course?.hasElevation && scheme !== 'even'
  const steps: Step[] = []
  const weights: number[] = []
  for (let k = 0; k < n; k++) {
    const fromKm = k * STEP_KM
    const toKm = Math.min(distanceKm, (k + 1) * STEP_KM)
    const mid = (fromKm + toKm) / 2
    const a = Math.max(0, mid - GRADE_KM / 2)
    const b = Math.min(distanceKm, mid + GRADE_KM / 2)
    const grade = course && b > a ? (heightAt(course, b) - heightAt(course, a)) / ((b - a) * 1000) : 0
    let w = (toKm - fromKm) * (hilly ? runningCost(grade) / LEVEL_COST : 1)
    if (scheme === 'steady' && mid < steadyKm(distanceKm)) w *= 1 + STEADY_START
    if (scheme === 'negative') w *= mid < distanceKm / 2 ? 1 + NEGATIVE_SPLIT / 2 : 1 - NEGATIVE_SPLIT / 2
    steps.push({ fromKm, toKm, sec: 0, grade })
    weights.push(w)
  }
  const total = weights.reduce((s, w) => s + w, 0)
  steps.forEach((s, i) => { s.sec = (targetSec * weights[i]) / total })
  return steps
}

/** Seconds from the start to a distance along the course. */
export function timeAt(steps: Step[], km: number): number {
  let t = 0
  for (const s of steps) {
    if (km >= s.toKm) { t += s.sec; continue }
    if (km > s.fromKm) t += (s.sec * (km - s.fromKm)) / (s.toKm - s.fromKm)
    break
  }
  return t
}

/** Water stations in a race (km from the start) where you stop, walking to drink, for `sec` seconds each. */
export interface Stops { at: number[]; sec: number }
const NO_STOPS: Stops = { at: [], sec: 0 }

/** The stations a race of `distanceKm` passes, once each and in order. */
export const stationsIn = (stations: number[], distanceKm: number) =>
  [...new Set(stations.map(km => Math.round(km * 100) / 100))].filter(km => km > 0 && km < distanceKm).sort((a, b) => a - b)

/** Seconds stopped at stations up to `km`, counting one at exactly `km` when `reached`. */
const stoppedBy = (stops: Stops, km: number, reached: boolean) => stops.sec * stops.at.filter(s => (reached ? s <= km : s < km)).length

/**
 * Seconds from the start to a distance: running time plus the stops before it. With `reached`,
 * a stop at exactly that distance is included (the end of a block); without, it isn't (arriving at a station).
 */
export const elapsedAt = (steps: Step[], km: number, stops: Stops = NO_STOPS, reached = true) => timeAt(steps, km) + stoppedBy(stops, km, reached)

export interface Block {
  fromKm: number
  toKm: number
  /** Seconds for the block, stops at stations included. */
  sec: number
  /** The pace to run between stations, in seconds per km. */
  paceSec: number
  /** Seconds stopped at stations in the block. */
  stopSec: number
  /** Seconds from the start to the end of the block, stops included. */
  elapsedSec: number
  /** Climb and descent in the block, in metres. */
  gainM: number
  lossM: number
}

/** The steps grouped into BLOCK_KM blocks, the last one shorter, with any stops at stations added. */
export function blocks(steps: Step[], distanceKm: number, course?: Course | null, stops: Stops = NO_STOPS): Block[] {
  const out: Block[] = []
  for (let from = 0; from < distanceKm - 1e-9; from += BLOCK_KM) {
    const to = Math.min(distanceKm, from + BLOCK_KM)
    // A last bit under 1 km joins the block before it, so the table doesn't end on a 0.2 km row.
    if (distanceKm - to > 1e-9 && distanceKm - to < 1) {
      out.push(block(steps, from, distanceKm, course, stops))
      break
    }
    out.push(block(steps, from, to, course, stops))
  }
  return out
}

function block(steps: Step[], from: number, to: number, course: Course | null | undefined, stops: Stops): Block {
  const run = timeAt(steps, to) - timeAt(steps, from)
  const stopped = stoppedBy(stops, to, true) - stoppedBy(stops, from, true)
  const { gainM, lossM } = course?.hasElevation
    ? climb([heightAt(course, from), ...course.points.filter(p => p.km > from && p.km < to).map(p => p.ele), heightAt(course, to)])
    : { gainM: 0, lossM: 0 }
  return { fromKm: from, toKm: to, sec: run + stopped, paceSec: run / (to - from), stopSec: stopped, elapsedSec: elapsedAt(steps, to, stops), gainM, lossM }
}

/** Carbohydrate to aim for an hour by default: within Burke et al. 2011's 30–60 g up to 2.5 hours, more beyond. */
export const defaultCarbsPerHour = (targetSec: number) => (targetSec > LONG_RACE_SEC ? 60 : 45)

export interface Gel {
  /** Which gel, from 1. */
  n: number
  /** Where: the water station's km. */
  km: number
  /** Seconds from the start when you reach it, and when the gel was due. */
  sec: number
  dueSec: number
  carbs: number
}

export interface GelPlan {
  gels: Gel[]
  /** How many gels the hourly aim needs over the whole race. Fewer fit when stations are sparse. */
  wanted: number
  /** When gels may be taken, in seconds from the start: FIRST_GEL_SEC to LAST_GEL_GAP_SEC before the finish. */
  window: [number, number]
  totalCarbs: number
  /** Grams an hour over the whole race. */
  perHour: number
  /** The race is shorter than NO_GEL_UNDER_SEC, so no gel is planned. */
  short: boolean
}

/**
 * Gels at water stations. The hourly aim over the whole race sets how many; they are due at even
 * spacing from FIRST_GEL_SEC in to LAST_GEL_GAP_SEC before the finish. They go at the stations
 * that come nearest those times overall, never within MIN_GEL_GAP_SEC of each other nor two at
 * one station. When the stations can't fit that many, there is one fewer, spread out again.
 */
export function gelPlan(steps: Step[], stations: number[], gelCarbs: number, carbsPerHour: number, stopSec = 0): GelPlan {
  const end = steps.length ? steps[steps.length - 1].toKm : 0
  const stops: Stops = { at: stationsIn(stations, end), sec: stopSec }
  const total = steps.reduce((s, x) => s + x.sec, 0) + stops.sec * stops.at.length
  const window: [number, number] = [FIRST_GEL_SEC, total - LAST_GEL_GAP_SEC]
  const none = { gels: [], totalCarbs: 0, perHour: 0, window }
  if (total < NO_GEL_UNDER_SEC || window[1] < window[0]) return { ...none, wanted: 0, short: true }
  const wanted = gelCarbs > 0 && carbsPerHour > 0 ? Math.max(1, Math.round((carbsPerHour * total) / 3600 / gelCarbs)) : 0
  // Stations where a gel may go: from NEAR_STATION_SEC before the window opens until it closes.
  // When you reach each station: running time plus the stops at the stations before it.
  const at = stops.at
    .map(km => ({ km, sec: elapsedAt(steps, km, stops, false) }))
    .filter(s => s.sec >= window[0] - NEAR_STATION_SEC && s.sec <= window[1])
  const apartOk = (a: number, b: number) => b - a >= MIN_GEL_GAP_SEC - 30
  // No more gels than fit MIN_GEL_GAP_SEC apart in the window.
  const most = Math.floor((window[1] - window[0]) / MIN_GEL_GAP_SEC) + 1

  // The n stations that come nearest n evenly spaced due times overall (least squared gap), in
  // order and far enough apart. When none fit, try one gel fewer.
  for (let n = Math.min(wanted, most); n > 0; n--) {
    const due = n === 1 ? [window[0]] : Array.from({ length: n }, (_, k) => window[0] + ((window[1] - window[0]) * k) / (n - 1))
    const cost: number[][] = []
    const from: number[][] = []
    for (let k = 0; k < n; k++) {
      cost.push([])
      from.push([])
      at.forEach((s, j) => {
        const here = (s.sec - due[k]) ** 2
        if (k === 0) { cost[k][j] = here; from[k][j] = -1; return }
        let best = Infinity
        let bestI = -1
        for (let i = 0; i < j; i++) {
          if (cost[k - 1][i] < best && apartOk(at[i].sec, s.sec)) { best = cost[k - 1][i]; bestI = i }
        }
        cost[k][j] = best + here
        from[k][j] = bestI
      })
    }
    let j = cost[n - 1].reduce((b, c, i) => (c < (cost[n - 1][b] ?? Infinity) ? i : b), 0)
    if (!at.length || !Number.isFinite(cost[n - 1][j])) continue
    const picked: number[] = []
    for (let k = n - 1; k >= 0; k--) { picked.unshift(j); j = from[k][j] }
    const gels = picked.map((i, k) => ({ n: k + 1, km: at[i].km, sec: at[i].sec, dueSec: due[k], carbs: gelCarbs }))
    const totalCarbs = gels.length * gelCarbs
    return { gels, wanted, window, totalCarbs, perHour: (totalCarbs * 3600) / total, short: false }
  }
  return { ...none, wanted, short: false }
}

/**
 * A race's whole strategy for a target time: the walking at stations comes out of the target, the
 * rest is shared out by the pacing scheme, then split into blocks and gels placed at the stations.
 * Null when the walking would take up half the target or more.
 */
export function planRace(distanceKm: number, targetSec: number, st: RaceStrategy) {
  const stops: Stops = { at: stationsIn(st.stations, distanceKm), sec: st.stopSec ?? 0 }
  const runSec = targetSec - stops.sec * stops.at.length
  if (runSec <= targetSec / 2) return null
  const perHour = st.carbsPerHour ?? defaultCarbsPerHour(targetSec)
  const steps = paceSteps(distanceKm, runSec, st.scheme, st.course)
  return {
    blocks: blocks(steps, distanceKm, st.course, stops),
    gels: gelPlan(steps, st.stations, st.gelCarbs, perHour, stops.sec),
    stops,
    perHour,
    /** The average pace to run between stations, in seconds per km. */
    runPaceSec: runSec / distanceKm,
  }
}

/** Water stations every `everyKm` from the first at `everyKm`, up to the finish. */
export function stationsEvery(everyKm: number, distanceKm: number): number[] {
  if (!(everyKm > 0)) return []
  const out: number[] = []
  for (let km = everyKm; km < distanceKm - 0.2; km += everyKm) out.push(Math.round(km * 100) / 100)
  return out
}

/** Reads "2.5, 5, 7.5" (commas, spaces or semicolons) as station distances in km. */
export function parseStations(text: string): number[] {
  return text.split(/[,;\s]+/).map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
}
