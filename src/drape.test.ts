import {afterEach,expect,it,vi} from 'vitest'
import {loadDrape} from './drape'
import {local} from './model'

function fixture(request:(url:string)=>number=()=>200){
  const images=vi.fn()
  const urls:string[]=[]
  vi.stubGlobal('navigator',{onLine:true})
  vi.stubGlobal('document',{createElement:()=>({getContext:()=>({drawImage:images})})})
  vi.stubGlobal('fetch',async(url:string)=>{
    urls.push(url)
    return new Response(null,{status:request(url)})
  })
  vi.stubGlobal('createImageBitmap',async()=>({width:256,height:256,close:()=>{}}))
  return {images,urls}
}
afterEach(()=>vi.unstubAllGlobals())

it('places the north-west and south-east corners in local east/south metres',async()=>{
  const {images,urls}=fixture()
  const lat=25.0274,lon=121.576
  const drape=await loadDrape(lat,lon,new AbortController().signal)
  expect(drape?.source).toBe('TW')
  expect(urls[0]).toMatch(/PHOTO2.*\/15\/14029\/27450$/)
  expect(urls).toHaveLength(25)
  expect(images).toHaveBeenNthCalledWith(1,expect.anything(),512,512)
  const [x,z,w,h]=drape!.rect
  const p=local(lat,lon),n=2**15
  expect(p.lon(x)).toBeCloseTo(27448/n*360-180,8)
  expect(p.lon(x+w)).toBeCloseTo(27453/n*360-180,8)
  expect(p.lat(z)).toBeCloseTo(Math.atan(Math.sinh(Math.PI*(1-2*14027/n)))*180/Math.PI,8)
  expect(p.lat(z+h)).toBeCloseTo(Math.atan(Math.sinh(Math.PI*(1-2*14032/n)))*180/Math.PI,8)
})

it('switches to global imagery after a single failed regional tile',async()=>{
  const {urls}=fixture(url=>url.includes('nlsc.gov.tw')?403:200)
  const drape=await loadDrape(25.03,121.57,new AbortController().signal)
  expect(drape?.source).toBe('satellite')
  expect(drape!.rect[2]).toBeGreaterThan(10000)
  expect(urls).toHaveLength(17)
  expect(urls.slice(1).every(url=>url.startsWith('https://tiles.maps.eox.at/'))).toBe(true)
})

it('wraps tile indices but keeps the observer inside a continuous local rectangle',async()=>{
  const {urls}=fixture()
  const drape=await loadDrape(0,179.99999,new AbortController().signal)
  const [x,,w]=drape!.rect
  expect(x).toBeLessThan(0)
  expect(x+w).toBeGreaterThan(0)
  expect(urls.some(url=>url.endsWith('/0.jpg'))).toBe(true)
  expect(urls.some(url=>url.endsWith('/8191.jpg'))).toBe(true)
})

it('retains local detail in Switzerland and clips a polar satellite window to Web Mercator',async()=>{
  const {urls}=fixture()
  const swiss=await loadDrape(46.0185,7.747,new AbortController().signal)
  expect(swiss?.source).toBe('CH')
  expect(swiss!.rect[2]).toBeGreaterThan(3000)
  expect(swiss!.rect[2]).toBeLessThan(6000)
  const polar=await loadDrape(85.05,0,new AbortController().signal)
  const [,,w,h]=polar!.rect
  expect(w).toBeGreaterThan(10000)
  expect(h).toBeGreaterThan(10000)
  expect(polar!.rect[1]).toBeLessThanOrEqual(0)
  expect(urls.some(url=>url.includes('/-'))).toBe(false)
})

it('leaves a missing peripheral tile transparent without discarding the region',async()=>{
  const {images}=fixture(url=>url.endsWith('/14029/27451')?404:200)
  const drape=await loadDrape(25.0274,121.576,new AbortController().signal)
  expect(drape?.source).toBe('TW')
  expect(images).toHaveBeenCalledTimes(24)
})

it('stops when both providers are unavailable and does not retry cancelled requests',async()=>{
  const {urls}=fixture(()=>404)
  expect(await loadDrape(25.03,121.57,new AbortController().signal)).toBeNull()
  expect(urls).toHaveLength(2)
  const controller=new AbortController()
  const {urls:cancelled}=fixture(()=>{controller.abort();return 200})
  await expect(loadDrape(25.03,121.57,controller.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(cancelled).toHaveLength(1)
})
