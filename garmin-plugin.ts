// Dev-server endpoints that connect Runnering to Garmin Connect and Supabase.
//
//   GET  /api/garmin       the synced data: runs, races, profile, daily heart rate
//                          and sleep, from Supabase; 404 before the first sync
//   POST /api/garmin/sync  runs scripts/garmin_sync.py, then answers with its result
//   GET  /api/state        what you changed in Runnering (training plan, races,
//                          profile, ratings), saved in data/app-state.json so
//                          every browser on this PC shows the same; 404 before
//                          any browser has saved it
//   PUT  /api/state        saves it; answers 409 with the newer copy when another
//                          browser saved since this one last read it
//
// Everything is read from the runs, races, profile and daily_health tables of
// the Supabase project in .env (SUPABASE_URL and SUPABASE_SECRET_KEY). The key
// stays here on the server and never reaches the browser. Without it, or when
// Supabase can't be reached, each comes from data/garmin.json, which every sync
// also writes.
//
// The sync script needs the Python environment that has garminconnect
// installed (the garmin_mcp one). Point GARMIN_PYTHON at another python.exe
// to use a different one.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { loadEnv, type Connect, type Plugin, type ResolvedConfig } from 'vite'

const PYTHON = process.env.GARMIN_PYTHON || 'D:\\garmin_mcp\\.venv\\Scripts\\python.exe'
const SYNC_TIMEOUT_MS = 10 * 60 * 1000
const SUPABASE_TIMEOUT_MS = 10 * 1000
const SUPABASE_PAGE = 1000 // Supabase returns at most 1000 rows per request

interface SyncResult { ok: boolean; [key: string]: unknown }
interface SupabaseConfig { url: string; key: string }
interface GarminFile { runs?: unknown[]; races?: unknown[]; health?: unknown[]; profile?: Row; [key: string]: unknown }

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}

/** Only this page may start a sync, not some other site open in the browser. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (!origin) return req.headers['sec-fetch-site'] !== 'cross-site'
  try { return new URL(origin).host === req.headers.host } catch { return false }
}

function runSync(script: string, dataFile: string, full: boolean): Promise<SyncResult> {
  return new Promise(resolve => {
    if (!existsSync(PYTHON)) {
      resolve({ ok: false, error: 'setup', message: `Couldn't find the Garmin tools at ${PYTHON}. Set GARMIN_PYTHON to the python.exe that has garminconnect installed.` })
      return
    }
    const args = ['-I', script, '--out', dataFile, ...(full ? ['--full'] : [])]
    const child = spawn(PYTHON, args, { env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, windowsHide: true })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill(), SYNC_TIMEOUT_MS)
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { err += chunk })
    child.on('error', e => {
      clearTimeout(timer)
      resolve({ ok: false, error: 'setup', message: `Couldn't start the sync: ${e.message}` })
    })
    child.on('close', code => {
      clearTimeout(timer)
      const line = out.trim().split(/\r?\n/).pop() || ''
      try {
        resolve(JSON.parse(line) as SyncResult)
      } catch {
        const detail = err.trim().split(/\r?\n/).slice(-3).join(' ')
        resolve({ ok: false, error: 'failed', message: code === null ? 'The sync took too long and was stopped.' : `The sync stopped unexpectedly. ${detail}`.trim() })
      }
    })
  })
}

function readJson(file: string): unknown {
  // Strip a byte-order mark: Windows PowerShell adds one when it writes UTF-8.
  try { return JSON.parse(readFileSync(file, 'utf-8').replace(/^\uFEFF/, '')) } catch { return null }
}

// ---- Supabase -----------------------------------------------------------------

/** The project URL and secret key from .env (or the environment), or null when not set up. */
function supabaseConfig(config: ResolvedConfig): SupabaseConfig | null {
  const env = loadEnv(config.mode, typeof config.envDir === 'string' ? config.envDir : config.root, '')
  const url = (process.env.SUPABASE_URL || env.SUPABASE_URL || '').replace(/\/+$/, '')
  const key = process.env.SUPABASE_SECRET_KEY || env.SUPABASE_SECRET_KEY || ''
  return url && key ? { url, key } : null
}

type Row = Record<string, unknown>
const has = (v: unknown) => v !== null && v !== undefined
const num = (v: unknown) => (has(v) ? Number(v) : null)

/** A row of the runs table, back in the shape the app uses (src/lib/types.ts, Run). */
function toRun(r: Row) {
  return {
    id: r.id,
    start: String(r.start_local).slice(0, 16), // 2026-11-11T19:06:00 -> 2026-11-11T19:06
    name: r.name,
    place: r.place,
    surface: r.surface,
    kind: r.kind,
    distanceKm: Number(r.distance_km),
    movingSec: Number(r.moving_sec),
    elapsedSec: num(r.elapsed_sec) ?? Number(r.moving_sec),
    timerSec: num(r.timer_sec),
    avgHr: num(r.avg_hr),
    maxHr: num(r.max_hr),
    cadence: num(r.cadence_spm),
    strideM: num(r.stride_m),
    gctMs: num(r.ground_contact_ms),
    vertOscCm: num(r.vertical_oscillation_cm),
    elevGainM: num(r.elevation_gain_m),
    tempC: num(r.temp_c),
    calories: num(r.calories) ?? 0,
    zones: Array.isArray(r.hr_zone_sec) ? r.hr_zone_sec.map(Number) : null,
    vo2max: num(r.vo2max),
    efforts: r.efforts && typeof r.efforts === 'object' ? r.efforts : {},
    effect: r.training_effect ?? null,
    event: r.event_type ?? null,
    splits: Array.isArray(r.splits) ? r.splits : null,
    walks: Array.isArray(r.walks) ? r.walks : null,
  }
}

/** A row of the races table, back in the shape the app uses (src/lib/types.ts, Race). */
function toRace(r: Row) {
  return {
    id: r.id,
    name: r.name,
    date: String(r.race_date), // 2026-12-07
    startTime: r.start_time ? String(r.start_time).slice(0, 5) : '', // 07:30:00 -> 07:30
    location: r.location ?? '',
    distanceKm: num(r.distance_km) ?? 0, // 0: Garmin gave no distance
    goalSec: num(r.goal_sec),
    priority: r.priority,
    status: r.status,
    resultSec: num(r.result_sec),
    runId: r.run_id ?? null,
  }
}

/** A row of the daily_health table, back in the shape the app uses (src/lib/types.ts, DayHealth). */
function toHealth(r: Row) {
  return {
    date: String(r.day), // 2026-11-12
    restingHr: num(r.resting_hr),
    lowHr: num(r.low_hr),
    highHr: num(r.high_hr),
    sleepScore: num(r.sleep_score),
    sleepQuality: r.sleep_quality ?? null,
    sleepSec: num(r.sleep_sec),
    // Overnight HRV: missing from tables made before it was synced.
    hrv: num(r.hrv),
    hrvWeek: num(r.hrv_week),
    hrvLow: num(r.hrv_low),
    hrvHigh: num(r.hrv_high),
    hrvStatus: r.hrv_status ?? null,
  }
}

/** The one row of the profile table, back in the shape the app uses: only the details Garmin gave. */
function toProfile(r: Row) {
  const p: Row = {}
  if (r.name) p.name = r.name
  if (r.sex) p.sex = r.sex
  if (r.birth_date) p.dob = String(r.birth_date)
  if (has(r.weight_kg)) p.weightKg = Number(r.weight_kg)
  if (has(r.height_cm)) p.heightCm = Number(r.height_cm)
  if (r.units) p.units = r.units
  if (r.week_starts_on) p.weekStart = r.week_starts_on === 'sunday' ? 0 : 1
  if (has(r.resting_hr)) p.restingHr = Number(r.resting_hr)
  if (has(r.max_hr)) p.maxHr = Number(r.max_hr)
  return p
}

/** Every row of a table in the order given, mapped to the app's shape, plus when the latest one was saved there. */
async function fetchAll<T>(sb: SupabaseConfig, table: string, order: string, map: (row: Row) => T): Promise<{ rows: T[]; savedAt: string | null }> {
  const headers: Record<string, string> = { apikey: sb.key, Accept: 'application/json' }
  if (sb.key.startsWith('eyJ')) headers.Authorization = `Bearer ${sb.key}` // an older service_role key is a JWT
  const out: T[] = []
  let savedAt: string | null = null
  for (let from = 0; ; from += SUPABASE_PAGE) {
    let res: Response
    try {
      res = await fetch(`${sb.url}/rest/v1/${table}?select=*&order=${order}&limit=${SUPABASE_PAGE}&offset=${from}`, {
        headers,
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      })
    } catch {
      throw new Error("couldn't reach Supabase")
    }
    if (res.status === 401 || res.status === 403) throw new Error("Supabase didn't accept the key in .env")
    if (res.status === 404) throw new Error(`Supabase has no ${table} table`)
    if (!res.ok) throw new Error(`Supabase answered ${res.status}`)
    const rows = (await res.json()) as Row[]
    for (const row of rows) {
      out.push(map(row))
      if (typeof row.synced_at === 'string' && (!savedAt || row.synced_at > savedAt)) savedAt = row.synced_at
    }
    if (rows.length < SUPABASE_PAGE) return { rows: out, savedAt }
  }
}

/** What the app shows for one table: Supabase's rows, or the file's and why. */
interface Read { rows: unknown[]; from: 'supabase' | 'file'; savedAt: string | null; empty?: boolean; error?: string }

/** Supabase's rows, unless Supabase isn't set up, can't be read, or is still empty while this PC has some. */
async function readTable<T>(sb: SupabaseConfig | null, local: unknown[], load: (sb: SupabaseConfig) => Promise<{ rows: T[]; savedAt: string | null }>): Promise<Read> {
  if (!sb) return { rows: local, from: 'file', savedAt: null }
  try {
    const remote = await load(sb)
    if (remote.rows.length || !local.length) return { rows: remote.rows, from: 'supabase', savedAt: remote.savedAt }
    return { rows: local, from: 'file', savedAt: null, empty: true }
  } catch (e) {
    return { rows: local, from: 'file', savedAt: null, error: (e as Error).message }
  }
}

/** "runs", "runs or races", "runs, races, profile or heart rate and sleep". */
function list(names: string[], word: string): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${word} ${names[names.length - 1]}`
}

/** One line for the app's status when some data came from this PC although Supabase is set up. Keys name the data. */
function fallbackNote(reads: Record<string, Read>): string | undefined {
  const names = Object.keys(reads)
  const failed = names.filter(name => reads[name].error)
  const empty = names.filter(name => reads[name].empty)
  const lines: string[] = []
  if (failed.length === names.length) {
    lines.push(`Couldn't read from Supabase (${reads[failed[0]].error}), so everything here comes from this PC.`)
  } else if (failed.length) {
    lines.push(`Couldn't read ${list(failed, 'or')} from Supabase (${reads[failed[0]].error}), so the copy saved on this PC is shown.`)
  }
  if (empty.length === names.length) {
    lines.push('Supabase has nothing saved yet, so everything here comes from this PC. Press Sync to save it there.')
  } else if (empty.length) {
    lines.push(`Supabase has no ${list(empty, 'or')} yet, so the copy saved on this PC is shown. Press Sync to save it there.`)
  }
  return lines.length ? lines.join(' ') : undefined
}

// ---- endpoints ------------------------------------------------------------------

function handler(config: ResolvedConfig): Connect.NextHandleFunction {
  const root = config.root
  const dataFile = path.join(root, 'data', 'garmin.json')
  const statusFile = path.join(root, 'data', 'last-sync.json')
  const script = path.join(root, 'scripts', 'garmin_sync.py')
  let running: Promise<SyncResult> | null = null

  async function getData(res: ServerResponse) {
    // lastAttempt: the most recent sync, manual or daily, including failures.
    const lastAttempt = readJson(statusFile)
    const data = readJson(dataFile) as GarminFile | null
    const rows = (v: unknown) => (Array.isArray(v) ? v : [])
    // Read on every request, so a key added to .env counts without a restart.
    const sb = supabaseConfig(config)
    // The profile is one row: the file's counts as a row only when it holds any details.
    const localProfile = data?.profile && Object.keys(data.profile).length ? [data.profile] : []
    const [runs, races, profile, health] = await Promise.all([
      readTable(sb, rows(data?.runs), s => fetchAll(s, 'runs', 'start_local.desc,id.desc', toRun)),
      readTable(sb, rows(data?.races), s => fetchAll(s, 'races', 'race_date.asc,id.asc', toRace)),
      readTable(sb, localProfile, s => fetchAll(s, 'profile', 'id.asc', toProfile)),
      readTable(sb, rows(data?.health), s => fetchAll(s, 'daily_health', 'day.asc', toHealth)),
    ])
    const reads = [runs, races, profile, health]
    if (!data && reads.every(r => !r.rows.length)) return send(res, 404, { error: 'not_synced', lastAttempt })
    // Race splits from this PC's copy, for runs whose Supabase row has none (say, a runs table
    // from before splits were saved there).
    const fileSplits = new Map(rows(data?.runs).filter((r: Row) => Array.isArray(r?.splits)).map((r: Row) => [r.id, r.splits]))
    if (fileSplits.size) runs.rows = runs.rows.map((r: Row) => (r.splits || !fileSplits.has(r.id) ? r : { ...r, splits: fileSplits.get(r.id) }))
    // Walk breaks the same way.
    const fileWalks = new Map(rows(data?.runs).filter((r: Row) => Array.isArray(r?.walks)).map((r: Row) => [r.id, r.walks]))
    if (fileWalks.size) runs.rows = runs.rows.map((r: Row) => (r.walks || !fileWalks.has(r.id) ? r : { ...r, walks: fileWalks.get(r.id) }))
    const savedAt = reads.map(r => r.savedAt).filter(Boolean).sort().pop()
    const base = data ?? { version: 1, syncedAt: savedAt ?? new Date().toISOString() }
    return send(res, 200, {
      ...base,
      runs: runs.rows,
      races: races.rows,
      profile: profile.rows[0] ?? {},
      health: health.rows,
      runsFrom: runs.from,
      racesFrom: races.from,
      profileFrom: profile.from,
      healthFrom: health.from,
      supabaseNote: fallbackNote({ runs, races, profile, 'heart rate and sleep': health }),
      lastAttempt,
    })
  }

  return (req, res, next) => {
    const url = (req.url || '/').split('?')[0]
    if (req.method === 'GET' && (url === '/' || url === '')) {
      getData(res).catch(e => send(res, 500, { error: 'failed', message: String((e as Error)?.message ?? e) }))
      return
    }
    if (req.method === 'POST' && url === '/sync') {
      if (!sameOrigin(req)) return send(res, 403, { ok: false, error: 'forbidden', message: 'Sync can only be started from Runnering.' })
      const full = new URL(req.url || '/', 'http://x').searchParams.get('full') === '1'
      // A second click while a sync runs waits for the same sync.
      running ??= runSync(script, dataFile, full).finally(() => { running = null })
      running.then(result => send(res, result.ok ? 200 : 502, result))
      return
    }
    next()
  }
}

// ---- what you changed in Runnering, shared by every browser on this PC ------------

/** A plan with a year of sessions is about 200 KB; this leaves plenty of room. */
const STATE_MAX_BYTES = 5 * 1024 * 1024

interface SharedState { savedAt: string; state: Row }

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) { reject(new Error('too_large')); req.destroy() } else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')))
    req.on('error', reject)
  })
}

/** The shape every saved state has, so a broken request can't replace a good copy. */
function looksLikeState(v: unknown): v is Row {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const s = v as Row
  return typeof s.anchor === 'string' && !!s.profile && typeof s.profile === 'object'
    && Array.isArray(s.races) && Array.isArray(s.planned) && Array.isArray(s.userRuns)
}

/** The starting sample's races and planned runs (src/lib/sample.ts, SAMPLE_RACE_IDS and SAMPLE_PLANNED_IDS). */
const SAMPLE_RACES = new Set(['r1', 'r2', 'r3', 'r4', 'r5', 'r6'])
const SAMPLE_PLANNED = new Set(['p1', 'p2'])

/**
 * How much of a saved copy is the runner's own rather than the starting sample: a training plan
 * and its settings, its sessions, races and runs they added, race strategies and reviews, ratings and check-ins.
 */
function ownData(s: Row): number {
  const list = (v: unknown) => (Array.isArray(v) ? (v as Row[]) : [])
  const keys = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).length : 0)
  return (s.plan ? 1 : 0) + (s.planSettings ? 1 : 0)
    + list(s.planned).filter(p => !SAMPLE_PLANNED.has(String(p.id))).length
    + list(s.races).filter(r => !SAMPLE_RACES.has(String(r.id))).length
    + list(s.userRuns).length + keys(s.strategies) + keys(s.raceReviews) + keys(s.sessionRating) + keys(s.checkIns) + keys(s.runNotes)
}

/** Earlier versions of the shared copy are kept in data/backups, at most this many... */
const BACKUP_KEEP = 40
/** ...one at most this often while you make changes, and always before a save that removes some of your own data. */
const BACKUP_EVERY_MS = 10 * 60 * 1000

function backup(file: string, current: SharedState, always: boolean) {
  try {
    const dir = path.join(path.dirname(file), 'backups')
    mkdirSync(dir, { recursive: true })
    const kept = readdirSync(dir).filter(f => /^app-state-.*\.json$/.test(f)).sort()
    const newest = kept.length ? statSync(path.join(dir, kept[kept.length - 1])).mtimeMs : 0
    if (!always && Date.now() - newest < BACKUP_EVERY_MS) return
    const name = `app-state-${current.savedAt.replace(/[:.]/g, '-')}.json`
    if (!kept.includes(name)) writeFileSync(path.join(dir, name), JSON.stringify(current))
    const all = readdirSync(dir).filter(f => /^app-state-.*\.json$/.test(f)).sort()
    for (const f of all.slice(0, Math.max(0, all.length - BACKUP_KEEP))) unlinkSync(path.join(dir, f))
  } catch { /* a backup that can't be written doesn't stop the save */ }
}

function stateHandler(config: ResolvedConfig): Connect.NextHandleFunction {
  const file = path.join(config.root, 'data', 'app-state.json')
  return (req, res, next) => {
    const url = (req.url || '/').split('?')[0]
    if (url !== '/' && url !== '') return next()
    if (!sameOrigin(req)) return send(res, 403, { error: 'forbidden' })
    if (req.method === 'GET') {
      const current = readJson(file) as SharedState | null
      if (current?.state) return send(res, 200, current)
      // A copy that exists but can't be read right now isn't "none yet": a browser would save over it.
      return existsSync(file) ? send(res, 503, { error: 'state_unreadable' }) : send(res, 404, { error: 'no_state' })
    }
    if (req.method !== 'PUT') return next()
    readBody(req, STATE_MAX_BYTES).then(text => {
      const body = JSON.parse(text) as { state?: unknown; base?: string | null; reset?: boolean }
      if (!looksLikeState(body?.state)) return send(res, 400, { error: 'bad_state' })
      // Read, check and write with nothing in between, so two saves can't interleave.
      const current = readJson(file) as SharedState | null
      if (!current && existsSync(file)) return send(res, 503, { error: 'state_unreadable' })
      if (current?.savedAt && body.base !== current.savedAt) return send(res, 409, current)
      // Only "Undo my changes" on the Profile page may replace your own data with the starting
      // sample. Any other save like that comes from a browser holding a stale copy: it gets the
      // shared copy back instead, as if another browser had saved first.
      const mine = current?.state ? ownData(current.state) : 0
      const incoming = ownData(body.state)
      if (current?.state && mine > 0 && incoming === 0 && !body.reset) return send(res, 409, current)
      if (current?.savedAt) backup(file, current, incoming < mine)
      let savedAt = new Date().toISOString()
      if (current?.savedAt && savedAt <= current.savedAt) savedAt = new Date(Date.parse(current.savedAt) + 1).toISOString()
      mkdirSync(path.dirname(file), { recursive: true })
      const tmp = `${file}.tmp`
      writeFileSync(tmp, JSON.stringify({ savedAt, state: body.state }))
      renameSync(tmp, file)
      return send(res, 200, { savedAt })
    }).catch(e => send(res, (e as Error)?.message === 'too_large' ? 413 : 400, { error: 'bad_request' }))
  }
}

export function garminSync(): Plugin {
  return {
    name: 'runnering-garmin-sync',
    configureServer(server) {
      server.middlewares.use('/api/garmin', handler(server.config))
      server.middlewares.use('/api/state', stateHandler(server.config))
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/garmin', handler(server.config))
      server.middlewares.use('/api/state', stateHandler(server.config))
    },
  }
}
