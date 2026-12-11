/**
 * A loaded BED on the map (§8.1), in headless Chromium.
 *
 * The round trip a reader takes: on the micro-C demo, chromosome IV at
 * 1.0–1.4 Mb, diamond insulation is run and its boundaries and domains are
 * saved as BED from their rows; then a fresh tab of the same map, where the run
 * is gone and only the files are left —
 *
 * - the boundaries' BED carried over the map, the rectangles up and *on this
 *   map* lit, and let go on its middle: it opens on the map, as points;
 * - its row's settings: the display first, and every look;
 * - the look moved to the short diagonal marker and to the corner;
 * - the domains' BED let go on the strip below the map: a track there, whose
 *   display then puts it on the map as corners;
 * - the boundaries put back to a 1D track by their display;
 * - the demo's own peak calls, a narrowPeak, offered the same display, and its
 *   gene model none.
 *
 * Prints the Tracks card's rows, with each one's display and look, at every
 * step, and how many rows the map's face is drawing.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-bed-overlay.mjs [out-dir]
 *
 * Writes bo01 … bo13, and the two saved BEDs under `files/`.
 */

import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
mkdirSync(join(OUT, 'files'), { recursive: true })
const { browser, page: first, shot: firstShot, errors, base } = await gallery(OUT, { width: 1600, height: 1000 })
// No save dialog, so a saved file is a download the script can keep.
await first.context().addInitScript(() => {
  window.showSaveFilePicker = undefined
})

const CONFIG = `${base}/?config=${base}/demo/yeast/Yeast_microC.chromosomix.json`
let page = first
let shot = firstShot

const fold = async (title) => {
  for (const b of await page.$$(`button[title^="${title}"]`)) {
    if (await b.isVisible()) { await b.click(); await sleep(700); return true }
  }
  return false
}
const closeDrawer = async () => {
  const close = page.locator('.analysis-drawer-head button').last()
  if (await close.isVisible().catch(() => false)) { await close.click(); await sleep(1200) }
}
const openTask = async (title) => {
  await closeDrawer()
  await fold('Show the Analysis panel')
  const row = page.locator('.analysis-row-title', { hasText: new RegExp(`^${title}$`) }).first()
  if (!(await row.isVisible())) {
    await row.evaluate((node) => {
      const card = node.closest('.is-folded')
      card?.querySelector('button[title^="Show"], .card-head button')?.click()
    })
    await sleep(800)
  }
  await row.scrollIntoViewIfNeeded({ timeout: 10000 })
  await row.click()
  await sleep(1200)
}
const computed = () =>
  page.evaluate(() => document.querySelector('.analysis-drawer-body')?.innerText.match(/computed in [^\n]*/)?.[0] ?? '')
const run = async (marker) => {
  const before = await computed()
  await page.locator('.analysis-drawer button', { hasText: /^run(\s+on)?\s*$/i }).first().click()
  await page
    .waitForFunction(
      ({ before, marker }) => {
        const text = document.querySelector('.analysis-drawer-body')?.innerText ?? ''
        const now = text.match(/computed in [^\n]*/)?.[0] ?? ''
        return now !== '' && now !== before && text.includes(marker)
      },
      { before, marker },
      { timeout: 600000 },
    )
    .catch(() => console.log('run did not finish:', marker))
  await sleep(2000)
}
/** Every row of the Tracks card: its name, its summary line, its display and look. */
const rows = () =>
  page.$$eval('.annotation-card .ann-row', (all) =>
    all.map((row) => {
      const label = row.querySelector('input.ann-name')?.value ?? row.getAttribute('data-id')
      const note = row.querySelector('.ann-note')?.textContent?.trim() ?? ''
      const display = row.querySelector('select[data-field="display"]')?.value ?? ''
      const look = row.querySelector('select[data-field="look"]')?.value ?? ''
      return `${label} | ${note}${display ? ` | display=${display}` : ''}${look ? ` look=${look}` : ''}`
    }),
  )
/** The row of the Tracks card whose name starts with `label`. */
const rowNamed = async (label) => {
  const id = await page.evaluate(
    (label) =>
      [...document.querySelectorAll('.annotation-card .ann-row')]
        .find((row) => row.querySelector('input.ann-name')?.value.startsWith(label))
        ?.getAttribute('data-id') ?? null,
    label,
  )
  if (id === null) throw new Error(`no row named ${label}`)
  return page.locator(`.annotation-card .ann-row[data-id="${id}"]`).first()
}
/** A row of the Tracks card by the start of its name, its settings open. */
const openRow = async (label) => {
  await fold('Show the Annotations panel')
  const row = await rowNamed(label)
  await row.scrollIntoViewIfNeeded()
  const more = row.locator('.ann-more').first()
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click()
  await sleep(800)
  await row.scrollIntoViewIfNeeded()
  return row
}
const pick = async (label, field, value) => {
  const row = await openRow(label)
  const select = row.locator(`select[data-field="${field}"]`).first()
  if (!(await select.count())) { console.log(`no ${field} on`, label); return false }
  await select.selectOption(value)
  await sleep(1200)
  return true
}
const options = async (label, field) =>
  (await rowNamed(label)).locator(`select[data-field="${field}"] option`).allTextContents()
const shotOf = async (locator, name, pad = 6) => {
  const box = await locator.first().boundingBox()
  if (box === null) { console.log('nothing to shoot for', name); return }
  await page.screenshot({
    path: join(OUT, `${name}.png`),
    clip: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + 2 * pad, height: box.height + 2 * pad },
  })
  console.log(`wrote ${name}.png`)
}
const map = () => page.locator('.panel-grid').first()
/** Which of the map's drop rectangles are showing. */
const litZones = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('.panel-grid .lane-drop')]
      .filter((zone) => getComputedStyle(zone).opacity !== '0')
      .map((zone) => [...zone.classList].find((name) => name.startsWith('lane-drop-'))?.slice('lane-drop-'.length)),
  )
const waitForRow = (label) =>
  page
    .waitForFunction(
      (label) =>
        [...document.querySelectorAll('.annotation-card .ann-row.ann-ready')].some((row) =>
          row.querySelector('input.ann-name')?.value.startsWith(label),
        ),
      label,
      { timeout: 60000 },
    )
    .catch(() => console.log('never a row:', label))

/** A file carried over the map and let go on one of its rectangles, `face` or an edge. */
async function dropOn(zone, name, text, { hold = null } = {}) {
  const data = await page.evaluateHandle(
    ({ name, text }) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([text], name, { type: 'text/plain' }))
      return transfer
    },
    { name, text },
  )
  const target = page.locator(`.panel-grid .lane-drop-${zone}`).first()
  await map().dispatchEvent('dragenter', { dataTransfer: data })
  await target.dispatchEvent('dragover', { dataTransfer: data })
  await sleep(400)
  if (hold !== null) await hold()
  await target.dispatchEvent('drop', { dataTransfer: data })
  await sleep(600)
}

try {
  // -------------------------------------------------------------------------
  // The run, and its two sets saved as BED.
  // -------------------------------------------------------------------------
  await page.goto(CONFIG, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await page.waitForSelector('.heatmap-canvas', { timeout: 120000 })
  await sleep(6000)
  await openTask('Diamond insulation')
  await run('Insulation boundaries')
  await closeDrawer()
  const saved = {}
  for (const [label, key] of [['Insulation boundaries', 'boundaries'], ['Insulation domains', 'domains']]) {
    const row = await openRow(label)
    const button = row.locator('.ann-exports .btn', { hasText: /^BED$/ }).first()
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), button.click()])
    const path = join(OUT, 'files', download.suggestedFilename())
    await download.saveAs(path)
    saved[key] = { name: download.suggestedFilename(), text: readFileSync(path, 'utf8') }
    const lines = saved[key].text.split('\n').filter((line) => line !== '' && !line.startsWith('#'))
    console.log(`saved ${saved[key].name}: ${lines.length} intervals, the first ${JSON.stringify(lines[0])}`)
  }
  await firstShot('bo01-run-with-its-sets')

  // -------------------------------------------------------------------------
  // A fresh tab of the same map: the run is gone, the files are left.
  // -------------------------------------------------------------------------
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
  page = await context.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  shot = async (name) => {
    await page.screenshot({ path: join(OUT, `${name}.png`) })
    console.log(`wrote ${name}.png`)
  }
  await page.goto(CONFIG, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await page.waitForSelector('.heatmap-canvas', { timeout: 120000 })
  await sleep(6000)
  await fold('Fold the General panel')
  await fold('Fold the Aesthetics panel')
  await fold('Show the Annotations panel')
  await sleep(800)

  // The boundaries, let go on the middle of the map. A row is named for its
  // file, `Insulation_boundaries-<stamp>`.
  await dropOn('face', saved.boundaries.name, saved.boundaries.text, {
    hold: async () => {
      console.log('lit for a file:', JSON.stringify(await litZones()))
      await shotOf(map(), 'bo02-bed-over-the-map')
    },
  })
  await waitForRow('Insulation_boundaries')
  await sleep(2500)
  console.log('after the drop on the map:', JSON.stringify(await rows(), null, 1))
  await shot('bo03-boundaries-dropped-on-the-map')
  await shotOf(map(), 'bo04-boundaries-as-points')

  const boundaries = await openRow('Insulation_boundaries')
  console.log('display:', JSON.stringify(await options('Insulation_boundaries', 'display')))
  console.log('look:', JSON.stringify(await options('Insulation_boundaries', 'look')))
  await shotOf(boundaries, 'bo05-boundaries-row-on-the-map')

  await pick('Insulation_boundaries', 'look', 'border')
  await shotOf(map(), 'bo06-boundaries-as-short-markers')
  await pick('Insulation_boundaries', 'look', 'corner')
  await shotOf(map(), 'bo07-boundaries-as-corners')
  await pick('Insulation_boundaries', 'look', 'point')

  // The domains, let go on the strip below the map: a track there.
  await dropOn('bottom', saved.domains.name, saved.domains.text)
  await waitForRow('Insulation_domains')
  await sleep(2500)
  console.log('after the drop below the map:', JSON.stringify(await rows(), null, 1))
  await shot('bo08-domains-dropped-below-the-map')
  const domains = await openRow('Insulation_domains')
  await shotOf(domains, 'bo09-domains-row-as-track')
  await pick('Insulation_domains', 'display', 'overlay')
  console.log('domains on the map:', JSON.stringify(await rows(), null, 1))
  await shotOf(map(), 'bo10-domains-as-corners-with-the-boundaries')
  await shotOf(await openRow('Insulation_domains'), 'bo11-domains-row-on-the-map')

  // The boundaries back beside the map.
  await pick('Insulation_boundaries', 'display', 'lane')
  await shot('bo12-boundaries-back-to-a-track')

  // The demo's own rows: its peak calls take the display, its genes do not.
  for (const label of ['ATAC peaks', 'genes']) await openRow(label)
  console.log('demo rows:', JSON.stringify(await rows(), null, 1))
  await shotOf(await openRow('ATAC peaks'), 'bo13-peaks-row-and-genes-row', 6)
  const genes = await openRow('genes')
  console.log('genes row fields:', JSON.stringify(await genes.locator('.field-label').allTextContents()))
} finally {
  if (errors.length > 0) console.log('page errors:', JSON.stringify(errors.slice(0, 10)))
  await browser.close()
}
