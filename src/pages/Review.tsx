// A finished race, looked back on: pace for each 5 km by the race's own km markers, where you
// walked, heart rate, the finish, and how it went against your race strategy if you had one.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Calendar, Clock, MapPin } from 'lucide-react'
import { SyncButton } from '../components/ui'
import { fmtClock, fmtDate, fmtDist, fmtDuration, fmtPace, fmtSpan, parseDay, unit } from '../lib/format'
import { officialKm, reviewRace, type Review, type ReviewLap } from '../lib/review'
import { planRace } from '../lib/strategy'
import { useStore } from '../lib/store'
import { distanceName, type Race, type Run } from '../lib/types'

/** Differences under this many seconds count as even. */
const EVEN_SEC = 30

const kmList = (ns: number[]) => (ns.length > 1 ? `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}` : String(ns[0] ?? ''))
const signed = (sec: number) => `${sec < 0 ? '−' : '+'}${fmtDuration(Math.abs(Math.round(sec)))}`

export default function RaceReview({ race }: { race: Race }) {
  const { runs, strategies } = useStore()
  const run = race.runId ? runs.find(r => r.id === race.runId) : undefined
  const raceKm = officialKm(race.distanceKm)
  const strategy = strategies?.[race.id]
  const target = strategy?.targetSec ?? null
  const review = useMemo(() => {
    if (!run?.splits?.length) return null
    const plan = strategy && target ? planRace(raceKm, target, strategy) : null
    return reviewRace(run.splits, raceKm, plan?.blocks.map(b => ({ toKm: b.toKm, elapsedSec: b.elapsedSec })))
  }, [run, raceKm, strategy, target])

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
          <section className="card" style={{ marginTop: 22 }} aria-labelledby="laps-title">
            <h2 id="laps-title" className="card-title">Each kilometre</h2>
            <LapChart review={review} />
          </section>
          <Blocks review={review} hasPlan={!!target} target={target} />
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

/** Width of an element, kept up to date as it resizes. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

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
  const tip = (l: ReviewLap) => `Km ${l.n}${l.km < 0.95 ? ` (${fmtDist(l.km, 2)} ${unit()})` : ''}: ${fmtPace(l.paceSec)} /${unit()}${l.hr ? `, heart rate ${l.hr}` : ''}${l.cadence ? `, cadence ${l.cadence}` : ''}${l.gainM ? `, +${l.gainM} m` : ''}${l.walked ? ', walked part of it' : ''}`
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
                <rect x={x} y={top} width={bw} height={Math.max(2, H - pad.b - top)} rx={Math.min(4, bw / 2)} fill={l.walked ? 'var(--amber)' : 'var(--text)'} opacity={l.km < 0.95 ? 0.55 : 1}>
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
        <span><i style={{ background: 'var(--amber)' }} />Walked part of it (cadence dropped)</span>
        <span>Dashed line: your typical {fmtPace(review.typicalPaceSec)} /{unit()}. Faster is higher, by your watch's kilometres.</span>
      </p>
    </div>
  )
}

/** Pace, split and heart rate for each 5 km of race distance, against the plan when there was one. */
function Blocks({ review, hasPlan, target }: { review: Review; hasPlan: boolean; target: number | null }) {
  return (
    <section className="card strategy-result" style={{ marginTop: 22 }} aria-labelledby="blocks-title">
      <div className="between wrap">
        <h2 id="blocks-title" className="card-title">Each 5 km</h2>
        <span className="muted">By the race's km markers{hasPlan && target ? `, against your plan of ${fmtDuration(target)}` : ''}</span>
      </div>
      <div className="split-scroll">
        <table className="split-table">
          <thead>
            <tr><th>Km</th><th>Pace</th><th>Split</th><th>Elapsed</th><th>Heart rate</th><th>Climb</th><th>Walked</th>{hasPlan && <th>Against plan</th>}</tr>
          </thead>
          <tbody>
            {review.blocks.map(b => (
              <tr key={b.fromKm}>
                <td>{Number(b.fromKm.toFixed(1))}–{Number(b.toKm.toFixed(1))}</td>
                <td><b>{fmtPace(b.paceSec)}</b> /{unit()}</td>
                <td>{fmtDuration(b.sec)}</td>
                <td>{fmtDuration(b.elapsedSec)}</td>
                <td>{b.hr ?? '–'}</td>
                <td>{b.gainM || b.lossM ? `+${b.gainM} / −${b.lossM} m` : 'Flat'}</td>
                <td>{b.walked ? `${b.walked} km` : '–'}</td>
                {hasPlan && <td className={b.planSec == null ? undefined : b.sec <= b.planSec ? 'up' : 'down'}>{b.planSec == null ? '–' : signed(b.sec - b.planSec)}</td>}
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
  if (review.walked.laps.length) {
    notes.push(`You walked part of km ${kmList(review.walked.laps)} (your cadence dropped well below your usual), which cost about ${fmtSpan(Math.round(review.walked.lostSec / 5) * 5)} against your typical ${fmtPace(review.typicalPaceSec)} /${unit()}. A short walk to drink at each station spreads that out.`)
  } else {
    notes.push('No walking: your cadence stayed steady all the way.')
  }
  if (review.fastest) {
    notes.push(`Your fastest kilometre was km ${review.fastest.n} at ${fmtPace(review.fastest.paceSec)} /${unit()}${review.lastTwoPaceSec ? `, and you ran the last 2 km at ${fmtPace(review.lastTwoPaceSec)} /${unit()} by the race distance` : ''}.`)
  }
  const hilly = [...review.blocks].sort((a, b) => b.gainM - a.gainM)[0]
  if (hilly && hilly.gainM >= 15) notes.push(`The hilliest stretch was km ${Number(hilly.fromKm.toFixed(1))}–${Number(hilly.toKm.toFixed(1))}, with ${hilly.gainM} m of climbing.`)
  const long = run.distanceKm / review.raceKm - 1
  if (long >= 0.005) notes.push(`Your watch measured ${fmtDist(run.distanceKm, 2)} ${unit()}, ${Math.round(long * 1000) / 10}% more than the race distance, so its paces read about that much faster. The table goes by the race's km markers.`)
  return (
    <section className="card" style={{ marginTop: 22 }} aria-labelledby="notes-title">
      <h2 id="notes-title" className="card-title">What it shows</h2>
      <ul className="review-notes">
        {notes.map(n => <li key={n}>{n}</li>)}
      </ul>
    </section>
  )
}
