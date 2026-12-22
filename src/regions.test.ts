import Pbf from 'pbf'
import {afterEach, expect, it, vi} from 'vitest'

vi.mock('leaflet',()=>({GridLayer:class {}}))

const root='https://tiles.openfreemap.org/planet'
const metadata=()=>Response.json({tiles:[root+'/test/{z}/{x}/{y}.pbf']})
const center=180/16384
const square=[9,4000,4000,26,400,0,0,400,399,0,15]
function tile(height=173,minHeight=92,hidden=0){
  const pbf=new Pbf()
  function add(id:string,type:number,attributes:Record<string,string|number>,geometry:number[]){
    pbf.writeMessage(3,(_,l)=>{
      l.writeVarintField(15,2)
      l.writeStringField(1,id)
      l.writeVarintField(5,4096)
      const tags:number[]=[]
      Object.entries(attributes).forEach(([key,value],i)=>{
        l.writeStringField(3,key)
        l.writeMessage(4,(_,v)=>{
          if(typeof value==='number')v.writeVarintField(5,value)
          else v.writeStringField(1,value)
        },null)
        tags.push(i,i)
      })
      l.writeMessage(2,(_,f)=>{
        f.writePackedVarint(2,tags)
        f.writeVarintField(3,type)
        f.writePackedVarint(4,geometry)
      },null)
    },null)
  }
  add('building',3,{render_height:height,render_min_height:minHeight,hide_3d:hidden},square)
  add('poi',1,{class:'monument','name:zh-Hant':'測試塔',name:'Tower'},[9,4096,4096])
  add('mountain_peak',1,{class:'peak',name:'Summit',ele:2400},[9,6200,6200])
  add('landcover',3,{class:'wood'},square)
  add('water',3,{class:'river'},[9,19,19,26,8232,0,0,8232,8231,0,15])
  add('transportation',2,{class:'secondary'},[9,19,4100,10,8232,0])
  return pbf.finish().slice()
}

afterEach(()=>{vi.unstubAllGlobals();vi.resetModules()})

it('decodes heights, names, ground layers and crops buffered geometry to tile boundaries',async()=>{
  const get=vi.fn(async(url:string)=>url===root?metadata():url.endsWith('/14/8192/8192.pbf')?
    new Response(tile()):new Response('',{status:404}))
  vi.stubGlobal('fetch',get)
  const {loadRegion}=await import('./regions')
  const scene=await loadRegion(-center,center,new AbortController().signal)
  expect(scene.loaded).toBe(1)
  expect(scene.total).toBe(25)
  expect(scene.buildings).toHaveLength(1)
  expect(scene.buildings[0].properties).toMatchObject({height:173,minHeight:92})
  expect(scene.cover[0].properties.kind).toBe('wood')
  expect(scene.water[0].properties.kind).toBe('river')
  expect(scene.water[0].geometry.coordinates[0][0]).toEqual(scene.water[0].geometry.coordinates[0].at(-1))
  expect(scene.roads[0].geometry.coordinates.map(p=>p[0])).toEqual([0,center*2])
  expect(scene.landmarks).toContainEqual(expect.objectContaining({name:'測試塔',height:173,lon:center}))
  expect(scene.landmarks).toContainEqual(expect.objectContaining({name:'Summit',elevation:2400,kind:'mountain'}))
})

it('wraps requests around the dateline and lets cached far tiles fill failed near requests',async()=>{
  const get=vi.fn(async(url:string)=>url===root?metadata():url.includes('/test/11/')?
    new Response(tile()):new Response('',{status:503}))
  vi.stubGlobal('fetch',get)
  const {loadRegion}=await import('./regions')
  const load=()=>loadRegion(0,179.999,new AbortController().signal)
  const scene=await load()
  expect(scene.loaded).toBe(9)
  expect(scene.water.length).toBeGreaterThan(0)
  expect(scene.buildings).toHaveLength(0)
  expect(get.mock.calls.some(([u])=>u.includes('/14/0/'))).toBe(true)
  expect(get.mock.calls.some(([u])=>u.includes('/14/16383/'))).toBe(true)
  expect(scene.water.every(f=>f.geometry.coordinates.flat().every(([x])=>Math.abs(x)<=180))).toBe(true)
  await load()
  expect(get.mock.calls.filter(([u])=>u.includes('/test/11/'))).toHaveLength(9)
})

it('does not layer the far water mask over successful near tiles',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>url===root?metadata():new Response(tile())))
  const {loadRegion}=await import('./regions')
  const scene=await loadRegion(-center,center,new AbortController().signal)
  expect(scene.loaded).toEqual(scene.total)
  const underCamera=scene.water.filter(({geometry:{coordinates:[ring]}})=>{
    const x=ring.map(([x])=>x),y=ring.map(([,y])=>y)
    return Math.min(...x)<center && Math.max(...x)>center && Math.min(...y)<-center && Math.max(...y)>-center
  })
  expect(underCamera).toHaveLength(1)
})

it('cancels obsolete tile reads without cancelling concurrent map users',async()=>{
  const controller=new AbortController()
  const get=vi.fn(async(url:string)=>url===root?metadata():new Response(tile()))
  vi.stubGlobal('fetch',get)
  const {worldBytes}=await import('./world')
  const cancelled=worldBytes(14,1,2,controller.signal)
  const map=worldBytes(14,1,2)
  controller.abort()
  await expect(cancelled).rejects.toMatchObject({name:'AbortError'})
  await expect(map).resolves.toBeInstanceOf(ArrayBuffer)
  const {loadRegion}=await import('./regions')
  await expect(loadRegion(0,0,controller.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(get).toHaveBeenCalledTimes(2)
})

it('distinguishes a default height from measured segments and removes hidden outlines',async()=>{
  const get=vi.fn(async(url:string)=>url===root?metadata():
    url.endsWith('/14/8192/8192.pbf')?new Response(tile(5,0)):
    url.endsWith('/14/8192/8193.pbf')?new Response(tile(200,0,1)):
    new Response('',{status:404}))
  vi.stubGlobal('fetch',get)
  const {loadRegion}=await import('./regions')
  const scene=await loadRegion(-center,center,new AbortController().signal)
  expect(scene.loaded).toBe(2)
  expect(scene.buildings).toHaveLength(1)
  expect(scene.buildings[0].properties).toMatchObject({height:null,minHeight:0})
})

it('propagates mid-flight cancellation through the worker queue',async()=>{
  const controller=new AbortController()
  const get=vi.fn(async(url:string,{signal}:{signal:AbortSignal})=>{
    if(url===root)return metadata()
    queueMicrotask(()=>controller.abort())
    return new Promise<Response>((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)))
  })
  vi.stubGlobal('fetch',get)
  const {loadRegion}=await import('./regions')
  await expect(loadRegion(51.5,-.1,controller.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(get.mock.calls.length).toBeLessThanOrEqual(5)
})
