import { useMemo, useState } from 'react'
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, MapPin, Plus, Search, Thermometer, Trash2, Trophy } from 'lucide-react'
import { fmtDate, fmtDist, fmtDistInt, fmtDuration, fmtPace, unit } from '../lib/format'
import { ZONE_NAMES, avg, lastDays, monthBuckets, notNull, paceOf, records, runDate, sum, totalPace } from '../lib/stats'
import { useStore } from '../lib/store'
import { EFFECT_LABEL, EFFORTS, KIND_LABEL, type Run } from '../lib/types'
import { AddRunModal, KIND_COLOR, SyncButton, SyncStatus, ZoneBar } from '../components/ui'

type Filter = 'all' | 'outdoor' | 'treadmill' | 'long' | 'races'
type Sort = 'newest' | 'oldest' | 'longest' | 'fastest'

export default function Runs({ selectedId }: { selectedId?: string }) {
  const { today, runs, removeRun } = useStore()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('newest')
  const [closed, setClosed] = useState<string[]>([])
  const [adding, setAdding] = useState(false)

  // Which runs hold a personal record, and over which distances.
  const prs = useMemo(() => {
    const recs = records(runs)
    const map = new Map<string, string[]>()
    for (const e of EFFORTS) {
      const rec = recs[e.key]
      if (rec) map.set(rec.run.id, [...(map.get(rec.run.id) ?? []), e.label])
    }
    return map
  }, [runs])
  const longestId = useMemo(() => runs.reduce<Run | null>((m, r) => (!m || r.distanceKm > m.distanceKm ? r : m), null)?.id, [runs])

  const tests: Record<Filter, (r: Run) => boolean> = {
    all: () => true,
    outdoor: r => r.surface === 'outdoor',
    treadmill: r => r.surface === 'treadmill',
    long: r => r.kind === 'long' || r.distanceKm >= 15,
    races: r => r.kind === 'race' || prs.has(r.id),
  }
  const chips: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' }, { id: 'outdoor', label: 'Outdoor' }, { id: 'treadmill', label: 'Treadmill' },
    { id: 'long', label: 'Long runs' }, { id: 'races', label: 'Races and PRs' },
  ]

  const q = query.trim().toLowerCase()
  const shown = runs
    .filter(tests[filter])
    .filter(r => !q || `${r.name} ${r.place} ${KIND_LABEL[r.kind]} ${fmtDate(runDate(r), 'monthYear')}`.toLowerCase().includes(q))
  if (sort === 'oldest') shown.reverse()
  if (sort === 'longest') shown.sort((a, b) => b.distanceKm - a.distanceKm)
  if (sort === 'fastest') shown.sort((a, b) => paceOf(a) - paceOf(b))

  const byMonth = sort === 'newest' || sort === 'oldest'
  const groups: { key: string; title: string; runs: Run[] }[] = []
  for (const r of shown) {
    const key = byMonth ? r.start.slice(0, 7) : 'all'
    const g = groups[groups.length - 1]
    if (g && g.key === key) g.runs.push(r)
    else groups.push({ key, title: byMonth ? fmtDate(runDate(r), 'monthYear') : sort === 'longest' ? 'Longest first' : 'Fastest pace first', runs: [r] })
  }

  const selected = shown.find(r => r.id === selectedId) ?? shown[0]
  const index = selected ? shown.indexOf(selected) : -1
  const select = (r?: Run) => { if (r) window.location.hash = `#/runs/${r.id}` }

  // ---- year summary ----
  const year = String(today.getFullYear())
  const yearRuns = runs.filter(r => r.start.startsWith(year))
  const months = monthBuckets(runs, today, today.getMonth() + 1).map(m => ({ ...m, km: sum(m.runs, r => r.distanceKm) }))
  const maxKm = Math.max(1, ...months.map(m => m.km))
  const latestMonth = [...months].reverse().find(m => m.km > 0)?.key
  const moving = sum(yearRuns, r => r.movingSec)

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-title">Run history</h1>
          <p className="page-sub">Every run, newest first. Pick one to see its full record.</p>
        </div>
        <div className="head-actions">
          <div className="row">
            <SyncButton label="Sync with Garmin" />
            <button className="btn primary" onClick={() => setAdding(true)}><Plus size={18} /> Add run</button>
          </div>
          <SyncStatus />
        </div>
      </header>

      <section className="card summary">
        <div className="summary-stats">
          <div><div className="label">{year} distance</div><div className="big num">{fmtDistInt(sum(yearRuns, r => r.distanceKm))}<small>{unit()}</small></div></div>
          <div><div className="label">Runs</div><div className="big num">{yearRuns.length}</div></div>
          <div><div className="label">Moving time</div><div className="big num">{Math.floor(moving / 3600)}<small>h</small> {Math.floor((moving % 3600) / 60)}<small>m</small></div></div>
          <div><div className="label">Average pace</div><div className="big num">{fmtPace(totalPace(yearRuns))}<small>/{unit()}</small></div></div>
        </div>
        <div className="bars" role="img" aria-label={`Distance per month in ${year}: ${months.map(m => `${m.label} ${fmtDistInt(m.km)} ${unit()}`).join(', ')}`}>
          {months.map(m => (
            <div key={m.key} className={`bar-col${m.key === latestMonth ? ' now' : ''}`}>
              <span className="num">{fmtDistInt(m.km)}</span>
              <i style={{ height: `${(m.km / maxKm) * 72}%` }} />
              <span>{m.label}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="toolbar">
        <label className="search">
          <Search size={17} />
          <input className="input" type="search" placeholder="Search runs and places" aria-label="Search runs and places" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        {chips.map(c => (
          <button key={c.id} className="chip" aria-pressed={filter === c.id} onClick={() => setFilter(c.id)}>
            {c.label}<span className="num">{runs.filter(tests[c.id]).length}</span>
          </button>
        ))}
        <select className="select" aria-label="Sort runs" value={sort} onChange={e => setSort(e.target.value as Sort)}>
          <option value="newest">Sort: Newest</option>
          <option value="oldest">Sort: Oldest</option>
          <option value="longest">Sort: Longest</option>
          <option value="fastest">Sort: Fastest pace</option>
        </select>
      </div>

      {!selected ? (
        <div className="card empty">
          <strong>{runs.length ? 'No runs match' : 'No runs yet'}</strong>
          {runs.length ? 'Try a different search or filter.' : 'Add your first run to start your history.'}
        </div>
      ) : (
        <div className="runs">
          <div className="card run-list">
            {groups.map(g => {
              const open = !closed.includes(g.key)
              return (
                <div key={g.key}>
                  <button className="month-head" aria-expanded={open} onClick={() => setClosed(c => (open ? [...c, g.key] : c.filter(k => k !== g.key)))}>
                    <ChevronDown size={17} />
                    <b>{g.title}</b>
                    <span className="num"><span>{g.runs.length} runs</span><span>{fmtDist(sum(g.runs, r => r.distanceKm), 1)} {unit()}</span></span>
                  </button>
                  {open && g.runs.map(r => {
                    const d = runDate(r)
                    return (
                      <button key={r.id} className={`run-row${r.id === selected.id ? ' sel' : ''}`} aria-current={r.id === selected.id} onClick={() => select(r)}>
                        <span className="date-badge"><small>{byMonth ? fmtDate(d, 'weekday') : fmtDate(d, 'month')}</small><b className="num">{d.getDate()}</b></span>
                        <span className="grow">
                          <span className="run-name">
                            <span className="truncate">{r.name}</span>
                            {prs.has(r.id) && <span className="tag" style={{ ['--c' as string]: 'var(--amber)' }} title={`Record: ${prs.get(r.id)!.join(', ')}`}><Trophy size={12} />PR</span>}
                            {r.id === longestId && <span className="tag" style={{ ['--c' as string]: 'var(--cyan)' }}>Longest</span>}
                            {r.kind === 'race' && <span className="tag" style={{ ['--c' as string]: 'var(--pink)' }}>Race</span>}
                          </span>
                          <span className="run-sub">{r.surface === 'treadmill' ? 'Treadmill' : 'Outdoor'}, {fmtDate(d, 'time')}{r.tempC != null && `, ${r.tempC}°C`}</span>
                          <ZoneBar zones={r.zones} />
                        </span>
                        <span className="run-nums num">
                          <b>{fmtDist(r.distanceKm)}</b> <span className="unit">{unit()}</span>
                          <div>{fmtPace(paceOf(r))}/{unit()}{r.avgHr ? `, ${r.avgHr} bpm` : ''}</div>
                        </span>
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>

          <Detail
            run={selected}
            prLabels={prs.get(selected.id)}
            onPrev={index > 0 ? () => select(shown[index - 1]) : undefined}
            onNext={index < shown.length - 1 ? () => select(shown[index + 1]) : undefined}
            onDelete={() => {
              const question = selected.id.startsWith('g')
                ? `Hide "${selected.name}" from ${fmtDate(runDate(selected), 'medium')} in Runnering? It stays in Garmin Connect.`
                : `Delete "${selected.name}" from ${fmtDate(runDate(selected), 'medium')}? This can't be undone.`
              if (!window.confirm(question)) return
              removeRun(selected.id)
              window.location.hash = '#/runs'
            }}
          />
        </div>
      )}

      {adding && <AddRunModal onClose={() => setAdding(false)} onAdded={r => { setFilter('all'); setQuery(''); select(r) }} />}
    </>
  )
}

function Detail({ run, prLabels, onPrev, onNext, onDelete }: { run: Run; prLabels?: string[]; onPrev?: () => void; onNext?: () => void; onDelete: () => void }) {
  const { runs } = useStore()
  const d = runDate(run)
  const zoneTotal = run.zones ? sum(run.zones, z => z) : 0
  const topZone = run.zones ? run.zones.indexOf(Math.max(...run.zones)) : -1

  // What "normal" looked like in the 30 days before this run.
  const recent = lastDays(runs, d, 30).filter(r => r.id !== run.id)
  const base = (pick: (r: Run) => number | null) => avg(recent.map(pick).filter(notNull))
  const dynamics = [
    { label: 'Cadence', value: run.cadence, avg: base(r => r.cadence), unit: 'spm', dp: 0, higherIsBetter: true },
    { label: 'Stride length', value: run.strideM, avg: base(r => r.strideM), unit: 'm', dp: 2, higherIsBetter: true },
    { label: 'Ground contact', value: run.gctMs, avg: base(r => r.gctMs), unit: 'ms', dp: 0, higherIsBetter: false },
    { label: 'Vertical oscillation', value: run.vertOscCm, avg: base(r => r.vertOscCm), unit: 'cm', dp: 1, higherIsBetter: false },
  ].filter(x => x.value != null)

  return (
    <article className="card detail">
      <div className="detail-head">
        <div className="grow">
          <h2>{run.name}</h2>
          <div className="meta" style={{ marginTop: 10 }}>
            <span><Calendar size={16} />{fmtDate(d, 'medium')}, {fmtDate(d, 'time')}</span>
            <span><MapPin size={16} />{run.place}</span>
            {run.tempC != null && <span><Thermometer size={16} />{run.tempC}°C</span>}
            <span className="tag" style={{ ['--c' as string]: KIND_COLOR[run.kind] }}>{KIND_LABEL[run.kind]}</span>
            {run.effect && EFFECT_LABEL[run.effect] && EFFECT_LABEL[run.effect] !== KIND_LABEL[run.kind] && (
              <span className="tag" style={{ ['--c' as string]: 'var(--cyan)' }} title="Garmin training effect">{EFFECT_LABEL[run.effect]}</span>
            )}
            {prLabels && <span className="tag" style={{ ['--c' as string]: 'var(--amber)' }}><Trophy size={12} />Best {prLabels.join(', ')}</span>}
            {run.id.startsWith('g') && (
              <a className="link" href={`https://connect.garmin.com/modern/activity/${run.id.slice(1)}`} target="_blank" rel="noreferrer">Open in Garmin Connect</a>
            )}
          </div>
        </div>
        <button className="icon-btn" aria-label="Previous run in list" disabled={!onPrev} onClick={onPrev}><ChevronLeft size={17} /></button>
        <button className="icon-btn" aria-label="Next run in list" disabled={!onNext} onClick={onNext}><ChevronRight size={17} /></button>
        <button className="icon-btn" aria-label={run.id.startsWith('g') ? 'Hide run' : 'Delete run'} title={run.id.startsWith('g') ? 'Hide run' : 'Delete run'} onClick={onDelete}><Trash2 size={16} /></button>
      </div>

      <div className="detail-stats">
        <div>
          <div className="label">Distance</div>
          <div className="big num">{fmtDist(run.distanceKm)}<small>{unit()}</small></div>
          <p>{run.elevGainM != null ? `${run.elevGainM} m elevation gain` : 'No elevation data'}</p>
        </div>
        <div>
          <div className="label">Pace</div>
          <div className="big num">{fmtPace(paceOf(run))}<small>/{unit()}</small></div>
        </div>
        <div>
          <div className="label">Moving time</div>
          <div className="big num">{fmtDuration(run.movingSec)}</div>
          {run.elapsedSec > run.movingSec && <p className="num">{fmtDuration(run.elapsedSec)} elapsed</p>}
        </div>
        <div>
          <div className="label">Average HR</div>
          <div className="big num">{run.avgHr ?? '–'}{run.avgHr && <small>bpm</small>}</div>
          {topZone >= 0 && <p>Mostly zone {topZone + 1}</p>}
        </div>
        <div>
          <div className="label">Calories</div>
          <div className="big num">{run.calories}<small>kcal</small></div>
          <p>{run.vo2max ? `VO₂ max ${run.vo2max.toFixed(1)}` : 'No VO₂ max estimate'}</p>
        </div>
      </div>

      <div className="panels">
        <section className="panel">
          <div className="between" style={{ marginBottom: 6 }}>
            <h3 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--lime)' }} />Running dynamics</h3>
            <span className="muted nowrap" style={{ fontSize: 13 }}>vs last 30 days</span>
          </div>
          {dynamics.length ? dynamics.map(m => {
            const diff = isNaN(m.avg) ? null : m.value! - m.avg
            const flat = diff === null || Math.abs(diff) < 0.5 * 10 ** -m.dp
            const good = diff !== null && diff > 0 === m.higherIsBetter
            return (
              <div className="dyn" key={m.label}>
                <span>{m.label}</span>
                <span className="num">
                  <b>{m.value!.toFixed(m.dp)}</b><span className="unit">{m.unit}</span>
                  {diff !== null && <em className={flat ? 'muted' : good ? 'up' : 'down'}>{flat ? 'same as usual' : `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(m.dp)}`}</em>}
                </span>
              </div>
            )
          }) : <p className="muted" style={{ padding: '14px 0' }}>No cadence or stride data was recorded for this run.</p>}
        </section>

        <section className="panel">
          <div className="between" style={{ marginBottom: 10 }}>
            <h3 className="card-title"><span className="dot" style={{ ['--c' as string]: 'var(--cyan)' }} />Heart-rate zones</h3>
            {run.zones && <span className="muted num" style={{ fontSize: 13 }}>{fmtDuration(zoneTotal)} recorded</span>}
          </div>
          {run.zones ? <>
            <div className="split" style={{ height: 12, borderRadius: 6, margin: '0 0 14px' }}>
              {run.zones.map((z, i) => z > 0 && <i key={i} style={{ flex: z, ['--c' as string]: `var(--z${i + 1})` }} />)}
            </div>
            {run.zones.map((z, i) => (
              <div className="zone" key={i} style={{ ['--c' as string]: `var(--z${i + 1})` }}>
                <span className="name"><i />Z{i + 1} {ZONE_NAMES[i]}</span>
                <div className="meter"><i style={{ width: `${(z / zoneTotal) * 100}%` }} /></div>
                <span className="num">{fmtDuration(z)}</span>
                <span className="num muted">{Math.round((z / zoneTotal) * 100)}%</span>
              </div>
            ))}
          </> : <p className="muted" style={{ padding: '14px 0' }}>No heart-rate zone data was recorded for this run.</p>}
        </section>
      </div>
    </article>
  )
}
