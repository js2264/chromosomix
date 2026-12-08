/**
 * A map, its tracks and the `+` under them fit the window (§7.2), on the yeast
 * micro-C example, at 1600 × 900 with the General and Aesthetics columns open;
 * and so do the map drawn round, the whole metagenome and the tables (§5.1,
 * §7.6), on the mock community and the yeast example.
 *
 * A second tab of the same browser lands on the picker with the offer to
 * restore the first one's tabs up, and the yeast example is opened under it:
 * the map, its seven tracks and the `+` under them in the window, the map made
 * smaller by the banner's height and, the window being too short for the map at
 * its smallest and its tracks, the tracks drawn at a share of their heights.
 * Then the banner dismissed, the map and its tracks given the height back; a
 * deck of one row, which fits as the single map does; a second row, every row
 * at the first row's size and the page scrolling to it; and the single map in a
 * window tall enough for it, the tracks at their own heights.
 *
 * Then a third tab, with the dev features on (§29) and the offer up again: the
 * mock community's Genomes table under it, the table's foot and its last rows in
 * the window; its genomes drawn round, the circle's foot in the window; the
 * whole metagenome's square, which no frame holds; the yeast map's Chromosomes
 * table; the offer dismissed, the table taller by its height; and the circle
 * again, larger by as much.
 *
 * Each picture is the whole window, and the line under it prints how far the
 * content area scrolls (`0` is a page that fits), where the `+` under the map
 * ends against the bottom of the content area, and where a table's or a
 * circle's foot does.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-map-fit.mjs [out-dir]     # mf01 … mf12
 */

import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const g = await gallery(OUT, { width: 1600, height: 900 })
let { page } = g

/** The window as it is, and a line on whether it fits. */
async function window_(name) {
  await page.mouse.move(800, 10)
  await sleep(400)
  const fit = await page.evaluate(() => {
    const content = document.querySelector('.content')
    const shown = content.getBoundingClientRect().top + content.clientTop + content.clientHeight
    const first = (selector) =>
      [...document.querySelectorAll(selector)].map((node) => node.getBoundingClientRect()).find((box) => box.height > 0)
    const plus = first('.deck-grow.is-below')
    const table = first('.table')
    const circle = first('.circle-wrap')
    const maps = [...document.querySelectorAll('.heatmap-wrap')]
      .map((node) => Math.round(node.getBoundingClientRect().height))
      .filter((height) => height > 0)
    return {
      scrolls: content.scrollHeight - content.clientHeight,
      plus: plus === undefined ? null : Math.round(shown - plus.bottom),
      table: table === undefined ? null : [Math.round(table.height), Math.round(shown - table.bottom)],
      circle: circle === undefined ? null : [Math.round(circle.height), Math.round(shown - circle.bottom)],
      maps,
      offer: document.querySelector('.restore-banner') !== null,
    }
  })
  await page.screenshot({ path: `${OUT}/${name}.png` })
  const parts = [`scrolls ${fit.scrolls}px`]
  if (fit.plus !== null) parts.push(`the + ends ${fit.plus}px above the content's foot`)
  if (fit.table !== null) parts.push(`the table ${fit.table[0]}px tall, its foot ${fit.table[1]}px above the content's`)
  if (fit.circle !== null) parts.push(`the circle ${fit.circle[0]}px tall, its foot ${fit.circle[1]}px above the content's`)
  if (fit.maps.length > 0) parts.push(`maps ${fit.maps.join(', ')}px`)
  parts.push(fit.offer ? 'the offer up' : 'no offer')
  console.log(`wrote ${name}.png — ${parts.join(', ')}`)
}

/** Open a link in this tab without loading the page again, so the offer stays up. */
const go = (hash) => page.evaluate((h) => { location.hash = h }, hash)

/** Press the gate's `compute …` where the whole metagenome waits behind one (§7.3). */
async function compute() {
  await sleep(2000)
  const button = page.locator('button:visible', { hasText: /^compute/ })
  if ((await button.count()) > 0) await button.first().click()
}

/** Wait for a circle with its geometry. */
async function circle() {
  await page.waitForFunction(
    () => [...document.querySelectorAll('.circle-canvas')].some((n) => n.getBoundingClientRect().width > 0 && n.dataset.geometry),
    null,
    { timeout: 120000 },
  )
  await sleep(2500)
}

// A first tab, so that the window has tabs to offer back.
await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_microC.chromosomix.json`)
await page.waitForSelector('.heatmap-canvas', { timeout: 120000 })
await sleep(6000)

// A second tab of the same browser: the picker, with the offer up.
page = await g.browser.contexts()[0].newPage()
page.on('pageerror', (e) => g.errors.push(String(e)))
await page.goto(`${g.base}/`)
await page.waitForSelector('.restore-banner', { timeout: 30000 })
await page.getByRole('button', { name: /Yeast micro-C data/ }).first().click()
await page.waitForSelector('.heatmap-canvas', { timeout: 120000 })
await sleep(9000)
await window_('mf01-under-the-banner')

await page.locator('.restore-banner button').last().click()
await sleep(2500)
await window_('mf02-banner-dismissed')

await page.locator('.deck-grow.is-beside').first().click()
await sleep(5000)
await window_('mf03-deck-one-row')

await page.locator('.deck-grow.is-below').first().click()
await sleep(5000)
await window_('mf04-deck-two-rows-scrolls')

await page.getByRole('button', { name: /close deck/i }).first().click()
await sleep(4000)
await page.setViewportSize({ width: 1600, height: 1300 })
await sleep(3000)
await window_('mf05-tall-window-tracks-at-their-heights')

await page.setViewportSize({ width: 1600, height: 900 })
await sleep(3000)
await window_('mf06-back-to-900')

// A third tab, with the dev features on and the offer up again.
const MM = encodeURIComponent(`${g.base}/demo/metagenomics/mock-community/MM133.metacool`)
const YEAST = encodeURIComponent(`${g.base}/demo/yeast/Yeast_microC_G2M_1kb.cool`)
page = await g.browser.contexts()[0].newPage()
page.on('pageerror', (e) => g.errors.push(String(e)))
await page.goto(`${g.base}/?dev`)
await page.waitForSelector('.restore-banner', { timeout: 30000 })
await go(`#uri=${MM}&view=genomes`)
await page.waitForSelector('.table-toolbar', { timeout: 120000 })
await sleep(3000)
await window_('mf07-genomes-table-under-the-banner')

await page.locator('.table-toolbar button', { hasText: 'circle →' }).first().click()
await compute()
await circle()
await window_('mf08-circle-under-the-banner')

await go(`#uri=${MM}&view=overview&level=genome`)
await compute()
await page.waitForFunction(() => [...document.querySelectorAll('.heatmap-wrap')].some((n) => n.getBoundingClientRect().height > 0), null, {
  timeout: 120000,
})
await sleep(4000)
await window_('mf09-whole-metagenome-under-the-banner')

await go(`#uri=${YEAST}&view=contigs`)
await page.waitForSelector('.table-toolbar', { timeout: 120000 })
await sleep(3000)
await window_('mf10-chromosomes-table-under-the-banner')

await page.locator('.restore-banner button').last().click()
await sleep(2500)
await window_('mf11-chromosomes-table-banner-dismissed')

await go(`#uri=${MM}&view=overview&level=genome&circle=true`)
await compute()
await circle()
await window_('mf12-circle-banner-dismissed')

if (g.errors.length > 0) console.log(`page errors:\n${g.errors.join('\n')}`)
await g.close()
