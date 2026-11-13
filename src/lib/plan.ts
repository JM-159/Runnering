// Builds a training plan from a method (method.ts) and the runner's own data,
// and checks each morning whether today's hard session should be eased.
//
// Everything here runs in the browser with no network, and the same data and
// choices always give the same plan. The method decides the kind of training;
// LIMITS below keep any method within safe bounds.

import { addDays, dayKey, daysBetween, fmtDate, fmtDist, parseDay, startOfWeek, unit } from './format'
import { citation, workShare, type HardSession, type MethodSession, type TrainingMethod } from './method'
import { avg, fitness, lastDays, notNull, records, sum } from './stats'
import { uid } from './store'
import type { DayHealth, Intensity, PlanSettings, PlanSummary, PlanWeek, PlannedRun, Profile, Race, Run, RunKind, WeekKind } from './types'
import { KIND_LABEL } from './types'
import { paceAtIntensity } from './vdot'

/** Limits no method can change. */
export const LIMITS = {
  /** A week is never more than 10% above the biggest week before it. */
  growth: 0.1,
  /** The long run is never more than 30% of the week. */
  longShare: 0.3,
  /** At most 3 hard sessions a week, and never two on back-to-back days. */
  hardPerWeek: 3,
  /** No hard session in the last 3 days before a race. */
  hardBeforeRace: 3,
  /** A plan covers at most 24 weeks. */
  maxWeeks: 24,
}

const MIN_EASY_KM = 3
const MIN_HARD_KM = 4
/** The share of the method's weekly build-up used at each intensity. */
export const GROWTH_SCALE: Record<Intensity, number> = { easy: 0.5, balanced: 0.75, push: 1 }

/** How fast weekly distance grows with a method at an intensity, e.g. 0.06. */
export const weeklyGrowth = (method: TrainingMethod, intensity: Intensity) =>
  Math.min(LIMITS.growth, method.build.weeklyPct * GROWTH_SCALE[intensity])

export const isHard = (k: RunKind) => k === 'tempo' || k === 'intervals'
const floorHalf = (km: number) => Math.floor(km * 2) / 2
const round1 = (n: number) => Math.round(n * 10) / 10
const fmtKm = (km: number) => `${Number(fmtDist(km, km >= 10 ? 0 : 1))} ${unit()}`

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

// ---- sleep and resting heart rate ------------------------------------------

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Usual resting heart rate: the median of the 28 days before `day`, when at least 7 are known. */
function usualRestingHr(health: DayHealth[], day: Date): number | null {
  const from = dayKey(addDays(day, -28))
  const to = dayKey(day)
  const xs = health.filter(d => d.date >= from && d.date < to).map(d => d.restingHr).filter(notNull)
  return xs.length >= 7 ? median(xs) : null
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
  if (day.restingHr != null && usual != null && day.restingHr - usual >= restingHrAbove) {
    reasons.push(`your resting heart rate is ${day.restingHr} bpm, ${Math.round(day.restingHr - usual)} above your usual ${Math.round(usual)}`)
  }
  return reasons.length ? { reasons } : null
}

/** "a tempo run", "an interval session", "a long run": a session kind inside a sentence. */
export function sessionPhrase(kind: RunKind): string {
  if (kind === 'tempo') return 'a tempo run'
  if (kind === 'intervals') return 'an interval session'
  return `a ${KIND_LABEL[kind].toLowerCase()}`
}

/** A hard or long session turned into a shorter easy run. */
export function easeSession(p: PlannedRun, method: TrainingMethod, fit: PlanFitness, reason: string): PlannedRun {
  const km = Math.max(MIN_EASY_KM, floorHalf(p.distanceKm * (p.kind === 'long' ? 0.6 : 0.8)))
  return {
    ...p,
    kind: 'easy',
    distanceKm: Math.min(km, p.distanceKm),
    zone: method.easy.zone,
    workKm: undefined,
    ...paceRange(fit.vdot, method.easy.vdotPct),
    note: method.easy.detail,
    why: `Eased from ${sessionPhrase(p.kind)} because ${reason}.`,
  }
}

// ---- building a plan --------------------------------------------------------

interface Slot { date: Date; kind: RunKind; km: number; def: MethodSession; workKm?: number }

/** The day in `days` that comes last in the runner's week. */
function lastOfWeek(days: number[], weekStart: 0 | 1): number {
  return [...days].sort((a, b) => ((a - weekStart + 7) % 7) - ((b - weekStart + 7) % 7)).pop() ?? 0
}

const gap = (a: Date, b: Date) => Math.abs(daysBetween(a, b))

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
  target: number
  room: number
  avail: Date[]
  longDate?: Date
  hardDates: Date[]
  hardDefs: HardSession[]
  method: TrainingMethod
}

/** Shares a week's distance out over its days. Returns null when the hard sessions don't fit. */
function fillWeek(w: WeekInput): { slots: Slot[]; longMerged: boolean } | null {
  const { method, target, room } = w
  const hardKeys = new Set(w.hardDates.map(dayKey))
  const longKey = w.longDate ? dayKey(w.longDate) : null
  let easyDates = w.avail.filter(d => !hardKeys.has(dayKey(d)) && dayKey(d) !== longKey)

  // Hard sessions take the method's share of the week, but are never shorter than MIN_HARD_KM.
  let hard = w.hardDefs.map(d => Math.max(d.share * target, MIN_HARD_KM))
  const hardSum = () => sum(hard, k => k)
  // Only the part at the target pace counts as hard, and it stays within the method's hard share.
  const work = () => sum(hard.map((k, i) => k * workShare(w.hardDefs[i])), k => k)
  const workCap = (1 - method.easyShare) * room
  if (work() > workCap) { const f = workCap / work(); hard = hard.map(k => k * f) }
  if (hard.some(k => k < MIN_HARD_KM) || hardSum() > room) return null

  let long = 0
  if (w.longDate) {
    const even = (room - hardSum()) / (easyDates.length + 1)
    long = Math.min(LIMITS.longShare * target, method.long.maxKm, Math.max(method.long.share * target, even), room - hardSum())
  }
  let easy = room - hardSum() - long
  // An easy day too short to be worth running is left as a rest day, starting with the ones next to hard days.
  const busy = [...w.hardDates, ...(w.longDate ? [w.longDate] : [])]
  const nearBusy = (d: Date) => (busy.length ? Math.min(...busy.map(x => gap(d, x))) : 7)
  const spread = () => {
    while (easyDates.length && easy / easyDates.length < MIN_EASY_KM) {
      const crowded = [...easyDates].sort((a, b) => nearBusy(a) - nearBusy(b) || b.getTime() - a.getTime())[0]
      easyDates = easyDates.filter(d => d !== crowded)
    }
    return easyDates.length ? easy / easyDates.length : 0
  }
  let perEasy = spread()
  // While weeks are short, the long-run day is an easy run like the others.
  const longMerged = !!w.longDate && (long < MIN_EASY_KM || long <= perEasy)
  if (longMerged) {
    easyDates = [...easyDates, w.longDate!].sort((a, b) => a.getTime() - b.getTime())
    easy += long
    long = 0
    perEasy = spread()
  }

  const planned = hardSum() + long + perEasy * easyDates.length
  // A little stricter than checkPlan's 5% leeway, so rounding distances down can't tip a week over.
  if (planned > 0 && (planned - work()) / planned < method.easyShare - 0.03) return null

  const slots: Slot[] = [
    ...w.hardDates.map((date, i) => {
      const km = floorHalf(hard[i])
      return { date, kind: w.hardDefs[i].kind as RunKind, km, def: w.hardDefs[i] as MethodSession, workKm: round1(km * workShare(w.hardDefs[i])) }
    }),
    ...(w.longDate && long > 0 ? [{ date: w.longDate, kind: 'long' as RunKind, km: floorHalf(long), def: method.long as MethodSession }] : []),
    ...easyDates.map(date => ({ date, kind: 'easy' as RunKind, km: floorHalf(perEasy), def: method.easy })),
  ]
  return { slots: slots.filter(s => s.km >= MIN_EASY_KM).sort((a, b) => a.date.getTime() - b.date.getTime()), longMerged }
}

const WEEK_WORDS: Record<WeekKind, string> = {
  build: 'building',
  hold: 'holding steady',
  cutback: 'a lighter week',
  taper: 'tapering',
  race: 'race week',
}

export function buildPlan(settings: PlanSettings, method: TrainingMethod, ctx: PlanContext): BuiltPlan {
  const { today, profile } = ctx
  const todayKey = dayKey(today)
  const id = `plan-${uid()}`
  const notes: string[] = []

  const days = [...new Set(settings.days)].filter(d => Number.isInteger(d) && d >= 0 && d <= 6)
  const longDay = days.includes(settings.longRunDay) ? settings.longRunDay : lastOfWeek(days, profile.weekStart)

  // ---- how long the plan runs
  const firstWeek = startOfWeek(today, profile.weekStart)
  const maxEnd = addDays(firstWeek, LIMITS.maxWeeks * 7 - 1)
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
  const nWeeks = Math.floor(daysBetween(firstWeek, end) / 7) + 1

  // ---- where the runner is now
  const before = lastDays(ctx.runs, addDays(firstWeek, -1), 28)
  let base = sum(before, r => r.distanceKm) / 4
  if (base < 1) {
    base = Math.min(15, MIN_EASY_KM * Math.max(1, days.length))
    notes.push(`There are no runs in the 4 weeks before this one, so the plan starts gently at about ${fmtKm(base)} a week.`)
  } else {
    notes.push(`It starts from your average of ${fmtKm(base)} a week over the last 4 weeks.`)
  }

  const fit = planFitness(ctx.runs, today)
  if (fit.vdot) notes.push(`Paces come from a VDOT of ${fit.vdot.toFixed(1)}, from ${fit.from}.`)
  else notes.push('There is no timed run or VO₂ max estimate yet, so sessions have heart-rate zones but no pace targets.')
  const vo2 = ctx.runs.find(r => r.vo2max != null)?.vo2max
  if (fit.vdot && vo2 && !fit.from.includes('VO₂') && Math.abs(vo2 - fit.vdot) / fit.vdot > 0.1) {
    notes.push(`Your watch's VO₂ max of ${vo2.toFixed(1)} is ${vo2 > fit.vdot ? 'well above' : 'well below'} that. Paces follow the VDOT because it comes from what you have actually run.`)
  }
  const zonesOk = profile.maxHr > profile.restingHr
  notes.push(zonesOk
    ? `Heart-rate zones use the resting (${profile.restingHr} bpm) and max (${profile.maxHr} bpm) heart rate on your profile.`
    : 'Set your resting and max heart rate on your profile to get heart-rate zones.')

  // Poor sleep or a raised resting heart rate over the past week holds the first two weeks steady.
  const weekAgo = dayKey(addDays(today, -7))
  const pastWeek = ctx.health.filter(d => d.date >= weekAgo && d.date < todayKey)
  const sleeps = pastWeek.map(d => d.sleepScore).filter(notNull)
  const rests = pastWeek.map(d => d.restingHr).filter(notNull)
  const usual = usualRestingHr(ctx.health, addDays(today, -7))
  const poorSleep = sleeps.length >= 4 && avg(sleeps) < method.readiness.sleepBelow
  const highHr = rests.length >= 4 && usual != null && avg(rests) - usual >= method.readiness.restingHrAbove
  const tired = poorSleep || highHr
  if (tired) {
    const why = poorSleep && highHr
      ? `your sleep score has averaged ${Math.round(avg(sleeps))} and your resting heart rate is ${Math.round(avg(rests) - usual!)} bpm above usual`
      : poorSleep ? `your sleep score has averaged ${Math.round(avg(sleeps))}` : `your resting heart rate is ${Math.round(avg(rests) - usual!)} bpm above usual`
    notes.push(`Over the past week ${why}, so the first two weeks hold your distance steady instead of building.`)
  }

  // ---- weekly targets
  const growth = weeklyGrowth(method, settings.intensity)
  const keep = method.taper.keep
  const taperLen = raceInPlan ? Math.min(keep.length, nWeeks) : 0
  const targets: { start: Date; target: number; kind: WeekKind }[] = []
  let peak = base
  for (let w = 0; w < nWeeks; w++) {
    const start = addDays(firstWeek, w * 7)
    const t = w - (nWeeks - taperLen)
    let target = peak * (1 + growth)
    let kind: WeekKind = 'build'
    if (t >= 0) {
      target = peak * keep[keep.length - taperLen + t]
      kind = 'taper'
    } else if (w === 0) {
      target = base
      kind = tired ? 'hold' : 'build'
    } else if (method.build.cutbackEvery > 1 && (w + 1) % method.build.cutbackEvery === 0) {
      target = peak * (1 - method.build.cutbackPct)
      kind = 'cutback'
    } else if (tired && w < 2) {
      target = peak
      kind = 'hold'
    } else {
      peak = target
    }
    if (raceInPlan && w === nWeeks - 1) kind = 'race'
    targets.push({ start, target, kind })
  }

  // ---- sessions
  const manual = ctx.planned.filter(p => !p.planId)
  const manualDates = new Set(manual.map(p => p.date))
  // Hard runs the runner planned themselves count when keeping hard days apart.
  const manualHard = manual.filter(p => isHard(p.kind) && p.date >= todayKey).map(p => parseDay(p.date))
  const ranToday = ctx.runs.some(r => r.start.startsWith(todayKey))
  const wantHard = method.hard.length ? Math.min(LIMITS.hardPerWeek, method.hardPerWeek[settings.intensity]) : 0
  const lastHardBefore = race && raceInPlan ? dayKey(addDays(parseDay(race.date), -LIMITS.hardBeforeRace)) : null
  const ref = (page?: string) => citation(method, page)

  const out: PlannedRun[] = []
  const weeks: PlanWeek[] = []
  let prevHard: Date[] = []
  let prevLong: Date | null = null
  let hardIdx = 0
  let fewerHard = false
  let longMerged = false
  let restDays = false
  let longest = 0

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
    weeks.push({ start: from, kind: wk.kind, targetKm: round1(wk.target) })
    const head = `Week ${w + 1} of ${nWeeks}, ${WEEK_WORDS[wk.kind]}.`

    if (wk.kind === 'race' && race) {
      // Race week: only short easy runs before the race.
      const room = Math.max(0, wk.target - race.distanceKm - doneKm - manualKm)
      const km = floorHalf(Math.min(8, Math.max(MIN_EASY_KM, avail.length ? room / avail.length : 0)))
      for (const date of avail) {
        out.push({
          id: `p${uid()}`, planId: id, date: dayKey(date), kind: 'easy', distanceKm: km,
          note: 'Short and relaxed, so you arrive at the race fresh.',
          ...paceRange(fit.vdot, method.easy.vdotPct), zone: zonesOk ? method.easy.zone : undefined,
          why: `Race week: ${race.name} is on ${fmtDate(parseDay(race.date), 'long')}. Easy run from ${ref(method.easy.source)}.`,
        })
      }
      return
    }

    const room = Math.max(0, wk.target - doneKm - manualKm)
    // With fewer than 3 training days a week, every run is an ordinary one: there is no separate long run.
    const longDate = days.length >= 3 ? avail.find(d => d.getDay() === longDay) : undefined
    const hardCap = wk.kind === 'taper' ? Math.min(1, wantHard) : wantHard
    const candidates = avail.filter(d => d !== longDate && (!lastHardBefore || dayKey(d) <= lastHardBefore))
    let filled: ReturnType<typeof fillWeek> = null
    let used = 0
    for (let h = Math.min(hardCap, candidates.length); h >= 0; h--) {
      // First keep hard days away from long runs too; if they don't fit, only away from each other.
      let hardDates = pickHard(candidates, h, [...prevHard, ...manualHard, ...(prevLong ? [prevLong] : []), ...(longDate ? [longDate] : [])])
      if (hardDates.length < h) hardDates = pickHard(candidates, h, [...prevHard, ...manualHard])
      if (hardDates.length < h) continue
      const hardDefs = hardDates.map((_, i) => method.hard[(hardIdx + i) % method.hard.length])
      filled = fillWeek({ target: wk.target, room, avail, longDate, hardDates, hardDefs, method })
      if (filled) { used = h; break }
    }
    if (!filled) return
    // Only full weeks count: a part week, like this one, naturally has fewer.
    if (used < hardCap && avail.length >= days.length) fewerHard = true
    if (filled.longMerged) longMerged = true
    if (avail.length >= days.length && filled.slots.length < avail.length) restDays = true
    hardIdx += used

    for (const s of filled.slots) {
      if (s.kind === 'long') longest = Math.max(longest, s.km)
      out.push({
        id: `p${uid()}`, planId: id, date: dayKey(s.date), kind: s.kind, distanceKm: s.km,
        note: s.workKm ? `${s.def.detail} About ${fmtKm(s.workKm)} of it at the target pace.` : s.def.detail,
        ...paceRange(fit.vdot, s.def.vdotPct), zone: zonesOk ? s.def.zone : undefined, workKm: s.workKm,
        why: `${head} ${s.def.name} from ${ref(s.def.source)}.`,
      })
    }
    const placedHard = filled.slots.filter(s => isHard(s.kind)).map(s => s.date)
    if (placedHard.length) prevHard = placedHard
    const placedLong = filled.slots.find(s => s.kind === 'long')
    if (placedLong) prevLong = placedLong.date
  })

  if (fewerHard) notes.push('Some weeks have fewer hard sessions than the method asks for. That keeps hard days apart and most of your running easy. More training days, or more weekly distance, would fit more in.')
  if (longMerged) notes.push('While your weeks are short, the long-run day is an easy run like the others. Long runs start once the weekly distance grows.')
  if (restDays) notes.push(`Every run is at least ${fmtKm(MIN_EASY_KM)}, so while your weeks are short some of your training days are rest days.`)
  if (race && raceInPlan && race.distanceKm >= 21 && longest < race.distanceKm * 0.6) {
    notes.push(longest
      ? `The longest run in this plan is ${fmtKm(longest)}, which is short for a ${fmtKm(race.distanceKm)} race. More weeks or more training days would let it grow.`
      : `Your weeks are still short, so there are no long runs before this ${fmtKm(race.distanceKm)} race. More weeks would give them time to grow.`)
  }
  notes.push(...method.notes)

  return {
    runs: out,
    summary: {
      id, builtAt: new Date().toISOString(), methodId: method.id, methodName: method.name,
      raceId: race && raceInPlan ? race.id : null, raceName: race && raceInPlan ? race.name : null,
      end: endKey, baseKm: round1(base), weeks, notes,
    },
  }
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
  const race = summary.raceId ? ctx.races.find(r => r.id === summary.raceId) : undefined
  const days = new Set(settings.days)
  const byDate = [...runs].sort((a, b) => (a.date < b.date ? -1 : 1))

  for (const p of byDate) {
    if (!days.has(parseDay(p.date).getDay())) problems.push(`${p.date} isn't one of your training days.`)
    if (p.date < dayKey(ctx.today) || p.date > summary.end) problems.push(`${p.date} is outside the plan.`)
    if (race && p.date >= race.date) problems.push(`${p.date} is on or after the race.`)
    if (race && isHard(p.kind) && daysBetween(parseDay(p.date), parseDay(race.date)) < LIMITS.hardBeforeRace) {
      problems.push(`The hard session on ${p.date} is too close to the race.`)
    }
  }
  const hard = byDate.filter(p => isHard(p.kind))
  hard.forEach((p, i) => {
    if (i && daysBetween(parseDay(hard[i - 1].date), parseDay(p.date)) <= 1) problems.push(`Hard sessions on ${hard[i - 1].date} and ${p.date} are back to back.`)
  })

  let biggest = summary.baseKm
  for (const wk of summary.weeks) {
    const to = dayKey(addDays(parseDay(wk.start), 6))
    if (wk.targetKm > biggest * (1 + LIMITS.growth) + 0.05) problems.push(`The week of ${wk.start} grows more than ${LIMITS.growth * 100}%.`)
    if (wk.kind !== 'taper' && wk.kind !== 'race') biggest = Math.max(biggest, wk.targetKm)
    const inWeek = runs.filter(p => p.date >= wk.start && p.date <= to)
    const total = sum(inWeek, p => p.distanceKm)
    if (wk.kind !== 'race' && total > wk.targetKm + 0.05) problems.push(`The week of ${wk.start} has more than its ${wk.targetKm} km.`)
    const long = inWeek.find(p => p.kind === 'long')
    if (long && long.distanceKm > wk.targetKm * LIMITS.longShare + 0.05) problems.push(`The long run on ${long.date} is over ${LIMITS.longShare * 100}% of its week.`)
    if (inWeek.filter(p => isHard(p.kind)).length > LIMITS.hardPerWeek) problems.push(`The week of ${wk.start} has more than ${LIMITS.hardPerWeek} hard sessions.`)
    // Warm-ups, cool-downs and jogs inside a hard session are easy running; only its workKm is hard.
    const easyKm = total - sum(inWeek.filter(p => isHard(p.kind)), p => p.workKm ?? p.distanceKm)
    if (total > 0 && easyKm / total < method.easyShare - 0.05) problems.push(`The week of ${wk.start} is only ${Math.round((easyKm / total) * 100)}% easy.`)
  }
  return problems
}
