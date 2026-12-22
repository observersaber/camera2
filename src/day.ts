import { DateTime } from 'luxon'
import { getSun, refractionDegrees, type SkyObject } from './astro'

/** UTC milliseconds. The path includes both endpoints, events belong to [start, end). */
export interface Day {
  start: number
  end: number
  rise: number | null
  set: number | null
  path: { at: number; az: number; alt: number }[]
}

const step = 5 * 60_000

function firstInstant(local: DateTime): number {
  // Some zones skip midnight in spring or repeat it in autumn.
  return Math.min(...local.startOf('day').getPossibleOffsets().map(t => t.toMillis()))
}

/** Solar centre path and upper-limb crossings of a level, unobstructed horizon. */
export function getDay(
  date: Date, zone: string, lat: number, lon: number, elevationM: number, refraction: boolean,
): Day {
  const local = DateTime.fromJSDate(date, { zone })
  if (!local.isValid) throw new RangeError('日期或時區無效')
  const start = firstInstant(local)
  const end = firstInstant(local.plus({ days: 1 }))
  const day: Day = { start, end, rise: null, set: null, path: [] }
  const sunAt = (at: number) => getSun(new Date(at), lat, lon, elevationM, refraction)

  function upperLimb(sun: SkyObject) {
    const top = sun.geometricAlt + sun.diameter / 2
    return top + (refraction ? refractionDegrees(top, elevationM) : 0)
  }

  function crossings(a: number, ha: number, b: number, hb: number) {
    const crossed = (ha >= 0) !== (hb >= 0)
    // Near the polar circles, a brief sunrise and sunset can fall in one sample
    // interval. Subdivide even same-sign endpoints near a grazing contact.
    const margin = 0.01 * ((b - a) / step) ** 2
    if (!crossed && Math.min(Math.abs(ha), Math.abs(hb)) > margin) return
    if (b - a <= 1000) {
      if (!crossed) return
      const at = Math.round(a - ha * (b - a) / (hb - ha))
      if (at < end) {
        if (ha < hb) day.rise ??= at
        else day.set ??= at
      }
      return
    }
    const mid = Math.floor((a + b) / 2)
    const hm = upperLimb(sunAt(mid))
    crossings(a, ha, mid, hm)
    crossings(mid, hm, b, hb)
  }

  let previousAt = start
  let previousTop = 0
  for (let at = start; ; at = Math.min(at + step, end)) {
    const sun = sunAt(at)
    day.path.push({ at, az: sun.az, alt: sun.alt })
    const top = upperLimb(sun)
    if (at > start) crossings(previousAt, previousTop, at, top)
    if (at === end) return day
    previousAt = at
    previousTop = top
  }
}
