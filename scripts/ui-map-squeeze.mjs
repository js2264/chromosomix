/**
 * A square map dragged past its room taking the room from its tracks (§7.2),
 * and giving it back when it is made smaller again, on the yeast demos.
 *
 * The micro-C demo, four tracks under the map and four beside it — the GC
 * content and the genes on both edges — as it opens; the bottom edge dragged
 * down past the room and held — the map bigger,
 * every track under it shorter by one fraction, and the ones on both edges
 * narrower beside it too; dragged on past what the tracks can give — every one
 * at its floor, and the map stopped; brought back part of the way — the tracks
 * given back as the hand comes back; Escape, still holding — the map and every
 * track as they were opened; the corner dragged out and let go — kept. A
 * window narrow enough that the stack beside the map is what holds it: the
 * bottom edge dragged down, and the tracks beside the map making way — the two
 * that stand on both edges thinner under it too, a track having one height.
 * The deck demo, two maps side by side with tracks under the first only, in a
 * window 1,100 pixels tall — tall enough that its columns, not its height, are
 * what hold the maps with the side panels open: there, a drag of the second
 * map's corner takes nothing from the tracks; with them folded, the same drag
 * makes both maps bigger and the first map's tracks make way; and the second
 * map's corner brought back in, let go, gives them back.
 *
 * Then the micro-C demo again, its corner dragged out past the room and let
 * go, the tracks thinner: a later drag of the bottom edge back up, held — the
 * map smaller and the tracks given back part of what they gave; up past where
 * the map began, let go — every track at the height it opened at, the map
 * smaller; and dragged out again and let go, then the corner double-clicked —
 * the size the map opens at, every track at its height.
 *
 * The log prints, at each step, each map's side and the depth of each stack
 * round it.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-map-squeeze.mjs [out-dir]     # sq01 … sq14
 */

import { join } from 'node:path'
import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const g = await gallery(OUT, { width: 1600, height: 1000, scale: 2 })
const browser = g.page.context().browser()
let page = g.page
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

/** A new reader — no size kept from an earlier step — in a window this size. */
async function fresh(width = 1600, height = 1000) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 })
  const next = await context.newPage()
  next.on('pageerror', (e) => errors.push(String(e)))
  return next
}

const shot = async (name) => {
  await page.screenshot({ path: join(OUT, `${name}.png`) })
  console.log(`wrote ${name}.png`)
}

/** Each map's side and the stacks round it, as drawn. */
const state = async (label) => {
  const maps = await page.evaluate(() =>
    [...document.querySelectorAll('.panel-grid')]
      .filter((grid) => grid.offsetParent !== null)
      .map((grid) => {
        const side = Math.round(grid.querySelector('.heatmap-canvas').getBoundingClientRect().width)
        const depth = (edge) => {
          const canvas = grid.querySelector(`.lane-canvas.lane-${edge}`)
          if (canvas === null || canvas.classList.contains('hidden')) return 0
          const r = canvas.getBoundingClientRect()
          return Math.round(edge === 'top' || edge === 'bottom' ? r.height : r.width)
        }
        return `${side} px, under ${depth('bottom')} · beside ${depth('right')}`
      }),
  )
  console.log(`${label.padEnd(36)} ${maps.join('  |  ')}`)
}

/** The centre of a handle of the `index`th map. */
async function handle(selector, index = 0) {
  const b = await page.evaluate(
    ([sel, at]) => {
      const node = [...document.querySelectorAll(sel)].filter((n) => !n.classList.contains('hidden'))[at]
      if (node === undefined) return null
      const r = node.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    },
    [selector, index],
  )
  if (b === null) throw new Error(`no ${selector}`)
  return b
}

/** Move the held hand to `to` in steps. */
async function glide(from, to, steps = 12) {
  for (let k = 1; k <= steps; k++) {
    await page.mouse.move(from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps)
    await sleep(40)
  }
  await sleep(700)
}

async function fold() {
  for (const title of ['Fold the General panel', 'Fold the Aesthetics panel']) {
    for (const button of await page.$$(`button[title^="${title}"]`)) {
      if (await button.isVisible()) {
        await button.click()
        await sleep(600)
        break
      }
    }
  }
  await sleep(1500)
}

async function openMap(config) {
  await page.goto(`${g.base}/?config=${g.base}/demo/yeast/${config}`)
  await page.waitForFunction(
    () => !document.body.textContent.includes('Opening ') && document.querySelector('.plot-corner:not(.hidden)') !== null,
    null,
    { timeout: 180000 },
  )
  await page.waitForFunction(() => document.querySelector('.lane-canvas:not(.hidden)') !== null, null, { timeout: 120000 })
  await sleep(6000)
}

try {
  // ---- One map, tracks under it and beside it.
  await openMap('Yeast_microC.chromosomix.json')
  await page.mouse.move(5, 995)
  await state('as opened')
  await shot('sq01-as-opened')

  const grip = await handle('.plot-grip-bottom')
  await page.mouse.move(grip.x, grip.y)
  await sleep(300)
  await page.mouse.down()
  const past = { x: grip.x, y: grip.y + 110 }
  await glide(grip, past)
  await state('bottom edge down 110, held')
  await shot('sq02-dragged-past-the-room')
  const further = { x: grip.x, y: grip.y + 400 }
  await glide(past, further)
  await state('down 400, held')
  await shot('sq03-every-track-at-its-floor')
  const back = { x: grip.x, y: grip.y + 50 }
  await glide(further, back)
  await state('back to 50, held')
  await shot('sq04-brought-back-part-way')
  await page.keyboard.press('Escape')
  await sleep(900)
  await page.mouse.up()
  await sleep(500)
  await page.mouse.move(5, 995)
  await sleep(500)
  await state('Escape, then let go')
  await shot('sq05-escape-puts-them-back')

  const corner = await handle('.plot-corner')
  await page.mouse.move(corner.x, corner.y)
  await sleep(300)
  await page.mouse.down()
  await glide(corner, { x: corner.x + 40, y: corner.y + 90 })
  await page.mouse.up()
  await sleep(1200)
  await page.mouse.move(5, 995)
  await sleep(500)
  await state('corner out by 40, 90 and let go')
  await shot('sq06-corner-let-go-kept')

  // ---- A window narrow enough that the column holds the map.
  page = await fresh(1180, 1000)
  await openMap('Yeast_microC.chromosomix.json')
  await state('narrow window, as opened')
  const low = await handle('.plot-grip-bottom')
  await page.mouse.move(low.x, low.y)
  await sleep(300)
  await page.mouse.down()
  await glide(low, { x: low.x, y: low.y + 150 })
  await page.mouse.up()
  await sleep(1200)
  await page.mouse.move(5, 995)
  await sleep(500)
  await state('narrow window, bottom edge down 150')
  await shot('sq07-narrow-window-beside-make-way')

  // ---- A deck: tracks under the first map, the hand on the second. In a
  // window a little taller than the rest: at 1,000 pixels the deck's bar and
  // its cells' headings (§7.2) leave the maps a few pixels short of their
  // columns, and the drag would take those few from the tracks.
  page = await fresh(1600, 1100)
  await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_deck.chromosomix.json`)
  await page.waitForFunction(() => document.querySelectorAll('.deck-grid .plot-corner:not(.hidden)').length >= 2, null, { timeout: 240000 })
  await page.waitForFunction(() => document.querySelectorAll('.deck-grid .lane-canvas:not(.hidden)').length >= 1, null, { timeout: 120000 })
  await sleep(7000)
  /** The second map's corner, dragged out and let go. */
  const outward = async () => {
    const second = await handle('.deck-grid .plot-corner', 1)
    await page.mouse.move(second.x, second.y)
    await sleep(300)
    await page.mouse.down()
    await glide(second, { x: second.x + 25, y: second.y + 80 })
    await page.mouse.up()
    await sleep(1500)
    await page.mouse.move(5, 995)
    await sleep(300)
  }
  /** The foot of the first map's tracks in view, should the deck run past the fold. */
  const foot = async () => {
    await page.evaluate(() =>
      document.querySelector('.deck-grid .lane-canvas.lane-bottom:not(.hidden)')?.scrollIntoView({ block: 'end' }),
    )
    await sleep(600)
  }
  await state('deck, side panels open')
  await outward()
  await state('deck, second corner out and let go')
  await foot()
  await shot('sq08-deck-columns-hold-the-maps')
  // The size the maps open at again, and the two side panels folded.
  const reset = await handle('.deck-grid .plot-corner', 1)
  await page.mouse.dblclick(reset.x, reset.y)
  await sleep(1200)
  await fold()
  await state('deck, side panels folded')
  await foot()
  await shot('sq09-deck-folded-as-opened')
  await outward()
  await state('deck, second corner out and let go')
  await foot()
  await shot('sq10-deck-tracks-make-way')
  // The same corner brought back in by as much: the tracks under the first map back.
  const second = await handle('.deck-grid .plot-corner', 1)
  await page.mouse.move(second.x, second.y)
  await sleep(300)
  await page.mouse.down()
  await glide(second, { x: second.x - 25, y: second.y - 80 })
  await page.mouse.up()
  await sleep(1500)
  await page.mouse.move(5, 995)
  await sleep(300)
  await state('deck, second corner back in, let go')
  await foot()
  await shot('sq11-deck-tracks-given-back')

  // ---- One map again: taken, then given back by a later drag.
  page = await fresh()
  await openMap('Yeast_microC.chromosomix.json')
  await page.mouse.move(5, 995)
  await state('as opened')
  const start = await handle('.plot-corner')
  await page.mouse.move(start.x, start.y)
  await sleep(300)
  await page.mouse.down()
  await glide(start, { x: start.x + 40, y: start.y + 90 })
  await page.mouse.up()
  await sleep(1200)
  await state('corner out by 40, 90 and let go')
  const bar = await handle('.plot-grip-bottom')
  await page.mouse.move(bar.x, bar.y)
  await sleep(300)
  await page.mouse.down()
  const partWay = { x: bar.x, y: bar.y - 50 }
  await glide(bar, partWay)
  await state('a later drag up by 50, held')
  await shot('sq12-later-drag-in-gives-back')
  await glide(partWay, { x: bar.x, y: bar.y - 150 })
  await page.mouse.up()
  await sleep(1200)
  await page.mouse.move(5, 995)
  await sleep(500)
  await state('up 150, let go')
  await shot('sq13-past-the-start-all-back')
  const again = await handle('.plot-corner')
  await page.mouse.move(again.x, again.y)
  await sleep(300)
  await page.mouse.down()
  await glide(again, { x: again.x + 60, y: again.y + 200 })
  await page.mouse.up()
  await sleep(1200)
  await state('corner out again, let go')
  const twice = await handle('.plot-corner')
  await page.mouse.dblclick(twice.x, twice.y)
  await sleep(1500)
  await page.mouse.move(5, 995)
  await sleep(500)
  await state('the corner double-clicked')
  await shot('sq14-double-click-the-size-it-opens-at')
} catch (err) {
  console.error('FAILED', err)
  process.exitCode = 1
} finally {
  if (errors.length > 0) console.log('page errors:', errors.join('\n'))
  await g.close()
}
