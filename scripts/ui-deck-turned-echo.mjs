/**
 * A pointer on one map of a deck, marked on the others (§16.3, §17), on the yeast
 * deck demo (micro-C beside Hi-C, the genes and ATAC put under both maps by each
 * row's *every map*): turned 45° and
 * zoomed, the pointer off the diagonal of the first map — the second marks the
 * contact with a small × and its tracks with a tick at each of the contact's two
 * ends — then on the second map, the other way round, then on a track of the
 * first, whose place the second marks with two short arms off its diagonal;
 * then squared, the pointer on the first map again, the second's mark the
 * upright cross it always was. Each wide picture comes with a close-up of the
 * map that is not under the pointer. A turned deck used to mark nothing for a
 * pointer on a map: the deck could not find a contact on a turned map.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-deck-turned-echo.mjs [out-dir]     # te01 … te08
 */

import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const g = await gallery(OUT, { width: 1700, height: 1000, scale: 2 })
const { page } = g

let step = 0
const name = (label) => `te${String(++step).padStart(2, '0')}-${label}`

/** Each map's plot, in reading order. */
const plots = () =>
  page.locator('.deck-panel .heatmap-canvas').evaluateAll((all) =>
    all.map((canvas) => {
      const r = canvas.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }),
  )

/** The whole cell of the map at `index`: its heading, picture and tracks. */
const cellOf = (index) => page.locator('.deck-grid > .deck-panel').nth(index).boundingBox()

/** A wide picture, then a close-up of the cell at `other` — the map not under the pointer. */
async function shots(label, other) {
  await g.shot(name(label))
  const cell = await cellOf(other)
  if (cell === null) return
  await page.screenshot({
    path: `${OUT}/${name(`${label}-close`)}.png`,
    clip: { x: cell.x, y: cell.y, width: cell.width, height: cell.height },
  })
  console.log(`wrote te${String(step).padStart(2, '0')}-${label}-close.png`)
}

/** What the readout says under the pointer, which names the contact. */
const readout = () => page.evaluate(() => document.querySelector('.status-coords')?.textContent ?? '')

await page.goto(`${g.base}/`)
await page.evaluate(() => localStorage.clear())
await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_deck.chromosomix.json`, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => document.querySelectorAll('.deck-panel .heatmap-canvas').length >= 2, null, { timeout: 120000 })
await sleep(6000)

// The genes and ATAC under the second map as well as the first — each row's
// *every map* on the Annotations panel — so both maps have tracks to answer the
// pointer in.
{
  for (const b of await page.$$('button[title^="Show the Annotations panel"]')) {
    if (await b.isVisible()) {
      await b.click()
      break
    }
  }
  await sleep(800)
  for (const id of ['demo-genes', 'demo-atac']) {
    const row = page.locator(`.annotation-card .ann-row[data-id="${id}"]`)
    await row.scrollIntoViewIfNeeded()
    if ((await row.locator('.ann-field-places').count()) === 0) await row.locator('.ann-more').click()
    await sleep(600)
    await row.locator('.ann-place-all button', { hasText: 'every map' }).click()
    await sleep(600)
    console.log(`${id}:`, await row.locator('.ann-place-count').textContent())
  }
  for (const b of await page.$$('button[title^="Fold the Annotations panel"]')) {
    if (await b.isVisible()) {
      await b.click()
      break
    }
  }
  await sleep(3000)
}

// Turned, and zoomed twice into the middle of the first map: IV around 1.2 Mb.
await page.locator('button[title^="Turn this map"]').first().click()
await sleep(4000)
{
  const [lead] = await plots()
  await page.mouse.move(lead.x + lead.w / 2, lead.y + lead.h * 0.9)
  for (let i = 0; i < 2; i++) {
    await page.mouse.wheel(0, -240)
    await sleep(500)
  }
  await page.mouse.move(5, 990)
  await sleep(6000)
}

// The pointer off the diagonal of the first map.
{
  const [lead] = await plots()
  await page.mouse.move(lead.x + lead.w * 0.45, lead.y + lead.h * 0.55)
  await sleep(1200)
  console.log('on the first map:', await readout())
  await shots('turned-pointer-on-first-map', 1)
}

// …on the second, the other way round.
{
  const [, second] = await plots()
  await page.mouse.move(second.x + second.w * 0.6, second.y + second.h * 0.4)
  await sleep(1200)
  console.log('on the second map:', await readout())
  await shots('turned-pointer-on-second-map', 0)
}

// …on the first map's genes track: one place, two arms on the other band.
{
  const lane = await page.locator('.deck-grid > .deck-panel').first().locator('.lane-canvas.lane-bottom').boundingBox()
  if (lane !== null) {
    await page.mouse.move(lane.x + lane.width * 0.45, lane.y + Math.min(20, lane.height / 2))
    await sleep(1200)
    await shots('turned-pointer-on-first-track', 1)
  }
}

// Squared, the pointer on the first map again: the upright cross.
await page.mouse.move(5, 990)
await page.locator('button[title^="Draw this map square"]').first().click()
await sleep(6000)
{
  const [lead] = await plots()
  await page.mouse.move(lead.x + lead.w * 0.35, lead.y + lead.h * 0.6)
  await sleep(1200)
  console.log('on the square first map:', await readout())
  await shots('square-pointer-on-first-map', 1)
}

await page.mouse.move(5, 990)
await g.close()
