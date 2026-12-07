// Two runs side by side: every number both runs have, in one table, and a short analysis of what
// changed between them and what explains it (climb, heat, distance, stops, how you felt). The runs
// are always shown oldest first, so "the later run" reads as progress. As with a single run's
// analysis, every sentence comes from a number on the page: nothing is guessed.

import { fmtDate, fmtDist, fmtDuration, fmtPace, fmtSpan, unit } from './format'
import { type Point, groupOf, halves } from './runAnalysis'
import { ZONE_NAMES } from './stats'
import {
  EFFECT_LABEL, KIND_LABEL, PAIN_WORDS, SORENESS_WORDS, TIREDNESS_WORDS,
  type CheckIn, type EffortKey, type Run, type RunNote,
} from './types'

/** Distance per heartbeat this much apart counts as a real difference. */
const EFFORT_CHANGE = 0.03
/** Climb per km this far apart counts as one route being hillier. */
const HILLIER_M_PER_KM = 4
const WARMER_C = 3
const CADENCE_SPM = 3
const GCT_MS = 10
/** Share of the run above zone 2 this many points apart. */
const ZONE_SHARE = 0.15

export interface Row {
  label: string
  /** The earlier run's value, then the later one's, as shown. */
  values: [string, string]
  /** The difference, later minus earlier, in words, or null when there is nothing to subtract. */
  diff: string | null
  /** Which run did better on this measure, when one is better: 0 the earlier, 1 the later. */
  better: 0 | 1 | null
}
export interface Section { title: string; rows: Row[] }
export interface Comparison {
  /** The two runs, oldest first. */
  runs: [Run, Run]
  headline: string
  points: Point[]
  sections: Section[]
}

const pace = (r: Run) => r.movingSec / r.distanceKm
/** Metres covered per heartbeat. */
export const perBeat = (r: Run) => (r.avgHr ? 60000 / pace(r) / r.avgHr : null)
const climbPerKm = (r: Run) => (r.elevGainM != null && r.distanceKm ? r.elevGainM / r.distanceKm : null)
const stopped = (r: Run) => Math.max(0, r.elapsedSec - r.movingSec)
const walkBreaks = (r: Run) => (r.walks ?? []).filter(w => !w.stand && w.sec >= 20)
const aboveEasy = (r: Run) => {
  const total = r.zones?.reduce((a, b) => a + b, 0) ?? 0
  return r.zones && total ? (r.zones[2] + r.zones[3] + r.zones[4]) / total : null
}
/** Garmin's flat-ground pace over the laps, when the laps cover most of the run. */
export function flatPace(r: Run): number | null {
  const laps = (r.splits ?? []).filter(l => l.gapSec && l.km > 0)
  const km = laps.reduce((a, l) => a + l.km, 0)
  if (!km || km < r.distanceKm * 0.8) return null
  return laps.reduce((a, l) => a + l.gapSec! * l.km, 0) / km
}
const lossM = (r: Run) => (r.splits?.length ? r.splits.reduce((a, l) => a + (l.lossM ?? 0), 0) : null)
const drift = (r: Run) => { const h = halves(r); return h ? h.second.hr / h.first.hr - 1 : null }
const fade = (r: Run) => { const h = halves(r); return h ? h.second.flatPace / h.first.flatPace - 1 : null }

const day = (r: Run) => fmtDate(new Date(r.start), 'short')
const paceText = (sec: number) => `${fmtPace(sec)} /${unit()}`
const signedPct = (x: number) => { const n = Math.round(x * 100); return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%` }
const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`

/**
 * A row from a number on each run. `lower` says a lower value is better, `higher` that a higher one
 * is, and neither that the measure has no better side. `same` is the gap below which neither wins.
 */
function numRow(
  label: string, runs: [Run, Run], get: (r: Run) => number | null, show: (v: number) => string,
  opts: { better?: 'lower' | 'higher'; same?: number; diff?: (d: number) => string } = {},
): Row | null {
  const v = runs.map(get) as [number | null, number | null]
  if (v[0] == null && v[1] == null) return null
  const values = v.map(x => (x == null ? '–' : show(x))) as [string, string]
  if (v[0] == null || v[1] == null) return { label, values, diff: null, better: null }
  const d = v[1] - v[0]
  const same = Math.abs(d) <= (opts.same ?? 0)
  const diffText = same ? 'same' : opts.diff ? opts.diff(d) : `${d > 0 ? '+' : '−'}${show(Math.abs(d))}`
  const better = !opts.better || same ? null : (d < 0) === (opts.better === 'lower') ? 1 : 0
  return { label, values, diff: diffText, better }
}
const textRow = (label: string, runs: [Run, Run], get: (r: Run) => string | null): Row | null => {
  const v = runs.map(get)
  return v.every(x => x == null) ? null : { label, values: v.map(x => x ?? '–') as [string, string], diff: null, better: null }
}
const keep = (rows: (Row | null)[]) => rows.filter((r): r is Row => r != null)

const EFFORTS: { key: EffortKey; label: string }[] = [
  { key: '1k', label: '1 km' }, { key: '1mi', label: '1 mile' }, { key: '5k', label: '5 km' },
  { key: '10k', label: '10 km' }, { key: 'half', label: 'Half marathon' }, { key: 'full', label: 'Marathon' },
]

/** The run to compare with when only one is chosen: the latest earlier run like it, or the run before. */
export function suggestPartner(run: Run, runs: Run[]): Run | null {
  const earlier = runs.filter(r => r.id !== run.id && r.start < run.start).sort((a, b) => (a.start < b.start ? 1 : -1))
  const alike = earlier.find(r => groupOf(r.kind) === groupOf(run.kind) && r.surface === run.surface && Math.abs(r.distanceKm / run.distanceKm - 1) <= 0.25)
  return alike ?? earlier[0] ?? runs.find(r => r.id !== run.id) ?? null
}

export function compareRuns(x: Run, y: Run, notes: { checkIns?: Record<string, CheckIn>; runNotes?: Record<string, RunNote>; answers?: Record<string, Record<string, string>> } = {}): Comparison {
  const runs: [Run, Run] = x.start <= y.start ? [x, y] : [y, x]
  const [a, b] = runs
  const dayA = day(a), dayB = day(b)
  const points: Point[] = []
  const gap = Math.round((new Date(b.start.slice(0, 10)).getTime() - new Date(a.start.slice(0, 10)).getTime()) / 86400000)

  // ---- what changed ----
  const km = b.distanceKm - a.distanceKm
  const dp = pace(b) - pace(a)
  const longer = Math.abs(km) < 0.2 ? 'the same distance' : `${fmtDist(Math.abs(km), 1)} ${unit()} ${km > 0 ? 'longer' : 'shorter'}`
  const faster = Math.abs(dp) < 3 ? 'at much the same pace' : `${Math.round(Math.abs(dp))} s/km ${dp < 0 ? 'faster' : 'slower'}`
  points.push({
    tone: 'note',
    text: `The ${dayB} run came ${gap === 0 ? 'the same day as' : gap < 28 ? `${gap} day${gap === 1 ? '' : 's'} after` : `${Math.round(gap / 7)} weeks after`} the ${dayA} run. It was ${longer} and ${faster}: ${paceText(pace(b))} against ${paceText(pace(a))}.`,
  })
  const sameKind = groupOf(a.kind) === groupOf(b.kind)
  if (!sameKind) {
    points.push({ tone: 'warn', text: `These are different kinds of run (${KIND_LABEL[a.kind]} and ${KIND_LABEL[b.kind]}), so their pace and heart rate ask different things of you. Read the effort comparison as a rough guide only.` })
  }

  // ---- what could explain a difference: one list of "harder" conditions per run ----
  const harderFor: [string[], string[]] = [[], []]
  const note = (text: string, harder: 0 | 1 | null, why?: string) => {
    points.push({ tone: 'note', text })
    if (harder != null && why) harderFor[harder].push(why)
  }
  const ca = climbPerKm(a), cb = climbPerKm(b)
  if (ca != null && cb != null && Math.abs(cb - ca) >= HILLIER_M_PER_KM) {
    const h = cb > ca ? 1 : 0
    note(`The ${h ? dayB : dayA} route was hillier: ${Math.round(h ? cb : ca)} m of climb per km against ${Math.round(h ? ca : cb)} m. Hills raise heart rate at the same pace.`, h, 'hillier')
  }
  if (a.tempC != null && b.tempC != null && Math.abs(b.tempC - a.tempC) >= WARMER_C) {
    const h = b.tempC > a.tempC ? 1 : 0
    note(`The ${h ? dayB : dayA} run was warmer: ${Math.round(h ? b.tempC : a.tempC)} °C at the start against ${Math.round(h ? a.tempC : b.tempC)} °C.`, h, 'warmer')
  }
  if (Math.max(a.distanceKm, b.distanceKm) >= Math.min(a.distanceKm, b.distanceKm) * 1.4 && Math.abs(km) >= 4) {
    const h = km > 0 ? 1 : 0
    note(`The ${h ? dayB : dayA} run was much longer, and heart rate creeps up over a longer run.`, h, 'longer')
  }
  if (a.surface !== b.surface) {
    note(`One run was on a treadmill (${a.surface === 'treadmill' ? dayA : dayB}). Treadmill pace and heart rate don't match the road closely: there is no wind or route, and the belt's speed may differ from the watch's.`, null)
  }
  const wa = walkBreaks(a), wb = walkBreaks(b)
  if (wa.length !== wb.length && (wa.length || wb.length)) {
    const time = (ws: typeof wa) => fmtSpan(ws.reduce((s, w) => s + w.sec, 0))
    note(`Walk breaks: ${wa.length} on ${dayA}${wa.length ? ` (${time(wa)})` : ''}, ${wb.length} on ${dayB}${wb.length ? ` (${time(wb)})` : ''}.`, null)
  }
  if (Math.abs(stopped(b) - stopped(a)) >= 180) {
    note(`Stopped time: ${Math.round(stopped(a) / 60)} min on ${dayA}, ${Math.round(stopped(b) / 60)} min on ${dayB}. Pace counts moving time only, but heart rate settles during stops.`, null)
  }
  const ta = notes.checkIns?.[a.id]?.tiredness, tb = notes.checkIns?.[b.id]?.tiredness
  if (ta != null && tb != null && ta !== tb) {
    const h = tb > ta ? 1 : 0
    note(`You marked yourself ${TIREDNESS_WORDS[h ? tb : ta].toLowerCase()} after the ${h ? dayB : dayA} run, and ${TIREDNESS_WORDS[h ? ta : tb].toLowerCase()} after the other.`, h, 'more tired')
  }

  // ---- effort for the pace ----
  const ea = perBeat(a), eb = perBeat(b)
  let headline = `${fmtDist(a.distanceKm, 1)} and ${fmtDist(b.distanceKm, 1)} ${unit()} side by side`
  if (ea && eb) {
    const change = eb / ea - 1
    const both = `${ea.toFixed(2)} m per heartbeat on ${dayA}, ${eb.toFixed(2)} m on ${dayB}`
    if (Math.abs(change) < EFFORT_CHANGE) {
      headline = sameKind ? 'Much the same effort for the pace' : 'Two different kinds of run'
      points.splice(sameKind ? 1 : 2, 0, { tone: 'good', text: `Your heart worked about as hard for the pace on both: ${both}.` })
    } else {
      const better = change > 0 ? 1 : 0
      const worse = better ? 0 : 1
      headline = sameKind
        ? `${better ? 'More' : 'Less'} distance per heartbeat on the later run`
        : 'Two different kinds of run'
      points.splice(sameKind ? 1 : 2, 0, {
        tone: better ? 'good' : 'warn',
        text: `The ${better ? dayB : dayA} run covered ${pct(better ? eb / ea - 1 : ea / eb - 1)} more distance per heartbeat: ${both}.`,
      })
      // Does anything above explain it?
      const reasons = harderFor[worse]
      const against = harderFor[better]
      if (sameKind) {
        if (reasons.length && !against.length) {
          points.push({ tone: 'note', text: `The ${worse ? dayB : dayA} run was ${reasons.join(' and ')}, which likely explains much of the gap.` })
        } else if (!reasons.length && !against.length) {
          points.push({ tone: better ? 'good' : 'note', text: better
            ? `Nothing in the route, heat or distance explains the gap, which points to fitness: your heart is doing less work for the same running.`
            : `Nothing in the route, heat or distance explains it, so it may be sleep, stress, tired legs or the day.` })
        } else if (against.length) {
          points.push({ tone: 'good', text: `And that was despite the ${better ? dayB : dayA} run being ${against.join(' and ')}.` })
        }
      }
    }
  } else {
    points.push({ tone: 'note', text: 'One run has no heart rate, so effort for the pace can\'t be compared.' })
  }

  // ---- inside each run: drift and pacing ----
  const da = drift(a), db = drift(b), fa = fade(a), fb = fade(b)
  if (da != null && db != null && Math.abs(db - da) >= 0.03) {
    points.push({ tone: 'note', text: `Heart-rate drift from the first half to the second: ${signedPct(da)} on ${dayA}, ${signedPct(db)} on ${dayB}. Less drift means the pace stayed comfortable for longer.` })
  }
  if (fa != null && fb != null && Math.abs(fb - fa) >= 0.03) {
    const how = (f: number) => (f <= -0.02 ? `${pct(f)} faster in the second half` : f >= 0.02 ? `${pct(f)} slower in the second half` : 'even')
    points.push({ tone: 'note', text: `Pacing on flat-ground pace: ${how(fa)} on ${dayA}, ${how(fb)} on ${dayB}.` })
  }

  // ---- zones and form ----
  const za = aboveEasy(a), zb = aboveEasy(b)
  if (za != null && zb != null && Math.abs(zb - za) >= ZONE_SHARE) {
    points.push({ tone: 'note', text: `Time above zone 2: ${pct(za)} on ${dayA}, ${pct(zb)} on ${dayB}.` })
  }
  const form: string[] = []
  if (a.cadence && b.cadence && Math.abs(b.cadence - a.cadence) >= CADENCE_SPM) form.push(`cadence ${Math.round(a.cadence)} to ${Math.round(b.cadence)} steps a minute`)
  if (a.gctMs && b.gctMs && Math.abs(b.gctMs - a.gctMs) >= GCT_MS) form.push(`ground contact ${Math.round(a.gctMs)} to ${Math.round(b.gctMs)} ms`)
  if (form.length) points.push({ tone: 'note', text: `Your form changed: ${form.join(', ')}. Both move with pace, so compare them at similar paces.` })

  // ---- best efforts both runs share ----
  const shared = EFFORTS.filter(e => a.efforts[e.key] && b.efforts[e.key]).pop()
  if (shared) {
    const sa = a.efforts[shared.key]!, sb = b.efforts[shared.key]!
    points.push({ tone: sb < sa ? 'good' : 'note', text: `Fastest ${shared.label} inside each run: ${fmtDuration(sa)} on ${dayA}, ${fmtDuration(sb)} on ${dayB}.` })
  }

  // ---- the table ----
  const r = runs
  const paceDiff = (d: number) => `${Math.round(Math.abs(d))} s/km ${d < 0 ? 'faster' : 'slower'}`
  const zoneRows = ZONE_NAMES.map((name, i) => numRow(`Zone ${i + 1} ${name}`, r, run => run.zones?.[i] ?? null, fmtDuration))
  const answer = (run: Run) => {
    const n = notes.runNotes?.[run.id]
    return n ? notes.answers?.[n.question]?.[n.answer] ?? null : null
  }
  const checkWord = <K extends keyof CheckIn>(k: K, words: readonly string[]) => (run: Run) => {
    const v = notes.checkIns?.[run.id]?.[k]
    return typeof v === 'number' ? words[v] : null
  }
  const sections: Section[] = [
    { title: 'The run', rows: keep([
      textRow('Date', r, run => `${fmtDate(new Date(run.start), 'medium')}, ${fmtDate(new Date(run.start), 'time')}`),
      textRow('Kind', r, run => KIND_LABEL[run.kind]),
      textRow('Surface', r, run => (run.surface === 'treadmill' ? 'Treadmill' : 'Outdoor')),
      textRow('Place', r, run => run.place || null),
      numRow(`Distance (${unit()})`, r, run => run.distanceKm, v => fmtDist(v)),
      numRow('Moving time', r, run => run.movingSec, fmtDuration),
      numRow('Stopped', r, run => (stopped(run) >= 30 ? stopped(run) : 0), fmtDuration, { same: 29 }),
      numRow('Pace', r, pace, v => paceText(v), { better: 'lower', same: 2, diff: paceDiff }),
      numRow('Flat-ground pace', r, flatPace, v => paceText(v), { better: 'lower', same: 2, diff: paceDiff }),
      numRow('Calories', r, run => run.calories || null, v => `${Math.round(v)} kcal`, { same: 9 }),
    ]) },
    { title: 'Heart', rows: keep([
      numRow('Average heart rate', r, run => run.avgHr, v => `${Math.round(v)} bpm`, { same: 1 }),
      numRow('Distance per heartbeat', r, perBeat, v => `${v.toFixed(2)} m`, { better: 'higher', same: 0.01 }),
      numRow('Above zone 2', r, aboveEasy, v => pct(v), { same: 0.02 }),
      numRow('Drift, first half to second', r, drift, v => signedPct(v), { better: 'lower', same: 0.01, diff: d => `${d > 0 ? '+' : '−'}${Math.round(Math.abs(d) * 100)} points` }),
      ...zoneRows,
      textRow('Training effect', r, run => (run.effect ? EFFECT_LABEL[run.effect] ?? null : null)),
      numRow('VO₂ max estimate', r, run => run.vo2max, v => v.toFixed(1), { better: 'higher', same: 0.2 }),
    ]) },
    { title: 'Form', rows: keep([
      numRow('Cadence', r, run => run.cadence, v => `${Math.round(v)} spm`, { better: 'higher', same: 1 }),
      numRow('Stride length', r, run => run.strideM, v => `${v.toFixed(2)} m`, { same: 0.01 }),
      numRow('Ground contact', r, run => run.gctMs, v => `${Math.round(v)} ms`, { better: 'lower', same: 3 }),
      numRow('Vertical oscillation', r, run => run.vertOscCm, v => `${v.toFixed(1)} cm`, { better: 'lower', same: 0.2 }),
    ]) },
    { title: 'Route and conditions', rows: keep([
      numRow('Climb', r, run => run.elevGainM, v => `${Math.round(v)} m`, { same: 2 }),
      numRow('Climb per km', r, climbPerKm, v => `${v.toFixed(1)} m`, { same: 0.5 }),
      numRow('Descent', r, lossM, v => `${Math.round(v)} m`, { same: 2 }),
      numRow('Temperature', r, run => run.tempC, v => `${Math.round(v)} °C`, { same: 0 }),
      numRow('Walk breaks', r, run => (run.walks ? walkBreaks(run).length : null), v => String(v)),
    ]) },
    { title: 'How you felt', rows: keep([
      textRow('Tiredness', r, checkWord('tiredness', TIREDNESS_WORDS)),
      textRow('Soreness', r, checkWord('soreness', SORENESS_WORDS)),
      textRow('Pain', r, checkWord('pain', PAIN_WORDS)),
      textRow('Your answer', r, answer),
    ]) },
    { title: 'Fastest efforts inside the run', rows: keep(EFFORTS.map(e =>
      numRow(e.label, r, run => run.efforts[e.key] ?? null, fmtDuration, { better: 'lower', same: 1 }))) },
  ].filter(s => s.rows.length)

  return { runs, headline, points, sections }
}
