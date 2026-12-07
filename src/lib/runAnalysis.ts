// A short analysis of one run, written from its own numbers: how it compares with your recent
// runs of the same kind, what explains any difference (climb, heat, walk breaks, distance), what
// the per-km laps show when there are any, and how it matched the plan. When something stands out
// that the numbers can't explain, it ends with one question, answered with a tap; the answer is
// kept with the run. Every sentence comes from a number on this page: nothing is guessed.

import { fmtPace, unit } from './format'
import type { PlannedRun, Run, RunKind } from './types'

const daysBetween = (a: string, b: string) => (new Date(b.slice(0, 10)).getTime() - new Date(a.slice(0, 10)).getTime()) / 86400000
const runDateKey = (r: Run) => r.start.slice(0, 10)
/** "6:51 /km", in the runner's own units. */
const paceText = (sec: number) => `${fmtPace(sec)} /${unit()}`

/** Runs compared with: the same kind of run in the 90 days before, at most 8 of them. */
const LOOKBACK_DAYS = 90
const MAX_SIMILAR = 8
const MIN_SIMILAR = 3
/** Distance per heartbeat this much above or below usual counts as easier or harder. */
const EFFORT_CHANGE = 0.05
/** Climb per km at least this much above usual, and at least 8 m/km, counts as hillier. */
const HILLIER = 1.6
export const HILLY_M_PER_KM = 8
/** Degrees warmer than usual that count as hotter. */
const HOTTER_C = 3
/** Heart rate rising this share from the first half to the second, at the same flat-ground pace. */
const DRIFT = 0.05
/** Share of an easy run above zone 2 that counts as more than easy. */
const ABOVE_EASY = 0.25

export type Tone = 'good' | 'note' | 'warn'
export interface Point { tone: Tone; text: string }
export interface Option { value: string; label: string }
export interface Question { key: string; text: string; options: Option[] }
/** One per-km lap, as the elevation and heart-rate chart draws it. */
export interface ElevationLap { km: number; gainM: number; lossM: number; hr: number | null; movingSec: number; gapSec: number | null }
export interface RunAnalysis {
  headline: string
  points: Point[]
  question: Question | null
  /** The elevation from the per-km laps, when there are any. */
  elevation: { gainM: number; lossM: number; laps: ElevationLap[] } | null
}

const EASY_GROUP: RunKind[] = ['easy', 'long', 'recovery']
export const groupOf = (k: RunKind | 'strength') => (EASY_GROUP.includes(k as RunKind) ? 'easy' : k)
const label: Record<string, string> = { easy: 'easy and long runs', tempo: 'tempo runs', intervals: 'interval sessions', race: 'races' }

const pace = (r: Run) => r.movingSec / r.distanceKm
const perBeat = (r: Run) => (r.avgHr ? 60000 / pace(r) / r.avgHr : null)
const climb = (r: Run) => (r.elevGainM != null && r.distanceKm ? r.elevGainM / r.distanceKm : null)
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const vals = <T,>(rs: Run[], f: (r: Run) => T | null) => rs.map(f).filter((v): v is T => v != null)
const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`

/** Your runs of the same kind, on the same surface, in the 90 days before this one. */
export function similarRuns(run: Run, runs: Run[]): Run[] {
  const g = groupOf(run.kind)
  return runs
    .filter(r => r.id !== run.id && r.start < run.start && groupOf(r.kind) === g && r.surface === run.surface)
    .filter(r => daysBetween(r.start, run.start) <= LOOKBACK_DAYS)
    .sort((a, b) => (a.start < b.start ? 1 : -1))
    .slice(0, MAX_SIMILAR)
}

const WHY_HARDER: Question = {
  key: 'harder',
  text: 'Was anything different that day?',
  options: [
    { value: 'sleep', label: 'Short sleep' },
    { value: 'stress', label: 'Busy or stressful day' },
    { value: 'unwell', label: 'Felt unwell' },
    { value: 'tired', label: 'Tired legs' },
    { value: 'slow', label: 'Went slow on purpose' },
    { value: 'nothing', label: 'Nothing I noticed' },
  ],
}
const OFF_PLAN: Question = {
  key: 'plan',
  text: 'What made you change from the plan?',
  options: [
    { value: 'swap', label: 'Swapped days' },
    { value: 'good', label: 'Felt good, did more' },
    { value: 'tired', label: 'Felt tired, did less' },
    { value: 'time', label: 'Short on time' },
    { value: 'other', label: 'Something else' },
  ],
}
const DRIFTED: Question = {
  key: 'drift',
  text: 'How did you manage drinks and heat on this run?',
  options: [
    { value: 'drank', label: 'Drank along the way' },
    { value: 'none', label: 'Nothing to drink' },
    { value: 'hot', label: 'It felt very hot' },
    { value: 'fine', label: 'Felt fine' },
  ],
}
const EASIER: Question = {
  key: 'easier',
  text: 'Your heart rate was low for this pace. How did the run feel?',
  options: [
    { value: 'easy', label: 'Easy' },
    { value: 'normal', label: 'About normal' },
    { value: 'hard', label: 'Harder than it looks' },
  ],
}
const TOO_HARD: Question = {
  key: 'easy-hard',
  text: 'This easy run spent a lot of time above easy effort. Why do you think it was?',
  options: [
    { value: 'hills', label: 'Hills' },
    { value: 'heat', label: 'Heat' },
    { value: 'fast', label: 'Ran it too fast' },
    { value: 'tired', label: 'Feeling tired' },
    { value: 'watch', label: 'Watch reading high' },
  ],
}

/** Words for each answer, to show back on the run: "You said: short sleep." */
export const ANSWERS: Record<string, Record<string, string>> = Object.fromEntries(
  [WHY_HARDER, OFF_PLAN, DRIFTED, EASIER, TOO_HARD].map(q => [q.key, Object.fromEntries(q.options.map(o => [o.value, o.label]))]),
)

/** The first and second halves of the laps by distance, for drift and fade. */
export function halves(run: Run) {
  const laps = (run.splits ?? []).filter(l => l.km >= 0.5 && l.hr && l.movingSec)
  if (laps.length < 4) return null
  const total = laps.reduce((a, l) => a + l.km, 0)
  let done = 0
  const first: typeof laps = [], second: typeof laps = []
  for (const l of laps) { (done + l.km / 2 <= total / 2 ? first : second).push(l); done += l.km }
  const side = (ls: typeof laps) => {
    const km = ls.reduce((a, l) => a + l.km, 0)
    const sec = ls.reduce((a, l) => a + (l.gapSec ?? l.movingSec / l.km) * l.km, 0)
    const hr = ls.reduce((a, l) => a + l.hr! * l.movingSec, 0) / ls.reduce((a, l) => a + l.movingSec, 0)
    return { flatPace: sec / km, hr }
  }
  return first.length && second.length ? { first: side(first), second: side(second) } : null
}

export function analyseRun(run: Run, runs: Run[], planned: PlannedRun[]): RunAnalysis {
  const points: Point[] = []
  const questions: Question[] = []
  const similar = similarRuns(run, runs)
  const g = groupOf(run.kind)
  let headline = `${run.distanceKm.toFixed(1)} km at ${paceText(pace(run))}`

  // ---- against your recent runs of the same kind ----
  let explained = false
  let harder = false
  const mine = perBeat(run)
  const theirs = vals(similar, perBeat)
  if (mine && theirs.length >= MIN_SIMILAR) {
    const usualPace = mean(similar.map(pace))
    const usualHr = mean(vals(similar, r => r.avgHr))
    const change = mine / mean(theirs) - 1
    const vs = `${paceText(pace(run))} at ${run.avgHr} bpm, against ${paceText(usualPace)} at ${Math.round(usualHr)} bpm over your last ${similar.length} ${label[g]}`
    if (change <= -EFFORT_CHANGE) {
      harder = true
      headline = 'Harder than your usual ' + (g === 'easy' ? 'easy run' : label[g].replace(/s$/, ''))
      points.push({ tone: 'warn', text: `Your heart worked harder for the pace than usual: ${vs}. That's ${pct(change)} less distance per heartbeat.` })
    } else if (change >= EFFORT_CHANGE) {
      headline = 'Easier on your heart than usual'
      points.push({ tone: 'good', text: `More distance per heartbeat than usual: ${vs}. That's ${pct(change)} more per beat.` })
      questions.push(EASIER)
    } else {
      headline = 'A typical ' + (g === 'easy' ? 'easy run' : label[g].replace(/s$/, '')) + ' for you'
      points.push({ tone: 'good', text: `In line with your usual effort: ${vs}.` })
    }

    // What explains it: climb, heat, walk breaks, distance.
    const c = climb(run), cs = vals(similar, climb)
    if (c != null && cs.length >= MIN_SIMILAR) {
      const usual = mean(cs)
      if (c >= HILLY_M_PER_KM && c >= usual * HILLIER) {
        points.push({ tone: 'note', text: `A hilly route: ${run.elevGainM} m of climbing, ${c.toFixed(0)} m per km against your usual ${usual.toFixed(0)}. Hills raise heart rate at the same pace.` })
        explained = true
      } else if (harder) {
        points.push({ tone: 'note', text: `Not the terrain: ${run.elevGainM} m of climbing, ${c.toFixed(0)} m per km, against your usual ${usual.toFixed(0)}.` })
      }
    }
    const ts = vals(similar, r => r.tempC)
    if (run.tempC != null && ts.length >= MIN_SIMILAR) {
      const usual = mean(ts)
      if (run.tempC - usual >= HOTTER_C) {
        points.push({ tone: 'note', text: `Warmer than usual: ${Math.round(run.tempC)} °C at the start, against ${Math.round(usual)} °C on your recent ${label[g]}.` })
        explained = true
      } else if (harder) {
        points.push({ tone: 'note', text: `Not the heat: ${Math.round(run.tempC)} °C, against ${Math.round(usual)} °C usually.` })
      }
    }
    const walked = (run.walks ?? []).filter(w => !w.stand && w.sec >= 20)
    if (walked.length) {
      const sec = walked.reduce((a, w) => a + w.sec, 0)
      points.push({ tone: 'note', text: `Your watch found ${walked.length} walk break${walked.length === 1 ? '' : 's'}, ${Math.round(sec / 60)} min in all, which slows the average pace.` })
      explained = true
    }
    const stopped = run.elapsedSec - run.movingSec
    if (stopped >= 180) {
      points.push({ tone: 'note', text: `You were stopped for ${Math.round(stopped / 60)} min in all. Pace here counts moving time only, but heart rate settles during stops and climbs again after them.` })
    }
    const usualKm = mean(similar.map(r => r.distanceKm))
    if (run.distanceKm >= usualKm * 1.4 && run.distanceKm - usualKm >= 4) {
      points.push({ tone: 'note', text: `Longer than usual: ${run.distanceKm.toFixed(1)} km against ${usualKm.toFixed(1)} km. Heart rate creeps up over a longer run.` })
      explained = true
    }
    if (harder && !explained) questions.unshift(WHY_HARDER)
  } else if (mine) {
    points.push({ tone: 'note', text: `Too few recent ${label[g]} with heart rate to compare with (${theirs.length}; at least ${MIN_SIMILAR} are needed).` })
  }

  // ---- heart-rate zones on easy runs ----
  if (g === 'easy' && run.zones?.length === 5) {
    const total = run.zones.reduce((a, b) => a + b, 0)
    const above = total ? (run.zones[2] + run.zones[3] + run.zones[4]) / total : 0
    if (above >= ABOVE_EASY) {
      points.push({ tone: 'warn', text: `${pct(above)} of the run was above zone 2. Easy runs build the most when they stay easy.` })
      if (!explained) questions.push(TOO_HARD)
    }
  }

  // ---- the laps: drift, fade, where it got hard ----
  const h = halves(run)
  if (h) {
    const drift = h.second.hr / h.first.hr - 1
    const fade = h.second.flatPace / h.first.flatPace - 1
    if (drift >= DRIFT && fade > -0.02) {
      points.push({ tone: 'warn', text: `Heart rate rose ${pct(drift)} from the first half to the second (${Math.round(h.first.hr)} to ${Math.round(h.second.hr)} bpm) at much the same pace on flat ground. That drift often comes from heat or too little to drink.` })
      questions.push(DRIFTED)
    } else if (fade >= 0.04) {
      points.push({ tone: 'note', text: `You slowed in the second half: ${paceText(h.first.flatPace)} to ${paceText(h.second.flatPace)} on flat-ground pace.` })
    } else if (fade <= -0.03) {
      points.push({ tone: 'good', text: `A strong finish: ${paceText(h.first.flatPace)} in the first half, ${paceText(h.second.flatPace)} in the second, on flat-ground pace.` })
    }
    const steep = [...(run.splits ?? [])].filter(l => (l.gainM ?? 0) >= 15).sort((a, b) => (b.gainM ?? 0) - (a.gainM ?? 0))[0]
    if (steep) {
      const n = (run.splits ?? []).indexOf(steep) + 1
      points.push({ tone: 'note', text: `The biggest climb was km ${n}: ${steep.gainM} m up${steep.hr ? `, at ${steep.hr} bpm` : ''}${steep.gapSec ? `, worth ${paceText(steep.gapSec)} on the flat` : ''}.` })
    }
  }

  // ---- the plan ----
  const day = runDateKey(run)
  const sessions = planned.filter(p => p.date === day && p.kind !== 'strength')
  const strengthOnly = planned.some(p => p.date === day && p.kind === 'strength') && !sessions.length
  if (sessions.length) {
    const p = sessions[0]
    const sameKind = groupOf(p.kind) === g
    const ratio = p.distanceKm ? run.distanceKm / p.distanceKm : 1
    if (sameKind && ratio >= 0.85 && ratio <= 1.2) {
      points.push({ tone: 'good', text: `As planned: ${p.name ?? p.kind} of ${p.distanceKm} km.` })
    } else {
      points.push({ tone: 'note', text: `The plan had ${p.name ?? `a ${p.kind} run`} of ${p.distanceKm} km; you ran ${sameKind ? '' : `a ${run.kind} run of `}${run.distanceKm.toFixed(1)} km.` })
      questions.push(OFF_PLAN)
    }
  } else if (strengthOnly && run.kind !== 'recovery') {
    points.push({ tone: 'note', text: 'The plan had a strength session that day, not a run.' })
    questions.push(OFF_PLAN)
  }

  // ---- elevation from the laps ----
  const laps = (run.splits ?? []).filter(l => l.gainM != null || l.lossM != null)
  const elevation = laps.length
    ? {
        gainM: laps.reduce((a, l) => a + (l.gainM ?? 0), 0),
        lossM: laps.reduce((a, l) => a + (l.lossM ?? 0), 0),
        laps: laps.map(l => ({ km: l.km, gainM: l.gainM ?? 0, lossM: l.lossM ?? 0, hr: l.hr, movingSec: l.movingSec, gapSec: l.gapSec })),
      }
    : null

  return { headline, points, question: questions[0] ?? null, elevation }
}

/** A lap that climbs at least HILLY_M_PER_KM metres per km. */
export const isClimb = (l: ElevationLap) => l.km > 0 && l.gainM / l.km >= HILLY_M_PER_KM

/**
 * Heart rate on the climbing laps against the rest, weighted by distance. Null unless both kinds
 * of lap have a heart rate.
 */
export function climbHeartRate(laps: ElevationLap[]): { climbKm: number; climbHr: number; otherHr: number } | null {
  const withHr = laps.filter(l => l.hr != null && l.km > 0)
  const mean = (ls: ElevationLap[]) => ls.reduce((a, l) => a + l.hr! * l.km, 0) / ls.reduce((a, l) => a + l.km, 0)
  const climbs = withHr.filter(isClimb), rest = withHr.filter(l => !isClimb(l))
  if (!climbs.length || !rest.length) return null
  return { climbKm: climbs.length, climbHr: Math.round(mean(climbs)), otherHr: Math.round(mean(rest)) }
}
