import {expect,it} from 'vitest'
import {BufferGeometry,Float32BufferAttribute,Frustum,Matrix4,OrthographicCamera,PerspectiveCamera,Vector3} from 'three'
import {partition} from './visibility'
import {buildingBlocker} from './occlusion'

it('keeps every triangle touching the view, including sector seams, shadows and steep camera angles',()=>{
  const geometry=new BufferGeometry(),vertices:number[]=[],indices:number[]=[]
  for(let i=0;i<256;i++){
    const a=Math.PI*i/128,x=50*Math.cos(a),z=50*Math.sin(a)
    vertices.push(x,-2,z,x+2,2,z+1,x-1,3,z+1)
    indices.push(3*i,3*i+1,3*i+2)
  }
  // All corners of this large triangle are outside a narrow centred view.
  vertices.push(-20,-6,-12,20,-6,-12,0,10,-12)
  indices.push(768,769,770)
  geometry.setAttribute('position',new Float32BufferAttribute(vertices,3))
  geometry.setIndex(indices)
  const select=partition(geometry)
  const order=geometry.index!.array
  expect([...order].sort((a,b)=>a-b)).toEqual(indices)
  const camera=new PerspectiveCamera(10,1,0.1,200)
  const light=new OrthographicCamera(-20,20,20,-20,0.1,200)
  light.position.set(40,40,40)
  light.lookAt(0,0,0)
  for(const cam of [camera,light,camera]){
    for(const rotation of [0,Math.PI/3,Math.PI,Math.PI/2]){
      if(cam===camera)cam.rotation.set(0,rotation,0)
      cam.updateMatrixWorld()
      const frustum=new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse))
      select(frustum)
      const drawn=new Set<number>()
      for(const {start,count} of geometry.groups){
        for(let i=start;i<start+count;i+=3){
          expect(order[i]%3).toBe(0)
          expect(order[i+1]).toBe(order[i]+1)
          expect(order[i+2]).toBe(order[i]+2)
          expect(drawn.has(order[i])).toBe(false)
          drawn.add(order[i])
        }
      }
      expect(drawn.size).toBeLessThan(indices.length/3)
      for(let i=0;i<indices.length;i+=3){
        const tri=[0,1,2].map(k=>new Vector3().fromBufferAttribute(geometry.attributes.position,i+k))
        if(!frustum.planes.some(p=>tri.every(v=>p.distanceToPoint(v)<0)))expect(drawn.has(i)).toBe(true)
      }
      // The off-screen mesh is still available to sun and moon ray tests.
      expect(buildingBlocker(geometry)(new Vector3(0,0,-1))).toBe(true)
    }
  }
})

it('draws no ranges for an empty neighbourhood',()=>{
  const mesh=new BufferGeometry()
  mesh.setAttribute('position',new Float32BufferAttribute([],3))
  mesh.setIndex([])
  partition(mesh)(new Frustum())
  expect(mesh.groups).toEqual([])
})
