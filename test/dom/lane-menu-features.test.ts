// @vitest-environment jsdom
/**
 * A feature lane's right-click menu (§8.16): the rows, the point, and the
 * feature under the pointer.
 *
 * The menu used to offer a feature lane what it offers every lane — its colour,
 * where it is drawn, hide and remove — and nothing about the thing a gene track
 * *is*. So it now carries the three ways of spending the rows every genome
 * browser offers (expanded, squished, collapsed) with a tick on the one in
 * force, the switch for the points, and, when the menu is opened on a feature,
 * that feature: its card, a zoom where the surface has one axis to zoom on, and
 * its name and position to copy.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { featuresOf } from '@/annotations/fields'
import { parseBed } from '@/annotations/parse'
import { LEAD_MAP } from '@/annotations/placement'
import { AnnotationStore } from '@/annotations/store'
import { LANE_EDGES, type AnnotationEntry, type AnnotationKind, type LaneEdge } from '@/annotations/types'
import { closeMenu } from '@/ui/Menu'
import { laneMenuFeature, openLaneMenu, type LaneMenuFeature } from '@/ui/laneMenu'
import { all, setUpDom, textsOf, type DomTeardown } from '../support/dom'

let teardown: DomTeardown

beforeEach(() => {
  teardown = setUpDom()
})

afterEach(() => {
  closeMenu()
  teardown()
  vi.restoreAllMocks()
})

function made(kind: AnnotationKind): { store: AnnotationStore; entry: () => AnnotationEntry } {
  const store = new AnnotationStore(`menu-${Math.random()}.cool`, { persist: false })
  const { id } = store.begin({
    card: 'linear',
    kind,
    label: 'genes',
    source: { kind: 'remote', url: 'genes.bed', name: 'genes.bed' },
  })
  store.update(id, { status: 'ready' })
  return { store, entry: () => store.byId(id)! }
}

/** The row a reader would click, by its label. */
function item(label: string): HTMLButtonElement {
  const found = all<HTMLButtonElement>(document.body, '.crumb-menu-item').find(
    (node) => node.textContent?.replace('✓', '').trim().startsWith(label) === true,
  )
  if (found === undefined) throw new Error(`no menu row "${label}"`)
  return found
}

/** The labels of the rows ticked as in force — the label alone, not its hint. */
function ticked(): string[] {
  return all<HTMLButtonElement>(document.body, '.crumb-menu-item')
    .filter((node) => node.getAttribute('aria-checked') === 'true')
    .map((node) => node.querySelector('.context-menu-check + span')?.textContent ?? '')
}

describe('the rows, from the menu', () => {
  it('offers the three ways a feature lane spends its rows, the one in force ticked', () => {
    const { store, entry } = made('gtf')
    openLaneMenu(10, 10, entry(), store, 'bottom')
    expect(textsOf(document.body, '.context-menu-head')).toContain('Rows')
    for (const label of ['Expanded', 'Squished', 'Collapsed']) {
      expect(item(label).getAttribute('role')).toBe('menuitemcheckbox')
    }
    expect(ticked()).toContain('Expanded')
    expect(ticked()).not.toContain('Squished')
    // What each does is a sentence, and a sentence is the row's tooltip: the
    // hint column is for a value, and cut a sentence off at the menu's edge.
    expect(item('Squished').title).toMatch(/thin rows/i)
    expect(item('Squished').querySelector('.context-menu-hint')).toBeNull()
  })

  it('squishes and collapses the lane it was opened on', () => {
    const { store, entry } = made('segments')
    openLaneMenu(10, 10, entry(), store, 'bottom')
    item('Squished').click()
    expect(featuresOf(entry().style, entry().kind).display).toBe('squished')
    openLaneMenu(10, 10, entry(), store, 'bottom')
    expect(ticked()).toContain('Squished')
    item('Collapsed').click()
    expect(featuresOf(entry().style, entry().kind).display).toBe('collapsed')
  })

  it('turns the points off and on, and says which is in force', () => {
    const { store, entry } = made('gtf')
    openLaneMenu(10, 10, entry(), store, 'bottom')
    expect(ticked()).toContain('Point the way each runs')
    item('Point the way each runs').click()
    expect(featuresOf(entry().style, entry().kind).arrows).toBe(false)
    openLaneMenu(10, 10, entry(), store, 'bottom')
    expect(ticked()).not.toContain('Point the way each runs')
  })

  it('offers a call set its rows and the point, as its card does', () => {
    // The card's switch is on every lane of intervals, a VCF's included; the
    // menu left it off this one, so the two surfaces answered one question two
    // ways.
    const { store, entry } = made('variants')
    openLaneMenu(10, 10, entry(), store, 'bottom')
    expect(textsOf(document.body, '.context-menu-head')).toContain('Rows')
    expect(ticked()).toContain('Point the way each runs')
    item('Point the way each runs').click()
    expect(featuresOf(entry().style, entry().kind).arrows).toBe(false)
  })

  it('offers neither to a signal track or a barChart', () => {
    for (const kind of ['track', 'barchart'] as const) {
      const { store, entry } = made(kind)
      openLaneMenu(10, 10, entry(), store, 'bottom')
      expect(textsOf(document.body, '.context-menu-head')).not.toContain('Rows')
      closeMenu()
    }
  })
})

describe('the feature under the pointer', () => {
  const SET = parseBed('IV\t1049999\t1052228\tDPL1\t0\t-\nIV\t2000\t3000\t.\t0\t+\n', 'genes.bed')

  function feature(zoom?: () => void): { made: LaneMenuFeature; opened: string[] } {
    const opened: string[] = []
    const index = SET.name.indexOf('DPL1')
    return {
      made: laneMenuFeature(SET, index, {
        open: () => opened.push('card'),
        ...(zoom === undefined ? {} : { zoom }),
      }),
      opened,
    }
  }

  it('is named at the top of the menu, with its card a click away', () => {
    const { store, entry } = made('segments')
    const { made: target, opened } = feature()
    openLaneMenu(10, 10, entry(), store, 'bottom', undefined, target)
    const heads = textsOf(document.body, '.context-menu-head')
    expect(heads[0]).toBe('DPL1')
    item('About it').click()
    expect(opened).toEqual(['card'])
  })

  it('zooms only where the surface says it can', () => {
    const { store, entry } = made('segments')
    openLaneMenu(10, 10, entry(), store, 'bottom', undefined, feature().made)
    // Beside a map there is no zoom: its view is a region on two axes.
    expect(() => item('Zoom to it')).toThrow()
    const zoomed: string[] = []
    openLaneMenu(10, 10, entry(), store, null, undefined, feature(() => zoomed.push('zoom')).made)
    item('Zoom to it').click()
    expect(zoomed).toEqual(['zoom'])
  })

  it('copies its name and its position, as the locus box would take them back', async () => {
    const written: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => (written.push(text), Promise.resolve()) },
    })
    const { store, entry } = made('segments')
    openLaneMenu(10, 10, entry(), store, 'bottom', undefined, feature().made)
    item('Copy its name').click()
    openLaneMenu(10, 10, entry(), store, 'bottom', undefined, feature().made)
    item('Copy its position').click()
    await Promise.resolve()
    expect(written).toEqual(['DPL1', 'IV:1,050,000-1,052,228'])
  })

  it('is named by its place where the file gives it no name', () => {
    const unnamed = laneMenuFeature(SET, SET.name.indexOf(''), { open: () => {} })
    expect(unnamed.name).toBe('IV:2,001-3,000')
    expect(unnamed.locus).toBe('IV:2,001-3,000')
  })
})

describe('which way the lane grows, from the menu', () => {
  it('turns the lane round on a square map, and says which way it now grows', () => {
    const { store, entry } = made('track')
    openLaneMenu(10, 10, entry(), store, 'bottom')
    const row = item('Grow away from the map')
    expect(row.classList.contains('disabled')).toBe(false)
    row.click()
    expect(entry().style.flip).toBe(true)
  })

  it('offers no turn on a turned map, where every lane grows up the page (§17.4)', () => {
    const { store, entry } = made('track')
    store.restyle(entry().id, { flip: true })
    openLaneMenu(10, 10, entry(), store, 'bottom', undefined, null, null, [], null, true)
    const row = item('Grow away from the map')
    expect(row.classList.contains('disabled')).toBe(true)
    expect(row.textContent).toContain('not while turned')
    row.click()
    // The square map's flip, kept for it.
    expect(entry().style.flip).toBe(true)
  })
})

describe('where the lane is drawn, from the menu', () => {
  /** The rows of *Draw it*, by the words each says, greyed or not. */
  const SIDES = ['above the map', 'beside the map', 'below the map', 'left of the map']

  function sides(): Array<{ label: string; disabled: boolean }> {
    return all<HTMLButtonElement>(document.body, '.crumb-menu-item')
      .map((node) => ({ label: node.textContent?.trim() ?? '', disabled: node.classList.contains('disabled') }))
      .filter(({ label }) => SIDES.includes(label))
  }

  function on(edges: readonly LaneEdge[]): { store: AnnotationStore; entry: () => AnnotationEntry } {
    const track = made('track')
    track.store.placeAt(
      track.entry().id,
      LEAD_MAP,
      Object.fromEntries(LANE_EDGES.map((edge) => [edge, edges.includes(edge)])),
    )
    return track
  }

  function placed(entry: AnnotationEntry): LaneEdge[] {
    return LANE_EDGES.filter((edge) => entry.placement[edge])
  }

  it('offers a square map its four edges, the one the lane is on alone greyed', () => {
    const { store, entry } = on(['left'])
    openLaneMenu(10, 10, entry(), store, 'left')
    expect(sides()).toEqual([
      { label: 'above the map', disabled: false },
      { label: 'beside the map', disabled: false },
      { label: 'below the map', disabled: false },
      { label: 'left of the map', disabled: true },
    ])
  })

  it('offers a turned map the stack above its band and the one below it, and nothing beside it (§17.4)', () => {
    // A track on the left of the square is drawn above the band: that row is
    // the one it is on, and the sides of a turned map are not places at all.
    const { store, entry } = on(['left'])
    openLaneMenu(10, 10, entry(), store, 'top', undefined, null, null, [], null, true)
    expect(sides()).toEqual([
      { label: 'above the map', disabled: true },
      { label: 'below the map', disabled: false },
    ])
  })

  it('greys neither stack for a track drawn in both of them', () => {
    const { store, entry } = on(['left', 'bottom'])
    openLaneMenu(10, 10, entry(), store, 'top', undefined, null, null, [], null, true)
    expect(sides().every(({ disabled }) => !disabled)).toBe(true)
  })

  it('moves a track below a turned band, and above it, by the square edge that stack is drawn from', () => {
    const { store, entry } = on(['left'])
    openLaneMenu(10, 10, entry(), store, 'top', undefined, null, null, [], null, true)
    item('below the map').click()
    expect(placed(entry())).toEqual(['bottom'])
    openLaneMenu(10, 10, entry(), store, 'bottom', undefined, null, null, [], null, true)
    item('above the map').click()
    expect(placed(entry())).toEqual(['top'])
  })
})
