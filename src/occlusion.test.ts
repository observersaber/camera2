import {expect,it} from 'vitest'
import {BoxGeometry,BufferGeometry,DoubleSide,Float32BufferAttribute,Mesh,MeshBasicMaterial,Raycaster,Vector3} from 'three'
import {buildingBlocker} from './occlusion'
import {initialShot,local} from './model'
import {towerGeometry,towers} from './towers'

function compare(meshes:BufferGeometry[],directions:Vector3[]){
  const material=new MeshBasicMaterial({side:DoubleSide})
  const objects=meshes.map(g=>new Mesh(g,material))
  const caster=new Raycaster()
  const test=buildingBlocker(...meshes)
  const expected=directions.map(d=>{
    caster.ray.direction.copy(d)
    return caster.intersectObjects(objects,false).length>0
  })
  expect(expected).toContain(true)
  expect(expected).toContain(false)
  expect(directions.map(test)).toEqual(expected)
  material.dispose()
  for(const g of meshes)g.dispose()
}

it('handles an empty scene, parallel slabs, a shared edge and both face orientations',()=>{
  const forward=new Vector3(0,0,-1)
  expect(buildingBlocker()(forward)).toBe(false)
  expect(buildingBlocker(undefined,new BufferGeometry())(forward)).toBe(false)
  const wall=new BufferGeometry().setAttribute('position',new Float32BufferAttribute([
    -1,0,-4, 1,0,-4, 1,2,-4, -1,2,-4,
  ],3))
  wall.setIndex([0,1,2,0,3,2])
  const behind=new BoxGeometry(1,1,1).translate(0,0,8).toNonIndexed()
  compare([wall,behind],[
    forward,forward.clone().negate(),
    ...[-1,-.5,0,.5,1,1.001].map(x=>new Vector3(x,1,-4).normalize()),
    new Vector3(1,0,0),new Vector3(0,1,0),
  ])
})

it('tests triangles inside candidate boxes and finds hits after skipped groups',()=>{
  const positions:number[]=[]
  for(let i=0;i<80;i++){
    const x=i%2===0?40:-40
    positions.push(x,0,-20,x+2,0,-20,x,2,-20)
  }
  positions.push(0,0,-10, 2,0,-10, 0,2,-10)
  const geometry=new BufferGeometry().setAttribute('position',new Float32BufferAttribute(positions,3))
  compare([geometry],[new Vector3(1,1,-10),new Vector3(1.5,1.5,-10),new Vector3(-39.5,1,-20)].map(d=>d.normalize()))
})

it('does not lose a grazing hit to a rounded box entry distance',()=>{
  const triangle=new BufferGeometry().setAttribute('position',new Float32BufferAttribute([
    17,16,23, 18,16,23, 17,17,23,
  ],3))
  compare([triangle],[new Vector3(17,16,23).normalize(),new Vector3(17,16-1e-8,23).normalize()])
})

it('matches the full double-sided raycaster for the Tokyo Tower trusses and gaps',()=>{
  const t=towers.find(t=>t.id==='tokyoTower')!
  const p=local(t.lat,t.lon)
  const mesh=towerGeometry({...initialShot(),lat:p.lat(640),lon:t.lon},t.elevation)!
  const directions:Vector3[]=[]
  for(let y=0;y<=350;y+=35)for(let x=-72;x<=72;x+=18){
    directions.push(new Vector3(x,y,-640).normalize())
  }
  compare([mesh],directions)
})
