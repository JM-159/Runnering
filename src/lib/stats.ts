import { addDays, fmtDate } from './format'
import type { EffortKey, Profile, Run } from './types'
import { EFFORTS } from './types'
import { vdot } from './vdot'

export const paceOf = (r: Run) => r.movingSec / r.distanceKm
export const runDate = (r: Run) => new Date(r.start)
export const sum = <T,>(items: T[], fn: (t: T) => number) => items.reduce((a, t) => a + fn(t), 0)
export const avg = (nums: number[]) => (nums.length ? sum(nums, n => n) / nums.length : NaN)
export const notNull = <T,>(v: T | null | undefined): v is T => v != null

/** Runs from the n days up to and including `today`. */
export function lastDays(runs: Run[], today: Date, n: number, offset = 0): Run[] {
  const to = addDays(today, 1 - offset).getTime()
  const from = addDays(today, 1 - offset - n).getTime()
  return runs.filter(r => {
    const t = runDate(r).getTime()
    return t >= from && t < to
  })
}

export function totalPace(runs: Run[]): number {
  const km = sum(runs, r => r.distanceKm)
  return km ? sum(runs, r => r.movingSec) / km : NaN
}

export type RecordEntry = { sec: number; run: Run; vdot: number }

export function records(runs: Run[]): Partial<Record<EffortKey, RecordEntry>> {
  const out: Partial<Record<EffortKey, RecordEntry>> = {}
  for (const e of EFFORTS) {
    let best: RecordEntry | undefined
    for (const run of runs) {
      const sec = run.efforts[e.key]
      if (sec && (!best || sec < best.sec)) best = { sec, run, vdot: vdot(e.km, sec) }
    }
    if (best) out[e.key] = best
  }
  return out
}

/**
 * Current fitness: the highest VDOT among the runner's records from 5 km up.
 * Fastest 1 km and mile splits inside longer runs overstate race fitness, so
 * they only count when there is nothing longer.
 */
export function fitness(recs: Partial<Record<EffortKey, RecordEntry>>) {
  let top: { key: EffortKey; label: string; vdot: number } | null = null
  const long = EFFORTS.filter(e => e.km >= 5 && recs[e.key])
  for (const e of long.length ? long : EFFORTS) {
    const rec = recs[e.key]
    if (rec && (!top || rec.vdot > top.vdot)) top = { key: e.key, label: e.label, vdot: rec.vdot }
  }
  return top
}

export const ZONE_NAMES = ['Warm up', 'Easy', 'Aerobic', 'Threshold', 'Maximum']
export const ZONE_COLORS = ['var(--z1)', 'var(--z2)', 'var(--z3)', 'var(--z4)', 'var(--z5)']

/** Heart-rate reserve (Karvonen) zones from resting and max HR. */
export function hrZones(p: Profile) {
  const reserve = p.maxHr - p.restingHr
  return [0.5, 0.6, 0.7, 0.8, 0.9].map((lo, i) => ({
    name: ZONE_NAMES[i],
    lo: Math.round(p.restingHr + reserve * lo),
    hi: Math.round(p.restingHr + reserve * (lo + 0.1)),
  }))
}

export function linearFit(points: { x: number; y: number }[]) {
  const n = points.length
  if (n < 3) return null
  const mx = avg(points.map(p => p.x))
  const my = avg(points.map(p => p.y))
  const sxx = sum(points, p => (p.x - mx) ** 2)
  if (!sxx) return null
  const slope = sum(points, p => (p.x - mx) * (p.y - my)) / sxx
  return { slope, intercept: my - slope * mx }
}

/** The last n calendar months ending with today's month, oldest first. */
export function monthBuckets(runs: Run[], today: Date, n: number) {
  const out = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    out.push({ key, label: fmtDate(d, 'month'), date: d, runs: runs.filter(r => r.start.startsWith(key)) })
  }
  return out
}

export function age(dob: string, today: Date): number | null {
  const d = new Date(dob)
  if (isNaN(d.getTime())) return null
  let a = today.getFullYear() - d.getFullYear()
  if (today.getMonth() < d.getMonth() || (today.getMonth() === d.getMonth() && today.getDate() < d.getDate())) a--
  return a
}
