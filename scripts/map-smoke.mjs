import {chromium,expect} from '@playwright/test'
import {pathToFileURL} from 'node:url'

const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',args:['--enable-unsafe-swiftshader']})
try{
  const page=await browser.newPage({viewport:{width:1366,height:768}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.context().setOffline(true)
  await page.goto(pathToFileURL('LumaScope.html').href)
  const el=id=>page.locator('#'+id)
  const click=id=>el(id).click()
  const dialog=el('changePlace'),picker=el('picker'),pin=picker.locator('.camera-pin')
  const coords=async()=>({
    lat:Number(await el('lat').inputValue()),
    lon:Number(await el('lon').inputValue())
  })
  const open=async()=>{
    await click('location')
    await expect(dialog).toBeVisible()
    await expect(picker).toHaveClass(/leaflet-container/)
    await expect(pin).toBeVisible()
    await picker.scrollIntoViewIfNeeded()
  }
  const cancel=async()=>{
    await dialog.locator('button.close').click()
    await expect(dialog).toBeHidden()
  }
  const eastMetres=(a,b)=>(b.lon-a.lon)*111320*Math.cos(a.lat*Math.PI/180)
  async function checkNudge(){
    const start=await coords()
    await click('nudgeEast')
    await expect.poll(async()=>eastMetres(start,await coords())).toBeCloseTo(1,1)
    const east=await coords()
    expect(east.lat).toBeCloseTo(start.lat,7)
    await click('nudgeWest')
    await expect.poll(async()=>eastMetres(east,await coords())).toBeCloseTo(-1,1)
    await expect.poll(coords).toEqual(start)
  }
  const drag=async(x,y,dx,dy)=>{
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x+dx,y+dy,{steps:12})
    // Release after Leaflet's inertia window so the map has a stable endpoint.
    await page.waitForTimeout(120)
    await page.mouse.up()
  }
  const pinX=async()=>{
    const mapBox=await picker.boundingBox(),marker=await pin.boundingBox()
    return marker.x+marker.width/2-mapBox.x
  }
  await el('loading').waitFor({state:'hidden',timeout:20000})
  const displayed=await el('coords').innerText()
  await open()
  const original=await coords()
  await checkNudge()
  await picker.press('Shift+ArrowUp')
  expect(((await coords()).lat-original.lat)*110773).toBeCloseTo(10,1)
  await picker.press('Shift+ArrowDown')
  expect(await coords()).toEqual(original)
  await click('further')
  await expect(picker).not.toHaveClass(/leaflet-zoom-anim/)
  await click('closer')
  await expect(picker).not.toHaveClass(/leaflet-zoom-anim/)
  await expect.poll(coords).toEqual(original)

  await picker.scrollIntoViewIfNeeded()
  const map=await picker.boundingBox()
  const anchor=await pinX()
  await drag(map.x+map.width*.22,map.y+map.height*.58,64,0)
  await expect.poll(pinX).toBeGreaterThan(anchor+35)
  expect(await coords()).toEqual(original)
  await click('recenter')
  await expect.poll(async()=>Math.abs(await pinX()-anchor)).toBeLessThan(4)
  expect(await coords()).toEqual(original)

  await picker.click({position:{x:Math.round(map.width*.69),y:Math.round(map.height*.37)}})
  await expect.poll(async()=>(await coords()).lon).toBeGreaterThan(original.lon)
  const selected=await coords()
  expect(selected.lat).toBeGreaterThan(original.lat)
  await click('recenter')
  await expect.poll(async()=>Math.abs(await pinX()-anchor)).toBeLessThan(4)
  await picker.scrollIntoViewIfNeeded()
  const marker=await pin.boundingBox()
  await drag(marker.x+marker.width/2,marker.y+marker.height/2,-54,30)
  await expect.poll(async()=>(await coords()).lon).toBeLessThan(selected.lon)
  expect((await coords()).lat).toBeLessThan(selected.lat)
  await cancel()
  await expect(el('coords')).toHaveText(displayed)

  await open()
  await expect.poll(coords).toEqual(original)
  await el('mapSearch').fill('六巨石')
  await expect(el('mapResults').locator('button').first()).toContainText('六巨石')
  await el('mapSearch').press('Enter')
  expect(await coords()).not.toEqual(original)
  await el('mapSearch').fill(displayed)
  await el('mapSearch').press('Enter')
  await expect.poll(coords).toEqual(original)
  const wanted={lat:25.0345678,lon:121.5689012}
  await el('mapSearch').fill('25.0345678, 121.5689012')
  await el('mapSearch').press('Enter')
  await expect.poll(coords).toEqual(wanted)
  await expect(dialog).toBeVisible()
  await el('height').fill('157')
  await el('height').press('Tab')
  await page.locator('#placeForm .primary').click()
  await expect(dialog).toBeHidden()
  await el('loading').waitFor({state:'hidden',timeout:20000})
  await expect(el('coords')).toContainText('25.0345678')
  await expect(el('coords')).toContainText('121.5689012')
  await expect(el('elevation')).toHaveText('157 m')

  await page.setViewportSize({width:390,height:844})
  await open()
  await expect.poll(coords).toEqual(wanted)
  await expect(el('height')).toHaveValue('157')
  expect(await dialog.evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
  const mobileMap=await picker.boundingBox()
  expect(mobileMap.x).toBeGreaterThanOrEqual(0)
  expect(mobileMap.x+mobileMap.width).toBeLessThanOrEqual(390)
  await checkNudge()
  await cancel()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  expect(errors).toEqual([])
  console.log('Offline map selection, one-metre adjustments, pan, drag and mobile layout passed.')
}finally{
  await browser.close()
}
