// @vitest-environment jsdom
/**
 * A map and its tracks fit the window, the `+` edge under them included (§7.2).
 *
 * The height a square map is given is the window's less what the page spends
 * around it, and that used to be a constant: right for one map with its heading
 * on one line and nothing over the content, wrong by the height of anything
 * else. The banner offering the last workspace back, a deck's bar and its
 * cells' headings, a heading pushed onto two lines: each ran the tracks and the
 * `+` edge under them off the bottom of the window. So the page measures it
 * (`ui/furniture.ts`): where the maps begin, and what stands under the frame
 * that holds them.
 *
 * And past the map's floor the tracks give way. The map takes what the page and
 * its tracks leave it, down to a floor it does not go under; a window too short
 * for that draws the tracks above and under it at the share of their heights
 * that fits, every one in proportion, and keeps the heights the reader gave
 * them for when the window has room again.
 *
 * jsdom has no layout, so the rectangles the page would measure are said
 * outright, as numbers a browser drew them at: a 900-pixel window, the content
 * area from 133 to 867 with its 16 pixels of padding, the map's grid starting at
 * 254 and the `+` edge 30 pixels under the frame's body. What is asserted is
 * what the measurement and the panel make of them.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { GroupSettings } from '@/annotations/groups'
import { ManualStore } from '@/annotations/manual'
import { AnnotationStore } from '@/annotations/store'
import { defaultStyle, placementOn, type LaneEdge } from '@/annotations/types'
import { LocusAxis } from '@/render/locus'
import { GRIP_ROOM } from '@/render/lane'
import { AnnotationLanes } from '@/ui/AnnotationLanes'
import { mapFurniture } from '@/ui/furniture'
import { MatrixPanel } from '@/ui/MatrixPanel'
import { setMapSize } from '@/ui/mapSize'
import { getPlotOptions, setPlotOptions } from '@/ui/plotOptions'
import { setTurnBox } from '@/ui/turnBox'
import type { MatrixResult } from '@/worker/protocol'
import { setUpDom, type DomTeardown } from '../support/dom'

class DeadWorker {
  onmessage: unknown = null
  onerror: unknown = null
  postMessage(): void {}
  terminate(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

let teardown: DomTeardown
let hadWorker: unknown
let hadText: boolean
let hadHeight: PropertyDescriptor | undefined
let windowHeight = 900
const built: MatrixPanel[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  hadWorker = (globalThis as Record<string, unknown>).Worker
  ;(globalThis as Record<string, unknown>).Worker = DeadWorker
  window.localStorage.clear()
  window.sessionStorage.clear()
  setTurnBox({ width: null, height: null })
  setMapSize(null)
  // No names over the lanes, so that a stack is its lanes and its gaps.
  hadText = getPlotOptions().text
  setPlotOptions({ text: false })
  hadHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
  windowHeight = 900
  Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => windowHeight })
})

afterEach(() => {
  for (const panel of built.splice(0, built.length)) panel.destroy()
  setPlotOptions({ text: hadText })
  ;(globalThis as Record<string, unknown>).Worker = hadWorker
  if (hadHeight === undefined) delete (window as unknown as Record<string, unknown>).innerHeight
  else Object.defineProperty(window, 'innerHeight', hadHeight)
  teardown()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

/** A rectangle as `getBoundingClientRect` would give it, from its top and bottom. */
function rect(top: number, bottom: number): DOMRect {
  return { top, bottom, height: bottom - top, left: 0, right: 800, width: 800, x: 0, y: top, toJSON: () => ({}) } as DOMRect
}

/** Say where an element was drawn, as a browser's layout would. */
function at(node: Element, top: number, bottom: number): void {
  Object.assign(node, { getBoundingClientRect: () => rect(top, bottom) })
}

/** The content area, the frame in it and the frame's body, laid out as a browser drew them. */
interface Page {
  content: HTMLElement
  frame: HTMLElement
  body: HTMLElement
  /** Lay the content area out from `top` to the window's foot less the status bar's 33 pixels. */
  lay(top: number): void
}

function page(): Page {
  const content = document.createElement('main')
  content.className = 'content'
  content.style.paddingBottom = '16px'
  const frame = document.createElement('div')
  frame.className = 'deck-frame'
  const body = document.createElement('div')
  body.className = 'deck-frame-body'
  frame.append(body)
  content.append(frame)
  document.body.append(content)
  let height = 0
  Object.defineProperty(content, 'clientHeight', { configurable: true, get: () => height })
  const lay = (top: number): void => {
    const bottom = window.innerHeight - 33
    height = bottom - top
    at(content, top, bottom)
  }
  lay(133)
  return { content, frame, body, lay }
}

describe('what the page spends round a map', () => {
  /** A grid in a single view, starting at `top`, with the `+` edge 30 pixels under the frame's body. */
  function single(top: number): { page: Page; grid: HTMLElement } {
    const view = page()
    const grid = document.createElement('div')
    grid.className = 'panel-grid'
    view.body.append(grid)
    at(grid, top, top + 569)
    at(view.body, top - 105, top + 569)
    at(view.frame, top - 105, top + 569 + 30)
    return { page: view, grid }
  }

  it('is where the map begins, and what stands under the frame that holds it', () => {
    const { grid } = single(254)
    // 254 above; under it the `+` edge (30), the content's padding (16) and the
    // status bar (33): 333, and a pixel to spare.
    expect(mapFurniture(grid)).toBe(254 + 30 + 16 + 33 + 1)
  })

  it('counts a banner over the content, which the constant did not', () => {
    const { page: view, grid } = single(254)
    const without = mapFurniture(grid) ?? Number.NaN
    // The restore banner: 47 pixels over the content, which moves down by as
    // much and the map with it.
    view.lay(133 + 47)
    at(grid, 254 + 47, 254 + 47 + 569)
    at(view.frame, 254 + 47 - 105, 254 + 47 + 569 + 30)
    at(view.body, 254 + 47 - 105, 254 + 47 + 569)
    expect(mapFurniture(grid)).toBe(without + 47)
  })

  it('does not change as the content area is scrolled', () => {
    const { page: view, grid } = single(254)
    const still = mapFurniture(grid)
    view.content.scrollTop = 120
    at(grid, 254 - 120, 254 - 120 + 569)
    at(view.body, 254 - 120 - 105, 254 - 120 + 569)
    at(view.frame, 254 - 120 - 105, 254 - 120 + 569 + 30)
    expect(mapFurniture(grid)).toBe(still)
  })

  it('counts the tail of a stack beside the map, which its row of the grid runs on into', () => {
    const { grid } = single(254)
    const without = mapFurniture(grid) ?? Number.NaN
    const right = document.createElement('canvas')
    right.className = 'lane-canvas lane-right'
    grid.append(right)
    expect(mapFurniture(grid)).toBe(without + GRIP_ROOM)
    right.classList.add('hidden')
    expect(mapFurniture(grid)).toBe(without)
  })

  it('is no answer where the map is not in the content area, or not laid out', () => {
    const loose = document.createElement('div')
    loose.className = 'panel-grid'
    document.body.append(loose)
    at(loose, 254, 823)
    expect(mapFurniture(loose)).toBeNull()
    const { grid } = single(254)
    at(grid, 0, 0)
    expect(mapFurniture(grid)).toBeNull()
  })

  /**
   * A map out of any frame, as the whole metagenome's overview is (§7.3): the
   * content area, the tab's wrapper that draws no box, the view, and the picture
   * at the foot of the view with `under` pixels of the view below it.
   */
  function overview(top: number, under = 0): { page: Page; view: HTMLElement; picture: (kind: string) => HTMLElement } {
    const content = document.createElement('main')
    content.className = 'content'
    content.style.paddingBottom = '16px'
    const tab = document.createElement('div')
    tab.className = 'session-content'
    tab.style.display = 'contents'
    const view = document.createElement('section')
    view.className = 'view'
    tab.append(view)
    content.append(tab)
    document.body.append(content)
    let height = 0
    Object.defineProperty(content, 'clientHeight', { configurable: true, get: () => height })
    const lay = (from: number): void => {
      const bottom = window.innerHeight - 33
      height = bottom - from
      at(content, from, bottom)
    }
    lay(133)
    at(view, top - 70, top + 586 + under)
    const picture = (kind: string): HTMLElement => {
      const node = document.createElement('div')
      node.className = kind
      view.append(node)
      at(node, top, top + 586)
      return node
    }
    return { page: { content, frame: view, body: view, lay }, view, picture }
  }

  it('out of a frame, is where the map begins and what the content lays out under it', () => {
    // No `+` edge: the overview is of this file alone, and the deck does not
    // frame it (§16.9). The square was given the constant all the same, and ran
    // under a banner by its height.
    const { picture } = overview(263)
    expect(mapFurniture(picture('panel-grid'))).toBe(263 + 16 + 33 + 1)
  })

  it('out of a frame, counts what the view draws under the map', () => {
    const { picture } = overview(263, 24)
    expect(mapFurniture(picture('panel-grid'))).toBe(263 + 24 + 16 + 33 + 1)
  })

  it('measures the circle’s host as it does the square’s grid, with no stack beside it', () => {
    // The map drawn round (§7.6) starts where the square did, and its tracks
    // are rings inside it: a stack the hidden square still holds is not counted.
    const { view, picture } = overview(263)
    const grid = document.createElement('div')
    grid.className = 'panel-grid'
    const right = document.createElement('canvas')
    right.className = 'lane-canvas lane-right'
    grid.append(right)
    view.append(grid)
    at(grid, 0, 0)
    expect(mapFurniture(picture('circle-host'))).toBe(263 + 16 + 33 + 1)
  })

  /** A deck's grid under its bar, and a cell in it whose map starts `heading` pixels under the cell's top. */
  function deck(): { page: Page; grid: HTMLElement; cell: (top: number, heading: number, stretched?: number) => HTMLElement } {
    const view = page()
    const grid = document.createElement('div')
    grid.className = 'deck-grid'
    view.body.append(grid)
    at(grid, 265, 928)
    at(view.body, 265, 928)
    at(view.frame, 265, 928 + 31)
    const cell = (top: number, heading: number, stretched = 0): HTMLElement => {
      const node = document.createElement('div')
      node.className = 'deck-panel'
      const item = document.createElement('section')
      item.className = 'view'
      // How far a taller neighbour pushed the picture down its cell: the
      // `auto` margin, read back as the pixels it came to.
      item.style.marginTop = `${stretched}px`
      const map = document.createElement('div')
      map.className = 'panel-grid'
      item.append(map)
      node.append(item)
      grid.append(node)
      at(node, top, top + 663 + stretched)
      at(map, top + heading + stretched, top + heading + stretched + 633)
      return map
    }
    return { page: view, grid, cell }
  }

  it('in a deck, is the first row’s top and the deepest heading of any map’s cell', () => {
    const { cell } = deck()
    const lead = cell(265, 30)
    const other = cell(265, 26)
    // 265 + 30 above; the `+` edge and its gap (31), the padding and the bar under it.
    expect(mapFurniture(lead)).toBe(265 + 30 + 31 + 16 + 33 + 1)
    // The same for every map of the deck, so they are drawn the same size.
    expect(mapFurniture(other)).toBe(mapFurniture(lead))
  })

  it('in a deck, leaves out what a taller neighbour stretched a cell by', () => {
    const { cell } = deck()
    const map = cell(265, 30, 140)
    expect(mapFurniture(map)).toBe(265 + 30 + 31 + 16 + 33 + 1)
  })

  it('in a deck of two rows, gives the second row the first row’s budget', () => {
    const { cell } = deck()
    const first = cell(265, 30)
    const second = cell(265 + 663 + 10, 30)
    expect(mapFurniture(second)).toBe(mapFurniture(first))
  })

  it('in a deck, reads a map drawn round from its host, beside a square one', () => {
    const { cell } = deck()
    const square = cell(265, 30)
    const round = cell(265, 34)
    // The second cell's map drawn round: its grid set aside, its circle shown.
    const host = document.createElement('div')
    host.className = 'circle-host'
    round.after(host)
    at(host, 265 + 34, 265 + 34 + 633)
    at(round, 0, 0)
    expect(mapFurniture(host)).toBe(265 + 34 + 31 + 16 + 33 + 1)
    expect(mapFurniture(square)).toBe(mapFurniture(host))
  })

  it('in a deck, leaves out a parked lead, whose heading is not on screen', () => {
    const { cell } = deck()
    const parked = cell(265, 300)
    parked.closest('.deck-panel')?.classList.add('is-parked')
    const shown = cell(265, 30)
    expect(mapFurniture(shown)).toBe(265 + 30 + 31 + 16 + 33 + 1)
  })

  it('in a deck, leaves the tail of a stack beside a map to the deck’s floor, which counts it', () => {
    // The tail lengthens the map's row of the grid, and a deck pads every other
    // map by it so that they stand at one height (§16.8): the budget it hands
    // the maps holds it already, and counting it here too took it off them twice.
    const { cell } = deck()
    const lead = cell(265, 30)
    const other = cell(265, 30)
    const side = document.createElement('canvas')
    side.className = 'lane-canvas lane-left'
    lead.append(side)
    expect(mapFurniture(lead)).toBe(265 + 30 + 31 + 16 + 33 + 1)
    expect(mapFurniture(other)).toBe(mapFurniture(lead))
  })
})

/** The session's tracks, each a bigWig on one edge of the lead map at one height. */
function tracksOf(heights: Array<{ edge: LaneEdge; size: number }>): { store: AnnotationStore; ids: string[] } {
  const store = new AnnotationStore(`fit-${Math.random()}.cool`, { persist: false })
  const ids = heights.map((track, index) => {
    const { id } = store.begin({
      card: 'linear',
      kind: 'track',
      label: `track ${index}`,
      source: { kind: 'remote', url: `t${index}.bw`, name: `t${index}.bw` },
      placement: placementOn(track.edge),
      style: { ...defaultStyle('track', '#0072b2'), size: track.size },
      visible: true,
    })
    store.update(id, { status: 'ready' })
    return id
  })
  return { store, ids }
}

const heights = (store: AnnotationStore, ids: string[]): number[] =>
  ids.map((id) => store.byId(id)?.style.size ?? Number.NaN)

describe('the stacks drawn at a share of their tracks’ heights', () => {
  function lanesOf(store: AnnotationStore): AnnotationLanes {
    const lanes = new AnnotationLanes({ store, onChange: () => {} })
    const axis = new LocusAxis([
      { contig: 'IV', unitStart: 0, unitEnd: 400_000, bpStart: 0, bpPerUnit: 1, contigLength: 400_000 },
    ])
    lanes.setAxes({ rows: axis, cols: axis })
    return lanes
  }

  it('shrinks the stacks above and under the map, and not the tracks', () => {
    const { store, ids } = tracksOf([
      { edge: 'bottom', size: 120 },
      { edge: 'bottom', size: 60 },
      { edge: 'right', size: 50 },
    ])
    const lanes = lanesOf(store)
    // 120 + 4 + 60 between the map and the far end; 4 more for the gap to the map
    // are the panel's, not the stack's.
    expect(lanes.thicknessOf('bottom')).toBe(184)
    expect(lanes.setFit(0.5)).toBe(true)
    expect(lanes.thicknessOf('bottom')).toBe(60 + 4 + 30)
    // Beside the map the height is the map's, not the window's.
    expect(lanes.thicknessOf('right')).toBe(50)
    expect(lanes.fitOn('right')).toBe(1)
    expect(heights(store, ids)).toEqual([120, 60, 50])
    // Asked at sizes of its own, a stack is planned at those: what a map grown
    // into its tracks works out before it shrinks any (§7.2).
    expect(lanes.thicknessOf('bottom', (entry) => entry.style.size)).toBe(184)
    expect(lanes.setFit(0.5)).toBe(false)
    expect(lanes.setFit(1)).toBe(true)
    expect(lanes.thicknessOf('bottom')).toBe(184)
  })
})

describe('a map in a window too short for it and its tracks', () => {
  /** One sequence against itself, 64 bins of 1 kb. */
  function block(bins: number): MatrixResult {
    return {
      nrows: bins,
      ncols: bins,
      values: new Float32Array(bins * bins),
      rowExtent: [0, bins],
      colExtent: [0, bins],
      rowGroups: [{ label: 'IV', start: 0, end: bins, unitStart: 0 }],
      colGroups: [{ label: 'IV', start: 0, end: bins, unitStart: 0 }],
      level: 'bin',
      binsPerCell: 1,
    } as unknown as MatrixResult
  }

  async function frame(): Promise<void> {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
  }

  /**
   * A map drawing `store`'s tracks in a single view of the page above, its grid
   * starting at 254 — a furniture of 334 once measured — and a height budget of
   * `budget` as the stylesheet would work it out.
   */
  async function mount(
    store: AnnotationStore,
    budget: number,
  ): Promise<{ panel: MatrixPanel; grid: HTMLElement; body: HTMLElement; view: Page }> {
    const view = page()
    const panel = new MatrixPanel({
      binsize: 1000,
      turn: { on: false, onChange: () => {}, onAvailable: () => {} },
      annotations: {
        store,
        manual: new ManualStore(`fit-marks-${Math.random()}`),
        client: {
          request: () => new Promise(() => {}),
          cancellable: () => ({ promise: new Promise(() => {}), cancel: () => {} }),
          drop: () => {},
        } as never,
        groups: new GroupSettings(`fit-groups-${Math.random()}`),
        contigLength: () => undefined,
      },
    })
    built.push(panel)
    view.body.append(panel.el)
    const grid = panel.el.querySelector<HTMLElement>('.panel-grid')
    const wrap = grid?.querySelector<HTMLElement>('.heatmap-wrap')
    const body = grid?.parentElement
    if (grid == null || wrap == null || body == null) throw new Error('the panel is not built')
    Object.defineProperty(body, 'clientWidth', { get: () => 900, configurable: true })
    wrap.style.maxHeight = `${budget}px`
    at(grid, 254, 254 + 569)
    at(view.body, 149, 254 + 569)
    at(view.frame, 149, 254 + 569 + 30)
    panel.setData(block(64), 'IV')
    await frame()
    panel.remeasure()
    await frame()
    return { panel, grid, body, view }
  }

  const told = (node: HTMLElement, name: string): number => Number.parseFloat(node.style.getPropertyValue(name))

  it('tells the stylesheet what the page around it was measured at, on the panel’s body', async () => {
    // The body holds the square's grid and the circle's host (§7.6), and both
    // are sized against the same window.
    const { store } = tracksOf([{ edge: 'bottom', size: 120 }])
    const { grid, body } = await mount(store, 400)
    expect(body.style.getPropertyValue('--map-furniture')).toBe(`${254 + 30 + 16 + 33 + 1}px`)
    expect(body.contains(grid)).toBe(true)
    expect(body.querySelector('.circle-host')).not.toBeNull()
  })

  it('measures it again when a banner comes over the content, and when it goes', async () => {
    const { store } = tracksOf([{ edge: 'bottom', size: 120 }])
    const { panel, grid, body, view } = await mount(store, 400)
    const without = 254 + 30 + 16 + 33 + 1
    expect(told(body, '--map-furniture')).toBe(without)
    view.lay(133 + 47)
    at(grid, 254 + 47, 254 + 47 + 569)
    at(view.body, 149 + 47, 254 + 47 + 569)
    at(view.frame, 149 + 47, 254 + 47 + 569 + 30)
    // What the shell does when the content area's height moves (`App`).
    panel.remeasure()
    expect(told(body, '--map-furniture')).toBe(without + 47)
    view.lay(133)
    at(grid, 254, 254 + 569)
    at(view.body, 149, 254 + 569)
    at(view.frame, 149, 254 + 569 + 30)
    panel.remeasure()
    expect(told(body, '--map-furniture')).toBe(without)
  })

  it('measures from the circle’s host while the map is drawn round', async () => {
    // A stack beside the square runs on under it by a handle's room; the circle
    // has none, so it is not given the square's smaller budget.
    const { store } = tracksOf([{ edge: 'right', size: 50 }])
    const { panel, grid, body, view } = await mount(store, 400)
    const square = told(body, '--map-furniture')
    expect(square).toBe(254 + 30 + 16 + 33 + 1 + GRIP_ROOM)
    const host = body.querySelector<HTMLElement>('.circle-host')
    if (host === null) throw new Error('no circle host')
    // Drawn round under a banner: the grid set aside, the host where it was.
    panel.el.classList.add('is-circle')
    at(grid, 0, 0)
    view.lay(133 + 47)
    at(host, 254 + 47, 254 + 47 + 569)
    at(view.body, 149 + 47, 254 + 47 + 569)
    at(view.frame, 149 + 47, 254 + 47 + 569 + 30)
    panel.remeasure()
    expect(told(body, '--map-furniture')).toBe(254 + 47 + 30 + 16 + 33 + 1)
  })

  it('leaves the tracks as they are while they fit with the map at its floor', async () => {
    // 900 less 334 is 566 for the map and its tracks; 120 + 4 + 60 + 4 leaves
    // the map 378, over its 320-pixel floor.
    const { store, ids } = tracksOf([
      { edge: 'bottom', size: 120 },
      { edge: 'bottom', size: 60 },
    ])
    const { grid } = await mount(store, 378)
    expect(told(grid, '--lane-bottom')).toBe(188)
    expect(heights(store, ids)).toEqual([120, 60])
  })

  it('draws them at the share of their heights that fits, and keeps their heights', async () => {
    windowHeight = 700
    const { store, ids } = tracksOf([
      { edge: 'bottom', size: 120 },
      { edge: 'bottom', size: 60 },
    ])
    const { grid } = await mount(store, 320)
    // 700 less 334 is 366, and a map at its floor of 320 leaves the stack 46:
    // the two tracks at a fifth of their heights, and the gaps.
    const stack = told(grid, '--lane-bottom')
    expect(stack).toBeLessThanOrEqual(366 - 320)
    expect(stack).toBeGreaterThan(366 - 320 - 6)
    expect(heights(store, ids)).toEqual([120, 60])
  })

  it('gives them their heights back when the window has room again', async () => {
    windowHeight = 700
    const { store } = tracksOf([
      { edge: 'bottom', size: 120 },
      { edge: 'bottom', size: 60 },
    ])
    const { panel, grid, view } = await mount(store, 320)
    expect(told(grid, '--lane-bottom')).toBeLessThan(188)
    windowHeight = 900
    view.lay(133)
    panel.remeasure()
    await frame()
    expect(told(grid, '--lane-bottom')).toBe(188)
  })
})
