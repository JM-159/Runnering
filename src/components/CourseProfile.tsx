// A race course's height along its length, shared by the race strategy and the race review,
// and the GPX import that goes with it.

import { useLayoutEffect, useRef, useState } from 'react'
import { courseFrom, parseGpx } from '../lib/course'
import { fmtDist, unit } from '../lib/format'
import { BLOCK_KM } from '../lib/strategy'
import type { Course } from '../lib/types'

/** GPX files bigger than this aren't read: a race course, even a watch's track of one, is far smaller. */
const MAX_FILE_MB = 20

/** "km 7.5", with as few decimals as it needs. */
export const kmText = (km: number) => `km ${Number(km.toFixed(2))}`

/** Width of an element, kept up to date as it resizes. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

/** Reads a GPX file as the course of a race of `raceKm`. Throws with a plain message. */
export async function readCourse(file: File, raceKm: number): Promise<Course> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`This file is over ${MAX_FILE_MB} MB, too big for a race course.`)
  return courseFrom(parseGpx(await file.text()), raceKm, file.name)
}

export interface Marker { km: number; title: string }

/**
 * The course's height along its length, shaded every 5 km, with markers along the bottom (water
 * stations on a strategy, walk breaks on a review) and numbered gels along the top.
 */
export function Profile({ course, distanceKm, markers, markerName, gels }: {
  course: Course
  distanceKm: number
  markers: Marker[]
  markerName: string
  gels: { n: number; km: number }[]
}) {
  const [ref, width] = useWidth()
  const H = 190
  const pad = { l: 40, r: 10, t: 26, b: 34 }
  const low = Math.min(...course.points.map(p => p.ele))
  // From sea level when the course never goes below it, rather than an axis that starts at −10 m.
  const lo = low >= 0 ? Math.max(0, Math.floor((low - 5) / 10) * 10) : Math.floor((low - 5) / 10) * 10
  const hi = Math.max(lo + 20, Math.ceil((Math.max(...course.points.map(p => p.ele)) + 5) / 10) * 10)
  const w = Math.max(0, width - pad.l - pad.r)
  const x = (km: number) => pad.l + (km / distanceKm) * w
  const y = (ele: number) => pad.t + (1 - (ele - lo) / (hi - lo)) * (H - pad.t - pad.b)
  const line = course.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.km).toFixed(1)},${y(p.ele).toFixed(1)}`).join(' ')
  const area = `${line} L${x(distanceKm).toFixed(1)},${H - pad.b} L${x(0).toFixed(1)},${H - pad.b} Z`
  const marks = Array.from({ length: Math.floor(distanceKm / BLOCK_KM) + 1 }, (_, i) => i * BLOCK_KM).filter(k => k <= distanceKm)
  const step = hi - lo <= 40 ? 10 : hi - lo <= 100 ? 20 : 50
  const ticks = Array.from({ length: Math.floor((hi - lo) / step) + 1 }, (_, i) => lo + i * step)
  const heightOf = (km: number) => {
    const p = course.points
    const i = Math.min(p.length - 1, Math.max(0, Math.round((km / distanceKm) * (p.length - 1))))
    return p[i].ele
  }
  const shown = markers.filter(m => m.km > 0 && m.km < distanceKm)
  return (
    <div ref={ref} className="elev">
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={`Course profile: ${course.gainM} m of climb and ${course.lossM} m of descent over ${fmtDist(distanceKm, 1)} ${unit()}${shown.length ? `; ${markerName.toLowerCase()}s at ${shown.map(m => kmText(m.km)).join(', ')}` : ''}${gels.length ? `; gels at ${gels.map(g => kmText(g.km)).join(', ')}` : ''}.`}>
          {marks.slice(0, -1).map((k, i) => i % 2 === 1 && (
            <rect key={k} x={x(k)} y={pad.t} width={x(Math.min(distanceKm, k + BLOCK_KM)) - x(k)} height={H - pad.t - pad.b} fill="var(--panel-2)" />
          ))}
          {ticks.map(t => (
            <g key={t}>
              <line x1={pad.l} x2={pad.l + w} y1={y(t)} y2={y(t)} stroke="var(--line)" />
              <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="elev-axis">{t}</text>
            </g>
          ))}
          <path d={area} fill="var(--panel-3)" opacity={0.9} />
          <path d={line} fill="none" stroke="var(--text)" strokeWidth={2} strokeLinejoin="round" />
          {marks.filter(k => x(distanceKm) - x(k) > 40).map(k => (
            <text key={k} x={x(k)} y={H - pad.b + 18} textAnchor={k === 0 ? 'start' : 'middle'} className="elev-axis">{k}</text>
          ))}
          <text x={pad.l + w} y={H - pad.b + 18} textAnchor="end" className="elev-axis">{fmtDist(distanceKm, 1)} {unit()}</text>
          {shown.map((m, i) => (
            <path key={`m${i}`} d={`M${x(m.km)},${H - pad.b - 1} l-4,-7 a4.5,4.5 0 1,0 8,0 z`} fill="var(--cyan)"><title>{m.title}</title></path>
          ))}
          {gels.map(g => (
            <g key={`g${g.n}`}>
              <line x1={x(g.km)} x2={x(g.km)} y1={pad.t - 6} y2={y(heightOf(g.km))} stroke="var(--amber)" strokeWidth={1.5} strokeDasharray="3 3" />
              <circle cx={x(g.km)} cy={pad.t - 12} r={9} fill="var(--amber)" />
              <text x={x(g.km)} y={pad.t - 8.5} textAnchor="middle" className="elev-gel">{g.n}</text>
              <title>Gel {g.n}, {kmText(g.km)}</title>
            </g>
          ))}
        </svg>
      )}
      <p className="elev-legend muted">
        <span><i style={{ background: 'var(--cyan)' }} />{markerName}</span>
        <span><i style={{ background: 'var(--amber)' }} />Gel</span>
        <span>Heights in metres, shaded every {BLOCK_KM} km</span>
      </p>
    </div>
  )
}
