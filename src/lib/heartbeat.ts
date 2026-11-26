// Distance per heartbeat on easy runs: how far you go for each beat of your heart. It rises as
// aerobic fitness builds, and a lasting drop at the same effort can be an early sign of fatigue
// or illness (the "heart rate rising at the same pace" red flag coaches watch for).
//
// It is noisy run to run, so only runs where it means something count, the comparison uses the
// middle value rather than the average, and nothing is called a change on too few runs. Heat is
// not corrected for: on this runner's data, within each month, warmer runs showed slightly more
// distance per beat, not less, so a textbook heat correction would make the number worse.

import { lastDays, paceOf } from './stats'
import { fmtDate } from './format'
import type { Run } from './types'

/** Shorter runs are left out: the warm-up holds their average heart rate down. */
export const MIN_KM = 4
/** Each two-month window needs this many runs before a change is called. */
export const MIN_RUNS = 3
/** A month needs this many runs to appear in the trend line. */
export const MIN_MONTH_RUNS = 2
/** Changes smaller than this (metres per beat) count as no change: about 2% for most runners. */
export const FLAT = 0.02

/**
 * Metres per heartbeat for a run that counts: an easy, long or recovery run outdoors, at least
 * 4 km, with heart rate. Treadmill runs are left out, as the watch only estimates their pace.
 */
export function metresPerBeat(r: Run): number | null {
  if (r.kind !== 'easy' && r.kind !== 'long' && r.kind !== 'recovery') return null
  if (r.surface !== 'outdoor' || r.distanceKm < MIN_KM || !r.avgHr || !r.movingSec) return null
  return 60000 / paceOf(r) / r.avgHr
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const values = (runs: Run[]) => runs.map(metresPerBeat).filter((v): v is number => v != null)

export interface HeartbeatTrend {
  /** The middle value over the last 60 days, or null with no runs that count. */
  now: number | null
  /** The middle value over the 60 days before that. */
  before: number | null
  nNow: number
  nBefore: number
  /** now − before, or null when either window has fewer than 3 runs. */
  change: number | null
  /** 'up', 'down', 'flat', or 'few' when there are too few runs to say. */
  verdict: 'up' | 'down' | 'flat' | 'few'
  /** The middle value for each of the last 6 months with at least 2 runs, oldest first. */
  months: { label: string; value: number; runs: number }[]
  /** The current month's label, to tell when the line stops short of it. */
  thisMonth: string
}

export function heartbeatTrend(runs: Run[], today: Date): HeartbeatTrend {
  const now = values(lastDays(runs, today, 60))
  const before = values(lastDays(runs, today, 60, 60))
  const change = now.length >= MIN_RUNS && before.length >= MIN_RUNS ? median(now) - median(before) : null
  const months = []
  for (let i = 5; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const v = values(runs.filter(r => r.start.startsWith(key)))
    if (v.length >= MIN_MONTH_RUNS) months.push({ label: fmtDate(d, 'month'), value: median(v), runs: v.length })
  }
  return {
    now: now.length ? median(now) : null,
    before: before.length ? median(before) : null,
    nNow: now.length,
    nBefore: before.length,
    change,
    verdict: change == null ? 'few' : Math.abs(change) < FLAT ? 'flat' : change > 0 ? 'up' : 'down',
    months,
    thisMonth: fmtDate(new Date(today.getFullYear(), today.getMonth(), 1), 'month'),
  }
}
