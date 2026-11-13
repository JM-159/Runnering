// Checks finished plan sessions against their targets, and whether the plan's
// easy pace still matches the pace your easy heart rate gives you.
//
// The app has each run's totals only: distance, moving time, average heart
// rate and temperature. For easy runs the average heart rate is a fair measure,
// since the whole run is meant to be easy. For hard sessions it mixes the
// warm-up, jogs and cool-down with the fast part, so a high average is a sure
// sign but a normal one proves little; your 0–10 rating of the whole session
// (Foster et al. 2001) fills that gap. One session never changes your paces:
// that takes a pattern, or a time trial.

import { addDays, dayKey, daysBetween, fmtDist, fmtPace, parseDay, unit } from './format'
import type { TrainingMethod } from './method'
import { easeSession, isHard, pastWeekStrain, usualRestingHr, type PlanFitness } from './plan'
import { hrZones, sum } from './stats'
import type { DayHealth, PlannedRun, Profile, Run, SessionKind } from './types'

/** Beats per minute an easy run's average may go over its zone before it counts. */
const HR_LEEWAY = 2
/** From this temperature, heat alone can explain a higher heart rate. */
const HOT_C = 27
/** The easy-pace check needs this many easy runs in its 3-week window. */
const EASY_RUNS_NEEDED = 4
/** How far, in s/km, your easy pace must sit outside the plan's easy range before it moves. */
const EASY_GAP_SEC = 10
/** The most the easy range moves at one time, in s/km. */
const EASY_STEP_MAX = 10

export const isEasyKind = (k: SessionKind) => k === 'easy' || k === 'long' || k === 'recovery'

/** How a finished session compared with the plan, from its rating. */
export type Feel = 'easier' | 'planned' | 'harder'

/** The words of Foster et al. 2001's 0–10 scale for a whole session. 6, 8 and 9 have none, so they take the word below. */
export const RATING_WORDS = ['rest', 'very, very easy', 'easy', 'moderate', 'somewhat hard', 'hard', 'hard', 'very hard', 'very hard', 'very hard', 'maximal']

/**
 * The plan's 6–20 effort against the 0–10 scale, matched by their words: very light and
 * very, very easy, light and easy, somewhat hard, hard, very hard, then all-out and maximal.
 */
const SCALE_POINTS: [number, number][] = [[6, 0], [9, 1], [11, 2], [12, 3], [13, 4], [15, 5], [17, 7], [19, 9], [20, 10]]

/** A 6–20 effort on the 0–10 scale. */
export function toTen(effort: number): number {
  if (effort <= SCALE_POINTS[0][0]) return 0
  for (let i = 1; i < SCALE_POINTS.length; i++) {
    const [x0, y0] = SCALE_POINTS[i - 1]
    const [x1, y1] = SCALE_POINTS[i]
    if (effort <= x1) return y0 + ((effort - x0) / (x1 - x0)) * (y1 - y0)
  }
  return 10
}

/**
 * The 0–10 rating a whole session should get, from the plan's effort for it. A hard session's
 * warm-up, cool-down and jogs bring it down a point, the end of a long run brings it up a point
 * (two with a stretch at marathon pace), and no session is meant to be maximal.
 */
export function expectedRating(p: PlannedRun): [number, number] | null {
  if (!p.effort) return null
  let lo = Math.round(toTen(p.effort[0]))
  let hi = Math.round(toTen(p.effort[1]))
  if (isHard(p.kind)) lo -= 1
  if (p.kind === 'long') hi += p.workKm ? 2 : 1
  hi = Math.min(hi, 9)
  return [Math.max(1, Math.min(lo, hi)), hi]
}

/** "5 (hard)". */
export const ratingText = (n: number) => `${n} (${RATING_WORDS[n] ?? ''})`

/** A run that should be steady and easy all the way, so its average heart rate says how easy it was. */
const steady = (p: PlannedRun) => isEasyKind(p.kind) && !p.workKm

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const andList = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '')
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const km = (n: number) => `${fmtDist(n, 1)} ${unit()}`
const perUnit = () => `/${unit()}`

export interface CheckContext {
  planId: string
  planned: PlannedRun[]
  runs: Run[]
  health: DayHealth[]
  profile: Profile
  today: Date
  method: TrainingMethod
  /** Each rated run's 0–10 rating, by run id. */
  rating: Record<string, number>
}

export interface SessionCheck {
  planned: PlannedRun
  run: Run
  /** Average pace over the whole run, seconds per km. */
  paceSec: number
  hr: number | null
  zone: { lo: number; hi: number } | null
  /** The average heart rate was over the planned zone (with a little leeway for easy runs). */
  hrHigh: boolean
  /** Less than three quarters of the planned distance. */
  short: boolean
  /** What could explain a high heart rate that day: heat, poor sleep, a raised resting heart rate. */
  causes: string[]
  /** The runner's 0–10 rating of the whole session. */
  rating?: number
  /** The rating the plan expects, lowest first. */
  expected: [number, number] | null
  /** The rating against what was expected. */
  feel?: Feel
  /** The rating times the minutes (Foster et al. 2001), once rated. */
  load: number | null
}

const tooHard = (c: SessionCheck) => c.hrHigh || c.feel === 'harder'

function zonesOf(profile: Profile) {
  return profile.maxHr > profile.restingHr ? hrZones(profile) : null
}

function causesFor(run: Run, c: CheckContext): string[] {
  const out: string[] = []
  const date = run.start.slice(0, 10)
  if (run.tempC != null && run.tempC >= HOT_C) out.push(`it was ${Math.round(run.tempC)} °C`)
  const day = c.health.find(d => d.date === date)
  if (day?.sleepScore != null && day.sleepScore < c.method.readiness.sleepBelow) out.push(`your sleep score that morning was ${day.sleepScore}`)
  const usual = usualRestingHr(c.health, parseDay(date))
  if (day?.restingHr != null && usual != null && day.restingHr - usual >= c.method.readiness.restingHrAbove) {
    out.push(`your resting heart rate was ${Math.round(day.restingHr - usual)} bpm above usual`)
  }
  return out
}

/** The plan's sessions from the last 4 weeks that have a run on the same day, newest first. */
export function checkSessions(c: CheckContext): SessionCheck[] {
  const todayKey = dayKey(c.today)
  const from = dayKey(addDays(c.today, -28))
  const zones = zonesOf(c.profile)
  const out: SessionCheck[] = []
  for (const p of c.planned) {
    if (p.planId !== c.planId || p.kind === 'strength' || p.date < from || p.date > todayKey) continue
    const same = c.runs.filter(r => r.start.slice(0, 10) === p.date && r.distanceKm > 0)
    if (!same.length) continue
    // With two runs that day, the one closest to the planned distance is the session.
    const run = same.reduce((a, b) => (Math.abs(b.distanceKm - p.distanceKm) < Math.abs(a.distanceKm - p.distanceKm) ? b : a))
    const zone = zones && p.zone ? { lo: zones[p.zone - 1].lo, hi: zones[p.zone - 1].hi } : null
    const hr = run.avgHr
    const rating = c.rating[run.id]
    const expected = expectedRating(p)
    // A long run with a stretch at marathon pace mixes two paces, so its average heart rate isn't checked.
    const mixed = isEasyKind(p.kind) && !steady(p)
    out.push({
      planned: p, run, paceSec: run.movingSec / run.distanceKm, hr, zone,
      hrHigh: !!(zone && hr != null && !mixed && hr > zone.hi + (isEasyKind(p.kind) ? HR_LEEWAY : 0)),
      short: run.distanceKm < p.distanceKm * 0.75,
      causes: causesFor(run, c),
      rating, expected,
      feel: rating == null || !expected ? undefined : rating > expected[1] ? 'harder' : rating < expected[0] ? 'easier' : 'planned',
      load: rating == null ? null : Math.round((rating * run.movingSec) / 60),
    })
  }
  return out.sort((a, b) => (a.planned.date < b.planned.date ? 1 : a.planned.date > b.planned.date ? -1 : 0))
}

// ---- advice ------------------------------------------------------------------

export type AdviceAction =
  /** Slow the plan's coming hard sessions by `sec` per km. */
  | { kind: 'slowHard'; sec: number; label: string }
  /** Turn the plan's hard sessions and long runs in the next `days` days into shorter easy runs. */
  | { kind: 'ease'; days: number; label: string }
  /** Move the plan's easy and long runs' pace range by `sec` per km; negative is faster. */
  | { kind: 'easyPace'; sec: number; label: string }

export interface Advice {
  level: 'ok' | 'note' | 'adjust'
  title: string
  text: string
  action?: AdviceAction
  /** Stays the same while the advice does, so the runner can set it aside. */
  key: string
}

/** What to make of the most recent checked session, if it was in the last 7 days. */
export function sessionAdvice(checks: SessionCheck[], c: CheckContext): Advice | null {
  const last = checks[0]
  if (!last || daysBetween(parseDay(last.planned.date), c.today) > 7) return null
  const p = last.planned
  const pace = `${fmtPace(last.paceSec)} ${perUnit()}`
  const because = andList(last.causes)
  const key = (s: string) => `${s}:${last.run.id}`
  const zone = last.zone
  const planned = last.expected ? `${last.expected[0]}–${last.expected[1]}` : ''
  const rated = last.rating != null ? `You rated it ${ratingText(last.rating)}` : ''

  if (steady(p)) {
    if (last.hrHigh && zone) {
      return {
        level: 'note', key: key('easy-hr'),
        title: 'Heart rate above your easy zone',
        text: `You averaged ${last.hr} bpm at ${pace}, above zone ${p.zone} (${zone.lo}–${zone.hi}).${because ? ` ${capital(because)}, which pushes heart rate up.` : ''} On your next easy run, slow down until your heart rate stays under ${zone.hi}, even if that's slower than the plan's pace. Easy runs go by heart rate, so the plan doesn't change.`,
      }
    }
    if (last.feel === 'harder') {
      return {
        level: 'note', key: key('easy-feel'),
        title: 'Harder than an easy run should be',
        text: `${rated}, above the ${planned} planned. Your heart rate was in range, so the plan doesn't change.${because ? ` ${capital(because)}.` : ''} If easy runs keep feeling hard, look at your sleep and how much you're running.`,
      }
    }
    return {
      level: 'ok', key: key('easy-ok'),
      title: 'Easy and on target',
      text: last.hr && zone ? `${last.hr} bpm average at ${pace}, inside zone ${p.zone} (${zone.lo}–${zone.hi}).` : `${km(last.run.distanceKm)} at ${pace}.`,
    }
  }

  // Hard sessions, and long runs with a stretch at marathon pace. The average heart rate mixes
  // the fast part with the easy running around it, so the rating matters most.
  const prevHard = checks.slice(1).find(x => isHard(x.planned.kind) && daysBetween(parseDay(x.planned.date), parseDay(p.date)) <= 14)
  const hrLine = last.hrHigh && zone ? `You averaged ${last.hr} bpm over the whole session, warm-up included, which is above zone ${p.zone} (${zone.lo}–${zone.hi}). ` : ''
  const ratedLine = last.feel === 'harder' ? `${rated}, above the ${planned} planned. ` : ''

  if (last.short && last.feel === 'harder') {
    return {
      level: 'adjust', key: key('short'),
      title: 'Cut short and harder than planned',
      text: `You ran ${km(last.run.distanceKm)} of the planned ${km(p.distanceKm)} and rated it ${ratingText(last.rating!)}, above the ${planned} planned.${because ? ` ${capital(because)}.` : ''} Make the next 2 days easy, then carry on. If it happens again, slow your session paces by 5 s/km.`,
      action: { kind: 'ease', days: 2, label: 'Make the next 2 days easy' },
    }
  }
  if (tooHard(last)) {
    if (because) {
      return {
        level: 'note', key: key('hard-cause'),
        title: 'Harder than planned, with a reason',
        text: `${hrLine}${ratedLine}${capital(because)}, which ${last.causes.length > 1 ? 'push' : 'pushes'} heart rate and effort up, so no change is needed. On hot days, run threshold and goal-pace work by effort and accept 5–10 s/km slower.`,
      }
    }
    if (prevHard && tooHard(prevHard) && !prevHard.causes.length) {
      return {
        level: 'adjust', key: key('hard-twice'),
        title: 'Two hard sessions in a row were too hard',
        text: `${hrLine}${ratedLine}With no heat, poor sleep or raised resting heart rate to explain it, the paces are likely ahead of your fitness for now. Slow the coming hard sessions by 5 s/km until a time trial or race shows otherwise.`,
        action: { kind: 'slowHard', sec: 5, label: `Slow hard sessions by 5 s/km` },
      }
    }
    return {
      level: 'note', key: key('hard-once'),
      title: 'Harder than planned',
      text: `${hrLine}${ratedLine}One session isn't enough to change your paces. Keep your next easy runs truly easy. In the next hard session, if your heart rate passes ${zone ? zone.hi : 'the top of its zone'} in a rep, run the rest of it easier or drop the last rep.`,
    }
  }
  if (last.feel === 'easier') {
    if (prevHard && prevHard.feel === 'easier' && !prevHard.hrHigh) {
      return {
        level: 'note', key: key('easier-twice'),
        title: 'Two sessions in a row were easier than planned',
        text: 'Your fitness may be ahead of the plan. Keep the paces until a time trial or race confirms it: a faster best raises every pace when you rebuild the plan.',
      }
    }
    return { level: 'ok', key: key('easier'), title: 'Easier than planned', text: `${rated}, below the ${planned} planned. A good sign, but one session isn't enough to change your paces.` }
  }
  if (last.feel === 'planned') return { level: 'ok', key: key('planned'), title: 'On target', text: `${rated}, inside the ${planned} planned. Carry on.` }
  return {
    level: 'ok', key: key('ask'),
    title: 'Rate it to get advice',
    text: 'The app only sees your average heart rate for the whole session, warm-up included, so your rating decides whether anything should change.',
  }
}

// ---- easy pace at an easy heart rate -------------------------------------------

/**
 * Outdoor easy runs of 4 km or more, mostly flat, with a heart rate near the easy zone. Days
 * the plan had a stretch at a faster pace are left out.
 */
function easyRunsFor(runs: Run[], profile: Profile, planned: PlannedRun[]): { run: Run; atRef: number }[] {
  const zones = zonesOf(profile)
  if (!zones) return []
  const faster = new Set(planned.filter(p => p.workKm).map(p => p.date))
  const z2 = zones[1]
  const ref = refHr(profile)
  const rest = profile.restingHr
  return runs
    .filter(r => isEasyKind(r.kind) && r.surface === 'outdoor' && !faster.has(r.start.slice(0, 10)) && r.avgHr != null && r.distanceKm >= 4 && r.movingSec > 0
      && r.avgHr >= z2.lo - 10 && r.avgHr <= z2.hi + 10 && r.avgHr > rest
      && (r.elevGainM == null || r.elevGainM / r.distanceKm <= 15))
    // Heart rate rises roughly in step with speed at easy efforts, so a run at a higher heart
    // rate is scaled back to the pace it would have been at the reference heart rate.
    .map(r => ({ run: r, atRef: (r.movingSec / r.distanceKm) * ((r.avgHr! - rest) / (ref - rest)) }))
}

/** The middle of your easy heart-rate zone. */
export const refHr = (profile: Profile) => {
  const zones = zonesOf(profile)
  return zones ? Math.round((zones[1].lo + zones[1].hi) / 2) : 0
}

export interface EasyPace {
  refHr: number
  /** Easy runs that count, in the last 3 weeks. */
  count: number
  /** Median pace at the reference heart rate over the last 3 weeks, seconds per km. */
  paceAtRef: number | null
  /** How much faster (positive) or slower than the 3 weeks before, seconds per km. */
  change: number | null
  /** The plan's easy range on its next easy run: fastest, slowest. */
  range: [number, number] | null
  advice: Advice
}

/**
 * The standard for moving the plan's easy pace: at least 4 qualifying easy runs in the last
 * 3 weeks whose pace at the middle of your easy zone sits 10 s/km or more outside the plan's
 * easy range. Then the range moves toward it, at most 10 s/km at a time.
 */
export function easyPaceCheck(c: CheckContext): EasyPace | null {
  const ref = refHr(c.profile)
  if (!ref) return null
  const all = easyRunsFor(c.runs, c.profile, c.planned)
  const inWindow = (r: Run, fromDays: number, toDays: number) => {
    const d = r.start.slice(0, 10)
    return d > dayKey(addDays(c.today, -toDays)) && d <= dayKey(addDays(c.today, -fromDays))
  }
  const recent = all.filter(x => inWindow(x.run, 0, 21))
  const before = all.filter(x => inWindow(x.run, 21, 42))
  const paceAtRef = recent.length ? median(recent.map(x => x.atRef)) : null
  const change = recent.length >= 3 && before.length >= 3 ? median(before.map(x => x.atRef)) - paceAtRef! : null
  const next = [...c.planned]
    .filter(p => p.planId === c.planId && isEasyKind(p.kind) && p.date >= dayKey(c.today) && p.paceLo && p.paceHi)
    .sort((a, b) => (a.date < b.date ? -1 : 1))[0]
  const range: [number, number] | null = next ? [next.paceLo!, next.paceHi!] : null
  const base = { refHr: ref, count: recent.length, paceAtRef, change, range }
  const key = (s: string) => `easy-${s}:${recent[0]?.run.id ?? 'none'}`

  if (recent.length < EASY_RUNS_NEEDED || paceAtRef == null) {
    return {
      ...base,
      advice: {
        level: 'ok', key: key('few'),
        title: 'Easy pace check',
        text: `Needs ${EASY_RUNS_NEEDED} easy runs of 4 km or more, outdoors and mostly flat, in the last 3 weeks. You have ${recent.length}.`,
      },
    }
  }
  const temps = recent.map(x => x.run.tempC).filter((t): t is number => t != null)
  const tempsBefore = before.map(x => x.run.tempC).filter((t): t is number => t != null)
  const cooler = temps.length && tempsBefore.length && median(tempsBefore) - median(temps) >= 3
  const trend = change != null && Math.abs(change) >= 5
    ? ` That's ${Math.round(Math.abs(change))} s/km ${change > 0 ? 'faster' : 'slower'} than the 3 weeks before${change > 0 && cooler ? ', though cooler weather explains part of it' : ''}.`
    : ''
  const at = `At ${ref} bpm, the middle of your easy zone, your last ${recent.length} easy runs work out to about ${fmtPace(paceAtRef)} ${perUnit()}`
  if (!range) return { ...base, advice: { level: 'ok', key: key('norange'), title: 'Easy pace check', text: `${at}.${trend}` } }

  const rangeText = `${fmtPace(range[0])}–${fmtPace(range[1])}`
  const step = (gap: number) => Math.min(EASY_STEP_MAX, Math.floor(gap / 5) * 5)
  const fastGap = range[0] - paceAtRef
  const slowGap = paceAtRef - range[1]
  if (fastGap >= EASY_GAP_SEC) {
    const s = step(fastGap)
    return {
      ...base,
      advice: {
        level: 'adjust', key: key(`faster-${s}`),
        title: 'Your easy pace has moved on',
        text: `${at}, faster than the plan's easy range of ${rangeText}.${trend} Speeding up the range keeps your easy runs honest; your heart rate still has the last word.`,
        action: { kind: 'easyPace', sec: -s, label: `Speed up easy runs by ${s} s/km` },
      },
    }
  }
  if (slowGap >= EASY_GAP_SEC) {
    const s = step(slowGap)
    return {
      ...base,
      advice: {
        level: 'adjust', key: key(`slower-${s}`),
        title: 'The easy range is too fast for an easy heart rate',
        text: `${at}, slower than the plan's easy range of ${rangeText}.${trend} Running the plan's pace would take you out of your easy zone.`,
        action: { kind: 'easyPace', sec: s, label: `Slow easy runs by ${s} s/km` },
      },
    }
  }
  const where = fastGap > 0 || slowGap > 0 ? `within ${EASY_GAP_SEC} s/km of` : 'inside'
  return {
    ...base,
    advice: { level: 'ok', key: key('ok'), title: 'Easy pace on target', text: `${at}, ${where} the plan's easy range of ${rangeText}.${trend}` },
  }
}

/**
 * Signs of fatigue over the past week: at least 2 easy runs above your easy zone, together
 * with poor sleep or a raised resting heart rate.
 */
export function fatigueAdvice(c: CheckContext): Advice | null {
  const zones = zonesOf(c.profile)
  const strain = pastWeekStrain(c.health, addDays(c.today, 1), c.method)
  if (!zones || !strain) return null
  const z2 = zones[1]
  const weekAgo = dayKey(addDays(c.today, -6))
  const high = c.runs.filter(r => isEasyKind(r.kind) && r.avgHr != null && r.start.slice(0, 10) >= weekAgo && r.avgHr > z2.hi + HR_LEEWAY)
  if (high.length < 2) return null
  return {
    level: 'adjust', key: `fatigue:${high.map(r => r.id).sort().join(',')}`,
    title: 'Signs of fatigue',
    text: `${high.length} of your easy runs this past week averaged above ${z2.hi} bpm, and ${strain}. Make the next 4 days easy: hard sessions and long runs become shorter easy runs. Then carry on with the plan.`,
    action: { kind: 'ease', days: 4, label: 'Make the next 4 days easy' },
  }
}

// ---- applying advice ------------------------------------------------------------

/** The plan's sessions from `from` on that match `which`, with their pace targets moved by `sec` per km. */
export function shiftPaces(planned: PlannedRun[], planId: string, from: Date, sec: number, which: (p: PlannedRun) => boolean, why: string): PlannedRun[] {
  const k = dayKey(from)
  return planned.map(p => (p.planId === planId && p.date >= k && which(p) && p.paceLo && p.paceHi
    ? { ...p, paceLo: p.paceLo + sec, paceHi: p.paceHi + sec, why: `${p.why ?? ''} ${why}`.trim() }
    : p))
}

/** The plan's hard sessions and long runs in the `days` days from `from`, turned into shorter easy runs. */
export function easeComing(planned: PlannedRun[], planId: string, from: Date, days: number, method: TrainingMethod, fit: PlanFitness, reason: string): PlannedRun[] {
  const a = dayKey(from)
  const b = dayKey(addDays(from, days - 1))
  return planned.map(p => (p.planId === planId && p.date >= a && p.date <= b && (isHard(p.kind) || p.kind === 'long')
    ? easeSession(p, method, fit, reason)
    : p))
}

/** Training load for a week (Foster et al. 2001): each rated run's rating times its minutes, added up. */
export function weekLoad(runs: Run[], rating: Record<string, number>, start: Date): { load: number; rated: number; runs: number } {
  const a = dayKey(start)
  const b = dayKey(addDays(start, 6))
  const inWeek = runs.filter(r => r.start.slice(0, 10) >= a && r.start.slice(0, 10) <= b)
  const rated = inWeek.filter(r => rating[r.id] != null)
  return { load: Math.round(sum(rated, r => (rating[r.id] * r.movingSec) / 60)), rated: rated.length, runs: inWeek.length }
}
