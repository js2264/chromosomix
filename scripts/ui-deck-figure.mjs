/**
 * A deck saved and copied as one figure with its maps lined up, and no looser
 * than that takes (§16.5, §16.8), in headless Chromium on the yeast deck demo,
 * with tracks on one map only: the micro-C map with ATAC above it and the genes
 * to its left, the Hi-C map beside it and the micro-C map again under it, none
 * of them with a track.
 *
 * On screen the deck reserves the deepest stack on each edge on every map, so
 * the three plots line up. The figure lines them up along each row and down
 * each column instead: the map with the tracks used to be drawn lower than the
 * map beside it and further right than the one under it, by exactly its
 * tracks, in the PNG, the PDF and the copy alike; then every map left room for
 * every track and every cell was the size of the largest, so the Hi-C map had
 * the genes' width as air on its left and the map under it ATAC's height above
 * it. Now each row is as tall as its tallest cell and each column as wide as
 * its widest, and a map leaves room only for the tracks of its row and column.
 *
 * Each step keeps the files through a stand-in save dialog and clipboard and
 * writes them next to the shots: the bar's PNG at 300 dpi, the Export card's
 * PDF — rendered with `pdftoppm` (poppler) where it is installed — and the
 * bar's copy. For every PDF it prints where each map's plot stands on the page
 * (the left edge and the top of the frame its picture is clipped to, in CSS
 * pixels), where each caption starts, and the page's size: along a row the
 * tops must agree, and down a column the left edges. Then the deck turned 45°,
 * live, the tracks above the bands, saved the same way — every band filling
 * its frame, where the companions' used to stop under half a pixel short at
 * either end until the deck was opened again (§17.3); and, in a fresh window,
 * the tracks moved under the first map and to its right.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-deck-figure.mjs [out-dir]   # df01 … df03, df-*.png, df-*.pdf, df-*-page.png
 */

import { createRequire } from 'node:module'
import { execFileSync, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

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
const executablePath = browsers !== undefined && existsSync(join(browsers, 'chromium')) ? join(browsers, 'chromium') : undefined

/**
 * The yeast deck demo with a third cell, the micro-C map again, under the first,
 * and the first map's two tracks on the edges asked for — the companions have
 * none, as in a workspace whose tracks were all dropped on the first map.
 */
async function workspace(atac, genes) {
  const config = await (await fetch(`${BASE}/demo/yeast/Yeast_deck.chromosomix.json`)).json()
  const tab = config.tabs[0]
  tab.state.maps = 'Yeast_hic.hic|Yeast_microC_G2M_1kb.cool'
  tab.deck = { columns: 2 }
  const on = (edge) => ({ top: edge === 'top', right: edge === 'right', bottom: edge === 'bottom', left: edge === 'left' })
  tab.tracks.find((track) => track.id === 'demo-atac').placement = on(atac)
  tab.tracks.find((track) => track.id === 'demo-genes').placement = on(genes)
  return config
}

const browser = await chromium.launch({
  ...(executablePath === undefined ? {} : { executablePath }),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
// The stand-in save dialog and clipboard, which keep every file's bytes whole.
function standIns() {
  const dataUrl = (blob) =>
    new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.readAsDataURL(blob)
    })
  window.__saves = []
  window.showSaveFilePicker = async (options) => {
    const record = { suggested: options.suggestedName, bytes: 0, data: null }
    window.__saves.push(record)
    return {
      name: options.suggestedName,
      createWritable: async () => ({
        write: async (blob) => {
          record.data = await dataUrl(blob)
          record.bytes = blob.size
        },
        close: async () => {},
      }),
    }
  }
  window.__copied = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: async (items) => {
        for (const item of items) window.__copied.push(await dataUrl(await item.getType('image/png')))
      },
      writeText: async () => {},
    },
  })
}
const errors = []
let context = null
let page = null
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log('shot', name) }
const exportCard = () => page.locator('.controls-card').filter({ has: page.locator('.controls-title', { hasText: /^Export$/ }) }).first()

/**
 * Open the workspace in a fresh window — a window that remembers a tab opens
 * that tab and not `?config=` — and wait for the three maps and the first
 * map's lanes.
 */
async function open(name, atac, genes) {
  await context?.close()
  context = await browser.newContext({ viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 1 })
  await context.addInitScript(standIns)
  page = await context.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  const url = `${BASE}/demo/yeast/${name}.chromosomix.json`
  const body = JSON.stringify(await workspace(atac, genes))
  await page.route(url, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }))
  await page.goto(`${BASE}/?config=${url}`, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await page.waitForFunction(() => document.querySelectorAll('.deck-grid .heatmap-canvas').length >= 3, null, { timeout: 120000 })
  await page.waitForFunction(() => document.querySelectorAll('.deck-grid .lane-canvas:not(.hidden)').length >= 2, null, { timeout: 60000 }).catch(() => {})
  await sleep(9000)
}

/** Where each map's plot stands on screen. */
async function onScreen(label) {
  const plots = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.deck-grid > .deck-panel .heatmap-canvas')).map((canvas) => {
      const box = canvas.getBoundingClientRect()
      return `(${Math.round(box.x)}, ${Math.round(box.y)}) ${Math.round(box.width)}×${Math.round(box.height)}`
    }),
  )
  console.log(`  ${label}, each plot on screen (left, top) size: ${plots.join(' · ')}`)
}

/** Wait for the `count`th save and write its bytes to `name`. */
async function keep(count, name) {
  await page.waitForFunction((n) => window.__saves.length >= n && window.__saves[n - 1].bytes > 0, count, { timeout: 120000 })
  const save = await page.evaluate((n) => window.__saves[n - 1], count)
  const bytes = Buffer.from(save.data.slice(save.data.indexOf(',') + 1), 'base64')
  writeFileSync(join(OUT, name), bytes)
  console.log(`  ${name}: suggested ${save.suggested}, ${bytes.length.toLocaleString('en-US')} bytes${name.endsWith('.png') ? `, ${pngSize(bytes)}` : ''}`)
  return join(OUT, name)
}

/** A PNG's pixel size, from its header. */
function pngSize(bytes) {
  return `${bytes.readUInt32BE(16)} × ${bytes.readUInt32BE(20)} px`
}

/**
 * The content stream of a page of `ui/vector.ts`'s — object 4, opened with the
 * one `cm` that turns CSS pixels into points (y up) — and the page's height in
 * CSS pixels.
 */
function contentOf(path) {
  const text = readFileSync(path).toString('latin1')
  const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text)
  const header = /4 0 obj\n<< \/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/.exec(text)
  if (box === null || header === null) return { lines: [], height: 0 }
  const at = header.index + header[0].length
  const raw = Buffer.from(text.slice(at, at + Number(header[1])), 'latin1')
  const content = (header[2] === undefined ? raw : inflateSync(raw)).toString('latin1')
  return { lines: content.split('\n'), height: (Number(box[2]) * 96) / 72 }
}

/** The page's size in CSS pixels. */
function pageOf(path) {
  const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(readFileSync(path).toString('latin1'))
  return box === null ? { width: 0, height: 0 } : { width: (Number(box[1]) * 96) / 72, height: (Number(box[2]) * 96) / 72 }
}

/**
 * Where each map's plot stands on the page: the frame its picture is clipped
 * to, the path closed by the last `W n` before the image. The image itself can
 * run past the frame by part of a bin, which differs from one map to the next.
 */
function frames(path) {
  const { lines, height } = contentOf(path)
  const found = []
  lines.forEach((line, i) => {
    if (!/^\/Im\d+ Do$/.test(line)) return
    let j = i
    while (j > 0 && lines[j] !== 'W n') j--
    const points = []
    for (let k = j - 1; k >= 0; k--) {
      if (lines[k] === 'h') continue
      const point = /^([\d.-]+) ([\d.-]+) [ml]$/.exec(lines[k])
      if (point === null) break
      points.push([Number(point[1]), Number(point[2])])
    }
    if (points.length === 0) return
    found.push({ left: Math.min(...points.map((p) => p[0])), top: height - Math.max(...points.map((p) => p[1])) })
  })
  return found
}

/** Where each caption starts on the page: its heading, the map's region. */
function captions(path) {
  const { lines, height } = contentOf(path)
  const found = []
  lines.forEach((line, i) => {
    const at = /^1 0 0 1 ([\d.-]+) ([\d.-]+) Tm$/.exec(line)
    if (at !== null && /^\(\w+:[\d,]+-[\d,]+\) Tj$/.test(lines[i + 1] ?? '')) found.push({ left: Number(at[1]), top: height - Number(at[2]) })
  })
  return found
}

/** Whether the first two stand level along a row, and the first and third down a column. */
function lined(label, spots) {
  const at = spots.map((spot) => `(${spot.left.toFixed(2)}, ${spot.top.toFixed(2)})`).join(' · ')
  if (spots.length < 3) return `  ${label} (left, top): ${at}`
  const row = Math.abs(spots[0].top - spots[1].top) < 0.01 ? 'level' : `${(spots[1].top - spots[0].top).toFixed(2)} px apart`
  const column = Math.abs(spots[0].left - spots[2].left) < 0.01 ? 'level' : `${(spots[2].left - spots[0].left).toFixed(2)} px apart`
  return `  ${label} (left, top): ${at}\n    along the first row the tops are ${row}; down the first column the left edges are ${column}`
}

/** Save the deck from the bar (PNG), the Export card (PDF) and copy it; print where the maps stand. */
async function saveAll(stem) {
  const saves = await page.evaluate(() => window.__saves.length)
  await page.locator('.deck-save').first().click()
  await keep(saves + 1, `df-${stem}.png`)
  const card = exportCard()
  await card.locator('.select-format').selectOption('pdf')
  await sleep(300)
  await card.locator('.export-acts button').first().click()
  const pdf = await keep(saves + 2, `df-${stem}.pdf`)
  const { height, width } = pageOf(pdf)
  console.log(`  the PDF's page: ${width.toFixed(2)} × ${height.toFixed(2)} CSS px`)
  console.log(lined("the plots on the PDF's page", frames(pdf)))
  console.log(lined('their captions', captions(pdf)))
  try {
    execFileSync('pdftoppm', ['-png', '-r', '96', '-singlefile', pdf, join(OUT, `df-${stem}-page`)])
    console.log(`  wrote df-${stem}-page.png`)
  } catch (error) {
    console.log(`  (poppler not available to render df-${stem}.pdf: ${String(error).split('\n')[0]})`)
  }
  const copies = await page.evaluate(() => window.__copied.length)
  await page.locator('.deck-copy').first().click()
  await page.waitForFunction((n) => window.__copied.length > n, copies, { timeout: 60000 })
  const data = await page.evaluate(() => window.__copied[window.__copied.length - 1])
  const copied = Buffer.from(String(data).replace(/^data:image\/png;base64,/, ''), 'base64')
  writeFileSync(join(OUT, `df-${stem}-copied.png`), copied)
  console.log(`  df-${stem}-copied.png: ${pngSize(copied)}`)
}

try {
  // The micro-C map with ATAC above it and the genes to its left.
  await open('Deck_figure_tracks_above', 'top', 'left')
  await shot('df01-deck')
  await onScreen('tracks above and left of the first map')
  await saveAll('deck')

  // Turned, the deck's turn: both tracks above the first map's band.
  await page.locator('button[title^="Turn this map"]:visible').first().click()
  await sleep(6000)
  await shot('df02-turned')
  await onScreen('turned')
  await saveAll('turned')

  // The tracks under the first map and to its right, unturned: the plots stood
  // level already, and the captions under them now do too.
  await open('Deck_figure_tracks_below', 'bottom', 'right')
  await shot('df03-below-right')
  await onScreen('tracks under and right of the first map')
  await saveAll('below-right')

  console.log(errors.length === 0 ? 'no page errors' : `page errors:\n${errors.join('\n')}`)
} finally {
  await browser.close()
}
