import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { dayKey, parseDuration } from '../lib/format'
import { effortsFor } from '../lib/sample'
import { uid, useStore } from '../lib/store'
import { KIND_LABEL, type Run, type RunKind } from '../lib/types'

export const KIND_COLOR: Record<RunKind, string> = {
  easy: 'var(--cyan)',
  long: 'var(--violet)',
  tempo: 'var(--amber)',
  intervals: 'var(--pink)',
  race: 'var(--lime)',
  recovery: 'var(--z1)',
}
export const KINDS = Object.keys(KIND_LABEL) as RunKind[]

export function SyncButton({ label = 'Sync' }: { label?: string }) {
  const { sync, runSync } = useStore()
  return (
    <button className="btn" onClick={() => runSync()} disabled={sync.busy} aria-busy={sync.busy}>
      <RefreshCw size={17} className={sync.busy ? 'spin' : undefined} />
      {sync.busy ? 'Syncing…' : label}
    </button>
  )
}

function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (!isFinite(mins)) return ''
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

/** One line under a page header: the latest sync result, or when Garmin last synced. */
export function SyncStatus() {
  const { sync, garmin } = useStore()
  const [, tick] = useState(0)
  useEffect(() => {
    const t = window.setInterval(() => tick(n => n + 1), 60000)
    return () => window.clearInterval(t)
  }, [])
  const last = garmin?.lastAttempt
  const failed = !!last && !last.ok && new Date(last.at) > new Date(garmin!.syncedAt)
  const note = garmin?.supabaseNote
  const text = sync.message
    ?? (failed ? `${last!.source === 'scheduled' ? 'Daily sync' : 'Last sync'} failed ${ago(last!.at)}. ${last!.message ?? ''}`.trim()
      : note ?? (garmin ? `Garmin synced ${ago(garmin.syncedAt)}` : null))
  if (!text) return null
  const bad = sync.message ? sync.error : failed || !!note
  return <p className={`sync-status${bad ? ' bad' : ''}`} role="status">{text}</p>
}

export function Modal(props: { title: string; onClose: () => void; onSubmit: () => void; submitLabel: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d || d.open) return
    d.showModal()
    // showModal focuses the first control; start on the one the form marks instead.
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus()
  }, [])
  const submit = (e: FormEvent) => { e.preventDefault(); props.onSubmit() }
  return (
    <dialog
      ref={ref}
      className="modal"
      onClose={props.onClose}
      onMouseDown={e => {
        const b = e.currentTarget.getBoundingClientRect()
        const outside = e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom
        if (outside) props.onClose()
      }}
    >
      <form onSubmit={submit}>
        <h2>{props.title}</h2>
        <div className="modal-body">{props.children}</div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={props.onClose}>Cancel</button>
          <button type="submit" className="btn primary">{props.submitLabel}</button>
        </div>
      </form>
    </dialog>
  )
}

export function Field(props: { label: string; hint?: string; unit?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{props.label}</span>
      {props.unit ? <div className="with-unit">{props.children}<em>{props.unit}</em></div> : props.children}
      {props.hint && <small>{props.hint}</small>}
    </label>
  )
}

export function Seg<T extends string | number | boolean>(props: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; hint?: string }) {
  return (
    <div className="field">
      <span>{props.label}</span>
      <div className="seg" role="group" aria-label={props.label}>
        {props.options.map(o => (
          <button type="button" key={String(o.value)} aria-pressed={o.value === props.value} onClick={() => props.onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
      {props.hint && <small>{props.hint}</small>}
    </div>
  )
}

export function ZoneBar({ zones }: { zones: number[] | null }) {
  if (!zones) return null
  const total = zones.reduce((a, b) => a + b, 0) || 1
  return (
    <div className="zonebar" aria-hidden="true">
      {zones.map((z, i) => z / total > 0.02 && <i key={i} style={{ width: `${(z / total) * 100}%`, ['--c' as string]: `var(--z${i + 1})` }} />)}
    </div>
  )
}

export function AddRunModal({ onClose, onAdded }: { onClose: () => void; onAdded?: (run: Run) => void }) {
  const { today, profile, addRun } = useStore()
  const [date, setDate] = useState(dayKey(today))
  const [time, setTime] = useState('07:00')
  const [distance, setDistance] = useState('')
  const [duration, setDuration] = useState('')
  const [kind, setKind] = useState<RunKind>('easy')
  const [surface, setSurface] = useState<Run['surface']>('outdoor')
  const [hr, setHr] = useState('')
  const [place, setPlace] = useState('')
  const [error, setError] = useState('')

  function save() {
    const typed = Number(distance)
    const sec = parseDuration(duration)
    if (!date) return setError('Pick the date of the run.')
    if (!(typed > 0)) return setError('Enter the distance as a number greater than zero.')
    if (!sec) return setError('Enter the time as h:mm:ss or mm:ss, for example 32:15.')
    const km = profile.units === 'mi' ? typed * 1.609344 : typed
    const spot = surface === 'treadmill' ? 'Treadmill' : place.trim() || 'Outdoor'
    const run: Run = {
      id: `u${uid()}`,
      start: `${date}T${time || '07:00'}`,
      name: surface === 'treadmill' ? 'Treadmill run' : place.trim() ? `${place.trim()} ${KIND_LABEL[kind].toLowerCase()}` : KIND_LABEL[kind],
      place: spot,
      surface,
      kind,
      distanceKm: Math.round(km * 100) / 100,
      movingSec: sec,
      elapsedSec: sec,
      avgHr: Number(hr) > 0 ? Math.round(Number(hr)) : null,
      cadence: null, strideM: null, gctMs: null, vertOscCm: null, elevGainM: null, tempC: null, zones: null, vo2max: null,
      calories: Math.round(profile.weightKg * km * 1.04),
      efforts: effortsFor(km, sec, kind),
      userAdded: true,
    }
    addRun(run)
    onAdded?.(run)
    onClose()
  }

  return (
    <Modal title="Add a run" submitLabel="Add run" onClose={onClose} onSubmit={save}>
      <div className="form-2">
        <Field label="Date"><input className="input" type="date" value={date} max={dayKey(today)} onChange={e => setDate(e.target.value)} required /></Field>
        <Field label="Start time"><input className="input" type="time" value={time} onChange={e => setTime(e.target.value)} /></Field>
        <Field label="Distance" unit={profile.units}><input className="input" inputMode="decimal" value={distance} onChange={e => setDistance(e.target.value)} placeholder="5.00" data-autofocus /></Field>
        <Field label="Time"><input className="input" value={duration} onChange={e => setDuration(e.target.value)} placeholder="32:15" /></Field>
        <Field label="Type">
          <select className="select" value={kind} onChange={e => setKind(e.target.value as RunKind)}>
            {KINDS.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </Field>
        <Field label="Average heart rate" unit="bpm" hint="Optional"><input className="input" inputMode="numeric" value={hr} onChange={e => setHr(e.target.value)} /></Field>
      </div>
      <Seg label="Where" value={surface} onChange={setSurface} options={[{ value: 'outdoor', label: 'Outdoor' }, { value: 'treadmill', label: 'Treadmill' }]} />
      {surface === 'outdoor' && (
        <Field label="Place" hint="Optional. Used in the run's name."><input className="input" value={place} onChange={e => setPlace(e.target.value)} placeholder="Shah Alam" /></Field>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  )
}
