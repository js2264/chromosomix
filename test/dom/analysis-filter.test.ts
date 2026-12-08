// @vitest-environment jsdom
/**
 * The box over the Analysis column's task list, and the pills under it (§18.1).
 *
 * Thirty tasks in four cards is a list read top to bottom by somebody who
 * already knows the one they want. The box narrows it to the tasks a reader
 * names — by title, by what the task is for, or by another name for it, the
 * descriptor's `keywords` (*TAD* for insulation, *pileup* for APA) — takes away
 * a card with nothing left in it, says so where nothing is left at all, and
 * gives the list back on Escape. The pills under it narrow it by card — `1D`,
 * `2D`, `3D` — one or several at once, and the box narrows what they keep.
 * `meta`, the Metagenome card's, is a dev feature's and is pinned in
 * `analysis-filter-metagenome.test.ts`; that it is absent with the switch off
 * is pinned here, since that is what every reader gets.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AnalysisContext, AnalysisFraming } from '@/analysis/types'
import type { BedGraphContig } from '@/analysis/write/bedgraph'
import { AnalysisWorkspace, type AnalysisWorkspaceHost } from '@/analysis/workspace'
import { AnnotationStore } from '@/annotations/store'
import { resetDevFeatures } from '@/state/devFeatures'
import { CardArranger, cardsIn } from '@/ui/cardLayout'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown

beforeEach(() => {
  teardown = setUpDom()
})

afterEach(() => {
  teardown()
  resetDevFeatures()
})

const CONTIGS: BedGraphContig[] = [{ name: 'chr1', startBin: 0, bins: 8, length: 8000 }]

function framing(): AnalysisFraming {
  return {
    uri: 'lead.cool',
    label: 'chr1 at 1 kb',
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

/** A cooler — or, with `genomes`, a file of two genomes, which a metagenome task reads. */
function context(genomes = false): AnalysisContext {
  return {
    uri: 'lead.cool',
    layout: genomes ? 'metacool' : 'cool',
    hasMap: true,
    hasGenomes: genomes,
    hasWeights: false,
    scoreColumns: [],
    binsize: 1000,
    nBins: 8,
    contigs: CONTIGS.map((contig) => ({ ...contig, genome: 0 })),
    genomes: genomes
      ? [
          { name: 'MAG_1', extent: [0, 4], contigs: 1 },
          { name: 'MAG_2', extent: [4, 8], contigs: 1 },
        ]
      : [],
    entries: [],
    framing: framing(),
    blockLoaded: false,
    blockBytes: 0,
  } as unknown as AnalysisContext
}

function panel(
  open: AnalysisContext | null = context(),
): { el: HTMLElement; box: HTMLInputElement; workspace: AnalysisWorkspace } {
  const store = new AnnotationStore(`filter|${Math.random()}`, { persist: false })
  const host: AnalysisWorkspaceHost = {
    source: () => null,
    context: () => open,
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
  return { el: workspace.panelEl, box, workspace }
}

const type = (box: HTMLInputElement, text: string): void => {
  box.value = text
  box.dispatchEvent(new Event('input'))
}

/** The titles of the rows left on screen. */
function shown(root: HTMLElement): string[] {
  return [...root.querySelectorAll<HTMLElement>('.analysis-row')]
    .filter((row) => !row.classList.contains('is-filtered-out'))
    .map((row) => row.querySelector('.analysis-row-title')?.textContent ?? '')
}

/** The headings of the cards left on screen. */
function cards(root: HTMLElement): string[] {
  return [...root.querySelectorAll<HTMLElement>('.analysis-card')]
    .filter((card) => !card.classList.contains('is-filtered-out'))
    .map((card) => card.querySelector('.card-title, h3, .card-head')?.textContent?.trim() ?? '')
}

/** The pills under the box, by what they say, a pressed one starred. */
function pills(root: HTMLElement): string[] {
  return [...root.querySelectorAll<HTMLButtonElement>('.analysis-pill')].map(
    (pill) => `${pill.textContent ?? ''}${pill.getAttribute('aria-pressed') === 'true' ? '*' : ''}`,
  )
}

/** Press one card's pill, by its group. */
function press(root: HTMLElement, group: string): void {
  const pill = root.querySelector<HTMLButtonElement>(`.analysis-pill[data-group="${group}"]`)
  if (pill === null) throw new Error(`no ${group} pill`)
  pill.click()
}

/** The titles of the rows on one card, by its heading, filtered or not. */
function rowsOn(root: HTMLElement, heading: string): string[] {
  const card = [...root.querySelectorAll<HTMLElement>('.analysis-card')].find(
    (each) => each.querySelector('.card-title, h3, .card-head')?.textContent?.trim() === heading,
  )
  return [...(card?.querySelectorAll<HTMLElement>('.analysis-row') ?? [])].map(
    (row) => row.querySelector('.analysis-row-title')?.textContent ?? '',
  )
}

const note = (root: HTMLElement): string | null => {
  const node = root.querySelector('.analysis-no-match')
  return node === null || node.classList.contains('hidden') ? null : node.textContent
}

describe('the box over the task list', () => {
  it('is offered with the count it can narrow', () => {
    const { el, box } = panel()
    const rows = el.querySelectorAll('.analysis-row').length
    expect(rows).toBeGreaterThan(10)
    expect(box.placeholder).toBe(`filter ${rows} tasks…`)
    expect(shown(el)).toHaveLength(rows)
  })

  it('narrows the list by a word of the title or of what the task is for', () => {
    const { el, box } = panel()
    type(box, 'insulation')
    expect(shown(el)).toEqual(['Diamond insulation'])
    type(box, 'boundaries')
    expect(shown(el)).toEqual(expect.arrayContaining(['Diamond insulation']))
  })

  it('finds a task by another name for it', () => {
    const { el, box } = panel()
    type(box, 'TAD')
    expect([...shown(el)].sort()).toEqual(['Diamond insulation', 'Directionality index', 'TAD annotation'])
    type(box, 'pileup')
    expect(shown(el)).toEqual(['Aggregate peak analysis'])
    type(box, 'a/b')
    expect(shown(el)).toContain('Compartments')
  })

  it('wants every word typed, and takes away a card with nothing left in it', () => {
    const { el, box } = panel()
    type(box, 'model map')
    expect(shown(el).every((title) => /model/i.test(title) || /map/i.test(title))).toBe(true)
    expect(cards(el).length).toBeLessThan(el.querySelectorAll('.analysis-card').length)
  })

  it('says where nothing is left, and gives the whole list back on Escape', () => {
    const { el, box } = panel()
    const rows = el.querySelectorAll('.analysis-row').length
    type(box, 'nothing like this')
    expect(shown(el)).toEqual([])
    const none = el.querySelector('.analysis-no-match')
    expect(none?.classList.contains('hidden')).toBe(false)
    expect(none?.textContent).toBe('No task matches “nothing like this”.')
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(box.value).toBe('')
    expect(shown(el)).toHaveLength(rows)
    expect(none?.classList.contains('hidden')).toBe(true)
  })

  it('keeps the narrowing through a repaint of the list', () => {
    const { el, box, workspace } = panel()
    type(box, 'scalogram')
    workspace.refresh()
    expect(shown(el)).toEqual(['Scalogram'])
  })
})

describe('the pills under the box', () => {
  it('are one per card, under the box, in the order a reader counts', () => {
    const { el, box } = panel()
    expect(box.nextElementSibling?.classList.contains('analysis-pills')).toBe(true)
    expect(box.nextElementSibling?.classList.contains('hidden')).toBe(false)
    // Counted 1, 2, 3, though the cards lead with the matrix.
    expect(pills(el)).toEqual(['1D', '2D', '3D'])
    expect(cards(el)).toEqual(['2D tasks', '3D tasks', '1D tasks'])
  })

  it('narrow the list to a pressed pill’s card, and the box counts what that leaves', () => {
    const { el, box } = panel()
    press(el, '3d')
    expect(pills(el)).toEqual(['1D', '2D', '3D*'])
    expect(cards(el)).toEqual(['3D tasks'])
    const three = rowsOn(el, '3D tasks')
    expect(three.length).toBeGreaterThan(0)
    expect(shown(el)).toEqual(three)
    expect(box.placeholder).toBe(`filter ${three.length} task${three.length === 1 ? '' : 's'}…`)
  })

  it('keep several cards at once, and a second press lets a card go', () => {
    const { el, box } = panel()
    const rows = el.querySelectorAll('.analysis-row').length
    press(el, '3d')
    press(el, '1d')
    expect(pills(el)).toEqual(['1D*', '2D', '3D*'])
    // The cards in their own order, whichever pill was pressed first.
    expect(cards(el)).toEqual(['3D tasks', '1D tasks'])
    expect(shown(el)).toEqual([...rowsOn(el, '3D tasks'), ...rowsOn(el, '1D tasks')])
    press(el, '3d')
    expect(pills(el)).toEqual(['1D*', '2D', '3D'])
    expect(cards(el)).toEqual(['1D tasks'])
    press(el, '1d')
    expect(pills(el)).toEqual(['1D', '2D', '3D'])
    expect(shown(el)).toHaveLength(rows)
    expect(box.placeholder).toBe(`filter ${rows} tasks…`)
  })

  it('leave the box to narrow what they keep, and are named where it leaves nothing', () => {
    const { el, box } = panel()
    press(el, '2d')
    type(box, 'TAD')
    expect([...shown(el)].sort()).toEqual(['Diamond insulation', 'Directionality index', 'TAD annotation'])
    press(el, '2d')
    press(el, '1d')
    press(el, '3d')
    expect(shown(el)).toEqual([])
    expect(cards(el)).toEqual([])
    expect(note(el)).toBe('No 1D or 3D task matches “TAD”.')
    press(el, '1d')
    expect(note(el)).toBe('No 3D task matches “TAD”.')
    // Escape empties the box and leaves the pills as they are.
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(box.value).toBe('')
    expect(note(el)).toBeNull()
    expect(pills(el)).toEqual(['1D', '2D', '3D*'])
    expect(cards(el)).toEqual(['3D tasks'])
  })

  it('take every row of a card they let go of, the waiting lines under them included', () => {
    const { el } = panel()
    press(el, '2d')
    const outside = [...el.querySelectorAll<HTMLElement>('.analysis-card')].filter(
      (card) => card.querySelector('.card-title, h3, .card-head')?.textContent?.trim() !== '2D tasks',
    )
    for (const card of outside) {
      for (const node of card.querySelectorAll<HTMLElement>('.analysis-row, .analysis-row-needs')) {
        expect(node.classList.contains('is-filtered-out')).toBe(true)
      }
    }
  })

  it('keep what they keep through a repaint of the list', () => {
    const { el, workspace } = panel()
    press(el, '3d')
    workspace.refresh()
    expect(pills(el)).toEqual(['1D', '2D', '3D*'])
    expect(cards(el)).toEqual(['3D tasks'])
  })

  it('are not offered where there is no list to narrow', () => {
    const { el } = panel(null)
    expect(el.querySelectorAll('.analysis-pill')).toHaveLength(0)
    expect(el.querySelector('.analysis-pills')?.classList.contains('hidden')).toBe(true)
  })

  it('offer no Metagenome pill with the dev features off, whatever the file holds', () => {
    resetDevFeatures(false)
    const { el } = panel(context(true))
    expect(pills(el)).toEqual(['1D', '2D', '3D'])
    expect(el.querySelector('.analysis-pill[data-group="metagenome"]')).toBeNull()
  })
})

describe('the box over a column whose cards the reader has moved', () => {
  /**
   * Whether the stylesheet takes a node away: one of its rules setting
   * `display: none` on what the box and the pills mark reaches it. jsdom lays
   * nothing out, so this is the rule read out of `ui/styles.css` and matched
   * where the node now stands — from the working directory, for the reason
   * `side-panel.test.ts` gives.
   */
  function takenAway(node: HTMLElement): boolean {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!selectors.includes('is-filtered-out') || !/display:\s*none/.test(body)) continue
      if (node.matches(selectors.trim())) return true
    }
    return false
  }

  it('takes rows away from a card carried out of the list it was built in', () => {
    const { el, box } = panel()
    // The column as `SidePanel` makes one: a body, the panel's host in it, a
    // zone after, where an arranged column holds its cards (`ui/cardLayout.ts`).
    const bodyEl = document.createElement('div')
    bodyEl.className = 'panel-column-body'
    const host = document.createElement('div')
    host.className = 'panel-host'
    const zone = document.createElement('div')
    zone.className = 'card-zone'
    host.append(el)
    bodyEl.append(host, zone)
    document.body.append(bodyEl)
    const arranger = new CardArranger({
      columns: () => [{ id: 'analysis', bodyEl, zone, isOpen: true }],
      remembers: false,
    })
    const oneD = cardsIn(bodyEl).find((card) => card.querySelector('.card-head')?.textContent?.trim() === '1D tasks')
    if (oneD === undefined) throw new Error('no 1D card')
    arranger.place(oneD, 'analysis', 0)
    // What the reader's drag did: every card of the column now in its zone,
    // out from under the list that built them.
    const moved = [...zone.querySelectorAll<HTMLElement>('.analysis-card')]
    expect(moved.map((card) => card.querySelector('.card-head')?.textContent?.trim())).toEqual([
      '1D tasks',
      '2D tasks',
      '3D tasks',
    ])
    expect(moved.some((card) => el.contains(card))).toBe(false)

    // A word, then a pill: each takes away what it marks, there as well.
    type(box, 'TAD')
    press(el, '2d')
    expect(shown(zone)).toHaveLength(3)
    const marked = [...zone.querySelectorAll<HTMLElement>('.analysis-card, .analysis-row, .analysis-row-needs')].filter(
      (node) => node.classList.contains('is-filtered-out'),
    )
    expect(marked.map((node) => node.className)).toEqual(
      expect.arrayContaining([expect.stringMatching(/analysis-card/), expect.stringMatching(/analysis-row-needs/)]),
    )
    for (const node of marked) expect(takenAway(node), node.className).toBe(true)
    // …and nothing the two have left is.
    for (const row of zone.querySelectorAll<HTMLElement>('.analysis-row:not(.is-filtered-out)')) {
      expect(takenAway(row)).toBe(false)
    }
  })
})
