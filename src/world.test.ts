import Pbf from 'pbf'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('leaflet', () => ({ GridLayer: class {
  options: unknown
  constructor(options: unknown) { this.options = options }
  on() {}
} }))

// Small valid Mapbox vector tile. The road traverses the entire top strip of
// the source tile, so neither endpoint is inside most z21 child tiles.
function fixture() {
  const tile = new Pbf()
  function add(id: string, kind: string, name: string, type: number, geometry: number[]) {
    tile.writeMessage(3, (_, layer) => {
      layer.writeVarintField(15, 2)
      layer.writeStringField(1, id)
      layer.writeVarintField(5, 4096)
      layer.writeStringField(3, 'class')
      layer.writeStringField(3, 'name')
      for (const value of [kind, name]) layer.writeMessage(4, (v, dest) => dest.writeStringField(1,v), value)
      layer.writeMessage(2, (_, feature) => {
        feature.writePackedVarint(2, [0,0,1,1])
        feature.writeVarintField(3, type)
        feature.writePackedVarint(4, geometry)
      }, null)
      if (id === 'transportation') {
        layer.writeMessage(4, (_, dest) => dest.writeStringField(1, 'path'), null)
        layer.writeMessage(2, (_, feature) => {
          feature.writePackedVarint(2, [0,2])
          feature.writeVarintField(3, 2)
          feature.writePackedVarint(4, [9,0,1000,10,8192,0])
        }, null)
      }
    }, null)
  }
  const road = [9,0,32,10,8192,0]
  add('transportation','primary','',2,road)
  add('transportation_name','primary','Station Road',2,road)
  add('place','city','富士市',1,[9,4096,4096])
  add('poi','viewpoint','觀景台',1,[9,2048,2400])
  add('mountain_peak','peak','富士山',1,[9,2048,6304])
  add('water','lake','',3,[9,0,0,18,200,0,0,200,15])
  add('building','','',3,[9,4096,4096,18,200,0,0,200,15])
  return tile.finish().slice()
}

const planet = 'https://tiles.openfreemap.org/planet'
const metadata = () => Response.json({tiles: [planet + '/release/{z}/{x}/{y}.pbf']})

async function setup() {
  const fetchTile = vi.fn(async (url: string) => url === planet ? metadata() : new Response(fixture()))
  vi.stubGlobal('fetch', fetchTile)
  vi.stubGlobal('Path2D', class { moveTo() {}; lineTo() {}; closePath() {} })
  const canvas = () => {
    const context = {
      fillRect: vi.fn(), save() {}, restore() {}, rotate() {}, setLineDash: vi.fn(),
      beginPath() {}, arc: vi.fn(),
      measureText: () => ({width: 65}), strokeText() {},
      translate: vi.fn(), scale: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillText: vi.fn(),
    }
    return { getContext: () => context }
  }
  vi.stubGlobal('document', {createElement: canvas})
  const {worldLayer} = await import('./world')
  // Leaflet normally calls the protected createTile and emits tileerror on done(error).
  const layers = [worldLayer(), worldLayer(true)] as unknown as {
    options: {minZoom: number; maxZoom: number; zIndex: number}
    createTile(coords: {z:number; x:number; y:number}, done: (error?: Error) => void): ReturnType<typeof canvas>
  }[]
  const request = (z: number, x: number, y: number, overlay = false) =>
    new Promise<ReturnType<typeof canvas>>((resolve, reject) => {
      const tile = layers[Number(overlay)].createTile({z,x,y}, error => error ? reject(error) : resolve(tile))
    })
  return {fetchTile, request, layers}
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('draws a transparent overlay with dashed paths, landmark markers and road labels over imagery', async () => {
  const {fetchTile, request, layers} = await setup()
  expect(layers[1].options).toMatchObject({minZoom:14, maxZoom:21, zIndex:2})
  const [street, overlay] = await Promise.all([request(14,4,5), request(14,4,5,true)])
  const ctx = overlay.getContext()
  expect(fetchTile).toHaveBeenCalledTimes(2)
  expect(street.getContext().fillRect).toHaveBeenCalledOnce()
  expect(ctx.fillRect).not.toHaveBeenCalled()
  expect(ctx.fill.mock.calls.every(args => args.length === 0)).toBe(true)
  expect(ctx.setLineDash).toHaveBeenCalledWith([5,4])
  expect(ctx.arc).toHaveBeenCalledTimes(2)
  expect(ctx.fillText).toHaveBeenCalledWith('觀景台',0,0)
  expect(ctx.fillText).toHaveBeenCalledWith('富士山',0,0)
  const detail = await request(21, 128*4+2, 128*5, true)
  expect(detail.getContext().fillText).toHaveBeenCalledWith('Station Road',0,0)
  expect(detail.getContext().fillRect).not.toHaveBeenCalled()
  expect(fetchTile).toHaveBeenCalledTimes(2)
})

it('shares an in-flight z14 tile at z21, crops adjacent children separately and clips their road labels', async () => {
  const {fetchTile, request} = await setup()
  const children = await Promise.all([2,3].map(col => request(21, 128*4+col, 128*5)))
  const parent = await request(14, 4, 5)
  expect(fetchTile.mock.calls.map(([url]) => url)).toEqual([planet, planet+'/release/14/4/5.pbf'])
  children.forEach((tile,index) => {
    const ctx = tile.getContext()
    expect(ctx.translate.mock.calls[0][0]).toBe(-256 * (2+index))
    expect(ctx.scale).toHaveBeenCalledWith(128,128)
    expect(ctx.fillText).toHaveBeenCalledWith('Station Road',0,0)
    expect(ctx.stroke).toHaveBeenCalled()
    expect(ctx.fill).toHaveBeenCalledTimes(1) // The building is outside this child.
  })
  expect(parent.getContext().fill).toHaveBeenCalledTimes(2)
  expect(parent.getContext().fillText).toHaveBeenCalledWith('富士市',0,0)
})

it('reports metadata and PBF errors to Leaflet, and allows a retry without caching failures', async () => {
  const {fetchTile, request} = await setup()
  fetchTile.mockResolvedValueOnce(new Response('', {status: 503}))
  await expect(request(10, 145, 223)).rejects.toThrow('503')
  fetchTile.mockResolvedValueOnce(metadata()).mockResolvedValueOnce(new Response('', {status: 502}))
  await expect(request(10, 145, 223)).rejects.toThrow('502')
  await expect(request(10, 145, 223)).resolves.toBeDefined()
  expect(fetchTile.mock.calls.at(-1)?.[0]).toBe(planet+'/release/10/145/223.pbf')
  expect(fetchTile).toHaveBeenCalledTimes(4)
})
