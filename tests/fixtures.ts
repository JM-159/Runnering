// Made-up data for the tests, so they run anywhere (your own data stays on your PC).

import type { PlanSettings, Race, Run } from '../src/lib/types'

/** A fixed "today", so plans come out the same on every run. */
export const TODAY = new Date(2026, 10, 14)

const pad = (n: number) => String(n).padStart(2, '0')
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * A half-marathon course 21.3 km long as measured, heading east: flat at 5 m, a bridge from km 8
 * to 10 up 50 m and down again by km 12, flat after. Heights carry ±3 m of GPS-like noise, and
 * there is a water-station waypoint every 2.5 km of race distance plus one far off the course.
 */
export function bridgeHalfGpx(): string {
  const lat0 = 5.35
  const lon0 = 100.3
  const kmPerDegLon = 111.32 * Math.cos((lat0 * Math.PI) / 180)
  const height = (km: number) => (km < 8 ? 5 : km < 10 ? 5 + (km - 8) * 25 : km < 12 ? 55 - (km - 10) * 25 : 5)
  let seed = 7
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const pts: string[] = []
  for (let m = 0; m <= 21300; m += 10) {
    const km = m / 1000
    const noise = (rand() - 0.5) * 6
    pts.push(`<trkpt lat="${lat0.toFixed(6)}" lon="${(lon0 + km / kmPerDegLon).toFixed(6)}"><ele>${(height(km) + noise).toFixed(1)}</ele></trkpt>`)
  }
  const wpt = (km: number, name: string) => `<wpt lat="${(lat0 + 0.0003).toFixed(6)}" lon="${(lon0 + km / kmPerDegLon).toFixed(6)}"><name>${name}</name></wpt>`
  const stations = [2.5, 5, 7.5, 10, 12.5, 15, 17.5, 20]
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>Test Bridge Half</name></metadata>
${stations.map((k, i) => wpt((k * 21.3) / 21.1, `Water station ${i + 1}`)).join('\n')}
${wpt(30, 'Far away')}
<trk><name>Track</name><trkseg>
${pts.join('\n')}
</trkseg></trk></gpx>`
}

/**
 * Half a year of a runner at about 45 km a week: 8 km on Sunday, Tuesday and Thursday, 6 km on
 * Wednesday and 15 km long on Saturday, all at 5:30 /km, with a 5 km best of 22:30 two months ago.
 */
export function steadyRunner(): Run[] {
  const runs: Run[] = []
  for (let i = 1; i <= 26 * 7; i++) {
    const d = new Date(TODAY)
    d.setDate(d.getDate() - i)
    const dow = d.getDay()
    const km = dow === 6 ? 15 : [0, 2, 4].includes(dow) ? 8 : dow === 3 ? 6 : 0
    if (!km) continue
    runs.push({
      id: `x${i}`, start: `${dayKey(d)}T06:00`, name: '', place: '', surface: 'outdoor', kind: dow === 6 ? 'long' : 'easy',
      distanceKm: km, movingSec: km * 330, elapsedSec: km * 330, avgHr: null, maxHr: null, cadence: null, strideM: null,
      gctMs: null, vertOscCm: null, elevGainM: null, tempC: null, calories: 0, zones: null, vo2max: null,
      efforts: i === 60 ? { '5k': 1350 } : {},
    } as Run)
  }
  return runs
}

export const race = (id: string, name: string, date: string, distanceKm: number, goalSec: number | null = null): Race =>
  ({ id, name, date, distanceKm, status: 'upcoming', priority: 'A', goalSec, resultSec: null, startTime: '', location: '' }) as Race

/** Five days a week with the long run on Saturday, balanced, strength on. */
export const fiveDays: PlanSettings = {
  methodId: 'default', days: [0, 2, 3, 4, 6], longRunDay: 6, intensity: 'balanced',
  raceId: null, weeks: 8, strength: true, injured: false,
}
