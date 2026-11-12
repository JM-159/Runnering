// Dev-server endpoints that connect Runnering to Garmin Connect and Supabase.
//
//   GET  /api/garmin       the synced data: runs, races, daily heart rate and
//                          sleep from Supabase, the profile from data/garmin.json;
//                          404 before the first sync
//   POST /api/garmin/sync  runs scripts/garmin_sync.py, then answers with its result
//
// Runs, races and days are read from the runs, races and daily_health tables
// of the Supabase project in .env (SUPABASE_URL and SUPABASE_SECRET_KEY). The
// key stays here on the server and never reaches the browser. Without it, or
// when Supabase can't be reached, they come from data/garmin.json, which every
// sync also writes.
//
// The sync script needs the Python environment that has garminconnect
// installed (the garmin_mcp one). Point GARMIN_PYTHON at another python.exe
// to use a different one.

import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { loadEnv, type Connect, type Plugin, type ResolvedConfig } from 'vite'

const PYTHON = process.env.GARMIN_PYTHON || 'D:\\garmin_mcp\\.venv\\Scripts\\python.exe'
const SYNC_TIMEOUT_MS = 10 * 60 * 1000
const SUPABASE_TIMEOUT_MS = 10 * 1000
const SUPABASE_PAGE = 1000 // Supabase returns at most 1000 rows per request

interface SyncResult { ok: boolean; [key: string]: unknown }
interface SupabaseConfig { url: string; key: string }
interface GarminFile { runs?: unknown[]; races?: unknown[]; health?: unknown[]; [key: string]: unknown }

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
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))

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
  }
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

/** "runs", "runs or races", "runs, races or heart rate and sleep". */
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
    lines.push(`Couldn't read ${list(failed, 'or')} from Supabase (${reads[failed[0]].error}), so those come from this PC.`)
  }
  if (empty.length === names.length) {
    lines.push('Supabase has nothing saved yet, so everything here comes from this PC. Press Sync to save it there.')
  } else if (empty.length) {
    lines.push(`Supabase has no ${list(empty, 'or')} yet, so those come from this PC. Press Sync to save them there.`)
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
    const [runs, races, health] = await Promise.all([
      readTable(sb, rows(data?.runs), s => fetchAll(s, 'runs', 'start_local.desc,id.desc', toRun)),
      readTable(sb, rows(data?.races), s => fetchAll(s, 'races', 'race_date.asc,id.asc', toRace)),
      readTable(sb, rows(data?.health), s => fetchAll(s, 'daily_health', 'day.asc', toHealth)),
    ])
    if (!data && !runs.rows.length && !races.rows.length && !health.rows.length) return send(res, 404, { error: 'not_synced', lastAttempt })
    const savedAt = [runs.savedAt, races.savedAt, health.savedAt].filter(Boolean).sort().pop()
    const base = data ?? { version: 1, syncedAt: savedAt ?? new Date().toISOString(), profile: {} }
    return send(res, 200, {
      ...base,
      runs: runs.rows,
      races: races.rows,
      health: health.rows,
      runsFrom: runs.from,
      racesFrom: races.from,
      healthFrom: health.from,
      supabaseNote: fallbackNote({ runs, races, 'heart rate and sleep': health }),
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

export function garminSync(): Plugin {
  return {
    name: 'runnering-garmin-sync',
    configureServer(server) {
      server.middlewares.use('/api/garmin', handler(server.config))
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/garmin', handler(server.config))
    },
  }
}
