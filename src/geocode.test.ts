import {afterEach,expect,it,vi} from 'vitest'

const point=(name:string, coordinates:unknown[], extra={})=>({
  type:'Feature', geometry:{type:'Point',coordinates},properties:{name,...extra},
})
const result=(...features:unknown[])=>Response.json({type:'FeatureCollection',features})
const signal=()=>new AbortController().signal

afterEach(()=>{
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('keeps blank and coordinate searches local and skips cancelled submissions',async()=>{
  const fetcher=vi.fn()
  vi.stubGlobal('fetch',fetcher)
  const {geocode}=await import('./geocode')
  expect(await geocode('  ',signal())).toEqual([])
  expect(await geocode('25.03，121.57',signal())).toEqual([
    {lat:25.03,lon:121.57,kind:'座標',name:'自訂機位',zoom:19},
  ])
  await expect(geocode('Tokyo',AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'})
  expect(fetcher).not.toHaveBeenCalled()
})

it('resolves a translated landmark through Photon, omits camera data and reuses the latest match',async()=>{
  const fetcher=vi.fn().mockResolvedValue(result(point('Tokyo Tower',[139.745536,35.6584491],{city:'Tokyo',country:'Japan'})))
  vi.stubGlobal('fetch',fetcher)
  const {geocode}=await import('./geocode')
  const first=await geocode(' 東京鐵塔 ',signal())
  expect(first).toEqual([{name:'Tokyo Tower',lat:35.6584491,lon:139.745536,kind:'Tokyo · Japan',zoom:17}])
  expect(fetcher).toHaveBeenCalledWith('https://photon.komoot.io/api/?q=Tokyo+Tower&limit=6&lang=en',
    expect.objectContaining({credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'}))
  expect(await geocode('Tokyo Tower',signal())).toEqual(first)
  await expect(geocode('Paris',signal())).rejects.toThrow('稍候')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('filters invalid coordinates and duplicates, preserving GeoJSON order and up to six distinct spots',async()=>{
  const paris=point('Eiffel Tower',[2.2945006,48.8582599],{city:'Paris',country:'France'})
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(result(null,{},point('Bad',[null,10]),point('Bad',[200,45]),
    point('Bad',[0,89]),point('Bad',[0,'0']),paris,paris,
    ...Array.from({length:8},(_,i)=>point('City '+i,[i,10],{type:'city',country:'France'})))))
  const {geocode}=await import('./geocode')
  const items=await geocode('Eiffel Tower',signal())
  expect(items).toHaveLength(6)
  expect(items[0]).toEqual({name:'Eiffel Tower',kind:'Paris · France',lon:2.2945006,lat:48.8582599,zoom:17})
  expect(items[1]).toMatchObject({name:'City 0',kind:'France',zoom:12})
})

it('passes local-script names without requesting an unsupported language',async()=>{
  const fetcher=vi.fn().mockResolvedValue(result())
  vi.stubGlobal('fetch',fetcher)
  const {geocode}=await import('./geocode')
  expect(await geocode('台南市',signal())).toEqual([])
  const params=new URL(fetcher.mock.calls[0][0]).searchParams
  expect(params.get('q')).toBe('台南市')
  expect(params.has('lang')).toBe(false)
})

it.each([
  new Response('Unavailable',{status:503}), Response.json({error:'bad request'}),
  result(point('Broken',[1,null])),new Response('<html>not JSON</html>'),
])('rejects upstream failures and invalid payloads',async(response)=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response))
  const {geocode}=await import('./geocode')
  await expect(geocode('Test',signal())).rejects.toThrow()
})

it('ignores a response cancelled during JSON decoding',async()=>{
  const controller=new AbortController()
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>{
    controller.abort()
    return {type:'FeatureCollection',features:[point('Paris',[2.35,48.85])]}
  }}))
  const {geocode}=await import('./geocode')
  await expect(geocode('Paris',controller.signal)).rejects.toMatchObject({name:'AbortError'})
})
