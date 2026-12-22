import {beforeEach,expect,it,vi} from 'vitest'
import {invalidateHudTerrain,overlay,targets} from './hud'
import {framing,initialShot,project} from './model'
import {getSun} from './astro'
import {elevation} from './elevation'
import type {Day} from './day'

vi.mock('./map',()=>({cssCanvas:(canvas:HTMLCanvasElement)=>canvas.getContext('2d')}))
vi.mock('./elevation',()=>({elevation:vi.fn(()=>0)}))
vi.mock('./astro',async importActual=>{
  const original=await importActual<typeof import('./astro')>()
  return {...original,getSun:vi.fn(original.getSun)}
})

beforeEach(()=>{
  invalidateHudTerrain()
  vi.mocked(elevation).mockReturnValue(0)
  vi.clearAllMocks()
})

it('reuses nearby landmark bearings on pan, resets after a terrain change and honours camera height',()=>{
  const shot=initialShot()
  const nearby=[{id:'point',name:'Point',lat:shot.lat+.01,lon:shot.lon,kind:'building' as const,height:10,elevation:0}]
  const first=targets(shot,100,nearby)
  shot.az+=10
  expect(targets(shot,100,nearby)).toBe(first)
  expect(elevation).toHaveBeenCalledTimes(1)
  vi.mocked(elevation).mockReturnValue(110)
  invalidateHudTerrain()
  const point=targets(shot,100,nearby).find(l=>l.id==='point')!
  expect(point.elevation).toBe(110)
  expect(point.alt).toBeGreaterThan(0)
  expect(targets(shot,130,nearby).find(l=>l.id==='point')!.alt).toBeLessThan(0)
  expect(targets(shot,130,[]).some(l=>l.id==='point')).toBe(false)
})

it('reprojects the same solar path on pan, invalidating terrain and astronomy independently',()=>{
  const shot={...initialShot(),marks:false,at:Date.parse('2026-05-21T10:10:00Z')}
  const sun=getSun(new Date(shot.at),shot.lat,shot.lon,170,true)
  shot.az=sun.az;shot.pitch=sun.alt
  const day:Day={start:shot.at-60000,end:shot.at+60000,path:[],rise:shot.at-30000,set:shot.at+30000}
  const fillText=vi.fn(),lineTo=vi.fn()
  const ctx=new Proxy({measureText:()=>({width:40}),fillText,lineTo},{get:(t,k)=>Reflect.get(t,k)??(()=>{})})
  const canvas={clientWidth:1045,clientHeight:587,getContext:()=>ctx} as unknown as HTMLCanvasElement
  const draw=(d=day,body=sun)=>overlay(canvas,shot,170,[body],d,[],()=>false)
  vi.mocked(getSun).mockClear()
  draw()
  const samples=vi.mocked(elevation).mock.calls.length
  expect(samples).toBeGreaterThan(0)
  const lines=lineTo.mock.calls.length
  shot.az+=1
  draw()
  expect(lineTo.mock.calls.length).toBeGreaterThan(lines)
  expect(getSun).toHaveBeenCalledTimes(2)
  expect(elevation).toHaveBeenCalledTimes(samples)
  invalidateHudTerrain()
  vi.mocked(elevation).mockReturnValue(900)
  draw()
  expect(fillText.mock.calls.some(([text])=>String(text).includes('地形遮擋'))).toBe(true)
  shot.land=false;fillText.mockClear()
  draw()
  expect(fillText.mock.calls.some(([text])=>String(text).includes('地形遮擋'))).toBe(false)
  expect(getSun).toHaveBeenCalledTimes(2)
  draw({...day},{...sun})
  expect(getSun).toHaveBeenCalledTimes(4)
})

it('skips offscreen dashes but keeps their phase and a crossing segment with both endpoints outside',()=>{
  const shot={...initialShot(),marks:false,objects:false,paths:true,az:180,pitch:0,mm:1200,at:3000}
  const sun={...getSun(new Date(shot.at),shot.lat,shot.lon,170,true),az:200,alt:-10}
  const path=[110,120,170,190].map((az,i)=>({at:i*500,az,alt:0}))
  const day:Day={start:0,end:4000,path,rise:null,set:null}
  let dashed=false
  const lines:number[]=[],moves:number[]=[]
  const ctx=new Proxy({
    setLineDash:(d:number[])=>{dashed=!!d.length},
    moveTo:(x:number)=>{if(dashed)moves.push(x)},
    lineTo:(x:number)=>{if(dashed)lines.push(x)},
    lineDashOffset:0
  },{get:(t,k)=>Reflect.get(t,k)??(()=>{})})
  const canvas={clientWidth:1000,clientHeight:600,getContext:()=>ctx} as unknown as HTMLCanvasElement
  overlay(canvas,shot,170,[sun],day,[],()=>false)
  const px=framing(1000,600).width*shot.mm/36
  const [first,,from,to]=path.map(p=>project(shot,1000,600,px,p.az,p.alt).x)
  expect(moves).toEqual([from])
  expect(lines).toEqual([to])
  expect(ctx.lineDashOffset).toBeCloseTo((from-first)%11)
})
