// A race-day strategy for one race: import the course as GPX, pick a target time and pacing
// scheme, enter the water stations, and get the pace for each 5 km and where to take gels.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Calendar, Clock, Droplet, FileUp, Info, MapPin, Mountain, Trash2, Zap } from 'lucide-react'
import { Field, Seg } from '../components/ui'
import { courseFrom, parseGpx } from '../lib/course'
import { fmtClock, fmtDate, fmtDist, fmtDuration, fmtPace, fmtSpan, parseDay, parseDuration, unit } from '../lib/format'
import { raceReadiness, rangeText } from '../lib/readiness'
import {
  BLOCK_KM, FIRST_GEL_SEC, LAST_GEL_GAP_SEC, MIN_GEL_GAP_SEC, NEAR_STATION_SEC, NEGATIVE_SPLIT, SCHEMES, STEADY_START, STRATEGY_SOURCES,
  blocks, defaultCarbsPerHour, gelPlan, paceSteps, parseStations, stationsEvery, stationsIn, steadyKm, type Stops,
} from '../lib/strategy'
import { useStore } from '../lib/store'
import { distanceName, type Course, type PacingScheme, type Race, type RaceStrategy } from '../lib/types'

const DEFAULTS: RaceStrategy = { scheme: 'effort', stations: [], gelCarbs: 25 }
/** GPX files bigger than this aren't read: a race course is far smaller. */
const MAX_FILE_MB = 20
/** Above this many grams an hour, Burke et al. 2011 advise it only for runners who have practised it. */
const PRACTISED_CARBS = 90

/** "km 7.5", with as few decimals as it needs. */
const kmText = (km: number) => `km ${Number(km.toFixed(2))}`
const listKm = (kms: number[]) => kms.map(k => Number(k.toFixed(2))).join(', ')
/** A race's official distance: "21 km" and "42 km" entries mean the half and full marathon. */
const officialKm = (km: number) => (Math.abs(km - 21.0975) < 0.15 ? 21.0975 : Math.abs(km - 42.195) < 0.3 ? 42.195 : km)
/** Walking time at each station to choose from, in seconds. */
const STOP_CHOICES = [0, 10, 15, 30]

/** Time into the race to the minute, as h:mm: "0:28", "1:23". */
const clock = (sec: number) => {
  const m = Math.round(sec / 60)
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
}

export default function Strategy({ raceId }: { raceId: string }) {
  const { races } = useStore()
  const race = races.find(r => r.id === raceId)
  if (!race) {
    return (
      <>
        <a className="back-link" href="#/races"><ArrowLeft size={16} />Races</a>
        <div className="card empty" style={{ marginTop: 18 }}>
          <strong>This race isn't in your calendar</strong>
          It may have been deleted. Pick a race on the Races page to plan its strategy.
        </div>
      </>
    )
  }
  return <RaceStrategyView key={race.id} race={race} />
}

function RaceStrategyView({ race }: { race: Race }) {
  const { races, runs, today, plan, profile, strategies, update } = useStore()
  const saved = strategies?.[race.id]
  const st: RaceStrategy = { ...DEFAULTS, ...saved }
  const set = (patch: Partial<RaceStrategy>) => update({ strategies: { ...(strategies ?? {}), [race.id]: { ...st, ...patch } } })
  const clear = () => {
    if (!window.confirm(`Clear the strategy for ${race.name}? Its course, target time and water stations are removed.`)) return
    const rest = { ...(strategies ?? {}) }
    delete rest[race.id]
    update({ strategies: rest })
  }

  // The realistic range: for the plan's goal race, with the plan's weekly distance.
  const ready = useMemo(() => {
    let planWeeklyKm: number | undefined
    if (plan && plan.raceId === race.id) {
      const pre = plan.weeks.filter(w => w.kind !== 'taper' && w.kind !== 'race').slice(-12)
      if (pre.length) planWeeklyKm = pre.reduce((a, w) => a + w.targetKm, 0) / pre.length
    }
    return raceReadiness(race, { runs, races, today, planWeeklyKm })
  }, [race, runs, races, today, plan])

  const targetSec = st.targetSec ?? race.goalSec ?? (ready ? Math.round(ready.mid / 60) * 60 : null)
  const targetFrom = st.targetSec ? 'yours' : race.goalSec ? 'goal' : ready ? 'realistic' : null
  const perHour = st.carbsPerHour ?? (targetSec ? defaultCarbsPerHour(targetSec) : 45)

  const stopSec = st.stopSec ?? 0
  const result = useMemo(() => {
    if (!targetSec) return null
    // Walking to drink at each station comes out of the target; the rest is running time.
    const stops = { at: stationsIn(st.stations, race.distanceKm), sec: stopSec }
    const runSec = targetSec - stops.sec * stops.at.length
    if (runSec <= targetSec / 2) return null
    const steps = paceSteps(race.distanceKm, runSec, st.scheme, st.course)
    return { blocks: blocks(steps, race.distanceKm, st.course, stops), gels: gelPlan(steps, st.stations, st.gelCarbs, perHour, stopSec), stops }
  }, [race.distanceKm, targetSec, st.scheme, st.course, st.stations, st.gelCarbs, perHour, stopSec])

  // How long your watch read in your finished races, against their official distance.
  const watchLong = useMemo(() => {
    const ratios = races
      .filter(r => r.status === 'completed' && r.runId && r.distanceKm >= 5)
      .map(r => { const run = runs.find(x => x.id === r.runId); return run ? run.distanceKm / officialKm(r.distanceKm) : null })
      .filter((x): x is number => x != null && x > 0.97 && x < 1.06)
      .sort((a, b) => a - b)
    return ratios.length ? { ratio: ratios[ratios.length >> 1], races: ratios.length } : null
  }, [races, runs])

  const d = parseDay(race.date)
  return (
    <>
      <a className="back-link" href="#/races"><ArrowLeft size={16} />Races</a>
      <header className="page-head" style={{ marginTop: 10 }}>
        <div>
          <h1 className="page-title">Race strategy</h1>
          <p className="page-sub">{race.name}</p>
          <div className="meta strategy-meta">
            <span><Calendar size={16} />{fmtDate(d, 'medium')}</span>
            {race.startTime && <span><Clock size={16} />Flag-off {fmtClock(race.startTime)}</span>}
            {race.location && <span><MapPin size={16} />{race.location}</span>}
            <span className="pill">{distanceName(race.distanceKm)}</span>
          </div>
        </div>
        {saved && <button className="btn small" onClick={clear}>Start over</button>}
      </header>

      <div className="strategy-grid">
        <CourseCard race={race} st={st} set={set} gels={result?.gels.gels ?? []} />
        <SettingsCard race={race} st={st} set={set} targetSec={targetSec} targetFrom={targetFrom} ready={ready} perHour={perHour} />
      </div>

      {result && targetSec ? (
        <ResultCard race={race} st={st} targetSec={targetSec} perHour={perHour} result={result} weightKg={profile.weightKg} watchLong={watchLong} />
      ) : (
        <div className="card empty" style={{ marginTop: 22 }}>
          <strong>Set a target time</strong>
          Enter the finish time you're aiming for, and the paces and gels will appear here.
        </div>
      )}
    </>
  )
}

// ---- the course --------------------------------------------------------------------------

function CourseCard({ race, st, set, gels }: { race: Race; st: RaceStrategy; set: (p: Partial<RaceStrategy>) => void; gels: { n: number; km: number }[] }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const course = st.course

  async function load(file: File) {
    setError(null)
    if (file.size > MAX_FILE_MB * 1024 * 1024) { setError(`This file is over ${MAX_FILE_MB} MB, too big for a race course.`); return }
    try {
      const c = courseFrom(parseGpx(await file.text()), race.distanceKm, file.name)
      // With no stations yet, the file's waypoints are the first guess.
      set({ course: c, stations: st.stations.length ? st.stations : c.waypoints.map(w => w.km) })
    } catch (e) {
      setError(e instanceof Error ? e.message : "This file couldn't be read.")
    }
  }

  const off = course ? course.measuredKm / race.distanceKm - 1 : 0
  return (
    <section className="card" aria-labelledby="course-title">
      <div className="between wrap">
        <h2 id="course-title" className="card-title"><Mountain size={18} aria-hidden="true" />Course</h2>
        <div className="row">
          <input ref={input} type="file" accept=".gpx,application/gpx+xml" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }} />
          <button className="btn small" onClick={() => input.current?.click()}><FileUp size={15} />{course ? 'Replace GPX' : 'Import GPX'}</button>
          {course && <button className="btn small danger" aria-label="Remove the course" onClick={() => set({ course: null })}><Trash2 size={15} /></button>}
        </div>
      </div>
      {error && <p className="strategy-error" role="alert">{error}</p>}
      {course ? (
        <>
          <p className="muted strategy-file">
            {course.name ? `${course.name}, from ` : 'From '}{course.fileName}.{' '}
            {Math.abs(off) >= 0.005
              ? `The file measures ${fmtDist(course.measuredKm, 2)} ${unit()}, so distances are scaled to the race's ${fmtDist(race.distanceKm, 1)} ${unit()}.`
              : `It measures ${fmtDist(course.measuredKm, 2)} ${unit()}, the race distance.`}
          </p>
          <div className="race-facts strategy-facts">
            <div><div className="label">Climb</div><div className="big num">{course.gainM} m</div></div>
            <div><div className="label">Descent</div><div className="big num">{course.lossM} m</div></div>
            <div><div className="label">Highest</div><div className="big num">{Math.round(Math.max(...course.points.map(p => p.ele)))} m</div></div>
          </div>
          {course.hasElevation
            ? <Profile course={course} distanceKm={race.distanceKm} stations={st.stations} gels={gels} />
            : <p className="note-plain">This file has no heights, so the course counts as flat.</p>}
        </>
      ) : (
        <p className="muted" style={{ marginTop: 12 }}>
          Import the course's GPX file, from the race website or a course saved in Garmin Connect, to plan for its hills.
          Without one, the paces assume a flat course.
        </p>
      )}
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

/** The course's height along its length, with 5 km bands, water stations and gels marked. */
function Profile({ course, distanceKm, stations, gels }: { course: Course; distanceKm: number; stations: number[]; gels: { n: number; km: number }[] }) {
  const [ref, width] = useWidth()
  const H = 190
  const pad = { l: 40, r: 10, t: 26, b: 34 }
  const low = Math.min(...course.points.map(p => p.ele))
  // From sea level when the course never goes below it, rather than an axis that starts at −10 m.
  const lo = low >= 0 ? Math.max(0, Math.floor((low - 5) / 10) * 10) : Math.floor((low - 5) / 10) * 10
  const hi = Math.max(lo + 20, Math.ceil((Math.max(...course.points.map(p => p.ele)) + 5) / 10) * 10)
  const w = Math.max(0, width - pad.l - pad.r)
  const x = (km: number) => pad.l + (km / distanceKm) * w
  const y = (ele: number) => pad.t + (1 - (ele - lo) / (hi - lo)) * (H - pad.t - pad.b)
  const line = course.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.km).toFixed(1)},${y(p.ele).toFixed(1)}`).join(' ')
  const area = `${line} L${x(distanceKm).toFixed(1)},${H - pad.b} L${x(0).toFixed(1)},${H - pad.b} Z`
  const marks = Array.from({ length: Math.floor(distanceKm / BLOCK_KM) + 1 }, (_, i) => i * BLOCK_KM).filter(k => k <= distanceKm)
  const step = hi - lo <= 40 ? 10 : hi - lo <= 100 ? 20 : 50
  const ticks = Array.from({ length: Math.floor((hi - lo) / step) + 1 }, (_, i) => lo + i * step)
  const heightOf = (km: number) => {
    const p = course.points
    const i = Math.min(p.length - 1, Math.max(0, Math.round((km / distanceKm) * (p.length - 1))))
    return p[i].ele
  }
  return (
    <div ref={ref} className="elev">
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={`Course profile: ${course.gainM} m of climb and ${course.lossM} m of descent over ${fmtDist(distanceKm, 1)} ${unit()}${gels.length ? `, with gels at ${gels.map(g => kmText(g.km)).join(', ')}` : ''}.`}>
          {marks.slice(0, -1).map((k, i) => i % 2 === 1 && (
            <rect key={k} x={x(k)} y={pad.t} width={x(Math.min(distanceKm, k + BLOCK_KM)) - x(k)} height={H - pad.t - pad.b} fill="var(--panel-2)" />
          ))}
          {ticks.map(t => (
            <g key={t}>
              <line x1={pad.l} x2={pad.l + w} y1={y(t)} y2={y(t)} stroke="var(--line)" />
              <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="elev-axis">{t}</text>
            </g>
          ))}
          <path d={area} fill="var(--panel-3)" opacity={0.9} />
          <path d={line} fill="none" stroke="var(--text)" strokeWidth={2} strokeLinejoin="round" />
          {marks.map(k => (
            <text key={k} x={x(k)} y={H - pad.b + 18} textAnchor={k === 0 ? 'start' : 'middle'} className="elev-axis">{k}</text>
          ))}
          <text x={pad.l + w} y={H - pad.b + 18} textAnchor="end" className="elev-axis">{fmtDist(distanceKm, 1)} {unit()}</text>
          {stations.filter(k => k > 0 && k < distanceKm).map(k => (
            <path key={`s${k}`} d={`M${x(k)},${H - pad.b - 1} l-4,-7 a4.5,4.5 0 1,0 8,0 z`} fill="var(--cyan)"><title>Water station, {kmText(k)}</title></path>
          ))}
          {gels.map(g => (
            <g key={`g${g.n}`}>
              <line x1={x(g.km)} x2={x(g.km)} y1={pad.t - 6} y2={y(heightOf(g.km))} stroke="var(--amber)" strokeWidth={1.5} strokeDasharray="3 3" />
              <circle cx={x(g.km)} cy={pad.t - 12} r={9} fill="var(--amber)" />
              <text x={x(g.km)} y={pad.t - 8.5} textAnchor="middle" className="elev-gel">{g.n}</text>
              <title>Gel {g.n}, {kmText(g.km)}</title>
            </g>
          ))}
        </svg>
      )}
      <p className="elev-legend muted">
        <span><i style={{ background: 'var(--cyan)' }} />Water station</span>
        <span><i style={{ background: 'var(--amber)' }} />Gel</span>
        <span>Heights in metres, shaded every {BLOCK_KM} km</span>
      </p>
    </div>
  )
}

// ---- the settings -----------------------------------------------------------------------

function SettingsCard({ race, st, set, targetSec, targetFrom, ready, perHour }: {
  race: Race; st: RaceStrategy; set: (p: Partial<RaceStrategy>) => void
  targetSec: number | null; targetFrom: 'yours' | 'goal' | 'realistic' | null
  ready: ReturnType<typeof raceReadiness>; perHour: number
}) {
  const [target, setTarget] = useState(targetSec ? fmtDuration(targetSec) : '')
  const [stationText, setStationText] = useState(listKm(st.stations))
  // Keep the fields in step when the target or stations change elsewhere, e.g. from a GPX file's waypoints.
  const savedStations = listKm(st.stations)
  useEffect(() => setStationText(savedStations), [savedStations])
  useEffect(() => setTarget(targetSec ? fmtDuration(targetSec) : ''), [targetSec])
  const [every, setEvery] = useState('2.5')
  const parsedTarget = parseDuration(target)
  const badTarget = target.trim() !== '' && (!parsedTarget || parsedTarget < 60)
  const ahead = !!(ready && targetSec && targetSec < ready.low - 1)
  const scheme = SCHEMES.find(s => s.id === st.scheme) ?? SCHEMES[0]
  const schemeHint = st.scheme === 'steady'
    ? `Even effort, with the first ${fmtDist(steadyKm(race.distanceKm), 1)} ${unit()} ${STEADY_START * 100}% slower so you don't start too fast.`
    : scheme.text
  const fromWaypoints = st.course?.waypoints.map(w => w.km) ?? []

  const saveStations = (kms: number[]) => { set({ stations: kms }); setStationText(listKm(kms)) }

  return (
    <section className="card strategy-settings" aria-labelledby="settings-title">
      <h2 id="settings-title" className="card-title"><Zap size={18} aria-hidden="true" />Strategy</h2>

      <Field
        label="Target finish time"
        hint={badTarget ? 'Use h:mm:ss, for example 1:57:00.'
          : ready ? `Realistic: ${rangeText(ready)}.${targetFrom === 'goal' ? ' Starting from your goal time.' : targetFrom === 'realistic' ? ' Starting from the most likely time.' : ''}`
          : targetFrom === 'goal' ? 'Starting from your goal time.' : undefined}
      >
        <input
          className={`input num${badTarget ? ' bad' : ''}`} inputMode="numeric" placeholder="h:mm:ss" value={target}
          onChange={e => setTarget(e.target.value)}
          onBlur={() => { if (parsedTarget && parsedTarget >= 60) { set({ targetSec: parsedTarget }); setTarget(fmtDuration(parsedTarget)) } }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        />
      </Field>
      {ahead && ready && (
        <p className="strategy-warn">
          This target is faster than your realistic range, so these paces may be hard to hold to the end.
          Starting nearer {fmtPace(ready.mid / race.distanceKm)} /{unit()} is safer.
        </p>
      )}

      <Seg<PacingScheme> label="Pacing" value={st.scheme} options={SCHEMES.map(s => ({ value: s.id, label: s.name }))} onChange={scheme => set({ scheme })} hint={schemeHint} />

      <Field label="Water stations (km from the start)" hint={st.stations.length ? `${st.stations.length} station${st.stations.length === 1 ? '' : 's'}. Gels are only taken at these.` : 'Gels are only taken at water stations, so add them from the race information.'}>
        <input
          className="input num" placeholder="2.5, 5, 7.5, 10" value={stationText}
          onChange={e => setStationText(e.target.value)}
          onBlur={() => saveStations(parseStations(stationText).filter(k => k < race.distanceKm))}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        />
      </Field>
      <div className="row wrap strategy-fill">
        <span className="muted">Fill every</span>
        <input className="input num small-input" aria-label="Kilometres between stations" inputMode="decimal" value={every} onChange={e => setEvery(e.target.value)} />
        <span className="muted">km</span>
        <button className="btn small" onClick={() => saveStations(stationsEvery(Number(every), race.distanceKm))}>Fill</button>
        {fromWaypoints.length > 0 && listKm(fromWaypoints) !== listKm(st.stations) && (
          <button className="btn small" onClick={() => saveStations(fromWaypoints)}>Use the file's {fromWaypoints.length} waypoints</button>
        )}
      </div>

      <Seg<number>
        label="At each station"
        value={STOP_CHOICES.includes(st.stopSec ?? 0) ? st.stopSec ?? 0 : 0}
        options={STOP_CHOICES.map(s => ({ value: s, label: s ? `Walk ${s} s` : 'Run through' }))}
        onChange={stopSec => set({ stopSec })}
        hint={(st.stopSec ?? 0) > 0
          ? `Walking ${st.stopSec} seconds to drink at each station is built into the splits, so you run a little faster between stations.`
          : 'Grab a cup and keep running. A few seconds of walking makes it easier to drink in the heat.'}
      />

      <div className="strategy-two">
        <Field label="Carbohydrate per gel" unit="g">
          <input className="input num" inputMode="numeric" value={st.gelCarbs} onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 0 && n <= 100) set({ gelCarbs: n }) }} />
        </Field>
        <Field label="Aim for an hour" unit="g">
          <input className="input num" inputMode="numeric" value={st.carbsPerHour ?? ''} placeholder={String(perHour)} onChange={e => { const v = e.target.value.trim(); const n = Number(v); if (v === '') set({ carbsPerHour: null }); else if (Number.isFinite(n) && n >= 0 && n <= 150) set({ carbsPerHour: n }) }} />
        </Field>
      </div>
      <p className="muted strategy-small">
        {STRATEGY_SOURCES.fuel} recommend 30–60 g an hour in races of 1 to 2.5 hours, and up to {PRACTISED_CARBS} g in longer ones.
        {perHour > PRACTISED_CARBS ? ` Over ${PRACTISED_CARBS} g an hour is more than they advise.` : perHour > 60 ? ' Over 60 g an hour needs gels with a mix of sugars, practised in training.' : ''}
      </p>
    </section>
  )
}

// ---- the result -------------------------------------------------------------------------

function ResultCard({ race, st, targetSec, perHour, result, weightKg, watchLong }: {
  race: Race; st: RaceStrategy; targetSec: number; perHour: number; weightKg: number
  result: { blocks: ReturnType<typeof blocks>; gels: ReturnType<typeof gelPlan>; stops: Stops }
  watchLong: { ratio: number; races: number } | null
}) {
  const { blocks: rows, gels: plan, stops } = result
  const hilly = !!st.course?.hasElevation
  const dryKg = weightKg > 0 ? (weightKg * 0.02).toFixed(1) : null
  const late = plan.gels.filter(g => Math.abs(g.sec - g.dueSec) > NEAR_STATION_SEC)
  const stopped = stops.sec * stops.at.length
  const runPace = (targetSec - stopped) / race.distanceKm
  const long = watchLong && watchLong.ratio > 1.005 ? watchLong : null
  return (
    <section className="card strategy-result" aria-labelledby="result-title" style={{ marginTop: 22 }}>
      <div className="between wrap">
        <h2 id="result-title" className="card-title">Pace for each {BLOCK_KM} km</h2>
        <span className="muted num">Finish {fmtDuration(targetSec)}, {fmtPace(targetSec / race.distanceKm)} /{unit()} on average</span>
      </div>
      {(stopped > 0 || long) && (
        <p className="soft strategy-small" style={{ marginTop: 10 }}>
          {stopped > 0 && `With ${stops.sec} seconds of walking at each of the ${stops.at.length} stations (${fmtSpan(stopped)} in all), run at about ${fmtPace(runPace)} /${unit()} between them. Splits and elapsed times include the walking. `}
          {long && `In your last ${watchLong!.races === 1 ? 'race' : `${watchLong!.races} races`} your watch read about ${Math.round((long.ratio - 1) * 100)}% long, so on plan it will likely show about ${fmtPace(runPace / long.ratio)} /${unit()} while you run. Check your time at the race's km markers rather than the watch's distance.`}
        </p>
      )}
      <div className="split-scroll">
        <table className="split-table">
          <thead>
            <tr><th>Km</th>{hilly && <th>Climb</th>}<th>{stopped > 0 ? 'Run at' : 'Pace'}</th><th>Split</th><th>Elapsed</th><th>Gels</th></tr>
          </thead>
          <tbody>
            {rows.map(b => {
              const inBlock = plan.gels.filter(g => g.km > b.fromKm && g.km <= b.toKm)
              return (
                <tr key={b.fromKm}>
                  <td>{Number(b.fromKm.toFixed(1))}–{Number(b.toKm.toFixed(1))}</td>
                  {hilly && <td>{b.gainM || b.lossM ? `+${b.gainM} / −${b.lossM} m` : 'Flat'}</td>}
                  <td><b>{fmtPace(b.paceSec)}</b> /{unit()}</td>
                  <td>{fmtDuration(b.sec)}</td>
                  <td>{fmtDuration(b.elapsedSec)}</td>
                  <td>{inBlock.length ? inBlock.map(g => `#${g.n} at ${Number(g.km.toFixed(2))}`).join(', ') : '–'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <h3 className="strategy-sub"><Droplet size={16} aria-hidden="true" />Gels</h3>
      {plan.short ? (
        <p className="soft">
          At under 75 minutes you don't need gels during the race. Small amounts of carbohydrate, even rinsing your mouth with a sports drink, are enough ({STRATEGY_SOURCES.fuel}).
        </p>
      ) : !st.stations.length ? (
        <p className="soft">Add the water stations above, and the gels will go at the ones that fit best.</p>
      ) : (
        <>
          {plan.gels.length > 0 && (
            <ol className="gel-list">
              {plan.gels.map(g => {
                const off = g.sec - g.dueSec
                return (
                  <li key={g.n}>
                    <b>Gel {g.n}</b> at the {kmText(g.km)} station, about {clock(g.sec)} in, {g.carbs} g
                    {Math.abs(off) > NEAR_STATION_SEC && <span className="muted">. That's {fmtSpan(Math.round(Math.abs(off) / 60) * 60)} {off < 0 ? 'before' : 'after'} it's due, the nearest station that fits.</span>}
                  </li>
                )
              })}
            </ol>
          )}
          <p className="soft">
            {plan.gels.length
              ? `${plan.gels.length} gel${plan.gels.length === 1 ? '' : 's'}, ${plan.totalCarbs} g, about ${Math.round(plan.perHour)} g an hour over the race. `
              : `No water station falls between ${clock(plan.window[0])} and ${clock(plan.window[1])} into the race, when gels are due. `}
            Aiming for {perHour} g an hour over {clock(targetSec)} takes about {plan.wanted} gel{plan.wanted === 1 ? '' : 's'} of {st.gelCarbs} g, spread from about {FIRST_GEL_SEC / 60} minutes in to {LAST_GEL_GAP_SEC / 60} minutes before the finish, at least {MIN_GEL_GAP_SEC / 60} minutes apart.
            {plan.gels.length > 0 && plan.gels.length < plan.wanted && ` Your stations fit ${plan.gels.length} that far apart: add any stations you know of, or carry ${plan.wanted - plan.gels.length === 1 ? 'an extra gel' : `${plan.wanted - plan.gels.length} extra gels`} and a little water to take ${plan.wanted - plan.gels.length === 1 ? 'it' : 'them'} with.`}
            {late.length > 0 && ' A gel well off its time is at the nearest station that keeps gels apart.'}
          </p>
        </>
      )}

      <div className="note" style={{ ['--c' as string]: 'var(--amber)' }}>
        <Info size={18} aria-hidden="true" />
        <div>
          <strong>If it's warm or humid</strong>
          <p>
            Start slower than these paces and ease off more if your heart rate climbs early. Drink at every station: aim to lose no more than 2% of your body weight{dryKg ? `, ${dryKg} kg for you,` : ''} and don't drink so much that you gain weight ({STRATEGY_SOURCES.fluid}).
          </p>
        </div>
      </div>

      <details className="strategy-how">
        <summary>How the paces and gels are worked out</summary>
        <ul>
          <li>The target time is shared out every 50 m. {hilly ? `Even effort takes longer where the course climbs and less where it drops, by how much more or less energy running costs on that gradient in ${STRATEGY_SOURCES.hills}. Over each ${BLOCK_KM} km the hills mostly even out.` : 'Without course heights, even effort and even pace are the same.'}</li>
          <li>A steady start runs the first {fmtDist(steadyKm(race.distanceKm), 1)} {unit()} {STEADY_START * 100}% slower, as most runners start faster than they finish ({STRATEGY_SOURCES.pacing}). The {STEADY_START * 100}% is a choice, not from a study.</li>
          <li>A negative split runs the second half {NEGATIVE_SPLIT * 100}% faster than the first. That's a coaching convention, not a study finding.</li>
          <li>Gels: {STRATEGY_SOURCES.fuel} for how much carbohydrate an hour. Starting about {FIRST_GEL_SEC / 60} minutes in and stopping {LAST_GEL_GAP_SEC / 60} minutes before the finish are precautions, not from a study.</li>
          <li>Distances follow the course file scaled to the race distance. Your watch will likely read a little long, so go by the race's km markers.</li>
        </ul>
      </details>
    </section>
  )
}
