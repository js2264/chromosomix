/**
 * A track's limits on autoscale following its lane (§8.8), in headless
 * Chromium on the yeast tracks demo (the 1D browser), then beside the micro-C
 * map: ATAC's row on the Tracks card opened and put on autoscale with its `⇅`,
 * the boxes and the line under them reading the range the lane is drawn on;
 * a zoom out and a pan along the ruler, the row following each; a ceiling
 * typed, the row clipped and staying put through a pan; `⇅` again, the row
 * following once more; and beside the map, in a tab of its own, ATAC's row
 * reading the range of the lanes under and beside the square, then the map
 * zoomed and panned and the row following.
 *
 * The row's boxes and line are printed at every step, beside the shot that
 * shows the lane's own range under its name — which is what they must agree
 * with. They used to read the bigWig header's whole-genome range — `0.16 –
 * 1599` for this demo's ATAC — for the whole of a session.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-limits-follow.mjs [out-dir]     # lf01 … lf09
 */

import { join } from 'node:path'

import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const WIDTH = 1600
const HEIGHT = 1000
const g = await gallery(OUT, { width: WIDTH, height: HEIGHT })
let page = g.page

const shot = async (name, options = {}) => {
  await page.screenshot({ path: join(OUT, `${name}.png`), ...options })
  console.log(`wrote ${name}.png`)
}

/** A row's boxes, foot then head, and the line under them. */
const rowSays = (id) =>
  page.evaluate((wanted) => {
    const row = [...document.querySelectorAll(`.ann-row[data-id="${wanted}"]`)].find((node) => node.offsetParent !== null)
    if (row === undefined) return 'no row'
    const boxes = [...row.querySelectorAll('.ann-limits input:not(.input-centre)')].map((box) => box.value)
    const note = row.querySelector('.ann-limits')?.parentElement?.querySelector('.clip-note')?.textContent ?? ''
    return `[${boxes.join(' | ')}] · ${note}`
  }, id)

const log = async (what, id) => console.log(what.padEnd(26), await rowSays(id))

/** Press the first visible button whose title starts with `title`. */
async function press(title) {
  for (const button of await page.locator(`button[title^="${title}"]`).all()) {
    if (await button.isVisible()) {
      await button.click()
      await sleep(800)
      return true
    }
  }
  return false
}

/** A row on the Tracks card, visible, with its settings open. */
async function openRow(id) {
  const row = () => page.locator(`.ann-row[data-id="${id}"]`).filter({ visible: true }).first()
  await row().waitFor({ timeout: 30000 })
  await row().scrollIntoViewIfNeeded()
  if ((await row().locator('.ann-limits').count()) === 0) {
    await row().locator('.ann-more').click()
    await sleep(600)
  }
  return row()
}

/** The pointer off every canvas, so no tooltip or crosshair stands in the shot. */
const away = async () => {
  await page.mouse.move(WIDTH - 4, HEIGHT - 4)
  await sleep(300)
}

/** The row and the lanes beside it, in one picture. */
async function shotRowAndLanes(name, id, canvasSelector) {
  await away()
  const row = page.locator(`.ann-row[data-id="${id}"]`).filter({ visible: true }).first()
  const rowBox = await row.boundingBox()
  const canvas = await page.locator(canvasSelector).first().boundingBox()
  if (rowBox === null || canvas === null) {
    await shot(name)
    return
  }
  const x = Math.max(0, Math.min(rowBox.x, canvas.x) - 8)
  const y = Math.max(0, Math.min(rowBox.y, canvas.y) - 8)
  const right = Math.min(WIDTH, Math.max(rowBox.x + rowBox.width, canvas.x + canvas.width) + 8)
  const bottom = Math.min(HEIGHT, Math.max(rowBox.y + rowBox.height, canvas.y + canvas.height) + 8)
  await shot(name, { clip: { x, y, width: right - x, height: bottom - y } })
}

/** A drag in steps from `from`, by `dx` across and `dy` down. */
async function drag(from, dx, dy = 0) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let k = 1; k <= 12; k++) {
    await page.mouse.move(from.x + (dx * k) / 12, from.y + (dy * k) / 12)
    await sleep(30)
  }
  await page.mouse.up()
  await sleep(3000)
}

// --- The 1D browser -------------------------------------------------------

await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_tracks.chromosomix.json`)
await page.waitForSelector('.browser-canvas', { timeout: 180000 })
await sleep(8000)
await press('Show the Annotations panel')
const atac = await openRow('demo-atac')
await log('as the demo opens it', 'demo-atac')
// The demo opens ATAC clipped at 50; back to auto, as the linear tracks example has it.
await atac.locator('.clip-auto').click()
await sleep(2500)
await log('on autoscale', 'demo-atac')
await shotRowAndLanes('lf01-browser-auto', 'demo-atac', '.browser-canvas')

// Out: a wider window, more of the genome's peaks in it.
const browser = await page.locator('.browser-canvas').first().boundingBox()
await page.mouse.move(browser.x + browser.width * 0.6, browser.y + 200)
for (let k = 0; k < 6; k++) {
  await page.mouse.wheel(0, 240)
  await sleep(200)
}
await sleep(3000)
await log('zoomed out', 'demo-atac')
await shotRowAndLanes('lf02-browser-zoomed-out', 'demo-atac', '.browser-canvas')

// Along the ruler, which is what pans the browser: a drag on a lane moves its ceiling.
const ruler = { x: browser.x + browser.width * 0.75, y: browser.y + 40 }
await drag(ruler, -420)
await log('panned along the ruler', 'demo-atac')
await shotRowAndLanes('lf03-browser-panned', 'demo-atac', '.browser-canvas')

// A ceiling typed: clipped, and no longer following.
const head = page.locator('.ann-row[data-id="demo-atac"] .ann-limits input:not(.input-centre)').filter({ visible: true }).nth(1)
await head.click()
await head.fill('30')
await head.press('Enter')
await sleep(2000)
await log('ceiling typed, 30', 'demo-atac')
await drag({ x: browser.x + browser.width * 0.4, y: browser.y + 40 }, 420)
await log('clipped, then panned', 'demo-atac')
await shotRowAndLanes('lf04-browser-clipped-panned', 'demo-atac', '.browser-canvas')

// Back to auto: following again.
await page.locator('.ann-row[data-id="demo-atac"] .clip-auto').filter({ visible: true }).first().click()
await sleep(2500)
await log('auto again', 'demo-atac')
await shotRowAndLanes('lf05-browser-auto-again', 'demo-atac', '.browser-canvas')
await away()
await shot('lf06-browser-whole-page')

// --- Beside a map, in a tab of its own ------------------------------------

page = await g.browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
page.on('pageerror', (error) => g.errors.push(String(error)))
await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_microC.chromosomix.json`)
await page.waitForSelector('.heatmap-canvas', { timeout: 180000 })
await sleep(8000)
await press('Show the Annotations panel')
const rows = await page.evaluate(() =>
  [...document.querySelectorAll('.ann-row')].map((row) => [row.getAttribute('data-id'), row.querySelector('.ann-name')?.value ?? '']),
)
console.log('rows beside the map:', rows.map(([id, label]) => `${label} (${id})`).join(' · '))
const atacId = rows.find(([, label]) => /atac/i.test(label) && !/peak/i.test(label))?.[0] ?? null
if (atacId === null) {
  console.log('no ATAC row beside the map')
} else {
  const row = await openRow(atacId)
  if ((await row.locator('.clip-auto:not([disabled])').count()) > 0) {
    await row.locator('.clip-auto').click()
    await sleep(2500)
  }
  await log('beside the map', atacId)
  await away()
  await shot('lf07-map-row')
  const map = await page.locator('.heatmap-canvas').first().boundingBox()
  await page.mouse.move(map.x + map.width * 0.5, map.y + map.height * 0.5)
  for (let k = 0; k < 4; k++) {
    await page.mouse.wheel(0, -240)
    await sleep(250)
  }
  await sleep(4000)
  await log('map zoomed in', atacId)
  await away()
  await shot('lf08-map-zoomed')
  await drag({ x: map.x + map.width * 0.6, y: map.y + map.height * 0.6 }, -220, -220)
  await log('map panned', atacId)
  await away()
  await shot('lf09-map-panned')
}

if (g.errors.length === 0) console.log('no page errors')
await g.close()
