// Optional live check. Fetches open Tokyo data and Cesium. Google is always mocked.
import {chromium,expect} from '@playwright/test'
import {pathToFileURL} from 'node:url'
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',args:['--enable-unsafe-swiftshader']})
try{
  const page=await browser.newPage({viewport:{width:1366,height:768}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.name))
  let requests=0
  await page.route('https://tile.googleapis.com/**',route=>{
    requests++
    return route.fulfill({status:403,headers:{'access-control-allow-origin':'*'},json:{error:{message:'Test refusal'}}})
  })
  await page.clock.setFixedTime(new Date('2026-05-21T07:30:12Z'))
  const el=id=>page.locator('#'+id)
  const submit=()=>page.locator('#realityForm .primary').click()
  await page.goto(process.argv.includes('--dev')?'http://127.0.0.1:5173/':pathToFileURL('LumaScope.html').href)
  await el('loading').waitFor({state:'hidden'})
  await el('location').click()
  await page.locator('.presets button').filter({hasText:'東京・芝公園'}).click()
  await page.locator('#placeForm .primary').click()
  await expect(el('placeName')).toHaveText('東京・芝公園',{timeout:25000})
  await expect(el('sourceSummary')).toContainText('向量圖磚',{timeout:30000})
  await el('reality').click()
  await el('terrainMode').selectOption('plateau')
  await submit()
  await expect(el('meshCredits')).toBeVisible({timeout:45000})
  await expect(el('meshBrand')).toContainText('PLATEAU')
  await expect(el('sourceSummary')).toContainText('PLATEAU 城市模型')
  await expect(page.locator('#tiles canvas')).toBeVisible()
  const download=page.waitForEvent('download')
  await el('export').click()
  expect((await download).suggestedFilename()).toMatch(/153012-28mm\.png$/)
  expect(await (await download).failure()).toBeNull()
  expect(requests).toBe(0)
  await el('reality').click()
  await el('terrainMode').selectOption('google')
  await el('mapsKey').fill('intercepted-by-playwright')
  await submit()
  await expect(el('sourceSummary')).toContainText('已保留開放圖資',{timeout:15000})
  await expect(el('modeLabel')).toHaveText('全球 3D')
  await expect(el('export')).toBeEnabled()
  expect(requests).toBe(1)
  expect(errors).toEqual([])
  console.log('Tokyo open data, live PLATEAU, PNG download and mocked Google fallback passed.')
}finally{await browser.close()}
