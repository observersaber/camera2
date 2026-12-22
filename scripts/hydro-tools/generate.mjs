/**
 * Refresh Lightframe's offline Taipei layers. See public/geo/SOURCES.md.
 * This one-off tool has its own dependencies and is not part of the Vite app.
 */
import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import { inflateRawSync } from 'node:zlib'
import { writeFile } from 'node:fs/promises'
import shapefile from 'shapefile'
import { area } from '@turf/area'
import { simplify } from '@turf/simplify'

const url = 'https://download.geofabrik.de/asia/taiwan/taiwan-latest-free.shp.zip'

async function range(url, bytes) {
  const r = await fetch(url, { headers: { Range: 'bytes=' + bytes } })
  if (r.status !== 206) throw Error('No range support for ' + r.url + ' (' + r.status + ')')
  return { url: r.url, data: Buffer.from(await r.arrayBuffer()) }
}
async function getLayer(type) {
  const { url: archive, data: zip } = await range(url, '-16384')
  console.log(archive)
  const members = {}
  for (let i = zip.indexOf('PK\x01\x02'); i >= 0; i = zip.indexOf('PK\x01\x02', i + 1)) {
    const name = zip.toString('utf8', i + 46, i + 46 + zip.readUInt16LE(i + 28))
    if (!name.startsWith('gis_osm_' + type + '_free_1.')) continue
    members[name.slice(-3)] = { start: zip.readUInt32LE(i + 42), size: zip.readUInt32LE(i + 20) }
  }
  const [shp, dbf] = await Promise.all(
    ['shp', 'dbf'].map(async (ext) => {
      const { start, size } = members[ext]
      const { data } = await range(archive, start + '-' + (start + size + 255))
      const offset = 30 + data.readUInt16LE(26) + data.readUInt16LE(28)
      return inflateRawSync(data.subarray(offset, offset + size))
    }),
  )
  return shapefile.open(shp, dbf, { encoding: 'utf-8' })
}

async function load(type) {
  if (type === 'buildings') return loadBuildings()
  const sh = await getLayer(type)
  const features = []
  while (true) {
    const { value: f, done } = await sh.read()
    if (done) break
    if (
      type === 'roads' &&
      !['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(f.properties.fclass)
    )
      continue
    let first = f.geometry.coordinates
    while (Array.isArray(first[0])) first = first[0]
    const [lon, lat] = first
    if (lon < 121.28 || lat < 24.85 || lon > 121.85 || lat > 25.29) continue
    if (type === 'water_a' && area(f) < 10000) continue
    features.push(f)
  }
  return features
}
async function loadBuildings() {
  const init = { headers: { 'User-Agent': 'Lightframe/1.0 (Taipei camera planning prototype)' } }
  const z = 14
  const x = (lon) => Math.floor(((lon + 180) / 360) * 2 ** z)
  const y = (lat) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z)
  const {
    tiles: [template],
  } = await fetch('https://tiles.openfreemap.org/planet', init).then((r) => r.json())
  console.log(template)
  const features = []
  let bytes = 0
  for (let i = x(121.539); i <= x(121.59); i++)
    for (let j = y(25.057); j <= y(25.011); j++) {
      const url = template.replace('{z}', z).replace('{x}', i).replace('{y}', j)
      const response = await fetch(url, init)
      if (!response.ok) throw Error(response.status + ' ' + url)
      const data = await response.arrayBuffer()
      bytes += data.byteLength
      if (bytes > 50_000_000) throw Error('Tile download exceeds offline limit')
      const tile = new VectorTile(new Pbf(new Uint8Array(data)))
      const layer = tile.layers.building

      if (!layer) continue
      for (let k = 0; k < layer.length; k++) {
        const f = layer.feature(k).toGeoJSON(i, j, z)
        features.push(f)
      }
    }
  return features
}

const round = (a, n) => a.map((v) => (Array.isArray(v) ? round(v, n) : +v.toFixed(n)))
const feature = (type, coordinates, properties) => ({
  type: 'Feature',
  geometry: { type, coordinates },
  properties,
})
function* polygons(features) {
  for (const { geometry: g, properties: p } of features) {
    for (const polygon of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
      // RFC 7946 outer ring counterclockwise and holes clockwise.
      for (let i = 0; i < polygon.length; i++) {
        const ring = polygon[i]
        const sum = ring.slice(1).reduce((s, [x, y], k) => s + (ring[k][0] - x) * (y + ring[k][1]), 0)
        if (sum > 0 !== (i === 0)) ring.reverse()
      }
      yield [polygon, p]
    }
  }
}
async function save(name, features) {
  const data = JSON.stringify({
    type: 'FeatureCollection',
    attribution:
      '© OpenStreetMap contributors, ODbL 1.0' +
      (name === 'buildings' ? ' | OpenFreeMap © OpenMapTiles' : ''),
    license: 'https://opendatacommons.org/licenses/odbl/1-0/',
    features,
  })
  console.log(name, features.length, Buffer.byteLength(data))
  await writeFile(new URL('../../public/geo/taipei-' + name + '.geojson', import.meta.url), data)
}

const waterNames = {
  4010571: '淡水河',
  7743877: '基隆河',
  5145472: '大漢溪',
  36870442: '大漢溪',
  4615380: '新店溪',
  7940419: '新店溪',
  7940420: '新店溪',
  7940421: '新店溪',
  5145475: '景美溪',
}
const water = []
for (const [coords, p] of polygons(await load('water_a'))) {
  if (!['riverbank', 'reservoir', 'water'].includes(p.fclass)) continue
  if (['第一迴船池', '第二迴船池', '航道'].includes(p.name)) continue
  water.push(feature('Polygon', round(coords, 6), { name: p.name ?? waterNames[p.osm_id] ?? '' }))
}
await save(
  'water',
  water.sort((a, b) => area(b) - area(a)),
)

// If a simplified roof folds over itself, retain its original ring.
const side = ([x, y], [a, b], [c, d]) => Math.sign((a - x) * (d - y) - (b - y) * (c - x))
function crosses(ring) {
  const n = ring.length - 1
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      const a = ring[i],
        b = ring[i + 1],
        c = ring[j],
        d = ring[j + 1]
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true
    }
  return false
}
const buildings = [],
  seen = new Set()
for (const [coords, p] of polygons(await load('buildings'))) {
  if (p.hide_3d) continue
  const outer = coords[0].slice(1)
  const [x, y] = outer.reduce(([sx, sy], [x, y]) => [sx + x / outer.length, sy + y / outer.length], [0, 0])
  const d = Math.hypot((x - 121.56481) * 100900, (y - 25.033668) * 111000)
  if (d > 2500 || (d < 36 && p.render_height > 100)) continue
  const a = area({ type: 'Polygon', coordinates: coords })
  let h = p.render_height
  if (a < (h >= 65 ? 40 : h >= 15 ? 90 : h === 5 ? 280 : 210)) continue
  // Scale Nan Shan Plaza's level-derived roof segments to the height of the overall building.
  if (Math.hypot((x - 121.56714) * 100900, (y - 25.03439) * 111000) < 40 && h >= 150)
    h = Math.round((h * 273) / 176)
  const properties = { height: h === 5 ? null : h }
  if (p.render_min_height) properties.minHeight = p.render_min_height
  const f = simplify(feature('Polygon', coords, properties), { tolerance: 0.000009, highQuality: true })
  f.geometry.coordinates = round(f.geometry.coordinates, 6)
  if (f.geometry.coordinates.some(crosses)) f.geometry.coordinates = round(coords, 7)
  if (f.geometry.coordinates.some(crosses)) continue
  const key = JSON.stringify(f.geometry.coordinates)
  if (!seen.has(key)) buildings.push(f)
  seen.add(key)
}
await save(
  'buildings',
  buildings.sort((a, b) => (b.properties.height || 0) - (a.properties.height || 0)),
)

const roads = []
for (const { geometry: g, properties: p } of await load('roads')) {
  const kind = p.fclass
  for (const coords of g.type === 'LineString' ? [g.coordinates] : g.coordinates) {
    const [lon, lat] = coords[0]
    if (kind === 'tertiary' && (lon < 121.455 || lon > 121.625 || lat < 24.989 || lat > 25.105)) continue
    if (kind === 'secondary' && (lon < 121.37 || lon > 121.72 || lat < 24.94 || lat > 25.2)) continue
    roads.push({ kind, coords })
  }
}
// Join compatible road segments before simplification to avoid individual OSM way overhead.
const starts = new Map()
const key = (kind, pt) => kind + pt.join(',')
for (const r of roads) {
  const k = key(r.kind, r.coords[0])
  if (!starts.has(k)) starts.set(k, [])
  starts.get(k).push(r)
}
const merged = []
for (const r of roads) {
  if (r.used) continue
  r.used = true
  const line = [...r.coords]
  while (true) {
    const k = key(r.kind, line.at(-1))
    const candidates = starts.get(k)?.filter((s) => !s.used)
    if (candidates?.length !== 1) break
    const next = candidates[0]
    next.used = true
    line.push(...next.coords.slice(1))
  }
  const f = feature('LineString', line, { kind: r.kind })
  simplify(f, { tolerance: 0.000065, highQuality: true, mutate: true })
  f.geometry.coordinates = round(f.geometry.coordinates, 5).filter(
    (pt, i, pts) => !i || pt[0] !== pts[i - 1][0] || pt[1] !== pts[i - 1][1],
  )
  if (f.geometry.coordinates.length > 1) merged.push(f)
}
await save('roads', merged)
