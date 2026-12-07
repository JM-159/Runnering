// Two runs side by side: chosen from your history, shown oldest first, with an analysis of what
// changed and why, the per-km laps on one chart, and every number in one table.

import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useWidth } from '../components/CourseProfile'
import { PointList } from '../components/RunAnalysis'
import { compareRuns, suggestPartner, type Comparison } from '../lib/compareRuns'
import { fmtDate, fmtDist, fmtPace, unit } from '../lib/format'
import { ANSWERS } from '../lib/runAnalysis'
import { paceOf, runDate } from '../lib/stats'
import { useStore } from '../lib/store'
import { KIND_LABEL, type Run } from '../lib/types'

/** The earlier run's colour, then the later one's. */
const COLORS = ['var(--amber)', 'var(--cyan)'] as const
const short = (r: Run) => fmtDate(runDate(r), 'short')
const optionText = (r: Run) => `${fmtDate(runDate(r), 'medium')}, ${fmtDist(r.distanceKm, 1)} ${unit()}, ${r.name}`

export default function Compare({ ids }: { ids: (string | undefined)[] }) {
  const { runs, checkIns, runNotes } = useStore()
  const first = runs.find(r => r.id === ids[0]) ?? runs[0]
  const second = runs.find(r => r.id === ids[1] && r.id !== first?.id) ?? (first ? suggestPartner(first, runs) : null)
  const cmp = useMemo(
    () => (first && second ? compareRuns(first, second, { checkIns, runNotes, answers: ANSWERS }) : null),
    [first, second, checkIns, runNotes],
  )
  const choose = (i: 0 | 1, id: string) => {
    const next = [first?.id, second?.id]
    next[i] = id
    window.location.hash = `#/runs/compare/${next.join('/')}`
  }

  return (
    <>
      <header className="page-head">
        <div>
          <a className="link back-link" href={first ? `#/runs/${first.id}` : '#/runs'}><ArrowLeft size={16} aria-hidden="true" />Run history</a>
          <h1 className="page-title">Compare runs</h1>
          <p className="page-sub">Pick any two runs. They're shown oldest first, with what changed between them and why.</p>
        </div>
      </header>

      {!cmp || !first || !second ? (
        <div className="card empty"><strong>Two runs are needed</strong>Add another run to compare it with this one.</div>
      ) : <>
        <section className="card cmp-pick" aria-label="Runs to compare">
          {([first, second] as const).map((r, i) => (
            <label key={i}>
              <span className="label">Run {i + 1}</span>
              <select className="select" value={r.id} onChange={e => choose(i as 0 | 1, e.target.value)}>
                {runs.filter(x => x.id === r.id || x.id !== (i ? first : second).id).map(x => <option key={x.id} value={x.id}>{optionText(x)}</option>)}
              </select>
            </label>
          ))}
        </section>

        <div className="cmp-runs">
          {cmp.runs.map((r, i) => (
            <a key={r.id} className="card cmp-run" href={`#/runs/${r.id}`} style={{ ['--c' as string]: COLORS[i] }}>
              <span className="cmp-when"><i />{i ? 'Later' : 'Earlier'}, {fmtDate(runDate(r), 'medium')}</span>
              <b className="truncate">{r.name}</b>
              <span className="cmp-nums num">
                <span><b>{fmtDist(r.distanceKm)}</b> {unit()}</span>
                <span><b>{fmtPace(paceOf(r))}</b> /{unit()}</span>
                {r.avgHr && <span><b>{r.avgHr}</b> bpm</span>}
              </span>
              <span className="muted">{KIND_LABEL[r.kind]}{r.surface === 'treadmill' ? ', treadmill' : ''}{r.tempC != null ? `, ${Math.round(r.tempC)} °C` : ''}</span>
            </a>
          ))}
        </div>

        <section className="panel analysis" aria-labelledby="cmp-analysis">
          <h2 className="card-title" id="cmp-analysis"><span className="dot" style={{ ['--c' as string]: 'var(--violet)' }} />{cmp.headline}</h2>
          <PointList points={cmp.points} />
        </section>

        <LapCompare runs={cmp.runs} />
        <CompareTable cmp={cmp} />
      </>}
    </>
  )
}

type Metric = 'pace' | 'hr' | 'height'
const METRICS: { id: Metric; label: string }[] = [{ id: 'pace', label: 'Pace' }, { id: 'hr', label: 'Heart rate' }, { id: 'height', label: 'Elevation' }]

/** Each run's per-km laps, with where each starts and ends, and the height above the start at its end. */
function lapsOf(r: Run) {
  let km = 0, h = 0
  return (r.splits ?? []).filter(l => l.km > 0 && l.movingSec > 0).map(l => {
    const start = km
    km += l.km
    h += (l.gainM ?? 0) - (l.lossM ?? 0)
    return { start, end: km, km: l.km, pace: l.movingSec / l.km, hr: l.hr, height: h }
  })
}
type LapPoint = ReturnType<typeof lapsOf>[number]

/** The two runs' laps on one km axis: pace, heart rate or height, with one readout per km. */
function LapCompare({ runs }: { runs: [Run, Run] }) {
  const [metric, setMetric] = useState<Metric>('pace')
  const [active, setActive] = useState<number | null>(null)
  const [keyboard, setKeyboard] = useState(false)
  const [ref, width] = useWidth()
  const series = runs.map(lapsOf)
  const missing = runs.filter((_, i) => !series[i].length)
  if (missing.length === 2) {
    return (
      <section className="panel cmp-chart">
        <h2 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--cyan)' }} />Km by km</h2>
        <p className="muted" style={{ marginTop: 8 }}>Neither run has per-km laps. Garmin sync downloads them for your 20 most recent runs and races.</p>
      </section>
    )
  }

  const H = 220, L = 52, R = 12, T = 12, B = 28
  const total = Math.max(...series.map(s => s[s.length - 1]?.end ?? 0))
  const w = Math.max(0, width - L - R)
  const sx = (km: number) => L + (km / total) * w
  const value = (p: LapPoint) => (metric === 'pace' ? p.pace : metric === 'hr' ? p.hr : p.height)
  const all = series.flat().map(value).filter((v): v is number => v != null)
  if (metric === 'height') all.push(0)
  let lo = Math.min(...all), hi = Math.max(...all)
  const minSpan = metric === 'pace' ? 30 : metric === 'hr' ? 20 : 20
  if (hi - lo < minSpan) { const m = (hi + lo) / 2; lo = m - minSpan / 2; hi = m + minSpan / 2 }
  // Faster is higher on the chart, so for pace the scale runs the other way.
  const sy = (v: number) => T + (metric === 'pace' ? (v - lo) / (hi - lo) : 1 - (v - lo) / (hi - lo)) * (H - T - B)
  const show = (v: number) => (metric === 'pace' ? `${fmtPace(v)} /${unit()}` : metric === 'hr' ? `${Math.round(v)} bpm` : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))} m`)
  const xOf = (p: LapPoint) => (metric === 'height' ? p.end : p.start + p.km / 2)
  const path = (s: LapPoint[]) => {
    const pts = metric === 'height' ? [{ x: sx(0), y: sy(0) }] : []
    let d = ''
    for (const p of s) {
      const v = value(p)
      if (v == null) { d += flush(pts); continue }
      pts.push({ x: sx(xOf(p)), y: sy(v) })
    }
    return d + flush(pts)
  }
  function flush(pts: { x: number; y: number }[]) {
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
    pts.length = 0
    return d + ' '
  }

  const kms = Math.ceil(total - 0.05)
  const step = [1, 2, 5, 10].find(s => (total / s) * 30 <= w) ?? 10
  const ticks = Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step).filter(k => sx(total) - sx(k) > 48 || k === 0)
  const lapAt = (s: LapPoint[], km: number) => s.findIndex(p => km >= p.start && km < p.end)

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    setKeyboard(false)
    setActive(Math.max(0, Math.min(kms - 1, Math.floor(((px - L) / w) * total))))
  }
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') { setActive(null); return }
    const at = active ?? 0
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: kms - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    setKeyboard(true)
    setActive(Math.max(0, Math.min(kms - 1, to)))
  }

  const at = active != null ? series.map(s => { const i = lapAt(s, active + 0.5); return i >= 0 ? s[i] : null }) : null
  const vals = at?.map(p => (p ? value(p) : null))
  const tip = at && {
    title: `Km ${active! + 1}`,
    rows: runs.map((r, i) => ({ color: COLORS[i], value: vals![i] != null ? show(vals![i]!) : 'no lap', label: short(r) })),
    diff: vals![0] != null && vals![1] != null && Math.round(vals![1]! - vals![0]!) !== 0
      ? metric === 'pace'
        ? `${Math.round(Math.abs(vals![1]! - vals![0]!))} s/km ${vals![1]! < vals![0]! ? 'faster' : 'slower'} on ${short(runs[1])}`
        : `${vals![1]! > vals![0]! ? '+' : '−'}${Math.abs(Math.round(vals![1]! - vals![0]!))} ${metric === 'hr' ? 'bpm' : 'm'} on ${short(runs[1])}`
      : null,
  }
  const tipX = active != null ? sx(active + 0.5) : 0
  const narrow = width < 420
  const flip = tipX > width / 2

  return (
    <section className="panel cmp-chart">
      <div className="between" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
        <h2 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--cyan)' }} />Km by km</h2>
        <div className="seg small" role="group" aria-label="What to show">
          {METRICS.map(m => <button key={m.id} type="button" aria-pressed={metric === m.id} onClick={() => setMetric(m.id)}>{m.label}</button>)}
        </div>
      </div>
      <div
        ref={ref}
        className="hc-plot"
        tabIndex={0}
        aria-label={`${METRICS.find(m => m.id === metric)!.label} for each km of both runs. Use the left and right arrow keys to read each km.`}
        onKeyDown={onKey}
        onFocus={e => { if (e.currentTarget.matches(':focus-visible') && active == null) { setKeyboard(true); setActive(0) } }}
        onBlur={() => { setKeyboard(false); setActive(null) }}
      >
        {width > 0 && (
          <svg className="chart" width={width} height={H} viewBox={`0 0 ${width} ${H}`} aria-hidden="true" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setActive(null)}>
            {active != null && <rect x={sx(active)} y={T} width={sx(Math.min(total, active + 1)) - sx(active)} height={H - T - B} fill="var(--line-2)" fillOpacity={0.6} />}
            {[hi, lo].map((v, i) => (
              <g key={i}>
                <line x1={L} x2={L + w} y1={sy(v)} y2={sy(v)} stroke="var(--line)" />
                <text x={L - 8} y={sy(v) + 4} textAnchor="end">{metric === 'pace' ? fmtPace(v) : show(v)}</text>
              </g>
            ))}
            {metric === 'height' && <line x1={L} x2={L + w} y1={sy(0)} y2={sy(0)} stroke="var(--line-2)" strokeDasharray="3 3" />}
            {ticks.map(k => <text key={k} x={sx(k)} y={H - 8} textAnchor={k === 0 ? 'start' : 'middle'}>{k}</text>)}
            <text x={sx(total)} y={H - 8} textAnchor="end">{total.toFixed(1)} km</text>
            {series.map((s, i) => s.length > 0 && (
              <g key={i}>
                <path d={path(s)} fill="none" stroke={COLORS[i]} strokeWidth={2.5} strokeLinejoin="round" />
                {metric !== 'height' && s.map((p, j) => value(p) != null && (
                  <circle key={j} cx={sx(xOf(p))} cy={sy(value(p)!)} r={at?.[i] === p ? 5 : 2.5} fill={COLORS[i]} />
                ))}
              </g>
            ))}
          </svg>
        )}
        {tip && (
          <div className="hc-tip" style={narrow ? (flip ? { left: 0 } : { right: 0 }) : flip ? { right: width - tipX + 14 } : { left: tipX + 14 }}>
            <div className="hc-tip-title">{tip.title}</div>
            {tip.rows.map(r => (
              <div key={r.label} className="hc-tip-row"><i style={{ ['--c' as string]: r.color }} /><b className="num">{r.value}</b><span>{r.label}</span></div>
            ))}
            {tip.diff && <div className="hc-tip-row sub">{tip.diff}</div>}
          </div>
        )}
        <div className="sr-only" aria-live="polite">
          {keyboard && tip ? `${tip.title}: ${tip.rows.map(r => `${r.label} ${r.value}`).join(', ')}${tip.diff ? `, ${tip.diff}` : ''}` : ''}
        </div>
      </div>
      <p className="elev-legend muted">
        {runs.map((r, i) => <span key={r.id}><i style={{ background: COLORS[i] }} />{short(r)}</span>)}
        <span>{metric === 'pace' ? 'Faster is higher' : metric === 'height' ? 'Metres above or below each start' : 'Each km\'s average'}</span>
      </p>
      {missing.length === 1 && <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>The {short(missing[0])} run has no per-km laps. Garmin sync downloads them for your 20 most recent runs and races.</p>}
    </section>
  )
}

/** Every number both runs have, section by section, with the change from the earlier to the later. */
function CompareTable({ cmp }: { cmp: Comparison }) {
  const [a, b] = cmp.runs
  return (
    <section className="panel cmp-table-wrap" aria-labelledby="cmp-table">
      <h2 className="card-title" id="cmp-table"><span className="dot" style={{ ['--c' as string]: 'var(--lime)' }} />All the numbers</h2>
      <div className="cmp-scroll">
        <table className="cmp-table">
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">Measure</span></th>
              {[a, b].map((r, i) => <th key={r.id} scope="col" style={{ ['--c' as string]: COLORS[i] }}><i />{short(r)}</th>)}
              <th scope="col">Change</th>
            </tr>
          </thead>
          {cmp.sections.map(s => (
            <tbody key={s.title}>
              <tr className="cmp-section"><th scope="rowgroup" colSpan={4}>{s.title}</th></tr>
              {s.rows.map(r => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  {r.values.map((v, i) => <td key={i} className={`num${r.better === i ? ' best' : ''}`}>{v}</td>)}
                  <td className={`num ${r.better === 1 ? 'up' : r.better === 0 ? 'down' : 'muted'}`}>{r.diff ?? ''}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>Change is the later run minus the earlier. Green means the later run did better on that measure, red that it did worse; the rest have no better side.</p>
    </section>
  )
}
