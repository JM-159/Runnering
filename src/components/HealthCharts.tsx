// Daily heart rate and sleep score, from Garmin, on the dashboard.
//
// Both charts share one date range and one hover position, so a day's sleep
// and that day's resting heart rate can be read together. Over 12 months each
// mark is a week's average instead of a day.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { addDays, dayKey, fmtDate, fmtSpan, parseDay, startOfWeek } from '../lib/format'
import { useStore, type HealthRange } from '../lib/store'
import { restingHrOf } from '../lib/plan'
import type { DayHealth } from '../lib/types'
import { SyncButton } from './ui'

const RANGES: { days: HealthRange; label: string }[] = [
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '12 months' },
]
const QUALITY: Record<string, string> = { EXCELLENT: 'Excellent', GOOD: 'Good', FAIR: 'Fair', POOR: 'Poor' }
const HEART = 'var(--pink)'
const SLEEP = 'var(--violet)'
const HRV = 'var(--cyan)'

/** One position on the x axis: a day, or a week when showing 12 months. */
interface Slot { key: string; start: Date; days: DayHealth[]; weekly: boolean }

const has = <T,>(v: T | null | undefined): v is T => v !== null && v !== undefined
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const pick = (s: Slot, f: (d: DayHealth) => number | null) => s.days.map(f).filter(has)

function slotsFor(health: DayHealth[], today: Date, range: HealthRange, weekStart: 0 | 1): Slot[] {
  const byDay = new Map(health.map(d => [d.date, d]))
  const first = addDays(today, -(range - 1))
  const day = (d: Date) => byDay.get(dayKey(d))
  if (range !== 365) {
    return Array.from({ length: range }, (_, i) => {
      const d = addDays(first, i)
      const h = day(d)
      return { key: dayKey(d), start: d, days: h ? [h] : [], weekly: false }
    })
  }
  const slots: Slot[] = []
  for (let w = startOfWeek(first, weekStart); w <= today; w = addDays(w, 7)) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(w, i))
      .filter(d => d >= first && d <= today)
      .map(day)
      .filter(has)
    slots.push({ key: dayKey(w), start: w, days, weekly: true })
  }
  return slots
}

/** "Today", "Yesterday" or "Nov 12" for a YYYY-MM-DD day. */
function whenText(key: string, today: Date): string {
  if (key === dayKey(today)) return 'Today'
  if (key === dayKey(addDays(today, -1))) return 'Yesterday'
  return fmtDate(parseDay(key))
}

const slotTitle = (s: Slot) => (s.weekly ? `Week of ${fmtDate(s.start)}` : fmtDate(s.start, 'medium'))

export default function HealthCharts() {
  const { health, today, profile, healthDays, update, source } = useStore()
  const range: HealthRange = healthDays ?? 90
  const [active, setActive] = useState<number | null>(null)
  const slots = slotsFor(health, today, range, profile.weekStart)
  const first = dayKey(addDays(today, -(range - 1)))
  const shown = health.filter(d => d.date >= first && d.date <= dayKey(today))
  const span = RANGES.find(r => r.days === range)!.label

  return (
    <section className="health" aria-labelledby="health-title">
      <div className="health-head">
        <div>
          <h2 id="health-title" className="card-title">Heart rate and sleep</h2>
          <p className="muted">{source === 'sample' ? 'Sample days. Sync with Garmin to see your own.' : 'From your Garmin watch, updated with every sync.'}</p>
        </div>
        <div className="seg health-range" role="group" aria-label="Days shown">
          {RANGES.map(r => (
            <button key={r.days} type="button" aria-pressed={r.days === range} onClick={() => { setActive(null); update({ healthDays: r.days }) }}>{r.label}</button>
          ))}
        </div>
      </div>
      {source === 'garmin' && !health.length ? (
        <div className="card empty">
          <strong>No heart rate or sleep yet</strong>
          Sync to download your daily heart rate and sleep scores from Garmin.
          <div><SyncButton label="Sync with Garmin" /></div>
        </div>
      ) : (
        <div className="health-grid">
          <RestingHeartRate slots={slots} shown={shown} span={span} today={today} active={active} setActive={setActive} />
          <SleepScore slots={slots} shown={shown} span={span} today={today} active={active} setActive={setActive} />
          {shown.some(d => has(d.hrvWeek) || has(d.hrv)) && <OvernightHrv slots={slots} shown={shown} span={span} today={today} active={active} setActive={setActive} />}
        </div>
      )}
    </section>
  )
}

interface CardProps {
  slots: Slot[]
  /** The days inside the chosen range, oldest first. */
  shown: DayHealth[]
  span: string
  today: Date
  active: number | null
  setActive: (i: number | null) => void
}

// ---- resting heart rate ----------------------------------------------------------

function RestingHeartRate({ slots, shown, span, today, active, setActive }: CardProps) {
  // Only nights the watch recorded: without one, Garmin's resting heart rate comes from the waking hours and reads high.
  const days = shown.filter(d => has(restingHrOf(d)))
  const skipped = shown.filter(d => has(d.restingHr) && !has(restingHrOf(d))).length
  const last = days[days.length - 1]
  const values = slots.map(s => mean(pick(s, restingHrOf)))
  const known = values.filter(has)
  const avg = mean(days.map(d => d.restingHr!))
  const low = days.reduce<DayHealth | null>((m, d) => (!m || d.restingHr! < m.restingHr! ? d : m), null)

  let chart: ReactNode
  if (!known.length) {
    chart = <p className="hc-none">No resting heart rate from a night with your watch on in the last {span}. Wear it to bed for a reading Runnering can use.</p>
  } else {
    // Clean ticks, four or five of them: every 5, 10 or 20 bpm depending on the spread.
    const min = Math.min(...known) - 2, max = Math.max(...known) + 2
    const step = max - min <= 18 ? 5 : max - min <= 36 ? 10 : 20
    const lo = Math.floor(min / step) * step
    const hi = Math.max(lo + 2 * step, Math.ceil(max / step) * step)
    const ticks = Array.from({ length: Math.floor((hi - lo) / step) + 1 }, (_, i) => lo + i * step)
    chart = (
      <Plot
        slots={slots}
        domain={[lo, hi]}
        ticks={ticks}
        values={values}
        active={active}
        setActive={setActive}
        label={`Resting heart rate over the last ${span}, from ${Math.min(...known).toFixed(0)} to ${Math.max(...known).toFixed(0)} beats per minute.`}
        tip={i => {
          const s = slots[i]
          const v = values[i]
          if (!has(v)) return null
          const lows = pick(s, d => d.lowHr), highs = pick(s, d => d.highHr)
          const rows: TipRow[] = [{ value: `${Math.round(v)} bpm`, label: s.weekly ? 'resting, average' : 'resting', color: HEART }]
          if (lows.length && highs.length) rows.push({ value: `${Math.min(...lows)}–${Math.max(...highs)} bpm`, label: s.weekly ? 'low to high that week' : 'low to high that day' })
          if (s.weekly) rows.push({ value: `${s.days.filter(d => has(restingHrOf(d))).length} nights`, label: 'with a reading' })
          return { title: slotTitle(s), rows }
        }}
        marks={g => <HeartLine g={g} values={values} weekly={slots[0]?.weekly ?? false} active={active} />}
      />
    )
  }

  return (
    <section className="card hc" aria-labelledby="hc-heart">
      <h3 id="hc-heart" className="card-title"><span className="dot" style={{ ['--c' as string]: HEART }} />Resting heart rate</h3>
      {last && (
        <div className="hc-figures">
          <div>
            <div className="big">{last.restingHr}<small>bpm</small></div>
            <p className="muted">{whenText(last.date, today)}</p>
          </div>
          <dl className="hc-stats">
            <div><dt>Average</dt><dd className="num">{Math.round(avg!)}</dd></div>
            {low && <div><dt>Lowest</dt><dd className="num">{low.restingHr}</dd></div>}
          </dl>
        </div>
      )}
      {chart}
      {(last || skipped > 0) && (
        <p className="hc-note muted">
          {last && 'Beats per minute at rest. It tends to drop as fitness builds, and rises with fatigue, illness or poor sleep. '}
          {skipped > 0 && `${skipped === 1 ? 'One day' : `${skipped} days`} without the watch on overnight ${skipped === 1 ? 'is' : 'are'} left out: Garmin then works it out from your waking hours, which reads higher.`}
        </p>
      )}
      <DataTable
        rows={[...days].reverse()}
        head={['Day', 'Resting', 'Low', 'High']}
        cells={d => [fmtDate(parseDay(d.date), 'medium'), d.restingHr, d.lowHr ?? '–', d.highHr ?? '–']}
      />
    </section>
  )
}

function HeartLine({ g, values, weekly, active, color = HEART }: { g: Geometry; values: (number | null)[]; weekly: boolean; active: number | null; color?: string }) {
  // Join readings across a gap of a day or two (a week when weekly); a longer gap breaks the line.
  const maxGap = weekly ? 2 : 3
  const runs: number[][] = []
  let prev = -Infinity
  values.forEach((v, i) => {
    if (!has(v)) return
    if (i - prev <= maxGap && runs.length) runs[runs.length - 1].push(i)
    else runs.push([i])
    prev = i
  })
  const lastI = values.reduce<number>((m, v, i) => (has(v) ? i : m), -1)
  const dot = (i: number, r: number) => <circle key={`d${i}-${r}`} cx={g.x(i)} cy={g.y(values[i]!)} r={r} fill={color} stroke="var(--panel)" strokeWidth="2" />
  return (
    <>
      {runs.filter(r => r.length > 1).map(r => (
        <polyline key={r[0]} points={r.map(i => `${g.x(i)},${g.y(values[i]!)}`).join(' ')} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {runs.filter(r => r.length === 1).map(r => dot(r[0], 3.5))}
      {lastI >= 0 && lastI !== active && dot(lastI, 4)}
      {has(active) && has(values[active]) && dot(active, 5)}
    </>
  )
}

// ---- overnight HRV -------------------------------------------------------------------

/** The 7-day average of overnight HRV, the measure that says more than a single night (Plews et al. 2013). */
function OvernightHrv({ slots, shown, span, today, active, setActive }: CardProps) {
  const nights = shown.filter(d => has(d.hrvWeek) || has(d.hrv))
  const last = [...shown].reverse().find(d => has(d.hrv) || has(d.hrvWeek))
  // Garmin gives a 7-day average only once it has learned your baseline. Until then the chart
  // shows single nights, which the plan's checks don't use.
  const weekAvg = slots.map(s => mean(pick(s, d => d.hrvWeek ?? null)))
  const useWeek = weekAvg.some(has)
  const values = useWeek ? weekAvg : slots.map(s => mean(pick(s, d => d.hrv ?? null)))
  const known = values.filter(has)
  const low = last?.hrvLow ?? null
  const high = last?.hrvHigh ?? null
  const below = !!(last && has(last.hrvWeek) && has(low) && last.hrvWeek! < low)

  let chart: ReactNode
  if (!known.length) {
    chart = <p className="hc-none">No overnight HRV in the last {span}. It comes from nights with your watch on.</p>
  } else {
    const lo = Math.floor((Math.min(...known, low ?? Infinity) - 5) / 10) * 10
    const hi = Math.ceil((Math.max(...known, high ?? -Infinity) + 5) / 10) * 10
    const step = hi - lo <= 40 ? 10 : 20
    const ticks = Array.from({ length: Math.floor((hi - lo) / step) + 1 }, (_, i) => lo + i * step)
    chart = (
      <Plot
        slots={slots}
        domain={[lo, hi]}
        ticks={ticks}
        values={values}
        active={active}
        setActive={setActive}
        label={`${useWeek ? '7-day average of overnight HRV' : 'Overnight HRV, night by night,'} over the last ${span}, from ${Math.min(...known).toFixed(0)} to ${Math.max(...known).toFixed(0)} milliseconds.`}
        tip={i => {
          const s = slots[i]
          const v = values[i]
          if (!has(v)) return null
          const nightLabel = s.weekly ? 'nights, average' : 'that night'
          if (!useWeek) return { title: slotTitle(s), rows: [{ value: `${Math.round(v)} ms`, label: nightLabel, color: HRV }] }
          const rows: TipRow[] = [{ value: `${Math.round(v)} ms`, label: '7-day average', color: HRV }]
          const night = mean(pick(s, d => d.hrv ?? null))
          if (has(night)) rows.push({ value: `${Math.round(night)} ms`, label: nightLabel })
          return { title: slotTitle(s), rows }
        }}
        marks={g => <HeartLine g={g} values={values} weekly={slots[0]?.weekly ?? false} active={active} color={HRV} />}
      />
    )
  }

  return (
    <section className="card hc" aria-labelledby="hc-hrv">
      <h3 id="hc-hrv" className="card-title"><span className="dot" style={{ ['--c' as string]: HRV }} />Overnight HRV</h3>
      {last && (
        <div className="hc-figures">
          <div>
            <div className="big">{last.hrvWeek ?? last.hrv}<small>ms</small></div>
            <p className="muted">{has(last.hrvWeek) ? '7-day average' : 'Last night'}, {whenText(last.date, today).toLowerCase()}</p>
          </div>
          <dl className="hc-stats">
            {has(last.hrv) && <div><dt>Last night</dt><dd className="num">{last.hrv}</dd></div>}
            {has(low) && <div><dt>Your normal</dt><dd className="num">{low}{has(high) ? `–${high}` : '+'}</dd></div>}
          </dl>
        </div>
      )}
      {chart}
      <p className="hc-note muted">
        Heart rate variability while you sleep, in milliseconds. The plan watches the 7-day average rather than single nights, which vary a lot (Plews et al. 2013).
        {below ? ' It is below your normal range, which can mean fatigue, illness or poor sleep.' : ''}
        {!useWeek && known.length ? ' Garmin hasn\'t given a 7-day average yet. It starts once Garmin has learned your baseline, which usually takes about 3 weeks of nights with the watch on. Until then this shows single nights, and the plan doesn\'t use them.' : ''}
      </p>
      <DataTable
        rows={[...nights].reverse()}
        head={['Day', '7-day', 'Night', 'Normal']}
        cells={d => [fmtDate(parseDay(d.date), 'medium'), d.hrvWeek ?? '–', d.hrv ?? '–', has(d.hrvLow) ? `${d.hrvLow}–${d.hrvHigh ?? ''}` : '–']}
      />
    </section>
  )
}

// ---- sleep score -------------------------------------------------------------------

function SleepScore({ slots, shown, span, today, active, setActive }: CardProps) {
  const nights = shown.filter(d => has(d.sleepScore))
  const last = nights[nights.length - 1]
  const values = slots.map(s => mean(pick(s, d => d.sleepScore)))
  const avg = mean(nights.map(d => d.sleepScore!))

  return (
    <section className="card hc" aria-labelledby="hc-sleep">
      <h3 id="hc-sleep" className="card-title"><span className="dot" style={{ ['--c' as string]: SLEEP }} />Sleep score</h3>
      {last && (
        <div className="hc-figures">
          <div>
            <div className="big">{last.sleepScore}<small>{QUALITY[last.sleepQuality ?? ''] ?? 'of 100'}</small></div>
            <p className="muted">{last.date === dayKey(today) ? 'Last night' : `Night before ${fmtDate(parseDay(last.date))}`}{has(last.sleepSec) && `, ${fmtSpan(last.sleepSec)} asleep`}</p>
          </div>
          <dl className="hc-stats">
            <div><dt>Average</dt><dd className="num">{Math.round(avg!)}</dd></div>
            <div><dt>Nights</dt><dd className="num">{nights.length}</dd></div>
          </dl>
        </div>
      )}
      {nights.length ? (
        <Plot
          slots={slots}
          domain={[0, 100]}
          ticks={[0, 60, 80, 100]}
          values={values}
          active={active}
          setActive={setActive}
          label={`Sleep score over the last ${span}: ${nights.length} scored nights, averaging ${Math.round(avg!)} out of 100.`}
          tip={i => {
            const s = slots[i]
            const v = values[i]
            if (!has(v)) return null
            const scored = s.days.filter(d => has(d.sleepScore))
            const asleep = mean(pick(s, d => d.sleepSec))
            const rows: TipRow[] = s.weekly
              ? [{ value: String(Math.round(v)), label: 'average score', color: SLEEP }, { value: `${scored.length} night${scored.length === 1 ? '' : 's'}`, label: has(asleep) ? `${fmtSpan(asleep)} asleep on average` : 'scored' }]
              : [{ value: String(Math.round(v)), label: QUALITY[scored[0].sleepQuality ?? ''] ?? 'score', color: SLEEP }, ...(has(asleep) ? [{ value: fmtSpan(asleep), label: 'asleep' }] : [])]
            return { title: s.weekly ? slotTitle(s) : `Night before ${fmtDate(s.start, 'medium')}`, rows }
          }}
          marks={g => <SleepBars g={g} values={values} active={active} />}
        />
      ) : (
        <p className="hc-none">No sleep scores in the last {span}. Wear your watch to bed and Garmin scores each night.</p>
      )}
      {last && <p className="hc-note muted">Garmin calls 90 and above excellent, 80 to 89 good, 60 to 79 fair and below 60 poor.</p>}
      <DataTable
        rows={[...nights].reverse()}
        head={['Night before', 'Score', 'Rating', 'Asleep']}
        cells={d => [fmtDate(parseDay(d.date), 'medium'), d.sleepScore, QUALITY[d.sleepQuality ?? ''] ?? '–', has(d.sleepSec) ? fmtSpan(d.sleepSec) : '–']}
      />
    </section>
  )
}

function SleepBars({ g, values, active }: { g: Geometry; values: (number | null)[]; active: number | null }) {
  // At most 24px wide, with at least a 2px gap between neighbours; rounded at the top only.
  const w = Math.max(2, Math.min(24, g.slot - 2, g.slot * 0.72))
  const r = Math.min(4, w / 2)
  const base = g.y(0)
  return (
    <>
      {values.map((v, i) => {
        if (!has(v) || v <= 0) return null
        const x0 = g.x(i) - w / 2, x1 = x0 + w, top = g.y(v)
        const d = `M${x0},${base}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x1 - r}Q${x1},${top} ${x1},${top + r}V${base}Z`
        return <path key={i} d={d} fill={SLEEP} opacity={has(active) && active !== i ? 0.45 : 1} />
      })}
    </>
  )
}

// ---- shared plot -------------------------------------------------------------------

interface Geometry {
  /** Centre of slot i. */
  x: (i: number) => number
  y: (v: number) => number
  /** Width of one slot. */
  slot: number
}
interface TipRow { value: string; label: string; color?: string }
interface Tip { title: string; rows: TipRow[] }

const H = 188, TOP = 10, BOTTOM = 26, LEFT = 34, RIGHT = 6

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

function Plot(p: {
  slots: Slot[]
  domain: [number, number]
  ticks: number[]
  values: (number | null)[]
  active: number | null
  setActive: (i: number | null) => void
  label: string
  tip: (i: number) => Tip | null
  marks: (g: Geometry) => ReactNode
}) {
  const [ref, width] = useWidth()
  const [keyboard, setKeyboard] = useState(false)
  const n = p.slots.length
  const slot = Math.max(1, (width - LEFT - RIGHT) / n)
  const [lo, hi] = p.domain
  const g: Geometry = {
    x: i => LEFT + (i + 0.5) * slot,
    y: v => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - BOTTOM),
    slot,
  }
  const filled = p.values.map((v, i) => (has(v) ? i : -1)).filter(i => i >= 0)
  const nearest = (i: number) => filled.reduce((best, j) => (Math.abs(j - i) < Math.abs(best - i) ? j : best), filled[0])

  function onMove(e: PointerEvent<SVGSVGElement>) {
    if (!filled.length) return
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    setKeyboard(false)
    p.setActive(nearest(Math.min(n - 1, Math.max(0, Math.floor((px - LEFT) / slot)))))
  }
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!filled.length) return
    const at = has(p.active) ? filled.indexOf(nearest(p.active)) : filled.length - 1
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: filled.length - 1 }[e.key]
    if (e.key === 'Escape') { p.setActive(null); return }
    if (to === undefined) return
    e.preventDefault()
    setKeyboard(true)
    p.setActive(filled[Math.max(0, Math.min(filled.length - 1, to))])
  }

  // Axis labels: month starts over 90 days or more, otherwise every 7 days back from today.
  const monthly = n > 40 || p.slots[0]?.weekly
  const marks = p.slots
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => (monthly ? (s.weekly ? addDays(s.start, 6).getDate() <= 7 : s.start.getDate() === 1) : (n - 1 - i) % 7 === 0))
  const room = Math.max(1, Math.floor((width - LEFT - RIGHT) / 46))
  const every = Math.ceil(marks.length / room)
  const labels = marks.filter((_, k) => (monthly ? k % every === 0 : (marks.length - 1 - k) % every === 0))
  const labelOf = (s: Slot) => (monthly ? fmtDate(s.weekly ? addDays(s.start, 6) : s.start, 'month') : fmtDate(s.start))

  const shown = has(p.active) ? p.tip(p.active) : null
  const tipX = has(p.active) ? g.x(p.active) : 0
  const flip = tipX > width / 2

  return (
    <div
      ref={ref}
      className="hc-plot"
      tabIndex={0}
      aria-label={`${p.label} Use the left and right arrow keys to read each value.`}
      onKeyDown={onKey}
      onFocus={() => { if (!has(p.active) && filled.length) { setKeyboard(true); p.setActive(filled[filled.length - 1]) } }}
      onBlur={() => { setKeyboard(false); p.setActive(null) }}
    >
      {width > 0 && (
        <svg className="chart" width={width} height={H} viewBox={`0 0 ${width} ${H}`} aria-hidden="true" onPointerMove={onMove} onPointerLeave={() => p.setActive(null)}>
          {p.ticks.map(t => (
            <g key={t}>
              <line x1={LEFT} x2={width - RIGHT} y1={g.y(t)} y2={g.y(t)} stroke="var(--line)" />
              <text x={LEFT - 8} y={g.y(t) + 4} textAnchor="end" className="num">{t}</text>
            </g>
          ))}
          {labels.map(({ s, i }) => {
            const x = g.x(i)
            const anchor = x < LEFT + 16 ? 'start' : x > width - RIGHT - 16 ? 'end' : 'middle'
            return <text key={s.key} x={x} y={H - 6} textAnchor={anchor}>{labelOf(s)}</text>
          })}
          {has(p.active) && <line x1={g.x(p.active)} x2={g.x(p.active)} y1={TOP} y2={H - BOTTOM} stroke="var(--line-2)" />}
          {p.marks(g)}
        </svg>
      )}
      {shown && (
        <div className="hc-tip" style={flip ? { right: width - tipX + 12 } : { left: tipX + 12 }}>
          <div className="hc-tip-title">{shown.title}</div>
          {shown.rows.map(r => (
            <div key={r.label} className={`hc-tip-row${r.color ? '' : ' sub'}`}>
              {r.color && <i style={{ ['--c' as string]: r.color }} />}<b className="num">{r.value}</b><span>{r.label}</span>
            </div>
          ))}
        </div>
      )}
      <div className="sr-only" aria-live="polite">
        {keyboard && shown ? `${shown.title}: ${shown.rows.map(r => `${r.value} ${r.label}`).join(', ')}` : ''}
      </div>
    </div>
  )
}

/** The chart's numbers as a table, folded away until asked for. */
function DataTable<T extends DayHealth>({ rows, head, cells }: { rows: T[]; head: string[]; cells: (row: T) => ReactNode[] }) {
  const [open, setOpen] = useState(false)
  useEffect(() => { if (!rows.length) setOpen(false) }, [rows.length])
  if (!rows.length) return null
  return (
    <details className="hc-table" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>Show as a table</summary>
      {open && (
        <div className="hc-scroll">
          <table>
            <thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {rows.map(r => <tr key={r.date}>{cells(r).map((c, i) => <td key={i}>{c}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}
