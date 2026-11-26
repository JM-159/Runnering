import { useState } from 'react'
import { Clock, Footprints, Info, LayoutGrid, Sun, Trophy } from 'lucide-react'
import { addDays, daysBetween, fmtDate, fmtDist, fmtDuration, fmtPace, fmtSpan, startOfWeek, unit } from '../lib/format'
import { heartbeatTrend, type HeartbeatTrend } from '../lib/heartbeat'
import { avg, fitness, lastDays, linearFit, monthBuckets, notNull, paceOf, records, runDate, sum, totalPace } from '../lib/stats'
import { useStore } from '../lib/store'
import { EFFORTS, type Run } from '../lib/types'
import { equivalentTime } from '../lib/vdot'

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'records', label: 'Records', icon: Trophy },
  { id: 'form', label: 'Form', icon: Footprints },
  { id: 'conditions', label: 'Conditions', icon: Sun },
]

const steady = (r: Run) => r.kind === 'easy' || r.kind === 'long' || r.kind === 'recovery'

const FORM = [
  { label: 'Cadence', unit: 'spm', dp: 0, up: true, why: 'Steps per minute. Quicker, lighter steps usually mean less braking.', get: (r: Run) => r.cadence },
  { label: 'Stride length', unit: 'm', dp: 2, up: true, why: 'Ground covered per step at easy effort.', get: (r: Run) => r.strideM },
  { label: 'Ground contact', unit: 'ms', dp: 0, up: false, why: 'Time each foot spends on the ground. Shorter is springier.', get: (r: Run) => r.gctMs },
  { label: 'Vertical oscillation', unit: 'cm', dp: 1, up: false, why: 'How much you bounce. Less bounce sends more energy forward.', get: (r: Run) => r.vertOscCm },
  { label: 'Vertical ratio', unit: '%', dp: 1, up: false, why: 'Bounce as a share of stride length.', get: (r: Run) => (r.vertOscCm && r.strideM ? r.vertOscCm / r.strideM : null) },
]

export default function Analytics({ tab = 'overview' }: { tab?: string }) {
  const { today, runs: all, profile } = useStore()
  const [treadmill, setTreadmill] = useState(true)
  const runs = treadmill ? all : all.filter(r => r.surface === 'outdoor')
  const active = TABS.some(t => t.id === tab) ? tab : 'overview'

  const recs = records(runs)
  const fit = fitness(recs)
  const recList = EFFORTS.map(e => ({ ...e, rec: recs[e.key] })).filter(e => e.rec)

  // ---- form: easy-effort runs only, so sessions don't skew the comparison ----
  const easy = runs.filter(steady)
  const months = monthBuckets(easy, today, 6)
  const form = FORM.map(m => {
    const now = avg(lastDays(easy, today, 60).map(m.get).filter(notNull))
    const before = avg(lastDays(easy, today, 60, 60).map(m.get).filter(notNull))
    const change = now - before
    const flat = isNaN(change) || Math.abs(change) < 0.5 * 10 ** -m.dp
    return { ...m, now, change, flat, good: !flat && change > 0 === m.up, series: months.map(b => avg(b.runs.map(m.get).filter(notNull))).filter(v => !isNaN(v)) }
  }).filter(m => !isNaN(m.now))
  // Outdoor easy runs of 4 km or more only, whatever the treadmill switch says: see heartbeat.ts.
  const beat = heartbeatTrend(all, today)
  const improving = form.filter(m => m.good).length + (beat.verdict === 'up' ? 1 : 0)
  const tracked = form.length + (beat.now != null ? 1 : 0)

  // ---- conditions ----
  const hot = lastDays(runs, today, 150).filter(r => steady(r) && r.tempC != null)
  const points = hot.map(r => ({ x: r.tempC!, y: paceOf(r) }))
  const heat = linearFit(points)

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-title">What's happening with my running?</h1>
          <p className="page-sub">Fitness, records and form, worked out from your runs.</p>
        </div>
        <label className="toggle">
          <input type="checkbox" checked={treadmill} onChange={e => setTreadmill(e.target.checked)} /><i />Include treadmill
        </label>
      </header>

      <div className="tabs" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} role="tab" className="tab" aria-selected={active === id} onClick={() => { window.location.hash = `#/analytics/${id}` }}>
            <Icon size={17} />{label}
            {id === 'records' && recList.length > 0 && <span className="count">{recList.length}</span>}
            {id === 'form' && tracked > 0 && <span className={`count${improving > tracked / 2 ? ' good' : ''}`}>{improving}/{tracked}</span>}
          </button>
        ))}
      </div>

      {!fit ? (
        <div className="card empty"><strong>Not enough runs yet</strong>Add a run of 1 km or more and your fitness numbers will appear here.</div>
      ) : active === 'overview' ? (
        <>
          <div className="an">
            <section className="card fit">
              <h2 className="card-title"><span className="dot" />Running fitness</h2>
              <p className="label" style={{ marginTop: 8 }}>Current VDOT, from your {fit.label} best</p>
              <div className="fit-num num">{fit.vdot.toFixed(1)}</div>
              <p className="soft">Equivalent race times at this fitness level:</p>
              <div className="equiv">
                {EFFORTS.slice(2).map(e => {
                  const eq = equivalentTime(fit.vdot, e.km)
                  const pr = recs[e.key]?.sec
                  const matched = pr && Math.abs(pr - eq) / eq < 0.01
                  return (
                    <div key={e.key} className={pr && !matched && pr > eq * 1.03 ? 'gap' : ''}>
                      <div className="label">{e.key === 'half' ? 'Half' : e.label}</div>
                      <b className="num">{fmtDuration(eq)}</b>
                      <small className="num">{!pr ? 'No record yet' : matched ? 'Matches your best' : `Best ${fmtDuration(pr)}`}</small>
                    </div>
                  )
                })}
              </div>
              <Vo2Trend runs={runs} today={today} />
            </section>

            <section className="card">
              <div className="between wrap">
                <h2 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--ink)' }} />VDOT by distance</h2>
                <div className="keys">
                  <span><i style={{ ['--c' as string]: 'var(--ink)' }} />Peak</span>
                  <span><i style={{ ['--c' as string]: 'var(--amber)' }} />Under potential</span>
                  <span><i style={{ ['--c' as string]: 'var(--z1)' }} />Close to peak</span>
                </div>
              </div>
              <div style={{ marginTop: 14 }}>
                {recList.map(e => {
                  const v = e.rec!.vdot
                  return (
                    <div className="vd" key={e.key}>
                      <span>{e.label}</span>
                      <div className={`vd-track${e.key === fit.key ? ' peak' : v < fit.vdot * 0.92 ? ' lag' : ''}`} style={{ ['--peak' as string]: '80%' }}>
                        <i style={{ width: `${Math.min(100, (v / fit.vdot) * 80)}%` }} />
                      </div>
                      <b className="num" style={e.key === fit.key ? { color: 'var(--ink)' } : v < fit.vdot * 0.92 ? { color: 'var(--amber)' } : undefined}>{v.toFixed(1)}</b>
                    </div>
                  )
                })}
              </div>
              <div className="note" style={{ ['--c' as string]: 'var(--amber)' }}>
                <Info size={18} aria-hidden="true" />
                <div>
                  <b>What is VDOT?</b>
                  <p>Jack Daniels' fitness number: the VO₂ max a race time is equivalent to. It adjusts for distance, so a 5 km and a marathon share one scale. The dashed line is your current VDOT, from your best effort of 5 km or more. Distances that fall well short of it show where fitness is lagging, usually endurance.</p>
                </div>
              </div>
            </section>
          </div>

          <EasyHard runs={runs} today={today} />

          <div className="three">
            <a className="card" href="#/analytics/records">
              <div className="label">Records</div>
              <div className="big num">{recList.length}<small>personal bests</small></div>
              <p>{newestRecord(recList, today)}</p>
            </a>
            <a className="card" href="#/analytics/form">
              <div className="label">Form</div>
              <div className={`big num${improving > tracked / 2 ? ' up' : ''}`}>{improving}/{tracked}<small>improving</small></div>
              <p>Tracked form measures trending the right way over the last 2 months.</p>
            </a>
            <a className="card" href="#/analytics/conditions">
              <div className="label">Conditions</div>
              <div className="big num" style={{ color: 'var(--amber)' }}>{heat ? `${heat.slope >= 0 ? '+' : '−'}${Math.abs(heat.slope).toFixed(1)}` : '–'}<small>s/{unit()} per °C</small></div>
              <p>How much each extra degree changes your easy pace.</p>
            </a>
          </div>
        </>
      ) : active === 'records' ? (
        <div className="cards">
          {recList.map(e => {
            const { sec, run, vdot } = e.rec!
            return (
              <a className="card" key={e.key} href={`#/runs/${run.id}`}>
                <div className="card-head"><span className="label">{e.label}</span>{e.key === fit.key && <span className="tag" style={{ ['--c' as string]: 'var(--pink)' }}>Peak fitness</span>}</div>
                <div className="rec-time num">{fmtDuration(sec)}</div>
                <p className="soft num">{fmtPace(sec / e.km)}/{unit()}, VDOT {vdot.toFixed(1)}</p>
                <div className="rec-foot"><span className="truncate">{run.name}</span><span className="num nowrap">{fmtDate(runDate(run), 'date')}</span></div>
              </a>
            )
          })}
          <Extremes runs={runs} weekStart={profile.weekStart} />
        </div>
      ) : active === 'form' ? (
        tracked ? (
          <div className="cards form-cards">
            {form.map(m => (
              <section className="card" key={m.label}>
                <div className="card-head">
                  <span className="label">{m.label}</span>
                  <span className={`tag`} style={{ ['--c' as string]: m.flat ? 'var(--muted)' : m.good ? 'var(--lime)' : 'var(--pink)' }}>{m.flat ? 'Steady' : m.good ? 'Improving' : 'Slipping'}</span>
                </div>
                <div className="rec-time num">{m.now.toFixed(m.dp)}<span className="unit">{m.unit}</span></div>
                <p className={`num ${m.flat ? 'muted' : m.good ? 'up' : 'down'}`}>{m.flat ? 'No change' : `${m.change > 0 ? '+' : '−'}${Math.abs(m.change).toFixed(m.dp)} ${m.unit}`} vs the 2 months before</p>
                <Spark values={m.series} color={m.flat ? 'var(--muted)' : m.good ? 'var(--lime)' : 'var(--pink)'} label={`${m.label} by month, last 6 months`} />
                <div className="rec-foot"><span>{m.why}</span></div>
              </section>
            ))}
            {beat.now != null && <HeartbeatCard t={beat} />}
          </div>
        ) : <div className="card empty"><strong>No form data in the last 2 months</strong>Cadence and stride come from a running watch. Runs added by hand don't include them.</div>
      ) : (
        <Conditions runs={hot} points={points} heat={heat} />
      )}
    </>
  )
}

const BANDS = [
  { label: 'Easy', zones: 'zones 1–2', from: 0, to: 2, color: 'var(--z2)' },
  { label: 'Moderate', zones: 'zone 3', from: 2, to: 3, color: 'var(--z3)' },
  { label: 'Hard', zones: 'zones 4–5', from: 3, to: 5, color: 'var(--z5)' },
]

/** The last 4 weeks' easy and hard running, counted by time in heart-rate zones and by sessions. */
function EasyHard({ runs, today }: { runs: Run[]; today: Date }) {
  const recent = lastDays(runs, today, 28)
  if (!recent.length) return null
  const zoned = recent.filter(r => r.zones)
  const total = sum(zoned, r => sum(r.zones!, z => z))
  const bands = BANDS.map(b => ({ ...b, sec: sum(zoned, r => sum(r.zones!.slice(b.from, b.to), z => z)) }))
  const hard = recent.filter(r => r.kind === 'tempo' || r.kind === 'intervals' || r.kind === 'race').length
  return (
    <section className="card easy-hard" style={{ marginTop: 18 }}>
      <h2 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--z2)' }} />Easy and hard, last 4 weeks</h2>
      <div className="eh-grid">
        <div>
          <p className="label">By time in heart-rate zones</p>
          {total > 0 ? (
            <>
              <div className="split" style={{ height: 12 }} role="img" aria-label={bands.map(b => `${b.label} ${Math.round((b.sec / total) * 100)}%`).join(', ')}>
                {bands.map(b => b.sec > 0 && <i key={b.label} style={{ flex: b.sec, ['--c' as string]: b.color }} />)}
              </div>
              {bands.map(b => (
                <div className="zone" key={b.label} style={{ ['--c' as string]: b.color }}>
                  <span className="name"><i />{b.label}</span>
                  <span className="muted">{b.zones}</span>
                  <span className="num">{fmtDuration(b.sec)}</span>
                  <span className="num muted">{Math.round((b.sec / total) * 100)}%</span>
                </div>
              ))}
            </>
          ) : <p className="muted">No heart-rate zones were recorded on these runs.</p>}
        </div>
        <div>
          <p className="label">By sessions</p>
          <div className="big num">{hard}<small>of {recent.length} runs</small></div>
          <p className="soft">were tempo runs, intervals or races ({Math.round((hard / recent.length) * 100)}%). The rest were easy, long or recovery runs.</p>
        </div>
      </div>
      <p className="muted eh-note">Seiler & Kjerland 2006 found that counting by time in zones and counting by sessions give different splits for the same training, so both are shown. 80/20 Running aims for about 80% easy.</p>
    </section>
  )
}

function newestRecord(list: { label: string; rec?: { run: Run } }[], today: Date) {
  const newest = [...list].sort((a, b) => (a.rec!.run.start < b.rec!.run.start ? 1 : -1))[0]
  if (!newest) return 'Finish a run to set your first record.'
  const days = daysBetween(runDate(newest.rec!.run), today)
  return `Newest: ${newest.label}, ${days === 0 ? 'today' : days < 60 ? `${days} days ago` : `${Math.round(days / 30)} months ago`}.`
}

function Extremes({ runs, weekStart }: { runs: Run[]; weekStart: 0 | 1 }) {
  const longest = runs.reduce<Run | null>((m, r) => (!m || r.distanceKm > m.distanceKm ? r : m), null)
  const weeks = new Map<number, number>()
  for (const r of runs) {
    const k = startOfWeek(runDate(r), weekStart).getTime()
    weeks.set(k, (weeks.get(k) ?? 0) + r.distanceKm)
  }
  const top = [...weeks].sort((a, b) => b[1] - a[1])[0]
  if (!longest || !top) return null
  return (
    <>
      <a className="card" href={`#/runs/${longest.id}`}>
        <div className="card-head"><span className="label">Longest run</span></div>
        <div className="rec-time num">{fmtDist(longest.distanceKm)}<span className="unit">{unit()}</span></div>
        <p className="soft num">{fmtDuration(longest.movingSec)} at {fmtPace(paceOf(longest))}/{unit()}</p>
        <div className="rec-foot"><span className="truncate">{longest.name}</span><span className="num nowrap">{fmtDate(runDate(longest), 'date')}</span></div>
      </a>
      <section className="card">
        <div className="card-head"><span className="label">Biggest week</span></div>
        <div className="rec-time num">{fmtDist(top[1], 1)}<span className="unit">{unit()}</span></div>
        <p className="soft num">{fmtDate(new Date(top[0]))} – {fmtDate(addDays(new Date(top[0]), 6))}</p>
        <div className="rec-foot"><span>Most distance in one calendar week</span></div>
      </section>
    </>
  )
}

function Vo2Trend({ runs, today }: { runs: Run[]; today: Date }) {
  const pts = monthBuckets(runs, today, 6)
    .map(m => ({ label: m.label, v: avg(m.runs.map(r => r.vo2max).filter(notNull)) }))
    .filter(p => !isNaN(p.v))
  if (pts.length < 2) return <p className="muted">VO₂ max trend appears once two months have watch estimates.</p>
  const W = 420, H = 110, lo = Math.min(...pts.map(p => p.v)) - 0.5, hi = Math.max(...pts.map(p => p.v)) + 0.5
  const x = (i: number) => 20 + (i / (pts.length - 1)) * (W - 40)
  const y = (v: number) => 24 + (1 - (v - lo) / (hi - lo)) * (H - 54)
  const change = pts[pts.length - 1].v - pts[0].v
  return (
    <>
      <div className="between" style={{ marginBottom: 6 }}>
        <span className="label">VO₂ max, last 6 months</span>
        <span className={`num ${Math.abs(change) < 0.25 ? 'muted' : change > 0 ? 'up' : 'down'}`} style={{ fontSize: 13.5 }}>
          {Math.abs(change) < 0.25 ? 'Steady' : `${change > 0 ? '↑' : '↓'} ${Math.abs(change).toFixed(1)} since ${pts[0].label}`}
        </span>
      </div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`VO2 max by month: ${pts.map(p => `${p.label} ${p.v.toFixed(1)}`).join(', ')}`}>
        <polyline points={pts.map((p, i) => `${x(i)},${y(p.v)}`).join(' ')} fill="none" stroke="var(--violet)" strokeWidth="2.5" strokeLinejoin="round" />
        {pts.map((p, i) => (
          <g key={p.label}>
            <circle cx={x(i)} cy={y(p.v)} r="4.5" fill="var(--violet)" stroke="var(--panel)" strokeWidth="2" />
            <text x={x(i)} y={y(p.v) - 11} textAnchor="middle" style={{ fill: 'var(--text)', fontWeight: 600 }}>{p.v.toFixed(1)}</text>
            <text x={x(i)} y={H - 4} textAnchor="middle">{p.label}</text>
          </g>
        ))}
      </svg>
    </>
  )
}

/** Distance per heartbeat on outdoor easy runs of 4 km or more, compared by the middle value. */
function HeartbeatCard({ t }: { t: HeartbeatTrend }) {
  const color = t.verdict === 'up' ? 'var(--lime)' : t.verdict === 'down' ? 'var(--pink)' : 'var(--muted)'
  const tag = { up: 'Improving', down: 'Slipping', flat: 'Steady', few: 'Too few runs' }[t.verdict]
  const runs = (n: number) => `${n} run${n === 1 ? '' : 's'}`
  return (
    <section className="card">
      <div className="card-head">
        <span className="label">Distance per heartbeat</span>
        <span className="tag" style={{ ['--c' as string]: color }}>{tag}</span>
      </div>
      <div className="rec-time num">{t.now!.toFixed(2)}<span className="unit">m</span></div>
      <p className={`num ${t.verdict === 'up' ? 'up' : t.verdict === 'down' ? 'down' : 'muted'}`}>
        {t.change == null
          ? `${runs(t.nNow)} in the last 2 months and ${runs(t.nBefore)} before: at least 3 each are needed to compare`
          : t.verdict === 'flat'
            ? `No real change vs the 2 months before (${runs(t.nNow)} and ${runs(t.nBefore)})`
            : `${t.change > 0 ? '+' : '−'}${Math.abs(t.change).toFixed(2)} m vs the 2 months before (${runs(t.nNow)} and ${runs(t.nBefore)})`}
      </p>
      <Spark values={t.months.map(m => m.value)} color={color} label={`Distance per heartbeat by month: ${t.months.map(m => `${m.label} ${m.value.toFixed(2)} m from ${runs(m.runs)}`).join(', ')}`} />
      {t.months.length > 0 && t.months[t.months.length - 1].label !== t.thisMonth && (
        <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>The line ends in {t.months[t.months.length - 1].label}: later months have fewer than 2 runs that count.</p>
      )}
      <div className="rec-foot">
        <span>Metres covered per heartbeat on outdoor easy runs of 4 km or more. It rises as aerobic fitness builds; a lasting drop can be an early sign of tiredness or illness. Hilly routes lower it.</span>
      </div>
    </section>
  )
}

function Spark({ values, color, label }: { values: number[]; color: string; label: string }) {
  if (values.length < 2) return null
  const W = 280, H = 56, lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1
  const pt = (v: number, i: number) => `${4 + (i / (values.length - 1)) * (W - 8)},${6 + (1 - (v - lo) / span) * (H - 12)}`
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} style={{ marginTop: 14 }} role="img" aria-label={label}>
      <polyline points={values.map(pt).join(' ')} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={pt(values[values.length - 1], values.length - 1).split(',')[0]} cy={pt(values[values.length - 1], values.length - 1).split(',')[1]} r="4" fill={color} />
    </svg>
  )
}

const SLOTS = [
  { label: 'Before 7 AM', from: 0, to: 7 },
  { label: '7 to 10 AM', from: 7, to: 10 },
  { label: '10 AM to 4 PM', from: 10, to: 16 },
  { label: '4 to 7 PM', from: 16, to: 19 },
  { label: 'After 7 PM', from: 19, to: 24 },
]

function Conditions({ runs, points, heat }: { runs: Run[]; points: { x: number; y: number }[]; heat: ReturnType<typeof linearFit> }) {
  if (points.length < 3 || !heat) {
    return <div className="card empty"><strong>Not enough outdoor runs with a temperature yet</strong>Once a few easy outdoor runs have a recorded temperature, this shows how heat affects your pace.</div>
  }
  const W = 620, H = 320, L = 52, R = 16, T = 16, B = 40
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  const x0 = Math.min(...xs) - 1, x1 = Math.max(...xs) + 1
  const y0 = Math.floor((Math.min(...ys) - 8) / 15) * 15, y1 = Math.ceil((Math.max(...ys) + 8) / 15) * 15
  const sx = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R)
  const sy = (v: number) => T + ((v - y0) / (y1 - y0)) * (H - T - B) // slower pace lower on the chart
  const yTicks = Array.from({ length: Math.round((y1 - y0) / 15) + 1 }, (_, i) => y0 + i * 15).filter((_, i, a) => a.length <= 7 || i % 2 === 0)
  const xTicks = Array.from({ length: Math.floor(x1) - Math.ceil(x0) + 1 }, (_, i) => Math.ceil(x0) + i).filter(v => v % 2 === 0)
  const fitY = (v: number) => heat.intercept + heat.slope * v

  const slots = SLOTS.map(s => {
    const rs = runs.filter(r => { const h = runDate(r).getHours(); return h >= s.from && h < s.to })
    return { ...s, n: rs.length, pace: totalPace(rs), temp: avg(rs.map(r => r.tempC).filter(notNull)) }
  }).filter(s => s.n)
  // One quick run shouldn't crown a time slot: prefer slots with at least 3 runs.
  const solid = slots.filter(s => s.n >= 3)
  const best = Math.min(...(solid.length ? solid : slots).map(s => s.pace))
  const bestSlot = slots.find(s => s.pace === best)!
  // A slot can be quicker on paper from just a run or two; say so rather than hide it.
  const thin = slots.filter(s => s.pace < best).sort((a, b) => a.pace - b.pace)[0]
  const worst = Math.max(...slots.map(s => s.pace))
  const cost10 = heat.slope * 21.0975 * 5

  return (
    <div className="cond">
      <section className="card">
        <div className="between wrap">
          <h2 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--amber)' }} />Easy pace against temperature</h2>
          <span className="muted" style={{ fontSize: 13 }}>{points.length} outdoor easy and long runs, last 5 months</span>
        </div>
        <div className="big num" style={{ color: 'var(--amber)', margin: '18px 0 4px' }}>{heat.slope >= 0 ? '+' : '−'}{Math.abs(heat.slope).toFixed(1)}<small>s/{unit()} per °C</small></div>
        <p className="soft" style={{ maxWidth: '70ch', marginBottom: 18 }}>
          {heat.slope > 0.5
            ? `Heat costs you pace at the same effort. Over a half marathon, 5°C warmer works out to about ${fmtSpan(cost10)} slower.`
            : 'Temperature has had little effect on your easy pace so far.'}
        </p>
        <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Scatter plot of pace against temperature. Pace changes by ${heat.slope.toFixed(1)} seconds per kilometre for each degree.`}>
          {yTicks.map(t => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={sy(t)} y2={sy(t)} stroke="var(--line)" />
              <text x={L - 10} y={sy(t) + 4} textAnchor="end">{fmtPace(t)}</text>
            </g>
          ))}
          {xTicks.map(t => <text key={t} x={sx(t)} y={H - B + 20} textAnchor="middle">{t}°</text>)}
          <text x={(L + W - R) / 2} y={H - 2} textAnchor="middle">Temperature at the start, °C</text>
          {points.map((p, i) => <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r="4.5" fill="var(--cyan)" fillOpacity="0.55" stroke="var(--cyan)" strokeWidth="1" />)}
          <line x1={sx(x0)} y1={sy(fitY(x0))} x2={sx(x1)} y2={sy(fitY(x1))} stroke="var(--amber)" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
        <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>Pace per {unit()} on the left, faster at the top. The line is the best straight fit through your runs.</p>
      </section>

      <section className="card">
        <h2 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--cyan)' }} />Time of day</h2>
        <p className="muted" style={{ fontSize: 14, margin: '6px 0 14px' }}>Average pace of the same runs by start time.</p>
        {slots.map(s => (
          <div className="tod" key={s.label}>
            <span>{s.label}<small className="muted" style={{ display: 'block' }}>{s.n} run{s.n === 1 ? '' : 's'}{!isNaN(s.temp) && `, ${Math.round(s.temp)}°C`}</small></span>
            <div className="meter" style={{ height: 8 }}><i style={{ width: `${worst === best ? 100 : 100 - ((s.pace - best) / (worst - best)) * 60}%`, ['--c' as string]: s.pace === best ? 'var(--lime)' : 'var(--violet)' }} /></div>
            <span className="num" style={s.pace === best ? { color: 'var(--lime)', fontWeight: 600 } : undefined}>{fmtPace(s.pace)}/{unit()}</span>
          </div>
        ))}
        <div className="note" style={{ ['--c' as string]: 'var(--lime)' }}>
          <Clock size={18} aria-hidden="true" />
          <div>
            <b>Your fastest window</b>
            <p>
              {bestSlot.label}, across {bestSlot.n} run{bestSlot.n === 1 ? '' : 's'}. Runs started then have been your quickest at easy effort.
              {thin && ` ${thin.label} looks quicker, but from only ${thin.n} run${thin.n === 1 ? '' : 's'}.`}
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}
