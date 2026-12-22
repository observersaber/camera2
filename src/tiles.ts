import type * as C from 'cesium'
import {DEG,framing,type Shot} from './model'

const base='https://cdn.jsdelivr.net/npm/cesium@1.137.0/Build/Cesium/'
const catalog='https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/all-bldg-maxlod2-latest/tileset.json'
const mount=document.getElementById('tiles')!
const credits=document.getElementById('meshCredits')!
const creditBox=document.getElementById('tileCredit')!
const brand=document.getElementById('meshBrand')!
type Mode='google'|'plateau'
type Engine=typeof C
type Geoid=typeof import('egm96-universal')
// Only Cesium needs the 2.8 MB geoid grid. The standalone build keeps the same
// chunk in a non-executable script tag, so it also skips decoding on startup.
let geoid:Promise<Geoid>|undefined
async function loadGeoid():Promise<Geoid>{
  const embedded=document.getElementById('included-geoid')
  if(!embedded)return import('egm96-universal')
  const url=URL.createObjectURL(new Blob([embedded.textContent!],{type:'text/javascript'}))
  try{
    const module=await import(/* @vite-ignore */ url)
    embedded.remove()
    return module
  }finally{URL.revokeObjectURL(url)}
}
let loading:Promise<Engine>|undefined
const integrity='sha384-Yyt1KKESv5uAWbff9jgZsqmI6jgcdDUl6JOPkmlTNqZ88cyBJjKPx+G56tfySC4Q'
// Chromium blocks module workers launched from blob:null on file: documents.
// In the portable edition only, change Cesium 1.137's tiny worker import shim
// to a data URL. Verify the original bundle first and leave global APIs intact.
async function portableScript(){
  const response=await fetch(base+'Cesium.js',{integrity,credentials:'omit'})
  if(!response.ok)throw Error()
  const js=await response.text()
  const shim='return r=$3(a),o.type="module",new Worker(r,o)'
  if(!js.includes(shim))throw Error()
  const alternate='return r="data:text/javascript;charset=UTF-8,"+encodeURIComponent(a),o.type="module",new Worker(r,o)'
  return URL.createObjectURL(new Blob([js.replace(shim,alternate)],{type:'text/javascript'}))
}
async function engine(){
  if(!loading)loading=new Promise<Engine>((resolve,reject)=>{
    const env=window as Window & {Cesium?:Engine;CESIUM_BASE_URL?:string}
    env.CESIUM_BASE_URL=base
    const script=document.createElement('script')
    script.crossOrigin='anonymous'
    const portable=location.protocol==='file:'
    const cleanup=()=>{if(portable)URL.revokeObjectURL(script.src)}
    script.onload=()=>{cleanup();if(env.Cesium)resolve(env.Cesium);else reject()}
    script.onerror=()=>{cleanup();reject()}
    if(portable){
      portableScript().then(url=>{script.src=url;document.head.append(script)}).catch(reject)
    }else{
      script.integrity=integrity
      script.src=base+'Cesium.js'
      document.head.append(script)
    }
  }).catch(err=>{loading=undefined;throw err})
  return loading
}

type Entry={boundingVolume:{region:number[]};content:{uri:string}}
let entries:Entry[]|undefined
// Load municipalities close to this viewpoint, not the full Japanese tileset.
async function nearby(s:Shot,signal:AbortSignal){
  if(s.lat<23||s.lat>46||s.lon<122.4||s.lon>146)return []
  if(!entries){
    const response=await fetch(catalog,{signal})
    if(!response.ok)throw Error()
    const data=await response.json()
    entries=data.root.children as Entry[]
  }
  const lat=s.lat*DEG,lon=s.lon*DEG
  return entries.flatMap(({boundingVolume:{region},content})=>{
    if(!region||!content?.uri.startsWith('https://'))return []
    const [w,b,e,t]=region
    const distance=Math.hypot(Math.max(0,w-lon,lon-e)*Math.cos(lat),Math.max(0,b-lat,lat-t))*6371000
    return distance<1800?[{distance,url:content.uri}]:[]
  }).sort((a,b)=>a.distance-b.distance).slice(0,2).map(v=>v.url)
}
export class TileView {
  private viewer?:C.CesiumWidget
  private api?:Engine
  private grid?:Geoid
  private operation?:AbortController
  private timer=0
  private last?:{lon:number;lat:number;eye:number;az:number;pitch:number;mm:number;w:number;h:number;at:number;position:C.Cartesian3}
  private drawn=false
  private mode?:Mode
  private tileSets:C.Cesium3DTileset[]=[]
  get visible(){return this.drawn&&!mount.hidden}
  get pending(){return !!this.mode&&!this.drawn}
  get google(){return this.mode==='google'}
  get canvas(){return this.viewer?.canvas}
  close(){
    clearTimeout(this.timer)
    this.operation?.abort();this.operation=undefined
    this.viewer?.destroy();this.viewer=undefined
    this.drawn=false;this.last=undefined;this.mode=undefined;this.tileSets=[]
    mount.hidden=credits.hidden=true
    mount.replaceChildren();creditBox.replaceChildren()
  }
  async start(mode:Mode,s:Shot,key:string,report:(text:string)=>void){
    this.close()
    this.mode=mode
    const job=this.operation=new AbortController()
    const fail=(text:string)=>{
      if(job.signal.aborted)return
      this.close();report(text+'，已保留開放圖資。')
    }
    this.timer=window.setTimeout(()=>fail('尚未取得可見的 3D 圖磚'),40000)
    try{
      const urls=mode==='plateau'?await nearby(s,job.signal):
        ['https://tile.googleapis.com/v1/3dtiles/root.json?key='+encodeURIComponent(key)]
      if(job.signal.aborted)return
      if(!urls.length){fail('附近沒有 PLATEAU 城市資料');return}
      geoid??=loadGeoid().catch(err=>{geoid=undefined;throw err})
      const [cesium,grid]=await Promise.all([engine(),geoid])
      if(job.signal.aborted)return
      this.api=cesium
      this.grid=grid
      mount.hidden=false
      const viewer=this.viewer=new cesium.CesiumWidget(mount,{
        globe:false,skyBox:false,skyAtmosphere:false,baseLayer:false,scene3DOnly:true,
        contextOptions:{webgl:{alpha:true,preserveDrawingBuffer:mode==='plateau'}},
        requestRenderMode:true,maximumRenderTimeChange:Infinity,creditContainer:creditBox,
        targetFrameRate:30,showRenderLoopErrors:false,orderIndependentTranslucency:false
      })
      const scene=viewer.scene
      scene.backgroundColor=cesium.Color.TRANSPARENT
      scene.screenSpaceCameraController.enableInputs=false
      scene.fog.enabled=false
      if(scene.sun)scene.sun.show=false
      if(scene.moon)scene.moon.show=false
      scene.renderError.addEventListener(()=>queueMicrotask(()=>fail('3D 圖磚無法顯示')))
      brand.textContent=mode==='google'?'Google Maps':'国土交通省 Project PLATEAU'
      report('正在載入 3D 圖磚…')
      await Promise.allSettled(urls.map(async url=>{
        const tiles=await cesium.Cesium3DTileset.fromUrl(url,{
          maximumScreenSpaceError:mode==='google'?6:16,
          showCreditsOnScreen:true,cacheBytes:145*1024**2,maximumCacheOverflowBytes:70*1024**2,
          dynamicScreenSpaceError:true,skipLevelOfDetail:true
        })
        if(job.signal.aborted){tiles.destroy();return}
        tiles.tileVisible.addEventListener(()=>{
          if(this.drawn||job.signal.aborted)return
          this.drawn=true
          clearTimeout(this.timer)
          credits.hidden=false
          queueMicrotask(()=>{if(!job.signal.aborted)report(mode==='google'?'Google Maps 實景 3D':'PLATEAU 城市模型')})
        })
        this.tileSets.push(tiles)
        scene.primitives.add(tiles)
        scene.requestRender()
      }))
      if(!this.tileSets.length)fail(mode==='google'?'無法取得 Google 影像，請檢查金鑰和網域設定':'PLATEAU 圖磚無法載入')
    }catch{fail('實景服務暫時無法連線')}
  }
  sync(s:Shot,eye:number,w:number,h:number,buildings:boolean,turning:boolean){
    const viewer=this.viewer,C=this.api,grid=this.grid
    if(!viewer||!C||!grid)return
    const hidden=!s.land||(!buildings&&!this.google)
    if(mount.hidden!==hidden)mount.hidden=hidden
    if(credits.hidden!==(hidden||!this.drawn))credits.hidden=hidden||!this.drawn
    const rate=turning&&!hidden?60:30
    if(viewer.targetFrameRate!==rate)viewer.targetFrameRate=rate
    if(mount.hidden)return
    const prev=this.last,{lon,lat,az,pitch,mm,at}=s
    const resized=!prev||prev.w!==w||prev.h!==h
    const moved=!prev||prev.lon!==lon||prev.lat!==lat||prev.eye!==eye
    const rotated=!prev||prev.az!==az||prev.pitch!==pitch
    if(!moved&&!rotated&&!resized&&prev.mm===mm&&prev.at===at)return
    const position=moved?C.Cartesian3.fromDegrees(lon,lat,grid.egm96ToEllipsoid(lat,lon,eye)):prev.position
    const {camera}=viewer
    if(resized||prev.mm!==mm){
      if(resized)viewer.resize()
      const frustum=camera.frustum as C.PerspectiveFrustum
      frustum.aspectRatio=w/h
      frustum.fov=2*Math.atan(Math.max(w,h)*18/(mm*framing(w,h).width))
      frustum.near=.45;frustum.far=this.google?260000:22000
    }
    if(moved||rotated)camera.setView({
      destination:position,orientation:{heading:az*DEG,pitch:pitch*DEG,roll:0}
    })
    if(prev?.at!==at)viewer.clock.currentTime=C.JulianDate.fromDate(new Date(at))
    this.last={lon,lat,eye,az,pitch,w,h,mm,at,position}
    viewer.scene.requestRender()
  }
}
