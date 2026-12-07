// The analysis at the top of a run's page, with its one question, and the elevation and heart
// rate chart from Garmin's per-km laps. The wording comes from src/lib/runAnalysis.ts.

import { AlertTriangle, CheckCircle2, Info, MessageCircleQuestion } from 'lucide-react'
import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { fmtPace, unit } from '../lib/format'
import { ANSWERS, HILLY_M_PER_KM, climbHeartRate, isClimb, type Point, type RunAnalysis } from '../lib/runAnalysis'
import { useWidth } from './CourseProfile'
import { useStore } from '../lib/store'
import type { Run } from '../lib/types'

const TONE = {
  good: { icon: CheckCircle2, color: 'var(--lime)' },
  note: { icon: Info, color: 'var(--cyan)' },
  warn: { icon: AlertTriangle, color: 'var(--amber)' },
} as const

/** An analysis's points, each with an icon for its tone. */
export function PointList({ points }: { points: Point[] }) {
  return (
    <ul className="analysis-points">
      {points.map((p, i) => {
        const { icon: Icon, color } = TONE[p.tone]
        return (
          <li key={i} style={{ ['--c' as string]: color }}>
            <Icon size={16} aria-hidden="true" />
            <span>{p.text}</span>
          </li>
        )
      })}
    </ul>
  )
}

export function RunAnalysisCard({ run, analysis }: { run: Run; analysis: RunAnalysis }) {
  const { runNotes, update } = useStore()
  const saved = runNotes?.[run.id]
  const q = analysis.question
  // An answer is kept even if a later sync changes which question the numbers lead to.
  const answered = saved && ANSWERS[saved.question]?.[saved.answer]

  function answer(value: string) {
    update({ runNotes: { ...(runNotes ?? {}), [run.id]: { date: run.start.slice(0, 10), question: q!.key, answer: value } } })
  }
  function clear() {
    const rest = { ...(runNotes ?? {}) }
    delete rest[run.id]
    update({ runNotes: rest })
  }

  return (
    <section className="panel analysis" aria-labelledby={`analysis-${run.id}`}>
      <h3 className="card-title" id={`analysis-${run.id}`}><span className="dot" style={{ ['--c' as string]: 'var(--violet)' }} />{analysis.headline}</h3>
      <PointList points={analysis.points} />
      {answered ? (
        <p className="soft analysis-answer">
          <MessageCircleQuestion size={16} aria-hidden="true" />
          <span>You said: <b>{answered}</b>. <button type="button" className="link" onClick={clear}>Change</button></span>
        </p>
      ) : q ? (
        <div className="analysis-question" role="group" aria-labelledby={`q-${run.id}`}>
          <p id={`q-${run.id}`}><MessageCircleQuestion size={16} aria-hidden="true" /><b>{q.text}</b> <span className="muted">(optional)</span></p>
          <div className="seg small wrap">
            {q.options.map(o => <button type="button" key={o.value} onClick={() => answer(o.value)}>{o.label}</button>)}
          </div>
        </div>
      ) : null}
    </section>
  )
}

/** Each lap's height and heart rate along the run, on one km axis, with one readout per km. */
export function ElevationProfile({ elevation }: { elevation: NonNullable<RunAnalysis['elevation']> }) {
  const [ref, width] = useWidth()
  const [active, setActive] = useState<number | null>(null)
  const [keyboard, setKeyboard] = useState(false)
  const laps = elevation.laps
  const H = 220, L = 44, R = 40, T = 12, B = 28

  // Height above or below the start at each lap's end, and where each lap starts.
  const starts: number[] = []
  const pts = [{ km: 0, h: 0 }]
  for (const l of laps) {
    const last = pts[pts.length - 1]
    starts.push(last.km)
    pts.push({ km: last.km + l.km, h: last.h + l.gainM - l.lossM })
  }
  const total = pts[pts.length - 1].km
  const lo = Math.min(...pts.map(p => p.h)), hi = Math.max(...pts.map(p => p.h))
  const span = Math.max(hi - lo, 20) // a flat run stays flat on the chart
  const mid = (hi + lo) / 2
  const w = Math.max(0, width - L - R)
  const sx = (km: number) => L + (km / total) * w
  const sy = (h: number) => T + (1 - (h - (mid - span / 2)) / span) * (H - T - B)
  const line = pts.map(p => `${sx(p.km).toFixed(1)},${sy(p.h).toFixed(1)}`).join(' ')
  const signed = (m: number) => `${Math.round(m) > 0 ? '+' : Math.round(m) < 0 ? '−' : ''}${Math.abs(Math.round(m))}`

  // Heart rate: one point per lap, at its middle, on its own scale on the right.
  const hrs = laps.map(l => l.hr).filter((v): v is number => v != null)
  const hrLo = hrs.length ? Math.floor((Math.min(...hrs) - 4) / 5) * 5 : 0
  const hrHi = hrs.length ? Math.max(hrLo + 20, Math.ceil((Math.max(...hrs) + 4) / 5) * 5) : 1
  const hy = (bpm: number) => T + (1 - (bpm - hrLo) / (hrHi - hrLo)) * (H - T - B)
  const midX = (i: number) => sx(starts[i] + laps[i].km / 2)
  const hrPath = laps
    .map((l, i) => (l.hr == null ? '' : `${i && laps[i - 1].hr != null ? 'L' : 'M'}${midX(i).toFixed(1)},${hy(l.hr).toFixed(1)}`))
    .join(' ')

  const step = [1, 2, 5, 10].find(s => (total / s) * 30 <= w) ?? 10
  const kmTicks = Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step).filter(k => sx(total) - sx(k) > 40 || k === 0)
  const climb = climbHeartRate(laps)

  function lapAt(km: number) {
    let i = 0
    while (i + 1 < laps.length && starts[i + 1] <= km) i++
    return i
  }
  function onMove(e: PointerEvent<SVGSVGElement>) {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    setKeyboard(false)
    setActive(lapAt(((px - L) / w) * total))
  }
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') { setActive(null); return }
    const at = active ?? 0
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: laps.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    setKeyboard(true)
    setActive(Math.max(0, Math.min(laps.length - 1, to)))
  }

  const lap = active != null ? laps[active] : null
  const prevHr = active ? laps[active - 1].hr : null
  const tip = lap && {
    title: `Km ${active! + 1}${lap.km < 0.95 ? ` (the last ${lap.km.toFixed(2)} km)` : ''}${isClimb(lap) ? ', climbing' : ''}`,
    rows: [
      { color: 'var(--text)', value: `${lap.gainM} m up, ${lap.lossM} m down`, label: '' },
      ...(lap.hr != null
        ? [{ color: 'var(--pink)', value: `${lap.hr} bpm`, label: prevHr != null && lap.hr !== prevHr ? `${lap.hr > prevHr ? '+' : '−'}${Math.abs(lap.hr - prevHr)} on km ${active}` : '' }]
        : []),
      { color: null, value: `${fmtPace(lap.movingSec / lap.km)} /${unit()}`, label: lap.gapSec ? `(${fmtPace(lap.gapSec)} on the flat)` : '' },
    ],
  }
  const tipX = active != null ? midX(active) : 0
  const flip = tipX > width / 2
  const narrow = width < 420 // on a phone, the readout sits in the chart's far corner instead

  return (
    <section className="panel">
      <div className="between" style={{ marginBottom: 6, flexWrap: 'wrap', gap: '2px 12px' }}>
        <h3 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--pink)' }} />{hrs.length ? 'Elevation and heart rate' : 'Elevation'}</h3>
        <span className="muted num nowrap" style={{ fontSize: 13 }}>{elevation.gainM} m up, {elevation.lossM} m down</span>
      </div>
      <div
        ref={ref}
        className="hc-plot"
        tabIndex={0}
        aria-label={`Elevation${hrs.length ? ' and heart rate' : ''} for each km. Use the left and right arrow keys to read each km.`}
        onKeyDown={onKey}
        onFocus={e => { if (e.currentTarget.matches(':focus-visible') && active == null) { setKeyboard(true); setActive(0) } }}
        onBlur={() => { setKeyboard(false); setActive(null) }}
      >
        {width > 0 && (
          <svg className="chart" width={width} height={H} viewBox={`0 0 ${width} ${H}`} aria-hidden="true" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setActive(null)}>
            {laps.map((l, i) => isClimb(l) && (
              <rect key={`c${i}`} x={sx(starts[i])} y={T} width={sx(starts[i] + l.km) - sx(starts[i])} height={H - T - B} fill="var(--amber)" fillOpacity={0.1} />
            ))}
            {active != null && (
              <rect x={sx(starts[active])} y={T} width={sx(starts[active] + laps[active].km) - sx(starts[active])} height={H - T - B} fill="var(--line-2)" fillOpacity={0.6} />
            )}
            <polygon points={`${sx(0)},${H - B} ${line} ${sx(total)},${H - B}`} fill="var(--panel-3)" />
            <polyline points={line} fill="none" stroke="var(--text)" strokeWidth={2} strokeLinejoin="round" />
            <line x1={L} x2={L + w} y1={H - B} y2={H - B} stroke="var(--line)" />
            {kmTicks.map(k => <text key={k} x={sx(k)} y={H - 8} textAnchor={k === 0 ? 'start' : 'middle'}>{k}</text>)}
            <text x={sx(total)} y={H - 8} textAnchor="end">{total.toFixed(1)} km</text>
            <text x={L - 8} y={sy(hi) + 4} textAnchor="end">{signed(hi)} m</text>
            {Math.round(lo) !== Math.round(hi) && <text x={L - 8} y={sy(lo) + 4} textAnchor="end">{signed(lo)} m</text>}
            {hrs.length > 0 && <>
              <path d={hrPath} fill="none" stroke="var(--pink)" strokeWidth={2.5} strokeLinejoin="round" />
              {laps.map((l, i) => l.hr != null && <circle key={`h${i}`} cx={midX(i)} cy={hy(l.hr)} r={i === active ? 5 : 3} fill="var(--pink)" />)}
              <text x={L + w + 6} y={hy(hrHi) + 4} style={{ fill: 'var(--pink)' }}>{hrHi}</text>
              <text x={L + w + 6} y={hy((hrLo + hrHi) / 2) + 4} style={{ fill: 'var(--pink)' }}>bpm</text>
              <text x={L + w + 6} y={hy(hrLo) + 4} style={{ fill: 'var(--pink)' }}>{hrLo}</text>
            </>}
          </svg>
        )}
        {tip && (
          <div className="hc-tip" style={narrow ? (flip ? { left: 0 } : { right: 0 }) : flip ? { right: width - tipX + 14 } : { left: tipX + 14 }}>
            <div className="hc-tip-title">{tip.title}</div>
            {tip.rows.map(r => (
              <div key={r.value} className={`hc-tip-row${r.color ? '' : ' sub'}`}>
                {r.color && <i style={{ ['--c' as string]: r.color }} />}<b className="num">{r.value}</b>{r.label && <span>{r.label}</span>}
              </div>
            ))}
          </div>
        )}
        <div className="sr-only" aria-live="polite">
          {keyboard && tip ? `${tip.title}: ${tip.rows.map(r => `${r.value} ${r.label}`).join(', ')}` : ''}
        </div>
      </div>
      <p className="elev-legend muted">
        <span><i style={{ background: 'var(--text)' }} />Height above or below the start</span>
        {hrs.length > 0 && <span><i style={{ background: 'var(--pink)' }} />Heart rate</span>}
        {laps.some(isClimb) && <span><i style={{ background: 'color-mix(in srgb, var(--amber) 35%, transparent)' }} />Climbing km ({HILLY_M_PER_KM} m up or more)</span>}
      </p>
      {hrs.length > 0 && (
        <p className="soft" style={{ fontSize: 14, marginTop: 8 }}>
          {climb
            ? `On the ${climb.climbKm} climbing km your heart rate averaged ${climb.climbHr} bpm, ${climb.climbHr === climb.otherHr ? 'the same as' : `${Math.abs(climb.climbHr - climb.otherHr)} bpm ${climb.climbHr > climb.otherHr ? 'more' : 'less'} than`} on the rest (${climb.otherHr} bpm).`
            : laps.some(isClimb) ? 'Every km of this run climbed, so there is nothing flat to compare with.' : `No km climbed ${HILLY_M_PER_KM} m or more, so this run's heart rate is mostly about pace and time.`}
        </p>
      )}
      <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>
        From your watch's per-km laps. Each point is a whole km's average, so a short, steep climb looks gentler here, and heart rate takes a minute or two to catch up with a climb.
      </p>
    </section>
  )
}
