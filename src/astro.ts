import {
  AstroTime, Atmosphere, Body, DEG2RAD, Equator, Illumination, KM_PER_AU,
  MoonPhase, Observer, RAD2DEG, Refraction, RotateVector, Rotation_EQJ_HOR,
  SphereFromVector, Spherical, VectorFromSphere, type Vector,
} from 'astronomy-engine'

/** All angles are in degrees. Azimuth increases clockwise from true north. */
export interface SkyObject {
  id: string
  name: string
  kind: 'sun' | 'moon' | 'planet' | 'star'
  az: number
  alt: number
  geometricAlt: number
  diameter: number // angular diameter of the disc, before differential refraction
  magnitude: number
  illumination: number // fraction of the apparent disc that is sunlit
  phase: number // lunar ecliptic longitude relative to the Sun, 0 elsewhere
  limbAngle: number // sunward direction clockwise from local vertical
}

// Mean radii in km. https://ssd.jpl.nasa.gov/planets/phys_par.html
const reflectedBodies = [
  [Body.Moon, '月球', 1737.4],
  [Body.Mercury, '水星', 2439.4],
  [Body.Venus, '金星', 6051.8],
  [Body.Mars, '火星', 3389.5],
  [Body.Jupiter, '木星', 69911],
  [Body.Saturn, '土星', 58232],
] as const

// Selected Yale Bright Star Catalogue (Hoffleit & Warren 1991) measurements.
// https://heasarc.gsfc.nasa.gov/W3Browse/catalog/bsc5p.html
// ID, name, J2000 RA and Dec (degrees), V magnitude, μα cos δ and μδ (arcsec/yr).
const stars = [
  ['sirius', '天狼星', 101.2871, -16.7161, -1.46, -0.553, -1.205],
  ['canopus', '老人星', 95.9879, -52.6958, -0.72, 0.022, 0.021],
  ['arcturus', '大角星', 213.9154, 19.1825, -0.04, -1.093, -1.998],
  ['rigilkentaurus', '南門二', 219.8996, -60.8353, -0.01, -3.642, 0.699],
  ['vega', '織女星', 279.2346, 38.7836, 0.03, 0.202, 0.286],
  ['capella', '五車二', 79.1725, 45.9981, 0.08, 0.076, -0.425],
  ['rigel', '參宿七', 78.6346, -8.2017, 0.12, 0, -0.001],
  ['procyon', '南河三', 114.8254, 5.2250, 0.38, -0.710, -1.023],
  ['achernar', '水委一', 24.4288, -57.2367, 0.46, 0.095, -0.035],
  ['betelgeuse', '參宿四', 88.7929, 7.4069, 0.50, 0.026, 0.009],
  ['hadar', '馬腹一', 210.9558, -60.3731, 0.61, -0.032, -0.019],
  ['altair', '牛郎星', 297.6958, 8.8683, 0.77, 0.538, 0.386],
  ['aldebaran', '畢宿五', 68.9800, 16.5092, 0.85, 0.063, -0.190],
  ['antares', '心宿二', 247.3517, -26.4319, 0.96, -0.010, -0.020],
  ['spica', '角宿一', 201.2983, -11.1614, 0.98, -0.041, -0.028],
  ['pollux', '北河三', 116.3287, 28.0261, 1.14, -0.628, -0.046],
  ['fomalhaut', '北落師門', 344.4129, -29.6222, 1.16, 0.333, -0.165],
  ['mimosa', '十字架三', 191.9300, -59.6886, 1.25, -0.048, -0.014],
  ['deneb', '天津四', 310.3579, 45.2803, 1.25, 0.003, 0.002],
  ['acrux', '十字架二', 186.6496, -63.0992, 1.33, -0.036, -0.012],
  ['regulus', '軒轅十四', 152.0929, 11.9672, 1.35, -0.248, 0.006],
  ['gacrux', '十字架一', 187.7913, -57.1133, 1.63, 0.023, -0.262],
  ['bellatrix', '參宿五', 81.2829, 6.3497, 1.64, -0.009, -0.014],
  ['alnilam', '參宿二', 84.0533, -1.2019, 1.70, 0.001, -0.002],
  ['alioth', '玉衡', 193.5071, 55.9597, 1.77, 0.112, -0.006],
  ['dubhe', '天樞', 165.9321, 61.7508, 1.79, -0.119, -0.067],
  ['alkaid', '搖光', 206.8850, 49.3133, 1.86, -0.122, -0.011],
  ['castor', '北河二', 113.6500, 31.8883, 1.98, -0.171, -0.098],
  ['polaris', '北極星', 37.9529, 89.2642, 2.02, 0.038, -0.015],
  ['alnitak', '參宿一', 85.1896, -1.9428, 2.05, 0.003, -0.002],
  ['saiph', '參宿六', 86.9392, -9.6697, 2.06, 0.002, -0.002],
  ['mintaka', '參宿三', 83.0017, -0.2992, 2.23, 0.001, -0.002],
  ['mizar', '開陽', 200.9812, 54.9253, 2.27, 0.122, -0.020],
  ['merak', '天璇', 165.4604, 56.3825, 2.37, 0.082, 0.034],
  ['phecda', '天璣', 178.4575, 53.6947, 2.44, 0.095, 0.012],
  ['imai', '十字架四', 183.7862, -58.7489, 2.80, -0.041, -0.009],
  ['megrez', '天權', 183.8567, 57.0325, 3.31, 0.104, 0.009],
] as const

let weatherScale: number | undefined

/** Station pressure (hPa), temperature (°C) and relative humidity (%).
 * Passing null restores the standard atmosphere at the observer's altitude. */
export function setWeather(weather: {pressure: number; temperature: number; humidity: number} | null): void {
  weatherScale = undefined
  if (!weather) return
  const {pressure: p, temperature: t, humidity} = weather
  if (![p,t,humidity].every(Number.isFinite) || p < 0 || t < -100 || t > 100) return
  if (p === 0) { weatherScale = 0; return }

  // WMO-No. 8 Annex 4.B, saturation over liquid water, hPa (−45 to +60 °C).
  // https://www.weather.gov/media/epz/mesonet/CWOP-WMO8.pdf#page=119
  const saturation = 6.112 * Math.exp(17.62 * t / (243.12 + t))
  const enhancement = Math.max(0, 1.0016 + 3.15e-6 * p - .074 / p)
  const vapour = Math.min(p, saturation * enhancement * Math.max(0, Math.min(100, humidity)) / 100)

  // At 550 nm the optical water-vapour coefficient is 11.2684 / 79.0265
  // of the dry-air coefficient. Use their ratio to scale the angular model.
  // https://github.com/liberfa/erfa/blob/master/src/refco.c#L181-L187
  const effectivePressure = p - .14259014 * vapour
  // Reda & Andreas, Eq. 42. Station pressure already includes the elevation effect.
  // https://docs.nlr.gov/docs/fy08osti/34302.pdf#page=16
  weatherScale = (effectivePressure / 1010) * (283 / (273 + t))
}

/** Sæmundsson's approximation, with one atmospheric correction. */
export function refractionDegrees(geometricAlt: number, elevationM = 0): number {
  const scale = weatherScale ?? Atmosphere(elevationM).density
  return Math.max(0, Refraction('normal', geometricAlt)) * scale
}

/** Vertical scale above and below the centre of a resolved Sun or Moon. */
export function limbScales(body: SkyObject, elevationM: number, enabled: boolean) {
  const half = body.diameter / 2
  if (!enabled || half <= 0 || body.geometricAlt + half >= 90) return [1, 1] as const
  const limb = (offset: number) => {
    const alt = body.geometricAlt + offset
    return alt + refractionDegrees(alt, elevationM)
  }
  return [(limb(half) - body.alt) / half, (body.alt - limb(-half)) / half] as const
}

// The engine's horizontal Cartesian axes are north, west and zenith.
function frameAt(date: Date, lat: number, lon: number, elevationM: number, refraction: boolean) {
  const time = new AstroTime(date)
  const observer = new Observer(lat, lon, elevationM)
  const rotation = Rotation_EQJ_HOR(time, observer)
  function position(j2000: Vector) {
    const { lon: west, lat: geometricAlt } = SphereFromVector(RotateVector(rotation, j2000))
    const alt = geometricAlt + (refraction ? refractionDegrees(geometricAlt, elevationM) : 0)
    return { az: (360 - west) % 360, alt, geometricAlt }
  }

  function disc(body: Body, name: string, radiusKm: number) {
    // Observer-relative coordinates are important for the Moon's parallax.
    const { vec, dist } = Equator(body, time, observer, false, true)
    const object: SkyObject = {
      id: body.toLowerCase(), name, ...position(vec),
      kind: body === Body.Sun ? 'sun' : body === Body.Moon ? 'moon' : 'planet',
      diameter: 2 * RAD2DEG * Math.asin(radiusKm / (dist * KM_PER_AU)),
      magnitude: Illumination(body, time).mag,
      phase: body === Body.Moon ? MoonPhase(time) : 0,
      illumination: 1, limbAngle: 0,
    }
    return { object, dist }
  }
  const sun = disc(Body.Sun, '太陽', 695700)
  return { time, position, disc, sun }
}

/** Faster than getSky for calculating a solar path. Latitude N+, longitude E+. */
export function getSun(date: Date, lat: number, lon: number, elevationM = 0, refraction = true): SkyObject {
  return frameAt(date, lat, lon, elevationM, refraction).sun.object
}

/** Includes objects below the horizon. Date is an instant, elevation is above sea level. */
export function getSky(date: Date, lat: number, lon: number, elevationM = 0, refraction = true): SkyObject[] {
  const { time, position, disc, sun } = frameAt(date, lat, lon, elevationM, refraction)
  const result = [sun.object]
  const sunAlt = sun.object.geometricAlt * DEG2RAD
  for (const [body, name, radius] of reflectedBodies) {
    const { object, dist } = disc(body, name, radius)
    // Project the Sun onto the sky plane at the centre of the disc.
    const delta = (sun.object.az - object.az) * DEG2RAD
    const alt = object.geometricAlt * DEG2RAD
    const right = Math.cos(sunAlt) * Math.sin(delta)
    const ahead = Math.cos(sunAlt) * Math.cos(delta)
    const up = Math.sin(sunAlt) * Math.cos(alt) - ahead * Math.sin(alt)
    object.limbAngle = (Math.atan2(right, up) * RAD2DEG + 360) % 360
    // Phase angle at the body in the observer–body–Sun triangle.
    const along = dist / sun.dist - (Math.sin(sunAlt) * Math.sin(alt) + ahead * Math.cos(alt))
    object.illumination = (1 + along / Math.hypot(along, up, right)) / 2
    result.push(object)
  }

  const years = time.tt / 365.25
  for (const [id, name, ra, dec, magnitude, pmRa, pmDec] of stars) {
    const sphere = new Spherical(
      dec + pmDec * years / 3600,
      ra + pmRa * years / (3600 * Math.cos(dec * DEG2RAD)),
      1,
    )
    result.push({
      id, name, kind: 'star', ...position(VectorFromSphere(sphere, time)),
      magnitude, diameter: 0, illumination: 1, phase: 0, limbAngle: 0,
    })
  }
  return result
}
