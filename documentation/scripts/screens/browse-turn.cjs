/**
 * Pictures for browse/turn.md: the yeast Micro-C demo on IV:1.0–1.4 Mb, turned
 * by 45° from the Map card's turn button, with the demo's tracks lined up under
 * it — the sequence's GC, the genes, ATAC-seq and its peaks; then ATAC-seq put
 * left of the square map and its peaks above it, from their lanes' menus, the
 * map turned with the two above the band, and ATAC-seq carried by its handle
 * towards the one rectangle a turned map offers it, below the map.
 *
 *   node documentation/scripts/screens/browse-turn.cjs [out-dir]   # tn-turned, tn-above-and-below
 */

const { sleep, start } = require('./browse-lib.cjs')

;(async () => {
  const app = await start(process.argv[2])
  const { page } = app

  /**
   * The lower borders of the lanes under the map, top to bottom: where the
   * pointer, moved down the stack, becomes the arrow that resizes a lane.
   */
  async function borders() {
    const canvas = page.locator('.lane-canvas.lane-bottom:not(.hidden)').first()
    const box = await canvas.boundingBox()
    const found = []
    const x = box.x + box.width * 0.6
    for (let y = Math.ceil(box.y); y < box.y + box.height; y += 1) {
      await page.mouse.move(x, y)
      const on = await canvas.evaluate((node) => node.classList.contains('is-resize-across'))
      if (on && (found.length === 0 || y - found[found.length - 1].y > 12)) found.push({ x, y })
    }
    return found
  }

  /** The lane between two borders, put elsewhere from its menu's *Draw it*. */
  async function drawIt(between, where) {
    await page.mouse.click(between[0].x, (between[0].y + between[1].y) / 2, { button: 'right' })
    await sleep(500)
    // The lanes are drawn again, and the map is not: no report to wait for.
    await page.getByRole('menuitem', { name: where }).first().click()
    await sleep(2500)
  }

  try {
    await app.open('?config=/demo/yeast/Yeast_microC.chromosomix.json')
    await app.press('Fold the General panel')
    await app.redraw(() => page.locator('button[title^="Turn this map"]').first().click())
    await app.until(() => document.querySelector('button[title^="Draw this map square again"]') !== null)
    await page.mouse.move(8, 892)
    await sleep(800)
    await app.shot('tn-turned')

    // Square again, ATAC-seq to the left of the map and its peaks above it.
    await app.redraw(() => page.locator('button[title^="Draw this map square again"]').first().click())
    const under = await borders()
    await drawIt([under[1], under[2]], /left of the map/)
    const rest = await borders()
    await drawIt([rest[1], rest[2]], /above the map/)
    await app.redraw(() => page.locator('button[title^="Turn this map"]').first().click())
    await sleep(2500)

    // ATAC-seq, nearest the band above it, taken by its handle and carried down.
    const grip = await page.evaluate(() => {
      const canvas = document.querySelector('.lane-canvas.lane-top:not(.hidden)')
      const box = canvas.getBoundingClientRect()
      for (let a = 0; a < box.height; a += 2) {
        for (let b = 0; b < 160; b += 2) {
          canvas.dispatchEvent(
            new PointerEvent('pointermove', { clientX: box.left + b, clientY: box.bottom - 1 - a, bubbles: true, pointerId: 1 }),
          )
          if (canvas.classList.contains('is-grab')) return { x: box.left + b, y: box.bottom - 1 - a }
        }
      }
      return null
    })
    const below = await page.locator('.lane-drop-bottom').first().boundingBox()
    if (grip === null || below === null) throw new Error('no handle above the band, or no rectangle below it')
    await page.mouse.move(grip.x, grip.y)
    await page.mouse.down()
    const to = { x: below.x + below.width * 0.3, y: below.y + below.height / 2 }
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(grip.x + ((to.x - grip.x) * i) / 20, grip.y + ((to.y - grip.y) * i) / 20)
      await sleep(25)
    }
    await sleep(500)
    await app.shot('tn-above-and-below', { clip: await app.around('.panel-grid', 12) })
    await page.mouse.up()
  } finally {
    await app.close()
  }
})()
