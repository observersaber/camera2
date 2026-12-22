import {DEG,clamp,delta,places,type Geo} from './model'
import {landmarks} from './landmarks'
import tzlookup from 'tz-lookup'

export interface Location {lat:number;lon:number}
export interface Spot extends Location {name:string;kind:string}
export const inTaiwan=({lat,lon}:Location)=>lat>=21.4182&&lat<=26.45709&&lon>=117.89638&&lon<=122.37446&&(
  tzlookup(lat,lon)==='Asia/Taipei'||
  (lat>=25.93&&lat<=26.4&&lon>=119.9&&lon<=120.55) // Matsu islands
)
export const validPosition=({lat,lon}:Location)=>Math.abs(lat)<=85.05&&Math.abs(lon)<=180
export const mapPosition=(lat:number,lon:number)=>({
  lat:+clamp(lat,-85.05,85.05).toFixed(7),lon:+delta(lon).toFixed(7)
})

// WGS 84 radii of curvature. Used only for metre-sized adjustments.
export function nudge(p:Location,east:number,north:number){
  const a=6378137,e2=6.6943799901413165e-3,phi=p.lat*DEG
  const q=1-e2*Math.sin(phi)**2
  const parallel=a*Math.cos(phi)/Math.sqrt(q),meridian=a*(1-e2)/(q*Math.sqrt(q))
  return {lat:clamp(p.lat+north/(meridian*DEG),-85.05,85.05),lon:delta(p.lon+east/(parallel*DEG))}
}

export function parseCoordinates(text:string):Location|null {
  const m=/^\s*([+-]?\d{1,3}(?:\.\d+)?)\s*°?\s*([NS]?)\s*(?:[,，]|\s)\s*([+-]?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW]?)\s*$/.exec(text.toUpperCase())
  if(!m)return null
  if((m[2]&&/^[+-]/.test(m[1]))||(m[4]&&/^[+-]/.test(m[3])))return null
  const p={lat:Number(m[1])*(m[2]==='S'?-1:1),lon:Number(m[3])*(m[4]==='W'?-1:1)}
  return validPosition(p)?p:null
}

export function namedSpots(geo:Geo):Spot[]{
  const items:Spot[]=places.map(p=>({...p,kind:'預設機位'}))
  for(const l of landmarks)items.push({...l,kind:'地標'})
  const kinds:Record<string,string>={entrance:'入口',peak:'山峰',station:'車站',pier:'碼頭',viewpoint:'觀景台',landmark:'地標'}
  const known=new Set(items.map(p=>p.name))
  for(const {geometry,properties} of geo.detail){
    if(!properties.name||geometry.type!=='Point'||known.has(properties.name))continue
    const [lon,lat]=geometry.coordinates
    items.push({name:properties.name,kind:kinds[properties.kind]||'地點',lon,lat})
    known.add(properties.name)
  }
  for(const {geometry,properties} of geo.detail){
    if(!properties.name||geometry.type!=='LineString'||known.has(properties.name))continue
    const r=geometry.coordinates,[lon,lat]=r[Math.floor(r.length/2)]
    items.push({name:properties.name,kind:'道路參考點',lon,lat})
    known.add(properties.name)
  }
  return items
}

const key=(name:string)=>name.replace(/臺/g,'台').replace(/[\s・]/g,'').toLowerCase()
export function findSpots(text:string,items:Spot[],near:Location):Spot[]{
  const pair=parseCoordinates(text)
  if(pair)return [{...pair,name:'自訂機位',kind:'座標'}]
  const q=key(text)
  if(!q)return []
  const distance=(p:Spot)=>Math.hypot(p.lat-near.lat,delta(p.lon-near.lon)*Math.cos(near.lat*DEG))
  return items.filter(p=>key(p.name).includes(q)).sort((a,b)=>
    Number(key(b.name)===q)-Number(key(a.name)===q)||distance(a)-distance(b)).slice(0,6)
}
