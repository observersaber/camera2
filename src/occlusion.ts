import {Box3, Ray, Vector3, type BufferGeometry} from 'three'

// The city and towers emit adjacent triangles for each wall, roof or girder.
// A compact run of adjacent triangles usually covers one building. Splitting
// at spatial jumps avoids a single box stretching across unrelated streets.
function indexGeometry(geometry:BufferGeometry){
  const positions=geometry.getAttribute('position')
  const indices=geometry.index?.array
  const total=indices?.length??positions?.count??0
  const vertices=positions?.array
  // Flat records (exclusive index end, min XYZ, max XYZ) avoid allocating
  // thousands of temporary Box3 instances on a change of location.
  const groups:number[]=[]
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),hit=new Vector3()
  function point(out:Vector3,i:number){
    return out.fromBufferAttribute(positions,indices?indices[i]:i)
  }
  let start=0
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity
  // Roundoff in the slab test can reject exact corner hits. Pad only the
  // broad phase by a fraction of a micrometre, keeping triangles untouched.
  const pad=1e-7
  for(let i=0;i<total;i++){
    const j=(indices?indices[i]:i)*3
    const x=vertices[j],y=vertices[j+1],z=vertices[j+2]
    if(i>start&&i%3===0&&(i-start>=3*24||x<x0||x>x1||y<y0||y>y1||z<z0||z>z1)){
      groups.push(i,x0-pad,y0-pad,z0-pad,x1+pad,y1+pad,z1+pad)
      start=i
      x0=x1=x;y0=y1=y;z0=z1=z
    }else{
      x0=Math.min(x0,x);x1=Math.max(x1,x)
      y0=Math.min(y0,y);y1=Math.max(y1,y)
      z0=Math.min(z0,z);z1=Math.max(z1,z)
    }
  }
  if(total)groups.push(total,x0-pad,y0-pad,z0-pad,x1+pad,y1+pad,z1+pad)

  const box=new Box3()
  return (ray:Ray)=>{
    let first=0
    for(let j=0;j<groups.length;j+=7){
      const end=groups[j]
      box.min.set(groups[j+1],groups[j+2],groups[j+3])
      box.max.set(groups[j+4],groups[j+5],groups[j+6])
      if(ray.intersectsBox(box)){
        for(let i=first;i<end;i+=3){
          if(ray.intersectTriangle(point(a,i),point(b,i+1),point(c,i+2),false,hit))return true
        }
      }
      first=end
    }
    return false
  }
}

/** Static, packed XYZ meshes in observer coordinates. Index on first use. */
export function buildingBlocker(...geometry:(BufferGeometry|undefined)[]){
  const ray=new Ray()
  let tests:ReturnType<typeof indexGeometry>[]|undefined
  return (direction:Vector3)=>{
    tests??=geometry.filter(g=>g!==undefined).map(indexGeometry)
    ray.direction.copy(direction)
    for(const test of tests)if(test(ray))return true
    return false
  }
}
