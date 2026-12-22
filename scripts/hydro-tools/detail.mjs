/** Rebuild the offline Taipei detail layer with Node.js 22+. */
import { inflateRawSync } from 'node:zlib'
import { writeFile } from 'node:fs/promises'
const file = new URL('../../public/geo/detail.geojson', import.meta.url)
const archive = 'https://download.geofabrik.de/asia/taiwan/taiwan-latest-free.shp.zip'
async function download(url, range) {
  const response = await fetch(url, {
    headers: { Range: 'bytes=' + range, 'User-Agent': 'Lightframe/1.0 (Taipei map details)' },
  })
  if (response.status !== 206) throw Error('ZIP range request failed: ' + response.status)
  return [response.url, Buffer.from(await response.arrayBuffer())]
}

// Only use the point and polyline layers, in WGS84 degrees, from the Geofabrik ZIP.
export async function fetchDetails() {
  const [snapshot, zip] = await download(archive, '-16384')
  console.log(snapshot)
  const entries = new Map()
  for (let i = zip.indexOf('PK\x01\x02'); i >= 0; i = zip.indexOf('PK\x01\x02', i + 1)) {
    const name = zip.toString('utf8', i + 46, i + 46 + zip.readUInt16LE(i + 28))
    entries.set(name, [zip.readUInt32LE(i + 42), zip.readUInt32LE(i + 20)])
  }
  async function extract(layer, suffix) {
    const [start, size] = entries.get('gis_osm_' + layer + '_free_1.' + suffix)
    const [, data] = await download(snapshot, start + '-' + (start + size + 255))
    const offset = 30 + data.readUInt16LE(26) + data.readUInt16LE(28)
    return inflateRawSync(data.subarray(offset, offset + size))
  }
  const features = []
  const areas = [
    [121.55, 25.011, 121.607, 25.054],
    [121.49, 25.04, 121.531, 25.074],
    [121.395, 25.17, 121.432, 25.196],
  ]
  async function collect(layer) {
    const [shp, dbf] = await Promise.all([extract(layer, 'shp'), extract(layer, 'dbf')])
    const cols = {}
    let from = 1
    for (let i = 32; i < dbf.readUInt16LE(8) - 1; i += 32) {
      const length = dbf[i + 16]
      cols[dbf.toString('ascii', i, i + 11).replaceAll('\0', '')] = [from, from + length]
      from += length
    }
    let row = dbf.readUInt16LE(8)
    function get(key) {
      const [a, b] = cols[key]
      return dbf.toString('utf8', row + a, row + b).trim()
    }
    for (let pos = 100; pos < shp.length; row += dbf.readUInt16LE(10)) {
      const off = pos + 8
      pos = off + 2 * shp.readUInt32BE(pos + 4)
      const type = shp.readUInt32LE(off)
      if (type !== 1 && type !== 3) continue
      const point = (idx) => [+shp.readDoubleLE(idx).toFixed(7), +shp.readDoubleLE(idx + 8).toFixed(7)]
      const l = shp.readDoubleLE(off + 4),
        b = shp.readDoubleLE(off + 12)
      const r = type === 1 ? l : shp.readDoubleLE(off + 20),
        t = type === 1 ? b : shp.readDoubleLE(off + 28)
      if (!areas.some(([x, y, u, v]) => l <= u && b <= v && r >= x && t >= y)) continue
      const name = get('name'),
        kind = get('fclass'),
        id = get('osm_id')
      const add = (type, coordinates) =>
        features.push({ type: 'Feature', properties: { kind, name, id }, geometry: { type, coordinates } })
      if (type === 1) {
        if (
          [
            'viewpoint',
            'peak',
            'ferry_terminal',
            'railway_station',
            'tram_stop',
            'subway_entrance',
            'station',
            'tourist_info',
            'attraction',
            'monument',
            'memorial',
            'museum',
            'park',
            'theatre',
            'artwork',
            'sports_centre',
            'lighthouse',
            'tower',
            'castle',
            'fort',
            'theme_park',
          ].includes(kind)
        )
          add('Point', point(off + 4))
      } else {
        const parts = shp.readUInt32LE(off + 36),
          count = shp.readUInt32LE(off + 40),
          start = off + 44 + parts * 4
        for (let p = 0; p < parts; p++) {
          const a = shp.readUInt32LE(off + 44 + 4 * p),
            end = p + 1 === parts ? count : shp.readUInt32LE(off + 48 + 4 * p)
          const coords = []
          for (let k = a; k < end; k++) coords.push(point(start + 16 * k))
          add('LineString', coords)
        }
      }
    }
    console.log(layer, features.length)
  }
  await Promise.all([
    collect('roads'),
    (async () => {
      for (const layer of ['pois', 'natural', 'transport']) await collect(layer)
    })(),
  ])
  return features
}

// Missing trailheads and prominent features were cross-checked against OSM nodes and ways.
const pins = [
  // Geographic descriptions identify unnamed OSM viewpoints.
  ['viewpoint', '象山觀景台', 121.5762714, 25.0274352], // node 3259508761
  ['viewpoint', '虎山觀景台', 121.5826867, 25.0310228], // node 4325694143
  ['pier', '大稻埕碼頭', 121.5071548, 25.0572146], // node 1942197448
  ['pier', '淡水漁人碼頭', 121.4082695, 25.1831278], // node 9989764684
  ['landmark', '情人橋', 121.4106837, 25.1824451], // way 75606910, southern end
  ['entrance', '象山親山步道靈雲宮登山口', 121.5707605, 25.0273523], // node 5593633726
  ['entrance', '象山步道全真教登山口', 121.5713503, 25.0278505], // node 5593633725
  ['entrance', '象山一線天步道登山口', 121.5714335, 25.0274903], // node 11492286394
  ['entrance', '象山市療步道口', 121.5753565, 25.0281339], // node 5593627340
  ['entrance', '虎山美的世界社區登山口', 121.5823916, 25.0317906], // node 2641343870
  ['entrance', '虎山奉天宮登山口', 121.5844323, 25.0370969], // node 2414650509
  ['entrance', '虎山親山步道慈惠堂登山口', 121.5874776, 25.0363472], // node 2414650510
  ['landmark', '松山慈惠堂', 121.5875666, 25.0367292], // way 218491168
  ['landmark', '靈雲宮', 121.5710922, 25.0276162], // way 217769935
  ['landmark', '超然亭', 121.5762655, 25.0273674], // way 420981026
  ['landmark', '逸賢亭', 121.5755269, 25.0264772], // way 420981024
  ['landmark', '永春亭', 121.5734375, 25.0277412], // node 2281097802
  ['viewpoint', '攝手平台', 121.5731147, 25.0271402], // node 1501002742, way 420742724
  ['viewpoint', '101煙火攝影平台', 121.5727396, 25.0288439], // way 420742727
  ['viewpoint', '六巨石101觀景平台', 121.5741533, 25.026876], // way 421573191
  ['viewpoint', '攝影平台', 121.5744322, 25.0269024], // node 5564378024, way 219434518
  ['landmark', '台北 101', 121.56481, 25.033668], // way 615183623
  ['landmark', '南山廣場', 121.56714, 25.03439], // way 383731054
  ['landmark', '富邦信義 A25', 121.570576, 25.039633], // way 1010525370
]
const streetKind = {
  primary: 'street',
  secondary: 'street',
  tertiary: 'street',
  residential: 'street',
  unclassified: 'street',
  living_street: 'street',
  service: 'service',
  cycleway: 'cycleway',
  pedestrian: 'pedestrian',
  footway: 'footway',
  steps: 'steps',
  path: 'path',
  track: 'path',
  track_grade1: 'path',
  track_grade2: 'path',
  track_grade3: 'path',
  track_grade4: 'path',
  track_grade5: 'path',
}
const feature = (type, kind, name, coordinates) => ({
  type: 'Feature',
  properties: { kind, name },
  geometry: { type, coordinates },
})
const distance = ([x, y], [a, b]) => Math.hypot((x - a) * 100740, (y - b) * 111200)
function points(raw) {
  const result = pins.map(([kind, name, x, y]) => feature('Point', kind, name, [x, y]))
  for (const f of raw) {
    if (f.geometry.type !== 'Point') continue
    const { kind, name } = f.properties
    const pos = f.geometry.coordinates
    const label =
      kind === 'viewpoint'
        ? 'viewpoint'
        : kind === 'peak'
          ? 'peak'
          : kind === 'ferry_terminal'
            ? 'pier'
            : ['station', 'tram_stop', 'railway_station'].includes(kind)
              ? 'station'
              : kind === 'tourist_info' && /(登山口|步道口|步道入口)$/.test(name)
                ? 'entrance'
                : [
                      'monument',
                      'attraction',
                      'museum',
                      'park',
                      'theatre',
                      'fort',
                      'lighthouse',
                      'castle',
                    ].includes(kind)
                  ? 'landmark'
                  : null
    if (!label || (!name && label !== 'viewpoint') || name.length > 18) continue
    const duplicate = result.some(
      (p) =>
        (p.properties.name === name && distance(p.geometry.coordinates, pos) < 90) ||
        (p.properties.kind === label &&
          distance(p.geometry.coordinates, pos) < (label === 'viewpoint' ? 20 : 6)),
    )
    if (!duplicate)
      result.push(
        feature(
          'Point',
          label,
          label === 'station' && !name.endsWith('站') ? name + '站' : name || '觀景點',
          pos,
        ),
      )
  }
  return result
}

// Keep greater detail near the hills, the 101 district and the two riverside sites.
function nearSite([x, y]) {
  return (
    (x >= 121.561 && x <= 121.601 && y >= 25.013 && y <= 25.043) ||
    (x >= 121.553 && x <= 121.573 && y >= 25.027 && y <= 25.046) ||
    (x >= 121.497 && x <= 121.52 && y >= 25.045 && y <= 25.067) ||
    (x >= 121.395 && x <= 121.432 && y >= 25.17 && y <= 25.196)
  )
}

// Douglas-Peucker in a local metre approximation. Keep both end points.
function simplify(line, meters) {
  const keep = new Set([0, line.length - 1])
  const stack = [[0, line.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    const [x, y] = line[a]
    const dx = (line[b][0] - x) * 100740,
      dy = (line[b][1] - y) * 111200
    const len2 = dx * dx + dy * dy || 1
    let maxDist = meters * meters,
      best = -1
    for (let i = a + 1; i < b; i++) {
      const px = (line[i][0] - x) * 100740,
        py = (line[i][1] - y) * 111200
      const t = Math.min(1, Math.max(0, (px * dx + py * dy) / len2))
      const ds = (px - dx * t) ** 2 + (py - dy * t) ** 2
      if (ds > maxDist) {
        maxDist = ds
        best = i
      }
    }
    if (best >= 0) {
      keep.add(best)
      stack.push([a, best], [best, b])
    }
  }
  return line.filter((_, i) => keep.has(i)).map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])
}

function lines(raw) {
  const ends = new Map(),
    segments = []
  const key = (segment, p) => JSON.stringify([segment.kind, segment.name, p])
  for (const f of raw) {
    if (f.geometry.type !== 'LineString') continue
    const { kind: source, name } = f.properties
    const kind = streetKind[source],
      coords = f.geometry.coordinates
    if (!kind || (!coords.some(nearSite) && !name && !['street', 'cycleway'].includes(kind))) continue
    const segment = { kind, name, coords }
    segments.push(segment)
    for (const p of [coords[0], coords.at(-1)]) {
      const k = key(segment, p)
      if (!ends.has(k)) ends.set(k, [])
      ends.get(k).push(segment)
    }
  }
  const result = []
  for (const s of segments) {
    if (s.used) continue
    s.used = true
    const merged = [...s.coords]
    for (let pass = 0; pass < 2; pass++) {
      merged.reverse()
      while (true) {
        const last = merged.at(-1),
          linked = ends.get(key(s, last))
        if (linked.length !== 2) break
        const next = linked.find((n) => !n.used)
        if (!next) break
        next.used = true
        const part = next.coords
        if (part[0][0] !== last[0] || part[0][1] !== last[1]) part.reverse()
        merged.push(...part.slice(1))
      }
    }
    const coords = simplify(merged, merged.some(nearSite) ? 0.55 : 1.6)
    if (coords.length === 2 && distance(...coords) < 0.2) continue
    result.push(feature('LineString', s.kind, s.name, coords))
  }
  return result
}

export function build(raw) {
  const features = [...points(raw), ...lines(raw)]
  return JSON.stringify({
    type: 'FeatureCollection',
    attribution: '© OpenStreetMap contributors, ODbL 1.0',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/',
    features,
  })
}

const collection = build(await fetchDetails())
await writeFile(file, collection)
console.log('detail.geojson', Buffer.byteLength(collection), 'bytes')
