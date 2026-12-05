/**
 * A metagenome's map in the order of its scaffolds (§8.12, dev), in headless
 * Chromium on a copy of the mock community's map of the clusters that holds
 * metaTOR's scaffold columns — `scaffold`, `scaffold_rank` and
 * `scaffold_orientation`, which `metator scaffold` stores in its contigs table.
 * The copy is made by metaTOR, not here: `metator scaffold MM133.metacool -a
 * assembly.fa -o out`, then `out/MM133.metacool` copied to `data/` under the
 * name `SCAFFOLDS` gives (`data/MM133_scaffolds.metacool` by default).
 *
 * A MAG of 35 contigs whose two large scaffolds the file's order interleaves
 * (`MM133_metator_00715_00000`), with the `scaffold` lane added from the
 * Metadata card — its two colours alternating along the genome — at its bins
 * and at its contigs, a cell each; then put in the scaffolds' order from the
 * lane's row — a run of one colour per scaffold, each scaffold's contigs side
 * by side, in its order, at both levels. A contig the scaffold
 * reverse-complements is drawn as the file stores it, and its contacts with
 * its neighbours go to the far corner of its block — tens of contacts at the
 * mock community's depth, which no picture at its 2 kb shows. Then the Map
 * card's `order` row and its *file order*; a MAG of 102 contigs nearly all in one scaffold of 3.4 Mb
 * (`MM133_metator_00001_00001`) in the file's order and in its scaffolds' — a
 * chromosome put back together, but for its turned contigs; and the dark
 * theme. Prints what it found at each step — the row, its tooltip, the order
 * row and the first contigs of the Contigs card — so a picture that did not
 * change is a line in the log as well.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-scaffolds.mjs [out-dir]   # sc01 … sc11
 */

import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const COPY = process.env.SCAFFOLDS ?? 'data/MM133_scaffolds.metacool'
const GENOME = process.env.SCAFFOLDS_GENOME ?? 'MM133_metator_00715_00000'
const CHROMOSOME = process.env.SCAFFOLDS_CHROMOSOME ?? 'MM133_metator_00001_00001'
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

async function pressRowButton(text) {
  const done = await page.evaluate((t) => {
    const row = document.querySelector('.metadata-card .ann-row[data-id$="contigs:scaffold"]')
    const button = row === null ? undefined : [...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === t)
    button?.click()
    return button !== undefined
  }, text)
  console.log(`  ${text}: ${done ? 'pressed' : 'not there'}`)
  await sleep(4000)
}

// ---------------------------------------------------------------------------
// One MAG in the file's order, then in its scaffolds', at both levels.
// ---------------------------------------------------------------------------

await open(`view=genome&genome=${GENOME}&level=bin`)
await metadataCard()
await add('contigs/scaffold')
console.log('the scaffold row:', await scaffoldRow())
console.log('the order row before:', await orderRow())
console.log('first contigs before:', await firstContigs())
await shot('sc01-file-order')
await lanes('sc02-file-order-lane')
await level('contig')
await shot('sc03-contigs-file-order')

// The row, the button hovered.
{
  const row = page.locator('.metadata-card .ann-row[data-id$="contigs:scaffold"]').first()
  await row.scrollIntoViewIfNeeded()
  const button = row.locator('button', { hasText: 'map by scaffolds' }).first()
  await button.hover()
  await sleep(1200)
  const box = await row.boundingBox()
  if (box !== null) {
    await page.screenshot({ path: join(OUT, 'sc04-row.png'), clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 } })
    console.log('wrote sc04-row.png')
  }
  await page.mouse.move(5, 500)
}

await pressRowButton('map by scaffolds')
console.log('the order row after:', await orderRow())
console.log('first contigs after:', await firstContigs())
await shot('sc05-contigs-scaffold-order')
await level('bin')
await shot('sc06-scaffold-order')
await lanes('sc07-scaffold-order-lane')

// The Map card's order row.
{
  await columnOpen('3', '.controls-card', true)
  const row = page
    .locator('.field', { has: page.locator('.field-label', { hasText: /^order$/ }) })
    .filter({ hasNot: page.locator('.ann-row') })
    .last()
  if ((await row.count()) > 0) {
    await row.scrollIntoViewIfNeeded()
    const box = await row.boundingBox()
    if (box !== null) {
      await page.screenshot({ path: join(OUT, 'sc08-order-row.png'), clip: { x: box.x - 140, y: box.y - 60, width: box.width + 280, height: box.height + 120 } })
      console.log('wrote sc08-order-row.png')
    }
  }
}

// ---------------------------------------------------------------------------
// A chromosome: one scaffold of 3.4 Mb, in the file's order and in its own.
// ---------------------------------------------------------------------------

await open(`view=genome&genome=${CHROMOSOME}&level=bin`)
await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'file order')?.click())
await sleep(3000)
console.log('the order row after file order:', await orderRow())
console.log('first contigs of the chromosome, file order:', await firstContigs())
await shot('sc09-chromosome-file-order')
await metadataCard()
await pressRowButton('map by scaffolds')
console.log('first contigs of the chromosome, scaffolds’ order:', await firstContigs())
await shot('sc10-chromosome-scaffold-order')

// ---------------------------------------------------------------------------
// Dark.
// ---------------------------------------------------------------------------

await page.emulateMedia({ colorScheme: 'dark' })
await sleep(1500)
await shot('sc11-scaffold-order-dark')

await g.close()
