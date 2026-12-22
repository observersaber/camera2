import { afterEach, describe, expect, it } from 'vitest'
import { getSky, getSun, limbScales, refractionDegrees, setWeather } from './astro'
import { getDay } from './day'

const taipei = [25.033, 121.5654, 100] as const
const evening = new Date('2026-12-14T17:00:00+08:00')

describe('topocentric sky', () => {
  it('refracts the upper solar limb at its own altitude, flattening the disc near sunset', () => {
    const sun=getSun(evening,...taipei)
    const [top,bottom]=limbScales(sun,100,true)
    const upper=sun.geometricAlt+sun.diameter/2
    expect(sun.alt+top*sun.diameter/2).toBeCloseTo(upper+refractionDegrees(upper,100),8)
    expect(top).toBeLessThan(1)
    expect(bottom).toBeLessThan(top)
    expect(limbScales(sun,100,false)).toEqual([1,1])
  })
  // NASA/JPL Horizons observer ephemerides, 2026-12-14 09:00 UT, AIRLESS,
  // CENTER=coord@399, SITE_COORD=121.5654,25.033,0.1, QUANTITIES=4,10,13.
  // https://ssd-api.jpl.nasa.gov/doc/horizons.html
  it('matches reference azimuth, altitude and apparent disc size near sunset', () => {
    const sky = getSky(evening, ...taipei, false)
    const [sun, moon] = sky
    expect(sun.az).toBeCloseTo(243.985420, 2)
    expect(sun.alt).toBeCloseTo(0.424723, 2)
    expect(sun.diameter * 3600).toBeCloseTo(1948.839, 0)
    expect(moon.az).toBeCloseTo(204.290755, 2)
    expect(moon.alt).toBeCloseTo(46.133184, 2)
    expect(moon.diameter * 3600).toBeCloseTo(1802.456, 0)
    expect(moon.illumination).toBeCloseTo(0.2317063, 3)
    // At this instant the Sun is below and to the right of the crescent.
    expect(moon.limbAngle).toBeGreaterThan(90)
    expect(moon.limbAngle).toBeLessThan(180)
    const jupiter = sky.find(body => body.id === 'jupiter')!
    expect(jupiter.az).toBeCloseTo(15.508313, 2)
    expect(jupiter.alt).toBeCloseTo(-50.416684, 2)
  })

  it('uses an absolute instant for both the solar path and the full sky', () => {
    const utc = new Date('2026-12-14T09:00:00Z')
    expect(getSun(utc, ...taipei)).toEqual(getSky(evening, ...taipei)[0])
  })

  // https://aa.usno.navy.mil/api/moon/phases/year?year=2026
  it('separates geocentric phase from the locally visible fraction', () => {
    const full = getSky(new Date('2026-12-24T01:28:00Z'), ...taipei)[1]
    const dark = getSky(new Date('2026-12-09T00:52:00Z'), ...taipei)[1]
    expect(Math.abs(full.phase - 180)).toBeLessThan(0.05)
    expect(full.illumination).toBeGreaterThan(0.99)
    expect(Math.min(dark.phase, 360 - dark.phase)).toBeLessThan(0.05)
    expect(dark.illumination).toBeLessThan(0.01)
  })

  it('puts Polaris near true north and at approximately the latitude of the observer', () => {
    for (const latitude of [25, -33]) {
      const pole = getSky(evening, latitude, 139, 0, false).find(body => body.id === 'polaris')!
      expect(Math.min(pole.az, 360 - pole.az)).toBeLessThan(1)
      expect(Math.abs(pole.alt - latitude)).toBeLessThan(1)
    }
  })

  it('returns finite angular coordinates even at the poles and the date line', () => {
    for (const lat of [-90, 0, 90]) {
      const sky = getSky(evening, lat, 180, 3000)
      expect(new Set(sky.map(body => body.id)).size).toBe(sky.length)
      expect(sky.filter(body => body.kind === 'planet')).toHaveLength(5)
      for (const body of sky) {
        expect(body.az >= 0 && body.az < 360).toBe(true)
        expect(Math.abs(body.alt)).toBeLessThanOrEqual(90)
        expect(body.illumination >= 0 && body.illumination <= 1).toBe(true)
      }
    }
  })
})

describe('atmospheric refraction', () => {
  afterEach(() => setWeather(null))

  it('uses station pressure once and restores the elevation model on reset', () => {
    const standard = refractionDegrees(0, 2400)
    setWeather({pressure:1010, temperature:10, humidity:0})
    expect(refractionDegrees(0, 2400)).toBeCloseTo(0.48303212, 7)
    setWeather({pressure:808, temperature:10, humidity:0})
    expect(refractionDegrees(0, 2400)).toBeCloseTo(0.48303212 * .8, 7)
    expect(refractionDegrees(0, 2400)).toBe(refractionDegrees(0, 0))
    setWeather(null)
    expect(refractionDegrees(0, 2400)).toBe(standard)
  })

  it('reduces visible refraction slightly with increasing humidity at fixed temperature and pressure', () => {
    setWeather({pressure:1010, temperature:20, humidity:0})
    const dry = refractionDegrees(0)
    expect(dry).toBeCloseTo(0.4665464, 6)
    setWeather({pressure:1010, temperature:20, humidity:100})
    const moist = refractionDegrees(0)
    expect((dry - moist) * 3600).toBeCloseTo(5.56, 2)
    setWeather({pressure:1010, temperature:30, humidity:100})
    expect(refractionDegrees(0)).toBeLessThan(moist)
  })

  it('updates sky, both limbs and day events while retaining the unrefracted solution', () => {
    const clear = getSky(evening, ...taipei, false)
    const standard = getDay(evening, 'Asia/Taipei', ...taipei, true)
    setWeather({pressure:785, temperature:18, humidity:85})
    const sun = getSun(evening, ...taipei)
    expect(sun).toEqual(getSky(evening, ...taipei)[0])
    expect(getSky(evening, ...taipei, false)).toEqual(clear)
    const half = sun.diameter / 2
    const scales = limbScales(sun, 100, true)
    for (const sign of [1, -1]) {
      const angle = sun.geometricAlt + sign * half
      const edge = sun.alt + sign * half * scales[sign === 1 ? 0 : 1]
      expect(edge).toBeCloseTo(angle + refractionDegrees(angle, 100), 8)
    }
    const measured = getDay(evening, 'Asia/Taipei', ...taipei, true)
    expect(measured.rise!).toBeGreaterThan(standard.rise!)
    expect(measured.set!).toBeLessThan(standard.set!)
    expect(measured.path[17 * 12].alt).toBe(sun.alt)
  })

  it('raises the solar disc at the horizon without changing azimuth', () => {
    const clear = getSun(evening, ...taipei, false)
    const refracted = getSun(evening, ...taipei, true)
    expect(clear.alt).toBe(clear.geometricAlt)
    expect(refracted.az).toBe(clear.az)
    expect(refracted.alt - clear.alt).toBeCloseTo(0.42, 2)
    expect(refracted.geometricAlt).toBe(clear.geometricAlt)
  })

  it('weakens at higher elevations and approaches zero at zenith', () => {
    expect(refractionDegrees(0)).toBeCloseTo(0.483, 3)
    expect(refractionDegrees(0, 3000)).toBeLessThan(refractionDegrees(0))
    expect(refractionDegrees(45)).toBeLessThan(0.02)
    expect(refractionDegrees(90)).toBe(0)
  })
})
