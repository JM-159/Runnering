// Loads and saves app state.
//
// Runs, races, profile details, daily heart rate and sleep come from Garmin
// (served by the dev server) once synced, and from the built-in sample season
// otherwise. Everything the user changes in Runnering (the training plan, races,
// profile, ratings) is layered on top. It is saved on the dev server, in
// data/app-state.json, so every browser on this PC shows the same, and in this
// browser's localStorage as well, so the app still works without the dev server.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { dayKey, parseDay, setUnits, startOfDay } from './format'
import { mergeSaved, rebase } from './merge'
import { SAMPLE_PLANNED_IDS, SAMPLE_RACE_IDS, buildSample, defaultProfile, sampleHealth } from './sample'
import { StoreContext, type Saved, type Store, type SyncState } from './store'
import type { GarminData, Profile } from './types'

// Named after the app's first name, Larian. Kept so saved changes carry over.
const KEY = 'larian.v1'
/** Which shared copy this browser's copy matches, and whether it has changes not saved there yet. */
const SYNC_KEY = 'larian.v1.shared'
/** Changes wait this long, so a burst of clicks is saved once. */
const PUSH_DELAY_MS = 400

interface Shared { savedAt: string; state: Saved }
interface SyncMeta { savedAt: string | null; dirty: boolean }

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

function readMeta(): SyncMeta | null {
  try {
    const raw = localStorage.getItem(SYNC_KEY)
    return raw ? (JSON.parse(raw) as SyncMeta) : null
  } catch { return null }
}

function writeMeta(meta: SyncMeta) {
  try { localStorage.setItem(SYNC_KEY, JSON.stringify(meta)) } catch { /* keep working in memory */ }
}

/** The shared copy: null when no browser has saved one yet, undefined without the dev server. */
async function fetchShared(): Promise<Shared | null | undefined> {
  try {
    const res = await fetch('/api/state', { cache: 'no-store' })
    const body = await res.json().catch(() => null)
    if (res.status === 404) return body?.error === 'no_state' ? null : undefined
    return res.ok && body?.savedAt && body?.state ? (body as Shared) : undefined
  } catch { return undefined }
}

/**
 * Saves to the shared copy. A conflict comes back with the newer copy another browser saved. The
 * dev server also refuses to replace your own data with the starting sample unless `reset` says
 * you chose to, and sends its copy back the same way.
 */
async function pushShared(state: Saved, base: string | null, reset = false): Promise<{ savedAt?: string; newer?: Shared }> {
  try {
    const res = await fetch('/api/state', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state, base, reset }),
    })
    const body = await res.json().catch(() => null)
    if (res.ok && body?.savedAt) return { savedAt: body.savedAt as string }
    if (res.status === 409 && body?.state) return { newer: body as Shared }
  } catch { /* the dev server is down: keep this browser's copy and try again with the next change */ }
  return {}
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

  // ---- the shared copy on the dev server
  /** The shared copy this browser's copy matches; null before the first one is saved. */
  const sharedAt = useRef<string | null>(null)
  /** Whether the dev server answered, so changes go there too. */
  const sharing = useRef(false)
  /** The next change came from the shared copy, so it isn't sent back. */
  const fromShared = useRef(false)
  /** Saves run one after another, each based on the copy the one before saved. */
  const queue = useRef<Promise<void>>(Promise.resolve())
  /** Bumped whenever the shared copy replaces this one, so older saves still waiting are dropped. */
  const generation = useRef(0)
  /** Whether this browser had a copy of its own before this visit, as opposed to the sample defaults. */
  const hadLocal = useRef((() => { try { return localStorage.getItem(KEY) !== null } catch { return false } })())

  /** The shared copy as of `sharedAt`, to see what changed here since when another browser saved first. */
  const baseCopy = useRef<Saved | null>(null)
  /** Changes of this browser's own so far, to tell whether one is still waiting after a save. */
  const changes = useRef(0)
  /** Saves queued or on their way. */
  const pending = useRef(0)
  /** The copy this visit started with: the effect's first run isn't a change. */
  const initial = useRef<Saved | null>(null)
  if (initial.current === null) initial.current = saved
  /** The copy as last rendered, for save replies to compare against. */
  const latest = useRef(saved)
  latest.current = saved

  const adopt = useCallback((shared: Shared) => {
    const state = { ...fresh(), ...shared.state }
    sharedAt.current = shared.savedAt
    baseCopy.current = state
    generation.current++
    // The copy and the note saying which shared copy it matches are written together. Written
    // apart, a reload in between left a stale copy marked as up to date, and its next save
    // replaced the shared copy with it.
    try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* keep working in memory */ }
    writeMeta({ savedAt: shared.savedAt, dirty: false })
    fromShared.current = true
    setSaved(state)
  }, [])

  /** The runner chose "Undo my changes", so the next save may replace their data with the sample. */
  const resetting = useRef(false)

  const push = useCallback((state: Saved) => {
    const gen = generation.current
    const reset = resetting.current
    resetting.current = false
    const upTo = changes.current
    pending.current++
    queue.current = queue.current.then(async () => {
      try {
        if (gen !== generation.current) return
        const joining = !readMeta()?.savedAt
        const base = sharedAt.current
        const baseState = baseCopy.current
        const reply = await pushShared(state, base, reset)
        // This tab took another copy while the save was on its way, so the reply no longer
        // describes what it shows. Marking that copy as saved let its next save replace newer data.
        if (gen !== generation.current) return
        if (reply.savedAt) {
          sharedAt.current = reply.savedAt
          baseCopy.current = state
          // Still unsaved while a later change waits for its own save, so a reload keeps it.
          writeMeta({ savedAt: reply.savedAt, dirty: changes.current !== upTo })
        } else if (reply.newer && joining) {
          // Another browser saved first while this one was joining: combine the two, then save that.
          const theirs = { ...fresh(), ...reply.newer.state }
          sharedAt.current = reply.newer.savedAt
          baseCopy.current = theirs
          generation.current++
          setSaved(current => mergeSaved(current, theirs))
        } else if (reply.newer && reply.newer.savedAt !== base && baseState) {
          // Another browser saved since this one last read: apply what changed here to its copy,
          // then save that, rather than dropping this browser's changes.
          const theirs = { ...fresh(), ...reply.newer.state }
          sharedAt.current = reply.newer.savedAt
          baseCopy.current = theirs
          generation.current++
          // Keep "Undo my changes" for the save that follows, including one pressed since this
          // save was sent: dropping it got the next save refused by the guard below.
          resetting.current = resetting.current || reset
          setSaved(current => rebase(state, current, rebase(baseState, state, theirs)))
        } else if (reply.newer) {
          // Refused although based on the latest copy (the guard against replacing your data
          // with the sample), or nothing to compare against: the shared copy wins, with any
          // change made here since this save was sent applied to it.
          const current = latest.current
          if (current === state) {
            adopt(reply.newer)
          } else {
            const theirs = { ...fresh(), ...reply.newer.state }
            sharedAt.current = reply.newer.savedAt
            baseCopy.current = theirs
            generation.current++
            setSaved(rebase(state, current, theirs))
          }
        }
      } finally {
        pending.current--
      }
    })
  }, [adopt])

  useEffect(() => {
    let alive = true
    fetchShared().then(shared => {
      if (!alive || shared === undefined) return // no dev server: this browser's copy only
      sharing.current = true
      const local = load()
      const meta = readMeta()
      if (!shared) {
        // The first browser to save: its copy becomes the shared one.
        push(local)
        return
      }
      sharedAt.current = shared.savedAt
      const theirs = { ...fresh(), ...shared.state }
      baseCopy.current = theirs
      if (meta?.dirty) {
        // Changes not saved yet: made before the shared copy answered, while the dev server was
        // down, or just before a reload. Combine them with the shared copy and save that. Pushing
        // this copy as it was could replace newer data; taking the shared copy dropped them.
        setSaved(mergeSaved(local, theirs))
      } else if (!meta?.savedAt && !hadLocal.current) {
        // A browser that has never used Runnering simply takes the shared copy.
        adopt(shared)
      } else if (!meta?.savedAt) {
        // This browser's own copy joins the shared one for the first time.
        setSaved(mergeSaved(local, theirs))
      } else {
        // No changes of this browser's own to save: the shared copy is the one to show, even
        // when the note says this copy already matches it.
        adopt(shared)
      }
    })
    // Coming back to the tab picks up what another browser saved meanwhile.
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !sharing.current) return
      fetchShared().then(shared => {
        // Only a newer copy (a slow reply can be older than this tab's own last save), and not
        // while this browser has changes waiting or a save on its way.
        const newer = shared && (!sharedAt.current || shared.savedAt > sharedAt.current)
        if (shared && newer && !readMeta()?.dirty && pending.current === 0) adopt(shared)
      })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => { alive = false; document.removeEventListener('visibilitychange', onVisible) }
  }, [adopt, push])

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(saved)) } catch { /* keep working in memory */ }
    if (fromShared.current) { fromShared.current = false; return }
    if (saved === initial.current) return // the first render: nothing has changed yet
    changes.current++
    if (!sharing.current) {
      // Before the shared copy has answered, or without the dev server: note that this copy has
      // unsaved changes, so they are combined with the shared copy rather than replaced by it.
      writeMeta({ savedAt: readMeta()?.savedAt ?? null, dirty: true })
      return
    }
    writeMeta({ savedAt: sharedAt.current, dirty: true })
    const timer = setTimeout(() => push(saved), PUSH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [saved, push])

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
    reset: () => {
      resetting.current = true
      setSaved(garmin ? withGarminProfile(fresh(), garmin) : fresh())
    },
  }

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}
