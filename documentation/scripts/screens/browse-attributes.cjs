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
 *   node documentation/scripts/screens/browse-attributes.cjs [out-dir]   # attributes-table, attributes-strip
 */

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
})()
