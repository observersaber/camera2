/** Refresh the Fuji Five Lakes polygons from their OpenStreetMap relations. */
import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const lakes = [
  [2313174, '河口湖'],
  [2313177, '精進湖'],
  [9440752, '山中湖'],
  [9440753, '西湖'],
  [9440754, '本栖湖'],
]

// A shoreline may consist of several OSM ways, with either orientation.
function joinRings(segments, nodes, outer) {
  const rings = []
  while (segments.length) {
    const ids = [...segments.pop()]
    while (ids[0] !== ids.at(-1)) {
      const index = segments.findIndex(s => s[0] === ids.at(-1) || s.at(-1) === ids.at(-1))
      assert(index >= 0, 'Shoreline is not closed')
      const [next] = segments.splice(index, 1)
      if (next[0] !== ids.at(-1)) next.reverse()
      ids.push(...next.slice(1))
    }
    const ring = ids.map(id => {
      const { lon, lat } = nodes.get(id)
      assert(lon > 138.5 && lon < 139 && lat > 35.3 && lat < 35.6)
      return [lon, lat]
    })
    const area = ring.slice(1).reduce((s, [x, y], i) => s + (ring[i][0] - x) * (y + ring[i][1]), 0)
    assert(ring.length >= 4 && area !== 0)
    if ((area > 0) !== outer) ring.reverse()
    rings.push(ring)
  }
  return rings
}

const features = []
for (const [id, name] of lakes) {
  const response = await fetch('https://api.openstreetmap.org/api/0.6/relation/' + id + '/full.json', {
    headers: { 'User-Agent': 'Lightframe/1.0 (Fuji Lakes camera planning)' },
  })
  if (!response.ok) throw Error('OSM ' + response.status + ' for ' + id)
  const { elements } = await response.json()
  const index = type => new Map(elements.filter(e => e.type === type).map(e => [e.id, e]))
  const lake = index('relation').get(id)
  assert.equal(lake.tags.name, name)
  assert.equal(lake.tags.natural, 'water')
  const nodes = index('node'), ways = index('way')
  const rings = role => joinRings(
    lake.members.filter(m => m.role === role).map(m => ways.get(m.ref).nodes),
    nodes,
    role === 'outer',
  )
  const shoreline = rings('outer')
  assert.equal(shoreline.length, 1)
  const coordinates = [...shoreline, ...rings('inner')]
  console.log(id, name, 'OSM version', lake.version, 'ring sizes', coordinates.map(r => r.length))
  features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates }, properties: { name } })
}

const collection = {
  type: 'FeatureCollection',
  attribution: '© OpenStreetMap contributors, ODbL 1.0',
  license: 'https://opendatacommons.org/licenses/odbl/1-0/',
  features,
}
await writeFile(new URL('../../public/geo/fuji-water.geojson', import.meta.url), JSON.stringify(collection))
