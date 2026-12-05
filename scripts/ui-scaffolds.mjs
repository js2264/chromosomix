/**
 * A metagenome's map laid out as its scaffolds (§8.12, dev), in headless
 * Chromium on a copy of the mock community's map of the clusters that holds
 * metaTOR's scaffold columns — `scaffold`, `scaffold_rank` and
 * `scaffold_orientation`, which `metator scaffold` stores in its contigs table.
 * The copy is made by metaTOR, not here: `metator scaffold MM133.metacool -a
 * assembly.fa -o out`, then `out/MM133.metacool` copied to `data/` under the
 * name `SCAFFOLDS` gives (`data/MM133_scaffolds.metacool` by default).
 *
 * `?dev` turns every dev feature on, the curation and the reference editor
 * among them, so *map by scaffolds* lays the genomes out (§33.4) rather than
 * ordering them (§7.6). A MAG of 35 contigs whose two large scaffolds the
 * file's order interleaves (`MM133_metator_00715_00000`), with the `scaffold`
 * lane added from the Metadata card — its two colours alternating along the
 * genome — then laid out from the lane's row: the note saying what was done,
 * the heading's `· 46 laid out`, a run of one colour per scaffold, the turned
 * contigs named `…_e1` at the contigs' level, and the genome's stage opened on
 * the one step the press kept. Then the Map card's `order` row and its *file
 * order*, which undoes the layouts. A MAG of 102 contigs nearly all in one
 * scaffold of 3.4 Mb (`MM133_metator_00001_00001`) laid out and as the file
 * has it — a chromosome put back together, its turned contigs turned; a
 * junction with a turned contig (`SCAFFOLDS_JUNCTION`), the last 10 kb of the
 * one against the first 10 kb of the sequence after it — the turned contig's
 * end laid out, which holds their contacts, and its start as the file has it,
 * which holds next to none; and the dark theme. Prints what it found at each step — the row, its
 * tooltip, the note, the heading, the order row and the first contigs of the
 * Contigs card — so a picture that did not change is a line in the log as
 * well.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-scaffolds.mjs [out-dir]   # sc01 … sc16
 */

import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const COPY = process.env.SCAFFOLDS ?? 'data/MM133_scaffolds.metacool'
const GENOME = process.env.SCAFFOLDS_GENOME ?? 'MM133_metator_00715_00000'
const CHROMOSOME = process.env.SCAFFOLDS_CHROMOSOME ?? 'MM133_metator_00001_00001'
// Two contigs side by side in a scaffold, the second turned, and the first's length:
// in MM133_metator_00005_00002, 96 of the 102 contacts between their 10 kb ends are
// between the two ends the layout joins.
const JUNCTION = process.env.SCAFFOLDS_JUNCTION ?? 'NODE_2282_len_183810|NODE_3297_len_37498|183810'
mkdirSync(OUT, { recursive: true })
if (!existsSync(COPY)) {
  console.error(`${COPY} is not here: metator scaffold writes the map of the clusters with its scaffold columns; copy it there.`)
  process.exit(1)
}

const g = await gallery(OUT, { width: 1800, height: 1100, scale: 2 })
const { page, shot } = g
page.on('pageerror', (error) => console.log('page error:', String(error).slice(0, 300)))
page.on('console', (message) => {
  if (message.type() === 'error') console.log('console error:', message.text().slice(0, 300))
})

const URI = encodeURIComponent(`${g.base}/${COPY}`)
const open = async (hash) => {
  await page.goto(`${g.base}/?dev#uri=${URI}&${hash}`)
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.getBoundingClientRect().width > 200), null, {
    timeout: 120_000,
  })
  await sleep(4000)
}

/** The largest canvas on the page — the map — in page pixels. */
const mapBox = () =>
  page.evaluate(() => {
    const canvas = [...document.querySelectorAll('canvas')]
      .filter((node) => node.getBoundingClientRect().width > 200)
      .sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]
    const box = canvas.getBoundingClientRect()
    return { left: box.left, top: box.top, width: box.width, height: box.height }
  })

/** The lane over the map and the map's top, close up. */
async function lanes(name, height = 150, below = 260) {
  const box = await mapBox()
  const path = join(OUT, `${name}.png`)
  await page.screenshot({ path, clip: { x: box.left - 30, y: box.top - height, width: box.width + 60, height: height + below } })
  console.log(`wrote ${name}.png`)
}

async function columnOpen(key, selector, open) {
  const shown = await page.evaluate((s) => {
    const node = document.querySelector(s)
    return node !== null && node.getBoundingClientRect().width > 0
  }, selector)
  if (shown !== open) {
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
    await page.keyboard.press(key)
    await sleep(700)
  }
}

/** The Annotations column open and the Metadata card unfolded. */
async function metadataCard() {
  await columnOpen('2', '.metadata-card', true)
  await page.evaluate(() => {
    const card = document.querySelector('.metadata-card')
    if (card?.classList.contains('is-folded')) card.querySelector(':scope > .card-head')?.click()
  })
  await sleep(400)
}

async function add(value) {
  const said = await page.evaluate((v) => {
    const select = document.querySelector('.metadata-card select')
    if (select === null) return 'no metadata card'
    const option = [...select.options].find((o) => o.value === v)
    if (option === undefined) return `no ${v}`
    if (option.disabled) return `${v} offered but greyed`
    select.value = v
    select.dispatchEvent(new Event('change', { bubbles: true }))
    ;[...document.querySelectorAll('.metadata-card button')].find((b) => b.textContent?.trim() === 'add')?.click()
    return 'added'
  }, value)
  console.log(`  ${value}: ${said}`)
  await sleep(2500)
}

/** The row of the `scaffold` column, as text, and its button's tooltip. */
const scaffoldRow = () =>
  page.evaluate(() => {
    const row = document.querySelector('.metadata-card .ann-row[data-id$="contigs:scaffold"]')
    if (row === null) return 'no scaffold row'
    const button = [...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'map by scaffolds')
    return `${row.innerText.replace(/\n+/g, ' / ')}\n    tooltip: ${button?.title ?? 'no button'}`
  })

/** The genome's first contigs, as its Contigs card lists them (§5.8), in the order the map draws them. */
const firstContigs = () =>
  page.evaluate(() => {
    const names = [...document.querySelectorAll('.seq-card .seq-row .seq-name')].map((node) => node.textContent?.trim() ?? '')
    return names.slice(0, 8).join(', ') || 'no contig listed'
  })

/** The level of the genome's map (§5.8): `bin` or `contig`, through the Contigs card's select. */
async function level(value) {
  await page.evaluate((v) => {
    const select = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'contig') && [...s.options].some((o) => o.value === 'bin'))
    if (select === undefined || select.value === v) return
    select.value = v
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
  await sleep(3500)
}

/** The Map card's `order` row: whether it is there, and what it says. */
const orderRow = () =>
  page.evaluate(() => {
    const row = [...document.querySelectorAll('.field')].find((node) => node.querySelector('.field-label')?.textContent === 'order' && !node.closest('.metadata-card'))
    if (row === undefined) return 'no order row'
    return `${row.classList.contains('hidden') ? 'hidden' : 'shown'}: ${row.title}`
  })

/** The heading's word on the genomes (§33.4), and the File card's `laid out` row. */
const heading = () =>
  page.evaluate(() => {
    const chip = document.querySelector('.crumb-genomes-button')?.textContent?.trim() ?? 'no chip'
    const row = [...document.querySelectorAll('.file-card tr, .file-card .kv-row, .file-card div')].find((node) => /^laid out/.test(node.textContent?.trim() ?? ''))
    return `${chip}${row === undefined ? '' : ` · File card: ${row.textContent?.replace(/\s+/g, ' ').trim()}`}`
  })

/** Press *map by scaffolds* on the `scaffold` row, and read the note it leaves. */
async function layOut() {
  const pressed = await page.evaluate(() => {
    const row = document.querySelector('.metadata-card .ann-row[data-id$="contigs:scaffold"]')
    const button = row === null ? undefined : [...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'map by scaffolds')
    button?.click()
    return button !== undefined
  })
  if (!pressed) {
    console.log('  map by scaffolds: not there')
    return
  }
  const note = await page
    .waitForSelector('.toast-label', { timeout: 120_000 })
    .then((handle) => handle.textContent())
    .catch(() => 'no note')
  console.log(`  map by scaffolds: pressed — note: ${note}`)
}

/** The Map card's *file order*. */
async function fileOrder() {
  await columnOpen('3', '.controls-card', true)
  const pressed = await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'file order')
    button?.click()
    return button !== undefined
  })
  console.log(`  file order: ${pressed ? 'pressed' : 'not there'}`)
  await sleep(8000)
}

// ---------------------------------------------------------------------------
// One MAG as the file has it, then laid out as its scaffolds.
// ---------------------------------------------------------------------------

await open(`view=genome&genome=${GENOME}&level=bin`)
await metadataCard()
await add('contigs/scaffold')
console.log('the scaffold row:', await scaffoldRow())
console.log('the order row before:', await orderRow())
console.log('the heading before:', await heading())
console.log('first contigs before:', await firstContigs())
await shot('sc01-file-order')
await lanes('sc02-file-order-lane')

// The row, the button hovered.
{
  const row = page.locator('.metadata-card .ann-row[data-id$="contigs:scaffold"]').first()
  await row.scrollIntoViewIfNeeded()
  const button = row.locator('button', { hasText: 'map by scaffolds' }).first()
  await button.hover()
  await sleep(1200)
  const box = await row.boundingBox()
  if (box !== null) {
    await page.screenshot({ path: join(OUT, 'sc03-row.png'), clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 } })
    console.log('wrote sc03-row.png')
  }
  await page.mouse.move(5, 500)
}

await layOut()
await sleep(800)
console.log('the heading after:', await heading())
console.log('the order row after:', await orderRow())
console.log('first contigs after:', await firstContigs())
await shot('sc04-laid-out')
await lanes('sc05-laid-out-lane')
// The heading, close up.
{
  const chip = page.locator('.crumb-genomes-button').first()
  const box = await chip.boundingBox()
  if (box !== null) {
    await page.screenshot({ path: join(OUT, 'sc06-heading.png'), clip: { x: box.x - 90, y: box.y - 14, width: box.width + 420, height: box.height + 28 } })
    console.log('wrote sc06-heading.png')
  }
}
await level('contig')
console.log('first contigs at the contigs’ level:', await firstContigs())
await shot('sc07-contigs-laid-out')
await level('bin')

// The genome's stage, on the one step the press kept (§27.10).
await page.keyboard.press('Control+p')
await sleep(400)
await page.keyboard.type('Edit genome')
await sleep(400)
await page.keyboard.press('Enter')
await page.waitForSelector('.genome-picker-row, .modal-edit', { timeout: 30_000 })
if ((await page.$('.genome-picker-row')) !== null && (await page.$('.modal-edit')) === null) {
  await page.fill('.genome-picker-filter', GENOME)
  await sleep(300)
  await page.click('.genome-picker-row')
}
await page.waitForSelector('.modal-edit', { timeout: 30_000 })
for (let i = 0; i < 240; i++) {
  await sleep(500)
  if (await page.evaluate(() => document.querySelector('.edit-status')?.classList.contains('hidden'))) break
}
await sleep(800)
await g.settled()
console.log('the stage:', await g.text('.modal-edit .modal-title'))
console.log('its history:', (await g.history()).join(' | '))
await shot('sc08-stage')
// Closed by its ✕: Escape never closes the stage (§27.3).
await page.click('.modal-edit .btn-close')
await page.waitForSelector('.modal-edit', { state: 'detached', timeout: 30_000 }).catch(() => undefined)
await sleep(6000)
console.log('the heading after the stage:', await heading())

// The Map card's order row, shown while a layout is drawn.
{
  await columnOpen('3', '.controls-card', true)
  console.log('the order row:', await orderRow())
  const row = page
    .locator('.field', { has: page.locator('.field-label', { hasText: /^order$/ }) })
    .filter({ hasNot: page.locator('.ann-row') })
    .last()
  if ((await row.count()) > 0) {
    await row.scrollIntoViewIfNeeded()
    const box = await row.boundingBox()
    if (box !== null) {
      await page.screenshot({ path: join(OUT, 'sc09-order-row.png'), clip: { x: box.x - 140, y: box.y - 60, width: box.width + 280, height: box.height + 120 } })
      console.log('wrote sc09-order-row.png')
    }
  }
}
await fileOrder()
console.log('the heading after file order:', await heading())
console.log('the order row after file order:', await orderRow())
console.log('first contigs after file order:', await firstContigs())
await shot('sc10-file-order-again')

// ---------------------------------------------------------------------------
// A chromosome: one scaffold of 3.4 Mb, laid out and as the file has it.
// ---------------------------------------------------------------------------

await open(`view=genome&genome=${CHROMOSOME}&level=bin`)
await metadataCard()
await layOut()
await sleep(800)
console.log('the heading, the chromosome laid out:', await heading())
console.log('first contigs of the chromosome laid out:', await firstContigs())
await shot('sc11-chromosome-laid-out')
// A junction: the last 10 kb of a contig against the first 10 kb of the sequence
// after it — laid out, the end of the contig its scaffold turns, which holds their
// contacts; as the file has it, that contig's start, which holds next to none.
const [before, after, tail] = JUNCTION.split('|')
// One colour scale for both, log1p of 0 to 43 contacts: each picture's own would
// draw a block of single contacts as dark as one of forty.
const ends = (next) =>
  `view=region&region=${encodeURIComponent(`${before}:${Number(tail) - 10_000}-${tail}`)}&region2=${encodeURIComponent(`${next}:0-10000`)}&level=bin&vmin=0&vmax=3.78`
await open(ends(`${after}_e1`))
console.log('the junction laid out:', await g.text('.view-title, h2'))
await shot('sc12-junction-laid-out')
await open(`view=genome&genome=${CHROMOSOME}&level=bin`)
await fileOrder()
console.log('the heading, the chromosome as the file has it:', await heading())
console.log('first contigs of the chromosome as the file has it:', await firstContigs())
await shot('sc13-chromosome-file-order')
await open(ends(after))
console.log('the junction as the file has it:', await g.text('.view-title, h2'))
await shot('sc14-junction-file-order')

// ---------------------------------------------------------------------------
// Dark, laid out again.
// ---------------------------------------------------------------------------

await open(`view=genome&genome=${CHROMOSOME}&level=bin`)
await metadataCard()
await layOut()
await sleep(800)
await page.emulateMedia({ colorScheme: 'dark' })
await sleep(1500)
await shot('sc15-laid-out-dark')
await fileOrder()
await shot('sc16-file-order-dark')

await g.close()
