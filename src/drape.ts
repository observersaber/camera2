import {imagery, imageryAt, type Imagery} from './imagery'
import {DEG, R, clamp, local} from './model'

/** Top-left origin, east and south positive, in model.local metres. Use flipY=false. */
export type Drape = {
  canvas: HTMLCanvasElement
  source: Imagery
  rect: [minEastX:number, minSouthZ:number, width:number, height:number]
}

const size=256
const tileY=(lat:number,n:number)=>n*(.5-Math.asinh(Math.tan(lat*DEG))/(2*Math.PI))
const latitude=(y:number,n:number)=>Math.atan(Math.sinh(Math.PI*(1-2*y/n)))/DEG

// A centred window, not a regional download. Keep x unwrapped for a continuous
// footprint over the date line, wrapping only the tile sent to the provider.
function windowFor(lat:number,lon:number,source:Imagery){
  const satellite=source==='satellite'
  const count=satellite?4:5
  const scale=Math.cos(lat*DEG)
  // Choose the finest level that still spans ~3–6 km locally or ~10–20 km globally.
  const zoom=Math.min(imagery[source].max,Math.ceil((satellite?13:15)+Math.log2(scale)))
  const n=2**zoom
  const x=n*(.5+lon/360),y=tileY(lat,n)
  const west=Math.round(x-count/2),north=clamp(Math.round(y-count/2),0,n-count)
  const p=local(lat,lon)
  const top=p.z(latitude(north,n)),bottom=p.z(latitude(north+count,n))
  const width=2*Math.PI*R*scale*count/n
  const rect:Drape['rect']=[p.x(west*360/n-180),top,width,bottom-top]
  const jobs=[]
  for(let j=0;j<count;j++)for(let i=0;i<count;i++){
    const tx=west+i,ty=north+j
    const url=imagery[source].url.replace('{z}',String(zoom))
      .replace('{x}',String((tx+n)%n)).replace('{y}',String(ty))
    const centre=tx===Math.floor(x)&&ty===Math.floor(y)
    jobs.push({i,j,url,distance:centre?-1:Math.hypot(tx+.5-x,ty+.5-y)})
  }
  jobs.sort((a,b)=>a.distance-b.distance)
  return {rect,n,north,count,jobs,p}
}

async function atlas(lat:number,lon:number,source:Imagery,signal:AbortSignal):Promise<Drape|null>{
  const {rect,n,north,count,jobs,p}=windowFor(lat,lon,source)
  const canvas=document.createElement('canvas')
  const side=canvas.width=canvas.height=count*size
  const ctx=canvas.getContext('2d')
  if(!ctx)return null

  const cancel=new AbortController()
  const stop=AbortSignal.any([signal,cancel.signal,AbortSignal.timeout(12000)])
  const draw=async(job:typeof jobs[number])=>{
    const request=AbortSignal.any([stop,AbortSignal.timeout(5000)])
    const response=await fetch(job.url,{mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',signal:request})
    if(!response.ok){
      if([401,403,429].includes(response.status))cancel.abort()
      throw new Error('Imagery HTTP '+response.status)
    }
    const bitmap=await createImageBitmap(await response.blob())
    try{
      stop.throwIfAborted()
      if(bitmap.width!==size||bitmap.height!==size)throw new Error('Unexpected aerial tile size')
      ctx.drawImage(bitmap,job.i*size,job.j*size)
    }finally{bitmap.close()}
  }
  // Probe the camera tile first. Do not request its neighbours if the service
  // is unavailable, does not allow CORS, or lacks local coverage.
  try{await draw(jobs.shift()!)}catch{signal.throwIfAborted();return null}
  let missing=0
  async function worker(){
    while(!stop.aborted&&jobs.length){
      try{await draw(jobs.shift()!)}
      catch{
        if(++missing>=4)cancel.abort()
        // Isolated missing tiles stay transparent, revealing procedural ground.
      }
    }
  }
  await Promise.all(Array.from({length:4},worker))
  signal.throwIfAborted()
  if(stop.aborted)return null

  // Mercator is linear in longitude only. Correct latitude row-by-row when
  // the midpoint would deviate from the linear terrain UVs by > 1/4 texel.
  const row=(j:number)=>(tileY(p.lat(rect[1]+j/side*rect[3]),n)-north)*size
  if(Math.abs(row(side/2)-side/2)<=.25)return {canvas,source,rect}
  const projected=document.createElement('canvas')
  projected.width=projected.height=side
  const out=projected.getContext('2d')
  if(!out)return null
  let from=0
  for(let j=0;j<side;j++){
    const to=j===side-1?side:row(j+1)
    out.drawImage(canvas,0,from,side,to-from,0,j,side,1)
    from=to
  }
  return {canvas:projected,source,rect}
}

/** Load only on explicit request. Display the returned source's imagery credit. */
export async function loadDrape(lat:number,lon:number,signal:AbortSignal):Promise<Drape|null>{
  signal.throwIfAborted()
  if(!Number.isFinite(lat+lon)||Math.abs(lat)>85.05||Math.abs(lon)>180||globalThis.navigator?.onLine===false)return null
  const preferred=imageryAt({lat,lon},15)
  const result=await atlas(lat,lon,preferred,signal)
  signal.throwIfAborted()
  if(result||preferred==='satellite')return result
  return atlas(lat,lon,'satellite',signal)
}
