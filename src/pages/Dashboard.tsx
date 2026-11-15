import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Clock, Flag, Footprints, Plus, Route, X, Zap } from 'lucide-react'
import { addDays, dayKey, daysBetween, fmtClock, fmtDate, fmtDist, fmtDuration, fmtPace, fmtSpan, parseDay, startOfWeek, unit } from '../lib/format'
import { fitness, hrZones, lastDays, monthBuckets, paceOf, records, sum, totalPace } from '../lib/stats'
import { uid, useStore } from '../lib/store'
import { KIND_LABEL, distanceName, sessionName, type PlannedRun, type Race, type RaceStrategy, type Run, type RunKind } from '../lib/types'
import { SCHEMES, planRace } from '../lib/strategy'
import { effortWord } from '../lib/plan'
import { AddRunModal, Field, KIND_COLOR, KINDS, Modal, SyncButton, SyncStatus } from '../components/ui'
import HealthCharts from '../components/HealthCharts'
import { Wordmark } from '../components/Logo'
import TrainingPlan, { ReadinessNotice, SingleRunNotice } from '../components/TrainingPlan'

const km = (n: number, dp = 1) => `${fmtDist(n, dp)} ${unit()}`

/** "Today", "Tomorrow" or "Thursday". */
function whenWord(date: string, today: Date): string {
  const d = daysBetween(today, parseDay(date))
  if (d === 0) return 'Today'
  if (d === 1) return 'Tomorrow'
  return fmtDate(parseDay(date), d < 7 ? 'weekday' : 'medium')
}

export default function Dashboard() {
  const { today, runs, races, planned, profile, update, source, sync, plan, strategies } = useStore()
  const [adding, setAdding] = useState(false)
  const [planDay, setPlanDay] = useState<string | null>(null)
  const [weekOffset, setWeekOffset] = useState(0)

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const todayKey = dayKey(today)
  const ranToday = runs.some(r => r.start.startsWith(todayKey))

  // ---- this week ----
  const thisWeekStart = startOfWeek(today, profile.weekStart)
  const weekStart = addDays(thisWeekStart, weekOffset * 7)
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const week = lastDays(runs, addDays(thisWeekStart, 6), 7)
  const prevWeek = lastDays(runs, addDays(thisWeekStart, -1), 7)
  const weekKm = sum(week, r => r.distanceKm)
  const prevKm = sum(prevWeek, r => r.distanceKm)
  const planWeekIdx = plan ? plan.weeks.findIndex(w => w.start === dayKey(thisWeekStart)) : -1
  const planWeek = planWeekIdx >= 0 ? plan!.weeks[planWeekIdx] : null
  const planOn = !!plan && plan.end >= todayKey

  // ---- summary cards ----
  const month = lastDays(runs, today, 30)
  const monthKm = sum(month, r => r.distanceKm)
  const treadKm = sum(month.filter(r => r.surface === 'treadmill'), r => r.distanceKm)
  const easySec = sum(month, r => (r.zones ? r.zones[0] + r.zones[1] : 0))
  const hardSec = sum(month, r => (r.zones ? r.zones[2] + r.zones[3] + r.zones[4] : 0))
  const easyPct = easySec + hardSec ? Math.round((easySec / (easySec + hardSec)) * 100) : null
  const kinds = KINDS.map(k => ({ kind: k, n: month.filter(r => r.kind === k).length })).filter(k => k.n).sort((a, b) => b.n - a.n)

  // ---- the next run ----
  const next = planned
    .filter(p => p.kind !== 'strength' && (p.date > todayKey || (p.date === todayKey && !ranToday)))
    .sort((a, b) => (a.date < b.date ? -1 : 1))[0]
  const planFrom = ranToday ? dayKey(addDays(today, 1)) : todayKey

  const fit = fitness(records(runs))
  const firstName = profile.name.split(' ')[0] || 'runner'
  const subtitle = planOn && planWeekIdx >= 0
    ? `Week ${planWeekIdx + 1} of ${plan!.weeks.length}${plan!.raceName ? `, building to ${plan!.raceName}` : ''}`
    : fmtDate(today, 'long')

  return (
    <>
      <header className="page-head">
        <div>
          <Wordmark width={208} className="head-logo" />
          <h1 className="page-title">{greeting}, {firstName}</h1>
          <p className="page-sub">{subtitle}</p>
        </div>
        <div className="head-actions">
          <div className="row wrap">
            <span className="pill"><CalendarDays size={16} aria-hidden="true" />{fmtDate(today, 'medium')}</span>
            {fit && <span className="pill"><Zap size={16} aria-hidden="true" />VDOT {fit.vdot.toFixed(1)}</span>}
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
          <div className="dash-row">
            <section className="card tw" aria-labelledby="tw-title">
              <div className="between">
                <div className="row">
                  <span className="card-icon"><Footprints size={16} aria-hidden="true" /></span>
                  <h2 id="tw-title" className="card-title">This week</h2>
                </div>
                <a className="arrow-btn" href="#/runs" aria-label="Open run history"><ArrowUpRight size={18} /></a>
              </div>
              <div>
                <div className="tw-num num"><b>{fmtDist(weekKm, 1)}</b><span>{unit()}</span></div>
                <p className="muted" style={{ fontSize: 13.5, marginTop: 6 }}>
                  {planWeek ? `of ${km(planWeek.targetKm)} planned` : `${week.length} run${week.length === 1 ? '' : 's'}, ${km(prevKm)} last week`}
                </p>
              </div>
              <WeekBar done={weekKm} total={planWeek ? planWeek.targetKm : Math.max(weekKm, prevKm)} planned={!!planWeek} />
            </section>

            <NextRun next={next} today={today} />

            <section className="plan-circle" aria-label="Plan a run">
              <span className="bubble">Add a run of your own to the calendar</span>
              <div className="ring">
                Plan a run
                <button className="plus-btn" aria-label={`Plan a run for ${fmtDate(parseDay(planFrom), 'long')}`} onClick={() => setPlanDay(planFrom)}><Plus size={20} /></button>
              </div>
            </section>
          </div>

          <DistanceChart />

          <section className="card" id="week" aria-labelledby="week-title">
            <div className="between wrap">
              <div className="row">
                <span className="card-icon"><CalendarDays size={16} aria-hidden="true" /></span>
                <h2 id="week-title" className="card-title">{weekOffset === 0 ? 'This week' : weekOffset === -1 ? 'Last week' : weekOffset === 1 ? 'Next week' : 'Week'}</h2>
              </div>
              <div className="row">
                <button className="icon-btn" aria-label="Previous week" onClick={() => setWeekOffset(o => o - 1)}><ChevronLeft size={17} /></button>
                <span className="num" style={{ fontSize: 13.5, fontWeight: 500 }}>{fmtDate(days[0])} – {fmtDate(days[6])}</span>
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
                  <div key={key} className={`day${isToday ? ' today' : ''}`}>
                    <div className="day-top"><span className="num">{isToday ? 'Today' : `${fmtDate(d, 'weekday')} ${d.getDate()}`}</span></div>
                    <div className="day-items">
                      {done.map(r => (
                        <a key={r.id} className="day-run" href={`#/runs/${r.id}`}>
                          <b className="num">{km(r.distanceKm)}</b>{KIND_LABEL[r.kind]}
                        </a>
                      ))}
                      {plans.map(p => (
                        <div key={p.id} className={`day-plan k-${p.kind}`} title={planTip(p) || undefined}>
                          {p.kind === 'strength'
                            ? <><b>Strength</b>Lifts and jumps</>
                            : <><b className="num">{km(p.distanceKm)}</b>{sessionName(p)}</>}
                          {p.paceLo && p.paceHi && <small className="num">{fmtPace(p.paceLo)}–{fmtPace(p.paceHi)}</small>}
                          <button aria-label={`Remove planned ${sessionName(p).toLowerCase()}`} onClick={() => update({ planned: planned.filter(x => x.id !== p.id) })}><X size={14} /></button>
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
              <span><i style={{ background: 'var(--ink)' }} />Done</span>
              <span><i style={{ background: '#fff' }} />Planned</span>
              <span><i style={{ background: 'var(--accent)' }} />Long run</span>
              <span><i style={{ borderStyle: 'dashed', borderColor: '#8e9186' }} />Strength</span>
            </div>
          </section>

          <TrainingPlan />

          <div className="minis">
            <div className="mini">
              <div className="mini-head"><b><span className="dot" style={{ ['--c' as string]: 'var(--cyan)' }} />Road vs treadmill</b><span className="muted">30 days</span></div>
              <div className="big num">{monthKm ? Math.round(((monthKm - treadKm) / monthKm) * 100) : 0}<small>% outdoors</small></div>
              <div className="split">
                <i style={{ width: `${monthKm ? ((monthKm - treadKm) / monthKm) * 100 : 0}%`, ['--c' as string]: 'var(--cyan)' }} />
                <i style={{ flex: 1, ['--c' as string]: 'var(--panel-3)' }} />
              </div>
              <div className="keys num"><span><i style={{ ['--c' as string]: 'var(--cyan)' }} />{km(monthKm - treadKm)} road</span><span><i style={{ ['--c' as string]: 'var(--panel-3)' }} />{km(treadKm)} treadmill</span></div>
            </div>
            <div className="mini">
              <div className="mini-head"><b><span className="dot" style={{ ['--c' as string]: 'var(--z2)' }} />Easy / hard split</b><span className="muted">30 days</span></div>
              {easyPct === null ? <p>No heart-rate data in the last 30 days.</p> : <>
                <div className="big num">{easyPct}<small>% easy</small></div>
                <div className="split"><i style={{ width: `${easyPct}%`, ['--c' as string]: 'var(--z2)' }} /><i style={{ flex: 1, ['--c' as string]: 'var(--amber)' }} /></div>
                <p>Time in zones 1–2 against zones 3–5. Around 80% easy is a common target.</p>
              </>}
            </div>
            <div className="mini">
              <div className="mini-head"><b><span className="dot" style={{ ['--c' as string]: 'var(--ink)' }} />Run types</b><span className="muted">30 days</span></div>
              <div className="big num">{month.length}<small>run{month.length === 1 ? '' : 's'}</small></div>
              <div className="split">{kinds.map(k => <i key={k.kind} style={{ flex: k.n, ['--c' as string]: KIND_COLOR[k.kind] }} />)}</div>
              <div className="keys num">{kinds.map(k => <span key={k.kind}><i style={{ ['--c' as string]: KIND_COLOR[k.kind] }} />{k.n} {KIND_LABEL[k.kind].toLowerCase()}</span>)}</div>
            </div>
          </div>
        </div>

        <aside className="stack side">
          <RecentRuns runs={runs} />
          <MonthCalendar />
          <NextRace races={races} today={today} strategies={strategies} />
          <section className="card" aria-labelledby="fit-title">
            <div className="between">
              <div className="row">
                <span className="card-icon"><Zap size={16} aria-hidden="true" /></span>
                <h2 id="fit-title" className="card-title">Fitness</h2>
              </div>
              <a className="link" href="#/analytics">Analytics</a>
            </div>
            <FitnessTiles runs={runs} today={today} />
          </section>
        </aside>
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

/** Distance done this week against the plan's target, or against last week. */
function WeekBar({ done, total, planned }: { done: number; total: number; planned: boolean }) {
  const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0
  const left = Math.max(0, total - done)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="tw-bar" role="img" aria-label={`${Math.round(pct)}% of ${planned ? "this week's planned distance" : "last week's distance"} done`}>
        {pct > 0 && <i className="done" style={{ width: `${pct}%` }} />}
        {pct < 100 && <i style={{ flex: 1 }} />}
      </div>
      <div className="keys2 num">
        <span><i style={{ ['--c' as string]: 'var(--accent)', ['--b' as string]: 'var(--ink)' }} />Done</span>
        {planned && left > 0.05 && <span><i />{km(left)} to go</span>}
        {!planned && <span><i />Last week</span>}
      </div>
    </div>
  )
}

function NextRun({ next, today }: { next?: PlannedRun; today: Date }) {
  const { profile } = useStore()
  const zones = profile.maxHr > profile.restingHr ? hrZones(profile) : null
  const scrollToWeek = () => document.getElementById('week')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  return (
    <section className="card next lime" aria-labelledby="next-title">
      <div className="row">
        <span className="round-icon"><Footprints size={18} aria-hidden="true" /></span>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <h2 id="next-title" className="card-title">Next run</h2>
          <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{next ? `${whenWord(next.date, today)}, ${fmtDate(parseDay(next.date), 'medium')}` : 'Nothing planned yet'}</span>
        </div>
      </div>
      {next ? (
        <div>
          <p className="next-title num">{sessionName(next)}, {km(next.distanceKm)}</p>
          {next.note && <p>{next.note.split('. ')[0].replace(/\.$/, '')}.</p>}
        </div>
      ) : (
        <div>
          <p className="next-title">Plan your next run</p>
          <p>Set up a training plan below, or plan a run on any day of the week.</p>
        </div>
      )}
      <div className="between" style={{ alignItems: 'flex-end' }}>
        <div className="chips num">
          {next?.paceLo && next.paceHi && <span>{fmtPace(next.paceLo)}–{fmtPace(next.paceHi)} /{unit()}</span>}
          {next?.zone && <span>Zone {next.zone}{zones ? `, ${zones[next.zone - 1].lo}–${zones[next.zone - 1].hi} bpm` : ''}</span>}
          {next?.effort && <span>Effort {effortWord(next.effort)}</span>}
        </div>
        <button className="arrow-btn solid" aria-label="Show it in the week" onClick={scrollToWeek}><ArrowUpRight size={18} /></button>
      </div>
    </section>
  )
}

interface MonthBar { key: string; label: string; km: number; longest: number; now: boolean; race: boolean }

/** Distance by month: the plan's months ahead when there is a plan, else the last 12 months. */
function DistanceChart() {
  const { today, runs, planned, plan, races } = useStore()
  const todayKey = dayKey(today)
  const planOn = !!plan && plan.end >= todayKey
  const ranToday = runs.some(r => r.start.startsWith(todayKey))
  const monthKey = (k: string) => k.slice(0, 7)

  const bars: MonthBar[] = useMemo(() => {
    if (!planOn) {
      return monthBuckets(runs, today, 12).map((m, i, all) => ({
        key: m.key, label: m.label, km: sum(m.runs, r => r.distanceKm),
        longest: Math.max(0, ...m.runs.map(r => r.distanceKm)), now: i === all.length - 1, race: false,
      }))
    }
    const out: MonthBar[] = []
    const end = parseDay(plan!.end)
    for (let d = new Date(today.getFullYear(), today.getMonth(), 1); d <= end && out.length < 14; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const key = dayKey(d).slice(0, 7)
      const done = runs.filter(r => r.start.startsWith(key))
      const ahead = planned.filter(p => p.kind !== 'strength' && monthKey(p.date) === key && (p.date > todayKey || (p.date === todayKey && !ranToday)))
      const raced = races.filter(r => r.status === 'upcoming' && monthKey(r.date) === key && r.date >= todayKey && r.date <= plan!.end)
      out.push({
        key, label: fmtDate(d, 'month'),
        km: sum(done, r => r.distanceKm) + sum(ahead, p => p.distanceKm),
        longest: Math.max(0, ...done.map(r => r.distanceKm), ...ahead.map(p => p.distanceKm), ...raced.map(r => r.distanceKm)),
        now: out.length === 0,
        race: !!plan!.raceId && monthKey(plan!.end) === key,
      })
    }
    return out
  }, [planOn, plan, runs, planned, races, today, todayKey, ranToday])

  const top = Math.max(1, ...bars.map(b => b.km))
  const topLong = Math.max(1, ...bars.map(b => b.longest))
  const points = bars.map((b, i) => `${i * 100 + 50},${Math.round(190 - (b.longest / topLong) * 160 - 12)}`).join(' ')
  const title = planOn ? 'Planned distance by month' : 'Distance by month'

  return (
    <section className="chart-card dark" aria-labelledby="dist-title">
      <div className="chart-main">
        <div className="between wrap">
          <h2 id="dist-title" className="card-title">{title}</h2>
          <div className="keys2">
            <span><i style={{ ['--c' as string]: '#f1f2ee', borderRadius: 3 }} />{planOn ? 'Planned km' : 'Km run'}</span>
            <span><span className="line-key" />Longest run{planOn ? ' or race' : ''}</span>
          </div>
        </div>
        <div className="mbars-wrap">
          <div className="mbars" aria-hidden="true">
            {bars.map(b => <i key={b.key} className={b.now ? 'now' : b.race ? 'race' : undefined} style={{ height: `${Math.max(4, (b.km / top) * 100)}%` }} />)}
          </div>
          {bars.length > 1 && (
            <svg className="mline" viewBox={`0 0 ${bars.length * 100} 190`} preserveAspectRatio="none" aria-hidden="true">
              <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
          <div className="mlabels" aria-hidden="true">{bars.map(b => <span key={b.key} className={b.now ? 'now' : undefined}>{b.label}</span>)}</div>
          <table className="sr-only">
            <caption>{title}</caption>
            <thead><tr><th>Month</th><th>Distance</th><th>Longest run</th></tr></thead>
            <tbody>{bars.map(b => <tr key={b.key}><td>{b.label}</td><td>{km(b.km, 0)}</td><td>{km(b.longest)}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
      <ChartStats planOn={planOn} bars={bars} />
    </section>
  )
}

function ChartStats({ planOn, bars }: { planOn: boolean; bars: MonthBar[] }) {
  const { plan, planned, runs, today } = useStore()
  const both = (dates: string[]) => {
    const shown = dates.slice(0, 2).map(d => fmtDate(parseDay(d)))
    return shown.length > 1 ? `${shown.join(' and ')}${dates.length > 2 ? ' and more' : ''}` : shown[0] ?? ''
  }
  let rows: { icon: 'up' | 'run' | 'down'; title: string; sub: string; value: string }[]
  if (planOn && plan) {
    const peak = Math.max(...plan.weeks.map(w => w.targetKm))
    const sessions = planned.filter(p => p.planId === plan.id && p.kind !== 'strength')
    const longest = Math.max(0, ...sessions.map(p => p.distanceKm))
    const taper = plan.weeks.find(w => w.kind === 'taper' || w.kind === 'race')
    const taperWeeks = plan.weeks.filter(w => w.kind === 'taper' || w.kind === 'race').length
    rows = [
      { icon: 'up', title: 'Peak week', sub: both(plan.weeks.filter(w => w.targetKm === peak).map(w => w.start)), value: km(peak, 0) },
      { icon: 'run', title: 'Longest run', sub: both(sessions.filter(p => p.distanceKm === longest).map(p => p.date)), value: km(longest, 0) },
      taper
        ? { icon: 'down', title: 'Taper', sub: `From ${fmtDate(parseDay(taper.start))}`, value: `${taperWeeks} week${taperWeeks === 1 ? '' : 's'}` }
        : { icon: 'down', title: 'Plan ends', sub: fmtDate(parseDay(plan.end), 'medium'), value: `${plan.weeks.length} weeks` },
    ]
  } else {
    const year = lastDays(runs, today, 365)
    const best = bars.reduce((a, b) => (b.km > a.km ? b : a), bars[0])
    const longest = year.reduce<Run | null>((a, r) => (!a || r.distanceKm > a.distanceKm ? r : a), null)
    rows = [
      { icon: 'up', title: 'Best month', sub: best?.label ?? '', value: km(best?.km ?? 0, 0) },
      { icon: 'run', title: 'Longest run', sub: longest ? fmtDate(parseDay(longest.start.slice(0, 10)), 'medium') : 'None yet', value: km(longest?.distanceKm ?? 0) },
      { icon: 'down', title: 'Last 12 months', sub: `${year.length} run${year.length === 1 ? '' : 's'}`, value: km(sum(year, r => r.distanceKm), 0) },
    ]
  }
  const Icon = ({ kind }: { kind: 'up' | 'run' | 'down' }) => (kind === 'up' ? <ArrowUp size={22} strokeWidth={1.6} aria-hidden="true" /> : kind === 'down' ? <ArrowDown size={22} strokeWidth={1.6} aria-hidden="true" /> : <Footprints size={22} strokeWidth={1.6} aria-hidden="true" />)
  return (
    <div className="chart-stats">
      {rows.map(r => (
        <div key={r.title} className="stat-row">
          <Icon kind={r.icon} />
          <div><b>{r.title}</b><small className="num">{r.sub}</small></div>
          <span className="num">{r.value}</span>
        </div>
      ))}
      <div className="keys2" style={{ padding: '2px 4px' }}>
        <span><i style={{ ['--c' as string]: 'var(--accent)', ['--b' as string]: 'var(--ink)' }} />This month</span>
        {planOn && plan?.raceId && <span><i style={{ ['--c' as string]: 'transparent', ['--b' as string]: 'var(--muted)', borderStyle: 'dashed' }} />Race month</span>}
      </div>
    </div>
  )
}

function RecentRuns({ runs }: { runs: Run[] }) {
  const last30 = runs.slice(0, 30).reverse()
  const top = Math.max(1, ...last30.map(r => r.distanceKm))
  const latest = runs.slice(0, 3)
  const prior = (i: number) => runs.slice(i + 1).find(r => r.kind === runs[i].kind)
  return (
    <section className="card" aria-labelledby="recent-title" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="between">
        <div className="row">
          <span className="card-icon"><Zap size={16} aria-hidden="true" /></span>
          <h2 id="recent-title" className="card-title">Recent runs</h2>
        </div>
        <a className="arrow-btn solid" href="#/runs" aria-label="All runs"><ArrowUpRight size={18} /></a>
      </div>
      {last30.length ? (
        <>
          <div className="wave" role="img" aria-label={`Distance of your last ${last30.length} runs, the longest ${km(top)}`}>
            {last30.map(r => <i key={r.id} style={{ height: `${(r.distanceKm / top) * 100}%` }} />)}
          </div>
          <ul className="recent-list">
            {latest.map((r, i) => {
              const before = prior(i)
              // Pace change against the previous run of the same type, in the shown unit.
              const diff = before ? Math.round((paceOf(r) - paceOf(before)) * (unit() === 'mi' ? 1.609344 : 1)) : 0
              const gap = Math.abs(diff) < 60 ? `${Math.abs(diff)}s` : fmtDuration(Math.abs(diff))
              const date = parseDay(r.start.slice(0, 10))
              return (
                <li key={r.id}>
                  <a className="recent-row" href={`#/runs/${r.id}`}>
                    <span className="date num">{fmtDate(date, 'weekday')} {date.getDate()}</span>
                    <span><b>{KIND_LABEL[r.kind]}, <span className="num">{km(r.distanceKm)}</span></b><small>{r.surface === 'treadmill' ? 'Treadmill' : r.place || 'Outdoors'}</small></span>
                    <span className="right num">
                      <b>{fmtPace(paceOf(r))}</b> /{unit()}
                      <small>
                        {r.avgHr ? `${r.avgHr} bpm` : ''}
                        {diff !== 0 && <span className={diff < 0 ? 'up' : 'down'} title={`${fmtSpan(diff)} per ${unit()} ${diff < 0 ? 'faster' : 'slower'} than your previous ${KIND_LABEL[r.kind].toLowerCase()}`}> {diff < 0 ? '−' : '+'}{gap}</span>}
                      </small>
                    </span>
                  </a>
                </li>
              )
            })}
          </ul>
        </>
      ) : (
        <div className="empty"><strong>No runs yet</strong>Add your first run to start filling this in.</div>
      )}
    </section>
  )
}

type CalFilter = 'all' | 'runs' | 'strength'

/** A month of training days: runs done, runs planned, strength sessions and today. */
function MonthCalendar() {
  const { today, runs, planned, profile } = useStore()
  const [offset, setOffset] = useState(0)
  const [filter, setFilter] = useState<CalFilter>('all')
  const first = new Date(today.getFullYear(), today.getMonth() + offset, 1)
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const lead = (first.getDay() - profile.weekStart + 7) % 7
  const letters = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
  const weekdays = Array.from({ length: 7 }, (_, i) => letters[(i + profile.weekStart) % 7])
  const todayKey = dayKey(today)
  const cells: ({ key: string; day: number; cls: string; label: string } | null)[] = Array.from({ length: lead }, () => null)
  for (let d = 1; d <= count; d++) {
    const date = new Date(first.getFullYear(), first.getMonth(), d)
    const key = dayKey(date)
    const ran = runs.filter(r => r.start.startsWith(key))
    const plans = planned.filter(p => p.date === key)
    const run = plans.find(p => p.kind !== 'strength')
    const strength = plans.some(p => p.kind === 'strength')
    let cls = ''
    let what = 'no session'
    if (filter !== 'strength' && ran.length) { cls = 'ran'; what = `ran ${km(sum(ran, r => r.distanceKm))}` }
    else if (filter !== 'strength' && run) { cls = 'planned'; what = `${sessionName(run).toLowerCase()} planned` }
    else if (filter !== 'runs' && strength) { cls = filter === 'strength' ? 'planned' : 'strength'; what = 'strength' }
    if (key === todayKey) { cls += ' today'; what = `today, ${what}` }
    cells.push({ key, day: d, cls, label: `${fmtDate(date, 'medium')}, ${what}` })
  }
  while (cells.length % 7) cells.push(null)
  const filters: { id: CalFilter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'runs', label: 'Runs' }, { id: 'strength', label: 'Strength' }]
  const monthName = first.toLocaleDateString('en-US', { month: 'long', year: first.getFullYear() === today.getFullYear() ? undefined : 'numeric' })

  return (
    <section className="cal-card lime" aria-labelledby="cal-title">
      <div className="between">
        <div className="row">
          <span className="round-icon"><CalendarDays size={17} aria-hidden="true" /></span>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <h2 id="cal-title" className="card-title">Training days</h2>
            <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{monthName}</span>
          </div>
        </div>
      </div>
      <div className="cal-filter" role="group" aria-label="Show">
        {filters.map(f => <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
      </div>
      <div>
        <div className="cal-grid" aria-hidden="true" style={{ marginBottom: 8 }}>{weekdays.map((w, i) => <span key={i} className="wd">{w}</span>)}</div>
        <ul className="cal-grid" style={{ listStyle: 'none' }}>
          {cells.map((c, i) => (c
            ? <li key={c.key} className={`cal-day num ${c.cls}`} aria-label={c.label}>{c.day}</li>
            : <li key={`b${i}`} className="cal-day blank" aria-hidden="true" />))}
        </ul>
      </div>
      <div className="keys2" style={{ color: 'var(--muted)' }}>
        <span><i style={{ ['--c' as string]: 'var(--ink)' }} />Ran</span>
        <span><i style={{ ['--c' as string]: '#fff' }} />Planned</span>
        <span><i style={{ ['--c' as string]: 'transparent', ['--b' as string]: 'var(--ink)', borderStyle: 'dashed' }} />Strength</span>
      </div>
      <div className="cal-foot">
        <button className="icon-btn" aria-label="Previous month" onClick={() => setOffset(o => o - 1)}><ChevronLeft size={18} /></button>
        <span>{first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</span>
        <button className="icon-btn" aria-label="Next month" onClick={() => setOffset(o => o + 1)}><ChevronRight size={18} /></button>
      </div>
    </section>
  )
}

/** The next race's strategy at a glance, and the way to it: its target, pacing and gel kilometres. */
function StrategyLine({ race, strategy }: { race: Race; strategy?: RaceStrategy }) {
  const target = strategy?.targetSec ?? race.goalSec
  const plan = strategy && target ? planRace(race.distanceKm, target, strategy) : null
  const scheme = strategy ? SCHEMES.find(s => s.id === strategy.scheme)?.name.toLowerCase() : null
  const gelKm = plan?.gels.gels.map(g => String(Number(g.km.toFixed(2)))) ?? []
  const gelText = gelKm.length > 1 ? `gels at km ${gelKm.slice(0, -1).join(', ')} and ${gelKm[gelKm.length - 1]}` : gelKm.length ? `a gel at km ${gelKm[0]}` : null
  return (
    <div className="race-strategy">
      {plan && target ? (
        <p className="soft num">
          Strategy: {fmtDuration(target)} with {scheme === 'steady start' ? 'a steady start' : scheme === 'negative split' ? 'a negative split' : scheme}, running {fmtPace(plan.runPaceSec)} /{unit()}{gelText ? `, ${gelText}` : ''}.
        </p>
      ) : (
        <p className="muted">Plan your pace for each 5 km and where to take gels, from the course map.</p>
      )}
      <a className="btn small primary" href={`#/races/${race.id}`}><Route size={15} />{strategy ? 'Race strategy' : 'Plan race strategy'}</a>
    </div>
  )
}

function NextRace({ races, today, strategies }: { races: Race[]; today: Date; strategies?: Record<string, RaceStrategy> }) {
  const todayKey = dayKey(today)
  const ahead = races.filter(r => r.status === 'upcoming' && r.date >= todayKey).sort((a, b) => (a.date < b.date ? -1 : 1))
  const last = races.filter(r => r.status === 'completed' && r.date <= todayKey).sort((a, b) => (a.date < b.date ? 1 : -1))[0]
  const next = ahead[0]
  const then = ahead[1]
  if (!next) {
    return (
      <section className="race-card dark" aria-labelledby="race-title">
        <div className="row"><Clock size={18} aria-hidden="true" /><h2 id="race-title" className="card-title">Next race</h2></div>
        <p className="muted" style={{ fontSize: 14 }}>No race on the calendar. Add one to see the countdown and your goal pace here.</p>
        <a className="btn primary" href="#/races" style={{ alignSelf: 'flex-start' }}><Flag size={16} /> Go to races</a>
      </section>
    )
  }
  const date = parseDay(next.date)
  const days = daysBetween(today, date)
  const span = last ? daysBetween(parseDay(last.date), date) : 0
  const pct = last && span > 0 ? Math.min(100, Math.max(2, (daysBetween(parseDay(last.date), today) / span) * 100)) : 0
  return (
    <section className="race-card dark" aria-labelledby="race-title">
      <div className="between">
        <div className="row"><Clock size={18} aria-hidden="true" /><h2 id="race-title" className="card-title">Next race</h2></div>
        <a className="arrow-btn" href="#/races" aria-label="Race calendar" style={{ borderColor: '#fff', color: '#fff' }}><ArrowUpRight size={18} /></a>
      </div>
      <div className="between" style={{ alignItems: 'flex-end' }}>
        <div style={{ minWidth: 0 }}>
          <p className="muted" style={{ fontSize: 13 }}>{next.name}</p>
          <p className="muted num" style={{ fontSize: 12.5 }}>{fmtDate(date, 'medium')}{next.startTime ? `, ${fmtClock(next.startTime)}` : ''}</p>
          <p className="race-days num" style={{ marginTop: 8 }}>{days === 0 ? 'Race day' : `${days} day${days === 1 ? '' : 's'}`}</p>
        </div>
        <span className="race-pill num">{next.distanceKm > 21 && next.distanceKm < 43 ? distanceName(next.distanceKm) : km(next.distanceKm)}</span>
      </div>
      {next.goalSec && (
        <p className="soft num" style={{ fontSize: 13 }}>Goal {fmtDuration(next.goalSec)}, {fmtPace(next.goalSec / next.distanceKm)} /{unit()}</p>
      )}
      <StrategyLine race={next} strategy={strategies?.[next.id]} />
      {last && pct > 0 && (
        <div className="race-track" role="img" aria-label={`${Math.round(pct)}% of the way from ${last.name} to ${next.name}`}><i style={{ width: `${pct}%` }} /></div>
      )}
      {then && <p className="race-foot">Then {then.name}, in {daysBetween(today, parseDay(then.date))} days</p>}
    </section>
  )
}

function FitnessTiles({ runs, today }: { runs: Run[]; today: Date }) {
  const fit = fitness(records(runs))
  const vo2 = runs.find(r => r.vo2max != null)?.vo2max
  const easyRuns = lastDays(runs, today, 60).filter(r => r.kind === 'easy' || r.kind === 'recovery' || r.kind === 'long')
  const weeklyAvg = sum(lastDays(runs, today, 28), r => r.distanceKm) / 4
  return (
    <div className="tiles">
      <Tile label="VDOT" note={fit ? `From your ${fit.label} best` : 'Needs a timed run'} value={fit ? fit.vdot.toFixed(1) : '–'} />
      <Tile label="VO₂ max" note="Watch estimate" value={vo2 ? vo2.toFixed(1) : '–'} />
      <Tile label="Easy pace" note={`${easyRuns.length} run${easyRuns.length === 1 ? '' : 's'}, 2 months`} value={easyRuns.length ? fmtPace(totalPace(easyRuns)) : '–'} unit={`/${unit()}`} />
      <Tile label="Weekly average" note="Last 4 weeks" value={fmtDist(weeklyAvg, 1)} unit={unit()} />
    </div>
  )
}

function Tile(p: { label: string; note: string; value: string; unit?: string }) {
  return (
    <div className="tile">
      <div className="label">{p.label}</div>
      <div className="big num">{p.value}{p.unit && <small>{p.unit}</small>}</div>
      <p>{p.note}</p>
    </div>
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
    const kmVal = profile.units === 'mi' ? typed * 1.609344 : typed
    update({ planned: [...planned, { id: `p${uid()}`, date: day, kind, distanceKm: kmVal, note: note.trim() }] })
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
