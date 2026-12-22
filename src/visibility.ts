import {Box3, BufferAttribute, type BufferGeometry, type Frustum} from 'three'

// The camera pivots around (0,0,0). Group neighbouring triangles once by
// bearing and distance, then submit only visible runs of the same index buffer.
// A bin's box encloses ALL its vertices, including those outside its sector.
// No clipping by centre, screen-size threshold or change in mesh resolution.
export function partition(geometry:BufferGeometry){
  const original=geometry.index!.array
  const position=geometry.getAttribute('position').array
  const keys=new Uint16Array(original.length/3)
  const sizes=new Uint32Array(64*32)
  const boxes:Box3[]=[]
  for(let i=0;i<original.length;i+=3){
    const a=original[i]*3
    const x=position[a],z=position[a+2]
    const sector=Math.floor((Math.atan2(z,x)/Math.PI+1)*32)%64
    const ring=Math.clz32(Math.max(Math.abs(x),Math.abs(z))|1)
    const key=sector*32+ring
    keys[i/3]=key
    sizes[key]+=3
    const box=boxes[key]??=new Box3()
    const lo=box.min,hi=box.max
    for(let k=i;k<i+3;k++){
      const j=original[k]*3
      lo.x=Math.min(lo.x,position[j]);hi.x=Math.max(hi.x,position[j])
      lo.y=Math.min(lo.y,position[j+1]);hi.y=Math.max(hi.y,position[j+1])
      lo.z=Math.min(lo.z,position[j+2]);hi.z=Math.max(hi.z,position[j+2])
    }
  }
  const bins:{box:Box3;start:number;count:number}[]=[]
  let at=0
  for(let k=0;k<sizes.length;k++){
    const count=sizes[k]
    if(!count)continue
    bins.push({box:boxes[k],start:at,count})
    sizes[k]=at;at+=count
  }
  const reordered=new Uint32Array(original.length)
  for(let i=0;i<original.length;i+=3){
    const key=keys[i/3],j=sizes[key]
    reordered[j]=original[i];reordered[j+1]=original[i+1];reordered[j+2]=original[i+2]
    sizes[key]+=3
  }
  geometry.setIndex(new BufferAttribute(reordered,1))
  return (frustum:Frustum)=>{
    geometry.clearGroups()
    let start=0,count=0
    for(const bin of bins){
      if(!frustum.intersectsBox(bin.box))continue
      if(start+count!==bin.start){
        if(count)geometry.addGroup(start,count,0)
        start=bin.start;count=0
      }
      count+=bin.count
    }
    if(count)geometry.addGroup(start,count,0)
  }
}
