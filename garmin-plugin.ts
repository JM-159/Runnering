// Dev-server endpoints that connect Runnering to Garmin Connect.
//
//   GET  /api/garmin       the last synced data (data/garmin.json), or 404
//   POST /api/garmin/sync  runs scripts/garmin_sync.py, then answers with its result
//
// The sync script needs the Python environment that has garminconnect
// installed (the garmin_mcp one). Point GARMIN_PYTHON at another python.exe
// to use a different one.

import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import type { Connect, Plugin } from 'vite'

const PYTHON = process.env.GARMIN_PYTHON || 'D:\\garmin_mcp\\.venv\\Scripts\\python.exe'
const SYNC_TIMEOUT_MS = 10 * 60 * 1000

interface SyncResult { ok: boolean; [key: string]: unknown }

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
  try { return JSON.parse(readFileSync(file, 'utf-8').replace(/^﻿/, '')) } catch { return null }
}

function handler(root: string): Connect.NextHandleFunction {
  const dataFile = path.join(root, 'data', 'garmin.json')
  const statusFile = path.join(root, 'data', 'last-sync.json')
  const script = path.join(root, 'scripts', 'garmin_sync.py')
  let running: Promise<SyncResult> | null = null

  return (req, res, next) => {
    const url = (req.url || '/').split('?')[0]
    if (req.method === 'GET' && (url === '/' || url === '')) {
      // lastAttempt: the most recent sync, manual or daily, including failures.
      const lastAttempt = readJson(statusFile)
      const data = readJson(dataFile)
      if (!data) return send(res, 404, { error: 'not_synced', lastAttempt })
      return send(res, 200, { ...(data as object), lastAttempt })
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
      server.middlewares.use('/api/garmin', handler(server.config.root))
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/garmin', handler(server.config.root))
    },
  }
}
