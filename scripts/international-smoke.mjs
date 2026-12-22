import {chromium,expect} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

const tile=readFileSync('public/terrain/12-3427-1750.png')
// MVT v2 with an empty "water" layer and an extent of 4096.
const vector=Buffer.from('1a0c0a0577617465722880207802','hex')
const planet='https://tiles.openfreemap.org/planet'
const paris={lat:48.8583701,lon:2.2944813}
const photon={
  type:'FeatureCollection',
  features:[{
    type:'Feature',geometry:{type:'Point',coordinates:[paris.lon,paris.lat]},
    properties:{name:'Eiffel Tower',city:'Paris',country:'France',countrycode:'FR',type:'house'}
  }]
}
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',args:['--enable-unsafe-swiftshader']})
try{
  const page=await browser.newPage({viewport:{width:1366,height:768}})
  const errors=[],queries=[],images=[]
  const unavailable=new Set()
  page.on('pageerror',error=>errors.push(error.message))
  await page.route(/^https?:\/\//,async route=>{
    const url=new URL(route.request().url())
    const headers={'access-control-allow-origin':'*'}
    if(url.hostname==='photon.komoot.io'){
      queries.push(url.searchParams.get('q'))
      return route.fulfill({headers,json:photon})
    }
    if(url.hostname==='tiles.openfreemap.org'){
      if(url.pathname==='/planet')return route.fulfill({headers,json:{tiles:[planet+'/mock/{z}/{x}/{y}.pbf']}})
      return route.fulfill({headers,contentType:'application/vnd.mapbox-vector-tile',body:vector})
    }
    images.push(url)
    if(unavailable.has(url.hostname))return route.fulfill({status:503,headers,body:''})
    return route.fulfill({headers,contentType:'image/png',body:tile})
  })
  await page.goto(pathToFileURL('LumaScope.html').href)
  const el=id=>page.locator('#'+id)
  const search=el('mapSearch'),picker=el('picker')
  const mode=name=>page.locator('[data-mode="'+name+'"]')
  const coords=async()=>({lat:Number(await el('lat').inputValue()),lon:Number(await el('lon').inputValue())})
  const preset=i=>page.locator('.presets button').nth(i).click()
  const selectCoordinates=async(lat,lon)=>{
    await search.fill(lat+', '+lon)
    await search.press('Enter')
    await expect.poll(coords).toEqual({lat,lon})
  }
  async function checkPhoto(host){
    const point=await coords()
    const start=images.length
    await expect(mode('photo')).toBeEnabled()
    await mode('photo').click()
    await expect(mode('photo')).toHaveAttribute('aria-pressed','true')
    const origin='https://'+host
    await expect.poll(()=>images.slice(start).some(url=>url.origin===origin),{message:'Missing imagery request to '+host}).toBe(true)
    const raster=picker.locator('img.leaflet-tile-loaded[src^="'+origin+'/"]').first()
    await expect(raster).toBeVisible()
    await expect(raster).toHaveJSProperty('naturalWidth',256)
    if(host==='wmts.nlsc.gov.tw')await expect(raster).toHaveAttribute('src',/\/PHOTO2\//)
    expect(await coords()).toEqual(point)
    if(host==='tiles.maps.eox.at'){
      await expect(el('satelliteCredit')).toBeVisible()
      await expect(el('imageScaleHint')).toBeHidden()
      await el('closer').click()
      await expect(el('imageScaleHint')).toBeVisible()
      await el('imageScaleHint').click()
      await expect(el('imageScaleHint')).toBeHidden()
      expect(await coords()).toEqual(point)
    }

    if(host==='data.geopf.fr'){
      const trails=el('showTrails')
      await expect(trails).toBeVisible()
      const initial=await trails.getAttribute('aria-pressed')
      expect(['true','false']).toContain(initial)
      for(const state of [initial!=='true',initial==='true']){
        await trails.click()
        await expect(trails).toHaveAttribute('aria-pressed',String(state))
        const overlay=picker.locator('canvas.leaflet-tile-loaded')
        if(state)await expect(overlay.first()).toBeVisible()
        else await expect(overlay.first()).toBeHidden()
        await expect(raster).toBeVisible()
        expect(await coords()).toEqual(point)
      }
    }
    await mode('street').click()
    await expect(mode('street')).toHaveAttribute('aria-pressed','true')
    if(host==='wmts.nlsc.gov.tw')await expect(picker.locator('img.leaflet-tile-loaded[src*="/EMAP/"]').first()).toBeVisible()
    else await expect(picker.locator('canvas.leaflet-tile-loaded').first()).toBeVisible()
    expect(await coords()).toEqual(point)
  }
  await el('loading').waitFor({state:'hidden',timeout:20000})
  await el('location').click()
  await expect(el('changePlace')).toBeVisible()
  const taipei=await coords()
  await search.pressSequentially('Eiffel Tower',{delay:25})
  // Allow debounced handlers to fire before verifying the explicit-submit boundary.
  await page.waitForTimeout(1000)
  expect(queries).toEqual([])
  await search.press('Enter')
  const result=el('mapResults').locator('button').filter({hasText:'Eiffel Tower'})
  await expect(result).toBeVisible()
  expect(queries).toEqual(['Eiffel Tower'])
  expect(await coords()).toEqual(taipei)
  await result.click()
  await expect.poll(coords).toEqual(paris)
  await checkPhoto('data.geopf.fr')
  await preset(4)
  await checkPhoto('cyberjapandata.gsi.go.jp')
  await preset(5)
  await checkPhoto('wmts.geo.admin.ch')
  await selectCoordinates(40.6892,-74.0445)
  await checkPhoto('basemap.nationalmap.gov')
  await selectCoordinates(-33.867,151.22)
  await checkPhoto('tiles.maps.eox.at')
  await preset(0)
  await expect.poll(coords).toEqual(taipei)
  await checkPhoto('wmts.nlsc.gov.tw')
  // Use fresh tiles so an earlier successful raster is not reused by the browser.
  await selectCoordinates(35.6584491,139.745536)
  unavailable.add('cyberjapandata.gsi.go.jp')
  const before=await coords()
  await mode('photo').click()
  await expect(el('satelliteCredit')).toBeVisible()
  await expect(picker.locator('img.leaflet-tile-loaded[src^="https://tiles.maps.eox.at/"]').first()).toBeVisible()
  expect(await coords()).toEqual(before)
  unavailable.add('tiles.maps.eox.at')
  await mode('street').click()
  await selectCoordinates(34.6937,135.5023)
  const osaka=await coords()
  await mode('photo').click()
  await expect(mode('street')).toHaveAttribute('aria-pressed','true')
  expect(await coords()).toEqual(osaka)
  expect(queries).toEqual(['Eiffel Tower'])
  expect(errors).toEqual([])
  console.log('Mocked international search, six imagery providers, overlay and coordinate retention passed.')
}finally{
  await browser.close()
}
