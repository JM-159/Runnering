// Formatting and date helpers. Distances are stored in km and paces in
// seconds per km; the unit preference only changes how they are shown.

export type Units = 'km' | 'mi'
const KM_PER_MI = 1.609344

let units: Units = 'km'
export const setUnits = (u: Units) => { units = u }
export const unit = () => units

export const distVal = (km: number) => (units === 'km' ? km : km / KM_PER_MI)
export const fmtDist = (km: number, dp = 2) => distVal(km).toFixed(dp)
export const fmtDistInt = (km: number) => Math.round(distVal(km)).toLocaleString('en-US')

const pad = (n: number) => String(n).padStart(2, '0')

export function fmtPace(secPerKm: number): string {
  if (!isFinite(secPerKm) || secPerKm <= 0) return '–'
  const s = Math.round(units === 'km' ? secPerKm : secPerKm * KM_PER_MI)
  return `${Math.floor(s / 60)}:${pad(s % 60)}`
}

export function fmtDuration(sec: number): string {
  const s = Math.round(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

/** A length of time in words, for sentences: "45 s", "6 min 34 s", "1 h 5 min". */
export function fmtSpan(sec: number): string {
  const s = Math.round(Math.abs(sec))
  if (s < 60) return `${s} s`
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`
  const m = Math.round(s / 60)
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`
}

/** "2:14:28", "55:13" or "45" (minutes) -> seconds. Returns null when unreadable. */
export function parseDuration(text: string): number | null {
  const parts = text.trim().split(':').map(p => p.trim())
  if (!parts.length || parts.some(p => p === '' || !/^\d+$/.test(p))) return null
  const n = parts.map(Number)
  if (n.length === 1) return n[0] * 60
  if (n.length === 2) return n[0] * 60 + n[1]
  if (n.length === 3) return n[0] * 3600 + n[1] * 60 + n[2]
  return null
}

// ---- dates -------------------------------------------------------------

export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseDay = (key: string) => {
  const [y, m, d] = key.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const daysBetween = (a: Date, b: Date) =>
  Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / 86400000)
export function startOfWeek(d: Date, weekStart: 0 | 1): Date {
  const diff = (d.getDay() - weekStart + 7) % 7
  return addDays(d, -diff)
}

const f = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', opts)
const fmts = {
  long: f({ weekday: 'long', month: 'long', day: 'numeric' }),
  medium: f({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
  date: f({ day: 'numeric', month: 'short', year: 'numeric' }),
  short: f({ month: 'short', day: 'numeric' }),
  monthYear: f({ month: 'long', year: 'numeric' }),
  month: f({ month: 'short' }),
  weekday: f({ weekday: 'short' }),
  time: f({ hour: 'numeric', minute: '2-digit' }),
}
export const fmtDate = (d: Date, style: keyof typeof fmts = 'short') => fmts[style].format(d)

export function fmtClock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  if (isNaN(h)) return ''
  return fmts.time.format(new Date(2000, 0, 1, h, m || 0))
}

export function weeksApart(a: Date, b: Date): string {
  const days = Math.abs(daysBetween(a, b))
  if (days < 14) return `${days} day${days === 1 ? '' : 's'}`
  return `${Math.round(days / 7)} weeks`
}
