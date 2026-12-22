import { chromium, expect } from '@playwright/test'
import { pathToFileURL } from 'node:url'

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
})
try {
  const context = await browser.newContext({viewport: {width: 1366, height: 860}, timezoneId: 'Asia/Taipei'})
  await context.setOffline(true)
  const external = [], errors = []
  // Record attempts as well as successes. Report only the host, never a key or coordinates.
  context.on('request', request => {
    if (/^https?:/.test(request.url())) external.push(new URL(request.url()).host)
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(15000)
  await page.clock.setFixedTime(new Date('2026-05-21T10:10:37Z'))
  const el = id => page.locator('#' + id)
  const dialog = el('realityDialog')
  const submit = dialog.locator('button[type="submit"]')
  const sunset = page.locator('#set strong')
  const loaded = () => el('loading').waitFor({state: 'hidden', timeout: 25000})
  const open = async () => {
    await el('reality').click()
    await expect(dialog).toBeVisible()
  }
  const weather = {visibility: '35', pressure: '780', temperature: '27', humidity: '84'}
  const expectManual = async () => {
    await expect(el('terrainMode')).toHaveValue('basic')
    await expect(el('airMode')).toHaveValue('manual')
    await expect(el('airFields')).toBeVisible()
    for (const [id, value] of Object.entries(weather)) await expect(el(id)).toHaveValue(value)
  }

  await page.goto(pathToFileURL('LumaScope.html').href)
  await loaded()
  await expect(el('timeText')).toHaveText('18:10:37')
  await expect(el('refract')).toBeChecked()
  await expect(sunset).toHaveText(/^\d\d:\d\d:\d\d$/)
  const initialSet = await sunset.innerText()
  expect(external, 'The bundled location must start without network requests').toEqual([])

  // Save before changing display preferences. The bookmark should restore the
  // original shot time while the active environment settings stay in force.
  await el('save').click()
  await el('title').fill('氣象設定測試')
  await page.locator('#namingForm .primary').click()
  await el('plusSecond').click()
  await expect(el('timeText')).toHaveText('18:10:38')
  for (const id of ['buildings','aerial']) {
    await expect(el(id)).toBeChecked()
    await el(id).uncheck()
    await expect(el(id)).not.toBeChecked()
    await el(id).check()
    await expect(el(id)).toBeChecked()
    await el(id).uncheck()
  }
  await loaded()

  await open()
  await expect(el('airFields')).toBeHidden()
  await el('terrainMode').selectOption('google')
  await expect(el('googleSettings')).toBeVisible()
  await expect(el('mapsKey')).toHaveValue('')
  await expect(el('mapsKey')).toHaveJSProperty('required', true)
  await submit.click()
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('#mapsKey:invalid')).toBeVisible()
  await el('terrainMode').selectOption('basic')
  await expect(el('googleSettings')).toBeHidden()
  await el('airMode').selectOption('manual')
  for (const [id, value] of Object.entries(weather)) await el(id).fill(value)
  await submit.click()
  await expect(dialog).toBeHidden()
  await loaded()
  await expect(sunset).not.toHaveText(initialSet)
  await expect(sunset).toHaveText(/^\d\d:\d\d:\d\d$/)
  const measuredSet = await sunset.innerText()
  await expect(el('timeText')).toHaveText('18:10:38')

  await open()
  await expectManual()
  await el('visibility').fill('12')
  await el('pressure').fill('1010')
  await el('airMode').selectOption('standard')
  await el('terrainMode').selectOption('open')
  await dialog.locator('.close').click()
  await expect(dialog).toBeHidden()
  await expect(sunset).toHaveText(measuredSet)
  await open()
  await expectManual()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await el('saved').click()
  const item = page.locator('.saved-item').filter({hasText:'氣象設定測試'})
  await expect(item).toContainText('18:10:37')
  await item.locator('button').first().click()
  await loaded()
  await expect(el('timeText')).toHaveText('18:10:37')
  await expect(el('time')).toHaveValue('18:10:37')
  await expect(sunset).toHaveText(measuredSet)
  await expect(el('buildings')).not.toBeChecked()
  await expect(el('aerial')).not.toBeChecked()
  await open()
  await expectManual()
  expect(external, 'Offline settings must not trigger any external requests').toEqual([])
  expect(errors).toEqual([])
  console.log('Offline settings, weather, Google key validation and bookmark clock passed.')
} finally {
  await browser.close()
}
