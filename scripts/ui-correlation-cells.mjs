/**
 * A correlation heatmap's cells, in headless Chromium (§18.13): its number
 * printed in each, in an ink that reads on its fill, the diagonal grey, and the
 * scale from -1 to 1 with zero white.
 *
 * Two tasks draw one: *Reproducibility* on a deck of three yeast maps — the
 * micro-C cooler, the Hi-C `.hic` and the cooler again, one file in two cells
 * and so one pair at 1 (§18.8) — its drawer with the count of maps it read,
 * then on five, whose file names are wider than their columns and go onto two
 * lines each, and with the star on the copy, whose others are the first map
 * and the `.hic`; and *Track correlation* on the tracks demo's five
 * bigWigs, whose coefficients run from about zero to near one, so the numbers
 * are seen on pale and on dark cells alike. Each matrix in the drawer, enlarged
 * in its dialog, recoloured from the strip (the ink follows the new fills),
 * exported as the PNG a reader saves, and in the dark theme. Prints each run's
 * count of maps and its pairs, and any error the drawer shows.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-correlation-cells.mjs [out-dir]
 */

import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
function playwright() {
  try {
    return require('playwright')
  } catch {
    const root = execSync('npm root -g').toString().trim()
    return require(join(root, 'playwright'))
  }
}
const { chromium } = playwright()

const OUT = process.argv[2] ?? 'gallery'
const BASE = process.env.GALLERY_BASE ?? 'http://127.0.0.1:5173'
mkdirSync(OUT, { recursive: true })
const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH
const executablePath =
  browsers !== undefined && existsSync(join(browsers, 'chromium')) ? join(browsers, 'chromium') : undefined

const browser = await chromium.launch({
  ...(executablePath === undefined ? {} : { executablePath }),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const errors = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const YEAST = `${BASE}/demo/yeast/Yeast_microC_G2M_1kb.cool`
const HIC = `${BASE}/demo/yeast/Yeast_hic.hic`

async function fresh(dark = false) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
    colorScheme: dark ? 'dark' : 'light',
  })
  // No save dialog: a headless browser cancels one the moment it opens, so the
  // export is the plain download this script waits for.
  await context.addInitScript(() => {
    window.showSaveFilePicker = undefined
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return page
}

const fold = async (page, title) => {
  for (const b of await page.$$(`button[title^="${title}"]`)) {
    if (await b.isVisible()) {
      await b.click()
      await sleep(600)
      return
    }
  }
}

/** The matrix's figure block: the one whose head names the matrix. */
const matrixBlock = (page, head) =>
  page.locator('.figure-block').filter({ has: page.locator('.analysis-figure-head', { hasText: head }) }).first()

async function shotOf(locator, name) {
  await locator.scrollIntoViewIfNeeded()
  await sleep(600)
  await locator.screenshot({ path: `${OUT}/${name}.png` })
  console.log('shot', name)
}

/** What the chart printed in its cells, read off its SVG: each text's content and fill. */
async function printed(locator) {
  return locator.evaluate((node) =>
    [...node.querySelectorAll('svg text')]
      .map((t) => ({ text: t.textContent.trim(), fill: t.getAttribute('fill') ?? t.style.fill }))
      .filter((t) => /^-?\d\.\d{3}$/.test(t.text)),
  )
}

async function openTask(page, title) {
  const task = page.locator('.analysis-row-title', { hasText: new RegExp(`^${title}$`) }).first()
  for (let tries = 0; tries < 6 && !(await task.isVisible()); tries++) {
    await fold(page, 'Show the Analysis panel')
    await sleep(1500)
  }
  await page.waitForFunction(
    (title) =>
      [...document.querySelectorAll('.analysis-row')].some(
        (row) =>
          row.querySelector('.analysis-row-title')?.textContent === title && !row.classList.contains('is-waiting'),
      ),
    title,
    { timeout: 180000 },
  )
  await task.click()
  await sleep(1500)
}

async function run(page, head) {
  await page.locator('.analysis-drawer button', { hasText: /^run(\s+on)?\s*$/i }).first().click()
  await page
    .waitForFunction(
      (head) => [...document.querySelectorAll('.analysis-figure-head')].some((one) => one.textContent.includes(head)),
      head,
      { timeout: 300000 },
    )
    .catch(() => console.log('no output naming', head))
  await sleep(3000)
}

/** The line under the run buttons that counts the maps a run reads. */
const runLine = (page) =>
  page.$eval('.analysis-drawer', (node) => /\d+ maps, each read[^—]*/.exec(node.textContent ?? '')?.[0]?.trim() ?? '')

/** The pooled table's rows: every pair the run compared. */
const pairs = (page) =>
  page.$$eval('.analysis-figure-scroll table', (tables) =>
    tables.slice(0, 1).flatMap((t) => [...t.querySelectorAll('tr')].slice(1).map((r) => r.textContent.trim().replace(/\s+/g, ' '))),
  )

async function exportPng(page, block, name) {
  const download = page.waitForEvent('download', { timeout: 30000 })
  await block.locator('.analysis-figure-head button', { hasText: /^PNG$/ }).first().click()
  const file = await (await download).path()
  copyFileSync(file, `${OUT}/${name}.png`)
  console.log('saved', name)
}

async function hicrepDeck(dark, maps = [HIC, YEAST]) {
  const page = await fresh(dark)
  // The cooler a second time, in a cell of its own: compared like any map, at
  // 1 with the first cell (§18.8).
  await page.goto(`${BASE}/#uri=${YEAST}&view=region&region=IV:1000000-1400000&maps=${maps.join('|')}`)
  await page
    .waitForFunction((n) => document.querySelectorAll('.deck-grid .heatmap-canvas').length >= n, maps.length + 1, {
      timeout: 180000,
    })
    .catch(() => console.log(`!! fewer than ${maps.length + 1} maps drew`))
  await sleep(3000)
  await fold(page, 'Fold the General panel')
  await fold(page, 'Fold the Aesthetics panel')
  await openTask(page, 'Reproducibility')
  await run(page, 'Stratum-adjusted correlation')
  return page
}

try {
  // ---- Reproducibility on three maps --------------------------------------
  let page = await hicrepDeck(false)
  let block = matrixBlock(page, 'Stratum-adjusted correlation')
  console.log('hicrep run line:', await runLine(page))
  console.log('hicrep pairs:', JSON.stringify(await pairs(page)))
  // The drawer from its run row down: the count of maps the run read, every
  // cell of the deck, the copy among them, and no error.
  await page.locator('.analysis-drawer button', { hasText: /^run(\s+on)?\s*$/i }).first().scrollIntoViewIfNeeded()
  await sleep(600)
  await page.screenshot({ path: `${OUT}/cc00-hicrep-drawer.png` })
  console.log('shot cc00-hicrep-drawer')
  console.log('hicrep cells:', JSON.stringify(await printed(block)))
  await shotOf(block, 'cc01-hicrep-matrix')

  await block.locator('.figure-enlarge').first().click()
  await page.waitForSelector('.modal-stage .figure-chart svg', { timeout: 20000 })
  await sleep(1500)
  await page.screenshot({ path: `${OUT}/cc02-hicrep-dialog.png` })
  console.log('shot cc02-hicrep-dialog')
  await page.keyboard.press('Escape')
  await sleep(1200)

  block = matrixBlock(page, 'Stratum-adjusted correlation')
  await exportPng(page, block, 'cc03-hicrep-exported')

  const strip = block.locator('.figure-strip select').first()
  if ((await strip.count()) > 0) {
    await strip.selectOption('viridis')
    await sleep(1800)
    console.log('hicrep cells on viridis:', JSON.stringify(await printed(block)))
    await shotOf(block, 'cc04-hicrep-viridis')
  }

  // ---- the star on the copy -------------------------------------------------
  // The run about the third cell, the cooler's copy: the first map is one of
  // its others, at 1, and so is the `.hic`.
  if ((await strip.count()) > 0) {
    await strip.selectOption('')
    await sleep(1200)
  }
  // Pressed by its handler: the drawer is over the deck, and the star is
  // what a reader would press before opening it.
  await page.locator('.deck-grid .deck-star').nth(2).evaluate((star) => star.click())
  await sleep(2500)
  await page.locator('.analysis-drawer button', { hasText: /^run(\s+on)?\s*$/i }).first().click()
  await sleep(1500)
  await page
    .waitForFunction(() => document.querySelector('.analysis-drawer .analysis-spinner') === null, null, { timeout: 300000 })
    .catch(() => console.log('the run on the copy did not finish'))
  await sleep(2500)
  console.log('starred copy, run line:', await runLine(page))
  console.log('starred copy, pairs:', JSON.stringify(await pairs(page)))
  console.log(
    'starred copy, errors:',
    JSON.stringify(await page.$$eval('.analysis-drawer .inline-error', (all) => all.map((x) => x.textContent.trim()))),
  )
  await page.locator('.analysis-drawer button', { hasText: /^run(\s+on)?\s*$/i }).first().scrollIntoViewIfNeeded()
  await sleep(600)
  await page.screenshot({ path: `${OUT}/cc01c-hicrep-starred-copy.png` })
  console.log('shot cc01c-hicrep-starred-copy')


  // ---- five maps, where a file's name is wider than its column --------------
  // Each name goes onto more lines under its own column, rather than the
  // library dropping every other one.
  await page.context().close()
  page = await hicrepDeck(false, [HIC, YEAST, HIC, YEAST])
  block = matrixBlock(page, 'Stratum-adjusted correlation')
  console.log('five maps, x names:', JSON.stringify(
    await block.evaluate((node) => [...node.querySelectorAll('svg text')].map((t) => t.textContent).filter((t) => /Yeast/.test(t))),
  ))
  await shotOf(block, 'cc01b-hicrep-five-maps')

  // ---- the same, dark ------------------------------------------------------
  await page.context().close()
  page = await hicrepDeck(true)
  block = matrixBlock(page, 'Stratum-adjusted correlation')
  await shotOf(block, 'cc05-hicrep-dark')
  await page.context().close()

  // ---- Track correlation on five bigWigs -----------------------------------
  page = await fresh(false)
  await page.goto(`${BASE}/?config=${BASE}/demo/yeast/Yeast_tracks.chromosomix.json`)
  await sleep(6000)
  await fold(page, 'Fold the General panel')
  await fold(page, 'Fold the Aesthetics panel')
  await openTask(page, 'Track correlation')
  const boxes = page
    .locator('.analysis-form .field')
    .filter({ has: page.locator('.field-label', { hasText: /^tracks$/i }) })
    .first()
    .locator('input[type="checkbox"]')
  for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).check()
  await sleep(800)
  await run(page, 'Track correlation')
  block = matrixBlock(page, 'Track correlation')
  console.log('trackcorr cells:', JSON.stringify(await printed(block)))
  await shotOf(block, 'cc06-trackcorr-matrix')
  await exportPng(page, block, 'cc07-trackcorr-exported')
  await page.context().close()
} catch (e) {
  console.log('FAILED', String(e).slice(0, 800))
} finally {
  console.log('page errors:', errors.length === 0 ? 'none' : JSON.stringify(errors.slice(0, 8)))
  await browser.close()
}
