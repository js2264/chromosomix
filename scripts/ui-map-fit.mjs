/**
 * A map, its tracks and the `+` under them fit the window (§7.2), on the yeast
 * micro-C example, at 1600 × 900 with the General and Aesthetics columns open.
 *
 * A second tab of the same browser lands on the picker with the offer to
 * restore the first one's tabs up, and the yeast example is opened under it:
 * the map, its seven tracks and the `+` under them in the window, the map made
 * smaller by the banner's height and, the window being too short for the map at
 * its smallest and its tracks, the tracks drawn at a share of their heights.
 * Then the banner dismissed, the map and its tracks given the height back; a
 * deck of one row, which fits as the single map does; a second row, every row
 * at the first row's size and the page scrolling to it; and the single map in a
 * window tall enough for it, the tracks at their own heights. Each picture is
 * the whole window, and the line under it prints how far the content area
 * scrolls (`0` is a page that fits) and where the `+` under the map ends against
 * the bottom of the content area.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-map-fit.mjs [out-dir]     # mf01 … mf06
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
    const plus = [...document.querySelectorAll('.deck-grow.is-below')]
      .map((node) => node.getBoundingClientRect())
      .find((box) => box.height > 0)
    const maps = [...document.querySelectorAll('.heatmap-wrap')].map((node) => Math.round(node.getBoundingClientRect().height))
    return {
      scrolls: content.scrollHeight - content.clientHeight,
      plus: plus === undefined ? null : Math.round(shown - plus.bottom),
      maps,
    }
  })
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log(
    `wrote ${name}.png — scrolls ${fit.scrolls}px, the + ends ${fit.plus}px above the content's foot, maps ${fit.maps.join(', ')}px`,
  )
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

if (g.errors.length > 0) console.log(`page errors:\n${g.errors.join('\n')}`)
await g.close()
