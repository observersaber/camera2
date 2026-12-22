import { afterEach, expect, it, vi } from 'vitest'
import { elevation, elevationGrid, elevationSnapshot, hasElevation, loadElevation, refineElevation } from './elevation'

// Simulate only browser PNG decoding and transport. Exercise the actual Mercator
// projection, seam interpolation, height decoding, coverage and request handling.
function mockTiles(colour: (url: string) => number[] | null) {
  const fetchTile = vi.fn(async (url: string) => {
    const rgba = colour(url)
    const width = url.endsWith('.webp') ? 512 : 256
    return {
      ok: Boolean(rgba), blob: async () => ({rgba, width}),
      json: async () => ({items:[{min_lon: 135, max_lon: 145, min_lat: 30, max_lat: 37, max_zoom: 16}]}),
    }
  })
  vi.stubGlobal('fetch', fetchTile)
  vi.stubGlobal('createImageBitmap', async ({rgba,width}: {rgba: number[]; width: number}) => ({
    width, height: width, rgba, close() {},
  }))
  vi.stubGlobal('document', {
    createElement() {
      let data: Uint8ClampedArray
      return {
        getContext: () => ({
          drawImage(bitmap: { rgba: number[]; width: number }) {
            data = new Uint8ClampedArray(bitmap.width ** 2 * 4)
            const colour = new Uint32Array(Uint8Array.from(bitmap.rgba).buffer)[0]
            new Uint32Array(data.buffer).fill(colour)
          },
          getImageData: () => ({ data }),
        }),
      }
    },
  })
  return fetchTile
}

afterEach(async () => {
  vi.unstubAllGlobals()
  await loadElevation(0, 90)
})

it('uses only bundled tiles for every preset and reuses decoded data when switching back', async () => {
  const requests = mockTiles(() => [128, 47, 64, 255])
  const onProgress = vi.fn()
  const result = await loadElevation(121.58, 25.01, { onProgress })
  expect(result.coverage).toBe('full')
  expect(onProgress).toHaveBeenLastCalledWith(result.total, result.total)
  expect(elevation(121.56447, 25.03361)).toBe(47.25)
  await loadElevation(121.52, 25.05)
  await loadElevation(121.4104, 25.1822)
  expect(requests).toHaveBeenCalledTimes(result.total)
  await loadElevation(138.74653, 35.52346)
  expect(hasElevation(138.727, 35.3606)).toBe(true)
  await loadElevation(7.747, 46.0185)
  expect(hasElevation(7.6586, 45.9764)).toBe(true)
  expect(requests.mock.calls.every(([url]) => url.startsWith('./terrain/'))).toBe(true)
  const count = requests.mock.calls.length
  await loadElevation(121.58, 25.01)
  expect(requests).toHaveBeenCalledTimes(count)
  expect(elevation(121.56447, 25.03361)).toBe(47.25)
  expect(hasElevation(0, 0)).toBe(false)
})

it('interpolates metres across the date line and across the red channel boundary', async () => {
  mockTiles(url => url.includes('/12/4095/') ? [128, 255, 64, 255] : [129, 0, 192, 255])
  await loadElevation(-180, 0)
  expect(elevation(179.999, 0)).toBe(255.25)
  expect(elevation(-179.999, 0)).toBe(256.75)
  expect(elevation(180, 0)).toBe(256)
  expect(elevation(-180, 0)).toBe(256)
})

it('restores refined tiles and the matching base for a return visit without fetching',async()=>{
  const requests=mockTiles(url=>url.endsWith('.webp')?[128,100,0,255]:[128,28,0,255])
  await loadElevation(-32,10)
  expect(elevationSnapshot()).toBeUndefined()
  await refineElevation(10,-32,new AbortController().signal)
  const restore=elevationSnapshot()!
  await loadElevation(85,2)
  expect(hasElevation(-32,10)).toBe(false)
  const n=requests.mock.calls.length
  restore()
  expect(elevation(-32,10)).toBe(100)
  expect(hasElevation(85,2)).toBe(false)
  await loadElevation(-32,10)
  expect(elevation(-32,10)).toBe(28)
  expect(requests.mock.calls.length).toBe(n)
})

it('projects mesh rows and columns like point queries across seams, holes and feathered edges', async () => {
  mockTiles(url => {
    if (url.includes('/12/4095/2048')) return null
    if (url.includes('/12/4095/')) return [128, 95, 128, 255]
    if (url.includes('/12/')) return [128, 22, 64, 255]
    return [127, 255, 128, 255]
  })
  await loadElevation(-180, 0)
  const lon = [179.91,179.913,179.915,179.9999,-180,-179.9999,-179.83,0,NaN]
  const lat = [0.6,0.087,0.085,0.0001,0,-0.04,-0.17,-0.19,-86,Infinity]
  const grid = elevationGrid(lon, lat)
  for (let i = 0; i < lon.length; i++) for (let j = 0; j < lat.length; j++) {
    expect(grid(i,j)).toBe(elevation(lon[i],lat[j]))
  }
  expect(grid(1,1)).toBeGreaterThan(-0.5)
  expect(grid(1,1)).toBeLessThan(95.5)
})

it('falls back to a coarser layer, preserves negative heights, and distinguishes missing data', async () => {
  mockTiles(url => url.includes('/12/') ? null : [127, 255, 128, 255])
  expect((await loadElevation(0, 0)).coverage).toBe('partial')
  expect(elevation(0, 0)).toBe(-0.5)
  expect(hasElevation(0, 0)).toBe(true)
  mockTiles(() => null)
  expect((await loadElevation(0, 0)).coverage).toBe('none')
  expect(elevation(0, 0)).toBe(0)
  expect(hasElevation(0, 0)).toBe(false)
})

it('publishes only the latest completed request and rejects aborted requests', async () => {
  mockTiles(() => [128, 0, 0, 255])
  await loadElevation(0, 0)
  const old = loadElevation(90, 0)
  expect(hasElevation(0, 0)).toBe(true)
  const current = loadElevation(100, 0)
  await expect(old).rejects.toMatchObject({ name: 'AbortError' })
  await current
  expect(hasElevation(100, 0)).toBe(true)
  expect(hasElevation(90, 0)).toBe(false)
  await expect(loadElevation(0, 0, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
})

it('skips requests for polar or invalid camera positions', async () => {
  const requests = mockTiles(() => null)
  expect(await loadElevation(-10, -86)).toEqual({ coverage: 'none', total: 0, loaded: 0 })
  expect((await loadElevation(6, NaN)).coverage).toBe('none')
  expect(requests).not.toHaveBeenCalled()
})

it('keeps elevation available at both Web Mercator latitude limits', async () => {
  mockTiles(() => [128, 10, 0, 255])
  for (const latitude of [85.0511287798066, -85.0511287798066]) {
    await loadElevation(0, latitude)
    expect(elevation(0, latitude)).toBe(10)
    expect(elevationGrid([0],[latitude])(0,0)).toBe(10)
  }
})

it('uses a 512px regional DEM first, then worldwide and bundled terrain with increasing distance', async () => {
  const requests = mockTiles(url => {
    if (!url.endsWith('.webp')) return [128, 2, 0, 255]
    return url.includes('/14/') ? [128, 21, 128, 255] : [128, 17, 0, 255]
  })
  await loadElevation(138.74653, 35.52346)
  const far = elevation(138.727, 35.3606)
  const signal = new AbortController().signal
  expect(await refineElevation(35.52346, 138.74653, signal)).toBe('Mapterhorn')
  expect(elevation(138.74653, 35.52346)).toBe(21.5)
  expect(elevation(138.74653, 35.47)).toBe(17)
  expect(elevation(138.727, 35.3606)).toBe(far)
  const sample = elevationGrid([138.74653,138.727],[35.52346,35.47,35.3606])
  expect([sample(0,0),sample(0,1),sample(1,2)]).toEqual([21.5,17,far])
  expect(requests.mock.calls.filter(([url]) => url.endsWith('.webp'))).toHaveLength(13)
})

it('drops refinement while reusing a cached base and ignores cancelled or superseded responses', async () => {
  mockTiles(url => url.endsWith('.webp') ? [128, 105, 0, 255] : [128, 8, 0, 255])
  await loadElevation(121.58, 25.01)
  const before = elevation(121.58, 25.01)
  const controller = new AbortController()
  expect(await refineElevation(25.01, 121.58, controller.signal)).toBe('Mapterhorn')
  expect(elevation(121.58, 25.01)).toBe(105)
  await loadElevation(121.581, 25.01)
  expect(elevation(121.58, 25.01)).toBe(before)
  const pending = refineElevation(25.01, 121.581, controller.signal)
  controller.abort()
  expect(await pending).toBeNull()
  const stale = refineElevation(25.01, 121.581, new AbortController().signal)
  await loadElevation(121.582, 25.01)
  expect(await stale).toBeNull()
  expect(elevation(121.58, 25.01)).toBe(before)
})

it('keeps the active view when the optional source is unavailable or its centre is nodata', async () => {
  mockTiles(url => url.endsWith('.webp') ? null : [128, 83, 0, 255])
  await loadElevation(121.58, 25.01)
  const before = elevation(121.58, 25.01)
  const signal = new AbortController().signal
  expect(await refineElevation(25.01, 121.58, signal)).toBeNull()
  mockTiles(() => [0,0,0,255])
  expect(await refineElevation(25.01, 121.58, signal)).toBeNull()
  expect(elevation(121.58, 25.01)).toBe(before)
})
