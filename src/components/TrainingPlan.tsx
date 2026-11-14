// The dashboard's training plan: a card with this week's progress and the
// next session, a dialog to set the plan up, and notices that offer to ease
// today's hard session after poor sleep or a raised resting heart rate, or to
// shorten a coming run that is now past the single-run limit.

import { useMemo, useState } from 'react'
import { CalendarRange, Footprints, Moon, RefreshCw, Trash2 } from 'lucide-react'
import { addDays, dayKey, daysBetween, fmtDate, fmtDist, fmtPace, parseDay, startOfWeek, unit } from '../lib/format'
import {
  RATING_WORDS, checkSessions, easeComing, easyPaceCheck, fatigueAdvice, isEasyKind, painAdvice, recoveryAdvice, sessionAdvice, shiftPaces, weekLoad,
  type Advice, type CheckContext,
} from '../lib/check'
import { METHOD_FILES, METHODS, findMethod, type TrainingMethod } from '../lib/method'
import {
  EVIDENCE, LIMITS, buildPlan, checkPlan, easeSession, effortWord, isHard, isNewRunner, longShareFor, overSingleRun, planFitness,
  readinessToday, sessionPhrase, shortenRun, weeklyGrowth, withPlan, type BuiltPlan, type PlanContext,
} from '../lib/plan'
import { hrZones, lastDays, sum } from '../lib/stats'
import { useStore } from '../lib/store'
import { sessionName, type Intensity, type LongRuns, type PlanSettings, type PlannedRun, type Profile, type WeekKind } from '../lib/types'
import { CheckInForm } from './CheckIn'
import { Field, Modal, Seg } from './ui'

/** "Mon" for 1. 7 January 2024 was a Sunday. */
const weekday = (d: number) => fmtDate(new Date(2024, 0, 7 + d), 'weekday')
const weekOrder = (weekStart: 0 | 1) => (weekStart === 1 ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6])

const WEEK_LABEL: Record<WeekKind, string> = {
  build: 'Building',
  hold: 'Holding steady',
  cutback: 'Lighter week',
  taper: 'Taper',
  race: 'Race week',
  recovery: 'Recovery',
}

const INTENSITY_LABEL: Record<Intensity, string> = { easy: 'Easy', balanced: 'Balanced', push: 'Push' }
const LONG_RUNS_LABEL: Record<LongRuns, string> = { shorter: 'Shorter', standard: 'Standard', longer: 'Longer' }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const andList = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '')

function usePlanContext(): PlanContext {
  const { today, runs, health, profile, races, planned } = useStore()
  return useMemo(() => ({ today, runs, health, profile, races, planned }), [today, runs, health, profile, races, planned])
}

/** "Today", "Tomorrow" or "Thursday, November 14". */
function whenText(date: string, today: Date): string {
  if (date === dayKey(today)) return 'Today'
  if (date === dayKey(addDays(today, 1))) return 'Tomorrow'
  return fmtDate(parseDay(date), 'long')
}

/** "4:15–4:30 /km, zone 4 (158–170 bpm), effort 15–17 (hard)", or whichever parts the session has. */
function targetsText(p: PlannedRun, profile: Profile): string {
  const parts: string[] = []
  if (p.paceLo && p.paceHi) parts.push(`${fmtPace(p.paceLo)}–${fmtPace(p.paceHi)} /${unit()}`)
  if (p.zone) {
    const z = profile.maxHr > profile.restingHr ? hrZones(profile)[p.zone - 1] : null
    parts.push(z ? `zone ${p.zone} (${z.lo}–${z.hi} bpm)` : `zone ${p.zone}`)
  }
  if (p.effort) parts.push(`effort ${p.effort[0]}–${p.effort[1]} (${effortWord(p.effort)})`)
  return parts.join(', ')
}

/** "easy run of 5.0 km", or "strength session". */
function sessionTitle(p: PlannedRun): string {
  return p.kind === 'strength' ? 'strength session' : `${sessionName(p).toLowerCase()} of ${fmtDist(p.distanceKm, 1)} ${unit()}`
}

/** Training days the runner already keeps, from the last 8 weeks, with sensible fallbacks. */
function defaultSettings(ctx: PlanContext): PlanSettings {
  const recent = lastDays(ctx.runs, ctx.today, 56)
  const onDay = (d: number) => recent.filter(r => parseDay(r.start).getDay() === d)
  let days = [0, 1, 2, 3, 4, 5, 6].filter(d => onDay(d).length >= 3)
  if (days.length < 2) days = [2, 4, 6, 0]
  const avgKm = (d: number) => { const rs = onDay(d); return rs.length ? sum(rs, r => r.distanceKm) / rs.length : 0 }
  const longRunDay = days.reduce((a, b) => (avgKm(b) > avgKm(a) ? b : a), days[days.length - 1])
  const next = upcomingRaces(ctx)[0]
  return { methodId: 'default', days, longRunDay, intensity: 'balanced', raceId: next?.id ?? null, weeks: 8, strength: false, injured: false }
}

const upcomingRaces = (ctx: PlanContext) =>
  ctx.races.filter(r => r.status === 'upcoming' && r.date > dayKey(ctx.today)).sort((a, b) => (a.date < b.date ? -1 : 1))

export default function TrainingPlan() {
  const { plan, planSettings, planned, today, runs, profile, update } = useStore()
  const ctx = usePlanContext()
  const [setup, setSetup] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const todayKey = dayKey(today)

  function rebuild() {
    if (!planSettings) { setSetup(true); return }
    const method = findMethod(planSettings.methodId)
    const built = buildPlan(planSettings, method, ctx)
    const problems = checkPlan(built, planSettings, method, ctx)
    if (problems.length) { setStatus(`The plan wasn't rebuilt because it would break a safety limit: ${problems[0]}`); return }
    update({ planned: withPlan(planned, built, today), plan: built.summary })
    setStatus(`Rebuilt from your latest runs, sleep and heart rate, with ${plural(built.runs.length, 'session')} from today on.`)
  }

  function remove() {
    if (!window.confirm('Remove the training plan? Its sessions from today on leave the calendar. Runs you planned yourself stay.')) return
    update({ planned: withPlan(planned, null, today), plan: undefined })
    setStatus(null)
  }

  const dialog = setup && <PlanSetup onClose={() => setSetup(false)} onSaved={setStatus} />

  if (!plan) {
    return (
      <section className="card plan">
        <div className="row">
          <span className="card-icon"><CalendarRange size={16} aria-hidden="true" /></span>
          <h2 className="card-title">Training plan</h2>
        </div>
        <p className="plan-sub">A week-by-week plan around the days you can run, built from your pace, heart rate, sleep and VO₂ max.</p>
        <div className="plan-actions row wrap">
          <button className="btn primary" onClick={() => setSetup(true)}><CalendarRange size={17} />Set up a plan</button>
        </div>
        {status && <p className="plan-status" role="status">{status}</p>}
        {dialog}
      </section>
    )
  }

  const weekIdx = plan.weeks.findIndex(w => w.start <= todayKey && todayKey <= dayKey(addDays(parseDay(w.start), 6)))
  const week = weekIdx >= 0 ? plan.weeks[weekIdx] : null
  const finished = todayKey > plan.end

  // This week's distance and the next run have their own cards at the top of the dashboard.
  return (
    <section className="card plan">
      <div className="between">
        <div className="row">
          <span className="card-icon"><CalendarRange size={16} aria-hidden="true" /></span>
          <h2 className="card-title">Training plan</h2>
        </div>
        <button className="btn small" onClick={() => setSetup(true)}>Change plan</button>
      </div>
      <p className="plan-sub">
        {plan.methodName}{plan.raceName ? `, building to ${plan.raceName}` : ''}
        {plan.onTheWay?.length ? `, with ${andList(plan.onTheWay.map(r => r.name))} on the way` : ''}
        {!finished && week ? `. Week ${weekIdx + 1} of ${plan.weeks.length}: ${WEEK_LABEL[week.kind].toLowerCase()}.` : ''}
      </p>

      {finished && (
        <div className="plan-week">
          <b>This plan ended on {fmtDate(parseDay(plan.end), 'long')}.</b>
          <p className="soft">Set up a new one to keep going.</p>
        </div>
      )}

      <PlanChecks planId={plan.id} methodId={plan.methodId} onStatus={setStatus} />

      <Notes notes={plan.notes} />

      <div className="plan-actions row wrap">
        <button className="btn small" onClick={rebuild}><RefreshCw size={15} />Rebuild from today</button>
        <button className="btn small danger" onClick={remove}><Trash2 size={15} />Remove plan</button>
      </div>
      {status && <p className="plan-status" role="status">{status}</p>}
      {dialog}
    </section>
  )
}

function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return null
  return (
    <details className="plan-notes">
      <summary>What the plan is based on</summary>
      <ul>{notes.map(n => <li key={n}>{n}</li>)}</ul>
    </details>
  )
}

/** The last finished session against its targets, the easy-pace check, and any signs of fatigue. */
function PlanChecks({ planId, methodId, onStatus }: { planId: string; methodId: string; onStatus: (message: string) => void }) {
  const { planned, runs, health, profile, today, sessionRating, checkDismissed, checkIns, races, update } = useStore()
  const method = findMethod(methodId)
  const rating = useMemo(() => sessionRating ?? {}, [sessionRating])
  const c: CheckContext = useMemo(
    () => ({ planId, planned, runs, health, profile, today, method, rating, checkIns, races }),
    [planId, planned, runs, health, profile, today, method, rating, checkIns, races],
  )
  const checks = useMemo(() => checkSessions(c), [c])
  const session = useMemo(() => sessionAdvice(checks, c), [checks, c])
  const easy = useMemo(() => easyPaceCheck(c), [c])
  const fatigue = useMemo(() => fatigueAdvice(c), [c])
  const pain = useMemo(() => painAdvice(c), [c])
  const recovery = useMemo(() => recoveryAdvice(c), [c])
  const last = session ? checks[0] : null
  const setAside = new Set(checkDismissed ?? [])
  const weekStart = startOfWeek(today, profile.weekStart)
  const thisWeek = weekLoad(runs, rating, weekStart)
  const lastWeek = weekLoad(runs, rating, addDays(weekStart, -7))
  // Changes start tomorrow once you've run today.
  const from = runs.some(r => r.start.startsWith(dayKey(today))) ? addDays(today, 1) : today

  const remember = (a: Advice) => [...(checkDismissed ?? []), a.key].slice(-40)

  function apply(a: Advice) {
    const act = a.action
    if (!act) return
    if (act.kind === 'slowHard') {
      update({ planned: shiftPaces(planned, planId, from, act.sec, p => isHard(p.kind), `Slowed by ${act.sec} s/km after two hard sessions in a row were too hard.`), checkDismissed: remember(a) })
      onStatus(`Your coming hard sessions are ${act.sec} s/km slower.`)
    } else if (act.kind === 'easyPace') {
      const word = act.sec < 0 ? 'faster' : 'slower'
      update({ planned: shiftPaces(planned, planId, from, act.sec, p => isEasyKind(p.kind), `Easy range moved ${Math.abs(act.sec)} s/km ${word} to match your pace at an easy heart rate.`), checkDismissed: remember(a) })
      onStatus(`Your coming easy and long runs are ${Math.abs(act.sec)} s/km ${word}. Heart rate still comes first.`)
    } else {
      const reason = a.key.startsWith('fatigue') ? 'of signs of fatigue this past week'
        : a.key.startsWith('pain') ? 'you logged pain or a niggle after a run'
        : a.key.startsWith('recovery') ? 'you may still be recovering from your race'
        : 'your last hard session was cut short and rated harder than planned'
      update({ planned: easeComing(planned, planId, from, act.days, method, planFitness(runs, today), reason), checkDismissed: remember(a) })
      onStatus(`Hard sessions and long runs in the next ${act.days} days are now shorter easy runs.`)
    }
  }
  const keep = (a: Advice) => update({ checkDismissed: remember(a) })
  const box = (a: Advice) => (setAside.has(a.key) ? null : <AdviceBox advice={a} onApply={apply} onKeep={keep} />)

  return (
    <>
      {pain && !setAside.has(pain.key) && <div className="plan-check">{box(pain)}</div>}
      {recovery && !setAside.has(recovery.key) && <div className="plan-check">{box(recovery)}</div>}
      {fatigue && !setAside.has(fatigue.key) && <div className="plan-check">{box(fatigue)}</div>}
      {last && session && (
        <div className="plan-check last lime">
          <div className="between wrap">
            <b>Last session</b>
            <span className="muted">{whenDone(last.planned.date, today)}</span>
          </div>
          <p className="soft">
            {sessionName(last.planned)} of {fmtDist(last.planned.distanceKm, 1)} {unit()} planned. You ran{' '}
            <span className="num">{fmtDist(last.run.distanceKm, 1)} {unit()} at {fmtPace(last.paceSec)} /{unit()}</span>
            {last.hr ? <>, heart rate <span className="num">{last.hr}</span> average</> : null}
            {last.run.tempC != null ? <>, <span className="num">{Math.round(last.run.tempC)}</span> °C</> : null}.
          </p>
          <div className="plan-rate">
            <span id={`rate-${last.run.id}`}>How hard was the whole session, from 0 (rest) to 10 (maximal)?</span>
            <div className="seg small rating" role="group" aria-labelledby={`rate-${last.run.id}`}>
              {RATING_WORDS.map((word, n) => (
                <button type="button" key={n} aria-pressed={last.rating === n} aria-label={`${n}, ${word}`} title={word}
                  onClick={() => update({ sessionRating: { ...rating, [last.run.id]: n } })}>
                  {n}
                </button>
              ))}
            </div>
            <small className="muted">
              {last.rating != null && <>{capital(RATING_WORDS[last.rating])}. </>}
              {last.expected && <>Planned: {last.expected[0]}–{last.expected[1]}. </>}
              {last.load != null && <>Load: <span className="num">{last.rating} × {Math.round(last.run.movingSec / 60)} min = {last.load}</span>.</>}
            </small>
          </div>
          <CheckInForm run={last.run} />
          {box(session)}
        </div>
      )}
      {(thisWeek.rated > 0 || lastWeek.rated > 0) && (
        <p className="plan-load muted">
          Training load: <span className="num">{thisWeek.load}</span> this week ({thisWeek.rated} of {plural(thisWeek.runs, 'run')} rated)
          {lastWeek.rated > 0 && <>, <span className="num">{lastWeek.load}</span> last week ({lastWeek.rated} of {plural(lastWeek.runs, 'run')} rated)</>}.
          Each rated run adds its rating times its minutes ({EVIDENCE.load}).
        </p>
      )}
      {easy && !setAside.has(easy.advice.key) && <div className="plan-check">{box(easy.advice)}</div>}
    </>
  )
}

/** "Today", "Yesterday" or "Tuesday, November 17". */
function whenDone(date: string, today: Date): string {
  const days = daysBetween(parseDay(date), today)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : fmtDate(parseDay(date), 'long')
}

function AdviceBox({ advice, onApply, onKeep }: { advice: Advice; onApply: (a: Advice) => void; onKeep: (a: Advice) => void }) {
  return (
    <div className={`plan-advice ${advice.level}`}>
      <strong>{advice.title}</strong>
      <p>{advice.text}</p>
      {advice.action && (
        <div className="row wrap">
          <button className="btn small primary" onClick={() => onApply(advice)}>{advice.action.label}</button>
          <button className="btn small" onClick={() => onKeep(advice)}>Keep the plan</button>
        </div>
      )}
    </div>
  )
}

function PlanSetup({ onClose, onSaved }: { onClose: () => void; onSaved: (message: string) => void }) {
  const { today, profile, planned, plan, planSettings, update } = useStore()
  const ctx = usePlanContext()
  const races = upcomingRaces(ctx)
  const order = weekOrder(profile.weekStart)

  const [s, setS] = useState<PlanSettings>(() => {
    const start = planSettings ?? defaultSettings(ctx)
    return {
      ...start,
      methodId: findMethod(start.methodId).id,
      raceId: races.some(r => r.id === start.raceId) ? start.raceId : null,
    }
  })
  const [error, setError] = useState('')
  const set = (patch: Partial<PlanSettings>) => { setError(''); setS(v => ({ ...v, ...patch })) }

  const method = findMethod(s.methodId)
  const newRunner = isNewRunner(ctx.runs, ctx.today)
  const built = useMemo(() => (s.days.length ? buildPlan(s, method, ctx) : null), [s, method, ctx])
  const problems = useMemo(() => (built ? checkPlan(built, s, method, ctx) : []), [built, s, method, ctx])
  const broken = METHOD_FILES.filter(f => f.error)
  const chosenDays = order.filter(d => s.days.includes(d))

  function toggleDay(d: number) {
    const days = s.days.includes(d) ? s.days.filter(x => x !== d) : [...s.days, d]
    const inOrder = order.filter(x => days.includes(x))
    set({ days, longRunDay: days.includes(s.longRunDay) ? s.longRunDay : inOrder[inOrder.length - 1] ?? s.longRunDay })
  }

  function save() {
    if (!built) { setError('Pick at least one training day.'); return }
    if (problems.length) { setError(`This plan would break a safety limit, so it wasn't added: ${problems[0]}`); return }
    update({ planned: withPlan(planned, built, today), planSettings: s, plan: built.summary })
    onSaved(`Added ${plural(built.runs.length, 'session')} to your calendar.`)
    onClose()
  }

  return (
    <Modal title={plan ? 'Change your training plan' : 'Set up a training plan'} submitLabel={plan ? 'Replace the plan' : 'Add to calendar'} onClose={onClose} onSubmit={save}>
      <Field label="Method" hint={methodHint(method)}>
        <select className="select" value={method.id} onChange={e => set({ methodId: e.target.value })} data-autofocus>
          {METHODS.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </Field>
      {broken.length > 0 && (
        <p className="error">{broken.map(f => `${f.file} can't be used: ${f.error}`).join(' ')}</p>
      )}

      <div className="field">
        <span id="plan-days-label">Training days</span>
        <div className="seg days" role="group" aria-labelledby="plan-days-label">
          {order.map(d => (
            <button type="button" key={d} aria-pressed={s.days.includes(d)} onClick={() => toggleDay(d)}>{weekday(d)}</button>
          ))}
        </div>
        <small>{s.days.length ? daysHint(s.days.length, built?.summary.baseKm ?? 0) : 'Pick at least one day.'}</small>
      </div>

      {chosenDays.length > 1 && (
        <Seg label="Long run day" value={s.longRunDay} options={chosenDays.map(d => ({ value: d, label: weekday(d) }))} onChange={longRunDay => set({ longRunDay })} />
      )}

      <Seg<Intensity>
        label="Intensity"
        value={s.intensity}
        options={(['easy', 'balanced', 'push'] as Intensity[]).map(v => ({ value: v, label: INTENSITY_LABEL[v] }))}
        onChange={intensity => set({ intensity })}
        hint={intensityHint(method, s.intensity, newRunner, !!s.injured)}
      />

      {s.days.length >= 3 && (
        <Seg<LongRuns>
          label="Long runs"
          value={s.longRuns ?? 'standard'}
          options={(['shorter', 'standard', 'longer'] as LongRuns[]).map(v => ({ value: v, label: LONG_RUNS_LABEL[v] }))}
          onChange={longRuns => set({ longRuns })}
          hint={longRunsHint(s.days.length, s.longRuns ?? 'standard', built)}
        />
      )}

      <Seg<boolean>
        label="Running injury in the last 12 months"
        value={!!s.injured}
        options={[{ value: false, label: 'No' }, { value: true, label: 'Yes' }]}
        onChange={injured => set({ injured })}
        hint={s.injured
          ? `A previous injury is one of the risk factors for a new one (${EVIDENCE.injury}), so the plan builds as gently as it does for new runners.`
          : 'Any injury from running that stopped you or made you cut back.'}
      />

      <Seg<boolean>
        label="Strength training"
        value={!!s.strength}
        options={[{ value: false, label: 'None' }, { value: true, label: 'Twice a week' }]}
        onChange={strength => set({ strength })}
        hint={s.strength
          ? 'Heavy lifts and jumps, on training days without a long run. In the studies, running became more economical after 10 weeks or more.'
          : 'Heavy lifts and jumps can make running more economical. Add them on two training days a week.'}
      />

      <div className="form-2">
        <Field label="Build up to">
          <select className="select" value={s.raceId ?? ''} onChange={e => set({ raceId: e.target.value || null })}>
            <option value="">No race</option>
            {races.map(r => <option key={r.id} value={r.id}>{r.name}, {fmtDate(parseDay(r.date))}</option>)}
          </select>
        </Field>
        {!s.raceId && (
          <Seg label="Weeks" value={s.weeks} options={[4, 8, 12, 16].map(n => ({ value: n, label: String(n) }))} onChange={weeks => set({ weeks })} />
        )}
      </div>

      {built && <Preview built={built} />}
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  )
}

/** What a number of training days allows: weekly distance grows to LIMITS.kmPerDay a day, or your current average if more. */
function daysHint(n: number, baseKm: number): string {
  const most = Math.max(LIMITS.kmPerDay * n, baseKm)
  return `${plural(n, 'day')} a week: weekly distance can build to about ${fmtDist(most, 0)} ${unit()}.${n < 7 ? ' More days let it grow further and keep your long run a smaller share of the week.' : ''}`
}

/** What the long-run choice means: its share of the week, and the longest long run it gives. */
function longRunsHint(days: number, choice: LongRuns, built: BuiltPlan | null): string {
  const share = Math.round(longShareFor(days, choice) * 100)
  const longest = built ? Math.max(0, ...built.runs.filter(p => p.kind === 'long').map(p => p.distanceKm)) : 0
  const what = {
    shorter: 'Spreads the week more evenly, so the long run grows later.',
    standard: 'The usual balance.',
    longer: 'Lets the long run grow sooner, with more of the week on that one run.',
  }[choice]
  return `At most ${share}% of the week and 3 hours. ${what}${longest ? ` Longest long run in this plan: ${fmtDist(longest, 1)} ${unit()}.` : ''}`
}

function methodHint(method: TrainingMethod): string {
  if (!method.source) return method.summary
  const { title, authors, year } = method.source
  return `${method.summary} From "${title}" by ${authors} (${year}).`
}

function intensityHint(method: TrainingMethod, intensity: Intensity, newRunner: boolean, injured: boolean): string {
  const gentle = newRunner || injured
  const hard = method.hard.length ? Math.min(method.hardPerWeek[intensity], gentle ? 1 : LIMITS.hardPerWeek) : 0
  const growth = Math.round(weeklyGrowth(method, gentle ? 'easy' : intensity) * 100)
  const base = `${hard ? plural(hard, 'hard session') : 'No hard sessions'} a week, and weekly distance grows about ${growth}% a week.`
  if (newRunner) return `${base} Kept gentle while you're new to running.`
  return injured ? `${base} Kept gentle after your injury.` : base
}

/** What the plan would look like: its size, the next week of sessions, and what it took into account. */
function Preview({ built }: { built: BuiltPlan }) {
  const { today, profile } = useStore()
  const { summary, runs } = built
  const peak = Math.max(...summary.weeks.map(w => w.targetKm))
  const weekOut = dayKey(addDays(today, 6))
  const soon = runs.filter(p => p.date <= weekOut)
  const shown = soon.length ? soon : runs.slice(0, 4)
  return (
    <div className="plan-preview" aria-live="polite">
      <p>
        <b>{plural(summary.weeks.length, 'week')}, {plural(runs.length, 'session')}.</b>{' '}
        Weekly distance goes from {fmtDist(summary.weeks[0]?.targetKm ?? 0, 1)} to at most {fmtDist(peak, 1)} {unit()}
        {summary.raceName ? `, ending with ${summary.raceName}.` : '.'}
      </p>
      {shown.length > 0 ? (
        <ul className="plan-sessions">
          {shown.map(p => (
            <li key={p.id}>
              <span>{fmtDate(parseDay(p.date), 'weekday')} {parseDay(p.date).getDate()}</span>
              <b>{p.kind === 'strength' ? 'Strength session' : `${sessionName(p)}, ${fmtDist(p.distanceKm, 1)} ${unit()}`}</b>
              {targetsText(p, profile) && <small className="num">{targetsText(p, profile)}</small>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No sessions fit yet. Pick more training days or a longer plan.</p>
      )}
      <Notes notes={summary.notes} />
    </div>
  )
}

/** Offers to ease today's hard or long session after poor sleep or a raised resting heart rate. */
export function ReadinessNotice() {
  const { plan, planned, health, today, runs, update, readinessDismissed } = useStore()
  const key = dayKey(today)
  if (!plan || readinessDismissed === key || runs.some(r => r.start.startsWith(key))) return null
  const session = planned.find(p => p.planId === plan.id && p.date === key && (isHard(p.kind) || p.kind === 'long'))
  if (!session) return null
  const method = findMethod(plan.methodId)
  const ready = readinessToday(health, today, method)
  if (!ready) return null
  const reason = andList(ready.reasons)
  const eased = easeSession(session, method, planFitness(runs, today), reason)

  return (
    <div className="banner warn">
      <Moon size={22} aria-hidden="true" />
      <div className="grow">
        <strong>Take today easier?</strong>
        <p>
          {capital(reason)}. Your plan has {sessionPhrase(session.kind)} today. An easy {fmtDist(eased.distanceKm, 1)} {unit()} run
          instead gives your body time to recover.
        </p>
      </div>
      <div className="row wrap">
        <button className="btn" onClick={() => update({ readinessDismissed: key })}>Keep the plan</button>
        <button className="btn primary" onClick={() => update({ planned: planned.map(p => (p.id === session.id ? eased : p)) })}>Make it easy</button>
      </div>
    </div>
  )
}

/**
 * Offers to shorten a run in the coming week that is now more than 10% past your
 * longest run in the 30 days before it, for example after a missed long run.
 */
export function SingleRunNotice() {
  const { plan, planned, runs, today, update, singleRunDismissed } = useStore()
  if (!plan) return null
  const over = overSingleRun(planned, plan.id, runs, today)
  if (!over || over.run.id === singleRunDismissed) return null
  const { run, capKm, longestKm } = over
  const when = whenText(run.date, today)
  const whenWords = when === 'Today' || when === 'Tomorrow' ? when.toLowerCase() : `on ${when}`
  const km = (n: number) => `${fmtDist(n, 1)} ${unit()}`

  return (
    <div className="banner warn">
      <Footprints size={22} aria-hidden="true" />
      <div className="grow">
        <strong>Shorten your {sessionName(run).toLowerCase()} {whenWords}?</strong>
        <p>
          {longestKm
            ? `At ${km(run.distanceKm)}, it's more than ${LIMITS.singleRun * 100}% longer than your longest run in the last ${LIMITS.singleRunDays} days (${km(longestKm)}).`
            : `At ${km(run.distanceKm)}, it's longer than the plan allows after ${LIMITS.singleRunDays} days without a run.`}
          {' '}{EVIDENCE.singleRun} found overuse injuries rose past that point.
        </p>
      </div>
      <div className="row wrap">
        <button className="btn" onClick={() => update({ singleRunDismissed: run.id })}>Keep {km(run.distanceKm)}</button>
        <button className="btn primary" onClick={() => update({ planned: planned.map(p => (p.id === run.id ? shortenRun(p, capKm) : p)) })}>Shorten to {km(capKm)}</button>
      </div>
    </div>
  )
}
