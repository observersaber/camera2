import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {AreaMap} from './map'
import {worldLayer} from './world'
import {imagery,imageryAt,type Imagery} from './imagery'
import {geocode} from './geocode'
import {DEG, fov, places, type Geo, type Shot} from './model'
import {findSpots, inTaiwan, mapPosition, namedSpots, nudge, validPosition, type Location, type Spot} from './locations'
import {elevation,hasElevation} from './elevation'

type Mode='street'|'photo'|'local'
const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
const field=(id:string)=>el<HTMLInputElement>(id)
const click=(id:string,fn:()=>void)=>el(id).onclick=fn
const latLng=(p:Location):L.LatLngTuple=>[p.lat,p.lon]
const tip='點地圖或拖曳橘色機位，滾輪或雙指縮放。'
type LayerKey=Imagery|'EMAP'|'world'|'local'
function baseLayer(key:Exclude<LayerKey,'local'>){
  if(key==='world')return worldLayer()
  const data=key==='EMAP'?{url:'https://wmts.nlsc.gov.tw/wmts/EMAP/default/EPSG:3857/{z}/{y}/{x}',max:19}:imagery[key]
  return L.tileLayer(data.url,{minZoom:3,maxZoom:21,maxNativeZoom:data.max,updateWhenIdle:true,
    updateWhenZooming:false,keepBuffer:1,zIndex:1,referrerPolicy:'no-referrer'})
}
// Footpath coverage matches the three extracts in scripts/hydro-tools/detail.mjs.
const trailAreas=[
  L.latLngBounds([25.011,121.55],[25.054,121.607]),
  L.latLngBounds([25.04,121.49],[25.074,121.531]),
  L.latLngBounds([25.17,121.395],[25.196,121.432])
]
const steps:Record<string,[string,number,number]>={
  ArrowLeft:['West',-1,0],ArrowRight:['East',1,0],ArrowUp:['North',0,1],ArrowDown:['South',0,-1]
}

export function createPicker(geo:Geo,apply:(value:Shot,online:boolean)=>void){
  const dialog=el<HTMLDialogElement>('changePlace'), search=field('mapSearch'), results=el('mapResults')
  const localCanvas=document.createElement('canvas')
  localCanvas.className='local-map'
  const offline=new AreaMap(localCanvas,true)
  const index=namedSpots(geo)
  let map:L.Map, marker:L.Marker, next:Shot
  let source:L.GridLayer|undefined, active='', mode:Mode='street'
  let overlay:L.GridLayer|undefined
  const unavailable=new Set<LayerKey>()
  let request=0, fallbackTimer=0,failed=false,trails=true
  let accuracy:L.Circle|undefined
  const modes=Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-mode]'))
  const presets:HTMLButtonElement[]=[]
  const message=(text:string)=>{el('mapTip').textContent=text}
  function status(text=''){
    el('mapStatus').textContent=text
    el('mapStatus').hidden=!text
  }
  function updateFields(){
    field('lat').value=next.lat.toFixed(7)
    field('lon').value=next.lon.toFixed(7)
    field('height').value=next.height===null?'':String(next.height)
    field('height').placeholder=hasElevation(next.lon,next.lat)?
      '自動 ≈ '+(Math.max(0,elevation(next.lon,next.lat))+1.6).toFixed(1):'自動'
    presets.forEach((button,i)=>button.classList.toggle('active',places[i].lat===next.lat&&places[i].lon===next.lon))
  }
  function initialZoom(p:Location,zoom:number){
    return mode==='photo'?Math.min(zoom,imagery[imageryAt(p,zoom)].max):zoom
  }
  function centre(zoom?:number){
    map.setView(latLng(next),zoom===undefined?map.getZoom():initialZoom(next,zoom),{animate:false})
  }
  function drawLocal(overlayOnly:boolean){
    const size=map.getSize()
    if(!size.x||!size.y)return
    // The underlying map is projected at the same pixel origin as Leaflet's marker.
    const center=map.containerPointToLatLng(size.divideBy(2)).wrap()
    L.DomUtil.setPosition(localCanvas,map.containerPointToLayerPoint([0,0]))
    localCanvas.style.width=size.x+'px';localCanvas.style.height=size.y+'px'
    offline.span=size.x*2*Math.PI*6378137*Math.cos(center.lat*DEG)/map.options.crs!.scale(map.getZoom())
    offline.paint({...next,lat:center.lat,lon:center.lng},geo,overlayOnly)
  }
  function detach(){
    clearTimeout(fallbackTimer)
    if(source){source.remove();source=undefined}
    active=''
  }
  function setOverlay(show:boolean){
    if(show&&!overlay){
      overlay=worldLayer(true)
      overlay.on('tileerror',()=>message('部分步道與地標暫時無法載入。'))
      overlay.addTo(map)
    }else if(!show&&overlay){
      overlay.remove();overlay=undefined
    }
  }
  function showLayer(){
    if(!dialog.open)return
    const p=map.getCenter().wrap(),position={lat:p.lat,lon:p.lng},zoom=map.getZoom()
    const taiwan=inTaiwan(position)&&zoom>=9
    const ideal=imageryAt(position,zoom)
    const photo=unavailable.has(ideal)?'satellite':ideal
    const key:LayerKey=mode==='local'?'local':mode==='photo'?photo:taiwan&&!unavailable.has('EMAP')?'EMAP':'world'
    for(const button of modes){
      button.setAttribute('aria-pressed',String(button.dataset.mode===mode))
      if(button.dataset.mode==='photo'){
        button.textContent=imagery[photo].title
        button.title=photo==='satellite'?'2016 年衛星合成圖，適合辨識較大地貌':imagery[photo].credit
      }
    }
    el('imageScaleHint').hidden=mode!=='photo'||zoom<=imagery[photo].max
    el('closer').toggleAttribute('disabled',zoom>=21)
    el('further').toggleAttribute('disabled',zoom<=3)
    const localDetails=(key==='TW'||key==='EMAP')&&zoom>=15&&trailAreas.some(b=>b.intersects(map.getBounds()))
    const worldDetails=mode==='photo'&&!localDetails&&zoom>=14
    const show=trails&&(localDetails||worldDetails)
    el('showTrails').hidden=!localDetails&&!worldDetails
    el('showTrails').setAttribute('aria-pressed',String(trails))
    const provider=el<HTMLAnchorElement>('imageProvider')
    const info=imagery[key==='EMAP'?'TW':photo]
    provider.textContent=info.credit;provider.href=info.link
    el('imageCredit').hidden=key==='local'||key==='world'
    el('satelliteCredit').hidden=key!=='satellite'
    el('vectorCredit').hidden=!show&&key!=='local'&&key!=='world'
    el('earthCredit').hidden=key!=='local'
    localCanvas.hidden=key!=='local'&&!(localDetails&&show)
    if(!localCanvas.hidden)drawLocal(key!=='local')
    setOverlay(worldDetails&&show)
    if(active===key)return
    detach();active=key
    if(key==='local'){status(failed?'線上圖資無法載入，已切換離線地圖':'');return}
    const layer=baseLayer(key)
    source=layer
    let anyLoaded=false,hasErrors=false
    function fail(){
      if(source!==layer||!dialog.open)return
      unavailable.add(key)
      if(key==='world'){
        failed=true;mode='local'
      }else if(key==='satellite'||unavailable.has('satellite')&&mode==='photo'){
        mode='street';message('影像無法載入，已切換街道圖。')
      }else if(mode==='photo'){
        message('此處無法載入當地影像，已切換衛星圖。')
      }
      showLayer()
    }
    layer.on('loading',()=>{
      if(source!==layer)return
      anyLoaded=false;hasErrors=false
      clearTimeout(fallbackTimer)
      fallbackTimer=window.setTimeout(fail,12000)
      status('載入'+(mode==='photo'?info.title:'街道')+'…')
    })
    layer.on('tileload',()=>{
      if(source!==layer)return
      anyLoaded=true;clearTimeout(fallbackTimer);status()
    })
    layer.on('tileerror',()=>{hasErrors=true})
    layer.on('load',()=>{
      if(source!==layer)return
      clearTimeout(fallbackTimer)
      if(!anyLoaded&&hasErrors)queueMicrotask(fail)
      else status(hasErrors?'部分圖磚未載入，可切換圖層':'')
    })
    layer.addTo(map)
  }
  function releaseGPS(){
    request++
    accuracy?.remove();accuracy=undefined
    el('locate').removeAttribute('disabled')
  }
  function updateMarker(){
    marker.setLatLng(latLng(next))
    const pin=marker.getElement()!
    pin.style.setProperty('--azimuth',next.az+'deg')
    pin.style.setProperty('--half',fov(next.mm)/2+'deg')
  }
  function select(p:Location,name='自訂機位',recenter=false,zoom=map.getZoom()){
    if(!validPosition(p))return
    releaseGPS()
    next={...next,lat:p.lat,lon:p.lon,name}
    updateFields();updateMarker()
    if(recenter)centre(zoom)
    message(tip)
  }
  function adjust(east:number,north:number){
    select(nudge(next,east,north))
    const q=map.latLngToContainerPoint(latLng(next)), size=map.getSize()
    if(q.x<30||q.y<45||q.x>size.x-50||q.y>size.y-30)centre()
    message('機位已向'+(east>0?'東':east<0?'西':north>0?'北':'南')+'移動 '+Math.abs(east||north)+' 公尺。')
  }
  function goTo(p:Spot & {zoom?:number}){
    stopSearch()
    search.value='';results.hidden=true
    const saved=places.find(v=>p.name===v.name&&p.lat===v.lat&&p.lon===v.lon)
    if(saved)next={...next,...saved,height:null}
    if(p.zoom)next.height=null
    select(p,p.name,true,p.zoom??(p.kind==='座標'?19:17))
    if(p.kind==='道路參考點')message('已選取路段參考點，請在地圖上確認實際機位。')
  }
  function initialize(){
    map=L.map('picker',{zoomControl:false,attributionControl:false,keyboard:false,preferCanvas:true,
      zoomAnimation:false,markerZoomAnimation:false,fadeAnimation:false,inertia:false,
      doubleClickZoom:false,worldCopyJump:true,minZoom:3,maxZoom:21,
      maxBounds:[[-85.05,-540],[85.05,540]]}).setView(latLng(next),17)
    L.control.scale({imperial:false,maxWidth:110}).addTo(map)
    map.getPane('overlayPane')!.prepend(localCanvas)
    const icon=L.divIcon({className:'camera-pin',iconSize:[32,32],iconAnchor:[16,16],
      html:'<span class="beam"></span><span class="pin-centre"></span>'})
    marker=L.marker(latLng(next),{icon,draggable:true,autoPan:true,keyboard:false,
      title:'拖曳以移動機位',riseOnHover:true}).addTo(map)
    marker.on('dragstart',releaseGPS)
    marker.on('drag',()=>{
      const ll=marker.getLatLng()
      Object.assign(next,mapPosition(ll.lat,ll.lng),{name:'自訂機位'})
      updateFields()
    })
    marker.on('dragend',()=>select(next))
    map.on('click',(event:L.LeafletMouseEvent)=>{
      const {lat,lng}=event.latlng
      select(mapPosition(lat,lng))
    })
    map.on('moveend',showLayer)
    new ResizeObserver(()=>{
      if(!dialog.open)return
      map.invalidateSize({animate:false})
      showLayer()
    }).observe(el('picker'))
    el('picker').addEventListener('keydown',event=>{
      const action=steps[event.key]
      if(!action)return
      event.preventDefault()
      const factor=event.shiftKey?10:1
      adjust(action[1]*factor,action[2]*factor)
    })
    window.addEventListener('offline',()=>{
      if(dialog.open&&mode!=='local'){
        failed=true;mode='local';showLayer()
      }
    })
  }
  for(const button of modes)button.onclick=()=>{
    failed=false;unavailable.clear()
    mode=button.dataset.mode as Mode
    if(mode!=='local'&&!navigator.onLine){mode='local';failed=true}
    if(mode==='photo'&&!(active in imagery)){
      const {lat,lng}=map.getCenter().wrap()
      const z=initialZoom({lat,lon:lng},map.getZoom())
      if(z!==map.getZoom())map.setZoom(z,{animate:false})
    }
    showLayer()
  }
  for(const [direction,east,north] of Object.values(steps))click('nudge'+direction,()=>adjust(east,north))
  click('closer',()=>map.zoomIn());click('further',()=>map.zoomOut())
  click('imageScaleHint',()=>{
    if(active in imagery)map.setZoom(imagery[active as Imagery].max,{animate:false})
  })
  click('showTrails',()=>{trails=!trails;showLayer()})
  click('recenter',()=>centre())
  for(const place of places){
    const b=document.createElement('button');b.type='button';b.textContent=place.name
    b.onclick=()=>goTo({...place,kind:'預設機位'})
    presets.push(b);dialog.querySelector('.presets')!.append(b)
  }
  let pending:AbortController|undefined
  function stopSearch(){
    pending?.abort();pending=undefined
    results.hidden=true
  }
  function addSpot(p:Spot){
    const b=document.createElement('button'),small=document.createElement('small')
    b.type='button'
    small.textContent=p.kind+' · '+p.lat.toFixed(5)+', '+p.lon.toFixed(5)
    b.append(p.name,small)
    b.onclick=()=>goTo(p)
    results.append(b)
  }
  function note(text:string){
    const small=document.createElement('small')
    small.className='result-note';small.textContent=text
    results.append(small)
    return small
  }
  async function online(query:string){
    if(pending)return
    const job=pending=new AbortController()
    results.replaceChildren()
    note('正在搜尋「'+query+'」…')
    try{
      const items=await geocode(query,job.signal)
      if(job.signal.aborted)return
      results.replaceChildren()
      const link=document.createElement('a')
      link.textContent='© OpenStreetMap';link.href='https://www.openstreetmap.org/copyright';link.target='_blank'
      note('Photon 全球搜尋 · ').append(link)
      if(!items.length)note('找不到符合的地點，請試當地語言、英文或經緯度。')
      items.forEach(addSpot)
    }catch(err){
      if(job.signal.aborted)return
      results.replaceChildren()
      note(err instanceof Error&&err.message==='請稍候再搜尋'?'請稍候再搜尋。':'全球搜尋暫時無法使用，可貼上緯度和經度。')
    }finally{
      if(pending===job)pending=undefined
    }
  }
  function suggestions(){
    stopSearch()
    results.replaceChildren()
    const query=search.value.trim()
    if(!query)return
    const items=findSpots(query,index,next)
    results.hidden=false
    items.forEach(addSpot)
    if(/^[+0-9.,，°\sNSEW-]+$/i.test(query)&&/\d/.test(query)){
      if(!items.length)note('請依序輸入緯度和經度，例如 35.52346, 138.74653。')
    }else if(navigator.onLine){
      const b=document.createElement('button'),small=document.createElement('small')
      b.type='button';b.className='global-query'
      small.textContent=items.length?'使用 Photon':'按 Enter 送至 Photon'
      b.append('全球搜尋「'+query+'」',small)
      b.onclick=()=>void online(query)
      results.append(b)
    }else if(!items.length)note('離線時可搜尋內建地點，或貼上緯度和經度。')
  }
  search.oninput=suggestions
  search.onfocus=suggestions
  search.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Enter'||e.key==='ArrowDown'){
      e.preventDefault()
      if(pending)return
      if(results.hidden||!results.querySelector('button'))suggestions()
      const first=results.querySelector('button')
      if(e.key==='Enter')first?.click()
      else first?.focus()
    }else if(e.key==='Escape'&&!results.hidden){
      e.preventDefault();stopSearch()
    }
  }
  dialog.addEventListener('pointerdown',event=>{
    if(!(event.target as HTMLElement).closest('.map-search'))stopSearch()
  })
  for(const id of ['lat','lon'])field(id).onchange=()=>{
    const p={lat:field('lat').valueAsNumber,lon:field('lon').valueAsNumber}
    if(validPosition(p))select(p,'自訂機位',true)
  }
  field('height').onchange=()=>next.height=field('height').value===''?null:field('height').valueAsNumber
  click('locate',()=>{
    if(!navigator.geolocation){message('瀏覽器無法使用定位，請輸入座標。');return}
    releaseGPS()
    const current=request
    el('locate').setAttribute('disabled','')
    message('正在取得裝置位置…')
    navigator.geolocation.getCurrentPosition(({coords})=>{
      if(request!==current||!dialog.open)return
      const position={lat:coords.latitude,lon:coords.longitude}
      if(!validPosition(position)){releaseGPS();message('此位置超出地圖範圍。');return}
      next.height=null
      select(position,'目前位置',true,18)
      accuracy=L.circle(latLng(position),{radius:coords.accuracy,color:'#3685e5',weight:1,fillOpacity:.14,interactive:false}).addTo(map)
      message('裝置回報定位精度約 ±'+Math.ceil(coords.accuracy)+' 公尺，藍圈為估計範圍。')
    },()=>{
      if(request!==current)return
      releaseGPS()
      message('無法取得目前位置，請改用座標或地圖。')
    },{enableHighAccuracy:true,maximumAge:0,timeout:15000})
  })
  el('placeForm').onsubmit=e=>{
    e.preventDefault()
    next.lat=field('lat').valueAsNumber;next.lon=field('lon').valueAsNumber
    next.height=field('height').value===''?null:field('height').valueAsNumber
    dialog.close()
    apply({...next},mode!=='local')
  }
  dialog.addEventListener('close',()=>{releaseGPS();detach();setOverlay(false);stopSearch()})
  return (shot:Shot)=>{
    next={...shot};failed=false
    if(!navigator.onLine)mode='local'
    unavailable.clear()
    search.value='';results.hidden=true
    dialog.showModal();dialog.scrollTop=0
    if(!map)initialize()
    else map.invalidateSize({animate:false})
    offline.refresh()
    updateFields();updateMarker();centre(17)
    showLayer();message(tip)
  }
}
