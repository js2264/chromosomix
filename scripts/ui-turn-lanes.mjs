/**
 * Where the tracks go, and which way they grow, beside a turned map (§17.4), on
 * the yeast micro-C demo.
 *
 * A line typed at IV:1,165,000 on the Manual annotations card, then ATAC moved
 * from under the map to its left by its own menu — a lane arriving beside the
 * map turns to grow away from it there, as a computed track does — and ATAC
 * peaks to above it, and the map square; turned 45°, the two above the band,
 * from the square's left and its top, every other track below it, all of them
 * growing up the page, and the line the V its place makes on the band, carried
 * on across the lanes on both sides of it; the lane menu above the band,
 * offering *above* and *below* the map and no side; ATAC carried by its grip, the rectangle below the
 * band the one place it can go, the sides of the band offering nothing; let go
 * there, below the band; and square again, ATAC under the map where it was put,
 * ATAC peaks still above it. Then the yeast deck turned, the turn being the
 * deck's (§17.3): each map's two stacks, and a lane of the first map carried by
 * its grip over the second, whose rectangles are above and below its band and
 * not beside it; let go above it, drawn there.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-turn-lanes.mjs [out-dir]     # tl01 … tl09
 */

import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const g = await gallery(OUT, { width: 1920, height: 1200 })
let { page } = g

/** The map, its tracks and the stacks round it — and the menu, where one is open. */
async function figure(name, { still = false } = {}) {
  if (!still) {
    await page.mouse.move(10, 600)
    await sleep(300)
  }
  const boxes = [await page.locator('.panel-grid').first().boundingBox()]
  const menu = page.locator('.crumb-menu, .context-menu').first()
  if (await menu.isVisible().catch(() => false)) boxes.push(await menu.boundingBox())
  const left = Math.max(0, Math.min(...boxes.map((box) => box.x)) - 20)
  const top = Math.max(0, Math.min(...boxes.map((box) => box.y)) - 20)
  const right = Math.min(1920, Math.max(...boxes.map((box) => box.x + box.width)) + 20)
  const bottom = Math.min(1200, Math.max(...boxes.map((box) => box.y + box.height)) + 20)
  await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x: left, y: top, width: right - left, height: bottom - top } })
  console.log(`wrote ${name}.png`)
}

/**
 * The lower borders of the lanes on one edge, top to bottom, found the way a
 * hand finds them: by moving down the stack until the pointer becomes the resize
 * arrow the canvas puts up over a border.
 */
async function borders(edge) {
  const canvas = page.locator(`.lane-canvas.lane-${edge}:not(.hidden)`).first()
  const box = await canvas.boundingBox()
  if (box === null) return []
  const found = []
  const x = box.x + box.width * 0.6
  for (let y = Math.ceil(box.y); y < box.y + box.height; y += 1) {
    await page.mouse.move(x, y)
    const on = await canvas.evaluate((node) => node.classList.contains('is-resize-across'))
    if (on && (found.length === 0 || y - found[found.length - 1].y > 12)) found.push({ x, y })
  }
  return found
}

/** Open or put away a side panel by its button, where it is on screen. */
async function fold(title) {
  for (const button of await page.$$(`button[title^="${title}"]`)) {
    if (await button.isVisible()) {
      await button.click()
      await sleep(600)
      return
    }
  }
}

/** A vertical line at a place, typed on the Manual annotations card. */
async function lineAt(at) {
  await fold('Show the Annotations panel')
  const card = page
    .locator('.annotation-card')
    .filter({ has: page.locator('.card-head', { hasText: /Manual annotations/i }) })
    .first()
  const lines = card
    .locator('.manual-form')
    .filter({ has: page.locator('.manual-form-title', { hasText: /^Lines$/ }) })
    .first()
  await lines.locator('select').first().selectOption('vertical')
  await lines.locator('input.input').first().fill(at)
  await lines.locator('button', { hasText: /^add$/ }).click()
  await sleep(300)
  await fold('Fold the Annotations panel')
  await sleep(1500)
}

/** Right-click the lane between two borders and pick a row of its menu. */
async function drawIt(between, where) {
  await page.mouse.click(between[0].x, (between[0].y + between[1].y) / 2, { button: 'right' })
  await sleep(500)
  await page.getByRole('menuitem', { name: where }).first().click()
  await sleep(2500)
}

/** What the lanes say on each side: their names, as the stacks hold them. */
const stacks = () =>
  page.evaluate(() =>
    ['top', 'right', 'bottom', 'left'].map((edge) => {
      const canvas = document.querySelector(`.lane-canvas.lane-${edge}:not(.hidden)`)
      const box = canvas?.getBoundingClientRect()
      return `${edge} ${box === undefined ? '—' : `${Math.round(box.width)}×${Math.round(box.height)}`}`
    }),
  )

/**
 * The grip of the lane nearest the band in the stack above it, as a point on the
 * page: scanning up the stack from the band, at both ends of it, for the open
 * hand the lane canvas shows over a grip.
 */
const gripAbove = () =>
  page.evaluate(() => {
    const canvas = document.querySelector('.lane-canvas.lane-top:not(.hidden)')
    if (!(canvas instanceof HTMLCanvasElement)) return null
    const box = canvas.getBoundingClientRect()
    for (let a = 0; a < box.height; a += 2) {
      const y = box.bottom - 1 - a
      for (const from of [0, box.width - 160]) {
        for (let b = 0; b < 160; b += 2) {
          const x = box.left + Math.max(0, from) + b
          canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true, pointerId: 1 }))
          if (canvas.classList.contains('is-grab')) return { x, y }
        }
      }
    }
    return null
  })

await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_microC.chromosomix.json`)
await page.waitForSelector('.heatmap-canvas', { timeout: 120000 })
await page.waitForFunction(() => document.querySelector('.lane-canvas.lane-bottom:not(.hidden)') !== null, null, { timeout: 120000 })
await sleep(8000)
await lineAt('IV:1,165,000')

// ATAC is the third lane under the map: its menu's *left of the map*. Then ATAC
// peaks, third once ATAC has gone: *above the map*.
const under = await borders('bottom')
if (under.length < 4) throw new Error(`expected ATAC and its peaks third and fourth under the map, found ${under.length} lanes`)
await drawIt([under[1], under[2]], /left of the map/)
const rest = await borders('bottom')
await drawIt([rest[1], rest[2]], /above the map/)
console.log('square:', (await stacks()).join(' · '))
await figure('tl01-square-atac-left-peaks-above')

await page.locator('button[title^="Turn this map"]').first().click()
await sleep(5000)
console.log('turned:', (await stacks()).join(' · '))
await figure('tl02-turned-left-and-top-above-the-band')

// The lane menu on a track above the band: above and below, and no side.
const above = await page.locator('.lane-canvas.lane-top:not(.hidden)').first().boundingBox()
await page.mouse.click(above.x + above.width * 0.5, above.y + above.height - 8, { button: 'right' })
await sleep(500)
const rows = await page.locator('.crumb-menu-item').allTextContents()
console.log(`  the menu's Draw it: ${rows.filter((row) => /the map/.test(row)).map((row) => row.trim()).join(' · ')}`)
await figure('tl03-turned-menu-above-or-below', { still: true })
await page.keyboard.press('Escape')
await sleep(300)

// ATAC, nearest the band above it, carried by its grip to the rectangle below.
const grip = await gripAbove()
const target = await page.locator('.lane-drop-bottom').first().boundingBox()
console.log('grip above the band:', JSON.stringify(grip), '· below the map at:', JSON.stringify(target))
if (grip === null || target === null) throw new Error('no grip above the band, or no rectangle below it')
await page.mouse.move(grip.x, grip.y)
await sleep(200)
await page.mouse.down()
const to = { x: target.x + target.width / 2, y: target.y + target.height / 2 }
for (let i = 1; i <= 24; i++) {
  await page.mouse.move(grip.x + ((to.x - grip.x) * i) / 24, grip.y + ((to.y - grip.y) * i) / 24)
  await sleep(25)
}
await sleep(400)
const shown = {}
for (const edge of ['top', 'right', 'bottom', 'left']) {
  const zone = page.locator(`.lane-drop-${edge}`).first()
  shown[edge] = (await zone.isVisible()) ? await zone.evaluate((node) => getComputedStyle(node).opacity) : 'not shown'
}
console.log('  rectangles in the air:', JSON.stringify(shown))
await figure('tl04-turned-carried-below-no-sides', { still: true })
await page.mouse.up()
await sleep(3000)
console.log('let go below:', (await stacks()).join(' · '))
await figure('tl05-turned-atac-below-the-band')

await page.locator('button[title*="square" i]').first().click()
await sleep(5000)
console.log('square again:', (await stacks()).join(' · '))
await figure('tl06-square-again-atac-under-peaks-above')

// ---------------------------------------------------------------------------
// The deck, turned: every map's stacks, and a lane carried from one to another.
// ---------------------------------------------------------------------------

/** What each map of the deck draws on each side, by the thickness of the stack. */
const cells = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('.deck-grid > .deck-panel')].map((cell, index) => {
      const sides = ['top', 'right', 'bottom', 'left'].map((edge) => {
        const box = cell.querySelector(`.lane-canvas.lane-${edge}:not(.hidden)`)?.getBoundingClientRect()
        return `${edge} ${box === undefined ? '—' : Math.round(edge === 'top' || edge === 'bottom' ? box.height : box.width)}`
      })
      return `map ${index + 1}: ${sides.join(' ')}`
    }),
  )

/** The whole window: the deck is two cells side by side. */
async function window_(name) {
  await page.mouse.move(10, 1150)
  await sleep(300)
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log(`wrote ${name}.png`)
}

// A page of its own: the session the first one left behind is not the deck's.
page = await (await g.browser.newContext({ viewport: { width: 1920, height: 1200 } })).newPage()
page.on('pageerror', (error) => g.errors.push(String(error)))
await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_deck.chromosomix.json`, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => document.querySelectorAll('.deck-grid .heatmap-canvas').length >= 2, null, { timeout: 240000 })
await page.waitForFunction(() => document.querySelectorAll('.deck-grid .lane-canvas:not(.hidden)').length >= 1, null, { timeout: 120000 })
await sleep(6000)
console.log('deck, square:', (await cells()).join(' | '))
// The map's controls stand in the view's bar, a deck's included: one press turns
// every map of it.
await page.locator('button[title^="Turn this map"]:visible').first().click()
await sleep(6000)
console.log('deck, turned:', (await cells()).join(' | '))
await window_('tl07-deck-turned-two-stacks-each')

// The first map's lane nearest its band below it, carried over the second map.
const deckGrip = await page.evaluate(() => {
  const canvas = document.querySelectorAll('.deck-grid > .deck-panel')[0]?.querySelector('.lane-canvas.lane-bottom:not(.hidden)')
  if (!(canvas instanceof HTMLCanvasElement)) return null
  const box = canvas.getBoundingClientRect()
  for (let a = 0; a < box.height; a += 2) {
    for (let b = 0; b < 160; b += 2) {
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + b, clientY: box.top + a, bubbles: true, pointerId: 1 }))
      if (canvas.classList.contains('is-grab')) return { x: box.left + b, y: box.top + a }
    }
  }
  return null
})
const second = page.locator('.deck-grid > .deck-panel').nth(1)
const aboveSecond = await second.locator('.lane-drop-top').boundingBox()
console.log('grip under the first band:', JSON.stringify(deckGrip), '· above the second at:', JSON.stringify(aboveSecond))
if (deckGrip === null || aboveSecond === null) throw new Error('no grip under the first band, or no rectangle above the second')
await page.mouse.move(deckGrip.x, deckGrip.y)
await sleep(200)
await page.mouse.down()
const over = { x: aboveSecond.x + aboveSecond.width / 2, y: aboveSecond.y + aboveSecond.height / 2 }
for (let i = 1; i <= 30; i++) {
  await page.mouse.move(deckGrip.x + ((over.x - deckGrip.x) * i) / 30, deckGrip.y + ((over.y - deckGrip.y) * i) / 30)
  await sleep(25)
}
await sleep(400)
const offered = {}
for (const edge of ['top', 'right', 'bottom', 'left']) {
  const zone = second.locator(`.lane-drop-${edge}`)
  offered[edge] = (await zone.isVisible()) ? await zone.evaluate((node) => getComputedStyle(node).opacity) : 'not shown'
}
console.log('  the second map’s rectangles in the air:', JSON.stringify(offered))
await page.screenshot({ path: `${OUT}/tl08-deck-carried-over-the-second-band.png` })
console.log('wrote tl08-deck-carried-over-the-second-band.png')
await page.mouse.up()
await sleep(3000)
console.log('deck, let go above the second band:', (await cells()).join(' | '))
await window_('tl09-deck-lane-above-the-second-band')
console.log(g.errors.length === 0 ? 'no page errors' : `page errors:\n${g.errors.join('\n')}`)
await g.close()
