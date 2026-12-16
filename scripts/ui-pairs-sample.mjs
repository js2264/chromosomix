/**
 * Drive a `.pairs` binned from a sample of its records in headless Chromium (§3.7).
 *
 * The committed golden's `.pairs` (`test/golden/pairs_stats/sample.pairs.gz`,
 * 30,300 records drawn from the yeast Micro-C cooler), or the one named by
 * `GALLERY_PAIRS` relative to the dev server's root, opened by its address:
 *
 * - the Bin dialog as it opens, the sample off and its boxes greyed;
 * - the sample ticked — 10 % at seed 1, the line under it naming the command
 *   that keeps the same records — and the cost line pricing them;
 * - a share typed as a percentage, 0.07% at seed 7, said as the fraction its
 *   decimal is (`pairtools sample 0.0007 --seed 7`);
 * - about a number of records, 3k, which an unindexed file has counted first;
 * - a share of 0, refused under the boxes with the build greyed;
 * - the map built from 10 %, the `.mcool` downloaded through a stand-in save
 *   dialog that keeps its name (printed: `sample.sample-0.1.mcool`);
 * - the File card with its *sample* row, its tooltip printed;
 * - the Pairs statistics card, which says its counts are of the records kept;
 * - sequence IV of the map, and P(s) run on it, its framing printed and shot,
 *   and the console's line for it (`--sample 0.1`) printed and shot;
 * - the dialog ticked in the dark theme;
 * - the map built from about 3,000 records: the File card's row and its
 *   tooltip, and the console's record of the open, which names the share the
 *   number came to.
 *
 * Every step prints what the dialog or the card said, so a line that should not
 * be there is a line here too.
 *
 *   npm run dev -- --host 127.0.0.1 --port 5173 &
 *   node scripts/ui-pairs-sample.mjs [out-dir]
 */

import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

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
const PAIRS = process.env.GALLERY_PAIRS ?? 'test/golden/pairs_stats/sample.pairs.gz'
mkdirSync(OUT, { recursive: true })
const served = (path) => `${BASE}/${relative(process.cwd(), resolve(path)).split('\\').join('/')}`

const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH
const executablePath =
  browsers !== undefined && existsSync(join(browsers, 'chromium')) ? join(browsers, 'chromium') : undefined
const browser = await chromium.launch({
  ...(executablePath === undefined ? {} : { executablePath }),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const errors = []

/** A page, its save dialog stood in for by one that keeps the name and size of what it is handed. */
async function pageFor({ dark = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 2,
    colorScheme: dark ? 'dark' : 'light',
  })
  // Vite's live reload held off, so a file saved meanwhile cannot reload a page under a shot.
  await context.routeWebSocket(/./, () => {})
  await context.addInitScript(() => {
    window.__saved = []
    window.showSaveFilePicker = async (options) => ({
      name: options?.suggestedName ?? 'file',
      createWritable: async () => {
        const chunks = []
        return {
          write: async (chunk) => chunks.push(chunk),
          close: async () => {
            const blob = new Blob(chunks)
            window.__saved.push({ name: options?.suggestedName ?? 'file', bytes: blob.size })
          },
        }
      },
    })
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return { context, page }
}

const shot = async (target, name) => {
  await target.screenshot({ path: `${OUT}/${name}.png` })
  console.log('shot', name)
}

/** What the dialog says, line by line. */
async function said(page, step) {
  const state = await page.evaluate(() => {
    const body = document.querySelector('.pairs-body')
    const line = (selector) => body?.querySelector(selector)?.textContent?.trim() ?? null
    return {
      ticked: body?.querySelector('.pairs-sample-toggle')?.checked ?? null,
      share: body?.querySelector('.pairs-sample-share')?.value ?? null,
      seed: body?.querySelector('.pairs-sample-seed')?.value ?? null,
      boxesGreyed: body?.querySelector('.pairs-sample-share')?.disabled ?? null,
      sample: line('.pairs-sample-note'),
      ladder: line('.pairs-ladder'),
      cost: line('.pairs-cost'),
      warning: line('.pairs-warning'),
      build: body?.querySelector('.pairs-actions .btn-primary')?.disabled === true ? 'greyed' : 'live',
    }
  })
  console.log(`--- ${step}\n${JSON.stringify(state, null, 1)}`)
}

/**
 * §26.4's two rules for a hint, on the lines this feature added: one sentence
 * and never more, and no backticks — the command is code, not quoted.
 */
async function hintAudit(page, step) {
  const findings = await page.evaluate(() => {
    const out = []
    for (const node of document.querySelectorAll('.pairs-sample-note, .pairs-stats-sampled')) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text === '') continue
      const sentences = text.split(/[.!?](?:\s|$)/).filter((part) => part.trim() !== '').length
      if (sentences > 1 || text.length > 200) out.push(`${node.className}: ${sentences} sentences, ${text.length} characters`)
      if (/`/.test(text)) out.push(`${node.className}: a backtick`)
    }
    for (const node of document.querySelectorAll('.file-host .kv .v')) {
      const title = node.getAttribute('title') ?? ''
      if (/`/.test(title)) out.push(`File card tooltip with a backtick: ${title.slice(0, 60)}`)
      if (node.scrollWidth > node.clientWidth + 1) out.push(`File card value cut: ${node.textContent}`)
    }
    return out
  })
  console.log(`--- §26.4 (${step}): ${findings.length === 0 ? 'clean' : `\n${findings.join('\n')}`}`)
}

/** Type into a box as a reader does: clear it, type, and let it settle. */
async function typeInto(page, selector, value) {
  const box = page.locator(selector)
  await box.fill('')
  await box.type(value)
  await sleep(300)
}

const fold = async (page, title) => {
  for (const b of await page.$$(`button[title^="${title}"]`)) {
    if (await b.isVisible()) {
      await b.click()
      await sleep(600)
      return
    }
  }
}

try {
  const { context, page } = await pageFor()
  await page.goto(`${BASE}/#uri=${served(PAIRS)}`)
  await page.waitForSelector('.pairs-base', { timeout: 120000 })
  await sleep(600)
  const dialog = page.locator('.modal-panel').first()
  await said(page, 'the dialog as it opens')
  await shot(dialog, 'psa01-dialog')

  await page.locator('.pairs-sample-toggle').check()
  await sleep(400)
  await said(page, 'the sample ticked')
  await hintAudit(page, 'the sample ticked')
  await shot(dialog, 'psa02-dialog-sampled')

  await typeInto(page, '.pairs-sample-share', '0.07%')
  await typeInto(page, '.pairs-sample-seed', '7')
  await said(page, 'a share of 0.07 %, at seed 7')
  await shot(dialog, 'psa03-dialog-percentage')

  await typeInto(page, '.pairs-sample-share', '3k')
  await said(page, 'about 3,000 records, of a file with no index')
  await shot(dialog, 'psa03b-dialog-records')

  await typeInto(page, '.pairs-sample-share', '0')
  await said(page, 'a share of 0')
  await shot(dialog, 'psa04-dialog-refused')

  await typeInto(page, '.pairs-sample-share', '10%')
  await typeInto(page, '.pairs-sample-seed', '1')
  await said(page, 'back to 10 %, seed 1, and built')
  await page.locator('button', { hasText: 'build the map' }).click()
  await page.waitForFunction(
    () =>
      !document.body.textContent.includes('Binning ') &&
      (document.querySelector('.heatmap-canvas') !== null ||
        document.querySelector('.breadcrumb')?.textContent.includes('Chromosomes')),
    null,
    { timeout: 300000 },
  )
  await sleep(2500)
  await page
    .waitForFunction(() => window.__saved.length > 0, null, { timeout: 60000 })
    .catch(() => console.log('no .mcool came to the save dialog'))
  console.log('--- the .mcool handed to the save dialog:', JSON.stringify(await page.evaluate(() => window.__saved)))
  for (const close of await page.$$('.toast-close')) await close.click().catch(() => {})
  await sleep(500)
  await shot(page, 'psa05-map-from-a-sample')

  const fileCard = page.locator('.file-host .card').first()
  await fileCard.scrollIntoViewIfNeeded()
  console.log(
    '--- the File card',
    JSON.stringify(
      await page.evaluate(() =>
        [...document.querySelectorAll('.file-host .kv .k')].map(
          (k) => `${k.textContent}: ${k.nextElementSibling?.textContent} [${k.nextElementSibling?.getAttribute('title')}]`,
        ),
      ),
      null,
      1,
    ),
  )
  await hintAudit(page, 'the File card and the Pairs statistics card')
  await shot(fileCard, 'psa06-file-card')

  const statsCard = page.locator('.card.pairs-stats').first()
  await statsCard.evaluate((node) => node.scrollIntoView({ block: 'start' }))
  await sleep(500)
  console.log(
    '--- the Pairs statistics card',
    JSON.stringify(
      await page.evaluate(() => ({
        records: document.querySelector('.card.pairs-stats .kv .k')?.getAttribute('title') ?? null,
        hints: [...document.querySelectorAll('.card.pairs-stats .hint')].map((h) => h.textContent),
      })),
      null,
      1,
    ),
  )
  await shot(statsCard, 'psa07-pairs-stats-card')

  // A task on the map: its framing says the sample, and so does its command.
  // On a sequence first, since the import lands on the Chromosomes table.
  const box = page.locator('input[placeholder*="a sequence"]').first()
  await box.fill('IV')
  await box.press('Enter')
  await page.waitForFunction(() => document.querySelector('.heatmap-canvas') !== null, null, { timeout: 180000 })
  await sleep(2500)
  await shot(page, 'psa07b-sequence-of-a-sample')
  await fold(page, 'Fold the General panel')
  await fold(page, 'Show the Analysis panel')
  await sleep(800)
  await page.locator('.analysis-row-title', { hasText: 'Contact probability P(s)' }).first().click()
  await sleep(1200)
  await page.locator('button', { hasText: /^run$/i }).first().click()
  await page
    .waitForFunction(() => document.querySelector('.figure-chart svg') !== null, null, { timeout: 180000 })
    .catch(() => console.log('no P(s) figure'))
  await sleep(2500)
  console.log('--- framing:', await page.evaluate(() => document.querySelector('.analysis-framing')?.textContent ?? '(none)'))
  await shot(page, 'psa08-task-on-a-sample')
  await page.keyboard.press('Escape')
  await sleep(600)
  // The console only builds its rows while it is open; its provenance lines,
  // the open's `# sampled:` among them, with its *provenance* switch on.
  await page.locator('button[aria-label="console"]').first().click()
  await sleep(900)
  const provenance = page.locator('.console-output-box').first()
  if ((await provenance.getAttribute('aria-pressed')) !== 'true') await provenance.click()
  await sleep(600)
  console.log(
    '--- console:',
    JSON.stringify(
      await page.evaluate(() => ({
        command: [...document.querySelectorAll('.console-line.is-shell')].map((n) => n.textContent).at(-1) ?? '(none)',
        opened: [...document.querySelectorAll('.console-detail')]
          .map((n) => n.textContent ?? '')
          .filter((text) => /^# (file|binned at|sampled):/.test(text)),
      })),
      null,
      1,
    ),
  )
  await shot(page, 'psa09-console')
  await context.close()
} catch (error) {
  console.log('FAILED', error)
}

try {
  const { context, page } = await pageFor({ dark: true })
  await page.goto(`${BASE}/#uri=${served(PAIRS)}`)
  await page.waitForSelector('.pairs-base', { timeout: 120000 })
  await sleep(600)
  await page.locator('.pairs-sample-toggle').check()
  await sleep(400)
  await said(page, 'dark, the sample ticked')
  await shot(page.locator('.modal-panel').first(), 'psa10-dialog-dark')
  await context.close()
} catch (error) {
  console.log('FAILED', error)
}

try {
  // About a number of records: counted first, as the file has no index, then
  // drawn at the share the number is of them.
  const { context, page } = await pageFor()
  await page.goto(`${BASE}/#uri=${served(PAIRS)}`)
  await page.waitForSelector('.pairs-base', { timeout: 120000 })
  await sleep(600)
  await page.locator('.pairs-sample-toggle').check()
  await typeInto(page, '.pairs-sample-share', '3k')
  await page.locator('.pairs-download input').uncheck()
  await page.locator('button', { hasText: 'build the map' }).click()
  await page.waitForFunction(
    () =>
      !document.body.textContent.includes('Binning ') &&
      (document.querySelector('.heatmap-canvas') !== null ||
        document.querySelector('.breadcrumb')?.textContent.includes('Chromosomes')),
    null,
    { timeout: 300000 },
  )
  await sleep(2000)
  console.log(
    '--- the File card, about 3,000 records',
    JSON.stringify(
      await page.evaluate(() => {
        const key = [...document.querySelectorAll('.file-host .kv .k')].find((k) => k.textContent === 'sample')
        return { value: key?.nextElementSibling?.textContent, title: key?.nextElementSibling?.getAttribute('title') }
      }),
      null,
      1,
    ),
  )
  await hintAudit(page, 'about 3,000 records')
  await shot(page.locator('.file-host .card').first(), 'psa11-file-card-records')
  await page.locator('button[aria-label="console"]').first().click()
  await sleep(900)
  const provenance = page.locator('.console-output-box').first()
  if ((await provenance.getAttribute('aria-pressed')) !== 'true') await provenance.click()
  await sleep(600)
  console.log(
    '--- console, about 3,000 records:',
    JSON.stringify(
      await page.evaluate(() =>
        [...document.querySelectorAll('.console-detail')]
          .map((n) => n.textContent ?? '')
          .filter((text) => /^# (binned at|sampled):/.test(text)),
      ),
      null,
      1,
    ),
  )
  await shot(page, 'psa12-console-records')
  await context.close()
} catch (error) {
  console.log('FAILED', error)
}

console.log('page errors:', errors.length === 0 ? 'none' : errors.slice(0, 8))
await browser.close()
