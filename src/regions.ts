import { classifyRings, VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import type { GeoFeature, Point } from './model'
import type { Landmark } from './landmarks'
import { worldBytes } from './world'

export type RegionBuilding = GeoFeature<Point[][]> & {
  properties: { height:number|null; minHeight:number; kind?:string; name?:string }
}
export type Region = {
  buildings:RegionBuilding[]
  water:GeoFeature<Point[][]>[]
  roads:GeoFeature<Point[]>[]
  cover:GeoFeature<Point[][]>[]
  landmarks:Landmark[]
  loaded:number
  total:number
}

type XY = {x:number; y:number}
type Box = [number,number,number,number]
type Tile = {z:number; x:number; y:number; dx:number; dy:number; side:number}
type Candidate<T> = {value:T; score:number}
type Data = {
  buildings:Candidate<RegionBuilding>[]
  water:Candidate<Region['water'][number]>[]
  roads:Candidate<Region['roads'][number]>[]
  cover:Candidate<Region['cover'][number]>[]
  landmarks:Candidate<Landmark>[]
}
const rad = Math.PI/180
const empty = ():Data => ({buildings:[],water:[],roads:[],cover:[],landmarks:[]})
const byScore = (a:{score:number},b:{score:number}) => b.score-a.score
const classes = new Map([
  ['wood','wood'],['forest','wood'],['grass','grass'],['meadow','grass'],['scrub','grass'],
  ['park','park'],['recreation_ground','park'],['garden','park'],['pitch','park'],['cemetery','park'],
  ['farmland','farmland'],['orchard','farmland'],['residential','urban'],['commercial','urban'],
  ['industrial','urban'],['retail','urban'],['sand','sand'],['rock','rock'],['ice','ice'],['wetland','wetland'],
])
const roads = ['motorway','trunk','primary','secondary','tertiary','minor','residential','service','living_street']
const poi = new Set(['monument','attraction','castle','tower','lighthouse','bridge','viewpoint'])
const nameOf = (p:VectorTileFeature['properties']) =>
  String(p['name:zh-Hant'] || p['name:zh'] || p.name || p.name_en || '').trim()

function tiles(lat:number,lon:number,z:number,count:number) {
  const n=2**z, cos=Math.cos(lat*rad)
  const ox=(.5+lon/360)*n, oy=(.5-Math.asinh(Math.tan(lat*rad))/(2*Math.PI))*n
  const side=40075016.686*cos/n
  const result:Tile[]=[]
  for(let i=0;i<count;i++)for(let j=0;j<count;j++) {
    const x=Math.round(ox-count/2)+i, y=Math.round(oy-count/2)+j
    if(y<0 || y>=n)continue
    result.push({x,y,z,side,dx:x-ox,dy:y-oy})
  }
  const dist=({dx,dy}:Tile)=>Math.hypot(dx+.5,dy+.5)
  return result.sort((a,b)=>dist(a)-dist(b))
}

// Subtract only successfully decoded z14 tiles from their coarser parents.
// The subtracted grid is at most four tiles wide, including at the dateline.
function windows(tile:Tile,near:Tile[]):Box[] {
  const scale=2**(14-tile.z)
  const omitted=near.filter(t=>Math.floor(t.x/scale)===tile.x && Math.floor(t.y/scale)===tile.y)
  if(!omitted.length)return [[0,0,1,1]]
  const rows=new Map<number,number[]>()
  for(const t of omitted){
    const row=t.y-tile.y*scale
    if(!rows.has(row))rows.set(row,[])
    rows.get(row)!.push(t.x-tile.x*scale)
  }
  const rects:Box[]=[]
  let top=0
  for(const [row,cols] of [...rows].sort(([a],[b])=>a-b)){
    if(row>top)rects.push([0,top/scale,1,row/scale])
    let left=0
    for(const x of cols.sort((a,b)=>a-b)){
      if(x>left)rects.push([left/scale,row/scale,x/scale,(row+1)/scale])
      left=x+1
    }
    if(left<scale)rects.push([left/scale,row/scale,1,(row+1)/scale])
    top=row+1
  }
  if(top<scale)rects.push([0,top/scale,1,1])
  return rects
}

function bounds(line:XY[]):Box{
  let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity
  for(const {x,y} of line){ l=Math.min(l,x); r=Math.max(r,x); t=Math.min(t,y); b=Math.max(b,y) }
  return [l,t,r,b]
}
function intersects([l,t,r,b]:Box,[x,y,u,v]:Box){return l<u && r>=x && t<v && b>=y}

// Vector tiles contain geometry beyond their borders. Clip in integer tile space
// before projection, preserving holes and avoiding duplicate walls at seams.
function clipRing(line:XY[],box:Box) {
  let ring=line
  for(let side=0;side<4;side++){
    const axis=side%2?'y':'x', edge=box[side]
    const inside=(p:XY)=>side<2?p[axis]>=edge:p[axis]<=edge
    if(ring.every(inside))continue
    const next:XY[]=[]
    let a=ring[ring.length-1]
    for(const b of ring){
      if(inside(a)!==inside(b)){
        const s=(edge-a[axis])/(b[axis]-a[axis])
        next.push(axis==='x'?{x:edge,y:a.y+s*(b.y-a.y)}:{x:a.x+s*(b.x-a.x),y:edge})
      }
      if(inside(b))next.push(b)
      a=b
    }
    if(next.length<3)return []
    ring=next
  }
  if(ring.length && (ring[0].x!==ring.at(-1)!.x || ring[0].y!==ring.at(-1)!.y)) ring.push(ring[0])
  return ring
}
function area(ring:XY[]) {
  let a=0
  for(let i=1;i<ring.length;i++)a+=ring[i-1].x*ring[i].y-ring[i].x*ring[i-1].y
  return Math.abs(a)*.5
}

function clipLine(line:XY[],[l,t,r,b]:Box){
  const result:XY[][]=[]
  let run:XY[]=[]
  for(let i=1;i<line.length;i++){
    const a=line[i-1], dx=line[i].x-a.x, dy=line[i].y-a.y
    if(!dx && (a.x<l||a.x>=r) || !dy && (a.y<t||a.y>=b))continue
    const start=Math.max(0,dx?((dx>0?l:r)-a.x)/dx:0,dy?((dy>0?t:b)-a.y)/dy:0)
    const end=Math.min(1,dx?((dx>0?r:l)-a.x)/dx:1,dy?((dy>0?b:t)-a.y)/dy:1)
    if(start>=end)continue
    const x=a.x+dx*start,y=a.y+dy*start
    if(run.at(-1)?.x!==x||run.at(-1)?.y!==y){run=[{x,y}];result.push(run)}
    run.push({x:a.x+dx*end,y:a.y+dy*end})
  }
  return result
}

function decode(bytes:ArrayBuffer,tile:Tile,near:Tile[]) {
  const {layers}=new VectorTile(new Pbf(bytes))
  const data=empty(), n=2**tile.z
  const fine=tile.z===14, clips=windows(tile,fine?[]:near)
  const towerParts:{rings:XY[][]; box:Box; h:number}[]=[]
  const pending:{value:Landmark; score:number; x:number; y:number}[]=[]
  const id=(kind:string,p:XY)=>'map-'+kind+'-'+p.x.toFixed(5)+'-'+p.y.toFixed(5)
  for(const layer of ['building','water','landcover','landuse','transportation','mountain_peak','poi']){
    const l=layers[layer]
    if(!l || (!fine&&(layer==='building'||layer==='poi')))continue
    const e=l.extent, m=tile.side/e
    const boxes=clips.map(box=>box.map(q=>q*e) as Box)
    const project=({x,y}:XY):Point=>[
      (((tile.x%n+n)%n+x/e)/n-.5)*360,
      Math.atan(Math.sinh(Math.PI*(1-2*(tile.y+y/e)/n)))/rad,
    ]
    const distance=(x:number,y:number)=>tile.side*Math.hypot(tile.dx+x/e,tile.dy+y/e)
    for(let i=0;i<l.length;i++){
      const f=l.feature(i),p=f.properties,k=String(p.class||'')
      if(f.type===1){
        const mountain=layer==='mountain_peak'
        if(mountain?k!=='peak'&&k!=='volcano':layer!=='poi'||!poi.has(k))continue
        const name=nameOf(p)
        if(!name || name.length>28)continue
        const q=f.loadGeometry()[0]?.[0]
        if(!q || q.x<0||q.y<0||q.x>=e||q.y>=e)continue
        const d=distance(q.x,q.y)
        if(d>(mountain?23000:4600))continue
        const [lon,lat]=project(q)
        const kind=mountain?'mountain':k==='bridge'?'bridge':k==='tower'?'building':'monument'
        const value:Landmark={id:id(kind,{x:lon,y:lat}),kind,name,lon,lat,height:0,elevation:mountain?Number(p.ele)||0:0}
        const rank=Number(p.rank)||50
        const score=(mountain?2+Math.min(2,value.elevation/1800):1)+(p['name:zh']?3:0)+2/Math.sqrt(rank)-d/(mountain?12000:3500)
        pending.push({value,score,x:q.x/e,y:q.y/e})
        continue
      }
      if(layer==='transportation'){
        const priority=roads.indexOf(k)
        if(f.type!==2||priority<0||(!fine&&priority>4)||p.brunnel==='tunnel')continue
        for(const line of f.loadGeometry()){
          const bb=bounds(line)
          for(const box of boxes)if(intersects(bb,box))for(const part of clipLine(line,box)){
            const mid=part[part.length>>1],d=distance(mid.x,mid.y)
            const score=(10-priority)/(650+d)
            data.roads.push({score,value:{geometry:{coordinates:part.map(project)},properties:{kind:k}}})
          }
        }
        continue
      }
      const building=layer==='building',water=layer==='water'
      if(f.type!==3 || p.hide_3d || p.brunnel==='tunnel'||k==='swimming_pool')continue
      const kind=building?'building':water?k:classes.get(k)
      if(!kind)continue
      const h=Number(p.render_height)||0, min=Math.max(0,Number(p.render_min_height)||0)
      if(building && (h>1200 || h<0 || (h>0&&h<=min)))continue
      for(const rings of classifyRings(f.loadGeometry())){
        const bb=bounds(rings[0])
        const d=distance((bb[0]+bb[2])/2,(bb[1]+bb[3])/2)
        if(building&&d>4400)continue
        for(const box of boxes){
          if(!intersects(bb,box))continue
          const ring=clipRing(rings[0],box)
          const sqm=area(ring)*m*m
          if(ring.length<4 || sqm< (building?(h>=60?0.1:d<600?5:18):water?15:100))continue
          // Give high-rise sections a separate tier before applying apparent size.
          // Otherwise thousands of small foreground roofs can erase a distant skyline.
          const score=building?(h>=80?10+h/100:0)+(Math.max(6,h)*2+Math.sqrt(sqm))/(100+d):Math.sqrt(sqm)/(250+d)
          const coordinates=[ring.map(project)]
          for(let j=1;j<rings.length;j++){
            const hole=clipRing(rings[j],box)
            if(hole.length>=4 && area(hole)>0)coordinates.push(hole.map(project))
          }
          if(building) {
            const height=h>0&&h!==5?h:null
            const name=nameOf(p)
            data.buildings.push({score,value:{geometry:{coordinates},properties:{height,minHeight:min,kind,...(name?{name}:{})}}})
            if(height!==null && h>12) towerParts.push({rings,box:bb,h})
            if(name && name.length<=28 && height!==null && h>=35){
              const [lon,lat]=project({x:(bb[0]+bb[2])/2,y:(bb[1]+bb[3])/2})
              data.landmarks.push({score:3+h/50,value:{
                name,kind:'building',lon,lat,height,elevation:0,id:id('building',{x:lon,y:lat}),
              }})
            }
          }else {
            const target=water?data.water:data.cover
            target.push({score,value:{geometry:{coordinates},properties:{kind}}})
          }
        }
      }
    }
  }
  // Associate a named POI only with a roof that actually contains its anchor.
  const extent=layers.building?.extent||4096
  for(const item of pending.sort(byScore).slice(0,80)){
    const {value}=item
    if(value.kind!=='mountain'){
      const x=item.x*extent,y=item.y*extent
      for(const {box:[l,t,r,b],rings,h} of towerParts) {
        if(x<l||x>r||y<t||y>b||h<=value.height)continue
        let inside=false
        for(const ring of rings)for(let i=1;i<ring.length;i++){
          const a=ring[i-1],v=ring[i]
          if((a.y>y)!==(v.y>y)&&x<a.x+(v.x-a.x)*(y-a.y)/(v.y-a.y))inside=!inside
        }
        if(inside)value.height=h
      }
      item.score+=Math.min(6,value.height/45)
    }
    data.landmarks.push(item)
  }
  return data
}

// Retain large skyline features even when a dense neighbourhood exceeds the budget.
function pick<T extends GeoFeature<Point[]|Point[][]>>(all:Candidate<T>[],limit:number,budget:number) {
  const values:T[]=[]
  const seen=new Set<string>()
  for(const {value} of all.sort(byScore)){
    const g=value.geometry.coordinates
    const line=(Array.isArray(g[0][0])?g[0]:g) as Point[]
    const cost=Array.isArray(g[0][0])?(g as Point[][]).reduce((total,r)=>total+r.length,0):line.length
    if(cost>budget)continue
    const key=[line[0],line[1],line[line.length>>1],line.length,line.at(-1),value.properties.kind,value.properties.height].join('/')
    if(seen.has(key))continue
    seen.add(key)
    budget-=cost
    values.push(value)
    if(values.length>=limit)break
  }
  return values
}

/** Dynamic OpenFreeMap survey around one camera, using the same tiles as the map.
 * Far tiles fill gaps in near terrain when some of the requests fail.
 */
export async function loadRegion(lat:number,lon:number,signal:AbortSignal):Promise<Region>{
  signal.throwIfAborted()
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85.05113 || Math.abs(lon)>180)
    throw new RangeError('Camera is outside Web Mercator')
  const near=tiles(lat,lon,14,4)
  const far=tiles(lat,lon,11+Math.round(Math.log2(Math.cos(lat*rad))),3)
  const total=near.length+far.length,owned:Tile[]=[],data=empty()
  let loaded=0
  const request=AbortSignal.any([signal,AbortSignal.timeout(12000)])
  async function worker(jobs:Tile[]){
    while(jobs.length&&!request.aborted){
      const tile=jobs.shift()!
      const {x,y,z}=tile,n=2**z
      try{
        const bytes=await worldBytes(z,(x%n+n)%n,y,request)
        request.throwIfAborted()
        const got=decode(bytes,tile,owned)
        data.buildings.push(...got.buildings.sort(byScore).slice(0,5500))
        data.water.push(...got.water.sort(byScore).slice(0,500))
        data.cover.push(...got.cover.sort(byScore).slice(0,900))
        data.roads.push(...got.roads.sort(byScore).slice(0,1400))
        data.landmarks.push(...got.landmarks)
        if(z===14)owned.push(tile)
        loaded++
      }catch{
        signal.throwIfAborted()
        // A missing or malformed vector tile must not disable the entire preview.
        continue
      }
      // Let the viewfinder update between CPU-intensive urban tiles, including cache hits.
      await new Promise(resolve=>setTimeout(resolve,0))
    }
  }
  for(const jobs of [near,far])await Promise.all(Array.from({length:4},()=>worker(jobs)))
  signal.throwIfAborted()
  const landmarks:Landmark[]=[]
  for(const {value} of data.landmarks.sort(byScore)){
    const spacing=value.kind==='mountain' ? .0025 : .0008
    if(landmarks.some(p=>p.name===value.name || Math.hypot(p.lat-value.lat,p.lon-value.lon)<spacing))continue
    landmarks.push(value)
    if(landmarks.length===36)break
  }
  return {
    buildings:pick(data.buildings,12500,122000),water:pick(data.water,1100,95000),
    roads:pick(data.roads,6500,71000),cover:pick(data.cover,3200,90000),landmarks,
    loaded,total,
  }
}
