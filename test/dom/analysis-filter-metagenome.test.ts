// @vitest-environment jsdom
// @dev-feature metacool
/**
 * The Metagenome card's pill under the Analysis column's box (§18.1): `meta`,
 * last of the four, on a file with genomes — which is where the card is, and
 * only while the dev features are on (§29). Pressed, it keeps the card's tasks
 * alone, and the box narrows those. Its absence with the switch off is pinned
 * in `analysis-filter.test.ts`, with the other pills.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AnalysisContext, AnalysisFraming } from '@/analysis/types'
import type { BedGraphContig } from '@/analysis/write/bedgraph'
import { AnalysisWorkspace, type AnalysisWorkspaceHost } from '@/analysis/workspace'
import { AnnotationStore } from '@/annotations/store'
import { resetDevFeatures } from '@/state/devFeatures'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown

beforeEach(() => {
  teardown = setUpDom()
  resetDevFeatures(true)
})

afterEach(() => {
  teardown()
  resetDevFeatures()
})

const CONTIGS: BedGraphContig[] = [
  { name: 'NODE_1', startBin: 0, bins: 4, length: 4000 },
  { name: 'NODE_2', startBin: 4, bins: 4, length: 4000 },
]

function framing(): AnalysisFraming {
  return {
    uri: 'community.metacool',
    label: 'the whole metagenome at 1 kb',
    binsize: 1000,
    binsPerCell: 1,
    rows: [0, 8],
    cols: [0, 8],
    balance: false,
    value: 'count',
    normalise: null,
    level: 'bin',
  }
}

/** A file of two genomes: the fewest a metagenome task reads. */
function context(): AnalysisContext {
  return {
    uri: 'community.metacool',
    layout: 'metacool',
    hasMap: true,
    hasGenomes: true,
    hasWeights: false,
    scoreColumns: [],
    binsize: 1000,
    nBins: 8,
    contigs: CONTIGS.map((contig, at) => ({ ...contig, genome: at })),
    genomes: [
      { name: 'MAG_1', extent: [0, 4], contigs: 1 },
      { name: 'MAG_2', extent: [4, 8], contigs: 1 },
    ],
    entries: [],
    framing: framing(),
    blockLoaded: false,
    blockBytes: 0,
  } as unknown as AnalysisContext
}

function panel(): { el: HTMLElement; box: HTMLInputElement } {
  const store = new AnnotationStore(`filter-meta|${Math.random()}`, { persist: false })
  const host: AnalysisWorkspaceHost = {
    source: () => null,
    context: () => context(),
    framing: () => framing(),
    block: () => null,
    store: () => store,
    annotations: () => null,
    contigs: () => CONTIGS,
    carried: () => [],
    changed: () => {},
    blocked: () => null,
  }
  const workspace = new AnalysisWorkspace(host)
  document.body.append(workspace.panelEl, workspace.drawerEl)
  const box = workspace.panelEl.querySelector<HTMLInputElement>('input.analysis-filter')
  if (box === null) throw new Error('no filter box')
  return { el: workspace.panelEl, box }
}

const pills = (root: HTMLElement): string[] =>
  [...root.querySelectorAll<HTMLButtonElement>('.analysis-pill')].map(
    (pill) => `${pill.textContent ?? ''}${pill.getAttribute('aria-pressed') === 'true' ? '*' : ''}`,
  )

function press(root: HTMLElement, group: string): void {
  const pill = root.querySelector<HTMLButtonElement>(`.analysis-pill[data-group="${group}"]`)
  if (pill === null) throw new Error(`no ${group} pill`)
  pill.click()
}

const cards = (root: HTMLElement): string[] =>
  [...root.querySelectorAll<HTMLElement>('.analysis-card')]
    .filter((card) => !card.classList.contains('is-filtered-out'))
    .map((card) => card.querySelector('.card-title, h3, .card-head')?.textContent?.trim() ?? '')

const shown = (root: HTMLElement): string[] =>
  [...root.querySelectorAll<HTMLElement>('.analysis-row')]
    .filter((row) => !row.classList.contains('is-filtered-out'))
    .map((row) => row.querySelector('.analysis-row-title')?.textContent ?? '')

const type = (box: HTMLInputElement, text: string): void => {
  box.value = text
  box.dispatchEvent(new Event('input'))
}

describe('the meta pill', () => {
  it('is the fourth, after the dimensions, where the file has genomes', () => {
    const { el } = panel()
    // …and `pred` after it, where the predict dev feature is on (§34.20).
    expect(pills(el).slice(0, 4)).toEqual(['1D', '2D', '3D', 'meta'])
    expect(cards(el)).toContain('Metagenome')
  })

  it('keeps the Metagenome card alone, with the dimensions beside it when they are pressed too', () => {
    const { el, box } = panel()
    press(el, 'metagenome')
    expect(pills(el).slice(0, 4)).toEqual(['1D', '2D', '3D', 'meta*'])
    expect(cards(el)).toEqual(['Metagenome'])
    expect(shown(el)).toEqual(
      expect.arrayContaining(['MAG contact QC', 'Inter-MAG network', 'MAG purity and contamination', 'Split-MAG detection']),
    )
    expect(box.placeholder).toBe(`filter ${shown(el).length} tasks…`)
    press(el, '3d')
    expect(cards(el)).toEqual(['3D tasks', 'Metagenome'])
  })

  it('names the card by its word where the box leaves nothing under it', () => {
    const { el, box } = panel()
    press(el, 'metagenome')
    type(box, 'insulation')
    expect(shown(el)).toEqual([])
    expect(el.querySelector('.analysis-no-match')?.textContent).toBe('No metagenome task matches “insulation”.')
    press(el, '2d')
    expect(shown(el)).toEqual(['Diamond insulation'])
  })
})
