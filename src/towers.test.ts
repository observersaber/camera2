import {expect,it} from 'vitest'
import {initialShot,local,R} from './model'
import {towers,towerGeometry} from './towers'

for(const t of towers){
  const p=local(t.lat,t.lon)
  const at=(d:number)=>({...initialShot(),lat:p.lat(d),lon:t.lon})
  it(t.name+' excludes viewpoints under the tower and beyond 15 km',()=>{
    expect(towerGeometry(at(19),100)).toBeNull()
    expect(towerGeometry(at(15001),100)).toBeNull()
  })
  it(t.name+' has complete vertex channels, outward surfaces and a curvature-corrected antenna',()=>{
    const mesh=towerGeometry(at(850),42)!
    const count=mesh.attributes.position.count
    for(const key of ['normal','tint','tile','uv'])expect(mesh.attributes[key].count).toBe(count)
    expect(mesh.index!.array.every(i=>i<count)).toBe(true)
    for(const key of Object.keys(mesh.attributes))expect(mesh.attributes[key].array.every(Number.isFinite)).toBe(true)
    const normal=mesh.attributes.normal
    let minLength=1
    for(let i=0;i<count;i++)minLength=Math.min(minLength,Math.hypot(normal.getX(i),normal.getY(i),normal.getZ(i)))
    expect(minLength).toBeGreaterThan(.99)
    mesh.computeBoundingBox()
    expect(mesh.boundingBox!.max.y).toBeCloseTo(t.elevation+t.height-42-850**2/(2*R),4)
    expect(new Set(mesh.attributes.tile.array)).toEqual(new Set([0,1,2,3]))
    mesh.dispose()
  })
}
