import { DateTime } from 'luxon'
import tzlookup from 'tz-lookup'
import {second} from './clock'

export const R = 6371008.8, DEG = Math.PI / 180
export const clamp = (x:number, lo:number, hi:number) => Math.max(lo,Math.min(hi,x))
export const wrap = (x:number) => (x%360 + 360) % 360
export const delta = (x:number) => wrap(x+180)-180
export const fov = (mm:number,size=36) => 2*Math.atan(size/(2*mm))/DEG
export const focalValue = (x:number) => Math.round(10*Math.pow(120,x/1000))
export const focalSlide = (mm:number) => 1000*Math.log(mm/10)/Math.log(120)

export type Shot = {
  name:string; lat:number; lon:number; height:number|null
  az:number; pitch:number; mm:number; at:number
  objects:boolean; paths:boolean; marks:boolean; land:boolean; grid:boolean; refract:boolean
}
export function zoneOf(lat:number,lon:number) {
  const zone=tzlookup(lat,lon)
  return DateTime.now().setZone(zone).isValid ? zone : 'UTC'
}
export const places = [
  {name:'象山觀景台',lat:25.0274352,lon:121.5762714,az:296,pitch:4.2,mm:50},
  {name:'虎山觀景台',lat:25.031023,lon:121.582687,az:282,pitch:2,mm:58},
  {name:'大稻埕碼頭',lat:25.0572146,lon:121.5071548,az:290,pitch:3,mm:35},
  {name:'淡水漁人碼頭・情人橋',lat:25.1824451,lon:121.4106837,az:258,pitch:2,mm:35},
  {name:'富士山・河口湖',lat:35.52346,lon:138.74653,az:181,pitch:6,mm:60},
  {name:'瑞士・策馬特',lat:46.0185,lon:7.747,az:223,pitch:12,mm:42},
  {name:'東京・芝公園',lat:35.65536,lon:139.74865,az:321.2,pitch:16,mm:28},
  {name:'巴黎・夏佑宮',lat:48.86179,lon:2.2887,az:132.7,pitch:11,mm:35},
  {name:'紐約・布魯克林',lat:40.70242,lon:-73.99684,az:285,pitch:6,mm:40},
]
export function initialShot():Shot {
  return {...places[0],height:null,at:Math.floor(Date.now()/second)*second,
    objects:true,paths:true,marks:true,land:true,grid:true,refract:true}
}
export function framing(w:number,h:number) {
  const top = w<650 ? 45:56, bottom=w<650 ? 36:49
  const width=Math.max(1,Math.min(w-(w<650?30:72), (h-top-bottom)*1.5))
  const height=width/1.5
  return {width,height, x:(w-width)/2,y:(h-height)/2}
}
export function local(lat:number,lon:number) {
  const north=DEG*R,east=north*Math.cos(lat*DEG)
  const x=(lng:number)=>delta(lng-lon)*east, z=(latitude:number)=>(lat-latitude)*north
  return {x,z,lon:(x:number)=>delta(lon+x/east), lat:(z:number)=>lat-z/north}
}
export function sight(lat:number,lon:number,eye:number,lat2:number,lon2:number,top:number) {
  const p=local(lat,lon), x=p.x(lon2), z=p.z(lat2)
  const d=Math.hypot(x,z)
  return {d,az:wrap(Math.atan2(x,-z)/DEG),alt:Math.atan2(top-eye-d*d/(2*R),d)/DEG}
}
export function project(s:Shot, w:number,h:number, px:number, az:number,alt:number) {
  const a=(az-s.az)*DEG, e=alt*DEG, r=s.pitch*DEG
  const f=Math.cos(e)*Math.cos(a), y=Math.sin(e)
  const depth=f*Math.cos(r)+y*Math.sin(r)
  return {x:w/2+px*Math.cos(e)*Math.sin(a)/depth, y:h/2-px*(y*Math.cos(r)-f*Math.sin(r))/depth,depth}
}
export type GeoFeature<T>={geometry:{coordinates:T}, properties:{name?:string; kind?:string; height?:number|null}}
export type Point = [number,number]
export type DetailFeature = {
  geometry:{type:'Point';coordinates:Point}|{type:'LineString';coordinates:Point[]}
  properties:{name:string;kind:string}
}
export interface Geo {water:GeoFeature<Point[][]>[];roads:GeoFeature<Point[]>[];buildings:GeoFeature<Point[][]>[];detail:DetailFeature[]}
export async function loadGeo():Promise<Geo>{
  const get=async(name:string)=>{
    const embedded=globalThis.document?.getElementById?.('geo-'+name)
    if(embedded){
      const data=JSON.parse(embedded.textContent!)
      embedded.remove()
      return data.features
    }
    const res=await fetch('./geo/'+name+'.geojson')
    if(!res.ok) throw new Error('無法取得地理資料')
    return (await res.json()).features
  }
  const [water,roads,buildings,lakes,detail]=await Promise.all(['taipei-water','taipei-roads','taipei-buildings','fuji-water','detail'].map(get))
  return {water:water.concat(lakes),roads,buildings,detail}
}
