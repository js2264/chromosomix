/**
 * Pictures for browse/track-attributes.md: nine tracks of Gibcus et al. 2018's
 * DT40 mitosis time course, from the lab's bucket — six compartment tracks, two
 * diamond insulation tracks and one insulation track, named as the store names
 * them (`G2_4DNFILLAMSTE_compartments`) — described by splitting their names.
 *
 * The workspace is written here and handed to the page by a route, as a link
 * would hand it over (nothing is written to disk). The table is opened from the
 * Attributes card, the names split at `_` into a stage, an accession and a
 * kind — the accession, an identifier, kept in the table and not drawn — and
 * the table shot with its new columns (attributes-table); then the browser with
 * the strip and the Attributes card beside it (attributes-strip).
 *
 * Then the landing page's *Linear tracks* example, opened by its button — its
 * workspace answered with the repository's copy, which may be ahead of the
 * bucket's — with the pointer on the ATAC track's kind: the three coverage
 * tracks' cells outlined and the column's other kinds faint (attributes-hover).
 * Last, the yeast Micro-C map with described tracks on its four edges and their
 * names in its corners, sorted by kind from the bottom stack (attributes-map).
 *
 *   node documentation/scripts/screens/browse-attributes.cjs [out-dir]
 *     # attributes-table, attributes-strip, attributes-hover, attributes-map
 */

const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { BASE, BUCKET, sleep, start } = require('./browse-lib.cjs')

const STORE = `${BUCKET}/store/gibcus2018`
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

/** A track of the bucket's, as a workspace holds one. */
function track(name, at) {
  return {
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
  }
}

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
      tracks: NAMES.map(track),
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

/** The *Linear tracks* example's workspace, at the address its button reads. */
const LANDSCAPE = `${BUCKET}/store/yeast/Yeast_landscape.chromosomix.json`

/** A track beside the yeast map, from the bucket, saying what it is. */
function lane(id, kind, label, file, placement, colour, size, attributes) {
  return {
    id,
    card: 'linear',
    kind,
    label,
    source: { kind: 'remote', name: file, url: `${BUCKET}/yeast/${file}` },
    visible: true,
    placement,
    style: {
      colour,
      size,
      mode: 'area',
      limits: { auto: true, min: 0, max: 1 },
      group: '',
      shape: 'element',
      radius: 7,
      opacity: 1,
      flip: false,
    },
    attributes,
  }
}

const MAP = {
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
        uri: `${BUCKET}/yeast/Yeast_microC_G2M_1kb.cool`,
        view: 'region',
        region: 'IV:1000000-1400000',
        level: 'bin',
        balance: true,
        transform: 'log10',
        colormap: 'default',
      },
      tracks: [
        lane('genes', 'gtf', 'genes', 'Yeast_annotations.gtf', { bottom: true }, '#5b6169', 48, {
          assay: 'annotation',
          kind: 'genes',
        }),
        lane('atac', 'track', 'ATAC', 'Yeast_ATAC.bw', { bottom: true }, '#0072b2', 40, { assay: 'ATAC-seq', kind: 'signal' }),
        lane('atac-peaks', 'segments', 'ATAC peaks', 'Yeast_ATAC.narrowPeak', { bottom: true }, '#0072b2', 16, {
          assay: 'ATAC-seq',
          kind: 'peaks',
        }),
        lane('pol2', 'track', 'Pol II', 'Yeast_ChIP_Pol2-vs-input.bw', { right: true }, '#d55e00', 40, {
          assay: 'ChIP-seq',
          kind: 'signal',
        }),
        lane('pol2-peaks', 'segments', 'Pol II peaks', 'Yeast_ChIP_Pol2-vs-input.narrowPeak', { right: true }, '#d55e00', 16, {
          assay: 'ChIP-seq',
          kind: 'peaks',
        }),
        lane('mnase', 'track', 'MNase', 'Yeast_MNase.bw', { top: true }, '#009e73', 40, { assay: 'MNase-seq', kind: 'signal' }),
        lane('rna-fwd', 'track', 'RNA +', 'Yeast_RNA_fwd.bw', { left: true }, '#cc79a7', 36, { assay: 'RNA-seq', kind: 'signal' }),
        lane('rna-rev', 'track', 'RNA −', 'Yeast_RNA_rev.bw', { left: true }, '#e69f00', 36, { assay: 'RNA-seq', kind: 'signal' }),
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

;(async () => {
  const app = await start(process.argv[2], { width: 1440, height: 900 })
  const { page } = app
  try {
    await page.route(`${BASE}/screens/mitosis.chromosomix.json`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(WORKSPACE) }),
    )
    await app.open('?config=/screens/mitosis.chromosomix.json')
    await app.until(() => document.querySelectorAll('.annotation-card .ann-row.ann-ready').length >= 9)
    await app.press('Fold the General panel')

    // The table, from the card, and the names split into it.
    await page.locator('.attributes-edit').first().click()
    await sleep(600)
    await page.locator('button', { hasText: 'split the names' }).click()
    await sleep(600)
    const heads = page.locator('.attribute-split-head input.input')
    const names = ['stage', 'accession', 'kind']
    for (let at = 0; at < Math.min(await heads.count(), names.length); at++) await heads.nth(at).fill(names[at])
    await sleep(300)
    await page.locator('.attribute-dialog .modal-actions button').last().click()
    // The table takes the keyboard back on its first new cell, the first track's stage.
    await sleep(800)
    await app.shot('attributes-table', { clip: await app.around('.attribute-table-modal', 8) })

    await page.keyboard.press('Escape')
    await page.mouse.move(5, 880)
    await sleep(1500)
    await app.shot('attributes-strip')
  } finally {
    await app.close()
  }

  // The Linear tracks example, as its button opens it on a first visit — a
  // browser of its own, with no session to bring back — and a value pointed at.
  const linear = await start(process.argv[2], { width: 1440, height: 900 })
  try {
    const { page } = linear
    const landscape = readFileSync(join(__dirname, '../../../demo/store/yeast/Yeast_landscape.chromosomix.json'), 'utf8')
    await page.route(LANDSCAPE, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: landscape,
        headers: { 'access-control-allow-origin': '*' },
      }),
    )
    await page.goto(`${BASE}/`)
    await page.locator('.picker-examples-list button', { hasText: 'Linear tracks' }).first().click()
    await linear.until(() => document.querySelectorAll('.annotation-card .ann-row.ann-ready').length >= 7)
    await page.locator('.attribute-strip-cell[aria-label^="kind: coverage"]').first().hover()
    await sleep(500)
    const stage = await linear.around('.browser-stage', 0)
    // Up to the data's first stretch: the hint at the stage's far end, which any pointer over it shows, left out.
    await linear.shot('attributes-hover', { clip: { ...stage, width: Math.min(stage.width, 560) } })
  } finally {
    await linear.close()
  }

  // The yeast map, its tracks' names in its corners, sorted by kind.
  const map = await start(process.argv[2], { width: 1440, height: 900 })
  try {
    const { page } = map
    await page.route(`${BASE}/screens/yeast-map.chromosomix.json`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MAP) }),
    )
    await map.open('?config=/screens/yeast-map.chromosomix.json')
    await map.until(() => document.querySelectorAll('.annotation-card .ann-row.ann-ready').length >= 8)
    // A sort moves the lanes and draws no new picture of the map, so it is waited for, not reported.
    await page.locator('.attribute-strip-head[aria-label^="kind"]').nth(2).click()
    await sleep(1500)
    await page.mouse.move(5, 880)
    await sleep(600)
    await map.shot('attributes-map', { clip: await map.around('.panel-grid', 8) })
  } finally {
    await map.close()
  }
})()
