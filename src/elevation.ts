import {embeddedBytes,source} from './assets'
/** Bounds of the bundled Mapzen Terrarium tiles. See public/terrain/attribution.html. */
export const bundledRegions = [
  [ // Taipei Basin
    { zoom: 12, x: 3427, y: 1750, width: 7, height: 6 },
    { zoom: 10, x: 856, y: 437, width: 4, height: 3 },
    { zoom: 8, x: 213, y: 108, width: 3, height: 3 },
  ],
  [ // Lake Kawaguchi to the summit of Mount Fuji
    { zoom: 12, x: 3625, y: 1614, width: 3, height: 5 },
    { zoom: 10, x: 905, y: 402, width: 3, height: 4 },
    { zoom: 8, x: 226, y: 100, width: 2, height: 2 },
  ],
  [ // Zermatt to the summit of the Matterhorn
    { zoom: 12, x: 2134, y: 1455, width: 4, height: 3 },
    { zoom: 10, x: 533, y: 363, width: 2, height: 3 },
    { zoom: 8, x: 133, y: 90, width: 1, height: 2 },
  ],
] as const

export const terrainOrigin = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium'

type Bounds = { zoom: number; x: number; y: number; width: number; height: number }
type Layer = Bounds & { data: Float32Array; tileSize?: number }
export type ElevationStatus = { coverage: 'full' | 'partial' | 'none'; loaded: number; total: number }
export type ElevationOptions = {
  signal?: AbortSignal
  onProgress?: (loaded: number, total: number) => void
}

const size = 256
const maxLatitude = 85.0511287798066
let layers: Layer[] = []
let base: { lon: number; lat: number; layers: Layer[] } | undefined
let refining: AbortController | undefined
let cachedRegion = ''
let pending: AbortController | undefined
// Only the three predefined regions persist after moving elsewhere (~29 MiB at most).
const presetCache = new Map<readonly Bounds[], Layer[]>()

const mercatorY = (lat: number) =>
  0.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI)

function contains(bounds: Bounds, x: number, y: number) {
  return x >= bounds.x && x < bounds.x + bounds.width &&
    y >= bounds.y && y < bounds.y + bounds.height
}

function region(lon: number, lat: number): readonly Bounds[] {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > maxLatitude) return []
  const u = lon / 360 + 0.5 - Math.floor(lon / 360 + 0.5)
  const v = mercatorY(lat)
  const local = bundledRegions.find(r => contains(r[0], u * 4096, v * 4096))
  if (local) return local
  // Reduce zoom at high latitude to keep roughly the same ground coverage.
  const shift = Math.round(-Math.log2(Math.cos(lat * Math.PI / 180)))
  return [12, 10, 8].map(level => {
    const zoom = level - shift
    const n = 2 ** zoom
    const x = Math.floor(u * n) - 1
    const y = Math.max(0, Math.min(n - 3, Math.floor(v * n) - 1))
    return { zoom, x, y, width: 3, height: 3 }
  })
}

async function readTile(layer: Layer, i: number, j: number, signal: AbortSignal) {
  const { zoom, x, y, width, data, tileSize = size } = layer
  const n = 2 ** zoom
  const tx = (x + i + n) % n
  const ty = y + j
  const local = bundledRegions.some(r => r.some(b => b.zoom === zoom && contains(b, tx, ty)))
  const url = tileSize === 512 ? `https://tiles.mapterhorn.com/${zoom}/${tx}/${ty}.webp`
    : local ? `./terrain/${zoom}-${tx}-${ty}.png` : `${terrainOrigin}/${zoom}/${tx}/${ty}.png`
  const src=source(url)
  let blob:Blob
  if(src.startsWith('data:image/png;base64,')){
    blob=new Blob([embeddedBytes(src)],{type:'image/png'})
  }else{
    const response = await fetch(src, { signal })
    if (!response.ok) throw new Error(`Terrain HTTP ${response.status}`)
    blob=await response.blob()
  }
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' })
  try {
    signal.throwIfAborted()
    if (bitmap.width !== tileSize || bitmap.height !== tileSize) throw new Error('Unexpected terrain tile size')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = tileSize
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0)
    const pixels = ctx.getImageData(0, 0, tileSize, tileSize).data
    // Decode before interpolation. An 8-bit channel transition can span 256 m.
    for (let row = 0, p = 0; row < tileSize; row++) {
      let at = ((j * tileSize + row) * width + i) * tileSize
      for (let col = 0; col < tileSize; col++, p += 4, at++) {
        const metres = pixels[p] * 256 + pixels[p + 1] + pixels[p + 2] / 256 - 32768
        if (pixels[p + 3] && metres !== -32768) data[at] = metres
      }
    }
  } finally {
    bitmap.close()
  }
}

/** Fetch a new view atomically. A newer request cancels any outstanding request. */
export async function loadElevation(
  lon: number, lat: number, options: ElevationOptions = {},
): Promise<ElevationStatus> {
  options.signal?.throwIfAborted()
  pending?.abort()
  refining?.abort()
  const bounds = region(lon, lat)
  const key = JSON.stringify(bounds)
  const total = bounds.reduce((sum, b) => sum + b.width * b.height, 0)
  const cached = presetCache.get(bounds) ?? (key === cachedRegion ? base?.layers : undefined)
  if (cached) {
    pending = undefined
    base = { lon, lat, layers: cached }
    layers = cached
    cachedRegion = key
    options.onProgress?.(total, total)
    return { coverage: 'full', loaded: total, total }
  }
  pending = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, pending.signal]) : pending.signal
  const deadline = AbortSignal.timeout(12000)
  const requestSignal = AbortSignal.any([signal, deadline])
  const next = bounds.map(b => ({
    ...b, data: new Float32Array(b.width * b.height * size * size).fill(NaN),
  }))
  const jobs: (() => Promise<void>)[] = []
  for (const layer of next) {
    for (let i = 0; i < layer.width; i++) {
      for (let j = 0; j < layer.height; j++) jobs.push(() => readTile(layer, i, j, requestSignal))
    }
  }
  let loaded = 0
  async function worker() {
    while (jobs.length && !requestSignal.aborted) {
      try {
        await jobs.shift()!()
      } catch {
        // A missing tile leaves NaN samples that can fall back to the next coarser layer.
        continue
      }
      loaded++
      options.onProgress?.(loaded, total)
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  signal.throwIfAborted()
  pending = undefined
  base = { lon, lat, layers: next }
  layers = next
  cachedRegion = total && loaded === total ? key : ''
  if (cachedRegion && bundledRegions.some(region => region === bounds)) presetCache.set(bounds, next)
  return { coverage: !loaded ? 'none' : loaded === total ? 'full' : 'partial', loaded, total }
}

// Mapterhorn provides global 512px Terrarium tiles through z12 and regional
// high-resolution DEMs beyond that. Archive bounds only indicate potential coverage.
// See https://mapterhorn.com/data-access/ and https://mapterhorn.com/attribution/.
type Archive = { min_lon: number; max_lon: number; min_lat: number; max_lat: number; max_zoom: number }
let archives: Archive[] | undefined
async function detailZoom(lon: number, lat: number, signal: AbortSignal) {
  // The MOI 20m DTM needs only z12 (~17m/pixel). Nearby offshore islands
  // with different source data are in the same archive as Taiwan.
  if (lat >= 21.6 && lat <= 25.4 && lon >= 119.2 && lon <= 122.1) return 12
  if (!archives) {
    const res = await fetch('https://download.mapterhorn.com/download_urls.json', {signal})
    if (!res.ok) return 12
    const {items} = await res.json()
    if (!Array.isArray(items) || signal.aborted) return 12
    archives = items
  }
  const archive = archives.find(a => a.max_zoom > 12 && lon >= a.min_lon && lon <= a.max_lon &&
    lat >= a.min_lat && lat <= a.max_lat)
  return Math.min(14, archive?.max_zoom ?? 12)
}

async function refinedLayer(lon: number, lat: number, zoom: number, side: number, signal: AbortSignal) {
  const n = 2 ** zoom, tileSize = 512
  const u = (lon / 360 + .5) * n, v = mercatorY(lat) * n
  const x = Math.floor(u - (side-1)/2), y = Math.max(0, Math.min(n-side, Math.floor(v - (side-1)/2)))
  const layer: Layer = {zoom, x, y, width:side, height:side, tileSize,
    data:new Float32Array((tileSize*side)**2).fill(NaN)}
  // At regional zooms probe only the centre first. Missing coverage is normal.
  const ci = Math.floor(u)-x, cj = Math.min(n-1, Math.max(0,Math.floor(v)))-y
  if (zoom > 12) await readTile(layer,ci,cj,signal)
  const jobs: Promise<void>[] = []
  for (let j=0; j<side; j++) for (let i=0; i<side; i++) {
    if (zoom > 12 && i === ci && j === cj) continue
    jobs.push(readTile(layer,i,j,signal))
  }
  await Promise.all(jobs)
  // Only publish complete mosaics. Missing neighbouring tiles would create cliffs.
  return Number.isFinite(sample(lon,lat,[layer])) ? layer : null
}

/** Optionally refine a completed view. Never mutate the bundled terrain cache. */
export async function refineElevation(lat: number, lon: number, signal: AbortSignal): Promise<string|null> {
  const view = base
  if (signal.aborted || pending || !view || view.lat !== lat || view.lon !== lon || !hasElevation(lon,lat)) return null
  refining?.abort()
  refining = new AbortController()
  const request = AbortSignal.any([signal, refining.signal, AbortSignal.timeout(11000)])
  const nearby = refinedLayer(lon,lat,12,3,request).catch(() => null)
  const high = (async () => {
    const max = await detailZoom(lon,lat,request)
    for (let zoom=max; zoom>12 && !request.aborted; zoom--) {
      const layer = await refinedLayer(lon,lat,zoom,2,request).catch(() => null)
      if (layer) return layer
    }
    return null
  })().catch(() => null)
  const refined = (await Promise.all([high, nearby])).filter((l): l is Layer => !!l)
  if (request.aborted || base !== view || !refined.length) return null
  layers = [...refined, ...view.layers]
  return 'Mapterhorn'
}

// Capture immutable, already decoded mosaics by reference. Restoring also resets
// the base-region key so later nearby moves cannot pick up another site's DEM.
export function elevationSnapshot(){
  if(!base||pending||layers===base.layers)return
  const saved=base,detail=layers,key=cachedRegion
  return ()=>{
    pending?.abort();refining?.abort()
    pending=refining=undefined
    base=saved;layers=detail;cachedRegion=key
  }
}

function pixelX(layer: Layer, u: number) {
  const n = 1 << layer.zoom, dx = u * n - layer.x
  return (dx - Math.round(dx / n) * n) * (layer.tileSize ?? size) - 0.5
}

function pixelY(layer: Layer, v: number) {
  const n = 1 << layer.zoom, side = layer.tileSize ?? size
  // At the Mercator latitude limit there is no pixel beyond the poleward edge.
  return Math.max(0, Math.min(n * side - 1, v * n * side - 0.5)) - layer.y * side
}

function interpolate(d: Float32Array, stride: number, height: number, px: number, py: number) {
  const x = Math.floor(px)
  const y = Math.min(height - 2, Math.floor(py))
  const i = y * stride + x
  const a = d[i] + (d[i + 1] - d[i]) * (px - x)
  const b = d[i + stride] + (d[i + stride + 1] - d[i + stride]) * (px - x)
  return a + (b - a) * (py - y)
}

// Point queries used for landmarks and sight lines.
function sample(lon: number, lat: number, candidates = layers) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > maxLatitude) return NaN
  const u = lon / 360 + 0.5
  const v = mercatorY(lat)
  let borderSample = NaN
  let weight = 0
  for (const layer of candidates) {
    const side = layer.tileSize ?? size
    const px = pixelX(layer, u), py = pixelY(layer, v)
    const stride = layer.width * side, height = layer.height * side
    if (px < 0 || py < 0 || px >= stride - 1 || py > height - 1) continue
    const h = interpolate(layer.data, stride, height, px, py)
    if (!Number.isFinite(h)) continue
    if (Number.isFinite(borderSample)) return h + weight * (borderSample - h)
    // Feather the outer edge of each resolution into the next to avoid abrupt steps.
    const edge = Math.min(px, py, stride - 1 - px, height - 1 - py)
    if (edge >= 12) return h
    borderSample = h
    weight = edge / 12
  }
  return borderSample
}

/** For a terrain mesh, project each column and row just once. Returned indices
 * address the supplied longitude and latitude arrays, respectively. */
export function elevationGrid(longitudes: number[], latitudes: number[]) {
  const snapshot = layers
  const rows = latitudes.map(lat => Math.abs(lat) <= maxLatitude ? mercatorY(lat) : NaN)
  const grids = snapshot.map(layer => {
    const side = layer.tileSize ?? size
    return {
      data: layer.data, stride: layer.width * side, height: layer.height * side,
      xs: longitudes.map(lon => pixelX(layer, lon / 360 + 0.5)),
      ys: rows.map(v => pixelY(layer, v)),
    }
  })
  return (i: number, j: number) => {
    for (let l = 0; l < grids.length; l++) {
      const { data, stride, height, xs, ys } = grids[l]
      const px = xs[i], py = ys[j]
      if (!(px >= 0 && py >= 0 && px < stride - 1 && py <= height - 1)) continue
      // Keep the cross-resolution blend in the point sampler.
      if (px < 12 || py < 12 || px > stride - 13 || py > height - 13)
        return sample(longitudes[i], latitudes[j], snapshot) || 0
      const h = interpolate(data, stride, height, px, py)
      if (Number.isFinite(h)) return h
    }
    return 0
  }
}

/** Metres above mean sea level, including negative values. Missing data defaults to zero. */
export function elevation(lon: number, lat: number): number {
  return sample(lon, lat) || 0
}

export function hasElevation(lon: number, lat: number): boolean {
  return Number.isFinite(sample(lon, lat))
}
