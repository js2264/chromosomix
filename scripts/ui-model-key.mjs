/**
 * A 3D model's key on its figures, and a deck's PDF cut at each cell's edge
 * (§16.5, §25.7), in headless Chromium on the yeast micro-C demo with its model
 * dropped beside the map.
 *
 * The model's key is DOM in the cell's corner, so its PNG and PDF carried none;
 * now every figure of a model draws it where the cell has it. This saves the
 * model's PNG and PDF from its 3D card through a stand-in save dialog that keeps
 * the bytes — coloured by sequence with one sequence ghosted (a faint row), then
 * by ATAC (a ramp and its two ends), then with the *legend* switch off (no key)
 * — and writes the files themselves next to the shots, each PDF rendered with
 * `pdftoppm` and its text read with `pdftotext`, which must hold the key's words.
 *
 * Then the whole model is drawn, nothing ghosted, framed whole and zoomed past
 * its cell, and the deck is saved as a PDF and a PNG from the Export card: on
 * the PDF's page the model must stop at its cell's frame, as it does on the PNG,
 * where it used to run over the air between cells and off the page.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-model-key.mjs [out-dir]   # mk01 … mk05, mk-*.png, mk-*.pdf, mk-*-page.png
 */

import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const WIDTH = 1920
const HEIGHT = 1100
const g = await gallery(OUT, { width: WIDTH, height: HEIGHT })
const { page } = g

// The stand-in save dialog, which keeps every file's bytes whole (`ui-vector-pdf.mjs`'s).
await page.addInitScript(() => {
  window.__saves = []
  window.showSaveFilePicker = async (options) => {
    const record = { suggested: options.suggestedName, bytes: 0, data: null }
    window.__saves.push(record)
    return {
      name: options.suggestedName,
      createWritable: async () => ({
        write: async (blob) => {
          record.data = await new Promise((resolve) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result)
            reader.readAsDataURL(blob)
          })
          record.bytes = blob.size
        },
        close: async () => {},
      }),
    }
  }
})

/** Wait for the next save, write its bytes under `name`, and describe a PDF. */
let saved = 0
async function keep(name) {
  saved++
  await page
    .waitForFunction((n) => window.__saves.length >= n && window.__saves[n - 1].bytes > 0, saved, { timeout: 120000 })
    .catch(() => {})
  const save = await page.evaluate((n) => window.__saves[n - 1] ?? null, saved)
  if (save === null || typeof save.data !== 'string') {
    console.log(`${name}: nothing was saved`)
    return
  }
  const path = join(OUT, name)
  writeFileSync(path, Buffer.from(save.data.slice(save.data.indexOf(',') + 1), 'base64'))
  console.log(`${name}: suggested ${save.suggested}, ${save.bytes.toLocaleString('en-US')} bytes`)
  if (!name.endsWith('.pdf')) return
  const stem = name.replace(/\.pdf$/, '')
  try {
    const text = execFileSync('pdftotext', ['-layout', path, '-']).toString().replace(/\s+/g, ' ').trim()
    console.log(`  its text: ${text.slice(0, 300)}${text.length > 300 ? '…' : ''}`)
    execFileSync('pdftoppm', ['-png', '-r', '110', '-singlefile', path, join(OUT, `${stem}-page`)])
    console.log(`  wrote ${stem}-page.png`)
  } catch (error) {
    console.log(`  (poppler could not read ${name}: ${String(error).split('\n')[0]})`)
  }
}

const shot = async (name, options = {}) => {
  await page.mouse.move(WIDTH - 4, HEIGHT - 4)
  await sleep(300)
  await page.screenshot({ path: join(OUT, `${name}.png`), ...options })
  console.log(`wrote ${name}.png`)
}

const press = async (title) => {
  for (const button of await page.locator(`button[title^="${title}"]`).all()) {
    if (await button.isVisible()) {
      await button.click()
      await sleep(700)
      return true
    }
  }
  return false
}

const model = () => page.locator('.structure-settings').first()
const field = (label) =>
  model().locator('.field').filter({ has: page.locator('.field-label', { hasText: new RegExp(`^${label}$`) }) }).first()

/** Save the model from its 3D card, in `format`. */
async function saveModel(format, name) {
  await model().scrollIntoViewIfNeeded()
  await model().locator('.select-format').selectOption(format)
  await sleep(300)
  await model().locator('.export-acts button').first().click()
  await keep(name)
}

/** What the cell's key says, as the screen has it. */
const keySays = () =>
  page.evaluate(() => {
    const key = document.querySelector('.deck-structure .structure-key')
    if (key === null || key.classList.contains('hidden')) return '(no key)'
    return (key.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  })

await page.goto(`${g.base}/?config=${g.base}/demo/yeast/Yeast_microC.chromosomix.json`)
await page.waitForSelector('.heatmap-canvas', { timeout: 180000 })
await sleep(6000)
await press('Fold the General panel')

// The model, dropped on the Structures card.
await page.evaluate(async (url) => {
  const card = document.querySelector('.structure-card')
  const bytes = await (await fetch(url)).arrayBuffer()
  const transfer = new DataTransfer()
  transfer.items.add(new File([bytes], 'Yeast_structure.g3d.gz', { type: 'application/gzip' }))
  for (const kind of ['dragenter', 'dragover', 'drop']) {
    card.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: transfer }))
  }
}, `${g.base}/demo/yeast/Yeast_structure.g3d.gz`)
await page.waitForSelector('.deck-structure', { timeout: 60000 })
await page
  .waitForFunction(() => { const n = document.querySelector('.structure-note'); return n === null || n.classList.contains('hidden') }, null, { timeout: 90000 })
  .catch(() => {})
await sleep(6000)

// By sequence, with II ghosted from the key: a faint row.
const ghost = page.locator('.deck-structure .structure-key .structure-key-name').filter({ hasText: /^II$/ }).first()
if ((await ghost.count()) > 0) {
  await ghost.click()
  await sleep(1500)
}
console.log('key, by sequence:', await keySays())
await shot('mk01-deck-by-sequence')
await saveModel('png', 'mk-model-sequence.png')
await saveModel('pdf', 'mk-model-sequence.pdf')

// By ATAC: a ramp, its two ends.
const options = await model().locator('select option').evaluateAll((nodes) => nodes.map((node) => [node.value, node.textContent]))
const atac = options.find(([value, text]) => value.startsWith('track:') && /atac/i.test(text) && !/peak/i.test(text))
if (atac !== undefined) {
  await field('colour by').locator('select').selectOption(atac[0])
  await sleep(4000)
}
console.log('key, by ATAC:', await keySays())
await shot('mk02-deck-by-atac')
await saveModel('png', 'mk-model-atac.png')
await saveModel('pdf', 'mk-model-atac.pdf')

// The legend switch off: the screen's key goes, and so does the figure's.
await press('legend —')
await sleep(1500)
console.log('key, legend off:', await keySays())
await saveModel('png', 'mk-model-no-legend.png')
await press('legend —')
await sleep(1500)

// The whole model drawn — by sequence, nothing ghosted — framed whole, then
// zoomed past its cell; then the deck as a PDF and a PNG.
await field('colour by').locator('select').selectOption('sequence')
await field('outside window').locator('select').selectOption('show')
await sleep(1500)
await model().locator('button', { hasText: /^everything$/ }).first().click()
await sleep(1500)
const cell = await page.locator('.deck-structure canvas').first().boundingBox()
await page.mouse.move(cell.x + cell.width * 0.5, cell.y + cell.height * 0.5)
for (let k = 0; k < 4; k++) {
  await page.mouse.wheel(0, -300)
  await sleep(150)
}
await sleep(2500)
await shot('mk03-deck-model-zoomed')
const exportCard = page.locator('.controls-card').filter({ has: page.locator('.controls-title', { hasText: /^Export$/ }) }).first()
await exportCard.scrollIntoViewIfNeeded()
await exportCard.locator('.select-format').selectOption('pdf')
await sleep(300)
await exportCard.locator('.export-acts button').first().click()
await keep('mk-deck.pdf')
await exportCard.locator('.select-format').selectOption('png')
await sleep(300)
await exportCard.locator('.export-acts button').first().click()
await keep('mk-deck.png')

if (g.errors.length === 0) console.log('no page errors')
await g.close()
