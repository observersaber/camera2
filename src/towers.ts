import * as THREE from 'three'
import {DEG, R, local, type Shot} from './model'
import {elevation} from './elevation'
import type {Landmark} from './landmarks'

// Centres and orientations derived from OSM footprints via OpenFreeMap (z14).
// The building heights are nominal. Base elevations and truss profiles are approximations.
// https://www.openstreetmap.org/way/1462597762
// https://www.openstreetmap.org/way/315657519
export const towers:Landmark[]=[
  {id:'eiffel',name:'巴黎鐵塔',kind:'building',lat:48.8582617,lon:2.2945031,elevation:33.5,height:330},
  {id:'tokyoTower',name:'東京鐵塔',kind:'building',lat:35.6585908,lon:139.745446,elevation:18,height:333},
]

type V = THREE.Vector3
type Section = [y:number,outer:number,inner:number] // outer and inner half-spans of the four legs
const point=(x:number,y:number,z:number)=>new THREE.Vector3(x,y,z)
const orange=0xf04a22,white=0xf2eee5,bronze=0x795944,stone=0xb1a594,glass=0x304554
const concrete=3,beacon=2,windowPane=1
const square=(x:number,y:number,z:number,r:number)=>[
  point(x+r,y,z+r),point(x+r,y,z-r),point(x-r,y,z-r),point(x-r,y,z+r)
]

/** Indexed flat-shaded girders, decks and masts. The tint attribute stores sRGB. */
export function towerGeometry(s:Shot,eye:number):THREE.BufferGeometry|null{
  const p=local(s.lat,s.lon)
  const tower=towers.find(t=>{
    const d=Math.hypot(p.x(t.lon),p.z(t.lat))
    return d>=20&&d<=15000
  })
  if(!tower)return null
  const x0=p.x(tower.lon),z0=p.z(tower.lat)
  const datum=tower.elevation
  const base=tower.elevation-eye-(x0*x0+z0*z0)/(2*R)
  const tokyo=tower.id==='tokyoTower'
  const angle=(tokyo?33.4:44)*DEG,c=Math.cos(angle),sn=Math.sin(angle)
  const xAt=(x:number,z:number)=>x0+x*c-z*sn
  const zAt=(x:number,z:number)=>z0+x*sn+z*c
  const positions:number[]=[],uv:number[]=[],tiles:number[]=[],tints:number[]=[],indices:number[]=[]

  function vertex(v:V,colour:number,kind:number){
    positions.push(xAt(v.x,v.z),v.y+base,zAt(v.x,v.z))
    tints.push((colour>>16)/255,((colour>>8)&255)/255,(colour&255)/255)
    tiles.push(kind)
  }
  function face(a:V,b:V,d:V,e:V,colour:number,kind:number){
    const k=tiles.length
    const w=a.distanceTo(b),h=a.distanceTo(e)
    for(const v of [a,b,d,e])vertex(v,colour,kind)
    uv.push(0,0,w,0,w,h,0,h)
    indices.push(k,k+1,k+2,k,k+2,k+3)
  }
  // Rings are ordered counter-clockwise as seen from the upper end.
  function shell(lo:V[],hi:V[],colour:number,kind=0){
    for(let i=0;i<lo.length;i++){
      const j=(i+1)%lo.length
      face(lo[i],lo[j],hi[j],hi[i],colour,kind)
    }
    const offset=tiles.length
    const cap=(points:V[])=>{
      for(const v of points){
        vertex(v,colour,kind)
        uv.push(v.x,v.z)
      }
    }
    cap(lo);cap(hi)
    const top=offset+lo.length
    for(let i=1;i<lo.length-1;i++){
      indices.push(offset,offset+i+1,offset+i,top,top+i,top+i+1)
    }
  }
  function beam(a:V,b:V,width:number,colour:number){
    const axis=b.clone().sub(a)
    if(axis.lengthSq()<1e-6)return
    axis.normalize()
    const u=point(0,1,0)
    if(Math.abs(axis.y)>.97)u.set(1,0,0)
    u.cross(axis).normalize().multiplyScalar(width/2)
    const v=axis.clone().cross(u)
    const ends=(at:V)=>[
      at.clone().sub(u).sub(v),at.clone().add(u).sub(v),
      at.clone().add(u).add(v),at.clone().sub(u).add(v)
    ]
    shell(ends(a),ends(b),colour)
  }
  function drum(lo:number,hi:number,bottom:number,top:number,colour:number,kind=0,n=4){
    const ring=(y:number,width:number)=>{
      if(n===4)return square(0,y,0,width/2)
      const r=width/(2*Math.cos(Math.PI/n))
      return Array.from({length:n},(_,i)=>{
        const a=2*Math.PI*(i+.5)/n
        return point(r*Math.cos(a),y,-r*Math.sin(a))
      })
    }
    shell(ring(lo,bottom),ring(hi,top),colour,kind)
  }
  function truss(lo:V[],hi:V[],gauge:number,colour:number){
    for(let i=0;i<4;i++){
      const j=(i+1)%4
      beam(lo[i],hi[i],gauge,colour)
      beam(hi[i],hi[j],gauge*.67,colour)
      beam(lo[i],hi[j],gauge*.42,colour)
      beam(lo[j],hi[i],gauge*.42,colour)
    }
  }
  function legs(profile:Section[],colour:number){
    for(const sx of [-1,1])for(const sz of [-1,1]){
      const section=([y,outer,inner]:Section)=>{
        const mid=(outer+inner)/2
        return square(sx*mid,y,sz*mid,(outer-inner)/2)
      }
      let lo=section(profile[0])
      const [,outer,inner]=profile[0],x=sx*(outer+inner)/2,z=sz*(outer+inner)/2
      const ground=elevation(p.lon(xAt(x,z)),p.lat(zAt(x,z)))
      const depth=ground>0?Math.min(-3,ground-datum-1):-4
      shell(square(x,depth,z,(outer-inner)/2+1),lo,stone,concrete)
      for(const level of profile.slice(1)){
        const hi=section(level)
        const thickness=level[1]-level[2]
        truss(lo,hi,Math.max(.84,thickness*.086),colour)
        lo=hi
      }
      // Enclosed lift track along the inside of each leg.
      if(!tokyo)for(let i=1;i<profile.length;i++){
        const track=([h,,inside]:Section)=>point(sx*(inside+2),h,sz*(inside+2))
        beam(track(profile[i-1]),track(profile[i]),2.6,0x503d32)
      }
    }
  }
  function arch(half:number,spring:number,crown:number,deck:number,reach:number,colour:number){
    // Four open spans curve to the inner columns. The rib ties into the sloping
    // frame with vertical hangers and diagonal spandrel bracing.
    for(let side=0;side<4;side++){
      const pt=(a:number,h:number)=>{
        const depth=reach+(deck-h)*(tokyo?.35:.44)
        const sign=side<2?1:-1
        return side%2?point(sign*depth,h,a):point(a,h,sign*depth)
      }
      const steps=24
      let prev:V|undefined,top:V|undefined
      for(let i=0;i<=steps;i++){
        const t=(i/steps-.5)*Math.PI,offset=half*Math.sin(t)
        const h=spring+(crown-spring)*Math.cos(t)
        const a=pt(offset,h),b=pt(Math.min(reach-1,half)*Math.sin(t),deck)
        if(prev&&top){
          beam(prev,a,1.35,colour)
          beam(top,b,1.1,colour)
          beam(prev,b,.38,colour)
        }
        beam(a,b,.48,colour)
        prev=a;top=b
      }
    }
  }

  if(!tokyo){
    // https://www.toureiffel.paris/fr/le-monument/chiffres-cle
    legs([[4,61.5,38.5],[16,55.4,34.2],[28,49.4,30],[40,43.6,25.3],[52,38,21],
      [63,33.8,18.3],[75,29.6,15],[87,25.7,11.6],[99,22.1,8.1],[111,19.1,5.1],
      [121,17.3,3]],bronze)
    arch(34.6,12,40,51,36.5,bronze)
    // Two broad viewing floors, with a dark window strip between projecting cornices.
    for(const [y,w] of [[57,71],[115,41]]){
      drum(y-7,y-2,w-1,w-2,bronze)
      drum(y-2,y,w+1,w+1,0x473930)
      drum(y,y+4,w-3,w-3,glass,windowPane)
      drum(y+4,y+5.1,w,w,0x907560)
      for(let side=0;side<4;side++){
        const corners=square(0,y-7,0,w/2)
        const start=corners[side],end=corners[(side+1)%4]
        const bays=Math.round(w/4.5)
        for(let i=0;i<bays;i++){
          const a=start.clone().lerp(end,i/bays),b=start.clone().lerp(end,(i+1)/bays)
          beam(a,b.clone().add(point(0,5,0)),.42,0xb09171)
          beam(b,a.clone().add(point(0,5,0)),.42,0xb09171)
          beam(a.clone().add(point(0,7,0)),a.clone().add(point(0,11,0)),.36,bronze)
        }
      }
    }
    drum(118,276,4.8,3.2,0x524337)
    // The four columns merge into a single curved lattice shaft above the second floor.
    const span=(y:number)=>4.46+12.8*((292-y)/171)**2.25
    for(let i=0;i<16;i++){
      const a=121+i*9.5,b=a+9.5
      truss(square(0,a,0,span(a)),square(0,b,0,span(b)),.72+span(a)*.044,bronze)
    }
    drum(273,276,13,18,bronze)
    drum(276,281.5,16,16,glass,windowPane)
    drum(281.5,283,17.6,17.6,0x907560)
    drum(283,291,12.8,10,bronze,0,12)
    drum(291,296,11,6.4,0x4b4033,0,12)
    drum(296,304,5.8,4,0x554a3e,0,8)
    drum(304,322,3.2,1.8,0xa5a09a,0,8)
    for(const h of [296,300,303,307])drum(h,h+.7,6,6,0x4b4033,0,8)
    drum(322,329,1.5,.8,white,0,8)
  }else{
    // https://www.tokyotower.co.jp/plan/towerpedia/
    // Use structural ground-level elevations, not rounded visitor deck labels.
    // https://usao.jp/usao/内藤多仲カルテ/資料全部/カルテ6-1-3.pdf
    legs([[3,47,37],[14,42,32],[26,36.5,26.3],[39,31,20.6],[52,26.3,15.4],[65,22.3,11.1],
      [77,19,8],[87,16.4,5.7],[97,14.4,4],[107,12.9,3],[120,11.4,2.6]],orange)
    arch(28.4,20,52,64,21.8,orange)
    // Foot Town, elevator core and the chamfered main observation deck.
    drum(-5,18.5,61,61,0xc2b7aa,concrete)
    drum(18.5,21,63,63,0x92867f,concrete)
    for(const h of [7,13,17])drum(h,h+1.2,61.2,61.2,glass,windowPane)
    drum(20,119,8,6,0xb24b36)
    for(let y=65;y<117;y+=11){
      const r=22.3-(y-65)*.2
      const a=square(0,y,0,r),b=square(0,y+11,0,r-2.2)
      for(let i=0;i<4;i++){
        beam(a[i],b[(i+1)%4],.67,orange)
        beam(a[(i+1)%4],b[i],.67,orange)
      }
    }
    drum(116,120,23,33,white,0,8)
    drum(120,130,32,32,glass,windowPane,8)
    for(const h of [120,124.6,129.7])drum(h,h+1,33.5,33.5,white,0,8)
    // Seven orange-white bands stand out from the ground at long focal lengths.
    const pitch=(333-130)/7
    for(let i=0;i<7;i++){
      const y=130+i*pitch,colour=i%2?white:orange
      if(i<4){
        const radius=(h:number)=>10.2-(h-130)*.062
        for(let k=0;k<3;k++){
          const a=y+k*pitch/3,b=a+pitch/3
          truss(square(0,a,0,radius(a)),square(0,b,0,radius(b)),.68,colour)
        }
        drum(y,y+pitch,3.8,3.8,colour)
      }else{
        const w=i===4?5.5:i===5?3.6:2.8
        drum(y,Math.min(332,y+pitch),w,w*.8,colour,0,8)
        for(let j=0;j<5;j++)drum(y+j*5.4,y+j*5.4+.6,w+1,w+1,colour,0,8)
      }
    }
    drum(217,220,9,14,white,0,12)
    drum(220,226,13,13,glass,windowPane,12)
    drum(226,228,14,14,white,0,12)
    for(const h of [157,176,194,214,242,254]){
      const w=Math.max(9,20-(h-157)*.12)
      drum(h,h+1,w,w,h<220?white:orange,0,8)
    }
  }
  drum(tower.height-1,tower.height,1.05,.85,0xff4027,beacon,8)
  const mesh=new THREE.BufferGeometry()
  mesh.setIndex(indices)
  mesh.setAttribute('position',new THREE.Float32BufferAttribute(positions,3))
  mesh.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2))
  mesh.setAttribute('tile',new THREE.Float32BufferAttribute(tiles,1))
  mesh.setAttribute('tint',new THREE.Float32BufferAttribute(tints,3))
  mesh.computeVertexNormals()
  return mesh
}
