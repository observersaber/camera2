// Compare the original three.js raycast with the actual visibility index.
// Run with Node, importing the same TypeScript modules as the Vite application.
import {createServer} from 'vite'
import {readFile} from 'node:fs/promises'
import {deepStrictEqual} from 'node:assert'
import {DoubleSide,Mesh,MeshBasicMaterial,Raycaster,Vector3} from 'three'

const server=await createServer({server:{middlewareMode:true,hmr:false},optimizeDeps:{noDiscovery:true},logLevel:'error'})
try{
  const load=id=>server.ssrLoadModule('/src/'+id+'.ts')
  const [{skyline},{initialShot},{partition},{buildingBlocker}]=await Promise.all(
    ['geometry','model','visibility','occlusion'].map(load))
  // Hold the ground datum fixed to isolate building queries from elevation decoding.
  const buildings=JSON.parse(await readFile('public/geo/taipei-buildings.geojson','utf8')).features
  const geometry=skyline(initialShot(),169,{buildings,water:[],roads:[],detail:[]})
  const mesh=new Mesh(geometry,new MeshBasicMaterial({side:DoubleSide}))
  const ray=new Raycaster()
  const reference=direction=>{
    ray.ray.direction.copy(direction)
    return ray.intersectObject(mesh,false).length>0
  }
  const rays=Array.from({length:120},(_,i)=>{
    const az=(264+i*.5)*Math.PI/180,alt=(14-i*.17)*Math.PI/180
    return new Vector3(Math.sin(az)*Math.cos(alt),Math.sin(alt),-Math.cos(az)*Math.cos(alt))
  })
  function measure(make){
    const ms=[]
    let flags
    for(let pass=0;pass<6;pass++){
      const start=performance.now()
      const test=make()
      flags=rays.map(test)
      if(pass)ms.push(performance.now()-start)
    }
    return {ms:+ms.sort((a,b)=>a-b)[2].toFixed(2),flags}
  }
  const before=measure(()=>reference)
  partition(geometry)
  const cold=measure(()=>buildingBlocker(geometry))
  const test=buildingBlocker(geometry)
  const warm=measure(()=>test)
  deepStrictEqual(warm.flags,before.flags)
  deepStrictEqual(cold.flags,before.flags)
  console.log({triangles:geometry.index.count/3,rays:rays.length,hits:before.flags.filter(Boolean).length,
    raycasterMs:before.ms,includingIndexMs:cold.ms,indexedMs:warm.ms})
}finally{await server.close()}
