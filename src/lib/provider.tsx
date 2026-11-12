// Loads and saves app state.
//
// Runs, races, profile details, daily heart rate and sleep come from Garmin
// (served by the dev server) once synced, and from the built-in sample season
// otherwise. Everything the user changes in Runnering is kept in this browser's
// localStorage and layered on top.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { dayKey, parseDay, setUnits, startOfDay } from './format'
import { SAMPLE_PLANNED_IDS, SAMPLE_RACE_IDS, buildSample, defaultProfile, sampleHealth } from './sample'
import { StoreContext, type Saved, type Store, type SyncState } from './store'
import type { GarminData, Profile } from './types'

// Named after the app's first name, Larian. Kept so saved changes carry over.
const KEY = 'larian.v1'

function fresh(): Saved {
  const anchor = startOfDay(new Date())
  const sample = buildSample(anchor)
  return {
    anchor: dayKey(anchor), profile: defaultProfile, races: sample.races, planned: sample.planned,
    userRuns: [], hiddenRunIds: [], hiddenRaceIds: [],
  }
}

function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const s = JSON.parse(raw) as Saved
      if (s.anchor && s.profile && Array.isArray(s.races)) return { ...fresh(), ...s }
    }
  } catch { /* unreadable or blocked storage: start from the sample */ }
  return fresh()
}

/** Fill the profile from Garmin once, unless the user has already made it their own. */
function withGarminProfile(s: Saved, data: GarminData): Saved {
  if (s.profileSource === 'garmin' || s.profile.name !== defaultProfile.name) return s
  const picked: Partial<Profile> = {}
  for (const [k, v] of Object.entries(data.profile ?? {})) {
    if (v !== null && v !== undefined && v !== '' && k in defaultProfile) (picked as Record<string, unknown>)[k] = v
  }
  return { ...s, profileSource: 'garmin', profile: { ...s.profile, ...picked } }
}

async function fetchGarmin(): Promise<GarminData | null> {
  const res = await fetch('/api/garmin', { cache: 'no-store' })
  if (!res.ok) return null
  const data = (await res.json()) as GarminData
  return Array.isArray(data?.runs) ? data : null
}

interface SyncReply {
  ok: boolean
  message?: string
  newRuns?: number
  totalRuns?: number
  weatherLeft?: number
  /** How many runs were saved to Supabase; null while Supabase isn't set up. */
  supabaseRuns?: number | null
  warnings?: string[]
}

function describe(reply: SyncReply): string {
  const n = reply.newRuns ?? 0
  const parts = [n ? `Synced ${n} new run${n === 1 ? '' : 's'}.` : 'Synced. No new runs.']
  if (reply.supabaseRuns) parts.push('Saved to Supabase.')
  if (reply.weatherLeft) parts.push(`Temperatures for ${reply.weatherLeft} older run${reply.weatherLeft === 1 ? '' : 's'} come with the next sync.`)
  if (reply.warnings?.length) parts.push(...reply.warnings)
  return parts.join(' ')
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<Saved>(load)
  const [garmin, setGarmin] = useState<GarminData | null>(null)
  const [source, setSource] = useState<Store['source']>('loading')
  const [sync, setSync] = useState<SyncState>({ busy: false, message: null, error: false })
  const today = useMemo(() => startOfDay(new Date()), [])

  const applyGarmin = useCallback((data: GarminData | null) => {
    setGarmin(data)
    setSource(data ? 'garmin' : 'sample')
    if (data) setSaved(s => withGarminProfile(s, data))
  }, [])

  useEffect(() => {
    fetchGarmin().then(applyGarmin, () => applyGarmin(null))
    // The daily sync runs outside the app, so pick up its result when the user comes back.
    const onVisible = () => {
      if (document.visibilityState === 'visible') fetchGarmin().then(d => { if (d) applyGarmin(d) }, () => {})
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [applyGarmin])

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(saved)) } catch { /* keep working in memory */ }
  }, [saved])

  const runSync = useCallback(async (full = false) => {
    setSync({ busy: true, message: full ? 'Downloading all your runs again. This takes about a minute.' : 'Syncing with Garmin…', error: false })
    try {
      const res = await fetch(`/api/garmin/sync${full ? '?full=1' : ''}`, { method: 'POST' })
      const reply = (await res.json().catch(() => ({ ok: false }))) as SyncReply
      if (!reply.ok) {
        const fallback = res.status === 404 ? 'Sync only works while Runnering runs with "npm run dev".' : 'Sync failed.'
        setSync({ busy: false, message: reply.message || fallback, error: true })
        return
      }
      applyGarmin(await fetchGarmin())
      setSync({ busy: false, message: describe(reply), error: false })
    } catch {
      setSync({ busy: false, message: 'Couldn\'t reach the Runnering dev server. Start it with "npm run dev", then press Sync.', error: true })
    }
  }, [applyGarmin])

  const sampleRuns = useMemo(() => (garmin ? [] : buildSample(parseDay(saved.anchor)).runs), [garmin, saved.anchor])

  const runs = useMemo(() => {
    const hidden = new Set(saved.hiddenRunIds)
    const base = garmin ? garmin.runs : sampleRuns
    return [...base.filter(r => !hidden.has(r.id)), ...saved.userRuns].sort((a, b) => (a.start < b.start ? 1 : -1))
  }, [garmin, sampleRuns, saved.userRuns, saved.hiddenRunIds])

  const races = useMemo(() => {
    const hidden = new Set(saved.hiddenRaceIds)
    if (!garmin) return saved.races.filter(r => !hidden.has(r.id))
    const own = saved.races.filter(r => !SAMPLE_RACE_IDS.has(r.id) && !hidden.has(r.id))
    const edited = new Set(own.map(r => r.id))
    return [...garmin.races.filter(r => !edited.has(r.id) && !hidden.has(r.id)), ...own]
  }, [garmin, saved.races, saved.hiddenRaceIds])

  const health = useMemo(() => (garmin ? garmin.health ?? [] : sampleHealth(parseDay(saved.anchor))), [garmin, saved.anchor])

  const planned = useMemo(
    () => (garmin ? saved.planned.filter(p => !SAMPLE_PLANNED_IDS.has(p.id)) : saved.planned),
    [garmin, saved.planned],
  )

  setUnits(saved.profile.units)

  const store: Store = {
    ...saved,
    races,
    planned,
    today,
    source,
    garmin,
    runs,
    health,
    sync,
    runSync,
    update: patch => setSaved(s => ({ ...s, ...patch })),
    addRun: run => setSaved(s => ({ ...s, userRuns: [...s.userRuns, run] })),
    removeRun: id => setSaved(s => ({
      ...s,
      userRuns: s.userRuns.filter(r => r.id !== id),
      // Sample and Garmin runs can't be deleted at the source, so they are hidden instead.
      hiddenRunIds: id.startsWith('u') ? s.hiddenRunIds : [...s.hiddenRunIds, id],
    })),
    saveRace: race => setSaved(s => ({
      ...s,
      races: s.races.some(r => r.id === race.id) ? s.races.map(r => (r.id === race.id ? race : r)) : [...s.races, race],
    })),
    removeRace: id => setSaved(s => ({
      ...s,
      races: s.races.filter(r => r.id !== id),
      hiddenRaceIds: id.startsWith('g-') ? [...s.hiddenRaceIds, id] : s.hiddenRaceIds,
    })),
    reset: () => setSaved(garmin ? withGarminProfile(fresh(), garmin) : fresh()),
  }

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}
