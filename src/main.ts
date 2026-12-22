import './style.css'
import {inlineLinks} from './assets'
import {DateTime} from 'luxon'
import {createElement,createIcons,ArrowLeft,ArrowRight,ArrowUp,ArrowDown,Boxes,Search,Crosshair,CircleHelp,Bookmark,BookmarkPlus,Scan,ChevronDown,Grid3x3,Download,Maximize,Minimize,ScanLine,Move,Mouse,RotateCcw,Play,Pause,ChevronLeft,ChevronRight,CalendarDays,Sunrise,Sunset,MapPin,Expand,Mountain,Camera,RectangleHorizontal,Compass,MoveVertical,Layers,Orbit,Sun,MapPinned,MountainSnow,Waves,X,LocateFixed,Trash2,Building2,Star,Moon} from 'lucide'
import {loadGeo,places,initialShot,clamp,wrap,DEG,zoneOf,fov,focalSlide,focalValue,framing,type Shot,type Geo} from './model'
import {loadElevation,elevation,hasElevation,refineElevation,elevationSnapshot} from './elevation'
import {getSky,type SkyObject} from './astro'
import {getDay,type Day} from './day'
import {clockFormat,eventSecond,readTime,second} from './clock'
import {Landscape} from './scene'
import {AreaMap} from './map'
import {createPicker} from './picker'
import {invalidateHudTerrain,overlay,targets,timeline} from './hud'
import {loadRegion,type Region} from './regions'
import {loadDrape,type Drape} from './drape'
import {settings,modeNames,detailControls,showCredit,imageryCredit} from './details'
import {TileView} from './tiles'

createIcons({icons:{ArrowLeft,ArrowRight,ArrowUp,ArrowDown,Boxes,Search,Crosshair,CircleHelp,Bookmark,BookmarkPlus,Scan,ChevronDown,Grid3x3,Download,Maximize,ScanLine,Move,Mouse,RotateCcw,Play,ChevronLeft,ChevronRight,CalendarDays,Sunrise,Sunset,MapPin,Expand,Mountain,Camera,RectangleHorizontal,Compass,MoveVertical,Layers,Orbit,Sun,MapPinned,MountainSnow,Waves,X,LocateFixed,Building2}})
inlineLinks()
const byId=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
const input=(id:string)=>byId<HTMLInputElement>(id)
const dialog=(id:string)=>byId<HTMLDialogElement>(id)
const canvas=(id:string)=>byId<HTMLCanvasElement>(id)
const click=(id:string,fn:()=>void)=>byId(id).onclick=fn
const label=(id:string,text:string)=>{const el=byId(id);if(el.textContent!==text)el.textContent=text}
const write=(id:string,n:string|number)=>{if(input(id).value!==String(n))input(id).value=String(n)}
const viewport=byId('viewport'),menu=byId('targets'),map=new AreaMap(canvas('map'))
const toggles=['objects','paths','marks','land','refract'] as const
const lenses=document.querySelectorAll<HTMLButtonElement>('.lenses button')
const layers=byId('loading')
const shot=initialShot(),tiles=new TileView()
let region:Region|undefined,drape:Drape|undefined,refined=false,job=new AbortController()
// Only keep the current and preceding complete open-data sites in this tab.
// Cesium sessions, API keys, and GPU resources are never part of these entries.
const sites=new Map<string,{region:Region;drape:Drape;restore:()=>void;expires:number}>()
const siteKey=()=>[shot.lat,shot.lon].join()
let progress='',meshNote='',creditsKey='',working=false,meshDeferred=false
function detailStatus(){
  const {count=0,estimated=0}=scene.city?.geometry.userData??{}
  const models=count+(scene.tower?1:0)
  const state=working||tiles.pending?'loading':!navigator.onLine||settings.mode==='basic'?'local':
    (region?.loaded!==region?.total||!region||!drape||!refined||partial||meshNote.includes('保留'))?'partial':'active'
  byId('reality').dataset.status=state
  const summary=[
    progress,meshNote,
    '高程 · '+(refined?'Mapterhorn + Mapzen':partial?'部分資料缺漏':'Mapzen'),
    '建築 · '+models.toLocaleString()+' 個模型或分部，'+estimated.toLocaleString()+' 筆以面積估高',
    '地表 · '+(drape?imageryCredit(drape.source):'模擬材質'),
    region?'向量圖磚 · '+region.loaded+' / '+region.total+'，含 '+region.water.length+' 個水域圖徵':''
  ].filter(Boolean).join('\n')
  label('sourceSummary',summary)
  byId('reality').title='地景來源與大氣設定\n'+summary
  label('modeLabel',!navigator.onLine?'離線地景':modeNames[settings.mode])
}
function credits(){
  const show=shot.land&&!(tiles.google&&tiles.visible)
  const source=show&&settings.aerial?drape?.source:undefined
  const key=[source,show&&refined,tiles.visible,tiles.google].join()
  if(creditsKey===key)return
  creditsKey=key
  showCredit(source,show&&refined)
  const noExport=tiles.google&&tiles.visible
  byId<HTMLButtonElement>('export').disabled=noExport
  byId('export').title=noExport?'Google 實景圖層不提供匯出':'下載 3:2 取景圖'
  input('aerial').disabled=input('buildings').disabled=noExport
}
let zone=zoneOf(shot.lat,shot.lon),eye=180
let scene:Landscape, geo:Geo={buildings:[],water:[],roads:[],detail:[]},sky:SkyObject[]=[],day:Day
let dayKey='',skyKey='',mapKey='',timeKey='',frame=0,highRes=0,playing=0,notice=0,sequence=0
let drawKey='',weatherKey='',panelKey=''
let ready=false,quick=false,partial=false,turning=false
const localTime=(at=shot.at)=>DateTime.fromMillis(at,{zone})
let lastClock=localTime(),localDate=lastClock.toFormat('yyyy-MM-dd')
function notify(text:string){
  label('toast',text);byId('toast').hidden=false
  clearTimeout(notice);notice=window.setTimeout(()=>byId('toast').hidden=true,3500)
}
function render(){
  frame=0
  if(!ready)return
  const s=shot, w=viewport.clientWidth,h=viewport.clientHeight
  if(!w||!h)return
  if(lastClock.toMillis()!==s.at||lastClock.zoneName!==zone){
    lastClock=localTime();localDate=lastClock.toFormat('yyyy-MM-dd')
  }
  const t=lastClock,date=localDate
  const dk=[date,zone,s.lat,s.lon,eye,s.refract,s.refract?weatherKey:''].join()
  if(dayKey!==dk){
    dayKey=dk
    scene.clearOcclusion()
    day=getDay(t.toJSDate(),zone,s.lat,s.lon,eye,s.refract)
    input('scrub').max=String((day.end-day.start)/second-1)
    for(const id of ['rise','set'] as const){
      const at=day[id],el=byId<HTMLButtonElement>(id)
      el.disabled=at===null
      el.querySelector('strong')!.textContent=at===null?'—':localTime(eventSecond(at,day.end)).toFormat(clockFormat)
    }
  }
  const sk=dk+s.at
  if(sk!==skyKey){
    skyKey=sk
    sky=getSky(t.toJSDate(),s.lat,s.lon,eye,s.refract)
    if(!menu.hidden)fillTargets()
  }
  tiles.sync(s,eye,w,h,settings.buildings,turning)
  const google=tiles.visible&&tiles.google
  // HUD-only changes can use the preserved WebGL canvas. A rebuild invalidates
  // this key even when a new elevation mosaic yields the same camera altitude.
  const buildings=settings.buildings&&!tiles.visible
  const pan=turning&&quick&&!playing&&pointers.size===1
  const content=[sk,w,h,devicePixelRatio,s.mm,s.objects,s.land,google,buildings,settings.aerial,settings.visibility].join()
  const view=[content,quick,pan,s.az,s.pitch].join()
  if(view!==drawKey){
    scene.draw(google?{...s,land:false}:s,sky,w,h,quick,buildings,settings.aerial,settings.visibility,pan?content:undefined)
    drawKey=view
  }
  credits()
  overlay(canvas('hud'),s,eye,sky,day,region?.landmarks??[],obj=>scene.buildingBlocks(obj,s.at))
  const tk=[sk,w,h].join()
  if(timeKey!==tk){
    timeKey=tk
    const clock=t.toFormat(clockFormat)
    label('timeText',clock)
    if(document.activeElement!==input('time'))write('time',clock)
    label('dateText',t.toFormat('yyyy / MM / dd'));write('date',date)
    label('zone','UTC'+t.toFormat('ZZ'));byId('zone').title=zone
    write('scrub',Math.floor((s.at-day.start)/second))
    input('scrub').setAttribute('aria-valuetext',clock)
    timeline(canvas('timeline'),day,s.at,zone)
  }
  const k=[s.lat,s.lon,s.az,s.mm,w,h,canvas('map').clientWidth].join()
  if(k!==mapKey){mapKey=k;map.paint(s,geo)}
  for(const id of ['az','pitch','mm'] as const)if(document.activeElement!==input(id))write(id,+s[id].toFixed(1))
  write('zoom',Math.round(focalSlide(s.mm)))
  const panel=[s.lat,s.lon,s.height,eye,partial,s.mm,s.objects,s.paths,s.marks,s.land,s.grid,s.refract,s.name].join()
  if(panel===panelKey)return
  panelKey=panel
  for(const id of toggles)input(id).checked=s[id]
  byId('grid').setAttribute('aria-pressed',String(s.grid))
  input('zoom').style.setProperty('--percent',focalSlide(s.mm)/10+'%')
  lenses.forEach(l=>l.classList.toggle('active',Number(l.textContent)===s.mm))
  label('focal-hud',s.mm+' mm')
  label('fov','視角 '+fov(s.mm).toFixed(1)+'° × '+fov(s.mm,24).toFixed(1)+'°')
  label('placeName',s.name)
  label('coords',Math.abs(s.lat).toFixed(7)+'° '+(s.lat<0?'S':'N')+'　'+Math.abs(s.lon).toFixed(7)+'° '+(s.lon<0?'W':'E'))
  label('elevation',Math.round(eye)+' m'+(s.height===null&&partial?' *':''))
  byId('elevation').title=s.height!==null?'手動相機海拔':partial?'地形不完整，海拔僅供參考':'地表高度加 1.6 m'
}
function update(live=false,drag=false){
  if(live){
    turning=drag
    quick=true;clearTimeout(highRes)
    highRes=window.setTimeout(()=>{turning=quick=false;update()},165)
  }
  if(!frame)frame=requestAnimationFrame(render)
}
function redrawGeo(){
  invalidateHudTerrain()
  eye=shot.height??Math.max(0,elevation(shot.lon,shot.lat))+1.6
  scene.rebuild(shot,eye,geo,region)
  map.refresh();mapKey=drawKey=''
}
function updateMesh(){
  const mode=settings.mode
  meshDeferred=(mode==='google'||mode==='plateau')&&(!shot.land||(mode==='plateau'&&!settings.buildings))
  if(meshDeferred){
    meshNote=shot.land?'開啟「3D 建築」即可載入城市模型。':'開啟「地形與河川」即可載入 3D 圖磚。'
    detailStatus();update();return
  }
  if(mode==='google'&&tiles.google){
    meshNote=tiles.pending?'正在載入 3D 圖磚…':'Google Maps 實景 3D'
  }else if(mode==='plateau'||mode==='google'){
    meshNote='正在載入 3D 圖磚…'
    void tiles.start(mode,shot,settings.key,note=>{
      meshNote=note
      if(mode==='google'&&note.includes('保留')){
        settings.mode='open';settings.key=''
      }
      if(note.includes('保留'))notify(note)
      detailStatus();update()
    })
  }
  detailStatus();update()
}
async function improve(signal:AbortSignal){
  const {lat,lon}=shot
  working=true;progress='正在載入附近建築、影像與高程…'
  updateMesh()
  const [vector,photo,terrain]=await Promise.all([
    loadRegion(lat,lon,signal).catch(()=>null),
    loadDrape(lat,lon,signal).catch(()=>null),
    refineElevation(lat,lon,signal).catch(()=>null)
  ])
  if(signal.aborted)return
  working=false
  region=vector?.loaded?vector:undefined
  drape=photo??undefined
  refined=!!terrain
  scene.setDrape(drape)
  progress=region?'已載入附近地景。建築數量為開放圖資模型統計。':'未取得當地建築，保留可用地景。'
  try{
    redrawGeo()
    if(!partial&&refined&&drape&&region&&region.loaded===region.total){
      const restore=elevationSnapshot()
      if(restore){
        sites.set(siteKey(),{region,drape,restore,expires:performance.now()+600000})
        if(sites.size>2)sites.delete(sites.keys().next().value!)
      }
    }
  }catch{
    region=undefined;redrawGeo();progress='附近模型無法顯示，已回到基礎地景。'
  }
  detailStatus();update()
}
async function load(geoPromise?:Promise<Geo>,refresh=false){
  const index=++sequence
  job.abort();job=new AbortController()
  // A Google root creates a billed session. Keep it when moving the camera.
  if(!tiles.google||settings.mode!=='google'||!navigator.onLine)tiles.close()
  scene.setDrape()
  region=undefined;drape=undefined;refined=working=meshDeferred=false
  meshNote=progress=''
  ready=false;stop();menu.hidden=true;layers.hidden=false
  label('loading','正在載入地景…')
  try {
    const key=siteKey(),online=navigator.onLine&&settings.mode!=='basic'
    const saved=sites.get(key)
    const site=online&&!refresh&&saved&&saved.expires>performance.now()?saved:undefined
    sites.delete(key)
    let missing=false
    if(site){
      sites.set(key,site)
      site.restore()
      region=site.region;drape=site.drape;refined=true;partial=false
      scene.setDrape(drape)
      progress='沿用最近載入的開放圖資。可按「重新載入圖資」更新。'
    }else{
      const [status,data]=await Promise.all([loadElevation(shot.lon,shot.lat,{signal:job.signal}),geoPromise??geo])
      if(index!==sequence)return
      geo=data
      missing=status.coverage==='none'
      partial=status.coverage!=='full'||!hasElevation(shot.lon,shot.lat)
    }
    redrawGeo()
    ready=true;render();layers.hidden=true
    if(site)updateMesh()
    else if(navigator.onLine&&settings.mode!=='basic')void improve(job.signal)
    else{progress=navigator.onLine?'使用基礎地景。':'離線中，使用內建地景。';detailStatus()}
    if(partial)notify(missing?'地形無法載入，暫以海平面顯示。':'部分地形缺失，未涵蓋區域以海平面代替。')
    else if(eye<=Math.max(0,elevation(shot.lon,shot.lat)))notify('相機位於模型地表下方，請提高海拔或留空自動估算。')
  }catch(e){
    if(index!==sequence)return
    console.error(e);label('loading','載入失敗，請重新整理頁面。')
  }
}
function setTime(at:number,live=false){
  if(!Number.isFinite(at)||at<Date.UTC(1799,11,30)||at>Date.UTC(2201,0,2))return
  shot.at=Math.floor(at/second)*second;update(live)
}
function stop(){
  if(!playing)return
  cancelAnimationFrame(playing);playing=0
  byId('play').replaceChildren(createElement(Play));byId('play').classList.remove('playing')
  byId('play').setAttribute('aria-label','播放時間');byId('play').title='播放時間'
}
function play(){
  if(playing){stop();return}
  if(!ready)return
  byId('play').replaceChildren(createElement(Pause));byId('play').classList.add('playing')
  byId('play').setAttribute('aria-label','暫停');byId('play').title='暫停'
  const startAt=shot.at, started=performance.now(), speed=Number(input('speed').value)
  // Follow the display clock and skip unchanged whole seconds. Elapsed time
  // keeps the requested rate even when a frame takes longer than expected.
  function tick(){
    playing=requestAnimationFrame(tick)
    const at=startAt+Math.floor((performance.now()-started)*speed/second)*second
    if(at!==shot.at)setTime(at,speed>1)
  }
  playing=requestAnimationFrame(tick)
}
click('play',play)
byId('speed').onchange=()=>{if(playing){stop();play()}}
click('now',()=>{stop();setTime(Date.now())})
click('minusSecond',()=>{stop();setTime(shot.at-second)})
click('plusSecond',()=>{stop();setTime(shot.at+second)})
for(const [key,days] of [['prev',-1],['next',1]] as const)click(key,()=>{stop();setTime(localTime().plus({days}).toMillis())})
for(const event of ['rise','set'] as const)click(event,()=>{
  stop()
  const at=day?.[event]
  if(at!=null)setTime(eventSecond(at,day.end))
})
input('scrub').oninput=()=>{stop();if(day)setTime(day.start+input('scrub').valueAsNumber*second,true)}
const clockInput=input('time')
clockInput.onfocus=()=>{stop();clockInput.select()}
clockInput.onkeydown=e=>{
  if(e.key==='Escape')clockInput.value=localTime().toFormat(clockFormat)
  if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();clockInput.blur()}
}
clockInput.onblur=()=>{
  const at=readTime(clockInput.value,localTime())
  if(at===null)notify('請輸入有效的當地時間，例如 18:10:25 或 181025。')
  else setTime(at)
  clockInput.value=localTime().toFormat(clockFormat)
}
input('date').onfocus=stop
input('date').onchange=()=>{
  stop()
  const t=DateTime.fromISO(input('date').value+'T'+localTime().toFormat(clockFormat),{zone})
  if(t.isValid&&t.year>=1800&&t.year<=2200)setTime(t.toMillis())
  else {timeKey='';update()}
}
function setPose(az:number,pitch:number,mm=shot.mm,live=false,drag=false){
  shot.az=wrap(az);shot.pitch=clamp(pitch,-90,90);shot.mm=clamp(Math.round(mm),10,1200)
  update(live,drag)
}
function zoom(mm:number,live=false){setPose(shot.az,shot.pitch,mm,live)}
input('zoom').oninput=()=>zoom(focalValue(input('zoom').valueAsNumber),true)
lenses.forEach(button=>button.onclick=()=>zoom(Number(button.textContent)))
for(const id of ['mm','pitch','az'] as const){
  const el=input(id)
  el.onchange=()=>{
    if(Number.isFinite(el.valueAsNumber))shot[id]=el.valueAsNumber
    setPose(shot.az,shot.pitch)
    write(id,+shot[id].toFixed(1))
  }
  el.onkeydown=e=>{if(e.key==='Enter')el.blur()}
}
for(const id of toggles)input(id).onchange=()=>{
  shot[id]=input(id).checked
  if(id==='land'&&meshDeferred)updateMesh()
  update()
}
detailControls((reload,keepTerrain)=>{
  weatherKey=settings.weather?JSON.stringify(settings.weather):''
  if(!reload){if(meshDeferred)updateMesh();else update();return}
  tiles.close();meshNote=''
  // Switching 3D providers at a fixed location retains the DEM and aerial mosaic.
  if(keepTerrain&&ready&&navigator.onLine&&(working||region))updateMesh()
  else void load(undefined,true)
})
click('grid',()=>{shot.grid=!shot.grid;update()})
click('reset',()=>{
  const d=places.find(p=>p.lat===shot.lat&&p.lon===shot.lon)||{az:0,pitch:0,mm:50}
  setPose(d.az,d.pitch,d.mm)
})
function expand(){
  const full=document.body.classList.toggle('focus')
  byId('expand').replaceChildren(createElement(full?Minimize:Maximize))
  byId('expand').title=full?'返回設定 (F)':'放大取景畫面 (F)'
  byId('expand').setAttribute('aria-label',byId('expand').title)
  update()
}
click('expand',expand)
click('export',()=>{
  if(!ready||tiles.google&&tiles.visible)return
  quick=false;render()
  const w=viewport.clientWidth,h=viewport.clientHeight,box=framing(w,h)
  const result=document.createElement('canvas')
  result.width=Math.max(3,Math.round(box.width*canvas('scene').width/w/3)*3)
  result.height=result.width/1.5
  const c=result.getContext('2d')!,src=canvas('scene')
  function layer(image:HTMLCanvasElement){
    c.drawImage(image,box.x*image.width/w,box.y*image.height/h,box.width*image.width/w,box.height*image.height/h,0,0,result.width,result.height)
  }
  layer(src)
  const sources=['© Mapzen · OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors']
  if(tiles.visible&&tiles.canvas){
    layer(tiles.canvas)
    sources.push('国土交通省 Project PLATEAU')
  }
  if(shot.land&&refined)sources.push('© Mapterhorn')
  if(shot.land&&settings.aerial&&drape)sources.push(imageryCredit(drape.source))
  c.font='11px sans-serif';c.fillStyle='#ffffffe0';c.shadowColor='#000';c.shadowBlur=3
  const lines=['']
  for(const word of sources.join(' · ').split(' ')){
    const line=lines.at(-1)!
    if(c.measureText(line+' '+word).width>result.width-16)lines.push(word)
    else lines[lines.length-1]=(line+' '+word).trim()
  }
  lines.reverse().forEach((line,i)=>c.fillText(line,8,result.height-9-i*14,result.width-16))
  const a=document.createElement('a')
  a.download='LumaScope-'+localTime().toFormat('yyyyMMdd-HHmmss')+'-'+shot.mm+'mm.png'
  a.href=result.toDataURL();a.click()
})
const pointers=new Map<number,[number,number]>()
const distance=()=>{const [a,b]=[...pointers.values()];return Math.hypot(a[0]-b[0],a[1]-b[1])}
let pinch=1,baseMM=50
viewport.onpointerdown=e=>{
  if((e.target as HTMLElement).closest('button,a,#targets,#meshCredits,#sceneCredits')||e.button!==0)return
  menu.hidden=true
  viewport.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId,[e.clientX,e.clientY])
  viewport.classList.add('grabbing')
  if(pointers.size===2){pinch=distance();baseMM=shot.mm}
}
viewport.onpointermove=e=>{
  const prev=pointers.get(e.pointerId)
  if(!prev)return
  pointers.set(e.pointerId,[e.clientX,e.clientY])
  if(pointers.size===2){zoom(baseMM*distance()/Math.max(pinch,1),true);return}
  const factor=36/framing(viewport.clientWidth,viewport.clientHeight).width/shot.mm/DEG
  setPose(shot.az-(e.clientX-prev[0])*factor/Math.max(.18,Math.cos(shot.pitch*DEG)),shot.pitch+(e.clientY-prev[1])*factor,shot.mm,true,true)
}
viewport.onlostpointercapture=e=>{
  pointers.delete(e.pointerId)
  if(!pointers.size){
    viewport.classList.remove('grabbing')
    if(turning){clearTimeout(highRes);turning=quick=false;update()}
  }
}
viewport.addEventListener('wheel',e=>{
  if(menu.contains(e.target as Node))return
  e.preventDefault()
  const dy=clamp(e.deltaY*(e.deltaMode===1?22:1),-160,160)
  zoom(shot.mm+Math.sign(-dy)*Math.max(1,Math.abs(shot.mm*(Math.exp(-dy*.0016)-1))),true)
},{passive:false})
window.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]')||e.ctrlKey||e.metaKey||e.altKey||e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement)return
  const f=(e.shiftKey?.1:1)*50/shot.mm
  if(e.key==='Escape'){
    if(!menu.hidden)menu.hidden=true
    else if(document.body.classList.contains('focus'))expand()
  }
  else if(e.key.toLowerCase()==='g')byId('grid').click()
  else if(e.key.toLowerCase()==='f')expand()
  else if(e.key===' '&&!(e.target instanceof HTMLButtonElement))play()
  else if(e.key==='ArrowLeft')setPose(shot.az-f,shot.pitch)
  else if(e.key==='ArrowRight')setPose(shot.az+f,shot.pitch)
  else if(e.key==='ArrowUp')setPose(shot.az,shot.pitch+f)
  else if(e.key==='ArrowDown')setPose(shot.az,shot.pitch-f)
  else return
  e.preventDefault()
})
function fillTargets(){
  menu.replaceChildren()
  const add=(title:string,group:{name:string;az:number;alt:number;kind:string}[])=>{
    if(!group.length)return
    const h=document.createElement('h3');h.textContent=title+'　／　方位角・仰角';menu.append(h)
    for(const obj of group){
      const button=document.createElement('button'),span=document.createElement('span')
      span.textContent=obj.az.toFixed(1)+'°　'+obj.alt.toFixed(1)+'°'
      const icon=obj.kind==='building'?Building2:obj.kind==='mountain'?Mountain:obj.kind==='sun'?Sun:obj.kind==='moon'?Moon:Star
      button.append(createElement(icon),obj.name,span)
      button.onclick=()=>{
        if(['building','mountain','bridge','monument'].includes(obj.kind))shot.marks=true
        else shot.objects=true
        setPose(obj.az,obj.alt);menu.hidden=true
        if(obj.alt<0&&obj.kind!=='building'&&obj.kind!=='mountain')notify(obj.name+'位於水平面下方，地景可能遮住目標。')
      }
      menu.append(button)
    }
  }
  add('日月',sky.slice(0,2));add('附近地標',targets(shot,eye,region?.landmarks));add('行星',sky.slice(2,7));add('亮星',sky.slice(7))
}
click('center',()=>{if(!ready)return; menu.hidden=!menu.hidden;if(!menu.hidden)fillTargets()})
document.addEventListener('pointerdown',e=>{if(!(e.target as HTMLElement).closest('#targets,#center'))menu.hidden=true})

let picker:ReturnType<typeof createPicker>|undefined
function applyLocation(candidate:Shot){
  const sameSite=ready&&shot.lat===candidate.lat&&shot.lon===candidate.lon&&shot.height===candidate.height
  zone=zoneOf(candidate.lat,candidate.lon)
  Object.assign(shot,candidate)
  if(!sameSite){void load();return}
  // Bookmarks often vary in time, lens or direction alone. Retain the DEM,
  // meshes, current tile session and any ongoing refinements for this site.
  stop();menu.hidden=true
  if(meshDeferred)updateMesh()
  update()
}
function openPlace(){
  if(!ready)return
  stop()
  picker??=createPicker(geo,(candidate,online)=>{
    if(map.showWorld!==online){map.showWorld=online;map.refresh();mapKey=''}
    const newZone=zoneOf(candidate.lat,candidate.lon)
    candidate.at=localTime().setZone(newZone,{keepLocalTime:true}).toMillis()
    applyLocation(candidate)
  })
  picker(shot)
}
click('overview',openPlace);click('location',openPlace)
document.querySelectorAll<HTMLButtonElement>('.close').forEach(b=>b.onclick=()=>b.closest('dialog')!.close())
document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',e=>{
  const r=d.getBoundingClientRect()
  if(e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))d.close()
}))
click('info',()=>dialog('help').showModal())
type BookmarkData={title:string;shot:Shot}
function readSaved():BookmarkData[]{
  try{return JSON.parse(localStorage.getItem('lumascope.v1')||'[]')}catch{return []}
}
function store(items:BookmarkData[]){
  try{localStorage.setItem('lumascope.v1',JSON.stringify(items));return true}
  catch{notify('目前無法寫入瀏覽器儲存空間。');return false}
}
click('save',()=>{
  stop();input('title').value=shot.name+' '+localTime().toFormat(clockFormat)
  dialog('naming').showModal();input('title').select()
})
byId('namingForm').onsubmit=e=>{
  e.preventDefault()
  const title=input('title').value.trim()||shot.name
  if(store([{title,shot:{...shot}},...readSaved()])){dialog('naming').close();notify('已儲存「'+title+'」')}
}
function showSaved(){
  const items=readSaved(), list=byId('list')
  list.replaceChildren()
  if(!items.length){const p=document.createElement('p');p.textContent='還沒有儲存機位。調整構圖後，按「儲存機位」即可在這裡重新開啟。';list.append(p)}
  items.forEach(({title,shot:s},i)=>{
    const row=document.createElement('div'),btn=document.createElement('button'),remove=document.createElement('button'),span=document.createElement('span')
    row.className='saved-item'
    span.textContent=DateTime.fromMillis(s.at,{zone:zoneOf(s.lat,s.lon)}).toFormat('yyyy/MM/dd '+clockFormat)+'　'+s.mm+' mm　'+s.az.toFixed(1)+'°'
    btn.append(title,span)
    btn.onclick=()=>{dialog('library').close();applyLocation(s)}
    remove.append(createElement(Trash2));remove.title='刪除機位';remove.setAttribute('aria-label','刪除機位')
    remove.onclick=()=>{if(confirm('刪除「'+title+'」？')){items.splice(i,1);store(items);showSaved()}}
    row.append(btn,remove);list.append(row)
  })
}
click('saved',()=>{stop();showSaved();dialog('library').showModal()})
new ResizeObserver(()=>update()).observe(viewport)
if(!canvas('scene').getContext('webgl2',{antialias:true,preserveDrawingBuffer:true,powerPreference:'high-performance'})){
  label('loading','此瀏覽器無法使用 WebGL 2，請啟用硬體加速或更換瀏覽器。')
}else{
  scene=new Landscape(canvas('scene'))
  canvas('scene').addEventListener('webglcontextrestored',()=>{
    drawKey=''
    scene.invalidateShadows()
    update()
  })
  void load(loadGeo())
}
