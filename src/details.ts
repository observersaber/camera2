import {setWeather} from './astro'
import {imagery,type Imagery} from './imagery'

export type TerrainMode='open'|'basic'|'plateau'|'google'
export const settings={
  mode:'open' as TerrainMode,
  key:'',visibility:85,buildings:true,aerial:true,
  weather:null as null|{temperature:number;pressure:number;humidity:number}
}
export const modeNames:Record<TerrainMode,string>={open:'全球 3D',basic:'基礎地景',plateau:'PLATEAU',google:'實景 3D'}
const instructions:Record<TerrainMode,string>={
  open:'依機位連網載入地形、建物、道路、水域及影像。樓高缺漏時以輪廓面積估計，外牆材質為模擬。綠燈表示圖層載入，橘燈表示載入中或資料不完整。',
  basic:'使用原有地形與內建建物。選擇未隨附的地區時，仍會連網取得基本高程。',
  plateau:'用 CesiumJS 疊加日本國土交通省提供的城市建築。涵蓋範圍與材質依城市而異。此模式只提示地形遮擋。若當地缺少資料，保留全球 3D 地景。',
  google:'用 CesiumJS 載入 Google Photorealistic 3D Tiles。實景影像的光影與拍攝日期固定。模型與相機海拔可能有落差，可在「變更地點」修正海拔。'
}
const el=(id:string)=>document.getElementById(id)!
const field=(id:string)=>el(id) as HTMLInputElement
export function detailControls(apply:(reload:boolean,keepTerrain?:boolean)=>void){
  const modal=el('realityDialog') as HTMLDialogElement
  const mode=field('terrainMode'),key=field('mapsKey')
  function fields(){
    el('modeHelp').textContent=instructions[mode.value as TerrainMode]
    key.required=mode.value==='google'
    key.disabled=!key.required
    el('googleSettings').hidden=!key.required
    el('reloadDetail').hidden=mode.value!==settings.mode||key.value.trim()!==settings.key
    const standard=field('airMode').value==='standard'
    const air=el('airFields') as HTMLFieldSetElement
    air.hidden=air.disabled=standard
  }
  function open(){
    mode.value=settings.mode;key.value=settings.key;key.setCustomValidity('')
    field('visibility').value=String(settings.visibility)
    field('airMode').value=settings.weather?'manual':'standard'
    for(const [id,v] of Object.entries(settings.weather??{pressure:1013,temperature:15,humidity:60}))field(id).value=String(v)
    fields();modal.showModal()
  }
  el('reality').onclick=el('detailsButton').onclick=open
  mode.onchange=field('airMode').onchange=fields
  key.oninput=()=>{key.setCustomValidity('');fields()}
  modal.addEventListener('close',()=>key.value='')
  el('reloadDetail').onclick=()=>{modal.close();apply(true)}
  el('realityForm').onsubmit=event=>{
    event.preventDefault()
    const next=mode.value as TerrainMode,api=next==='google'?key.value.trim():''
    if(next==='google'&&!api){key.setCustomValidity('請輸入金鑰');key.reportValidity();return}
    const reload=next!==settings.mode||api!==settings.key
    const keepTerrain=next!=='basic'&&settings.mode!=='basic'
    settings.key=api;settings.mode=next
    settings.visibility=field('visibility').valueAsNumber
    settings.weather=field('airMode').value==='manual'?{
      pressure:field('pressure').valueAsNumber,temperature:field('temperature').valueAsNumber,humidity:field('humidity').valueAsNumber
    }:null
    setWeather(settings.weather)
    modal.close();apply(reload,keepTerrain)
  }
  for(const id of ['buildings','aerial'] as const)field(id).onchange=()=>{
    settings[id]=field(id).checked
    apply(false)
  }
}
export function imageryCredit(source:Imagery){
  if(source==='satellite')return 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016) · CC BY 4.0'
  if(source==='JP')return '国土地理院・地理院タイルを加工'
  return imagery[source].credit
}
export function showCredit(source:Imagery|undefined,refined:boolean){
  const target=el('sceneCredits')
  target.replaceChildren()
  function add(text:string,href:string){
    const a=document.createElement('a')
    a.href=href;a.textContent=text;a.target='_blank';a.rel='noopener'
    if(target.childNodes.length)target.append(' · ')
    target.append(a)
  }
  if(refined)add('© Mapterhorn','https://mapterhorn.com/attribution/')
  if(source)add(imageryCredit(source),imagery[source].link)
  target.hidden=!target.childNodes.length
}
