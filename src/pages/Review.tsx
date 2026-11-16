// A finished race, looked back on: the strategy you ran (pace, walk breaks, start and finish,
// hills and gels), the course, pace for each 5 km by the race's own km markers, heart rate and
// the finish, and how it went against your race strategy if you had one.

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Calendar, Clock, FileUp, Footprints, MapPin, Mountain, Route, Trash2, Zap } from 'lucide-react'
import { Profile, kmText, readCourse, useWidth } from '../components/CourseProfile'
import { Field, SyncButton } from '../components/ui'
import { fmtClock, fmtDate, fmtDist, fmtDuration, fmtPace, fmtSpan, parseDay, unit } from '../lib/format'
import { FINISH_KM, climbMismatch, officialKm, reviewRace, reviewTimeAt, type Break, type Review, type ReviewLap } from '../lib/review'
import { SCHEMES, STRATEGY_SOURCES, parseStations, planRace } from '../lib/strategy'
import { useStore } from '../lib/store'
import { distanceName, type Race, type RaceLog, type Run } from '../lib/types'

/** Differences under this many seconds count as even. */
const EVEN_SEC = 30
/** Gels hold this many grams of carbohydrate unless you say otherwise. */
const GEL_CARBS = 25

const kmList = (ns: (number | string)[]) => (ns.length > 1 ? `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}` : String(ns[0] ?? ''))
const signed = (sec: number) => `${sec < 0 ? '−' : '+'}${fmtDuration(Math.abs(Math.round(sec)))}`
const km1 = (km: number) => Number(km.toFixed(1))
/** Time into the race to the minute, as h:mm: "0:28", "1:23". */
const clock = (sec: number) => {
  const m = Math.round(sec / 60)
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
}

export default function RaceReview({ race }: { race: Race }) {
  const { runs, strategies, raceReviews, update } = useStore()
  const run = race.runId ? runs.find(r => r.id === race.runId) : undefined
  const raceKm = officialKm(race.distanceKm)
  const strategy = strategies?.[race.id]
  const target = strategy?.targetSec ?? null
  const log: RaceLog = raceReviews?.[race.id] ?? {}
  const setLog = (patch: Partial<RaceLog>) => update({ raceReviews: { ...(raceReviews ?? {}), [race.id]: { ...log, ...patch } } })
  const review = useMemo(() => {
    if (!run?.splits?.length) return null
    const plan = strategy && target ? planRace(raceKm, target, strategy) : null
    return reviewRace(run.splits, raceKm, plan?.blocks.map(b => ({ toKm: b.toKm, elapsedSec: b.elapsedSec })), { walks: run.walks, course: log.course, watchGainM: run.elevGainM })
  }, [run, raceKm, strategy, target, log.course])
  const gels = useMemo(() => (log.gels ?? []).filter(k => k > 0 && k < raceKm).sort((a, b) => a - b).map((km, i) => ({ n: i + 1, km })), [log.gels, raceKm])

  const d = parseDay(race.date)
  return (
    <>
      <a className="back-link" href="#/races"><ArrowLeft size={16} />Races</a>
      <header className="page-head" style={{ marginTop: 10 }}>
        <div>
          <h1 className="page-title">Race review</h1>
          <p className="page-sub">{race.name}</p>
          <div className="meta strategy-meta">
            <span><Calendar size={16} />{fmtDate(d, 'medium')}</span>
            {race.startTime && <span><Clock size={16} />Flag-off {fmtClock(race.startTime)}</span>}
            {race.location && <span><MapPin size={16} />{race.location}</span>}
            <span className="pill">{distanceName(race.distanceKm)}</span>
          </div>
        </div>
      </header>

      <Summary race={race} run={run} review={review} raceKm={raceKm} />

      {!run ? (
        <div className="card empty" style={{ marginTop: 22 }}>
          <strong>No run from your watch for this race</strong>
          Garmin links a race to its run when you mark the activity as a race on the day. Without one there are no kilometre splits to review.
        </div>
      ) : !review ? (
        <div className="card empty" style={{ marginTop: 22 }}>
          <strong>No kilometre splits yet</strong>
          Sync with Garmin to download this race's splits. Each race is downloaded once.
          <div style={{ marginTop: 14 }}><SyncButton label="Sync with Garmin" /></div>
        </div>
      ) : (
        <>
          <RanCard review={review} gels={gels} gelCarbs={log.gelCarbs ?? GEL_CARBS} />
          <div className="strategy-grid" style={{ marginTop: 22 }}>
            <CourseCard raceKm={raceKm} run={run} log={log} setLog={setLog} breaks={review.breaks ?? []} gels={gels} />
            <GelsCard review={review} log={log} setLog={setLog} gels={gels} />
          </div>
          <section className="card" style={{ marginTop: 22 }} aria-labelledby="laps-title">
            <h2 id="laps-title" className="card-title">Each kilometre</h2>
            <LapChart review={review} />
          </section>
          <Blocks review={review} hasPlan={!!target} target={target} gels={gels} />
          {review.breaks && review.breaks.length > 0 && <Breaks review={review} />}
          <Notes review={review} run={run} />
        </>
      )}
    </>
  )
}

/** The headline numbers: result, against the goal, pace, how far the watch made it, heart rate, temperature. */
function Summary({ race, run, review, raceKm }: { race: Race; run?: Run; review: Review | null; raceKm: number }) {
  const total = race.resultSec ?? review?.totalSec ?? run?.elapsedSec ?? null
  const long = run ? run.distanceKm / raceKm - 1 : null
  return (
    <section className="card" aria-label="Summary">
      <div className="race-facts review-facts">
        <div>
          <div className="label">Result</div>
          <div className="big num">{total ? fmtDuration(total) : '–'}</div>
          {race.goalSec && total ? <p className="num">{signed(total - race.goalSec)} against your goal of {fmtDuration(race.goalSec)}</p> : null}
        </div>
        <div>
          <div className="label">Pace</div>
          <div className="big num">{total ? `${fmtPace(total / raceKm)}` : '–'}<small> /{unit()}</small></div>
          <p>By the race distance</p>
        </div>
        {run && (
          <div>
            <div className="label">Your watch</div>
            <div className="big num">{fmtDist(run.distanceKm, 2)}<small> {unit()}</small></div>
            {long != null && Math.abs(long) >= 0.005 && <p className="num">{Math.round(long * 1000) / 10}% {long > 0 ? 'more' : 'less'} than the race distance</p>}
          </div>
        )}
        {run?.avgHr && (
          <div>
            <div className="label">Heart rate</div>
            <div className="big num">{run.avgHr}<small> bpm</small></div>
            {review?.halfHr[0] && review.halfHr[1] && <p className="num">{review.halfHr[0]} then {review.halfHr[1]} by half</p>}
          </div>
        )}
        {run?.tempC != null && (
          <div>
            <div className="label">At the start</div>
            <div className="big num">{Math.round(run.tempC)}<small> °C</small></div>
          </div>
        )}
      </div>
    </section>
  )
}

// ---- the strategy you ran ----------------------------------------------------------------

/** How you paced the race, where you walked and what you ate, as a strategy you could plan again. */
function RanCard({ review, gels, gelCarbs }: { review: Review; gels: { n: number; km: number }[]; gelCarbs: number }) {
  const breaks = review.breaks
  const ran = review.ran
  if (!breaks || !ran) {
    return (
      <div className="card empty" style={{ marginTop: 22 }}>
        <strong>The strategy you ran</strong>
        Garmin's walk breaks for this race aren't downloaded yet. Sync with Garmin to get them, then this shows how you paced it and where you walked.
        <div style={{ marginTop: 14 }}><SyncButton label="Sync with Garmin" /></div>
      </div>
    )
  }
  const mid = ran.middlePaceSec
  const startDiff = Math.round(ran.startPaceSec - mid)
  const finishDiff = Math.round(mid - ran.finishPaceSec)
  const avgBreak = breaks.length ? review.breakSec / breaks.length : 0
  const longest = breaks.reduce<Break | null>((a, b) => (!a || b.sec > a.sec ? b : a), null)
  const startKm = Math.min(5, review.raceKm / 4)
  const finishKm = Math.min(FINISH_KM, review.raceKm / 4)
  const grams = gels.length * gelCarbs
  const scheme = ran.scheme ? SCHEMES.find(s => s.id === ran.scheme) : null
  const startText = `${fmtPace(ran.startPaceSec)} /${unit()} for the first ${fmtDist(startKm, 0)} ${unit()}`

  const lines: string[] = []
  lines.push(ran.start === 'steady'
    ? `You started steady: ${startText}, ${fmtSpan(startDiff)} slower than the ${fmtPace(mid)} you held through the middle.`
    : ran.start === 'quick'
      ? `You started quick: ${startText}, ${fmtSpan(-startDiff)} faster than the ${fmtPace(mid)} you held through the middle.`
      : `You started on pace: ${startText}, close to the ${fmtPace(mid)} you held through the middle.`)
  lines.push(breaks.length
    ? `You took ${breaks.length} walk break${breaks.length === 1 ? '' : 's'}, at km ${kmList(breaks.map(b => km1(b.atKm)))}: ${fmtSpan(Math.round(avgBreak))} on average${longest && breaks.length > 1 && longest.sec > avgBreak * 1.6 ? `, the longest ${fmtSpan(Math.round(longest.sec))} at km ${km1(longest.atKm)}` : ''}. Against your running pace they cost about ${fmtSpan(Math.round(review.walked.lostSec / 5) * 5)}.`
    : 'You ran the whole way, with no walk breaks.')
  lines.push(ran.finish === 'fast'
    ? `You finished fast: ${fmtPace(ran.finishPaceSec)} /${unit()} over the last ${fmtDist(finishKm, 0)} ${unit()}, ${fmtSpan(finishDiff)} faster than the middle.`
    : ran.finish === 'faded'
      ? `You slowed at the end: ${fmtPace(ran.finishPaceSec)} /${unit()} over the last ${fmtDist(finishKm, 0)} ${unit()}, ${fmtSpan(-finishDiff)} slower than the middle.`
      : `You held your pace to the end: ${fmtPace(ran.finishPaceSec)} /${unit()} over the last ${fmtDist(finishKm, 0)} ${unit()}.`)
  lines.push(`Running pace was ${fmtPace(ran.halfPaceSec[0])} /${unit()} in the first half and ${fmtPace(ran.halfPaceSec[1])} in the second.`)
  if (ran.hills === 'effort') lines.push('On the hills, your effort stayed more even than your pace: you eased up the climbs and made it back on the descents.')
  if (ran.hills === 'pace') lines.push('On the hills, your pace stayed more even than your effort: you held the same pace up the climbs, which costs more than easing off.')
  lines.push(scheme
    ? `In the race strategy planner, this is closest to “${scheme.name}”, ${breaks.length ? `walking about ${Math.round(avgBreak / 5) * 5} s at ${breaks.length} stations` : 'running through the stations'}.`
    : 'None of the planner\'s pacing schemes starts faster than the middle of the race. For next time, a steady start keeps more for later on.')

  return (
    <section className="card strategy-result" style={{ marginTop: 22 }} aria-labelledby="ran-title">
      <h2 id="ran-title" className="card-title"><Route size={18} aria-hidden="true" />The strategy you ran</h2>
      <div className="race-facts review-facts">
        <div>
          <div className="label">Running pace</div>
          <div className="big num">{fmtPace(review.runPaceSec)}<small> /{unit()}</small></div>
          <p>Between walk breaks, by the race distance</p>
        </div>
        <div>
          <div className="label">Walk breaks</div>
          <div className="big num">{breaks.length}</div>
          <p className="num">{breaks.length ? `${fmtSpan(review.breakSec)} in all` : 'Ran the whole way'}</p>
        </div>
        <div>
          <div className="label">Finish</div>
          <div className="big num">{fmtPace(ran.finishPaceSec)}<small> /{unit()}</small></div>
          <p>Over the last {fmtDist(finishKm, 0)} {unit()}</p>
        </div>
        <div>
          <div className="label">Gels</div>
          <div className="big num">{gels.length || '–'}</div>
          <p className="num">{gels.length ? `${grams} g, ${Math.round(grams / (review.totalSec / 3600))} g an hour` : 'Add them below'}</p>
        </div>
      </div>
      <ul className="review-notes">
        {lines.map(n => <li key={n}>{n}</li>)}
      </ul>
      <p className="muted strategy-small" style={{ marginTop: 12 }}>
        Walk breaks come from Garmin's run and walk detection, joined into one when less than 45 s of running separates them. Running pace leaves them out.
        The start is the first {fmtDist(startKm, 0)} {unit()} and the finish the last {fmtDist(finishKm, 0)}. A difference from the middle of 1.5% at the start or 3% at the finish counts, which is this app's rule of thumb.
      </p>
    </section>
  )
}

// ---- the course and gels -----------------------------------------------------------------

function CourseCard({ raceKm, run, log, setLog, breaks, gels }: {
  raceKm: number; run: Run; log: RaceLog; setLog: (p: Partial<RaceLog>) => void; breaks: Break[]; gels: { n: number; km: number }[]
}) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const course = log.course
  async function load(file: File) {
    setError(null)
    try { setLog({ course: await readCourse(file, raceKm) }) } catch (e) { setError(e instanceof Error ? e.message : "This file couldn't be read.") }
  }
  const off = course ? course.measuredKm / raceKm - 1 : 0
  const watchGain = run.elevGainM
  const mismatch = climbMismatch(course, watchGain)
  return (
    <section className="card" aria-labelledby="course-title">
      <div className="between wrap">
        <h2 id="course-title" className="card-title"><Mountain size={18} aria-hidden="true" />Course</h2>
        <div className="row">
          <input ref={input} type="file" accept=".gpx,application/gpx+xml" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }} />
          <button className="btn small" onClick={() => input.current?.click()}><FileUp size={15} />{course ? 'Replace GPX' : 'Import GPX'}</button>
          {course && <button className="btn small danger" aria-label="Remove the course" onClick={() => setLog({ course: null })}><Trash2 size={15} /></button>}
        </div>
      </div>
      {error && <p className="strategy-error" role="alert">{error}</p>}
      {course ? (
        <>
          <p className="muted strategy-file">
            {course.name ? `${course.name}, from ` : 'From '}{course.fileName}.{' '}
            {Math.abs(off) >= 0.005
              ? `The file measures ${fmtDist(course.measuredKm, 2)} ${unit()}, so distances are scaled to the race's ${fmtDist(raceKm, 1)} ${unit()}.`
              : `It measures ${fmtDist(course.measuredKm, 2)} ${unit()}, the race distance.`}
          </p>
          <div className="race-facts strategy-facts">
            <div><div className="label">Climb</div><div className="big num">{course.gainM} m</div></div>
            <div><div className="label">Descent</div><div className="big num">{course.lossM} m</div></div>
            {watchGain != null && <div><div className="label">Your watch</div><div className="big num">{watchGain} m</div><p>of climb</p></div>}
          </div>
          {course.hasElevation
            ? <Profile course={course} distanceKm={raceKm} markers={breaks.map(b => ({ km: b.atKm, title: `Walk break, ${kmText(b.atKm)}: ${fmtSpan(Math.round(b.sec))}` }))} markerName="Walk break" gels={gels} />
            : <p className="note-plain">This file has no heights, so the course counts as flat.</p>}
          {mismatch && (
            <p className="muted strategy-small" style={{ marginTop: 10 }}>
              The file has {mismatch} climb than the {watchGain} m your watch measured. Route files often take heights from maps, which add or miss climbs at flyovers, tunnels and bridges, so the hill-adjusted paces below are rough, and the review doesn't judge your effort on the hills.
            </p>
          )}
        </>
      ) : (
        <p className="muted" style={{ marginTop: 12 }}>
          Import the course's GPX file, from the race website or your run in Garmin Connect, to see your walk breaks and gels along its hills and your pace adjusted for them.
        </p>
      )}
    </section>
  )
}

/** Where you took gels: you type them in, as your watch doesn't record them. */
function GelsCard({ review, log, setLog, gels }: { review: Review; log: RaceLog; setLog: (p: Partial<RaceLog>) => void; gels: { n: number; km: number }[] }) {
  const saved = gels.map(g => Number(g.km.toFixed(2))).join(', ')
  const [text, setText] = useState(saved)
  useEffect(() => setText(saved), [saved])
  const carbs = log.gelCarbs ?? GEL_CARBS
  const grams = gels.length * carbs
  const perHour = grams / (review.totalSec / 3600)
  const times = gels.map(g => ({ ...g, sec: reviewTimeAt(review, g.km) }))
  const gaps = times.slice(1).map((g, i) => g.sec - times[i].sec)
  const fuel = STRATEGY_SOURCES.fuel
  return (
    <section className="card strategy-settings" aria-labelledby="gels-title">
      <h2 id="gels-title" className="card-title"><Zap size={18} aria-hidden="true" />Gels you took</h2>
      <Field label="Gels (km from the start)" hint="Your watch doesn't record gels, so add where you took them.">
        <input
          className="input num" placeholder="5, 10, 15" value={text}
          onChange={e => setText(e.target.value)}
          onBlur={() => { const kms = parseStations(text).filter(k => k > 0 && k < review.raceKm); setLog({ gels: kms }); setText(kms.join(', ')) }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        />
      </Field>
      <Field label="Carbohydrate per gel" unit="g">
        <input className="input num" inputMode="numeric" value={carbs} onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 0 && n <= 100) setLog({ gelCarbs: n }) }} />
      </Field>
      {gels.length > 0 ? (
        <>
          <ol className="gel-list" style={{ marginTop: 14 }}>
            {times.map(g => <li key={g.n}><b>Gel {g.n}</b>: {kmText(g.km)}, about {clock(g.sec)} in</li>)}
          </ol>
          <p className="soft">
            {grams} g in {fmtDuration(review.totalSec)} is {Math.round(perHour)} g an hour.{' '}
            {perHour < 30 ? `${fuel} recommend 30–60 g an hour in races of 1 to 2.5 hours, so there was room for more.`
              : perHour <= 60 ? `That's within the 30–60 g an hour ${fuel} recommend for races of 1 to 2.5 hours.`
              : `That's more than the 30–60 g an hour ${fuel} recommend for races of 1 to 2.5 hours, which is fine if you practised it.`}
            {' '}The first came about {fmtSpan(Math.round(times[0].sec / 60) * 60)} in{gaps.length ? `, then one every ${fmtSpan(Math.round(gaps.reduce((s, x) => s + x, 0) / gaps.length / 60) * 60)} or so` : ''}.
          </p>
        </>
      ) : (
        <p className="muted" style={{ marginTop: 12 }}>No gels added. If you took none, leave this empty.</p>
      )}
    </section>
  )
}

// ---- each kilometre and each 5 km --------------------------------------------------------

/** Pace for each lap, faster higher, with laps you walked part of marked. */
function LapChart({ review }: { review: Review }) {
  const [ref, width] = useWidth()
  const laps = review.laps
  const H = 200
  const pad = { l: 44, r: 8, t: 12, b: 28 }
  const paces = laps.filter(l => l.km >= 0.5).map(l => l.paceSec)
  const fast = Math.floor((Math.min(...paces) - 10) / 30) * 30
  const slow = Math.ceil((Math.max(...paces) + 10) / 30) * 30
  const w = Math.max(0, width - pad.l - pad.r)
  const step = w / laps.length
  const y = (p: number) => pad.t + ((Math.min(slow, Math.max(fast, p)) - fast) / (slow - fast)) * (H - pad.t - pad.b)
  const ticks = Array.from({ length: Math.floor((slow - fast) / 30) + 1 }, (_, i) => fast + i * 30)
  const tip = (l: ReviewLap) => `Km ${l.n}${l.km < 0.95 ? ` (${fmtDist(l.km, 2)} ${unit()})` : ''}: ${fmtPace(l.paceSec)} /${unit()}${l.hr ? `, heart rate ${l.hr}` : ''}${l.cadence ? `, cadence ${l.cadence}` : ''}${l.gainM ? `, +${l.gainM} m` : ''}${l.walked ? ', with a walk break' : ''}`
  return (
    <div ref={ref} className="lap-chart">
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={`Pace for each kilometre by your watch, from ${fmtPace(Math.min(...paces))} to ${fmtPace(Math.max(...paces))} per ${unit()}${review.walked.laps.length ? `; you walked part of km ${kmList(review.walked.laps)}` : ''}.`}>
          {ticks.map(t => (
            <g key={t}>
              <line x1={pad.l} x2={pad.l + w} y1={y(t)} y2={y(t)} stroke="var(--line)" />
              <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="elev-axis">{fmtPace(t)}</text>
            </g>
          ))}
          <line x1={pad.l} x2={pad.l + w} y1={y(review.typicalPaceSec)} y2={y(review.typicalPaceSec)} stroke="var(--muted)" strokeDasharray="4 4" />
          {laps.map((l, i) => {
            const x = pad.l + i * step + Math.min(3, step * 0.15)
            const bw = Math.max(2, step - Math.min(6, step * 0.3))
            const top = y(l.paceSec)
            return (
              <g key={l.n}>
                <rect x={x} y={top} width={bw} height={Math.max(2, H - pad.b - top)} rx={Math.min(4, bw / 2)} fill={l.walked ? 'var(--cyan)' : 'var(--text)'} opacity={l.km < 0.95 ? 0.55 : 1}>
                  <title>{tip(l)}</title>
                </rect>
                {(l.n === 1 || l.n % 5 === 0 || i === laps.length - 1) && (
                  <text x={x + bw / 2} y={H - pad.b + 16} textAnchor="middle" className="elev-axis">{l.n}</text>
                )}
              </g>
            )
          })}
        </svg>
      )}
      <p className="elev-legend muted">
        <span><i style={{ background: 'var(--text)' }} />Running</span>
        <span><i style={{ background: 'var(--cyan)' }} />{review.breaks ? 'With a walk break' : 'Walked part of it (cadence dropped)'}</span>
        <span>Dashed line: your typical {fmtPace(review.typicalPaceSec)} /{unit()}. Faster is higher, by your watch's kilometres.</span>
      </p>
    </div>
  )
}

/** Pace, split and heart rate for each 5 km of race distance, against the plan when there was one. */
function Blocks({ review, hasPlan, target, gels }: { review: Review; hasPlan: boolean; target: number | null; gels: { n: number; km: number }[] }) {
  const withBreaks = !!review.breaks
  const withFlat = review.blocks.some(b => b.flatPaceSec != null)
  return (
    <section className="card strategy-result" style={{ marginTop: 22 }} aria-labelledby="blocks-title">
      <div className="between wrap">
        <h2 id="blocks-title" className="card-title">Each 5 km</h2>
        <span className="muted">By the race's km markers{hasPlan && target ? `, against your plan of ${fmtDuration(target)}` : ''}</span>
      </div>
      <div className="split-scroll">
        <table className="split-table">
          <thead>
            <tr>
              <th>Km</th><th>Pace</th>{withBreaks && <th>Running</th>}{withFlat && <th>On the flat</th>}<th>Split</th><th>Elapsed</th><th>Heart rate</th><th>Climb</th>
              <th>{withBreaks ? 'Walk breaks' : 'Walked'}</th>{gels.length > 0 && <th>Gels</th>}{hasPlan && <th>Against plan</th>}
            </tr>
          </thead>
          <tbody>
            {review.blocks.map(b => {
              const g = gels.filter(x => x.km >= b.fromKm && (x.km < b.toKm || b.toKm >= review.raceKm))
              return (
                <tr key={b.fromKm}>
                  <td>{km1(b.fromKm)}–{km1(b.toKm)}</td>
                  <td><b>{fmtPace(b.paceSec)}</b> /{unit()}</td>
                  {withBreaks && <td>{fmtPace(b.runPaceSec)}</td>}
                  {withFlat && <td>{b.flatPaceSec ? fmtPace(b.flatPaceSec) : '–'}</td>}
                  <td>{fmtDuration(b.sec)}</td>
                  <td>{fmtDuration(b.elapsedSec)}</td>
                  <td>{b.hr ?? '–'}</td>
                  <td>{b.gainM || b.lossM ? `+${b.gainM} / −${b.lossM} m` : 'Flat'}</td>
                  <td>{withBreaks ? (b.breaks ? `${b.breaks}, ${fmtSpan(Math.round(b.breakSec))}` : '–') : b.walked ? `${b.walked} km` : '–'}</td>
                  {gels.length > 0 && <td>{g.length ? g.map(x => `Gel ${x.n}`).join(', ') : '–'}</td>}
                  {hasPlan && <td className={b.planSec == null ? undefined : b.sec <= b.planSec ? 'up' : 'down'}>{b.planSec == null ? '–' : signed(b.sec - b.planSec)}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {(withBreaks || withFlat) && (
        <p className="muted strategy-small" style={{ marginTop: 10 }}>
          {withBreaks && 'Running is the pace with walk breaks left out. '}
          {withFlat && `On the flat is that running pace adjusted for the course's climbs and descents (${STRATEGY_SOURCES.hills}), so similar numbers mean an even effort. `}
          Climb is by your watch.
        </p>
      )}
    </section>
  )
}

/** Every walk break: where, when, how long and your heart rate. */
function Breaks({ review }: { review: Review }) {
  const breaks = review.breaks ?? []
  return (
    <section className="card strategy-result" style={{ marginTop: 22 }} aria-labelledby="breaks-title">
      <div className="between wrap">
        <h2 id="breaks-title" className="card-title"><Footprints size={18} aria-hidden="true" />Walk breaks</h2>
        <span className="muted">From Garmin's run and walk detection</span>
      </div>
      <div className="split-scroll">
        <table className="split-table">
          <thead><tr><th>Break</th><th>Km</th><th>Into the race</th><th>How long</th><th>Distance</th><th>Heart rate</th></tr></thead>
          <tbody>
            {breaks.map(b => (
              <tr key={b.n}>
                <td>{b.n}</td>
                <td><b>{Number(b.atKm.toFixed(2))}</b></td>
                <td>{fmtDuration(b.atSec)}</td>
                <td>{fmtSpan(Math.round(b.sec))}{b.stood ? ', mostly standing' : ''}</td>
                <td>{Math.round(b.km * 1000)} m</td>
                <td>{b.hr ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** What the numbers say, in sentences. */
function Notes({ review, run }: { review: Review; run: Run }) {
  const [h1, h2] = review.halves
  const diff = h2 - h1
  const notes: string[] = []
  notes.push(Math.abs(diff) < EVEN_SEC
    ? `You ran an even race: ${fmtDuration(h1)} for the first half and ${fmtDuration(h2)} for the second.`
    : diff < 0
      ? `A negative split: your second half took ${fmtDuration(h2)}, ${fmtSpan(-diff)} faster than the first (${fmtDuration(h1)}).`
      : `Your second half took ${fmtDuration(h2)}, ${fmtSpan(diff)} slower than the first (${fmtDuration(h1)}).`)
  const [hr1, hr2] = review.halfHr
  if (hr1 && hr2) notes.push(`Your heart rate averaged ${hr1} in the first half and ${hr2} in the second.`)
  if (!review.breaks) {
    if (review.walked.laps.length) {
      notes.push(`You walked part of km ${kmList(review.walked.laps)} (your cadence dropped well below your usual), which cost about ${fmtSpan(Math.round(review.walked.lostSec / 5) * 5)} against your typical ${fmtPace(review.typicalPaceSec)} /${unit()}. A short walk to drink at each station spreads that out.`)
    } else {
      notes.push('No walking: your cadence stayed steady all the way.')
    }
  }
  if (review.fastest) {
    notes.push(`Your fastest kilometre was km ${review.fastest.n} at ${fmtPace(review.fastest.paceSec)} /${unit()}${review.lastTwoPaceSec ? `, and you ran the last 2 km at ${fmtPace(review.lastTwoPaceSec)} /${unit()} by the race distance` : ''}.`)
  }
  const hilly = [...review.blocks].sort((a, b) => b.gainM - a.gainM)[0]
  if (hilly && hilly.gainM >= 15) notes.push(`The hilliest stretch was km ${km1(hilly.fromKm)}–${km1(hilly.toKm)}, with ${hilly.gainM} m of climbing.`)
  const long = run.distanceKm / review.raceKm - 1
  if (long >= 0.005) notes.push(`Your watch measured ${fmtDist(run.distanceKm, 2)} ${unit()}, ${Math.round(long * 1000) / 10}% more than the race distance, so its paces read about that much faster. The tables go by the race's km markers.`)
  return (
    <section className="card" style={{ marginTop: 22 }} aria-labelledby="notes-title">
      <h2 id="notes-title" className="card-title">What it shows</h2>
      <ul className="review-notes">
        {notes.map(n => <li key={n}>{n}</li>)}
      </ul>
    </section>
  )
}
