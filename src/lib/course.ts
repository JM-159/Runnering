// Reads a race course from a GPX file: where it climbs and drops, and its waypoints, as distance
// along the course. It works on the file's text rather than the browser's XML reader, so the same
// code runs in the browser and in tests.

import type { Course, CoursePoint } from './types'

export interface GpxPoint { lat: number; lon: number; ele: number | null; name: string; desc: string }

/**
 * Waypoints that name a water or aid station. Route planners such as plotaroute.com also save
 * turn-by-turn directions ("Turn right onto…") and the start and finish as waypoints, which aren't.
 */
const STATION_WORDS = /water|drink|hydrat|aid\b|station|refresh|100 ?plus|isotonic|\bgels?\b|sponge|\bws ?\d/i
export const isStation = (w: Pick<GpxPoint, 'name' | 'desc'>) => STATION_WORDS.test(`${w.name} ${w.desc}`) && !/^(turn|keep|at roundab|continue|head|bear|exit)/i.test(w.name)
export interface Gpx { name: string; points: GpxPoint[]; waypoints: GpxPoint[] }

/** The course is kept every this many km... */
const STEP_KM = 0.05
/** ...with heights averaged over this many km, to take out GPS noise. */
const SMOOTH_KM = 0.2
/** Waypoints further than this from the course, in km, aren't on it. */
const WAYPOINT_NEAR_KM = 0.3
const EARTH_KM = 6371.0088

const num = (s: string | undefined) => {
  const n = s == null ? NaN : Number(s.trim())
  return Number.isFinite(n) ? n : null
}
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`))?.[1]
const child = (body: string, name: string) => body.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`))?.[1]
const text = (s: string | undefined) => (s ?? '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
  .trim()

function pointsOf(xml: string, tag: string): GpxPoint[] {
  const re = new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, 'g')
  const out: GpxPoint[] = []
  for (const m of xml.matchAll(re)) {
    const lat = num(attr(m[1], 'lat'))
    const lon = num(attr(m[1], 'lon'))
    if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue
    const body = m[2] ?? ''
    out.push({ lat, lon, ele: num(child(body, 'ele')), name: text(child(body, 'name')), desc: text(child(body, 'desc') ?? child(body, 'cmt')) })
  }
  return out
}

/** The track (or route) points and waypoints in a GPX file. Throws with a plain message when there are none. */
export function parseGpx(xml: string): Gpx {
  if (!/<(?:\w+:)?gpx[\s>]/i.test(xml)) throw new Error("This isn't a GPX file.")
  let points = pointsOf(xml, 'trkpt')
  if (points.length < 2) points = pointsOf(xml, 'rtept')
  if (points.length < 2) throw new Error('This file has no track or route points.')
  const name = text(child(child(xml, 'metadata') ?? '', 'name')) || text(child(child(xml, 'trk') ?? child(xml, 'rte') ?? '', 'name'))
  return { name, points, waypoints: pointsOf(xml, 'wpt') }
}

/** Distance between two points in km (the haversine formula). */
function apart(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * The course as a race of `raceKm`: its distance scaled to the race's, so km 5 is the race's
 * 5 km mark, kept every STEP_KM with heights smoothed over SMOOTH_KM, and its waypoints placed
 * along it.
 */
export function courseFrom(gpx: Gpx, raceKm: number, fileName: string): Course {
  const pts = gpx.points
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + apart(pts[i - 1], pts[i]))
  const measuredKm = cum[cum.length - 1]
  if (measuredKm < 0.5) throw new Error('This course is shorter than 0.5 km, so it isn\'t a race course.')
  const scale = raceKm / measuredKm
  const at = cum.map(d => d * scale)

  // Heights: a file with heights on fewer than half its points counts as flat. Gaps take the
  // height before them (or the first known one).
  const known = pts.filter(p => p.ele != null).length
  const hasElevation = known >= pts.length / 2
  let last = pts.find(p => p.ele != null)?.ele ?? 0
  const ele = pts.map(p => (hasElevation ? (last = p.ele ?? last) : 0))

  // Every STEP_KM along the course, and the finish.
  const marks: number[] = []
  for (let k = 0; k * STEP_KM < raceKm - 1e-9; k++) marks.push(k * STEP_KM)
  marks.push(raceKm)
  let j = 0
  const raw = marks.map(km => {
    while (j < at.length - 2 && at[j + 1] < km) j++
    const span = at[j + 1] - at[j]
    const f = span > 0 ? Math.min(1, Math.max(0, (km - at[j]) / span)) : 0
    return ele[j] + (ele[j + 1] - ele[j]) * f
  })
  // A moving average over SMOOTH_KM.
  const half = Math.round(SMOOTH_KM / STEP_KM / 2)
  const smooth = raw.map((_, i) => {
    const from = Math.max(0, i - half)
    const to = Math.min(raw.length - 1, i + half)
    let s = 0
    for (let k = from; k <= to; k++) s += raw[k]
    return s / (to - from + 1)
  })
  const points: CoursePoint[] = marks.map((km, i) => ({ km: Math.round(km * 1000) / 1000, ele: Math.round(smooth[i] * 10) / 10 }))
  const { gainM, lossM } = climb(smooth)

  // Each station waypoint at the distance of the nearest point of the course, if it is near it.
  const waypoints = gpx.waypoints.filter(isStation).flatMap(w => {
    let best = Infinity
    let bestI = 0
    pts.forEach((p, i) => {
      const d = apart(w, p)
      if (d < best) { best = d; bestI = i }
    })
    return best <= WAYPOINT_NEAR_KM ? [{ km: Math.round(at[bestI] * 100) / 100, name: w.name }] : []
  }).sort((a, b) => a.km - b.km)

  return {
    fileName, name: gpx.name, measuredKm: Math.round(measuredKm * 100) / 100, points,
    gainM, lossM, hasElevation, waypoints,
  }
}

/** Changes in height smaller than this, in metres, are GPS noise and don't count as climb or descent. */
const CLIMB_STEP_M = 3

/** Total climb and descent over a run of heights, counting a change only once it passes CLIMB_STEP_M. */
export function climb(heights: number[]): { gainM: number; lossM: number } {
  let gain = 0
  let loss = 0
  let ref = heights[0] ?? 0
  for (const h of heights) {
    if (h - ref >= CLIMB_STEP_M) { gain += h - ref; ref = h }
    else if (ref - h >= CLIMB_STEP_M) { loss += ref - h; ref = h }
  }
  return { gainM: Math.round(gain), lossM: Math.round(loss) }
}

/** The course's height at a distance, between its points. */
export function heightAt(course: Course, km: number): number {
  const p = course.points
  if (!p.length) return 0
  if (km <= p[0].km) return p[0].ele
  if (km >= p[p.length - 1].km) return p[p.length - 1].ele
  // Points are every STEP_KM, so the index is close to km / STEP_KM.
  let i = Math.min(p.length - 2, Math.max(0, Math.floor(km / STEP_KM)))
  while (i > 0 && p[i].km > km) i--
  while (i < p.length - 2 && p[i + 1].km < km) i++
  const span = p[i + 1].km - p[i].km
  return span > 0 ? p[i].ele + ((p[i + 1].ele - p[i].ele) * (km - p[i].km)) / span : p[i].ele
}
