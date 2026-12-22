import * as T from 'three'
import {local, R, type Geo, type Shot, type Point} from './model'
import {elevation, elevationGrid} from './elevation'
import {landmarks} from './landmarks'
import type {Region,RegionBuilding} from './regions'
import {towers} from './towers'

export function random(seed=13413){
  return () => ((seed = Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
}
export function isTaipei(lat:number,lon:number){return Math.abs(lat-25.07)<.28&&Math.abs(lon-121.52)<.32}
const span=48000

// The X/Z grid is axis-aligned, though cell sizes vary. Simplify the two
// cross products per cell and accumulate their area-weighted normals in the
// same order as THREE.PlaneGeometry's indexed triangles.
function terrainFaces(pos:Float32Array,stride:number){
  const segments=stride-1
  const indices=new Uint32Array(segments*segments*6)
  const normals=new Float32Array(pos.length)
  function add(k:number,x:number,y:number,z:number){
    normals[3*k]+=x;normals[3*k+1]+=y;normals[3*k+2]+=z
  }
  let n=0
  for(let j=0;j<segments;j++){
    const row=stride*j
    const dz=pos[(row+stride)*3+2]-pos[row*3+2]
    for(let i=0;i<segments;i++){
      const a=row+i,b=a+stride,c=b+1,d=a+1
      indices[n++]=a;indices[n++]=b;indices[n++]=d
      indices[n++]=b;indices[n++]=c;indices[n++]=d
      const dx=pos[3*d]-pos[3*a]
      const ha=pos[3*a+1],hb=pos[3*b+1],hc=pos[3*c+1],hd=pos[3*d+1]
      const y=dx*dz,x1=(ha-hd)*dz,z1=(ha-hb)*dx,x2=(hb-hc)*dz,z2=(hd-hc)*dx
      add(a,x1,y,z1);add(b,x1,y,z1);add(d,x1,y,z1)
      add(b,x2,y,z2);add(c,x2,y,z2);add(d,x2,y,z2)
    }
  }
  for(let i=0;i<normals.length;i+=3){
    const x=normals[i],y=normals[i+1],z=normals[i+2]
    const inv=1/Math.sqrt(x*x+y*y+z*z)
    normals[i]=x*inv;normals[i+1]=y*inv;normals[i+2]=z*inv
  }
  return {indices,normals}
}

export function ground(s:Shot, eye:number, geo:Geo, detailed:boolean,region?:Region){
  const p=local(s.lat,s.lon)
  const canvas=document.createElement('canvas')
  const urban=isTaipei(s.lat,s.lon) && detailed
  const fuji=Math.abs(s.lat-35.48)<.27&&Math.abs(s.lon-138.72)<.5
  const hasWater=detailed && (region||urban||fuji)
  canvas.width=canvas.height=hasWater?3072:2
  const ctx=canvas.getContext('2d')!
  const scale=canvas.width/span
  const levels=new Map<number,number>()
  ctx.fillStyle='black'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.translate(canvas.width/2,canvas.height/2)
  ctx.scale(scale,scale)
  const ring=(points:Point[])=> {
    for(let i=0;i<points.length;i++){
      const x=p.x(points[i][0]),z=p.z(points[i][1])
      if(i===0)ctx.moveTo(x,z)
      else ctx.lineTo(x,z)
    }
  }
  if(hasWater){
    if(region){
      // R = water, G = roads. B grades forest, urban areas, fields and rock.
      const classes:Record<string,number>={wood:0,wetland:16,grass:32,park:32,farmland:60,urban:100,sand:130,rock:156,ice:190}
      for(const f of region.cover){
        const shade=classes[f.properties.kind||'']??0
        ctx.fillStyle='rgb(0,0,'+shade+')'
        ctx.beginPath();f.geometry.coordinates.forEach(ring);ctx.fill('evenodd')
      }
    }
    ctx.strokeStyle='#00ad00'
    ctx.lineWidth=12
    ctx.beginPath()
    if(urban)for(const road of geo.roads)ring(road.geometry.coordinates)
    ctx.stroke()
    if(region){
      for(const principal of [true,false]){
        ctx.beginPath()
        for(const f of region.roads){
          if(['motorway','primary','trunk','secondary'].includes(f.properties.kind||'')===principal)ring(f.geometry.coordinates)
        }
        ctx.lineWidth=principal?13:5;ctx.stroke()
      }
      ctx.fillStyle='#ff0000'
      for(const f of region.water){
        ctx.beginPath();f.geometry.coordinates.forEach(ring);ctx.fill('evenodd')
      }
    }
    for(const w of geo.water){
      if(Math.abs(w.geometry.coordinates[0][0][1]-s.lat)>1) continue
      // A separate colour channel identifies each of the Fuji lakes.
      const id=fuji?221+levels.size*6:0
      if(id)levels.set(id,0)
      ctx.fillStyle='rgb(255,0,'+id+')'
      ctx.beginPath()
      for(const r of w.geometry.coordinates)ring(r)
      ctx.fill('evenodd')
    }
  }
  const surface=new T.CanvasTexture(canvas)
  surface.flipY=false
  // Reservoir/lake surfaces are level. Use the median interior DEM sample
  // to suppress spurious peaks caused by shoreline or bridge elevations.
  const lakePixels=levels.size?ctx.getImageData(0,0,canvas.width,canvas.height).data:null
  if(lakePixels) {
    const samples=new Map<number,number[]>()
    for(const id of levels.keys())samples.set(id,[])
    for(let j=0;j<canvas.height;j+=6)for(let i=0;i<canvas.width;i+=6){
      const id=lakePixels[(j*canvas.width+i)*4+2]
      if(id&&samples.has(id))samples.get(id)!.push(elevation(p.lon(i/scale-span/2),p.lat(j/scale-span/2)))
    }
    for(const [id,sample] of samples){
      if(sample.length)levels.set(id,sample.sort((a,b)=>a-b)[sample.length>>1])
    }
  }
  const segments=region?536:420, stride=segments+1
  // Build only the final buffers. A PlaneGeometry would allocate a full flat
  // grid in JS arrays and copy it into attributes that we immediately overwrite.
  const pos=new Float32Array(stride*stride*3)
  const uv=new Float32Array(stride*stride*2)
  const sea=new Float32Array(stride*stride)
  // Dense within a kilometre of the photographer, then logarithmically coarser.
  const steps=Array.from({length:stride},(_,i)=>{
    const t=i-segments/2
    return Math.sign(t)*(region?164*Math.expm1(Math.abs(t)*.0239):520*Math.expm1(Math.abs(t)*.025))
  })
  const at=elevationGrid(steps.map(p.lon),steps.map(p.lat))
  for(let j=0;j<stride;j++){
    const z=steps[j]
    for(let i=0;i<stride;i++) {
      const x=steps[i], k=j*stride+i
      let h=detailed?at(i,j):0
      if(lakePixels&&Math.abs(x)<span/2&&Math.abs(z)<span/2){
        const u=Math.floor((x+span/2)*scale),v=Math.floor((z+span/2)*scale)
        const level=levels.get(lakePixels[(v*canvas.width+u)*4+2])
        if(level)h=level
      }
      sea[k]=detailed && h<=0?1:0
      h=Math.max(0,h)
      pos[3*k]=x;pos[3*k+1]=h-eye-(x*x+z*z)/(2*R);pos[3*k+2]=z
      uv[2*k]=.5+x/span;uv[2*k+1]=.5+z/span
    }
  }
  const {indices,normals}=terrainFaces(pos,stride)
  const earth=new T.BufferGeometry()
  earth.setIndex(new T.BufferAttribute(indices,1))
  earth.setAttribute('position',new T.BufferAttribute(pos,3))
  earth.setAttribute('uv',new T.BufferAttribute(uv,2))
  earth.setAttribute('tile',new T.BufferAttribute(sea,1))
  earth.setAttribute('normal',new T.BufferAttribute(normals,3))
  return {surface,earth}
}

export function skyline(s:Shot,eye:number,geo:Geo,region?:Region){
  const p=local(s.lat,s.lon)
  const vertices:number[]=[],uv:number[]=[],seeds:number[]=[],indices:number[]=[]
  function wall(x1:number,z1:number,x2:number,z2:number,tx1:number,tz1:number,tx2:number,tz2:number,
                low:number,high:number,seed:number){
    const i=seeds.length
    vertices.push(x1,low,z1,x2,low,z2,tx2,high,tz2,tx1,high,tz1)
    const w=Math.hypot(x2-x1,z2-z1)
    uv.push(0,low,w,low,w,high,0,high)
    seeds.push(seed,seed,seed,seed)
    indices.push(i,i+1,i+2,i,i+2,i+3)
  }
  function roof(points:Point[],h:number,seed:number,holes:Point[][]=[]){
    const offset=seeds.length
    for(const r of [points,...holes])for(const [x,z] of r){
      vertices.push(x,h,z); uv.push(x,z); seeds.push(seed)
    }
    if(points.length===3&&!holes.length)indices.push(offset,offset+2,offset+1)
    else{
      const asVectors=(r:Point[])=>r.map(([x,z])=>new T.Vector2(x,z))
      const triangles=T.ShapeUtils.triangulateShape(asVectors(points),holes.map(asVectors))
      for(const [a,b,c] of triangles)indices.push(offset+a,offset+c,offset+b)
    }
  }
  function block(x:number,z:number,w:number,depth:number,low:number,high:number,seed:number,top=w,angle=0){
    const c=Math.cos(angle),sn=Math.sin(angle)
    const square=(size:number):Point[]=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>{
      const u=i*size*.5,v=j*depth*size/w*.5
      return [x+c*u-sn*v,z+sn*u+c*v]
    })
    const a=square(w),b=square(top)
    for(let i=0;i<4;i++){
      const j=(i+1)%4
      wall(...a[i],...a[j],...b[i],...b[j],low,high,seed)
    }
    roof(b,high,seed)
  }
  const tower=landmarks.find(l=>l.id==='taipei101')!
  const tx=p.x(tower.lon),tz=p.z(tower.lat)
  const taipei=isTaipei(s.lat,s.lon)
  const custom=towers.map(t=>({x:p.x(t.lon),z:p.z(t.lat),radius:t.id==='eiffel'?88:68})).filter(t=>Math.hypot(t.x,t.z)<15000)
  let count=0,estimated=0
  // Per-footprint colours and estimates stay fixed when the camera moves.
  const outline=(r:Point[])=>{
    const result:Point[]=[]
    for(const [lon,lat] of r){
      const x=p.x(lon),z=p.z(lat),last=result.at(-1)
      if(!last||last[0]!==x||last[1]!==z)result.push([x,z])
    }
    if(result.length&&result[0][0]===result.at(-1)![0]&&result[0][1]===result.at(-1)![1])result.pop()
    return result
  }
  function addStructure(f:Geo['buildings'][number]|RegionBuilding,online:boolean){
    const rings=f.geometry.coordinates
    if(!rings[0]?.length)return
    const q=outline(rings[0])
    if(q.length<3)return
    let x=0,z=0,twiceArea=0,inside=false
    for(let i=0;i<q.length;i++){
      const [ax,az]=q[i],[bx,bz]=q[(i+1)%q.length]
      x+=ax;z+=az;twiceArea+=ax*bz-bx*az
      if((az>0)!==(bz>0)&&ax-az*(bx-ax)/(bz-az)>0)inside=!inside
    }
    x/=q.length;z/=q.length
    const d=Math.hypot(x,z),area=Math.abs(twiceArea)*.5
    if(d>18000||inside||d<2||area<3)return
    if(custom.some(t=>Math.hypot(x-t.x,z-t.z)<t.radius))return
    const towerDistance=Math.hypot(x-tx,z-tz)
    if(taipei&&(towerDistance<49||online&&towerDistance<2410))return
    if(online&&d>2600&&area<Math.pow(d/480,2)&&(f.properties.height??0)<18)return
    const first=rings[0][0]
    const hash=Math.sin(Math.round(first[0]*1e6)*.783+Math.round(first[1]*1e6)*.234)*782.29
    const seed=hash-Math.floor(hash)
    const h=f.properties.height??(area<55?3.4:area<220?6.8:9.8)
    const low='minHeight' in f.properties?Number(f.properties.minHeight)||0:0
    if(h<=low||h<=0||h>1100)return
    const g=Math.max(0,elevation(p.lon(x),p.lat(z)))-eye-d*d/(2*R)
    const holes=rings.slice(1).map(outline).filter(r=>r.length>=3)
    for(const r of [q,...holes]){
      for(let i=0;i<r.length;i++){
        const a=r[i],b=r[(i+1)%r.length]
        wall(...a,...b,...a,...b,g+(low>0?low:-5),g+h,seed)
      }
    }
    roof(q,g+h,seed,holes)
    count++
    if(f.properties.height==null)estimated++
  }
  if(taipei)for(const f of geo.buildings)addStructure(f,false)
  if(region)for(const f of region.buildings){
    if(seeds.length>1050000)break
    addStructure(f,true)
  }
  // The 101's eight flared modules plus podium, crown and spire.
  const base=tower.elevation-eye-(tx*tx+tz*tz)/(2*R)
  if(taipei&&Math.hypot(tx,tz)>13&&Math.hypot(tx,tz)<30000){
    count++
    function section(low:number,high:number,w:number,top=w,id=2.14){
      block(tx,tz,w,w,base+low,base+high,id,top,-.165)
    }
    section(-8,24,104,98)
    section(24,119,92,62)
    section(117,121,69,69,2.66)
    for(let j=0;j<8;j++){
      const b=121+j*33.5
      section(b,b+30.8,53.8,65)
      section(b+30.8,b+32,66,67,2.7)
      section(b+32,b+33.5,66,66,2.01)
    }
    section(389,404,43,40)
    section(404,421,31,33)
    section(421,438,26,26)
    section(438,448,19,19)
    section(448,465,12,8)
    section(465,483,5,4)
    section(483,tower.height,2.8,1.2)
  }
  const city=new T.BufferGeometry()
  city.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  city.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  city.setAttribute('tile',new T.Float32BufferAttribute(seeds,1))
  city.setIndex(indices)
  city.computeVertexNormals()
  city.userData={count,estimated}
  return city
}
