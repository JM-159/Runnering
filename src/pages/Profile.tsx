import { useState } from 'react'
import { Database, Download, Heart, RefreshCw, RotateCcw, SlidersHorizontal, User } from 'lucide-react'
import { fmtDate, fmtDistInt, unit } from '../lib/format'
import { age, fitness, hrZones, records, runDate, sum } from '../lib/stats'
import { useStore } from '../lib/store'
import type { GarminData, Profile as ProfileData } from '../lib/types'
import { Field, Seg, SyncButton, SyncStatus } from '../components/ui'

const SECTIONS = [
  { id: 'basic', label: 'Basic info', icon: User },
  { id: 'body', label: 'Body and heart rate', icon: Heart },
  { id: 'prefs', label: 'Preferences', icon: SlidersHorizontal },
  { id: 'data', label: 'Your data', icon: Database },
]

export default function Profile() {
  const store = useStore()
  const { today, profile, runs, update, reset, source, garmin, sync, runSync } = store
  const set = (patch: Partial<ProfileData>) => update({ profile: { ...profile, ...patch } })

  const fit = fitness(records(runs))
  const years = age(profile.dob, today)
  const firstRun = runs[runs.length - 1]
  const initials = profile.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?'
  const zonesOk = profile.maxHr > profile.restingHr

  function exportData() {
    const { races, planned, userRuns, hiddenRunIds, hiddenRaceIds } = store
    const blob = new Blob([JSON.stringify({ profile, races, planned, userRuns, hiddenRunIds, hiddenRaceIds, runs }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'runnering-export.json'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-title">Profile</h1>
          <p className="page-sub">Your details and preferences. These set your heart-rate zones and calorie estimates. Changes save as you type.</p>
        </div>
      </header>

      <div className="profile">
        <nav className="subnav" aria-label="Profile sections">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <a key={id} href={`#/profile`} onClick={e => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>
              <Icon size={17} />{label}
            </a>
          ))}
        </nav>

        <div className="stack">
          <section className="card who">
            <div className="avatar" aria-hidden="true">{initials}</div>
            <div>
              <h2>{profile.name || 'Your name'}</h2>
              <p className="muted">{firstRun ? `Running since ${fmtDate(runDate(firstRun), 'monthYear')}` : 'No runs yet'}</p>
            </div>
            <div className="who-stats">
              <div><span className="label">Runs</span><b className="num">{runs.length}</b></div>
              <div><span className="label">Distance</span><b className="num">{fmtDistInt(sum(runs, r => r.distanceKm))} {unit()}</b></div>
              <div><span className="label">VDOT</span><b className="num">{fit ? fit.vdot.toFixed(1) : '–'}</b></div>
            </div>
          </section>

          <section className="card" id="basic">
            <h2 className="sec">Basic info</h2>
            <p className="sec">Age and sex are used to estimate calories and VO₂ max.</p>
            <div className="form-2">
              <Field label="Display name"><input className="input" value={profile.name} onChange={e => set({ name: e.target.value })} /></Field>
              <Field label="Date of birth" hint={years !== null && years >= 0 ? `Age ${years}` : undefined}>
                <input className="input" type="date" value={profile.dob} onChange={e => set({ dob: e.target.value })} />
              </Field>
              <Seg label="Sex" value={profile.sex} onChange={sex => set({ sex })} options={[{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }, { value: 'unspecified', label: 'Prefer not to say' }]} />
            </div>
          </section>

          <section className="card" id="body">
            <h2 className="sec">Body and heart rate</h2>
            <p className="sec">Your heart-rate zones are calculated from resting and max heart rate. Update them when they change so effort tracking stays accurate.</p>
            <div className="form-2">
              <Num label="Height" unit="cm" value={profile.heightCm} min={100} max={230} onChange={heightCm => set({ heightCm })} />
              <Num label="Weight" unit="kg" value={profile.weightKg} min={30} max={200} onChange={weightKg => set({ weightKg })} />
              <Num label="Resting heart rate" unit="bpm" value={profile.restingHr} min={30} max={110} onChange={restingHr => set({ restingHr })} />
              <Num label="Max heart rate" unit="bpm" value={profile.maxHr} min={120} max={230} onChange={maxHr => set({ maxHr })} />
            </div>
            {zonesOk ? (
              <div className="zone-table">
                {hrZones(profile).map((z, i) => (
                  <div key={z.name} style={{ ['--c' as string]: `var(--z${i + 1})` }}><span className="zone-name"><span className="dot" />Z{i + 1} {z.name}</span><b className="num">{z.lo}–{z.hi} bpm</b></div>
                ))}
              </div>
            ) : <p className="error" style={{ marginTop: 20 }}>Max heart rate needs to be higher than resting heart rate to work out zones.</p>}
          </section>

          <section className="card" id="prefs">
            <h2 className="sec">Preferences</h2>
            <p className="sec">How distances, paces and weeks are shown across the app.</p>
            <div className="form-2">
              <Seg label="Distance unit" value={profile.units} onChange={units => set({ units })} options={[{ value: 'km', label: 'Kilometres' }, { value: 'mi', label: 'Miles' }]} />
              <Seg label="Week starts on" value={profile.weekStart} onChange={weekStart => set({ weekStart })} options={[{ value: 1, label: 'Monday' }, { value: 0, label: 'Sunday' }]} />
            </div>
          </section>

          <section className="card" id="data">
            <h2 className="sec">Your data</h2>
            {source === 'garmin' ? (
              <p className="sec">
                Runs, races, daily heart rate, sleep and the details above come from Garmin Connect, synced {garmin ? fmtDate(new Date(garmin.syncedAt), 'medium') : ''}.
                They are saved in the data folder inside Runnering on this PC{savedToSupabase(garmin?.lastAttempt)}.{readFromSupabase(garmin)}{' '}
                Changes you make in Runnering, like your training plan, are saved on this PC and shared by every browser you open it in. They never go back to Garmin.
              </p>
            ) : (
              <p className="sec">You're seeing sample data. Sync with Garmin to load your own runs. Anything you change is saved on this PC and shared by every browser you open Runnering in.</p>
            )}
            <div className="row wrap">
              <SyncButton label="Sync with Garmin" />
              {source === 'garmin' && (
                <button className="btn" disabled={sync.busy} onClick={() => runSync(true)}><RefreshCw size={17} />Download all runs again</button>
              )}
              <button className="btn" onClick={exportData}><Download size={17} />Export as JSON</button>
              <button className="btn danger" onClick={() => {
                const question = source === 'garmin'
                  ? 'Undo your changes? Runs and races you added, edited or hid in Runnering go back to how Garmin has them. This can\'t be undone.'
                  : 'Reset to the sample data? Runs, races and profile changes you made will be removed. This can\'t be undone.'
                if (window.confirm(question)) reset()
              }}>
                <RotateCcw size={17} />{source === 'garmin' ? 'Undo my changes' : 'Reset to sample data'}
              </button>
            </div>
            <div className="data-status"><SyncStatus /></div>
          </section>
        </div>
      </div>
    </>
  )
}

/** ", and your runs, races, heart rate, sleep and profile are also saved to your Supabase project", or "" before any save there. */
function savedToSupabase(last: GarminData['lastAttempt']): string {
  if (!last?.supabaseRuns) return ''
  const parts = [
    'runs',
    ...(last.supabaseRaces ? ['races'] : []),
    ...(last.supabaseHealth ? ['heart rate', 'sleep'] : []),
    ...(last.supabaseProfile ? ['profile'] : []),
  ]
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  return `, and your ${list} ${parts.length > 1 ? 'are' : 'is'} also saved to your Supabase project`
}

/** " Runnering reads your runs, races, heart rate, sleep and profile from Supabase.", naming only what came from there. */
function readFromSupabase(garmin: GarminData | null | undefined): string {
  const parts = [
    ...(garmin?.runsFrom === 'supabase' ? ['runs'] : []),
    ...(garmin?.racesFrom === 'supabase' ? ['races'] : []),
    ...(garmin?.healthFrom === 'supabase' ? ['heart rate', 'sleep'] : []),
    ...(garmin?.profileFrom === 'supabase' ? ['profile'] : []),
  ]
  if (!parts.length) return ''
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  return ` Runnering reads your ${list} from Supabase.`
}

/** Number input that keeps what was typed, and saves once it is a sensible value. */
function Num(p: { label: string; unit: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(p.value))
  const n = Number(text)
  const ok = text.trim() !== '' && n >= p.min && n <= p.max
  return (
    <Field label={p.label} unit={p.unit} hint={ok ? undefined : `Enter a number from ${p.min} to ${p.max}.`}>
      <input
        className={`input${ok ? '' : ' bad'}`}
        inputMode="decimal"
        value={text}
        aria-invalid={!ok}
        onChange={e => {
          setText(e.target.value)
          const v = Number(e.target.value)
          if (e.target.value.trim() !== '' && v >= p.min && v <= p.max) p.onChange(v)
        }}
      />
    </Field>
  )
}
