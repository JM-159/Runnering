// The analysis at the top of a run's page, with its one question, and the elevation profile
// from Garmin's per-km laps. The wording comes from src/lib/runAnalysis.ts.

import { AlertTriangle, CheckCircle2, Info, MessageCircleQuestion } from 'lucide-react'
import { ANSWERS, type RunAnalysis } from '../lib/runAnalysis'
import { useStore } from '../lib/store'
import type { Run } from '../lib/types'

const TONE = {
  good: { icon: CheckCircle2, color: 'var(--lime)' },
  note: { icon: Info, color: 'var(--cyan)' },
  warn: { icon: AlertTriangle, color: 'var(--amber)' },
} as const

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
      <ul className="analysis-points">
        {analysis.points.map((p, i) => {
          const { icon: Icon, color } = TONE[p.tone]
          return (
            <li key={i} style={{ ['--c' as string]: color }}>
              <Icon size={16} aria-hidden="true" />
              <span>{p.text}</span>
            </li>
          )
        })}
      </ul>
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

/** Height along the run from the per-km laps: climb minus descent, lap by lap. */
export function ElevationProfile({ elevation }: { elevation: NonNullable<RunAnalysis['elevation']> }) {
  const W = 620, H = 150, L = 40, R = 10, T = 12, B = 28
  const pts: { km: number; h: number }[] = [{ km: 0, h: 0 }]
  for (const l of elevation.laps) {
    const last = pts[pts.length - 1]
    pts.push({ km: last.km + l.km, h: last.h + l.gainM - l.lossM })
  }
  const total = pts[pts.length - 1].km
  const lo = Math.min(...pts.map(p => p.h)), hi = Math.max(...pts.map(p => p.h))
  const span = Math.max(hi - lo, 20) // a flat run stays flat on the chart
  const mid = (hi + lo) / 2
  const sx = (km: number) => L + (km / total) * (W - L - R)
  const sy = (h: number) => T + (1 - (h - (mid - span / 2)) / span) * (H - T - B)
  const line = pts.map(p => `${sx(p.km)},${sy(p.h)}`).join(' ')
  const kmTicks = Array.from({ length: Math.floor(total) + 1 }, (_, i) => i).filter(k => total <= 12 || k % 5 === 0)
  return (
    <section className="panel">
      <div className="between" style={{ marginBottom: 6 }}>
        <h3 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--amber)' }} />Elevation</h3>
        <span className="muted num" style={{ fontSize: 13 }}>{elevation.gainM} m up, {elevation.lossM} m down</span>
      </div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={`Elevation by km, relative to the start: ${pts.slice(1).map(p => `${p.km.toFixed(1)} km ${p.h >= 0 ? '+' : ''}${Math.round(p.h)} m`).join(', ')}`}>
        <polygon points={`${sx(0)},${H - B} ${line} ${sx(total)},${H - B}`} fill="var(--amber)" fillOpacity="0.14" />
        <polyline points={line} fill="none" stroke="var(--amber)" strokeWidth="2.5" strokeLinejoin="round" />
        <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke="var(--line)" />
        {kmTicks.map(k => <text key={k} x={sx(k)} y={H - 8} textAnchor="middle">{k}</text>)}
        <text x={L - 8} y={sy(hi) + 4} textAnchor="end">{hi >= 0 ? '+' : ''}{Math.round(hi)}</text>
        <text x={L - 8} y={sy(lo) + 4} textAnchor="end">{lo >= 0 ? '+' : ''}{Math.round(lo)}</text>
      </svg>
      <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Metres above or below the start, by km, from your watch's per-km laps.</p>
    </section>
  )
}
