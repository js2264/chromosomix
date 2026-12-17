/**
 * Drive the editing of a reference's letters and ⌘F's find in headless
 * Chromium, and write what each state looks like (§8.8).
 *
 * The yeast tracks demo, its FASTA's letters on chromosome IV: ⌘F and a typed
 * `gattac`, its one lane under the sequence and the first hit selected; Enter
 * to the next; Escape back to the tracks, the hit being edited as any letters
 * selected are; a G typed over it, ATTA after it and two of those taken back
 * with ⌫ — the tracks drawn through the edit, a peak cut by the insertion, the
 * find run again; the readout over a typed base; a drag across the letters,
 * editing from that moment, a key that is no base kept from the app and said
 * so, Escape leaving the stretch selected with *edit* beside *copy*, and a
 * click that is a caret; the lane's menu; the edits' ticks at 20 kb; the
 * FASTA saved and checked against the demo's own, base for base; the list of
 * edits saved as a VCF and checked by putting every record into the demo's
 * FASTA, as bcftools consensus would, against the FASTA saved; every step
 * undone with Ctrl+Z and redone; a reload that brings the edit back. Then the
 * two smaller changes beside it: a line track drawn in its own colour with
 * *track outline* on, and *Find a motif*'s density lane on II named by its bin.
 * Last, the find and the edit in the dark theme. Prints what each step found.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-sequence-edit.mjs [out-dir]
 */

import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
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
const TRACKS = `${BASE}/?config=${BASE}/demo/yeast/Yeast_tracks.chromosomix.json`
const FILES = join(OUT, 'files')
mkdirSync(FILES, { recursive: true })
const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH
const executablePath = browsers !== undefined && existsSync(join(browsers, 'chromium')) ? join(browsers, 'chromium') : undefined

const browser = await chromium.launch({
  ...(executablePath === undefined ? {} : { executablePath }),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const errors = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let context = null
let page = null
async function fresh(scheme = 'light', keep = null) {
  context = keep ?? (await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, colorScheme: scheme, acceptDownloads: true }))
  const next = await context.newPage()
  next.on('pageerror', (e) => errors.push(String(e)))
  next.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return next
}
const fold = async (title) => {
  for (const b of await page.$$(`button[title^="${title}"]`)) {
    if (await b.isVisible()) {
      await b.click()
      await sleep(600)
      return true
    }
  }
  return false
}
const allReady = (n) =>
  page.waitForFunction(
    (count) => {
      const rows = [...document.querySelectorAll('.annotation-card .ann-row')]
      return rows.length >= count && rows.every((row) => !/reading|loading|reopening/i.test(row.textContent ?? ''))
    },
    n,
    { timeout: 180000 },
  )
const locusBox = () => page.locator('input.search, .search-box input').first()
const goTo = async (locus, settle = 3000) => {
  const input = locusBox()
  await input.click()
  await input.fill(locus)
  await input.press('Enter')
  await sleep(settle)
  await page.mouse.move(5, 5)
  await sleep(300)
}
const canvasBox = () => page.locator('.browser-canvas').first().boundingBox()
const shot = async (name, height = 560) => {
  const box = await canvasBox()
  await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x: box.x, y: box.y - 30, width: box.width, height: Math.min(box.height + 30, height) } })
  console.log('shot', name)
}
const say = async (what) => {
  const count = (await page.locator('.find-count').textContent().catch(() => '')) ?? ''
  const badge = (await page.locator('.residue-badge:not(.hidden)').textContent().catch(() => '')) ?? ''
  console.log(`${what}: locus ${await locusBox().inputValue()} · find "${count}" · badge "${badge}"`)
}
/**
 * A page point on the sequence lane, `fraction` of the way along the data:
 * found by pointing down the canvas until the readout says the lane under the
 * pointer is the sequence's.
 */
const lettersAt = async (fraction) => {
  const box = await canvasBox()
  const x = box.x + 200 + (box.width - 200) * fraction
  for (let y = box.y + 30; y < box.y + 200; y += 4) {
    await page.mouse.move(x, y)
    await sleep(60)
    const here = await page.$$eval('.cell-tip-row.is-here .cell-tip-key', (keys) => keys.map((key) => key.textContent ?? ''))
    if (here.some((key) => key.startsWith('sequence'))) return { x, y: y + 6 }
  }
  throw new Error('no sequence lane under the pointer')
}

/** The demo's chromosome IV, as the file has it. */
function chromosome(name) {
  const text = readFileSync('demo/yeast/S288c_syn40-XIII.fa', 'utf8')
  const start = text.indexOf(`>${name}\n`)
  const end = text.indexOf('\n>', start + 1)
  return text.slice(text.indexOf('\n', start) + 1, end < 0 ? undefined : end).replace(/\s+/g, '')
}
/** Every sequence of a FASTA, by name. */
function records(text) {
  const out = new Map()
  for (const block of text.split('>').slice(1)) {
    const newline = block.indexOf('\n')
    out.set(block.slice(0, newline).trim().split(/\s+/)[0], block.slice(newline + 1).replace(/\s+/g, ''))
  }
  return out
}

try {
  page = await fresh()
  await page.goto(TRACKS)
  await page.waitForSelector('.browser-canvas', { timeout: 120000 })
  await fold('Fold the General panel')
  await fold('Fold the Aesthetics panel')
  await allReady(5)
  await fold('Fold the Annotations panel')
  await sleep(1500)

  // The letters, as the file has them.
  await goTo('IV:1,267,421-1,267,540')
  await shot('se01-letters')

  // ⌘F — Ctrl+F here — and a sequence typed: its lane, and the first hit
  // at or after the view, selected.
  await page.locator('.browser-canvas').first().click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+f')
  await sleep(500)
  await page.keyboard.type('gattac')
  await sleep(1500)
  await say('typed gattac')
  await shot('se02-find-first-hit')
  await page.keyboard.press('Enter')
  await sleep(1200)
  await say('Enter')
  await shot('se03-find-next-hit')
  await page.keyboard.press('Shift+Enter')
  await sleep(1000)
  await say('Shift+Enter')
  await page.keyboard.press('Enter')
  await sleep(1000)

  // Escape leaves the box for the tracks: the hit is selected, and being
  // edited already, as any letters selected are.
  await page.keyboard.press('Escape')
  await sleep(600)
  await say('editing the hit')
  await shot('se04-editing-the-hit')
  const hitStart = Number((await locusBox().inputValue()).replace(/,/g, '').match(/IV:(\d+)-/)?.[1] ?? 0)
  void hitStart

  // A G typed over the six: one stands in for the first, five go.
  await page.keyboard.type('G')
  await sleep(1200)
  await say('typed G over the hit')
  await shot('se05-substituted')
  // ATTA after it: inserted, the tracks drawn through it.
  await page.keyboard.type('ATTA')
  await sleep(1200)
  await say('typed ATTA')
  await shot('se06-inserted')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await sleep(1000)
  await say('two ⌫')
  await shot('se07-backspaced')

  // The readout over a base typed in: pointed at along the letters, a few
  // pixels at a time, until the card says one was.
  {
    const row = await lettersAt(0.45)
    const box = await canvasBox()
    for (let x = box.x + box.width * 0.4; x < box.x + box.width * 0.7; x += 3) {
      await page.mouse.move(x, row.y)
      await sleep(40)
      const tip = await page.$$eval('.cell-tip-row', (rows) => rows.map((each) => each.textContent?.replace(/\s+/g, ' ').trim() ?? ''))
      if (tip.some((line) => /inserted|typed over/.test(line))) {
        console.log('readout:', tip.slice(0, 2).join(' | '))
        await sleep(400)
        await shot('se08-readout-typed-base')
        break
      }
    }
  }

  // Escape stops editing; the marks stay.
  await page.keyboard.press('Escape')
  await sleep(500)
  await page.mouse.move(5, 5)
  await sleep(300)
  await say('stopped')
  await shot('se09-edited')

  // A drag across the letters: a stretch selected, and being edited from that
  // moment — no Enter, no button.
  {
    const from = await lettersAt(0.62)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 96, from.y, { steps: 8 })
    await page.mouse.up()
    await sleep(600)
    await say('dragged across the letters')
    await shot('se09a-drag-is-editing')
    // A key that is no base: kept from the app, and said so — the whole
    // window, for the toast at its foot.
    await page.keyboard.press('e')
    await sleep(500)
    console.log('toast:', await page.locator('.toast').last().textContent().catch(() => ''))
    await page.screenshot({ path: `${OUT}/se09b-no-base-key.png` })
    console.log('shot se09b-no-base-key')
    // Escape: the stretch stays selected, the keys are the app's again, and
    // *edit* beside *copy* begins again — the pointer on *edit*.
    await page.keyboard.press('Escape')
    await sleep(300)
    await page.mouse.move(from.x + 60, from.y)
    await sleep(300)
    await page.mouse.move(from.x + 60, from.y + 14)
    await sleep(400)
    const chip = page.locator('.residue-edit:not(.hidden)').first()
    if (await chip.isVisible().catch(() => false)) await chip.hover()
    await sleep(500)
    await say('Escape, the stretch kept')
    console.log('chips:', (await page.$$eval('.residue-copy:not(.hidden)', (chips) => chips.map((chip) => chip.textContent))).join(' + '))
    await shot('se09c-stopped-stretch-kept')
    // A click between two letters: the caret, editing.
    await page.mouse.click(from.x + 30, from.y)
    await sleep(600)
    await say('a click on the letters')
    await shot('se09d-click-is-caret')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await sleep(300)
  }

  // The sequence lane's menu.
  const at = await lettersAt(0.3)
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await sleep(600)
  console.log('menu:', (await page.$$eval('[role="menuitem"], .menu button', (rows) => rows.map((row) => row.textContent?.replace(/\s+/g, ' ').trim()))).join(' | '))
  await page.screenshot({ path: `${OUT}/se10-lane-menu.png`, clip: { x: at.x - 40, y: at.y - 40, width: 520, height: 520 } })
  console.log('shot se10-lane-menu')
  await page.keyboard.press('Escape')
  await sleep(400)

  // Further out: the GC trace, with a tick where the letters were edited.
  await goTo('IV:1,262,001-1,278,000')
  await shot('se11-edit-ticks-16kb', 300)

  // The FASTA: through the download a browser without a save dialog makes.
  await page.evaluate(() => {
    window.showSaveFilePicker = undefined
  })
  const gc = await lettersAt(0.3)
  await page.mouse.click(gc.x, gc.y, { button: 'right' })
  await sleep(500)
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    page.locator('text=Save the edited sequence as FASTA…').first().click(),
  ])
  const saved = join(FILES, download.suggestedFilename())
  await download.saveAs(saved)
  await sleep(500)
  const written = records(readFileSync(saved, 'utf8'))
  const IV = chromosome('IV')
  const edited = written.get('IV') ?? ''
  // Where the edit is: the first base at which the two differ.
  let first = 0
  while (first < IV.length && IV[first] === edited[first]) first++
  console.log(
    `FASTA ${download.suggestedFilename()}: ${written.size} sequences; IV ${edited.length} bp (file ${IV.length}); ` +
      `differs from ${first + 1}: file ${IV.slice(first - 4, first + 10)} → ${edited.slice(first - 4, first + 7)}; ` +
      `the rest the same: ${edited.slice(first + 3) === IV.slice(first + 6)}; I the same: ${written.get('I') === chromosome('I')}`,
  )
  const toast = await page.locator('.toast').last().textContent().catch(() => '')
  console.log('toast:', toast)

  // The list of edits, through the same download: every record put into the
  // demo's FASTA, as bcftools consensus would put it, must read as the edited
  // FASTA saved above.
  const listAt = await lettersAt(0.3)
  await page.mouse.click(listAt.x, listAt.y, { button: 'right' })
  await sleep(500)
  const [listed] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    page.locator('text=Save the list of edits as VCF…').first().click(),
  ])
  const vcfPath = join(FILES, listed.suggestedFilename())
  await listed.saveAs(vcfPath)
  await sleep(800)
  const vcf = readFileSync(vcfPath, 'utf8')
  console.log(`VCF ${listed.suggestedFilename()}:\n` + vcf.split('\n').filter((line) => line !== '' && !line.startsWith('##contig')).join('\n'))
  {
    const put = records(readFileSync('demo/yeast/S288c_syn40-XIII.fa', 'utf8'))
    const rows = vcf.split('\n').filter((line) => line !== '' && !line.startsWith('#')).map((line) => line.split('\t'))
    let refs = true
    for (const [chrom, pos, , ref, alt] of [...rows].reverse()) {
      const seq = put.get(chrom) ?? ''
      const at = Number(pos) - 1
      if (seq.slice(at, at + ref.length).toUpperCase() !== ref) refs = false
      put.set(chrom, seq.slice(0, at) + alt + seq.slice(at + ref.length))
    }
    const same = [...written.keys()].every((name) => (put.get(name) ?? '').toUpperCase() === (written.get(name) ?? '').toUpperCase())
    console.log(`list: ${rows.length} records, every REF the file's: ${refs}; put into the demo's FASTA it reads as the edited FASTA: ${same}`)
  }
  console.log('toast:', await page.locator('.toast').last().textContent().catch(() => ''))
  await page.screenshot({ path: `${OUT}/se11b-list-saved.png` })
  console.log('shot se11b-list-saved')

  // Every step undone, from the tracks: Ctrl+Z, seven times.
  await goTo('IV:1,269,951-1,270,070')
  await page.locator('.browser-canvas').first().click({ position: { x: 5, y: 5 } })
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press('Control+z')
    await sleep(250)
  }
  await sleep(1500)
  await say('seven undos')
  await shot('se12-undone')
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press('Control+Shift+z')
    await sleep(250)
  }
  await sleep(1500)
  await say('seven redos')

  // A reload: the edit comes back with the session.
  await page.reload()
  await page.waitForSelector('.browser-canvas', { timeout: 120000 })
  await fold('Show the Annotations panel')
  await allReady(5)
  await fold('Fold the Annotations panel')
  await sleep(2500)
  await goTo('IV:1,269,951-1,270,070')
  await say('after a reload')
  await shot('se13-after-reload')

  // A line track with *track outline* on, which is how the app opens: in its
  // own colour, not the ink.
  await fold('Show the Annotations panel')
  await sleep(500)
  const names = await page.$$eval('.annotation-card .ann-row', (rows) => rows.map((row) => row.querySelector('input.ann-name')?.value ?? ''))
  for (const name of ['MNase', 'ATAC']) {
    const row = page.locator('.annotation-card .ann-row').nth(names.indexOf(name))
    await row.scrollIntoViewIfNeeded()
    if ((await row.locator('select').count()) === 0) {
      await row.locator('.ann-more').click()
      await sleep(600)
    }
    const style = row.locator('select').filter({ has: page.locator('option[value="line"]') }).first()
    await style.selectOption('line')
    await sleep(500)
  }
  await fold('Fold the Annotations panel')
  await goTo('IV:1,240,001-1,300,000')
  const outline = await page.evaluate(() => JSON.parse(localStorage.getItem('chromosomix:overlays2') ?? '{}').outline ?? 'default (on)')
  console.log('track outline:', outline)
  await shot('se14-line-tracks-outline-on', 620)

  // Find a motif, its density lane named for its bin.
  await fold('Show the Analysis panel')
  await sleep(800)
  const close = page.locator('.analysis-drawer-head button').last()
  if (await close.isVisible().catch(() => false)) await close.click()
  await page.locator('.analysis-row-title', { hasText: 'Find a motif' }).first().click()
  await sleep(1200)
  const box = page.locator('.analysis-drawer input[type="text"]').first()
  await box.fill('ATATATGAANA')
  await box.press('Enter')
  await sleep(600)
  await page.locator('.analysis-drawer button', { hasText: /^run$/i }).first().click()
  await page.waitForFunction(() => /computed in/.test(document.querySelector('.analysis-drawer-body')?.innerText ?? ''), null, { timeout: 120000 })
  await sleep(1500)
  if (await close.isVisible().catch(() => false)) await close.click()
  await fold('Fold the Analysis panel')
  await sleep(800)
  // II at the window of the question asked: every track one height, so the
  // two lanes the search added, at the foot of the stack, are on screen.
  await goTo('II:719,001-766,000', 3500)
  await page.locator('.browser-canvas').first().click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('h')
  await sleep(1500)
  await page.mouse.move(5, 5)
  const rows = await page.$$eval('.annotation-card .ann-row', (rows) => rows.map((row) => row.querySelector('input.ann-name')?.value ?? ''))
  console.log('rows:', rows.join(' | '))
  await shot('se15-motif-density-named', 980)

  // Dark: the find and the edit, in a context of its own whose system
  // scheme is dark from the first frame.
  page = await fresh('dark')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(TRACKS)
  await page.waitForSelector('.browser-canvas', { timeout: 120000 })
  await fold('Fold the General panel')
  await fold('Fold the Aesthetics panel')
  await allReady(5)
  await fold('Fold the Annotations panel')
  await sleep(1500)
  await goTo('IV:1,269,951-1,270,070')
  await page.locator('.browser-canvas').first().click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+f')
  await sleep(400)
  await page.keyboard.type('gattac')
  await sleep(1500)
  await page.keyboard.press('Escape')
  await sleep(600)
  await say('dark, editing')
  await shot('se16-dark-find-and-edit')

  // The list opened as a track on a fresh tab with no edit: its records over
  // the demo's own letters, where the edit was made.
  page = await fresh()
  await page.goto(TRACKS)
  await page.waitForSelector('.browser-canvas', { timeout: 120000 })
  await fold('Fold the General panel')
  await fold('Fold the Aesthetics panel')
  await allReady(5)
  await page.evaluate(
    ({ text, name }) => {
      const zone = [...document.querySelectorAll('.ann-drop')].find((el) => /Load a track/.test(el.textContent ?? ''))
      if (zone === undefined) throw new Error('no drop zone for a track')
      const transfer = new DataTransfer()
      transfer.items.add(new File([text], name))
      for (const kind of ['dragenter', 'dragover', 'drop']) zone.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: transfer }))
    },
    { text: vcf, name: listed.suggestedFilename() },
  )
  await sleep(2500)
  await fold('Fold the Annotations panel')
  await sleep(800)
  await goTo('IV:1,269,991-1,270,030')
  // Every track one height, so the list's lane, at the foot of the stack, is on screen.
  await page.locator('.browser-canvas').first().click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('h')
  await sleep(1500)
  await page.mouse.move(5, 5)
  const rowNames = await page.$$eval('.annotation-card .ann-row', (rows) => rows.map((row) => row.querySelector('input.ann-name')?.value ?? ''))
  console.log('rows with the list:', rowNames.join(' | '))
  await shot('se17-list-over-the-original', 980)
} catch (err) {
  console.log('FAILED', err)
} finally {
  if (errors.length > 0) console.log('page errors:\n' + errors.slice(0, 12).join('\n'))
  await browser.close()
}
