import { describe, expect, it } from 'vitest'
import { getSun, refractionDegrees } from './astro'
import { getDay } from './day'

const taipei = [new Date('2026-12-14T16:40:00+08:00'), 'Asia/Taipei', 25.033, 121.5654, 0] as const

describe('solar path', () => {
  it('brackets the entire local day and samples the centre at five-minute intervals', () => {
    const day = getDay(...taipei, true)
    expect(day.start).toBe(Date.parse('2026-12-13T16:00Z'))
    expect(day.end).toBe(Date.parse('2026-12-14T16:00Z'))
    expect(day.path).toHaveLength(289)
    expect(day.path.at(-1)?.at).toBe(day.end)
    const at = Date.parse('2026-12-14T09:00Z')
    const sun = getSun(new Date(at), 25.033, 121.5654)
    expect(day.path[17 * 12]).toEqual({ at, az: sun.az, alt: sun.alt })
  })

  it.each([
    ['America/New_York', '2026-03-08', '05:00', 23],
    ['America/New_York', '2026-11-01', '04:00', 25],
    ['America/Havana', '2026-03-08', '05:00', 23], // skipped midnight
    ['America/Havana', '2026-11-01', '04:00', 25], // repeated midnight
  ] as const)('respects daylight saving changes in %s on %s', (zone, date, start, hours) => {
    const day = getDay(new Date(date + 'T12:00Z'), zone, 30, -78, 0, true)
    expect(day.start).toBe(Date.parse(date + 'T' + start + 'Z'))
    expect(day.end - day.start).toBe(hours * 3600_000)
    expect(day.path).toHaveLength(hours * 12 + 1)
  })
})

describe('sunrise and sunset', () => {
  // https://aa.usno.navy.mil/api/rstt/oneday?date=2026-12-14&coords=25.033,121.5654&tz=8
  it('agrees within a minute with USNO for an unobstructed horizon at sea level', () => {
    const day = getDay(...taipei, true)
    expect(Math.abs(day.rise! - Date.parse('2026-12-14T06:30+08:00'))).toBeLessThan(60_000)
    expect(Math.abs(day.set! - Date.parse('2026-12-14T17:06+08:00'))).toBeLessThan(60_000)
  })

  it('applies optional refraction to the upper limb, not the centre', () => {
    const clear = getDay(...taipei, false)
    const refracted = getDay(...taipei, true)
    expect(refracted.rise!).toBeLessThan(clear.rise!)
    expect(refracted.set!).toBeGreaterThan(clear.set!)
    for (const [day, correct] of [[clear, false], [refracted, true]] as const) {
      for (const at of [day.rise, day.set]) {
        const sun = getSun(new Date(at!), 25.033, 121.5654)
        const edge = sun.geometricAlt + sun.diameter / 2
        expect(edge + (correct ? refractionDegrees(edge) : 0)).toBeCloseTo(0, 4)
      }
    }
  })

  it('leaves both events absent during polar day and polar night', () => {
    for (const month of ['06', '12']) {
      const day = getDay(new Date('2026-' + month + '-21T12:00Z'), 'Europe/Oslo', 69.65, 18.95, 0, true)
      expect(day.rise).toBeNull()
      expect(day.set).toBeNull()
      expect(day.path.every(({ alt }) => (month === '06' ? alt > 0 : alt < 0))).toBe(true)
    }
  })

  it('detects grazing contact even if the entire daylit interval falls between samples', () => {
    const day = getDay(new Date('2026-12-21T12:00Z'), 'UTC', 67.405, 0, 0, true)
    expect(day.rise!).toBeGreaterThan(Date.parse('2026-12-21T11:55Z'))
    expect(day.set!).toBeLessThan(Date.parse('2026-12-21T12:00Z'))
    expect(day.set!).toBeGreaterThan(day.rise!)
  })
})
