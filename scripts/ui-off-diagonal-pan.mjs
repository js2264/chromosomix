/**
 * A map read as windows, dragged off its diagonal (§2), in headless Chromium.
 *
 * A region view of one sequence used to read its rows' window on both axes,
 * so a view dragged off the diagonal was put back inside the rows' square at
 * every block that landed: dragged straight away from the line, it slid along
 * it instead, and never got further from it than about half a block. This
 * zooms a large chromosome to a window near its end, lets go of the diagonal
 * lock, and drags straight up the screen four times — the rows move, the
 * columns should not — printing the window the line under the title names
 * after each drag; then drags back down onto the diagonal, where the block is
 * the square round the view again and the turn is offered.
 *
 * Any map read as windows will do: a human chromosome at its own bins, or
 * yeast at 100 bp zoomed to a few hundred kilobases. The default is the yeast
 * micro-C ladder on the demo bucket.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-off-diagonal-pan.mjs [out-dir] [map address] [region] [notches]   # od01 … od06
 *
 * On a human chromosome, for example:
 *
 *   node scripts/ui-off-diagonal-pan.mjs gallery https://…/4DN.mcool chr4 6
 */

import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const MAP = process.argv[3] ?? 'https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast/Yeast_microC_100bp.mcool'
const REGION = process.argv[4] ?? 'IV'
/** Wheel notches in from the whole sequence, about the diagonal near its end. */
const NOTCHES = Number(process.argv[5] ?? 9)
const g = await gallery(OUT)
const { page, shot } = g

/** The window the line under the title names, the block it is read from, and the two toggles. */
const state = () =>
  page.evaluate(() => {
    const head = document.querySelector('.view-head')?.innerText.replace(/\s+/g, ' ') ?? ''
    const [block = '?', rest = ''] = head.split(' · effective resolution: ')
    const window = rest.split(' · ').slice(1).join(' · ')
    const button = (start) => [...document.querySelectorAll('button')].find((b) => (b.title ?? '').startsWith(start))
    const lock = button('Lock the view on the diagonal')
    const turn = button('Turn this map')
    return `${block.split(' ').slice(-4).join(' ')} · ${window || '?'} · lock ${lock?.getAttribute('aria-pressed') ?? 'none'} · turn ${turn === undefined ? 'none' : turn.disabled ? 'greyed' : 'offered'}`
  })

/** Wait for the spinner to go, and the picture to settle. */
async function landed() {
  for (let i = 0; i < 80; i++) {
    await sleep(250)
    const waiting = await page.evaluate(() =>
      [...document.querySelectorAll('.map-wait')].some((mark) => !mark.hidden),
    )
    if (!waiting) break
  }
  await sleep(1200)
}

await page.goto(`${g.base}/#uri=${encodeURIComponent(MAP)}&view=region&region=${encodeURIComponent(REGION)}&transform=log10`)
await page.waitForSelector('.heatmap-canvas', { timeout: 120000 })
await sleep(6000)
await landed()
const box = await page.locator('.heatmap-canvas').first().boundingBox()
// The plot is the canvas less its gutters; near enough, the square inside it.
const side = Math.min(box.width, box.height)
const plot = { x: box.x + (box.width - side) / 2, y: box.y + (box.height - side) / 2, side }
// On the diagonal, a sixth of the way in from the end of the sequence.
const near = { x: plot.x + plot.side * 0.83, y: plot.y + plot.side * 0.83 }
await page.mouse.move(near.x, near.y)
for (let k = 0; k < NOTCHES; k++) {
  await page.mouse.wheel(0, -240)
  await sleep(160)
}
await landed()
console.log('zoomed in       ', await state())

// Let go of the lock, if the map opened held.
if ((await state()).includes('lock true')) {
  await page.keyboard.press('Space')
  await sleep(600)
}
console.log('free            ', await state())
await shot('od01-zoomed-on-the-diagonal')

// Four drags straight down the screen: the view goes up the rows, away from
// the diagonal, and its columns stay where they are.
const centre = { x: plot.x + plot.side / 2, y: plot.y + plot.side / 2 }
for (let n = 1; n <= 4; n++) {
  const from = { x: centre.x + plot.side * 0.2, y: plot.y + plot.side * 0.15 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let k = 1; k <= 16; k++) {
    await page.mouse.move(from.x, from.y + (plot.side * 0.6 * k) / 16)
    await sleep(30)
  }
  await page.mouse.up()
  await landed()
  console.log(`drag ${n} up       `, await state())
  await shot(`od0${n + 1}-dragged-up-${n}`)
}

// And back down onto the diagonal: the square round the view, and the turn.
for (let n = 1; n <= 4; n++) {
  const from = { x: centre.x + plot.side * 0.2, y: plot.y + plot.side * 0.75 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let k = 1; k <= 16; k++) {
    await page.mouse.move(from.x, from.y - (plot.side * 0.6 * k) / 16)
    await sleep(30)
  }
  await page.mouse.up()
  await landed()
}
console.log('back down       ', await state())
await shot('od06-back-on-the-diagonal')
await g.close()
