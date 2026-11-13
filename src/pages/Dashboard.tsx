import { useState } from 'react'
import { ChevronLeft, ChevronRight, Clock, Flag, MapPin, Plus, Route, X } from 'lucide-react'
import { addDays, dayKey, daysBetween, fmtClock, fmtDate, fmtDist, fmtDuration, fmtPace, fmtSpan, parseDay, startOfWeek, unit } from '../lib/format'
import { fitness, lastDays, paceOf, records, runDate, sum, totalPace } from '../lib/stats'
import { uid, useStore } from '../lib/store'
import { KIND_LABEL, SESSION_LABEL, distanceName, type PlannedRun, type Race, type RunKind } from '../lib/types'
import { effortWord } from '../lib/plan'
import { AddRunModal, Field, KIND_COLOR, KINDS, Modal, SyncButton, SyncStatus } from '../components/ui'
import HealthCharts from '../components/HealthCharts'
import TrainingPlan, { ReadinessNotice, SingleRunNotice } from '../components/TrainingPlan'

export default function Dashboard() {
  const { today, runs, races, planned, profile, update, source, sync } = useStore()
  const [adding, setAdding] = useState(false)
  const [planDay, setPlanDay] = useState<string | null>(null)
  const [weekOffset, setWeekOffset] = useState(0)

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const todayKey = dayKey(today)

  const next = races.filter(r => r.status === 'upcoming' && r.date >= todayKey).sort((a, b) => (a.date < b.date ? -1 : 1))[0]
  const last = races.filter(r => r.status === 'completed' && r.date <= todayKey).sort((a, b) => (a.date < b.date ? 1 : -1))[0]

  // ---- this week ----
  const thisWeekStart = startOfWeek(today, profile.weekStart)
  const weekStart = addDays(thisWeekStart, weekOffset * 7)
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))

  // ---- summary cards ----
  const week = lastDays(runs, addDays(thisWeekStart, 6), 7)
  const prevWeek = lastDays(runs, addDays(thisWeekStart, -1), 7)
  const weekKm = sum(week, r => r.distanceKm)
  const prevKm = sum(prevWeek, r => r.distanceKm)
  const month = lastDays(runs, today, 30)
  const monthKm = sum(month, r => r.distanceKm)
  const treadKm = sum(month.filter(r => r.surface === 'treadmill'), r => r.distanceKm)
  const easySec = sum(month, r => (r.zones ? r.zones[0] + r.zones[1] : 0))
  const hardSec = sum(month, r => (r.zones ? r.zones[2] + r.zones[3] + r.zones[4] : 0))
  const easyPct = easySec + hardSec ? Math.round((easySec / (easySec + hardSec)) * 100) : null
  const kinds = KINDS.map(k => ({ kind: k, n: month.filter(r => r.kind === k).length })).filter(k => k.n).sort((a, b) => b.n - a.n)

  // ---- fitness ----
  const fit = fitness(records(runs))
  const vo2 = runs.find(r => r.vo2max != null)?.vo2max
  const easyRuns = lastDays(runs, today, 60).filter(r => r.kind === 'easy' || r.kind === 'recovery' || r.kind === 'long')
  const weeklyAvg = sum(lastDays(runs, today, 28), r => r.distanceKm) / 4
  const latest = runs.slice(0, 3)
  const prior = (i: number) => runs.slice(i + 1).find(r => r.kind === runs[i].kind)

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-title">{greeting}, {profile.name.split(' ')[0] || 'runner'}</h1>
          <p className="page-sub">{fmtDate(today, 'long')}</p>
        </div>
        <div className="head-actions">
          <div className="row">
            <SyncButton />
            <button className="btn primary" onClick={() => setAdding(true)}><Plus size={18} /> Add run</button>
          </div>
          {source === 'garmin' && <SyncStatus />}
        </div>
      </header>

      {source === 'sample' && (
        <div className="banner">
          <div className="grow">
            <strong>You're looking at sample data</strong>
            <p>Sync with Garmin to replace it with your own runs, races, heart rate, sleep and profile.</p>
            {sync.message && <p className={sync.error ? 'down' : undefined} role="status">{sync.message}</p>}
          </div>
          <SyncButton label="Sync with Garmin" />
        </div>
      )}

      <ReadinessNotice />
      <SingleRunNotice />

      <div className="dash">
        <div className="stack">
          <NextRace next={next} last={last} today={today} />

          <section className="card">
            <div className="between wrap">
              <h2 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--lime)' }} />{weekOffset === 0 ? 'This week' : weekOffset === -1 ? 'Last week' : weekOffset === 1 ? 'Next week' : 'Week'}</h2>
              <div className="row">
                <span className="muted num">{fmtDate(days[0])} – {fmtDate(days[6])}</span>
                <button className="icon-btn" aria-label="Previous week" onClick={() => setWeekOffset(o => o - 1)}><ChevronLeft size={17} /></button>
                <button className="icon-btn" aria-label="Next week" onClick={() => setWeekOffset(o => o + 1)}><ChevronRight size={17} /></button>
              </div>
            </div>
            <div className="week-grid">
              {days.map(d => {
                const key = dayKey(d)
                const done = runs.filter(r => r.start.startsWith(key))
                const plans = planned.filter(p => p.date === key)
                const isToday = key === todayKey
                const future = key > todayKey
                return (
                  <div key={key} className={`day${isToday ? ' today' : future ? ' future' : ''}`}>
                    <div className="day-top"><span>{isToday ? 'Today' : fmtDate(d, 'weekday')}</span><span className="num">{d.getDate()}</span></div>
                    <div className="day-items">
                      {done.map(r => (
                        <a key={r.id} className="day-run" href={`#/runs/${r.id}`}>
                          <b className="num">{fmtDist(r.distanceKm, 1)} {unit()}</b>{KIND_LABEL[r.kind]}
                        </a>
                      ))}
                      {plans.map(p => (
                        <div key={p.id} className="day-plan" title={planTip(p) || undefined}>
                          {p.kind === 'strength'
                            ? <><b>Strength</b>Lifts and jumps</>
                            : <><b className="num">{fmtDist(p.distanceKm, 1)} {unit()}</b>{SESSION_LABEL[p.kind]}</>}
                          {p.paceLo && p.paceHi && <small className="num">{fmtPace(p.paceLo)}–{fmtPace(p.paceHi)}</small>}
                          <button aria-label={`Remove planned ${SESSION_LABEL[p.kind].toLowerCase()}`} onClick={() => update({ planned: planned.filter(x => x.id !== p.id) })}><X size={14} /></button>
                        </div>
                      ))}
                      {isToday || future
                        ? <button className="day-add" aria-label={`Plan a run for ${fmtDate(d, 'long')}`} onClick={() => setPlanDay(key)}><Plus size={14} /> Plan</button>
                        : !done.length && <span className="day-none">No run</span>}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="legend">
              <span><i style={{ background: 'color-mix(in srgb, var(--lime) 30%, transparent)', borderColor: 'var(--lime)' }} />Done</span>
              <span><i style={{ background: 'rgba(240,70,138,.25)', borderColor: 'var(--pink)' }} />Today</span>
              <span><i style={{ borderStyle: 'dashed' }} />Planned</span>
            </div>
          </section>

          <div className="minis">
            <div className="mini" style={{ ['--c' as string]: 'var(--lime)' }}>
              <div className="mini-head"><b><span className="dot" />This week</b><span className="muted">{profile.weekStart ? 'Mon–Sun' : 'Sun–Sat'}</span></div>
              <div className="big num">{fmtDist(weekKm, 1)}<small>{unit()}</small></div>
              <p>{week.length} run{week.length === 1 ? '' : 's'}, {prevKm ? `${weekKm >= prevKm ? 'up' : 'down'} ${fmtDist(Math.abs(weekKm - prevKm), 1)} ${unit()} on last week` : 'none last week'}</p>
            </div>
            <div className="mini" style={{ ['--c' as string]: 'var(--cyan)' }}>
              <div className="mini-head"><b><span className="dot" />Road vs treadmill</b><span className="muted">30 days</span></div>
              <div className="big num">{monthKm ? Math.round(((monthKm - treadKm) / monthKm) * 100) : 0}<small>% outdoors</small></div>
              <div className="split">
                <i style={{ width: `${monthKm ? ((monthKm - treadKm) / monthKm) * 100 : 0}%`, ['--c' as string]: 'var(--cyan)' }} />
                <i style={{ flex: 1, ['--c' as string]: 'var(--z1)' }} />
              </div>
              <div className="keys num"><span><i style={{ ['--c' as string]: 'var(--cyan)' }} />{fmtDist(monthKm - treadKm, 1)} {unit()} road</span><span><i style={{ ['--c' as string]: 'var(--z1)' }} />{fmtDist(treadKm, 1)} {unit()} treadmill</span></div>
            </div>
            <div className="mini" style={{ ['--c' as string]: 'var(--amber)' }}>
              <div className="mini-head"><b><span className="dot" />Easy / hard split</b><span className="muted">30 days</span></div>
              {easyPct === null ? <p>No heart-rate data in the last 30 days.</p> : <>
                <div className="big num">{easyPct}<small>% easy</small></div>
                <div className="split"><i style={{ width: `${easyPct}%`, ['--c' as string]: 'var(--z2)' }} /><i style={{ flex: 1, ['--c' as string]: 'var(--amber)' }} /></div>
                <p>Time in zones 1–2 against zones 3–5. Around 80% easy is a common target.</p>
              </>}
            </div>
            <div className="mini" style={{ ['--c' as string]: 'var(--pink)' }}>
              <div className="mini-head"><b><span className="dot" />Run types</b><span className="muted">30 days</span></div>
              <div className="big num">{month.length}<small>run{month.length === 1 ? '' : 's'}</small></div>
              <div className="split">{kinds.map(k => <i key={k.kind} style={{ flex: k.n, ['--c' as string]: KIND_COLOR[k.kind] }} />)}</div>
              <div className="keys num">{kinds.map(k => <span key={k.kind}><i style={{ ['--c' as string]: KIND_COLOR[k.kind] }} />{k.n} {KIND_LABEL[k.kind].toLowerCase()}</span>)}</div>
            </div>
          </div>
        </div>

        <div className="stack">
          <TrainingPlan />

          <section className="card">
            <div className="between">
              <h2 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--amber)' }} />Fitness snapshot</h2>
              <a className="link" href="#/analytics">Analytics</a>
            </div>
            <div className="tiles">
              <Tile color="var(--violet)" label="VDOT" note={fit ? `From your ${fit.label} best` : 'Needs a timed run'} value={fit ? fit.vdot.toFixed(1) : '–'} />
              <Tile color="var(--pink)" label="VO₂ max" note="Watch estimate" value={vo2 ? vo2.toFixed(1) : '–'} unit={vo2 ? 'ml/kg/min' : ''} />
              <Tile color="var(--lime)" label="Easy run pace" note={`Last 2 months, ${easyRuns.length} run${easyRuns.length === 1 ? '' : 's'}`} value={easyRuns.length ? fmtPace(totalPace(easyRuns)) : '–'} unit={`/${unit()}`} />
              <Tile color="var(--cyan)" label="Weekly average" note="Last 4 weeks" value={fmtDist(weeklyAvg, 1)} unit={unit()} />
            </div>
          </section>

          <section className="card">
            <div className="between">
              <h2 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--pink)' }} />Latest runs</h2>
              <a className="link" href="#/runs">All runs</a>
            </div>
            {latest.length ? (
              <table className="latest">
                <thead><tr><th>When</th><th>Dist</th><th>Pace</th><th>Time</th><th>HR</th></tr></thead>
                <tbody>
                  {latest.map((r, i) => {
                    const before = prior(i)
                    // Pace change against the previous run of the same type, in the shown unit.
                    const diff = before ? Math.round((paceOf(r) - paceOf(before)) * (unit() === 'mi' ? 1.609344 : 1)) : 0
                    const gap = Math.abs(diff) < 60 ? `${Math.abs(diff)}s` : fmtDuration(Math.abs(diff))
                    return (
                      <tr key={r.id} onClick={() => { window.location.hash = `#/runs/${r.id}` }}>
                        <td><a href={`#/runs/${r.id}`}><b>{fmtDate(runDate(r))}</b><small>{r.surface === 'treadmill' ? 'Treadmill' : r.place}</small></a></td>
                        <td className="num"><b>{fmtDist(r.distanceKm)}</b> <span className="muted">{unit()}</span></td>
                        <td className="num"><b>{fmtPace(paceOf(r))}</b>{diff !== 0 && <small className={diff < 0 ? 'up' : 'down'} title={`${fmtSpan(diff)} per ${unit()} ${diff < 0 ? 'faster' : 'slower'} than your previous ${KIND_LABEL[r.kind].toLowerCase()}`}>{diff < 0 ? '−' : '+'}{gap}</small>}</td>
                        <td className="num"><b>{fmtDuration(r.movingSec)}</b></td>
                        <td className="num"><b>{r.avgHr ?? '–'}</b></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : (
              <div className="empty"><strong>No runs yet</strong>Add your first run to start filling this in.</div>
            )}
          </section>
        </div>
      </div>

      <HealthCharts />

      {adding && <AddRunModal onClose={() => setAdding(false)} />}
      {planDay && <PlanModal day={planDay} onClose={() => setPlanDay(null)} />}
    </>
  )
}

/** Hover text for a planned run: how to run it, its targets, and why it is there. */
function planTip(p: PlannedRun): string {
  return [
    p.note,
    p.paceLo && p.paceHi ? `Pace ${fmtPace(p.paceLo)}–${fmtPace(p.paceHi)} /${unit()}` : '',
    p.zone ? `Heart-rate zone ${p.zone}` : '',
    p.effort ? `Effort ${p.effort[0]}–${p.effort[1]} on the 6–20 scale (${effortWord(p.effort)})` : '',
    p.why,
  ].filter(Boolean).join('\n')
}

function Tile(p: { color: string; label: string; note: string; value: string; unit?: string }) {
  return (
    <div className="tile" style={{ ['--c' as string]: p.color }}>
      <div>
        <div className="label"><span className="dot" />{p.label}</div>
        <p>{p.note}</p>
      </div>
      <div className="big num">{p.value}{p.unit && <small>{p.unit}</small>}</div>
    </div>
  )
}

function NextRace({ next, last, today }: { next?: Race; last?: Race; today: Date }) {
  if (!next) {
    return (
      <section className="hero">
        <div className="empty">
          <strong>No race on the calendar</strong>
          Add your next race to see the countdown, goal pace and build-up here.
          <div><a className="btn primary" href="#/races"><Flag size={17} /> Go to races</a></div>
        </div>
      </section>
    )
  }
  const date = parseDay(next.date)
  const days = daysBetween(today, date)
  const span = last ? daysBetween(parseDay(last.date), date) : 0
  const pct = last && span > 0 ? Math.min(97, Math.max(3, (daysBetween(parseDay(last.date), today) / span) * 100)) : 0
  return (
    <section className="hero">
      <div className="between">
        <span className="pill"><Flag size={14} /> Next race · {next.priority} goal</span>
        <a className="link" href="#/races">Race calendar</a>
      </div>
      <h2 className="hero-title">{next.name}</h2>
      <div className="meta">
        <span><Route size={16} />{distanceName(next.distanceKm)}{next.distanceKm > 21 ? `, ${fmtDist(next.distanceKm, 1)} ${unit()}` : ''}</span>
        {next.location && <span><MapPin size={16} />{next.location}</span>}
        <span><Clock size={16} />{fmtDate(date, 'medium')}{next.startTime && `, ${fmtClock(next.startTime)}`}</span>
      </div>
      <div className="hero-mid">
        <div className="countdown">{days === 0 ? <b>Race day</b> : <><b className="num">{days}</b><span className="soft">day{days === 1 ? '' : 's'} to go</span></>}</div>
        {next.goalSec && (
          <div className="hero-stats">
            <div><div className="label">Goal time</div><div className="big num">{fmtDuration(next.goalSec)}</div></div>
            <div><div className="label">Target pace</div><div className="big num">{fmtPace(next.goalSec / next.distanceKm)}<small>/{unit()}</small></div></div>
          </div>
        )}
      </div>
      {last && (
        <>
          <div className="track" role="img" aria-label={`${Math.round(pct)}% of the way from ${last.name} to ${next.name}`}>
            <div className="track-fill" style={{ width: `${pct}%` }} />
            <span className="track-node" style={{ left: 0, background: 'var(--lime)' }} />
            <span className="track-node" style={{ left: '100%', background: 'var(--pink)' }} />
            <span className="track-node" style={{ left: `${pct}%`, background: '#fff', width: 14, height: 14 }} />
            <span className="track-now" style={{ left: `${pct}%` }}>Today</span>
          </div>
          <div className="track-ends">
            <div><b>{last.name}</b><span className="muted num">{fmtDate(parseDay(last.date))}{last.resultSec ? `, ${fmtDuration(last.resultSec)}` : ''}</span></div>
            <div><b>{next.name}</b><span className="muted num">{fmtDate(date)}</span></div>
          </div>
        </>
      )}
    </section>
  )
}

function PlanModal({ day, onClose }: { day: string; onClose: () => void }) {
  const { planned, profile, update } = useStore()
  const [kind, setKind] = useState<RunKind>('easy')
  const [distance, setDistance] = useState('5')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  function save() {
    const typed = Number(distance)
    if (!(typed > 0)) return setError('Enter the distance as a number greater than zero.')
    const km = profile.units === 'mi' ? typed * 1.609344 : typed
    update({ planned: [...planned, { id: `p${uid()}`, date: day, kind, distanceKm: km, note: note.trim() }] })
    onClose()
  }

  return (
    <Modal title={`Plan a run for ${fmtDate(parseDay(day), 'long')}`} submitLabel="Plan run" onClose={onClose} onSubmit={save}>
      <div className="form-2">
        <Field label="Type">
          <select className="select" value={kind} onChange={e => setKind(e.target.value as RunKind)}>
            {KINDS.filter(k => k !== 'race').map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </Field>
        <Field label="Distance" unit={profile.units}><input className="input" inputMode="decimal" value={distance} onChange={e => setDistance(e.target.value)} data-autofocus /></Field>
      </div>
      <Field label="Note" hint="Optional"><input className="input" value={note} onChange={e => setNote(e.target.value)} placeholder="Keep it conversational" /></Field>
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  )
}
