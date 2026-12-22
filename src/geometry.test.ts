import {afterEach, expect, it, vi} from 'vitest'
import {PlaneGeometry} from 'three'
import {ground} from './geometry'
import {initialShot,local,R} from './model'
import {elevation} from './elevation'

vi.mock('./elevation',()=>{
  const elevation=(lon:number,lat:number)=>Math.sin(lon*900)*82+Math.cos(lat*240)*55
  return {
    elevation,
    elevationGrid:(lons:number[],lats:number[])=>(i:number,j:number)=>elevation(lons[i],lats[j]),
  }
})

afterEach(()=>vi.unstubAllGlobals())

it('reproduces the original plane topology, curvature, water flags, UVs and area-weighted normals',()=>{
  vi.stubGlobal('document',{createElement:()=>({getContext:()=>({fillRect(){},translate(){},scale(){}})})})
  const shot={...initialShot(),lon:179.9999,lat:65}
  const eye=147.3
  const {earth,surface}=ground(shot,eye,{water:[],roads:[],buildings:[],detail:[]},true)
  const reference=new PlaneGeometry(1,1,420,420)
  const p=local(shot.lat,shot.lon)
  const steps=Array.from({length:421},(_,i)=>Math.sign(i-210)*520*Math.expm1(Math.abs(i-210)*.025))
  const water=new Float32Array(steps.length**2)
  for(let j=0,k=0;j<steps.length;j++)for(let i=0;i<steps.length;i++,k++){
    const x=steps[i],z=steps[j]
    const height=elevation(p.lon(x),p.lat(z))
    water[k]=height<=0?1:0
    reference.attributes.position.setXYZ(k,x,Math.max(0,height)-eye-(x*x+z*z)/(2*R),z)
    reference.attributes.uv.setXY(k,.5+x/48000,.5+z/48000)
  }
  reference.computeVertexNormals()
  function compare(actual:ArrayLike<number>,expected:ArrayLike<number>){
    expect(actual.length).toBe(expected.length)
    for(let i=0;i<actual.length;i++)if(actual[i]!==expected[i])throw Error('Difference at element '+i)
  }
  compare(earth.index!.array,reference.index!.array)
  compare(earth.attributes.tile.array,water)
  for(const key of ['position','uv','normal'])compare(earth.attributes[key].array,reference.attributes[key].array)
  earth.dispose();surface.dispose();reference.dispose()
})
