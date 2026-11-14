// Training methods: the rules a training plan follows.
//
// Each method is either the built-in default or a JSON file in /methods,
// written from a study paper (the paper itself stays in /papers, which is
// gitignored). A method file has exactly the shape of TrainingMethod below.
// Its rules are paraphrased, never copied, and each one says which page of
// the paper it comes from. The plan engine (plan.ts) applies a method to the
// runner's own data, inside safety limits no method can change.

import type { Intensity } from './types'

export interface MethodSession {
  /** What the session is called in the plan, e.g. "Threshold run". */
  name: string
  /** Target pace as fractions of VDOT, slowest first, e.g. [0.83, 0.88]. */
  vdotPct: [number, number]
  /** Heart-rate zone to stay in, 1 to 5 (the app's heart-rate reserve zones). */
  zone: number
  /** How to run it, in a sentence, e.g. "Warm up, 20 min at the target pace, cool down." */
  detail: string
  /** Where in the paper this comes from, e.g. "p. 4". */
  source?: string
}

export interface HardSession extends MethodSession {
  kind: 'tempo' | 'intervals'
  /** Share of the week's distance for one such session, warm-up and cool-down included. */
  share: number
  /**
   * Share of the session run at the target pace; the rest is warm-up, cool-down
   * and jogs between repeats. Only this part counts as hard. Defaults to 0.5.
   */
  workShare?: number
  /**
   * For a session of repeats: the shortest and longest repeat in minutes, and the minutes of
   * jogging between. The plan then writes the session out itself, with as many repeats as fit
   * its time at the target pace, e.g. "4 × 8 minutes".
   */
  repeats?: { minutes: [number, number]; jog: number }
}

export const workShare = (s: HardSession) => s.workShare ?? 0.5

export interface LongSession extends MethodSession {
  /**
   * Share of the week's distance the long run aims for. The plan starts from the
   * runner's own long runs and never makes one more than 10% longer than their
   * longest run in the 30 days before it.
   */
  share: number
  /** The longest it gets, in km. */
  maxKm: number
}

export interface TrainingMethod {
  /** Lowercase letters, digits and hyphens, e.g. "seiler-2010". */
  id: string
  name: string
  /** Two or three sentences on what the method is. */
  summary: string
  /** The paper the method comes from; null for the built-in one. */
  source: { title: string; authors: string; year: number; file?: string } | null
  /** Share of the week's distance run easy (easy and long runs), e.g. 0.8. */
  easyShare: number
  /** Hard sessions a week at each intensity level, 0 to 3. */
  hardPerWeek: Record<Intensity, number>
  easy: MethodSession
  long: LongSession
  /** Hard sessions, used in turn. */
  hard: HardSession[]
  build: {
    /** How much weekly distance grows a week at the Push level, e.g. 0.08. The plan caps it at 0.1. */
    weeklyPct: number
    /** Every nth week is a lighter one; 0 for none. */
    cutbackEvery: number
    /** How much lighter that week is, e.g. 0.2 for 20% less. */
    cutbackPct: number
    source?: string
  }
  taper: {
    /** Share of the peak weekly distance kept in each of the last weeks before a race, race week last. */
    keep: number[]
    source?: string
  }
  readiness: {
    /** A sleep score under this eases that day's hard session. */
    sleepBelow: number
    /** A resting heart rate this many bpm above the runner's usual eases that day's hard session. */
    restingHrAbove: number
    source?: string
  }
  /** Where the method may not fit this runner, e.g. "The study followed elite runners for 9 weeks." */
  notes: string[]
}

export const DEFAULT_METHOD: TrainingMethod = {
  id: 'default',
  name: 'Runnering default',
  summary:
    'A built-in starting point, not taken from a single paper. About 80% of your distance is easy, with one or two harder sessions a week, chosen to suit your race. Distance builds gently with a lighter week every fourth week, and there is a two-week taper before a race.',
  source: null,
  easyShare: 0.8,
  hardPerWeek: { easy: 0, balanced: 1, push: 2 },
  easy: { name: 'Easy run', vdotPct: [0.62, 0.7], zone: 2, detail: 'Relaxed, at a pace you could chat at.' },
  long: {
    name: 'Long run', vdotPct: [0.62, 0.7], zone: 2, share: 0.28, maxKm: 32,
    detail: 'Easy and steady the whole way.',
  },
  hard: [
    {
      kind: 'tempo', name: 'Threshold run', vdotPct: [0.83, 0.88], zone: 4, share: 0.16, workShare: 0.45,
      detail: 'Easy warm-up, then one steady stretch at the target pace, then an easy cool-down.',
    },
    // Longer repeats at about 10 km race pace: in Seiler et al. 2013, 4 × 8 minutes improved fitness
    // more than 4 × 4 minutes at a higher pace or 4 × 16 minutes at a lower one.
    {
      kind: 'intervals', name: 'Intervals', vdotPct: [0.9, 0.94], zone: 4, share: 0.18, workShare: 0.55,
      repeats: { minutes: [3, 8], jog: 2 },
      detail: 'Easy warm-up, then repeats of up to 8 minutes at the target pace with 2 minutes of jogging between, then an easy cool-down.',
    },
  ],
  build: { weeklyPct: 0.08, cutbackEvery: 4, cutbackPct: 0.2 },
  // 35% and then 55% less: 45% on average, inside the 41–60% that worked best in Bosquet et al. 2007.
  taper: { keep: [0.65, 0.45] },
  readiness: { sleepBelow: 60, restingHrAbove: 5 },
  notes: [],
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Checks a method file. Returns the method, or what is wrong with it in plain words. */
export function validateMethod(raw: unknown): { method: TrainingMethod } | { error: string } {
  if (!isObj(raw)) return { error: 'The file is not a JSON object.' }
  const problems: string[] = []
  const text = (v: unknown, at: string) => {
    if (typeof v !== 'string' || !v.trim()) problems.push(`${at} should be text`)
  }
  const optText = (v: unknown, at: string) => {
    if (v !== undefined && typeof v !== 'string') problems.push(`${at} should be text`)
  }
  const num = (v: unknown, at: string, lo: number, hi: number, whole = false) => {
    if (typeof v !== 'number' || !(v >= lo && v <= hi) || (whole && !Number.isInteger(v))) {
      problems.push(`${at} should be a ${whole ? 'whole number' : 'number'} from ${lo} to ${hi}`)
    }
  }
  const session = (v: unknown, at: string) => {
    if (!isObj(v)) { problems.push(`${at} is missing`); return }
    text(v.name, `${at}.name`)
    text(v.detail, `${at}.detail`)
    num(v.zone, `${at}.zone`, 1, 5, true)
    optText(v.source, `${at}.source`)
    const p = v.vdotPct
    if (!Array.isArray(p) || p.length !== 2 || p.some(x => typeof x !== 'number' || x < 0.5 || x > 1.25) || p[0] > p[1]) {
      problems.push(`${at}.vdotPct should be two fractions from 0.5 to 1.25, slowest first`)
    }
  }

  text(raw.id, 'id')
  if (typeof raw.id === 'string' && !/^[a-z0-9-]+$/.test(raw.id)) problems.push('id should use only lowercase letters, digits and hyphens')
  text(raw.name, 'name')
  text(raw.summary, 'summary')
  if (raw.source !== null) {
    if (!isObj(raw.source)) problems.push('source should describe the paper, or be null')
    else {
      text(raw.source.title, 'source.title')
      text(raw.source.authors, 'source.authors')
      num(raw.source.year, 'source.year', 1900, 2100, true)
      optText(raw.source.file, 'source.file')
    }
  }
  num(raw.easyShare, 'easyShare', 0.5, 0.95)
  const per = isObj(raw.hardPerWeek) ? raw.hardPerWeek : {}
  for (const k of ['easy', 'balanced', 'push']) num(per[k], `hardPerWeek.${k}`, 0, 3, true)
  session(raw.easy, 'easy')
  session(raw.long, 'long')
  if (isObj(raw.long)) {
    num(raw.long.share, 'long.share', 0.1, 0.5)
    num(raw.long.maxKm, 'long.maxKm', 5, 60)
  }
  if (!Array.isArray(raw.hard)) problems.push('hard should be a list of sessions')
  else {
    raw.hard.forEach((s, i) => {
      session(s, `hard[${i}]`)
      if (isObj(s)) {
        if (s.kind !== 'tempo' && s.kind !== 'intervals') problems.push(`hard[${i}].kind should be "tempo" or "intervals"`)
        num(s.share, `hard[${i}].share`, 0.05, 0.4)
        if (s.workShare !== undefined) num(s.workShare, `hard[${i}].workShare`, 0.1, 1)
        if (s.repeats !== undefined) {
          const r = s.repeats
          const m = isObj(r) ? r.minutes : undefined
          if (!isObj(r) || !Array.isArray(m) || m.length !== 2 || m.some(x => typeof x !== 'number' || x < 0.5 || x > 30) || m[0] > m[1]) {
            problems.push(`hard[${i}].repeats.minutes should be the shortest and longest repeat, from 0.5 to 30 minutes`)
          } else num(r.jog, `hard[${i}].repeats.jog`, 0, 10)
        }
      }
    })
    if (!raw.hard.length && Object.values(per).some(n => typeof n === 'number' && n > 0)) {
      problems.push('hard needs at least one session when hardPerWeek asks for some')
    }
  }
  if (!isObj(raw.build)) problems.push('build is missing')
  else {
    num(raw.build.weeklyPct, 'build.weeklyPct', 0, 0.2)
    num(raw.build.cutbackEvery, 'build.cutbackEvery', 0, 8, true)
    num(raw.build.cutbackPct, 'build.cutbackPct', 0, 0.5)
    optText(raw.build.source, 'build.source')
  }
  if (!isObj(raw.taper) || !Array.isArray(raw.taper.keep) || raw.taper.keep.length > 4
    || raw.taper.keep.some(x => typeof x !== 'number' || x < 0.2 || x > 1)) {
    problems.push('taper.keep should be up to 4 fractions from 0.2 to 1')
  } else optText(raw.taper.source, 'taper.source')
  if (!isObj(raw.readiness)) problems.push('readiness is missing')
  else {
    num(raw.readiness.sleepBelow, 'readiness.sleepBelow', 0, 100)
    num(raw.readiness.restingHrAbove, 'readiness.restingHrAbove', 1, 20)
    optText(raw.readiness.source, 'readiness.source')
  }
  if (!Array.isArray(raw.notes) || raw.notes.some(n => typeof n !== 'string')) problems.push('notes should be a list of text')

  if (problems.length) {
    const more = problems.length > 3 ? `, and ${problems.length - 3} more` : ''
    return { error: `${problems.slice(0, 3).join('; ')}${more}.` }
  }
  return { method: raw as unknown as TrainingMethod }
}

export interface MethodFile {
  file: string
  method?: TrainingMethod
  error?: string
}

const files = import.meta.glob('/methods/*.json', { eager: true, import: 'default' })

/** Every file in /methods, each with its method or what is wrong with it. */
export const METHOD_FILES: MethodFile[] = (() => {
  const seen = new Set([DEFAULT_METHOD.id])
  return Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, raw]) => {
      const file = path.replace(/^\/methods\//, '')
      const check = validateMethod(raw)
      if ('error' in check) return { file, error: check.error }
      if (seen.has(check.method.id)) return { file, error: `Its id "${check.method.id}" is already used by another method.` }
      seen.add(check.method.id)
      return { file, method: check.method }
    })
})()

/** The methods a plan can follow: the built-in one, then the ones from papers. */
export const METHODS: TrainingMethod[] = [DEFAULT_METHOD, ...METHOD_FILES.flatMap(f => (f.method ? [f.method] : []))]

export const findMethod = (id: string | undefined) => METHODS.find(m => m.id === id) ?? DEFAULT_METHOD

/** "Seiler" from "Seiler S", "Seiler, S." or "Stephen Seiler". */
function surname(name: string): string {
  const words = name.split(/\s+/)
  const last = words[words.length - 1] ?? ''
  return (words.length > 1 && /^[A-Z]\.?([A-Z]\.?)?$/.test(last) ? words[0] : last).replace(/,$/, '')
}

/** "Seiler et al. 2010, p. 4" or "Stöggl & Sperlich 2014" for a paper, or "the built-in method". */
export function citation(method: TrainingMethod, page?: string): string {
  if (!method.source) return 'the built-in method'
  const names = method.source.authors.split(/;|,(?!\s*[A-Z]\.?\s*(?:,|;|$))| and | & /).map(s => s.trim()).filter(Boolean)
  const who = names.length === 2 ? `${surname(names[0])} & ${surname(names[1])}` : `${surname(names[0] ?? '')}${names.length > 2 ? ' et al.' : ''}`
  return `${who} ${method.source.year}${page ? `, ${page}` : ''}`
}
