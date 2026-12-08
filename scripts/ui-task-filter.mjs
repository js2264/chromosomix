/**
 * The box over the Analysis column's task list and the pills under it (§18.1),
 * on the yeast demo: the column as it opens, the box given `TAD`, `pileup`,
 * `a/b` and a word nothing matches, then Escape; the 3D pill pressed, the 1D
 * one beside it, a word typed under the two and one nothing under them
 * matches, the pills let go; Enter opening the first task left; and, with the
 * dev features on, the metagenome demo's four pills and `meta` pressed. Each
 * step prints the pills lit, the rows and cards left and the box's placeholder,
 * so a filter that kept the wrong rows is a line here as well as a picture.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-task-filter.mjs [out-dir]     # tf01 … tf12
 */

import { gallery, sleep, withDev } from './gallery-lib.mjs'

const OUT = process.argv[2] ?? 'gallery'
const { page, shot, close, base } = await gallery(OUT, { width: 1600, height: 1000 })

const left = () =>
  page.evaluate(() => ({
    pills: [...document.querySelectorAll('.analysis-pill')].map(
      (pill) => `${pill.textContent}${pill.getAttribute('aria-pressed') === 'true' ? '*' : ''}`,
    ),
    rows: [...document.querySelectorAll('.analysis-row')]
      .filter((row) => !row.classList.contains('is-filtered-out'))
      .map((row) => row.querySelector('.analysis-row-title')?.textContent),
    cards: [...document.querySelectorAll('.analysis-card')].filter((card) => !card.classList.contains('is-filtered-out')).length,
    box: document.querySelector('input.analysis-filter')?.placeholder ?? null,
    note: document.querySelector('.analysis-no-match:not(.hidden)')?.textContent ?? null,
  }))
const fold = async (title) => {
  for (const b of await page.$$(`button[title^="${title}"]`)) {
    if (await b.isVisible()) {
      await b.click()
      await sleep(600)
      return
    }
  }
}
/**
 * Open a workspace with the side columns folded and the Analysis column shown,
 * once `ready` is on screen: the map, or the metagenome's Genomes table, which
 * is where its workspace opens.
 */
const open = async (address, ready = '.heatmap-canvas') => {
  // The tabs a reload keeps live in `sessionStorage`: without clearing them the
  // second workspace would come back as the first one's tabs.
  await page.evaluate(() => sessionStorage.clear()).catch(() => {})
  await page.goto(address)
  await page.waitForFunction((ready) => !document.body.textContent.includes('Opening ') && document.querySelector(ready) !== null, ready, { timeout: 180000 })
  await sleep(2500)
  await fold('Fold the General panel')
  await fold('Fold the Aesthetics panel')
  await fold('Show the Analysis panel')
  await page.waitForSelector('input.analysis-filter', { state: 'visible', timeout: 20000 })
}
const pill = (group) => page.locator(`.analysis-pill[data-group="${group}"]`)

try {
  await open(`${base}/?config=${base}/demo/yeast/Yeast_microC.chromosomix.json`)
  console.log('as it opens:', JSON.stringify(await left()))
  await shot('tf01-column')

  const box = page.locator('input.analysis-filter')
  for (const [word, name] of [['TAD', 'tf02-tad'], ['pileup', 'tf03-pileup'], ['a/b', 'tf04-ab'], ['hairpin loops in a dream', 'tf05-nothing']]) {
    await box.fill(word)
    await sleep(400)
    console.log(`${word}:`, JSON.stringify(await left()))
    await shot(name)
  }
  await box.press('Escape')
  await sleep(300)
  console.log('after Escape:', JSON.stringify(await left()), 'box:', JSON.stringify(await box.inputValue()))

  // The pills: one card, then two, then a word within them.
  await pill('3d').click()
  await sleep(400)
  console.log('3D:', JSON.stringify(await left()))
  await shot('tf06-pill-3d')
  await pill('1d').click()
  await sleep(400)
  console.log('3D and 1D:', JSON.stringify(await left()))
  await shot('tf07-pills-1d-3d')
  await box.fill('track')
  await sleep(400)
  console.log('track, under 1D and 3D:', JSON.stringify(await left()))
  await shot('tf08-pills-and-a-word')
  await box.fill('compartments')
  await sleep(400)
  console.log('compartments, under 1D and 3D:', JSON.stringify(await left()))
  await shot('tf09-pills-nothing')
  await box.press('Escape')
  await pill('1d').click()
  await pill('3d').click()
  await sleep(400)
  console.log('pills let go:', JSON.stringify(await left()))

  await box.fill('decay')
  await box.press('Enter')
  await sleep(1500)
  console.log('Enter on "decay" opened:', await page.evaluate(() => document.querySelector('.analysis-drawer h2, .drawer-title, .analysis-drawer-title')?.textContent ?? null))
  await shot('tf10-enter-opens')

  // The dev features on, on a file with genomes: the Metagenome card, and its pill.
  await open(withDev(`${base}/?config=${base}/demo/metagenomics/mock-community/MM133.chromosomix.json`), 'input.analysis-filter')
  console.log('a metagenome, dev:', JSON.stringify(await left()))
  await shot('tf11-metagenome-pills')
  await pill('metagenome').click()
  await sleep(400)
  console.log('meta:', JSON.stringify(await left()))
  await shot('tf12-pill-meta')
} finally {
  await close()
}
