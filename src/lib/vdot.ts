// Jack Daniels' VDOT: the VO2max a race performance is equivalent to.
// Formulas from Daniels & Gilbert, "Oxygen Power" (1979).

/** Oxygen cost (ml/kg/min) of running at v metres per minute. */
const vo2AtSpeed = (v: number) => -4.6 + 0.182258 * v + 0.000104 * v * v

/** Fraction of VO2max that can be held for t minutes. */
const fractionHeld = (t: number) =>
  0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t)

export function vdot(distanceKm: number, seconds: number): number {
  const t = seconds / 60
  return vo2AtSpeed((distanceKm * 1000) / t) / fractionHeld(t)
}

/** Race time (seconds) over distanceKm that matches a given VDOT. */
export function equivalentTime(v: number, distanceKm: number): number {
  let lo = distanceKm * 120 // 2:00/km, faster than anyone
  let hi = distanceKm * 900 // 15:00/km
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (vdot(distanceKm, mid) > v) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** The fraction of VDOT a race over distanceKm is run at, for a runner with this VDOT. */
export const raceIntensity = (v: number, distanceKm: number) => fractionHeld(equivalentTime(v, distanceKm) / 60)

/** The fraction of VDOT a pace (sec/km) needs, e.g. 0.85 for a goal pace. */
export const intensityAtPace = (v: number, secPerKm: number) => vo2AtSpeed(60000 / secPerKm) / v

/** Pace (sec/km) at a given fraction of VDOT, e.g. 0.65 for easy running. */
export function paceAtIntensity(v: number, fraction: number): number {
  const target = v * fraction
  const a = 0.000104, b = 0.182258, c = -4.6 - target
  const speed = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a) // m/min
  return 60000 / speed
}
