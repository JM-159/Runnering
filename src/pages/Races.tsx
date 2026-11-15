import { useEffect, useMemo, useRef, useState } from 'react'
import { BarChart3, Calendar, Check, Clock, Flag, MapPin, Pencil, Plus, Route, Trash2 } from 'lucide-react'
import { dayKey, daysBetween, fmtClock, fmtDate, fmtDist, fmtDuration, fmtPace, parseDay, parseDuration, unit, weeksApart } from '../lib/format'
import { checkSessions, marathonPaceStruggles } from '../lib/check'
import { findMethod } from '../lib/method'
import { READINESS_SOURCE, goalAdvice, raceReadiness, rangeText, roughTime, weeklyText, type Readiness } from '../lib/readiness'
import { records } from '../lib/stats'
import { uid, useStore } from '../lib/store'
import { EFFORTS, RACE_DISTANCES, distanceName, type Race } from '../lib/types'
import { Field, Modal, Seg } from '../components/ui'

/** A season label is at most this wide (its CSS max-width), plus a little room between two. */
const LABEL_W = 200
const LABEL_GAP = 12

const PRIORITY = {
  A: { color: 'var(--pink)', name: 'Goal race', note: 'Peak for this one' },
  B: { color: 'var(--violet)', name: 'Strong effort', note: 'Race it, short taper' },
  C: { color: 'var(--cyan)', name: 'Training', note: 'Run through it' },
}

export default function Races() {
  const { today, races, runs, saveRace, removeRace, plan, planned, health, profile, sessionRating, checkDismissed, update } = useStore()
  const [goalNote, setGoalNote] = useState<string | null>(null)
  // Marathon-pace long runs that went harder than planned, for the marathon range.
  const struggles = useMemo(() => {
    if (!plan) return 0
    const c = { planId: plan.id, planned, runs, health, profile, today, method: findMethod(plan.methodId), rating: sessionRating ?? {} }
    return marathonPaceStruggles(checkSessions(c), today)
  }, [plan, planned, runs, health, profile, today, sessionRating])
  /** The realistic range for a race: for the plan's goal race, with the plan's weekly distance. */
  const readyFor = (race: Race): Readiness | null => {
    let planWeeklyKm: number | undefined
    if (plan && plan.raceId === race.id) {
      const pre = plan.weeks.filter(w => w.kind !== 'taper' && w.kind !== 'race').slice(-12)
      if (pre.length) planWeeklyKm = pre.reduce((a, w) => a + w.targetKm, 0) / pre.length
    }
    return raceReadiness(race, { runs, races, today, planWeeklyKm, marathonPaceStruggles: struggles })
  }
  const setAside = new Set(checkDismissed ?? [])
  const [editing, setEditing] = useState<Race | 'new' | null>(null)
  const [finishing, setFinishing] = useState<Race | null>(null)
  // The season line's width in pixels, to tell whether two race names would collide.
  const seasonRef = useRef<HTMLDivElement>(null)
  const [seasonW, setSeasonW] = useState(800)
  useEffect(() => {
    const el = seasonRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setSeasonW(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [races.length])

  const todayKey = dayKey(today)
  const sorted = [...races].sort((a, b) => (a.date < b.date ? -1 : 1))
  const upcoming = sorted.filter(r => r.status === 'upcoming')
  const completed = sorted.filter(r => r.status === 'completed').reverse()
  const next = upcoming.find(r => r.date >= todayKey)
  const rest = upcoming.filter(r => r !== next)
  const ahead = upcoming.filter(r => r.date >= todayKey)

  const recs = records(runs)
  const bestFor = (km: number) => {
    const e = EFFORTS.find(x => Math.abs(x.km - km) < 0.3)
    return e ? recs[e.key]?.sec : undefined
  }
  const previous = (race: Race) => [...sorted].reverse().find(r => r.date < race.date)
  const remove = (race: Race) => { if (window.confirm(`Delete ${race.name}? This can't be undone.`)) removeRace(race.id) }

  // ---- season line: the last finished race, then everything still to come ----
  const line = [...completed.slice(0, 1), ...upcoming].sort((a, b) => (a.date < b.date ? -1 : 1))
  const first = line.length ? parseDay(line[0].date) : today
  const from = first < today ? first : today
  const lastDay = line.length ? parseDay(line[line.length - 1].date) : today
  const to = lastDay > today ? lastDay : today
  const span = Math.max(1, daysBetween(from, to))
  const at = (d: Date) => (daysBetween(from, d) / span) * 100
  // Races close together would print their names on top of each other, so a name that
  // would touch the one before it on the top row drops to a lower row. The space each name
  // takes is worked out in pixels: names near the ends line up with their node, the rest
  // are centred on it.
  const labelSpan = (pct: number): [number, number] => {
    const x = (pct / 100) * seasonW
    if (pct < 12) return [x - 15, x - 15 + LABEL_W]
    if (pct > 88) return [x + 15 - LABEL_W, x + 15]
    return [x - LABEL_W / 2, x + LABEL_W / 2]
  }
  const low = new Set<string>()
  let topEnd = -Infinity
  let lowEnd = -Infinity
  for (const r of line) {
    const [a, b] = labelSpan(at(parseDay(r.date)))
    if (a >= topEnd + LABEL_GAP || (a < lowEnd + LABEL_GAP && topEnd <= lowEnd)) topEnd = b
    else { low.add(r.id); lowEnd = b }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-title">Race calendar</h1>
          <p className="page-sub">Your upcoming races, goals and results in one place.</p>
        </div>
        <button className="btn primary" onClick={() => setEditing('new')}><Plus size={18} /> Add race</button>
      </header>

      {!races.length ? (
        <div className="card empty">
          <strong>No races yet</strong>
          Add a race to get a countdown, a target pace and a place for the result.
          <div><button className="btn primary" onClick={() => setEditing('new')}><Plus size={18} /> Add race</button></div>
        </div>
      ) : (
        <>
          <section className="card">
            <div className="between wrap">
              <h2 className="card-title">Season</h2>
              <div className="row wrap muted num" style={{ gap: 24, fontSize: 14 }}>
                <span><b style={{ color: 'var(--text)' }}>{ahead.length}</b> upcoming</span>
                <span><b style={{ color: 'var(--text)' }}>{completed.length}</b> completed</span>
                <span><b style={{ color: 'var(--text)' }}>{fmtDist(ahead.reduce((a, r) => a + r.distanceKm, 0), 1)} {unit()}</b> of racing ahead</span>
              </div>
            </div>
            <div className="season-wrap">
              <div className="season" ref={seasonRef} style={low.size ? { height: 142 } : undefined}>
                <div className="season-line" />
                {line.slice(1).map((r, i) => (
                  <span key={r.id} className="season-label muted" style={{ left: `${(at(parseDay(line[i].date)) + at(parseDay(r.date))) / 2}%`, top: -36 }}>
                    {weeksApart(parseDay(line[i].date), parseDay(r.date))}
                  </span>
                ))}
                <div className="season-today" style={{ left: `${at(today)}%` }}><span>Today</span></div>
                {line.map(r => {
                  const d = parseDay(r.date)
                  const days = daysBetween(today, d)
                  const color = r.status === 'completed' ? 'var(--lime)' : r === next ? 'var(--pink)' : 'var(--violet)'
                  // Names near either end line up with their node instead of spilling past the card.
                  const edge = at(d) < 12 ? ' start' : at(d) > 88 ? ' end' : ''
                  return (
                    <div key={r.id}>
                      <span className="season-node" style={{ left: `${at(d)}%`, ['--c' as string]: color }}>{r.status === 'completed' ? <Check size={14} strokeWidth={3} /> : <Flag size={12} strokeWidth={3} />}</span>
                      <span className={`season-label${edge}`} style={{ left: `${at(d)}%`, top: low.has(r.id) ? 94 : undefined }}>
                        <b>{r.name}</b>
                        <span className="num">{fmtDate(d)}, {r.status === 'completed' && r.resultSec ? fmtDuration(r.resultSec) : days === 0 ? 'today' : days > 0 ? `in ${days} days` : `${-days} days ago`}</span>
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>

          {next && (() => {
            const d = parseDay(next.date)
            const prev = previous(next)
            const best = bestFor(next.distanceKm)
            const p = PRIORITY[next.priority]
            const ready = readyFor(next)
            const advice = ready ? goalAdvice(next, ready, struggles) : null
            const adviceKey = `goal-${next.id}-${next.goalSec ?? 0}`
            return (
              <section className="card next-race" style={{ marginTop: 22 }}>
                <div>
                  <div className="row wrap">
                    <span className="tag" style={{ ['--c' as string]: 'var(--pink)', height: 30, padding: '0 12px' }}><Flag size={13} />Next race</span>
                    <span className="pill">{distanceName(next.distanceKm)}</span>
                  </div>
                  <h2>{next.name}</h2>
                  <div className="meta">
                    <span><Calendar size={16} />{fmtDate(d, 'medium')}</span>
                    {next.startTime && <span><Clock size={16} />Flag-off {fmtClock(next.startTime)}</span>}
                    {next.location && <span><MapPin size={16} />{next.location}</span>}
                  </div>
                  <div className="race-facts">
                    <div><div className="label">Distance</div><div className="big num">{fmtDist(next.distanceKm, 1)} {unit()}</div></div>
                    <div>
                      <div className="label">Goal time</div>
                      <div className="big num">{next.goalSec ? fmtDuration(next.goalSec) : 'None set'}</div>
                      <p className="num">{next.goalSec ? `${fmtPace(next.goalSec / next.distanceKm)}/${unit()}` : 'Edit the race to add one'}{best ? `, best is ${fmtDuration(best)}` : ''}</p>
                    </div>
                    <div>
                      <div className="label">Priority</div>
                      <div className="big row"><span className="prio" style={{ ['--c' as string]: p.color }}>{next.priority}</span>{p.name}</div>
                      <p>{p.note}</p>
                    </div>
                    {ready && (
                      <div>
                        <div className="label">Realistic</div>
                        <div className="big num">{roughTime(ready.mid)}</div>
                        <p className="num">{ready.high - ready.low >= 30 ? `${roughTime(ready.low)}–${roughTime(ready.high)}` : `${fmtPace(ready.mid / next.distanceKm)}/${unit()}`}</p>
                      </div>
                    )}
                    {prev && (
                      <div>
                        <div className="label">Since last race</div>
                        <div className="big num">{weeksApart(parseDay(prev.date), d)}</div>
                        <p>after {prev.name}</p>
                      </div>
                    )}
                  </div>
                  {ready && (
                    <ReadyNote
                      race={next}
                      ready={ready}
                      advice={advice && !setAside.has(adviceKey) ? advice : null}
                      note={goalNote}
                      onUse={sec => { saveRace({ ...next, goalSec: sec }); setGoalNote(`Your goal is now ${fmtDuration(sec)}. Rebuild your training plan to use it in race-pace sessions and race-week notes.`) }}
                      onKeep={() => update({ checkDismissed: [...(checkDismissed ?? []), adviceKey].slice(-40) })}
                    />
                  )}
                </div>
                <div className="days-go">
                  <div><b className="num">{daysBetween(today, d)}</b><span className="soft">days to go</span></div>
                  <div className="actions">
                    <a className="btn small primary" href={`#/races/${next.id}`}><Route size={15} />Race strategy</a>
                    <button className="btn small" onClick={() => setEditing(next)}><Pencil size={15} />Edit</button>
                    <button className="btn small" onClick={() => setFinishing(next)}><Check size={15} />Add result</button>
                    <button className="btn small danger" aria-label={`Delete ${next.name}`} onClick={() => remove(next)}><Trash2 size={15} /></button>
                  </div>
                </div>
              </section>
            )
          })()}

          {rest.length > 0 && (
            <>
              <div className="section-rule"><span className="label">Upcoming</span><span>{rest.length} more</span></div>
              {rest.map(r => {
                const d = parseDay(r.date)
                const days = daysBetween(today, d)
                return (
                  <article className="card race-row" key={r.id}>
                    <div className="cal"><small>{fmtDate(d, 'month')}</small><b className="num">{d.getDate()}</b><small>{fmtDate(d, 'weekday')}</small></div>
                    <div className="grow">
                      <h3><span className="truncate">{r.name}</span><span className="prio" style={{ ['--c' as string]: PRIORITY[r.priority].color }} title={PRIORITY[r.priority].name}>{r.priority}</span></h3>
                      <p className="muted">{[distanceName(r.distanceKm), r.startTime && `flag-off ${fmtClock(r.startTime)}`, r.location].filter(Boolean).join(', ')}</p>
                    </div>
                    <div className="right">
                      <div className="label">Goal</div>
                      <div className="big num">{r.goalSec ? fmtDuration(r.goalSec) : '–'}</div>
                      {r.goalSec && <p className="muted num" style={{ fontSize: 13 }}>{fmtPace(r.goalSec / r.distanceKm)}/{unit()}</p>}
                      {(() => {
                        const ready = readyFor(r)
                        return ready && <p className="muted num" style={{ fontSize: 13 }}>Realistic {roughTime(ready.mid)}</p>
                      })()}
                    </div>
                    <div className="right">
                      <div className="big num">{Math.abs(days)}</div>
                      <p className={days < 0 ? 'down' : 'muted'} style={{ fontSize: 13 }}>{days < 0 ? 'days ago, add the result' : 'days to go'}</p>
                    </div>
                    <RowActions race={r} onEdit={() => setEditing(r)} onFinish={() => setFinishing(r)} onDelete={() => remove(r)} />
                  </article>
                )
              })}
            </>
          )}

          {completed.length > 0 && (
            <>
              <div className="section-rule"><span className="label">Completed</span><span>{completed.length} race{completed.length === 1 ? '' : 's'}</span></div>
              {completed.map(r => {
                const d = parseDay(r.date)
                const diff = r.resultSec && r.goalSec ? r.resultSec - r.goalSec : null
                return (
                  <article className="card race-row" key={r.id}>
                    <div className="cal"><small>{fmtDate(d, 'month')}</small><b className="num">{d.getDate()}</b><small>{d.getFullYear()}</small></div>
                    <div className="grow">
                      <h3><span className="truncate">{r.name}</span><span className="prio" style={{ ['--c' as string]: PRIORITY[r.priority].color }} title={PRIORITY[r.priority].name}>{r.priority}</span></h3>
                      <p className="muted">{[distanceName(r.distanceKm), r.location].filter(Boolean).join(', ')}</p>
                    </div>
                    <div className="right">
                      <div className="label">Result</div>
                      <div className="big num">{r.resultSec ? fmtDuration(r.resultSec) : '–'}</div>
                      {r.resultSec && <p className="muted num" style={{ fontSize: 13 }}>{fmtPace(r.resultSec / r.distanceKm)}/{unit()}</p>}
                    </div>
                    <div className="right">
                      {diff !== null && <>
                        <div className={`big num ${diff <= 0 ? 'up' : 'down'}`} style={{ fontSize: 18 }}>{diff <= 0 ? '−' : '+'}{fmtDuration(Math.abs(diff))}</div>
                        <p className="muted num" style={{ fontSize: 13 }}>vs goal {fmtDuration(r.goalSec!)}</p>
                      </>}
                    </div>
                    <RowActions race={r} onEdit={() => setEditing(r)} onFinish={() => setFinishing(r)} onDelete={() => remove(r)} />
                  </article>
                )
              })}
            </>
          )}
        </>
      )}

      {editing && <RaceModal race={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSave={saveRace} />}
      {finishing && <ResultModal race={finishing} onClose={() => setFinishing(null)} onSave={saveRace} />}
    </>
  )
}

/** Where the realistic time comes from, and an offer to change a goal that is outside it. */
function ReadyNote({ race, ready, advice, note, onUse, onKeep }: {
  race: Race
  ready: Readiness
  advice: ReturnType<typeof goalAdvice>
  note: string | null
  onUse: (sec: number) => void
  onKeep: () => void
}) {
  const weekly = ready.weekly ? ` and ${weeklyText(ready)}` : ''
  return (
    <div className="race-ready">
      <p>
        Realistic: {rangeText(ready)}, from {ready.basis}{weekly} ({READINESS_SOURCE}). {ready.notes.join(' ')}
      </p>
      {advice && (
        <div className="race-advice">
          <p>
            {advice.kind === 'ahead'
              ? `Your goal of ${fmtDuration(race.goalSec!)} is faster than that range. A goal of ${fmtDuration(advice.suggestSec)} gives you a pace you can hold.`
              : `Your goal of ${fmtDuration(race.goalSec!)} is slower than that range, so you may be able to aim for about ${fmtDuration(advice.suggestSec)}.`}
          </p>
          <div className="row wrap">
            <button className="btn small primary" onClick={() => onUse(advice.suggestSec)}>Use {fmtDuration(advice.suggestSec)} as my goal</button>
            <button className="btn small" onClick={onKeep}>Keep my goal</button>
          </div>
        </div>
      )}
      {note && <p role="status">{note}</p>}
    </div>
  )
}

function RowActions({ race, onEdit, onFinish, onDelete }: { race: Race; onEdit: () => void; onFinish: () => void; onDelete: () => void }) {
  return (
    <div className="actions">
      {race.status === 'upcoming'
        ? <a className="icon-btn" href={`#/races/${race.id}`} aria-label={`Race strategy for ${race.name}`} title="Race strategy"><Route size={15} /></a>
        : <a className="icon-btn" href={`#/races/${race.id}`} aria-label={`Race review for ${race.name}`} title="Race review"><BarChart3 size={15} /></a>}
      <button className="icon-btn" aria-label={`Edit ${race.name}`} title="Edit" onClick={onEdit}><Pencil size={15} /></button>
      <button className="icon-btn" aria-label={`${race.status === 'completed' ? 'Change' : 'Add'} result for ${race.name}`} title={race.status === 'completed' ? 'Change result' : 'Add result'} onClick={onFinish}><Check size={16} /></button>
      <button className="icon-btn" aria-label={`Delete ${race.name}`} title="Delete" onClick={onDelete}><Trash2 size={15} /></button>
    </div>
  )
}

function RaceModal({ race, onClose, onSave }: { race: Race | null; onClose: () => void; onSave: (r: Race) => void }) {
  const preset = race ? RACE_DISTANCES.find(d => Math.abs(d.km - race.distanceKm) < 0.05) : RACE_DISTANCES[2]
  const [name, setName] = useState(race?.name ?? '')
  const [date, setDate] = useState(race?.date ?? '')
  const [startTime, setStartTime] = useState(race?.startTime ?? '06:00')
  const [location, setLocation] = useState(race?.location ?? '')
  const [dist, setDist] = useState(preset ? String(preset.km) : 'other')
  const [custom, setCustom] = useState(race && !preset ? String(race.distanceKm) : '')
  const [goal, setGoal] = useState(race?.goalSec ? fmtDuration(race.goalSec) : '')
  const [priority, setPriority] = useState<Race['priority']>(race?.priority ?? 'B')
  const [error, setError] = useState('')

  function save() {
    const km = dist === 'other' ? Number(custom) : Number(dist)
    const goalSec = goal.trim() ? parseDuration(goal) : null
    if (!name.trim()) return setError('Give the race a name.')
    if (!date) return setError('Pick the race date.')
    if (!(km > 0)) return setError('Enter the distance in km as a number greater than zero.')
    if (goal.trim() && !goalSec) return setError('Enter the goal time as h:mm:ss, for example 2:10:00.')
    onSave({
      id: race?.id ?? `r${uid()}`,
      name: name.trim(), date, startTime, location: location.trim(), distanceKm: km, goalSec, priority,
      status: race?.status ?? 'upcoming',
      resultSec: race?.resultSec ?? null,
    })
    onClose()
  }

  return (
    <Modal title={race ? 'Edit race' : 'Add a race'} submitLabel={race ? 'Save changes' : 'Add race'} onClose={onClose} onSubmit={save}>
      <Field label="Race name"><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Penang Bridge Half Marathon" data-autofocus /></Field>
      <div className="form-2">
        <Field label="Date"><input className="input" type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Flag-off"><input className="input" type="time" value={startTime} onChange={e => setStartTime(e.target.value)} /></Field>
        <Field label="Distance">
          <select className="select" value={dist} onChange={e => setDist(e.target.value)}>
            {RACE_DISTANCES.map(d => <option key={d.km} value={d.km}>{d.label}</option>)}
            <option value="other">Other distance</option>
          </select>
        </Field>
        {dist === 'other'
          ? <Field label="Distance in km" unit="km"><input className="input" inputMode="decimal" value={custom} onChange={e => setCustom(e.target.value)} /></Field>
          : <Field label="Location"><input className="input" value={location} onChange={e => setLocation(e.target.value)} placeholder="Penang" /></Field>}
        {dist === 'other' && <Field label="Location"><input className="input" value={location} onChange={e => setLocation(e.target.value)} /></Field>}
        <Field label="Goal time" hint="Optional, as h:mm:ss"><input className="input" value={goal} onChange={e => setGoal(e.target.value)} placeholder="2:10:00" /></Field>
      </div>
      <Seg label="Priority" value={priority} onChange={setPriority} options={[{ value: 'A', label: 'A · Goal race' }, { value: 'B', label: 'B · Strong effort' }, { value: 'C', label: 'C · Training' }]} />
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  )
}

function ResultModal({ race, onClose, onSave }: { race: Race; onClose: () => void; onSave: (r: Race) => void }) {
  const [time, setTime] = useState(race.resultSec ? fmtDuration(race.resultSec) : '')
  const [error, setError] = useState('')
  function save() {
    const sec = parseDuration(time)
    if (!sec || !time.includes(':')) return setError('Enter your finish time as h:mm:ss, for example 2:08:41.')
    onSave({ ...race, status: 'completed', resultSec: sec })
    onClose()
  }
  return (
    <Modal title={`Result for ${race.name}`} submitLabel="Save result" onClose={onClose} onSubmit={save}>
      <Field label="Finish time" hint={race.goalSec ? `Your goal was ${fmtDuration(race.goalSec)}.` : undefined}>
        <input className="input" value={time} onChange={e => setTime(e.target.value)} placeholder="2:08:41" data-autofocus />
      </Field>
      {race.status === 'completed' && (
        <button type="button" className="link" style={{ alignSelf: 'flex-start' }} onClick={() => { onSave({ ...race, status: 'upcoming', resultSec: null }); onClose() }}>
          Remove the result and move it back to upcoming
        </button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  )
}
