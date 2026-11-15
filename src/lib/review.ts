// A finished race, looked back on: how you paced it by the race's own distance markers, where you
// walked, how your heart rate and finish went, and how it compares with your race strategy.

import type { Lap } from './types'

/** A lap counts as walked in part when its cadence is this far below your usual race cadence... */
const WALK_CADENCE_DROP = 8
/** ...and it is this much slower than your usual lap. Both are rules of thumb, not from a study. */
const WALK_SLOWER = 1.06
/** Blocks for the table, in km of race distance. */
export const REVIEW_BLOCK_KM = 5

/** A race's official distance: entries of 21 or 42 km mean the half and full marathon. */
export const officialKm = (km: number) => (Math.abs(km - 21.0975) < 0.15 ? 21.0975 : Math.abs(km - 42.195) < 0.3 ? 42.195 : km)

export interface ReviewLap extends Lap {
  /** Which lap, from 1. */
  n: number
  /** Seconds per km by the watch's distance. */
  paceSec: number
  /** Probably walked in part, from the drop in cadence. */
  walked: boolean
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
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  if (!s.length) return 0
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

/**
 * The review of a race from its laps. Distances are scaled from the watch's to the race's, as a
 * watch usually reads a little long (corners, weaving, GPS), so blocks line up with the race's
 * km markers. `plan`, when given, is the planned seconds for each block of the race distance.
 */
export function reviewRace(splits: Lap[], raceKm: number, plan?: { toKm: number; elapsedSec: number }[]): Review | null {
  const laps0 = splits.filter(l => l.km > 0 && l.sec > 0)
  if (!laps0.length || !(raceKm > 0)) return null
  const watchKm = laps0.reduce((s, l) => s + l.km, 0)
  const totalSec = laps0.reduce((s, l) => s + l.sec, 0)
  const full = laps0.filter(l => l.km >= 0.9)
  const cadence = median(full.map(l => l.cadence).filter((c): c is number => c != null))
  const pace = median(full.map(l => l.sec / l.km))
  const laps: ReviewLap[] = laps0.map((l, i) => {
    const paceSec = l.sec / l.km
    const walked = l.km >= 0.5 && l.cadence != null && cadence > 0 && l.cadence < cadence - WALK_CADENCE_DROP && paceSec > pace * WALK_SLOWER
    return { ...l, n: i + 1, paceSec, walked }
  })
  const running = laps.filter(l => !l.walked && l.km >= 0.9)
  const typicalPaceSec = median(running.map(l => l.paceSec)) || pace
  const walked = laps.filter(l => l.walked)
  const lostSec = walked.reduce((s, l) => s + Math.max(0, l.sec - typicalPaceSec * l.km), 0)

  // Cumulative race distance and time at the end of each lap.
  const scale = raceKm / watchKm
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

  const blocks: ReviewBlock[] = []
  for (let from = 0; from < raceKm - 1e-9; from += REVIEW_BLOCK_KM) {
    let to = Math.min(raceKm, from + REVIEW_BLOCK_KM)
    // A last bit under 1 km joins the block before it, as on the strategy page.
    if (raceKm - to > 1e-9 && raceKm - to < 1) to = raceKm
    const parts = overlap(from, to)
    const sec = timeAt(to) - timeAt(from)
    const planEnd = plan?.find(p => Math.abs(p.toKm - to) < 0.05)
    const planStart = from === 0 ? { elapsedSec: 0 } : plan?.find(p => Math.abs(p.toKm - from) < 0.05)
    blocks.push({
      fromKm: from, toKm: to, sec, paceSec: sec / (to - from), elapsedSec: timeAt(to), hr: avgHr(from, to),
      gainM: Math.round(parts.reduce((s, x) => s + x.f * (x.l.gainM ?? 0), 0)),
      lossM: Math.round(parts.reduce((s, x) => s + x.f * (x.l.lossM ?? 0), 0)),
      walked: parts.filter(x => x.l.walked && x.f >= 0.5).length,
      planSec: planEnd && planStart ? planEnd.elapsedSec - planStart.elapsedSec : undefined,
    })
    if (to === raceKm) break
  }

  const half = timeAt(raceKm / 2)
  const full1 = laps.filter(l => l.km >= 0.9)
  const fastest = full1.reduce<ReviewLap | null>((a, l) => (!a || l.paceSec < a.paceSec ? l : a), null)
  const lastTwo = Math.min(2, raceKm / 4)
  const lastTwoPaceSec = raceKm > 4 ? (totalSec - timeAt(raceKm - lastTwo)) / lastTwo : null
  return {
    laps, watchKm, raceKm, totalSec, blocks,
    halves: [half, totalSec - half],
    halfHr: [avgHr(0, raceKm / 2), avgHr(raceKm / 2, raceKm)],
    walked: { laps: walked.map(l => l.n), lostSec },
    fastest, lastTwoPaceSec, typicalPaceSec,
  }
}
