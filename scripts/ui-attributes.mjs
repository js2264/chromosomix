/**
 * Drive track attributes (§8.24) in headless Chromium and write what each
 * state looks like.
 *
 * Nine tracks of Gibcus et al. 2018's DT40 mitosis time course from the lab's
 * bucket, named as the store names them (`G2_4DNFILLAMSTE_compartments`), in a
 * workspace handed to the page by a route: the Attributes card with nothing
 * yet, the table empty, the names split into a stage, an accession and a kind,
 * the table walked with the arrows — a cell edited in place, put back by
 * Escape, replaced by typing, written by Enter — a column's menu in it put away
 * by Escape and a column renamed in place, and the table closed by Escape; the
 * strip and the card in the browser, a column's menu at a right-click on its
 * name, the tracks grouped by kind and the change undone, a click on a
 * column's name sorting the tracks by it, a second the other way and a third
 * putting them back, a cell's value ticked on the Tracks card, a value's
 * colour picked on the card, the tracks named from `{stage} · {kind}`, the
 * figure saved with its key, a sample sheet dropped on the table (one row
 * matching nothing, a colour from its `#colors`), and the dark theme. Then the
 * yeast deck's two maps described in the table, their pills on the Contact
 * maps card, and the deck sorted by an attribute. Then the yeast Micro-C map
 * with described tracks on its four edges and their names in its corners:
 * each stack's strip there, its names sorted round by clicks, the names put
 * over the lanes with the strips alone in the corners, a value under the
 * pointer previewed in all four stacks and clicked, a column's menu, the
 * figure with its key, and the dark theme. Last, the landing page's *Linear
 * tracks* example — the repository's copy of its workspace, by the address
 * the button reads, its files on the lab's bucket — with its three attributes
 * drawn. In the browser too: a value under the pointer, outlined with a
 * hairline in its column and the column's other values faint, then clicked —
 * the outlines gone, the tracks not ticked faint — and unticked by a second
 * click; the names put over the tracks with the strip still before them, and
 * the strip put away by its own switch. Prints what it found at each step, so
 * a step that did nothing is a line in the log as well as a picture.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-attributes.mjs [out-dir]   # at01 … at31
 */

import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
const STORE = 'https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/store/gibcus2018'
mkdirSync(OUT, { recursive: true })
const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH
const executablePath = browsers !== undefined && existsSync(join(browsers, 'chromium')) ? join(browsers, 'chromium') : undefined

const PALETTE = ['#0072b2', '#d55e00', '#009e73', '#cc79a7', '#e69f00', '#56b4e9']
const NAMES = [
  'G2_4DNFILLAMSTE_compartments',
  '5m_4DNFI9HASBHH_compartments',
  '10m_4DNFIG48YRMT_compartments',
  '15m_4DNFIY1KBU1S_compartments',
  '30m_4DNFIOCFXWMD_compartments',
  '60m_4DNFIX92O41_compartments',
  'G2_4DNFI1PRBI5L_diamond',
  '5m_4DNFIIAPL9WO_insulation',
  '60m_4DNFI12IF3LX_diamond',
]
const WORKSPACE = {
  kind: 'chromosomix.workspace',
  version: 1,
  createdAt: '2026-12-08T00:00:00.000Z',
  active: 0,
  tabs: [
    {
      version: 1,
      createdAt: '2026-12-08T00:00:00.000Z',
      name: 'DT40 mitosis',
      state: { uri: `${STORE}/${NAMES[0]}.bw`, view: 'browser', locus: 'chr1:20,000,001-60,000,000' },
      tracks: NAMES.map((name, at) => ({
        id: name,
        card: 'linear',
        kind: 'track',
        label: name,
        source: { kind: 'remote', name: `${name}.bw`, url: `${STORE}/${name}.bw` },
        visible: true,
        placement: { bottom: true, right: false },
        style: {
          colour: PALETTE[at % PALETTE.length],
          size: 44,
          mode: 'area',
          limits: { auto: true, min: 0, max: 1 },
          group: '',
          shape: 'element',
          radius: 7,
          opacity: 1,
          flip: false,
        },
      })),
      manual: [],
      sequences: ['chr1'],
      groups: {},
      scaling: {},
      compareNormalise: false,
      tables: {},
      plot: { text: true, fills: true, baseline: true, outline: true, gutter: true, crosshair: true, ticks: true },
    },
  ],
}

// The yeast Micro-C map with a described track or two on each edge, and the
// names in its corners: what each strip beside it is drawn from.
const YEAST = `${BASE}/demo/yeast`
const lane = (id, kind, label, file, placement, colour, size, attributes) => ({
  id,
  card: 'linear',
  kind,
  label,
  source: { kind: 'remote', name: file, url: `${YEAST}/${file}` },
  visible: true,
  placement,
  style: { colour, size, mode: 'area', limits: { auto: true, min: 0, max: 1 }, group: '', shape: 'element', radius: 7, opacity: 1, flip: false },
  attributes,
})
const MAP_WORKSPACE = {
  kind: 'chromosomix.workspace',
  version: 1,
  createdAt: '2026-12-08T00:00:00.000Z',
  active: 0,
  tabs: [
    {
      version: 1,
      createdAt: '2026-12-08T00:00:00.000Z',
      name: 'Yeast Micro-C',
      state: {
        uri: `${YEAST}/Yeast_microC_G2M_1kb.cool`,
        view: 'region',
        region: 'IV:1000000-1400000',
        level: 'bin',
        balance: true,
        transform: 'log10',
        colormap: 'default',
      },
      tracks: [
        lane('genes', 'gtf', 'genes', 'Yeast_annotations.gtf', { bottom: true }, '#5b6169', 48, { assay: 'annotation', kind: 'genes' }),
        lane('atac', 'track', 'ATAC', 'Yeast_ATAC.bw', { bottom: true }, '#0072b2', 40, { assay: 'ATAC-seq', kind: 'signal' }),
        lane('atac-peaks', 'segments', 'ATAC peaks', 'Yeast_ATAC.narrowPeak', { bottom: true }, '#0072b2', 16, { assay: 'ATAC-seq', kind: 'peaks' }),
        lane('pol2', 'track', 'Pol II', 'Yeast_ChIP_Pol2-vs-input.bw', { right: true }, '#d55e00', 40, { assay: 'ChIP-seq', kind: 'signal' }),
        lane('pol2-peaks', 'segments', 'Pol II peaks', 'Yeast_ChIP_Pol2-vs-input.narrowPeak', { right: true }, '#d55e00', 16, { assay: 'ChIP-seq', kind: 'peaks' }),
        lane('mnase', 'track', 'MNase', 'Yeast_MNase.bw', { top: true }, '#009e73', 40, { assay: 'MNase-seq', kind: 'signal' }),
        lane('rna-fwd', 'track', 'RNA +', 'Yeast_RNA_fwd.bw', { left: true }, '#cc79a7', 36, { assay: 'RNA-seq', kind: 'signal', strand: '+' }),
        lane('rna-rev', 'track', 'RNA −', 'Yeast_RNA_rev.bw', { left: true }, '#e69f00', 36, { assay: 'RNA-seq', kind: 'signal', strand: '-' }),
      ],
      manual: [],
      groups: {},
      scaling: {},
      tables: {},
      attributes: { drawn: ['assay', 'kind'] },
      plot: { text: true, fills: true, baseline: true, outline: true, gutter: true, crosshair: true, ticks: true },
    },
  ],
}

const browser = await chromium.launch({
  ...(executablePath === undefined ? {} : { executablePath }),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
/** A window of its own, with the stand-in save dialog: it answers with the suggested name and keeps what is written. */
const newContext = async () => {
  const made = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
  await made.addInitScript(() => {
    window.__files = []
    window.showSaveFilePicker = async (options) => ({
      name: options.suggestedName,
      createWritable: async () => ({
        write: async (blob) => {
          const bytes = new Uint8Array(await blob.arrayBuffer())
          let s = ''
          for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
          window.__files.push({ name: options.suggestedName, b64: btoa(s) })
        },
        close: async () => {},
      }),
    })
  })
  return made
}
let context = await newContext()
await context.route(`${BASE}/gallery-attributes/mitosis.chromosomix.json`, (route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(WORKSPACE) }),
)
const errors = []
const listen = (page) => {
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return page
}
let page = listen(await context.newPage())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const shot = async (name, options = {}) => {
  await page.screenshot({ path: `${OUT}/${name}.png`, ...options })
  console.log('shot', name)
}
const fold = async (title) => {
  for (const b of await page.$$(`button[title^="${title}"]`)) {
    if (await b.isVisible()) {
      await b.click()
      await sleep(600)
      return
    }
  }
}
const card = () => page.locator('.attributes-card').first()
const cardText = async () => (await card().innerText()).replace(/\s+/g, ' ').trim()
const active = () =>
  page.evaluate(() => {
    const cell = document.querySelector('.attribute-cell.is-active')
    if (cell === null) return null
    const editing = document.activeElement?.classList.contains('attribute-cell-input') === true
    return {
      row: cell.parentElement?.querySelector('th')?.textContent ?? '',
      column: document.querySelectorAll('.attribute-table thead th')[Number(cell.dataset.col) + 1]?.textContent ?? '',
      value: editing ? document.activeElement.value : cell.textContent,
      editing,
    }
  })
const menu = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('.context-menu [role^=menuitem], .context-menu-head')]
      .map((e) => e.textContent)
      .join(' | '),
  )
const names = () =>
  page.evaluate(() => [...document.querySelectorAll('.annotation-card .ann-row input.ann-name')].map((e) => e.value))
/** Each strip cell's state, in the order laid: `M` outlined, `f` faint, `.` neither. */
const cellStates = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('.attribute-strip-cell')]
      .map((b) => (b.classList.contains('is-match') ? 'M' : b.classList.contains('is-faint') ? 'f' : '.'))
      .join(''),
  )
/** The Tracks card's switch for one plot option, by its label: the one on screen. */
const optionSwitch = (label) => page.locator(`button.btn-toggle[title^="${label} —"]:visible`).first()
/** The browser's stage, from its left edge: the strip, the names and the start of the data. */
const closeUp = async (name, width = 560) => {
  const box = await page.locator('.browser-stage').first().boundingBox()
  await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x: box.x, y: box.y, width, height: Math.min(box.height, 620) } })
  console.log('shot', name)
}

try {
  // The time course as it opens: tracks named by their files, nothing said about them.
  await page.goto(`${BASE}/?config=${BASE}/gallery-attributes/mitosis.chromosomix.json`)
  await page.waitForFunction(() => document.querySelectorAll('.annotation-card .ann-row.ann-ready').length >= 9, null, { timeout: 240000 })
  await sleep(4000)
  await fold('Fold the General panel')
  console.log('card with none:', await cardText())
  await shot('at01-nothing-yet')

  // The table, empty, and the names split into it.
  await card().locator('.attributes-edit').click()
  await sleep(600)
  await shot('at02-table-empty')
  await page.locator('button', { hasText: 'split the names' }).click()
  await sleep(600)
  console.log('split preview:', (await page.locator('.attribute-split-table thead').innerText()).replace(/\s+/g, ' '))
  console.log(
    'ticked at first:',
    await page.locator('.attribute-split-head input[type=checkbox]').evaluateAll((boxes) => boxes.map((b) => b.checked)),
  )
  await shot('at03-split-preview')
  const heads = page.locator('.attribute-split-head input.input')
  for (const [at, name] of ['stage', 'accession', 'kind'].entries()) await heads.nth(at).fill(name)
  // Naming the accession ticks it; the box's tick eases in.
  await sleep(400)
  await shot('at04-split-named')
  await page.locator('.attribute-dialog .modal-actions button').last().click()
  await sleep(800)

  // The arrows, and Escape: a cell edited in place and put back, one replaced by typing.
  console.log('active as the table comes back:', JSON.stringify(await active()))
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  console.log('down, down, right, right:', JSON.stringify(await active()))
  await page.keyboard.press('Enter')
  await page.keyboard.press('End')
  await page.keyboard.type(' (A)')
  console.log('Enter, End, typed:', JSON.stringify(await active()))
  // Typed past the column's width, the field widens rather than scroll the
  // start of the value out of sight.
  console.log(
    'the field shows all it holds:',
    await page.evaluate(() => {
      const field = document.querySelector('.attribute-cell-input')
      return field === null ? 'no field' : `${field.scrollLeft === 0 && field.scrollWidth <= field.clientWidth} (${field.clientWidth} px for ${field.scrollWidth}, scrolled ${field.scrollLeft})`
    }),
  )
  await shot('at05-editing-in-place')
  await page.keyboard.press('Escape')
  await sleep(200)
  console.log('Escape puts it back, the table still open:', JSON.stringify(await active()), await page.locator('.attribute-table-modal').count())
  await page.keyboard.press('ArrowUp')
  await page.keyboard.type('compartment calls')
  console.log('up, typed over:', JSON.stringify(await active()))
  await page.keyboard.press('Enter')
  await sleep(200)
  console.log('Enter writes and moves down:', JSON.stringify(await active()))
  await shot('at06-typed-over')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.type('compartments')
  await page.keyboard.press('Tab')
  console.log('Tab writes and moves right:', JSON.stringify(await active()))

  // A column's menu from its head in the table: Escape closes the menu, and the table stays.
  const columnNames = async () => (await page.locator('.attribute-column-name').allInnerTexts()).join(', ')
  const rename = async (from, to) => {
    await page.locator('.attribute-column-head', { hasText: from }).click()
    await sleep(300)
    await page.locator('.context-menu [role^=menuitem]', { hasText: 'Rename…' }).click()
    await sleep(300)
    await page.locator('.attribute-dialog input.input').fill(to)
    await page.keyboard.press('Enter')
    await sleep(500)
  }
  await page.locator('.attribute-column-head', { hasText: 'accession' }).click()
  await sleep(300)
  console.log('menu on accession, in the table:', await menu())
  await shot('at06b-menu-in-table')
  await page.keyboard.press('Escape')
  await sleep(300)
  console.log(
    'Escape closes the menu, the table still open:',
    (await page.locator('.context-menu').count()) === 0,
    (await page.locator('.attribute-table-modal').count()) === 1,
  )
  // Renamed from its menu, the column stays where it stood.
  console.log('columns:', await columnNames())
  await rename('accession', '4DN accession')
  console.log('renamed, columns:', await columnNames())
  await shot('at06c-renamed-in-place')
  await rename('4DN accession', 'accession')
  console.log('named back, columns:', await columnNames())

  await page.keyboard.press('Escape')
  await sleep(600)
  console.log('Escape out of a cell closes the table:', (await page.locator('.attribute-table-modal').count()) === 0)
  console.log('card:', await cardText())
  await page.mouse.move(5, 990)
  await sleep(800)
  await shot('at07-strip')

  // A column's menu, at a right-click on its name over the strip.
  await page.locator('.attribute-strip-head').nth(1).click({ button: 'right' })
  await sleep(400)
  console.log('menu on kind:', await menu())
  await shot('at08-column-menu')
  await page.locator('.context-menu [role^=menuitem]', { hasText: 'Group the tracks by it' }).click()
  await sleep(1500)
  console.log('change line:', await card().locator('.attributes-change').innerText())
  await shot('at09-grouped-by-kind')
  await card().locator('.attributes-undo').click()
  await sleep(1500)
  console.log('after undo:', JSON.stringify(await names()))
  await shot('at10-undone')

  // A click on a column's name sorts the tracks by it, a second the other
  // way, a third puts them back as they were; an arrow after the name says
  // which way they stand.
  const heading = () => page.locator('.attribute-strip-head').first()
  for (const [at, step] of ['at10b-sorted-by-stage', 'at10c-sorted-descending', 'at10d-put-back'].entries()) {
    const label = await heading().getAttribute('aria-label')
    await heading().click()
    await sleep(1200)
    await page.mouse.move(5, 990)
    await sleep(400)
    const line = (await card().locator('.attributes-change').count()) > 0 ? await card().locator('.attributes-change').innerText() : '(no line)'
    console.log(`click ${at + 1} on "${label}":`, JSON.stringify(await names()), '·', line)
    await shot(step)
  }

  // Under the pointer, a value's cells outlined with a hairline in its column
  // and the column's other values faint: what a click on it ticks. Clicked,
  // the outlines go and the tracks not ticked stay faint, in every column; a
  // second click unticks them.
  const compartments = page.locator('.attribute-strip-cell[aria-label^="kind: compartments"]').first()
  await compartments.hover()
  await sleep(400)
  console.log('hovering kind: compartments:', await cellStates())
  await closeUp('at10e-hover-preview')
  await compartments.click()
  await sleep(600)
  console.log('clicked, the pointer still on it:', await cellStates())
  await closeUp('at10f-clicked')
  await page.mouse.move(5, 990)
  await sleep(400)
  console.log('the pointer gone:', await cellStates())
  await compartments.click()
  await sleep(600)
  await page.mouse.move(5, 990)
  await sleep(400)
  console.log('clicked again, unticked:', await cellStates())

  // A cell's value ticked on the Tracks card.
  await fold('Show the Annotations panel')
  const cell = page.locator('.attribute-strip-cell').first()
  console.log('cell title:', await cell.getAttribute('title'))
  await cell.click()
  await sleep(800)
  console.log('ticked:', await page.evaluate(() => document.querySelectorAll('.annotation-card .ann-row input[type=checkbox]:checked').length))
  await shot('at11-a-value-ticked')
  // Unticked again, so that the template below names every track.
  await page.locator('.ann-batch-actions button', { hasText: /^clear$/ }).click()
  await sleep(400)
  console.log('ticked after clear:', await page.evaluate(() => document.querySelectorAll('.annotation-card .ann-row input[type=checkbox]:checked').length))
  console.log('the strip after clear, none faint:', await cellStates())

  // A value's colour picked on the card, as the picker's dialog leaves it: the
  // colour set, `change`, and the focus still on the picker. The line says so at once.
  await page.evaluate(() => {
    const input = document.querySelector('.attributes-card .attribute-value-colour')
    input.focus()
    input.value = '#d62728'
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await sleep(800)
  console.log(
    'colour picked:',
    await card().locator('.attributes-change').innerText(),
    '· the focus on a picker again:',
    await page.evaluate(() => document.activeElement?.classList.contains('attribute-value-colour') === true),
  )
  await page.mouse.move(5, 990)
  await sleep(400)
  await shot('at11b-colour-picked')
  await card().locator('.attributes-undo').click()
  await sleep(800)
  console.log('picked colour undone:', await page.evaluate(() => document.querySelector('.attributes-card .attribute-value-colour')?.value))

  // Named from a template.
  await page.locator('.attribute-strip-head').first().click({ button: 'right' })
  await sleep(300)
  await page.locator('.context-menu [role^=menuitem]', { hasText: 'Name the tracks from attributes' }).click()
  await sleep(500)
  await page.locator('.attribute-template').fill('{stage} · {kind}')
  await sleep(300)
  await shot('at12-template')
  await page.locator('.attribute-template').press('Enter')
  await sleep(1500)
  console.log('menu open after Enter (should be none):', await page.locator('.context-menu').count())
  console.log('named:', JSON.stringify(await names()))
  await fold('Fold the Annotations panel')
  await page.mouse.move(5, 990)
  await sleep(800)
  await shot('at13-named')

  // The figure, with its key.
  const exportCard = page.locator('.controls-card').filter({ has: page.locator('.controls-title', { hasText: /^Export$/ }) }).first()
  await exportCard.locator('select.select-format').selectOption('png')
  const before = await page.evaluate(() => window.__files.length)
  await exportCard.locator('.export-acts button').first().click()
  await page.waitForFunction((n) => window.__files.length > n, before, { timeout: 120000 })
  const figure = await page.evaluate(() => window.__files.at(-1))
  writeFileSync(`${OUT}/at14-figure.png`, Buffer.from(figure.b64, 'base64'))
  console.log('saved at14-figure', figure.name)

  // A sample sheet dropped on the table: one row matching nothing, a colour of its own.
  await card().locator('.attributes-edit').click()
  await sleep(600)
  const sheet = [
    '#sampleTable',
    'ID\tphase',
    `${NAMES[0]}.bw\tG2`,
    `${NAMES[1]}\tprometaphase`,
    `${NAMES[2]}\tprometaphase`,
    `${NAMES[3]}\tprometaphase`,
    `${NAMES[4]}\tprometaphase`,
    `${NAMES[5]}\tprometaphase`,
    '4DNFIXXXXXXX\tG1',
    '#colors',
    'phase\tG2\t0,114,178',
    'phase\tprometaphase\t213,94,0',
  ].join('\n')
  await page.evaluate((text) => {
    const body = document.querySelector('.attribute-table-body')
    const data = new DataTransfer()
    data.items.add(new File([text], 'samples.txt', { type: 'text/plain' }))
    for (const kind of ['dragenter', 'dragover', 'drop']) body.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data }))
  }, sheet)
  await sleep(1000)
  console.log('sheet:', await page.locator('.attribute-status').innerText())
  await shot('at15-sheet-dropped')
  await page.keyboard.press('Escape')
  await sleep(600)
  // Until the reader chooses what is drawn, the default draws phase as well
  // (stage, kind, phase: the accession is an identifier); after, its chip does.
  const chip = card().locator('.attribute-chip', { hasText: 'phase' })
  if ((await chip.count()) > 0) {
    await chip.click()
    await sleep(800)
  }
  console.log('card with phase drawn:', await cardText())
  await page.mouse.move(5, 990)
  await sleep(600)
  await shot('at16-phase-drawn')

  // The names over the tracks, the name column off: the strip stays, before
  // the handles, under a switch of its own beside the column's.
  await optionSwitch('name column').click()
  await page.mouse.move(5, 990)
  await sleep(1500)
  console.log(
    'name column off · strip cells:',
    await page.locator('.attribute-strip-cell').count(),
    '· switches pressed:',
    await optionSwitch('name column').getAttribute('aria-pressed'),
    await optionSwitch('attribute strip').getAttribute('aria-pressed'),
  )
  await shot('at16b-names-over-the-tracks')
  await closeUp('at16c-names-over-close')
  const allTracks = page.locator('.field:visible', { has: page.locator('.field-label', { hasText: /^all tracks$/ }) }).first()
  await optionSwitch('attribute strip').hover()
  await sleep(300)
  const row = await allTracks.boundingBox()
  await page.screenshot({ path: `${OUT}/at16d-switches.png`, clip: { x: row.x - 8, y: row.y - 8, width: row.width + 16, height: row.height + 16 } })
  console.log('shot at16d-switches · tooltip:', await optionSwitch('attribute strip').getAttribute('title'))
  await optionSwitch('attribute strip').click()
  await page.mouse.move(5, 990)
  await sleep(1500)
  console.log('strip off · strip cells:', await page.locator('.attribute-strip-cell').count())
  await shot('at16e-strip-off')
  await optionSwitch('attribute strip').click()
  await optionSwitch('name column').click()
  await page.mouse.move(5, 990)
  await sleep(1500)
  console.log('both back on · strip cells:', await page.locator('.attribute-strip-cell').count())

  // The dark theme.
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await page.mouse.move(5, 990)
  await sleep(1500)
  await shot('at17-dark')
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'))
  await sleep(800)

  // Maps: the yeast deck's two, described in the table, sorted by an attribute.
  // In a window of its own: the tabs this one remembers would win over the
  // link's `?config=`, as a reload's should.
  await context.close()
  context = await newContext()
  page = listen(await context.newPage())
  await page.goto(`${BASE}/?config=${BASE}/demo/yeast/Yeast_deck.chromosomix.json`)
  await page.waitForSelector('.heatmap-canvas', { timeout: 120000 })
  await sleep(8000)
  await fold('Fold the General panel')
  await fold('Show the Annotations panel')
  await card().locator('.attributes-edit').click()
  await sleep(600)
  for (const [name, values] of [
    ['assay', ['genes', 'ATAC-seq', 'micro-C', 'Hi-C']],
    ['enzyme', [null, null, 'MNase', 'DpnII']],
  ]) {
    await page.locator('button', { hasText: '+ attribute' }).click()
    await page.keyboard.type(name)
    await page.keyboard.press('Enter')
    await sleep(300)
    for (const value of values) {
      if (value === null) await page.keyboard.press('ArrowDown')
      else {
        await page.keyboard.type(value)
        await page.keyboard.press('Enter')
      }
      await sleep(120)
    }
  }
  console.log('table:', (await page.locator('.attribute-table').innerText()).replace(/\s+/g, ' '))
  await shot('at18-maps-in-the-table')
  await page.keyboard.press('Escape')
  await sleep(800)
  console.log('map pills:', await page.locator('.compare-body .attribute-pill').allInnerTexts())
  await shot('at19-map-pills')
  const enzyme = card().locator('.attribute-group').filter({ hasText: 'enzyme' }).locator('.ann-more')
  await enzyme.click()
  await sleep(300)
  console.log('menu on enzyme:', await menu())
  await shot('at20-maps-menu')
  await page.locator('.context-menu [role^=menuitem]', { hasText: 'Sort the maps by it' }).click()
  await sleep(2500)
  console.log('change line:', await card().locator('.attributes-change').innerText())
  await shot('at21-maps-sorted')
  await card().locator('.attributes-undo').click()
  await sleep(2500)
  await shot('at22-maps-sort-undone')

  // Beside a map: the yeast Micro-C map with described tracks on its four
  // edges and their names in its corners, each stack's strip between its
  // names and its data, the columns' names past its outer lane.
  await context.close()
  context = await newContext()
  await context.route(`${BASE}/gallery-attributes/maps.chromosomix.json`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MAP_WORKSPACE) }),
  )
  page = listen(await context.newPage())
  await page.goto(`${BASE}/?config=${BASE}/gallery-attributes/maps.chromosomix.json`)
  await page.waitForSelector('.heatmap-canvas', { timeout: 120000 })
  await page.waitForFunction(() => document.querySelectorAll('.annotation-card .ann-row.ann-ready').length >= 8, null, { timeout: 240000 })
  await sleep(6000)
  const grid = async (name, still = false) => {
    const box = await page.locator('.panel-grid').first().boundingBox()
    if (!still) {
      await page.mouse.move(5, 990)
      await sleep(400)
    }
    await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 } })
    console.log('shot', name)
  }
  const stripHeads = () => page.evaluate(() => [...document.querySelectorAll('.attribute-strip-head')].map((b) => b.getAttribute('aria-label')))
  console.log('names over the strips:', JSON.stringify(await stripHeads()))
  console.log('cells:', await page.locator('.attribute-strip-cell').count())
  await shot('at23-map-strips')
  // The bottom stack's `kind`, clicked round — the stacks are in edge order,
  // top, right, bottom, left, each naming its columns: the peaks come in
  // before the signals below the map and right of it, then after them, then
  // back where they were.
  const bottomKind = () => page.locator('.attribute-strip-head[aria-label^="kind"]').nth(2)
  for (const step of ['at24-map-sorted', 'at25-map-sorted-descending', 'at26-map-put-back']) {
    await bottomKind().click()
    await sleep(1500)
    console.log(`${step}:`, JSON.stringify(await names()), '·', JSON.stringify((await stripHeads()).filter((label) => label?.startsWith('kind'))))
    await grid(step)
  }
  // The names over the lanes: each strip alone in its corner, opened for it.
  await optionSwitch('name column').click()
  await page.mouse.move(5, 990)
  await sleep(2500)
  console.log('names over the lanes · strip cells:', await page.locator('.attribute-strip-cell').count())
  await grid('at26b-map-names-over')
  // A value under the pointer in one stack's strip, previewed in all four;
  // clicked, the tracks not ticked faint in every stack.
  const signal = page.locator('.attribute-strip-cell[aria-label^="kind: signal"]').nth(2)
  await signal.hover()
  await sleep(500)
  console.log('hovering kind: signal below the map:', await cellStates())
  await grid('at26c-map-hover', true)
  await signal.click()
  await sleep(800)
  console.log('clicked:', await cellStates())
  await grid('at26d-map-clicked', true)
  await signal.click()
  await sleep(600)
  console.log('clicked again, unticked:', await cellStates())
  await optionSwitch('name column').click()
  await page.mouse.move(5, 990)
  await sleep(2500)

  await page.locator('.attribute-strip-head[aria-label^="assay"]').nth(1).click({ button: 'right' })
  await sleep(500)
  console.log('menu on assay, beside the map:', await menu())
  await shot('at27-map-column-menu')
  await page.keyboard.press('Escape')
  await sleep(300)
  // The figure, sorted, with its key under it and no arrow.
  await bottomKind().click()
  await sleep(1500)
  const mapExport = page.locator('.controls-card').filter({ has: page.locator('.controls-title', { hasText: /^Export$/ }) }).first()
  await mapExport.locator('select.select-format').selectOption('png')
  const saved = await page.evaluate(() => window.__files.length)
  await mapExport.locator('.export-acts button').first().click()
  await page.waitForFunction((n) => window.__files.length > n, saved, { timeout: 120000 })
  const mapFigure = await page.evaluate(() => window.__files.at(-1))
  writeFileSync(`${OUT}/at28-map-figure.png`, Buffer.from(mapFigure.b64, 'base64'))
  console.log('saved at28-map-figure', mapFigure.name)
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await page.mouse.move(5, 990)
  await sleep(1500)
  await shot('at28b-map-dark')
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'))

  // The landing page's Linear tracks example, as its button opens it: the
  // workspace by the bucket's address — answered here with the repository's
  // copy, which may be ahead of the bucket's — and its files from the bucket.
  await context.close()
  context = await newContext()
  const landscape = readFileSync('demo/store/yeast/Yeast_landscape.chromosomix.json', 'utf8')
  await context.route('https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/store/yeast/Yeast_landscape.chromosomix.json', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: landscape, headers: { 'access-control-allow-origin': '*' } }),
  )
  page = listen(await context.newPage())
  await page.goto(`${BASE}/`)
  await page.locator('.picker-examples-list button', { hasText: 'Linear tracks' }).first().click()
  await page.waitForFunction(() => document.querySelectorAll('.annotation-card .ann-row.ann-ready').length >= 7, null, { timeout: 240000 })
  await sleep(6000)
  await page.mouse.move(5, 990)
  await sleep(600)
  console.log('linear example · strip names:', JSON.stringify(await stripHeads()), '· cells:', await page.locator('.attribute-strip-cell').count())
  await shot('at29-linear-example')
  await closeUp('at29b-linear-close', 640)
  const coverage = page.locator('.attribute-strip-cell[aria-label^="kind: coverage"]').first()
  await coverage.hover()
  await sleep(400)
  console.log('hovering kind: coverage:', await cellStates())
  await closeUp('at30-linear-hover', 640)
  await coverage.click()
  await sleep(600)
  await page.mouse.move(5, 990)
  await sleep(400)
  console.log('clicked, the pointer gone:', await cellStates())
  await closeUp('at31-linear-clicked', 640)

  console.log(errors.length === 0 ? 'no page errors' : `page errors:\n${errors.join('\n')}`)
} finally {
  await browser.close()
}
