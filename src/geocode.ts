import {parseCoordinates, validPosition, type Spot} from './locations'

type SearchSpot = Spot & {zoom:number}
const endpoint = 'https://photon.komoot.io/api/'
// Photon's public instance indexes local names and English, but no Chinese translations.
// Use names, never saved coordinates, for common translated landmark searches.
const aliases = new Map([
  ['東京鐵塔','Tokyo Tower'], ['東京塔','Tokyo Tower'], ['东京铁塔','Tokyo Tower'],
  ['東京晴空塔','Tokyo Skytree'], ['晴空塔','Tokyo Skytree'],
  ['巴黎鐵塔','Eiffel Tower'], ['艾菲爾鐵塔','Eiffel Tower'], ['艾菲爾塔','Eiffel Tower'],
  ['自由女神像','Statue of Liberty'], ['雪梨歌劇院','Sydney Opera House'],
  ['倫敦','London'], ['巴黎','Paris'], ['紐約','New York City'], ['馬特洪峰','Matterhorn'],
])

const text = (value:unknown) => typeof value === 'string' ? value.trim() : ''
function record(value:unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function unpack(data:unknown):SearchSpot[] {
  if(!record(data) || data.type!=='FeatureCollection' || !Array.isArray(data.features))
    throw new Error('無法解析地名搜尋結果')
  const spots:SearchSpot[]=[]
  for(const item of data.features) {
    if(!record(item) || item.type!=='Feature' || !record(item.geometry) || !record(item.properties))continue
    const {geometry:g,properties:p}=item
    if(g.type!=='Point' || !Array.isArray(g.coordinates))continue
    const [lon,lat]=g.coordinates
    if(typeof lon!=='number' || typeof lat!=='number' || !validPosition({lon,lat}))continue
    const street=text(p.street)
    const name=text(p.name) || (street && [street,text(p.housenumber)].join(' ').trim())
    if(!name || spots.some(s=>s.lat===lat && s.lon===lon && s.name===name))continue
    const city=[p.city,p.district,p.county,p.state].map(text).find(s=>s && s!==name)
    const country=text(p.country) || text(p.countrycode)
    const kind=[city,country].filter(s=>s && s!==name).join(' · ') || '線上地點'
    const zoom=p.type==='country'?5 : p.type==='state'?8 : p.type==='city'?12 :
      p.type==='county'?11 : p.type==='district'||p.type==='street'?15 : 17
    spots.push({lat,lon,name,kind,zoom})
    if(spots.length===6)break
  }
  if(data.features.length && !spots.length)throw new Error('搜尋結果缺少有效座標或地名')
  return spots
}

let nextRequest=0
let recent:{query:string;spots:SearchSpot[]}|undefined

/** Call on explicit submit only. The public Photon demo is for occasional searches. */
export async function geocode(query:string,signal:AbortSignal):Promise<SearchSpot[]> {
  signal.throwIfAborted()
  const term=query.trim().replace(/\s+/g,' ')
  if(!term)return []
  const pair=parseCoordinates(term)
  if(pair)return [{...pair,name:'自訂機位',kind:'座標',zoom:19}]
  const q=aliases.get(term)??term
  if(recent?.query===q)return recent.spots.map(s=>({...s}))
  if(Date.now()<nextRequest)throw new Error('請稍候再搜尋')
  nextRequest=Date.now()+1000

  const params=new URLSearchParams({q,limit:'6'})
  if(/^[\x20-\x7e]+$/.test(q))params.set('lang','en')
  const request=AbortSignal.any([signal,AbortSignal.timeout(10000)])
  const response=await fetch(endpoint+'?'+params,{
    signal:request, credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',
  })
  request.throwIfAborted()
  if(!response.ok)throw new Error('地名搜尋服務無法使用（'+response.status+'）')
  const data:unknown=await response.json()
  request.throwIfAborted()
  const spots=unpack(data)
  recent={query:q,spots}
  return spots.map(s=>({...s}))
}
