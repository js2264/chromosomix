/**
 * The dendrograms of a metagenome (§8.12, dev), in headless Chromium on a copy
 * of the mock community demo that metacooler clustered — `metacooler
 * dendrogram`, the tree of the 48 genomes and one of each genome's contigs,
 * with their Newick beside them. The copy is made once, in `data/`, by the
 * metacooler `METACOOLER` names (a release with `dendrogram`, or a checkout's
 * `.venv/bin/metacooler`); a copy already there is used as it is.
 *
 * The genome × genome overview in the file's order with the tree of the genomes
 * added from the Metadata card, its brackets crossing and its label saying why;
 * the map put in the tree's order from the tree's row and the lane close up; a
 * leaf hovered with the height it joins at; the card's rows. Six genomes from
 * one clade, the tree of the genomes and the trees of their contigs added — the
 * contigs' lane put against the map whichever came first — in the file's order
 * and in the trees'; one genome's contigs in its tree's order; both trees saved
 * as Newick, compared line for line with metacooler's; and the dark theme.
 * Prints what it found at each step — each lane's label, the card's rows, the
 * readout — so a picture that did not change is a line in the log as well.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   METACOOLER=../metacooler/.venv/bin/metacooler node scripts/ui-dendrogram.mjs [out-dir]   # dg01 … dg11
 */

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gallery, sleep } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const DEMO = 'demo/metagenomics/mock-community/Mock_microbial_community.metacool'
const COPY = 'data/Mock_dendrograms.metacool'
const NEWICK = 'data/Mock_dendrograms.nwk'
mkdirSync(OUT, { recursive: true })

if (!existsSync(COPY) || !existsSync(NEWICK)) {
  mkdirSync('data', { recursive: true })
  copyFileSync(DEMO, COPY)
  const metacooler = process.env.METACOOLER ?? 'metacooler'
  console.log(`clustering ${COPY} with ${metacooler}`)
  execFileSync(metacooler, ['dendrogram', COPY, '--newick', NEWICK, '--quiet'], { stdio: 'inherit' })
}

const g = await gallery(OUT, { width: 1800, height: 1100, scale: 2 })
const { page, shot } = g
page.on('pageerror', (error) => console.log('page error:', String(error).slice(0, 300)))
page.on('console', (message) => {
  if (message.type() === 'error') console.log('console error:', message.text().slice(0, 300))
})
// The stand-in save dialog, keeping each file's text.
await page.context().addInitScript(() => {
  window.__saves = []
  window.showSaveFilePicker = async (options) => {
    const record = { suggested: options.suggestedName, text: null }
    window.__saves.push(record)
    return {
      name: options.suggestedName,
      createWritable: async () => ({
        write: async (blob) => {
          record.text = await blob.text()
        },
        close: async () => {},
      }),
    }
  }
})

const URI = encodeURIComponent(`${g.base}/${COPY}`)
const open = async (hash) => {
  await page.goto(`${g.base}/?dev#uri=${URI}&${hash}`)
  await sleep(6000)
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

/** The lanes over the map, close up. */
async function lanes(name, height = 170) {
  const box = await mapBox()
  const path = join(OUT, `${name}.png`)
  await page.screenshot({ path, clip: { x: box.left - 30, y: box.top - height, width: box.width + 60, height: height + 30 } })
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
  await sleep(1500)
}

/** Press a button of a tree's row in the card: `map by tree` or `Newick`. */
async function treeButton(label, text) {
  const done = await page.evaluate(
    ({ label, text }) => {
      const row = [...document.querySelectorAll('.metadata-card .ann-row')].find((node) =>
        (node.querySelector('.ann-name')?.value ?? node.querySelector('.ann-name')?.textContent ?? '').trim() === label,
      )
      const button = row === undefined ? undefined : [...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
      button?.click()
      return button !== undefined
    },
    { label, text },
  )
  console.log(`  ${label} · ${text}: ${done ? 'pressed' : 'not there'}`)
  await sleep(4000)
}

/** The dendrogram part of the card, and the picker's tree options. */
const card = () =>
  page.evaluate(() => {
    const node = document.querySelector('.metadata-card')
    if (node === null) return 'no metadata card'
    const select = node.querySelector('select')
    const offered = select === null ? [] : [...select.options].filter((o) => o.value.startsWith('dendrograms/')).map((o) => `${o.textContent?.trim()}${o.disabled ? ' (greyed)' : ''}`)
    const rows = [...node.querySelectorAll('.ann-row')].map((row) => row.innerText.replace(/\n+/g, ' / '))
    return `offered: ${offered.join(', ') || 'none'}\n    rows: ${rows.join('\n          ') || 'none'}`
  })

/** The tip beside the pointer, as one line. */
const tip = () =>
  page.evaluate(() => {
    const node = [...document.querySelectorAll('.cell-tip')].find((n) => n.offsetParent !== null)
    return node === undefined ? null : node.innerText.replace(/\n+/g, ' / ')
  })

// ---------------------------------------------------------------------------
// The tree of the genomes, on the genome × genome overview.
// ---------------------------------------------------------------------------

await open('view=overview&level=genome')
await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'compute whole metagenome')?.click())
await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.getBoundingClientRect().width > 200), null, { timeout: 90_000 })
await sleep(3000)
await metadataCard()
console.log('the card before:', await card())
// The trees of the contigs are offered and greyed: a cell here is a genome.
await add('dendrograms/contigs')
await add('dendrograms/genomes')
console.log('the card:', await card())
await shot('dg01-genome-tree-file-order')
await lanes('dg01b-genome-tree-file-order-lane', 110)

await treeButton('genome tree', 'map by tree')
await shot('dg02-genome-tree-ordered')
await lanes('dg03-genome-tree-ordered-lane', 110)

// A leaf hovered, at the foot of the lane.
{
  const box = await mapBox()
  await page.mouse.move(box.left + box.width * 0.62, box.top - 14)
  await sleep(800)
  console.log('hovered a leaf:', await tip())
  await shot('dg04-genome-tree-hover')
}
await page.mouse.move(5, 500)

// The card's rows.
{
  const node = page.locator('.metadata-card').first()
  await node.scrollIntoViewIfNeeded()
  const rows = page.locator('.metadata-card .ann-row')
  const count = await rows.count()
  const first = await rows.first().boundingBox()
  const last = await rows.nth(count - 1).boundingBox()
  const box = await node.boundingBox()
  if (box !== null && first !== null && last !== null) {
    const top = Math.max(box.y, first.y - 140)
    await page.screenshot({ path: join(OUT, 'dg05-card.png'), clip: { x: box.x, y: top, width: box.width, height: last.y + last.height - top + 8 } })
    console.log('wrote dg05-card.png')
  }
}

// ---------------------------------------------------------------------------
// Six genomes of one clade, both trees.
// ---------------------------------------------------------------------------

const CLADE = ['metator_00051_00000', 'metator_00005_00001', 'metator_00012_00000', 'metator_00005_00002', 'metator_00005_00003', 'metator_00005_00004']
await open(`view=selection&genomes=${CLADE.join(',')}`)
await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.getBoundingClientRect().width > 200), null, { timeout: 90_000 })
await sleep(3000)
await metadataCard()
// Back to the file's order: the order the overview took is the reader's, and
// it is kept across views.
await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'file order')?.click())
await sleep(3000)
// The trees of the contigs, added after the tree of the genomes and put
// against the map all the same.
await add('dendrograms/contigs')
console.log('the card on six genomes:', await card())
await shot('dg06-six-genomes-file-order')
await lanes('dg06b-six-genomes-file-order-lanes')
await treeButton('genome tree', 'map by tree')
await treeButton('contig trees', 'map by tree')
await shot('dg07-six-genomes-ordered')
await lanes('dg08-six-genomes-ordered-lanes')
{
  const box = await mapBox()
  await page.mouse.move(box.left + box.width * 0.4, box.top - 10)
  await sleep(800)
  console.log('hovered a contig:', await tip())
  await page.mouse.move(5, 500)
}

// ---------------------------------------------------------------------------
// One genome's contigs, in its tree's order.
// ---------------------------------------------------------------------------

await open('view=genome&genome=metator_00002_00003')
await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.getBoundingClientRect().width > 200), null, { timeout: 90_000 })
await sleep(3000)
await metadataCard()
console.log('the card on one genome:', await card())
await shot('dg09-one-genome-ordered')
await lanes('dg09b-one-genome-ordered-lane', 110)

// ---------------------------------------------------------------------------
// Newick, against metacooler's.
// ---------------------------------------------------------------------------

await treeButton('genome tree', 'Newick')
await treeButton('contig trees', 'Newick')
{
  const saves = await page.evaluate(() => window.__saves)
  // The tree of the genomes first, then the contigs' — metacooler's order.
  const ours = saves
    .filter((save) => save.suggested.endsWith('.nwk'))
    .sort((a, b) => Number(a.suggested.includes('-contigs-')) - Number(b.suggested.includes('-contigs-')))
  const theirs = readFileSync(NEWICK, 'utf8').trim().split('\n')
  const lines = ours.flatMap((save) => (save.text ?? '').trim().split('\n'))
  for (const save of ours) {
    console.log(`saved ${save.suggested}: ${(save.text ?? '').trim().split('\n').length} trees, ${(save.text ?? '').length.toLocaleString('en-US')} characters`)
    writeFileSync(join(OUT, save.suggested), save.text ?? '')
  }
  const same = lines.length === theirs.length && lines.every((line, i) => line === theirs[i])
  console.log(`the Newick against metacooler's: ${same ? 'identical' : 'different'} (${lines.length} lines here, ${theirs.length} there)`)
  if (!same) {
    const at = lines.findIndex((line, i) => line !== theirs[i])
    const line = at < 0 ? Math.min(lines.length, theirs.length) : at
    console.log(`  first difference at line ${line + 1}:\n  here:  ${lines[line]?.slice(0, 200)}\n  there: ${theirs[line]?.slice(0, 200)}`)
  }
}

// ---------------------------------------------------------------------------
// Dark. Not the dev features off: without them a .metacool is refused
// whole (§29, `scripts/ui-dev-features.mjs`), and its trees with it.
// ---------------------------------------------------------------------------

await open(`view=selection&genomes=${CLADE.join(',')}`)
await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.getBoundingClientRect().width > 200), null, { timeout: 90_000 })
await sleep(3000)
await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
await page.keyboard.press('t')
await sleep(1500)
await shot('dg10-six-genomes-dark')
await lanes('dg11-six-genomes-dark-lanes')
// Back to the theme the page opened in: dark, then the system's.
await page.keyboard.press('t')
await page.keyboard.press('t')
await sleep(800)

await g.close?.()
process.exit(0)
