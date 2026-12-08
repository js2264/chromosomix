/**
 * What says a map and a track can be resized (§7.2, §8.8), on the yeast demos,
 * alone and in a deck.
 *
 * The map: the micro-C demo's square map at rest, close on its lower-right
 * corner and the two strokes across it; the corner under the pointer, blue,
 * with the three edges it moves lit; the corner dragged up and to the left,
 * the map smaller and still square; a double click on it, the size the map
 * opens at. Then the tracks under the map: the pointer on ATAC's lane at two
 * places along it, the faint pill on its lower border under the pointer each
 * time; the pointer on the border itself, the pill blue on the rule; the border
 * dragged down while the hand also moves along it, the pill going with the
 * hand. A track beside the map, the pill on its right border level with the
 * pointer. The tracks demo's 1D browser, the pill under the pointer on a lane
 * and blue on its border.
 *
 * The deck demo: two maps side by side, the first one's corner hovered, then
 * dragged — both maps smaller, one size, the corner still under the hand; the
 * pill on a lane under the first map, and its border dragged with the hand
 * going along it as well as down; a lane carried onto the + beside the
 * deck, and the pill on it in the tracks cell it makes, and on its border. Then
 * the dark theme: the corner and a pill.
 *
 * Last, tracks above the map and on its left, which are resized as every other
 * track is (§8.8): ATAC moved above the map and Pol II to its left by their
 * right-click menus; the pill on ATAC's lower border, the edge against the map,
 * under the pointer and then blue on it; that border dragged down and along,
 * the lane taller and the border with the hand; Pol II's pill on its right
 * border, and that border dragged right.
 *
 * Then the map turned (§17.2): the band's lower-right corner at rest and under
 * the pointer, both ends and the corner lit; dragged in and down, the band
 * narrower at both ends and deeper, the corner still under the hand; a drag out
 * undone with Escape; a double click, as much room as there is. And the deck
 * with its first map turned, that band's corner dragged the same way.
 *
 * The log prints, at each step, the maps' boxes or the stack's height, and
 * after each drag where the corner, the pill or the border ended against the
 * pointer.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-resize-cues.mjs [out-dir]     # rc01 … rc29
 */

import { join } from 'node:path'
import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const g = await gallery(OUT, { width: 1600, height: 1000, scale: 2 })
const browser = g.page.context().browser()
let page = g.page
const errors = []

/** A new reader — no size or session kept from an earlier step — in a colour scheme. */
async function fresh(scheme = 'light') {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, colorScheme: scheme })
  const next = await context.newPage()
  next.on('pageerror', (e) => errors.push(String(e)))
  return next
}

const shot = async (name, clip) => {
  await page.screenshot({ path: join(OUT, `${name}.png`), ...(clip === undefined ? {} : { clip }) })
  console.log(`wrote ${name}.png`)
}

/** The box of the `index`th visible element a selector matches, or null. */
const box = (selector, index = 0) =>
  page.evaluate(
    ([sel, at]) => {
      const node = [...document.querySelectorAll(sel)].filter((n) => n.offsetParent !== null)[at]
      if (node === undefined) return null
      const r = node.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    },
    [selector, index],
  )
const centre = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
const around = (b, pad) => ({ x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad })

/** Press the first visible button whose title starts with `title`. */
const press = async (title) => {
  for (const button of await page.$$(`button[title^="${title}"]`)) {
    if (await button.isVisible()) {
      await button.click()
      await sleep(600)
      return
    }
  }
}

/** A drag in steps, the button held the whole way and still down at the end. */
async function drag(from, to, steps = 14) {
  await page.mouse.move(from.x, from.y)
  await sleep(200)
  await page.mouse.down()
  for (let k = 1; k <= steps; k++) {
    await page.mouse.move(from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps)
    await sleep(30)
  }
}

/**
 * Where a canvas says its lane borders are, found the way a hand finds them: by
 * moving across the stack until the canvas puts up the resize arrow.
 */
async function borders(selector, across, at, flag, index = 0) {
  const canvas = await box(selector, index)
  if (canvas === null) return { canvas: null, found: [] }
  const found = []
  const [from, to] = across === 'y' ? [canvas.y, canvas.y + canvas.height] : [canvas.x, canvas.x + canvas.width]
  const fixed = across === 'y' ? canvas.x + canvas.width * at : canvas.y + canvas.height * at
  let was = false
  for (let p = Math.ceil(from) + 1; p < to - 1; p += 1) {
    const point = across === 'y' ? { x: fixed, y: p } : { x: p, y: fixed }
    await page.mouse.move(point.x, point.y)
    const on = await page.evaluate(
      ([sel, name]) => [...document.querySelectorAll(sel)].some((n) => n.classList.contains(name)),
      [selector, flag],
    )
    if (on && !was) found.push(p)
    was = on
  }
  return { canvas, found }
}

const maps = async (label) => {
  const all = await page.evaluate(() =>
    [...document.querySelectorAll('.heatmap-canvas')]
      .filter((n) => n.offsetParent !== null)
      .map((n) => `${Math.round(n.getBoundingClientRect().width)} × ${Math.round(n.getBoundingClientRect().height)}`),
  )
  console.log(`${label.padEnd(40)} ${all.join(' · ')}`)
}

/** How far a corner's middle ended from where the hand let go. */
const missed = (b, hand) => `${Math.round(centre(b).x - hand.x)}, ${Math.round(centre(b).y - hand.y)}`

async function openMap(config) {
  await page.goto(`${g.base}/?config=${g.base}/demo/yeast/${config}`)
  await page.waitForFunction(
    () => !document.body.textContent.includes('Opening ') && document.querySelector('.plot-corner:not(.hidden)') !== null,
    null,
    { timeout: 180000 },
  )
  await page.waitForFunction(() => document.querySelector('.lane-canvas.lane-bottom:not(.hidden)') !== null, null, { timeout: 120000 })
  await sleep(5000)
}

try {
  // ---- The map's corner.
  await openMap('Yeast_microC.chromosomix.json')
  await press('Fold the General panel')
  await press('Fold the Aesthetics panel')
  await sleep(1500)
  let corner = await box('.plot-corner')
  const map = await box('.heatmap-canvas')
  let hand = centre(corner)
  const whole = around(map, 30)
  await page.mouse.move(5, 995)
  await sleep(500)
  await maps('at rest')
  await shot('rc01-corner-at-rest', { x: hand.x - 170, y: hand.y - 130, width: 260, height: 210 })
  await page.mouse.move(hand.x, hand.y)
  await sleep(700)
  console.log('corner title:', await page.locator('.plot-corner').first().getAttribute('title'))
  await shot('rc02-corner-hovered', whole)
  const to = { x: hand.x - 70, y: hand.y - 140 }
  await drag(hand, to)
  await sleep(500)
  await shot('rc03-corner-dragged-in', whole)
  await page.mouse.up()
  await sleep(900)
  corner = await box('.plot-corner')
  await maps('the corner up and to the left')
  console.log(`  the corner ended ${missed(corner, to)} px from the hand`)
  await page.mouse.dblclick(centre(corner).x, centre(corner).y)
  await sleep(1500)
  await maps('a double click on it')
  await page.mouse.move(5, 995)
  await sleep(500)
  await shot('rc04-corner-double-clicked', whole)

  // ---- A track under the map: ATAC, the third lane of the bottom stack.
  const under = await borders('.lane-canvas.lane-bottom:not(.hidden)', 'y', 0.5, 'is-resize-across')
  console.log('borders under the map at', JSON.stringify(under.found.map(Math.round)))
  const stack = under.canvas
  const clipUnder = { x: stack.x - 30, y: stack.y - 10, width: stack.width + 60, height: stack.height + 20 }
  const floor = under.found[2]
  const middle = (under.found[1] + 6 + floor) / 2
  await page.mouse.move(stack.x + stack.width * 0.3, middle)
  await sleep(700)
  await shot('rc05-pill-under-the-pointer', clipUnder)
  await page.mouse.move(stack.x + stack.width * 0.75, middle)
  await sleep(700)
  await shot('rc06-pill-slides-with-it', clipUnder)
  const onBorder = { x: stack.x + stack.width * 0.6, y: floor + 1 }
  await page.mouse.move(onBorder.x, onBorder.y)
  await sleep(700)
  await shot('rc07-pill-on-the-border', clipUnder)
  // Down by 40 and along by 120: the lane taller, the pill with the hand.
  const end = { x: onBorder.x - 120, y: onBorder.y + 40 }
  await drag(onBorder, end, 10)
  await sleep(500)
  const grown = await box('.lane-canvas.lane-bottom:not(.hidden)')
  await shot('rc08-border-dragged', { x: grown.x - 30, y: grown.y - 10, width: grown.width + 60, height: grown.height + 20 })
  await page.mouse.up()
  await sleep(800)
  console.log(`the stack under the map ${Math.round(stack.height)} → ${Math.round(grown.height)} px tall, the hand let go at x ${Math.round(end.x - grown.x)} of it`)

  // ---- A track beside the map: the first lane of the right stack.
  const beside = await borders('.lane-canvas.lane-right:not(.hidden)', 'x', 0.5, 'is-resize-along')
  console.log('borders beside the map at', JSON.stringify(beside.found.map(Math.round)))
  const side = beside.canvas
  await page.mouse.move((side.x + beside.found[0]) / 2, side.y + side.height * 0.35)
  await sleep(700)
  await shot('rc09-pill-beside-the-map', { x: side.x - 20, y: side.y - 10, width: Math.min(side.width + 40, 260), height: side.height + 20 })

  // ---- The 1D browser.
  page = await fresh()
  await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_tracks.chromosomix.json`)
  await page.waitForSelector('.browser-canvas', { timeout: 120000 })
  await sleep(8000)
  const tracks = await borders('.browser-canvas', 'y', 0.5, 'is-resize-across')
  console.log('1D browser borders at', JSON.stringify(tracks.found.slice(0, 6).map(Math.round)))
  const canvas = tracks.canvas
  const clipTracks = { x: canvas.x, y: tracks.found[0] - 60, width: Math.min(canvas.width, 1100), height: tracks.found[2] - tracks.found[0] + 90 }
  await page.mouse.move(canvas.x + canvas.width * 0.45, (tracks.found[0] + tracks.found[1]) / 2)
  await sleep(700)
  await shot('rc10-browser-pill', clipTracks)
  await page.mouse.move(canvas.x + canvas.width * 0.45, tracks.found[1] + 1)
  await sleep(700)
  await shot('rc11-browser-pill-on-the-border', clipTracks)

  // ---- A deck: two maps, one size.
  page = await fresh()
  await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_deck.chromosomix.json`)
  await page.waitForFunction(() => document.querySelectorAll('.deck-grid .plot-corner:not(.hidden)').length >= 2, null, { timeout: 240000 })
  await page.waitForFunction(() => document.querySelectorAll('.deck-grid .lane-canvas:not(.hidden)').length >= 1, null, { timeout: 120000 })
  await sleep(7000)
  await press('Fold the General panel')
  await press('Fold the Aesthetics panel')
  await sleep(1500)
  await maps('a deck at rest')
  const grid = await box('.deck-grid')
  const deckClip = { x: grid.x, y: grid.y, width: grid.width, height: Math.min(grid.height, 1000 - grid.y) }
  corner = await box('.deck-grid .plot-corner')
  hand = centre(corner)
  await page.mouse.move(hand.x, hand.y)
  await sleep(700)
  await shot('rc12-deck-corner-hovered', deckClip)
  const deckTo = { x: hand.x - 50, y: hand.y - 100 }
  await drag(hand, deckTo)
  await sleep(500)
  await page.mouse.up()
  await sleep(1200)
  corner = await box('.deck-grid .plot-corner')
  await maps('the first corner up and to the left')
  console.log(`  the corner ended ${missed(corner, deckTo)} px from the hand`)
  await page.mouse.move(centre(corner).x, centre(corner).y)
  await sleep(600)
  await shot('rc13-deck-corner-dragged', deckClip)

  // The pill on a lane under the first map: ATAC, its second lane.
  const lead = await borders('.deck-grid .lane-canvas.lane-bottom:not(.hidden)', 'y', 0.5, 'is-resize-across')
  console.log('borders under the first map at', JSON.stringify(lead.found.map(Math.round)))
  if (lead.canvas !== null && lead.found.length >= 2) {
    const c = lead.canvas
    const clipLead = { x: c.x - 30, y: c.y - 10, width: c.width + 60, height: c.height + 20 }
    await page.mouse.move(c.x + c.width * 0.35, (lead.found[0] + lead.found[1]) / 2 + 4)
    await sleep(700)
    await shot('rc14-deck-pill', clipLead)
    const from = { x: c.x + c.width * 0.65, y: lead.found[1] + 1 }
    const down = { x: from.x - 90, y: from.y + 30 }
    await drag(from, down, 10)
    await sleep(500)
    const after = await box('.deck-grid .lane-canvas.lane-bottom:not(.hidden)')
    await shot('rc15-deck-border-dragged', { x: after.x - 30, y: after.y - 10, width: after.width + 60, height: after.height + 20 })
    await page.mouse.up()
    await sleep(900)
    console.log(`the first map's stack ${Math.round(c.height)} → ${Math.round(after.height)} px tall; the hand let go at x ${Math.round(down.x - after.x)} of it`)
  }

  // A lane carried onto the + beside the deck: a tracks cell.
  const grip = await page.evaluate(() => {
    const cell = document.querySelectorAll('.deck-grid > .deck-panel')[0]
    const lane = cell?.querySelector('.lane-canvas.lane-bottom:not(.hidden)')
    if (!(lane instanceof HTMLCanvasElement)) return null
    const r = lane.getBoundingClientRect()
    for (let y = 0; y < r.height; y += 2) {
      for (let x = 0; x < Math.min(r.width, 160); x += 2) {
        lane.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + x, clientY: r.top + y, bubbles: true, pointerId: 1 }))
        if (lane.classList.contains('is-grab')) return { x: r.left + x, y: r.top + y }
      }
    }
    return null
  })
  const plus = await box('.deck-grow.is-beside')
  if (grip !== null && plus !== null) {
    await drag(grip, centre(plus), 24)
    await sleep(400)
    await page.mouse.up()
    await sleep(4000)
  }
  const cellTracks = await borders('.deck-grid > .deck-tracks .browser-canvas', 'y', 0.5, 'is-resize-across')
  console.log('a tracks cell:', cellTracks.canvas === null ? 'none' : `borders at ${JSON.stringify(cellTracks.found.map(Math.round))}`)
  if (cellTracks.canvas !== null && cellTracks.found.length >= 1) {
    const c = cellTracks.canvas
    const cellClip = around(await box('.deck-grid > .deck-tracks'), 6)
    const top = c.y + 30
    await page.mouse.move(c.x + c.width * 0.5, (top + cellTracks.found[0]) / 2)
    await sleep(700)
    await shot('rc16-tracks-cell-pill', cellClip)
    await page.mouse.move(c.x + c.width * 0.3, cellTracks.found[0] + 1)
    await sleep(700)
    await shot('rc17-tracks-cell-pill-on-the-border', cellClip)
  }

  // ---- The dark theme.
  page = await fresh('dark')
  await openMap('Yeast_microC.chromosomix.json')
  corner = await box('.plot-corner')
  await page.mouse.move(centre(corner).x, centre(corner).y)
  await sleep(700)
  console.log('dark: the page', await page.evaluate(() => getComputedStyle(document.body).backgroundColor))
  // The whole window: the chrome dark round the map's paper, the corner lit on it.
  await shot('rc18-dark-corner-hovered')
  const dark = await borders('.lane-canvas.lane-bottom:not(.hidden)', 'y', 0.5, 'is-resize-across')
  const d = dark.canvas
  await page.mouse.move(d.x + d.width * 0.4, dark.found[2] + 1)
  await sleep(700)
  await shot('rc19-dark-pill-on-the-border', { x: d.x - 30, y: d.y - 10, width: d.width + 60, height: d.height + 20 })

  // ---- Tracks above the map and on its left, moved there by their menus.
  page = await fresh()
  await openMap('Yeast_microC.chromosomix.json')
  await press('Fold the General panel')
  await press('Fold the Aesthetics panel')
  await sleep(1500)
  /** Right-click the middle of a lane, and draw it on the side `where` names if it is `track`. */
  const moveLane = async (point, track, where) => {
    await page.mouse.move(point.x, point.y)
    await sleep(300)
    await page.mouse.click(point.x, point.y, { button: 'right' })
    await page.waitForSelector('.context-menu', { timeout: 10000 })
    await sleep(300)
    const title = await page.evaluate(() => document.querySelector('.context-menu > *')?.textContent?.trim())
    if (title !== track) throw new Error(`the lane there is ${title}, not ${track}`)
    await page.locator('.context-menu > *', { hasText: where }).first().click()
    await sleep(2500)
  }
  const below = await borders('.lane-canvas.lane-bottom:not(.hidden)', 'y', 0.5, 'is-resize-across')
  const bottomStack = below.canvas
  await moveLane({ x: bottomStack.x + bottomStack.width * 0.5, y: (below.found[1] + below.found[2]) / 2 + 4 }, 'ATAC', 'above the map')
  const right = await borders('.lane-canvas.lane-right:not(.hidden)', 'x', 0.5, 'is-resize-along')
  await moveLane({ x: (right.found[1] + right.found[2]) / 2 + 4, y: right.canvas.y + right.canvas.height * 0.5 }, 'Pol II / input', 'left of the map')
  await page.mouse.move(5, 995)
  await sleep(1500)

  const above = await borders('.lane-canvas.lane-top:not(.hidden)', 'y', 0.5, 'is-resize-across')
  const topStack = above.canvas
  const heat = await box('.heatmap-canvas')
  console.log(`the stack above the map ${Math.round(topStack.height)} px tall, its border at ${JSON.stringify(above.found.map((y) => Math.round(y - topStack.y)))} of it, the map ${Math.round(heat.y - (topStack.y + topStack.height))} px under it`)
  const clipAbove = { x: topStack.x - 40, y: topStack.y - 12, width: topStack.width + 80, height: topStack.height + 120 }
  await page.mouse.move(topStack.x + topStack.width * 0.3, topStack.y + topStack.height * 0.45)
  await sleep(700)
  await shot('rc20-above-the-map-pill', clipAbove)
  const lower = { x: topStack.x + topStack.width * 0.62, y: above.found[0] + 2 }
  await page.mouse.move(lower.x, lower.y)
  await sleep(700)
  await shot('rc21-above-the-map-pill-on-the-border', clipAbove)
  // Down by 40 and along by 100: the lane taller, its lower border with the hand.
  const pulled = { x: lower.x - 100, y: lower.y + 40 }
  await drag(lower, pulled, 10)
  await sleep(500)
  const taller = await box('.lane-canvas.lane-top:not(.hidden)')
  await shot('rc22-above-the-map-border-dragged', { ...clipAbove, height: taller.height + 120 })
  await page.mouse.up()
  await sleep(900)
  const after = await borders('.lane-canvas.lane-top:not(.hidden)', 'y', 0.5, 'is-resize-across')
  console.log(`the stack above the map ${Math.round(topStack.height)} → ${Math.round(after.canvas.height)} px tall; its border ${Math.round(after.found[0] + 2 - pulled.y)} px from where the hand let go`)

  const left = await borders('.lane-canvas.lane-left:not(.hidden)', 'x', 0.5, 'is-resize-along')
  const leftStack = left.canvas
  console.log(`the stack left of the map ${Math.round(leftStack.width)} px wide, its border at ${JSON.stringify(left.found.map((x) => Math.round(x - leftStack.x)))} of it`)
  const clipLeft = { x: leftStack.x - 20, y: leftStack.y - 20, width: leftStack.width + 140, height: Math.min(leftStack.height + 40, 520) }
  const beside2 = { x: left.found[0] + 2, y: leftStack.y + leftStack.height * 0.4 }
  await page.mouse.move(leftStack.x + leftStack.width * 0.4, beside2.y)
  await sleep(700)
  await shot('rc23-left-of-the-map-pill', clipLeft)
  const outward2 = { x: beside2.x + 30, y: beside2.y + 60 }
  await drag(beside2, outward2, 10)
  await sleep(500)
  const wider = await box('.lane-canvas.lane-left:not(.hidden)')
  await shot('rc24-left-of-the-map-border-dragged', { ...clipLeft, x: wider.x - 20, width: wider.width + 140 })
  await page.mouse.up()
  await sleep(900)
  const afterLeft = await borders('.lane-canvas.lane-left:not(.hidden)', 'x', 0.5, 'is-resize-along')
  console.log(`the stack left of the map ${Math.round(leftStack.width)} → ${Math.round(afterLeft.canvas.width)} px wide; its border ${Math.round(afterLeft.found[0] + 2 - outward2.x)} px from where the hand let go`)

  // ---- A turned map: the band's lower-right corner sets its width and its height at once (§17.2).
  page = await fresh()
  await openMap('Yeast_microC.chromosomix.json')
  // The turn is in the Aesthetics panel's Map section: pressed before that panel folds.
  await press('Turn this map')
  await press('Fold the General panel')
  await press('Fold the Aesthetics panel')
  await sleep(4000)
  /** The band's picture, and the turn box the session keeps. */
  const band = async (label) => {
    const drawn = await box('.heatmap-canvas')
    const kept = await page.evaluate(() => localStorage.getItem('chromosomix:turn-box'))
    console.log(`${label.padEnd(40)} ${Math.round(drawn.width)} × ${Math.round(drawn.height)}, kept ${kept}`)
    return drawn
  }
  const flat = await band('a band at rest')
  corner = await box('.plot-corner')
  hand = centre(corner)
  console.log('band corner title:', await page.locator('.plot-corner').first().getAttribute('title'))
  await page.mouse.move(5, 995)
  await sleep(500)
  await shot('rc25-band-corner-at-rest', { x: hand.x - 170, y: hand.y - 130, width: 260, height: 210 })
  const bandClip = { x: flat.x - 30, y: flat.y - 40, width: flat.width + 60, height: flat.height + 190 }
  await page.mouse.move(hand.x, hand.y)
  await sleep(700)
  await shot('rc26-band-corner-hovered', bandClip)
  // In by 150 and down by 30: the band narrower at both ends and deeper, the corner with the hand.
  // Not further down: a band is never deeper than the square map would be tall (§17.2).
  const bandTo = { x: hand.x - 150, y: hand.y + 30 }
  await drag(hand, bandTo)
  await sleep(600)
  await shot('rc27-band-corner-dragged', bandClip)
  await page.mouse.up()
  await sleep(1000)
  corner = await box('.plot-corner')
  await band('the corner in and down')
  console.log(`  the corner ended ${missed(corner, bandTo)} px from the hand`)
  // Out again with Escape before letting go: the box as it was.
  hand = centre(corner)
  await drag(hand, { x: hand.x + 120, y: hand.y - 60 }, 8)
  await sleep(400)
  await band('  held further out')
  await page.keyboard.press('Escape')
  await sleep(400)
  await page.mouse.up()
  await sleep(800)
  await band('  Escape, then let go')
  corner = await box('.plot-corner')
  await page.mouse.dblclick(centre(corner).x, centre(corner).y)
  await sleep(1500)
  await band('a double click on it')
  await page.mouse.move(5, 995)
  await sleep(600)
  await shot('rc28-band-corner-double-clicked')

  // The deck turned: one box for every band in it.
  page = await fresh()
  await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_deck.chromosomix.json`)
  await page.waitForFunction(() => document.querySelectorAll('.deck-grid .plot-corner:not(.hidden)').length >= 2, null, { timeout: 240000 })
  await sleep(7000)
  await press('Turn this map')
  await press('Fold the General panel')
  await press('Fold the Aesthetics panel')
  await sleep(4000)
  await maps('a deck, its first map turned')
  corner = await box('.deck-grid .plot-corner')
  hand = centre(corner)
  const deckBandTo = { x: hand.x - 80, y: hand.y + 60 }
  await drag(hand, deckBandTo)
  await sleep(600)
  const deckFrame = await box('.deck-grid')
  await shot('rc29-deck-band-corner-dragged', { x: deckFrame.x, y: deckFrame.y, width: deckFrame.width, height: Math.min(deckFrame.height, 1000 - deckFrame.y) })
  await page.mouse.up()
  await sleep(1200)
  corner = await box('.deck-grid .plot-corner')
  await maps('its corner in and down')
  console.log(`  the corner ended ${missed(corner, deckBandTo)} px from the hand`)
} catch (err) {
  console.error('FAILED', err)
  process.exitCode = 1
} finally {
  if (errors.length > 0) console.log('page errors:', errors.join('\n'))
  await g.close()
}
