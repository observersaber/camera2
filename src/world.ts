import { GridLayer, type Coords, type DoneCallback } from 'leaflet'
import { classifyRings, VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'

const SIZE = 256
const PLANET = 'https://tiles.openfreemap.org/planet'
type Point = { x: number; y: number }
type Label = {
  text: string; line: Point[]; minZoom: number; priority: number
  kind: 'place' | 'water' | 'road' | 'peak' | 'poi' | 'number'
  overlayRank: number
}
const overlayOrder = {peak: 0, poi: 1, road: 3, place: 4, water: 5, number: 6}
type Buildings = { path: Path2D; left: number; right: number; top: number; bottom: number }
type Drawing = { paths: Map<string, Path2D>; buildings: Buildings[]; labels: Label[]; overlayLabels: Label[] }

// The TileJSON points to a dated release. Resolve it once per session, not at build time.
let template: Promise<string> | undefined
async function get(url: string, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(10000)
  const response = await fetch(url, { credentials: 'omit', signal: signal ? AbortSignal.any([signal, deadline]) : deadline })
  if (!response.ok) throw new Error(`OpenFreeMap HTTP ${response.status}`)
  return response
}
async function source() {
  const { tiles } = await (await get(PLANET)).json()
  const path = tiles?.[0]
  if (typeof path !== 'string' || !path.startsWith(PLANET + '/') || !path.includes('{z}/{x}/{y}')) {
    throw new Error('Invalid OpenFreeMap tile template')
  }
  return path
}

// Share the original vector tile across the picker, overview and 3D renderer. Only
// cancel its network request when the last consumer leaves.
type Pending = { controller: AbortController; bytes: Promise<ArrayBuffer>; readers: number }
const pending = new Map<string, Pending>()
const recent = new Map<string, ArrayBuffer>()
let retained = 0
export function worldBytes(z: number, x: number, y: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  const key = z + '/' + x + '/' + y
  const hit = recent.get(key)
  if (hit) {
    recent.delete(key)
    recent.set(key, hit)
    return Promise.resolve(hit)
  }
  let job = pending.get(key)
  if (!job) {
    const controller = new AbortController()
    template ??= source().catch(error => { template = undefined; throw error })
    const bytes = template.then(async path => {
      controller.signal.throwIfAborted()
      const response = await get(path.replace('{z}/{x}/{y}', key), controller.signal)
      const data = await response.arrayBuffer()
      controller.signal.throwIfAborted()
      if (!data.byteLength) throw new Error('Empty OpenFreeMap tile')
      recent.set(key, data)
      retained += data.byteLength
      while (recent.size > 48 || retained > 24 * 1024 * 1024) {
        const oldest = recent.keys().next().value!
        retained -= recent.get(oldest)!.byteLength
        recent.delete(oldest)
      }
      return data
    }).finally(() => {
      if (pending.get(key)?.controller === controller) pending.delete(key)
    })
    job = {controller, bytes, readers: 0}
    pending.set(key, job)
  }
  const entry = job
  entry.readers++
  if (!signal) return entry.bytes
  return new Promise((resolve, reject) => {
    const cancel = () => {
      if (--entry.readers === 0 && pending.get(key) === entry) {
        pending.delete(key)
        entry.controller.abort()
      }
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, {once: true})
    entry.bytes.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

const cache = new Map<string, Promise<Drawing>>()
async function getDrawing(z: number, x: number, y: number) {
  const url = z + '/' + x + '/' + y
  // Share even in-flight requests between adjacent overzoomed children.
  let task = cache.get(url)
  if (task) cache.delete(url)
  else {
    task = worldBytes(z,x,y).then(bytes => decode(new VectorTile(new Pbf(bytes)))).catch(error => {
      if (cache.get(url) === task) cache.delete(url)
      throw error
    })
  }
  cache.set(url, task)
  if (cache.size > 32) cache.delete(cache.keys().next().value!)
  return task
}

function append(path: Path2D, rings: Point[][], ratio: number, close: boolean) {
  for (const ring of rings) {
    for (let j = 0; j < ring.length; j++) {
      const x = ring[j].x * ratio, y = ring[j].y * ratio
      if (j) path.lineTo(x, y)
      else path.moveTo(x, y)
    }
    if (close) path.closePath()
  }
}

// All geometry is kept in the parent tile's 256-pixel coordinate space.
function decode({ layers }: VectorTile): Drawing {
  const paths = new Map<string, Path2D>()
  const buildings = new Map<number, Buildings>()
  const labels: Label[] = []
  for (const id of ['landcover', 'landuse', 'water', 'waterway', 'building', 'boundary', 'transportation',
    'place', 'water_name', 'mountain_peak', 'transportation_name', 'poi', 'housenumber']) {
    const layer = layers[id]
    if (!layer) continue
    const ratio = SIZE / layer.extent
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i), p = f.properties, k = String(p.class)
      let group = id
      if (id === 'building') {
        // One feature can contain thousands of footprints. Split into 32px
        // batches, keeping courtyard holes with their outer ring.
        for (const rings of classifyRings(f.loadGeometry())) {
          if (!rings[0]?.length) continue
          const first = rings[0][0]
          const key = Math.floor(first.x * ratio / 32) + 32 * Math.floor(first.y * ratio / 32)
          let batch = buildings.get(key)
          if (!batch) {
            batch = { path: new Path2D(), left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
            buildings.set(key, batch)
          }
          for (const {x,y} of rings[0]) {
            batch.left = Math.min(batch.left, x * ratio)
            batch.top = Math.min(batch.top, y * ratio)
            batch.right = Math.max(batch.right, x * ratio)
            batch.bottom = Math.max(batch.bottom, y * ratio)
          }
          append(batch.path, rings, ratio, true)
        }
        continue
      } else if (id === 'landcover' || id === 'landuse') {
        if (['wood', 'forest'].includes(k)) group = 'wood'
        else if (['grass','park','recreation_ground','pitch','cemetery','garden','meadow'].includes(k)) group = 'park'
        else if (k === 'ice' || k === 'rock' || k === 'sand' || k === 'farmland') group = k
        else if (['residential','commercial','industrial'].includes(k)) group = 'urban'
        else continue
      } else if (id === 'transportation') {
        if (p.brunnel === 'tunnel') continue
        if (['motorway','trunk','primary'].includes(k)) group = 'major'
        else if (['secondary','tertiary'].includes(k)) group = 'main'
        else if (['minor','service','living_street','residential','unclassified','pier'].includes(k)) group = 'street'
        else if (k === 'path' || k === 'track') group = 'trail'
        else if (k === 'aerialway') group = 'aerialway'
        else if (k === 'rail') group = 'rail'
        else continue
      } else if (id === 'waterway') {
        group = k === 'river' || k === 'canal' ? 'river' : 'stream'
      } else if (id === 'boundary') {
        if (Number(p.admin_level) > 4 || p.maritime || !p.admin_level) continue
      } else if (id !== 'water') {
        const text = String(p['name:zh-Hant'] || p.name || p['name:zh'] || p.ref || p.housenumber || '')
        if (!text || text.length > 42) continue
        let kind: Label['kind'], minZoom: number, priority: number
        if (id === 'place') {
          kind = 'place'
          minZoom = k === 'continent' ? 0 : k === 'country' ? 2 : k === 'city' ? 4 : k === 'town' ? 7 : 10
          priority = Math.min(Number(p.rank) || 20, 24)
        } else if (id === 'water_name') {
          kind = 'water'; minZoom = 5; priority = 27
        } else if (id === 'mountain_peak') {
          if (k !== 'peak' && k !== 'volcano') continue
          kind = 'peak'; minZoom = 10; priority = 26
        } else if (id === 'transportation_name') {
          const main = ['motorway','trunk','primary','secondary','tertiary'].includes(k)
          kind = 'road'; minZoom = main ? 11 : 14; priority = main ? 28 : 30
        } else if (id === 'poi') {
          if (!['attraction','viewpoint','park','railway','museum','monument','information','place_of_worship','school','hospital','campsite'].includes(k)) continue
          kind = 'poi'; minZoom = 15; priority = 35
        } else {
          kind = 'number'; minZoom = 18; priority = 40
        }
        // Tourist landmarks and trailheads take precedence over everyday POIs.
        let overlayRank = overlayOrder[kind]
        if (kind === 'poi') {
          if (k === 'school' || k === 'hospital') overlayRank = 6
          else if (!['viewpoint','attraction','monument','museum','park'].includes(k)) overlayRank = 2
        }
        for (const geometry of f.loadGeometry()) {
          const line = geometry.map(point => ({x: point.x * ratio, y: point.y * ratio}))
          if (!line.length) continue
          const {x,y} = line[0]
          // PBF tiles include a border, particularly large for point labels.
          if (line.length === 1 && (x < 0 || x >= SIZE || y < 0 || y >= SIZE)) continue
          labels.push({ text, kind, priority, minZoom, line, overlayRank })
        }
        continue
      }
      let path = paths.get(group)
      if (!path) paths.set(group, path = new Path2D())
      append(path, f.loadGeometry(), ratio, f.type === 3)
    }
  }
  labels.sort((a,b) => a.priority - b.priority)
  // Keep the image visible. Give named viewpoints, peaks and roads room before
  // placing neighbourhood names, and leave out individual building numbers.
  const overlayLabels = labels.filter(l => l.kind !== 'number').sort((a,b) => a.overlayRank - b.overlayRank)
  return { paths, buildings: [...buildings.values()], labels, overlayLabels }
}

// Clip each line to the current child tile so road labels survive even at z21
// when both ends of the road are several screens away.
function anchor(line: Point[], scale: number, left: number, top: number) {
  const x = (p: Point) => p.x * scale - left, y = (p: Point) => p.y * scale - top
  if (line.length === 1) {
    const a = x(line[0]), b = y(line[0])
    if (a >= 0 && a < SIZE && b >= 0 && b < SIZE) return { x: a, y: b, angle: 0, span: SIZE }
    return
  }
  let start: Point | undefined
  let best: {x:number; y:number; angle:number; span:number} | undefined
  for (let i = 1; i < line.length; i++) {
    const a = x(line[i-1]), b = y(line[i-1])
    const dx = x(line[i]) - a || 1e-8, dy = y(line[i]) - b || 1e-8
    const x0 = (4-a)/dx, x1 = (SIZE-4-a)/dx, y0 = (4-b)/dy, y1 = (SIZE-4-b)/dy
    const from = Math.max(0, Math.min(x0,x1), Math.min(y0,y1))
    const to = Math.min(1, Math.max(x0,x1), Math.max(y0,y1))
    if (from >= to) { start = undefined; continue }
    const u = a + dx * to, v = b + dy * to
    if (!start || Math.abs((a-start.x)*dy - (b-start.y)*dx) > 12*Math.hypot(dx,dy)) {
      start = {x: a + dx*from, y: b + dy*from}
    }
    const span = Math.hypot(u-start.x, v-start.y)
    if (!best || span > best.span) {
      const angle = Math.atan2(v-start.y, u-start.x)
      best = {x:(u+start.x)/2, y:(v+start.y)/2, angle:Math.abs(angle)>Math.PI/2 ? angle-Math.sign(angle)*Math.PI : angle, span}
    }
    if (to < 1) start = undefined
  }
  return best
}

function paintGeometry(ctx: CanvasRenderingContext2D, drawing: Drawing, zoom: number, scale: number,
  left: number, top: number, overlay: boolean) {
  function stroke(group: string, colour: string, width: number, dash: number[] = []) {
    const path = drawing.paths.get(group)
    if (!path) return
    ctx.strokeStyle = colour
    ctx.lineWidth = width / scale
    ctx.setLineDash(dash.map(v => v / scale))
    ctx.stroke(path)
  }
  if (overlay) {
    // Fine road centrelines let the surface show through. Cable cars are
    // intentionally separate so that their routes cannot be read as footpaths.
    if (zoom >= 15) stroke('street', '#ffffff63', .95)
    stroke('main', '#ffffff82', 1.1)
    stroke('major', '#ffd386bd', 1.45)
    if (zoom === 14) {
      stroke('trail', '#eaffeea0', .78, [5,4])
    } else {
      const width = zoom === 15 ? 1 : 1.8
      stroke('trail', zoom === 15 ? '#ffffffad' : '#ffffffe0', width * 1.95)
      stroke('trail', '#00654f', width, [5,4])
    }
    return
  }
  const fills = {
    urban: '#efede9', farmland: '#ecedda', rock: '#e8e5e0', ice: '#edf6f9', sand: '#f6eac8',
    wood: '#bfdcb8', park: '#d3eac5', water: '#a3d5ed',
  }
  for (const [name, colour] of Object.entries(fills)) {
    const path = drawing.paths.get(name)
    if (path) { ctx.fillStyle = colour; ctx.fill(path) }
  }
  const w = Math.min(8, 2 ** ((zoom - 14) * .48))
  stroke('river', '#8bc9e9', Math.max(1.2, w * 2.5))
  stroke('stream', '#8bc9e9', Math.max(.7, w * .7))
  stroke('boundary', '#b19aba', 1, [5, 4])
  ctx.fillStyle = '#d7d2ca'
  ctx.strokeStyle = '#c4bcb5'
  ctx.lineWidth = .8 / scale
  ctx.setLineDash([])
  for (const batch of drawing.buildings) {
    if (batch.right * scale < left - 1 || batch.left * scale > left + SIZE + 1 ||
      batch.bottom * scale < top - 1 || batch.top * scale > top + SIZE + 1) continue
    ctx.fill(batch.path)
    if (zoom >= 16) ctx.stroke(batch.path)
  }
  stroke('rail', '#9b9792', Math.max(.9, w * .6), [5, 2])
  for (const [name, size, colour, border] of [
    ['street', 1.6, '#ffffff', '#d3d0ca'], ['main', 2.6, '#fffdf5', '#c6c2b7'],
    ['major', 3.3, '#fbd28a', '#dfaf66'],
  ] as const) {
    const width = Math.max(.75, w * size)
    stroke(name, border, width + Math.min(2, w * 1.2))
    stroke(name, colour, width)
  }
  if (zoom >= 13) {
    stroke('trail', '#b97957', Math.min(3, .7 + .42*w), [3, 4])
    stroke('aerialway', '#b97957', Math.min(3, .7 + .42*w), [3, 4])
  }
}

function paint(canvas: HTMLCanvasElement, drawing: Drawing, coords: Coords, scale: number, overlay: boolean) {
  const ctx = canvas.getContext('2d')!
  const left = coords.x % scale * SIZE, top = coords.y % scale * SIZE, zoom = coords.z
  if (!overlay) {
    ctx.fillStyle = '#f8f6ef'
    ctx.fillRect(0, 0, SIZE, SIZE)
  }
  ctx.save()
  ctx.translate(-left, -top)
  ctx.scale(scale, scale)
  ctx.lineCap = ctx.lineJoin = 'round'
  paintGeometry(ctx, drawing, zoom, scale, left, top, overlay)
  ctx.restore()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3.2
  ctx.strokeStyle = overlay ? '#fffffff5' : '#ffffffed'
  const occupied: number[][] = [], seen = new Set<string>()
  const labels = overlay ? drawing.overlayLabels : drawing.labels
  let poiCount = 0
  for (const { text, line, kind, minZoom, priority } of labels) {
    if (overlay && occupied.length >= (zoom===14 ? 3 : zoom===15 ? 5 : 8)) break
    if (overlay && zoom===14 && kind==='road' && minZoom>=14) continue
    if (overlay && kind === 'poi' && poiCount >= 3) continue
    const marker = overlay && (kind === 'poi' || kind === 'peak')
    if ((!marker && zoom < minZoom) || (kind !== 'number' && seen.has(text))) continue
    const p = anchor(line, scale, left, top)
    if (!p) continue
    const size = kind === 'place' ? (priority < 9 ? 14 : 12) : marker ? 12 : kind === 'number' ? 10 : 11
    ctx.font = `${kind === 'place' ? 650 : overlay ? 600 : 500} ${size}px system-ui, "Microsoft JhengHei", sans-serif`
    const width = ctx.measureText(text).width
    if (width > 205 || p.span < width * .72) continue
    const c = Math.abs(Math.cos(p.angle)), s = Math.abs(Math.sin(p.angle))
    const rx = (width*c + size*s)/2 + 3, ry = (width*s + size*c)/2 + 3
    const labelY = marker ? p.y + (p.y < 24 ? 14 : -14) : p.y
    const x = Math.min(SIZE-rx, Math.max(rx, p.x)), y = Math.min(SIZE-ry, Math.max(ry, labelY))
    if (Math.abs(x-p.x) > 20 || occupied.some(([a,b,w,h]) => Math.abs(a-x)<w+rx && Math.abs(b-y)<h+ry)) continue
    occupied.push([x,y,rx,marker ? ry+7 : ry])
    seen.add(text)
    if (marker) {
      if (kind === 'poi') poiCount++
      ctx.beginPath()
      ctx.arc(p.x, p.y, 2.7, 0, 2*Math.PI)
      ctx.stroke()
      ctx.fillStyle = '#074d3f'
      ctx.fill()
    }
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(p.angle)
    ctx.fillStyle = kind === 'water' ? '#286d9b' : overlay ? '#063c32' : kind === 'place' ? '#293944' : kind === 'peak' ? '#3e6951' : '#57514d'
    ctx.strokeText(text,0,0)
    ctx.fillText(text,0,0)
    ctx.restore()
  }
}

class WorldStreets extends GridLayer {
  private retired = new WeakSet<HTMLElement>()
  private overlay: boolean
  constructor(overlay: boolean) {
    super({tileSize: SIZE, minZoom: overlay ? 14 : 0, maxZoom: 21, zIndex: overlay ? 2 : 1,
      keepBuffer: 1, updateWhenIdle: true, updateWhenZooming: false})
    this.overlay = overlay
    this.on('tileunload', event => this.retired.add(event.tile))
  }
  override createTile(coords: Coords, done: DoneCallback) {
    const tile = document.createElement('canvas')
    tile.width = tile.height = SIZE
    const z = Math.min(coords.z, 14), scale = 2 ** (coords.z - z)
    const x = Math.floor(coords.x / scale), y = Math.floor(coords.y / scale)
    getDrawing(z, x, y).then(data => {
      if (!this.retired.has(tile)) paint(tile, data, coords, scale, this.overlay)
    }).then(() => {
      if (!this.retired.has(tile)) done(undefined, tile)
    }, error => {
      if (!this.retired.has(tile)) done(error, tile)
    })
    return tile
  }
}

export function worldLayer(overlay = false): GridLayer {
  return new WorldStreets(overlay)
}

/** Transparent vector details for the 2× terrain overview. span is in ground metres. */
export async function worldOverview(lat: number, lon: number, width: number, height: number,
  span: number): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * 2)
  canvas.height = Math.round(height * 2)
  const ctx = canvas.getContext('2d')!
  ctx.scale(2, 2)
  const ox = width * .59, oy = height * .615, phi = lat * Math.PI / 180
  const world = 2 * Math.PI * 6378137 * Math.cos(phi) * width / span
  if (!Number.isFinite(world) || world <= 0 || !height || !Number.isFinite(lon) || Math.abs(lat)>85.05113) return canvas
  // Select detail independently of projection scale, so the span stays exact.
  const z = Math.min(14, Math.max(0, Math.round(Math.log2(world / Math.max(SIZE, width * .78, height)))))
  const n = 2 ** z, side = world / n, scale = side / SIZE
  const x0 = (.5 + lon / 360) * n - ox / side
  const y0 = (.5 - Math.asinh(Math.tan(phi)) / (2 * Math.PI)) * n - oy / side
  const tiles: Promise<{drawing: Drawing; x: number; y: number}>[] = []
  for (let row = Math.max(0, Math.floor(y0)); row < Math.min(n, y0 + height / side); row++) {
    for (let col = Math.floor(x0); col < x0 + width / side; col++) {
      const x = (col-x0) * side, y = (row-y0) * side
      tiles.push(getDrawing(z, (col % n + n) % n, row).then(drawing => ({ drawing, x, y })))
    }
  }

  const labels: {label: Label; x: number; y: number}[] = []
  const snap = (v: number) => Math.round(v * 2) / 2
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const {drawing, x, y} of await Promise.all(tiles)) {
    // The PBF geometry extends beyond each edge. Clip to whole backing pixels
    // before transforming the paths to avoid doubled lines and hairline gaps.
    ctx.save()
    ctx.beginPath()
    ctx.rect(snap(x), snap(y), snap(x+side)-snap(x), snap(y+side)-snap(y))
    ctx.clip()
    ctx.translate(x,y)
    ctx.scale(scale,scale)
    const water = drawing.paths.get('water')
    if (water) { ctx.fillStyle = '#244a66'; ctx.fill(water) }
    for (const [name, colour, weight] of [
      ['stream','#316486',.75], ['river','#295878',1.8],
      ['street','#63727e',.65], ['main','#798591',1.05], ['major','#929da6',1.45],
      ['trail','#9ebd9e',.85],
    ] as const) {
      const path = drawing.paths.get(name)
      if (!path) continue
      if (name === 'trail') ctx.setLineDash([2/scale,2/scale])
      ctx.strokeStyle = colour
      ctx.lineWidth = weight / scale
      ctx.stroke(path)
    }
    ctx.restore()
    for (const label of drawing.labels) {
      if (label.kind === 'number' || (label.kind === 'poi' && label.overlayRank > 1)) continue
      if (label.kind === 'road' && (label.priority > 28 || label.text.length > 14)) continue
      const point = label.line[Math.floor(label.line.length / 2)]
      const px = x + point.x * scale, py = y + point.y * scale
      if (px > 0 && px < width && py > 9 && py < height-9) labels.push({label, x:px, y:py})
    }
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.strokeStyle = '#15212aed'
  ctx.lineWidth = 3
  const names = new Set<string>(), occupied = [[width-21,21,19]]
  let streetCount = 0
  for (const {label, x, y} of labels.sort((a,b) => a.label.priority - b.label.priority)) {
    const road = label.kind === 'road'
    if (names.has(label.text) || (road && streetCount >= 2)) continue
    ctx.font = '550 ' + (road ? 10 : 11) + 'px system-ui, "Microsoft JhengHei", sans-serif'
    const half = ctx.measureText(label.text).width / 2 + 5
    if (Math.abs(x-ox)<half+13 && Math.abs(y-oy)<17) continue
    if (x < half || x > width-half || occupied.some(([a,b,w]) => Math.abs(a-x) < w+half && Math.abs(b-y) < 22)) continue
    if (road) streetCount++
    ctx.fillStyle = road ? '#c5ced7' : label.kind === 'water' ? '#b0d9ee' : label.kind === 'peak' ? '#c6dfbf' : '#e3e8ed'
    ctx.strokeText(label.text,x,y)
    ctx.fillText(label.text,x,y)
    names.add(label.text)
    occupied.push([x,y,half])
    if (names.size >= Math.max(3, Math.round(width * height / 7000))) break
  }
  return canvas
}
