// @vitest-environment jsdom
/**
 * A square map asked to be bigger than its room takes the difference from its
 * tracks (§7.2).
 *
 * The room is the window less the stacks above, under and beside the map, so a
 * map with tracks under it stopped growing where they began: the handle went on
 * with the hand and the map did not. Now the tracks give way, every one in
 * proportion, as far as it buys the map anything — and give it back while the
 * same drag comes back, and on Escape.
 *
 * jsdom has no layout, so what the stylesheet would work out is said outright:
 * the width the panel is given, and the height budget the map has with the
 * stacks as they stand, which is the one a drag starts from. From there on the
 * stacks are worked out by the panel's own arithmetic, which is what is
 * asserted, against numbers worked out here by hand. The names over the lanes
 * are off, so a stack is its lanes and the gaps between them — four pixels
 * between two lanes and four between the stack and the map — and nothing hangs
 * past the last one.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { GroupSettings } from '@/annotations/groups'
import { ManualStore } from '@/annotations/manual'
import { LEAD_MAP, type MapId } from '@/annotations/placement'
import { AnnotationStore } from '@/annotations/store'
import { defaultStyle, placementOn, type LaneEdge } from '@/annotations/types'
import { MatrixPanel } from '@/ui/MatrixPanel'
import { getMapSize, setMapSize } from '@/ui/mapSize'
import { getPlotOptions, setPlotOptions } from '@/ui/plotOptions'
import { LANE_MIN_SIZE } from '@/ui/trackControls'
import { getTurnBox, setTurnBox } from '@/ui/turnBox'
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
const built: MatrixPanel[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  hadWorker = (globalThis as Record<string, unknown>).Worker
  ;(globalThis as Record<string, unknown>).Worker = DeadWorker
  window.localStorage.clear()
  window.sessionStorage.clear()
  // Both sizes are the session's and held in modules; cleared through their own
  // setters, which is "as the panel finds it".
  setTurnBox({ width: null, height: null })
  setMapSize(null)
  hadText = getPlotOptions().text
  setPlotOptions({ text: false })
})

afterEach(() => {
  for (const panel of built.splice(0, built.length)) panel.destroy()
  setPlotOptions({ text: hadText })
  ;(globalThis as Record<string, unknown>).Worker = hadWorker
  teardown()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

/** One sequence against itself, 64 bins of 1 kb: a block that can be drawn square or turned. */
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

/** One frame drawn: the stacks measured, drawn and told to the stylesheet. */
async function frame(): Promise<void> {
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
}

/** The session's one list of tracks, each a bigWig on one edge of the lead map at one height. */
function tracksOf(heights: Array<{ edge: LaneEdge; size: number }>): { store: AnnotationStore; ids: string[] } {
  const store = new AnnotationStore(`squeeze-${Math.random()}.cool`, { persist: false })
  const ids = heights.map((track, at) => {
    const { id } = store.begin({
      card: 'linear',
      kind: 'track',
      label: `track ${at}`,
      source: { kind: 'remote', url: `t${at}.bw`, name: `t${at}.bw` },
      placement: placementOn(track.edge),
      style: { ...defaultStyle('track', '#0072b2'), size: track.size },
      visible: true,
    })
    store.update(id, { status: 'ready' })
    return id
  })
  return { store, ids }
}

interface Mounted {
  panel: MatrixPanel
  grid: HTMLElement
  /** What the stylesheet would make of the stacks: the map's height budget. */
  budget(px: number): void
  /** One of the map's handles, which jsdom cannot capture a pointer for. */
  handle(which: 'top' | 'bottom' | 'left' | 'right' | 'corner'): HTMLElement
  /** The side the map is drawn at, as the panel wrote it. */
  side(): number
}

/**
 * A map drawing `store`'s tracks in a panel `width` wide, with a height budget
 * of `budget` — mounted into `into`, which is how a deck is stood up here.
 */
async function mount(
  store: AnnotationStore,
  room: { width: number; budget: number },
  options: { map?: MapId; into?: HTMLElement; turned?: boolean } = {},
): Promise<Mounted> {
  const panel = new MatrixPanel({
    binsize: 1000,
    turn: { on: options.turned === true, onChange: () => {}, onAvailable: () => {} },
    annotations: {
      store,
      ...(options.map === undefined ? {} : { map: options.map }),
      manual: new ManualStore(`squeeze-marks-${Math.random()}`),
      // A read that never comes back: the lanes are drawn empty, which is all
      // their room needs.
      client: {
        request: () => new Promise(() => {}),
        cancellable: () => ({ promise: new Promise(() => {}), cancel: () => {} }),
        drop: () => {},
      } as never,
      groups: new GroupSettings(`squeeze-groups-${Math.random()}`),
      contigLength: () => undefined,
    },
  })
  built.push(panel)
  ;(options.into ?? document.body).append(panel.el)
  const grid = panel.el.querySelector<HTMLElement>('.panel-grid')
  const wrap = grid?.querySelector<HTMLElement>('.heatmap-wrap')
  const body = grid?.parentElement
  if (grid == null || wrap == null || body == null) throw new Error('the panel is not built')
  // The width the column gives the panel, and each stack beside the map as wide
  // as the panel drew it — which is what a browser would measure.
  Object.defineProperty(body, 'clientWidth', { get: () => room.width, configurable: true })
  for (const canvas of grid.querySelectorAll<HTMLElement>('.lane-canvas')) {
    Object.defineProperty(canvas, 'clientWidth', {
      get: () => (canvas.classList.contains('hidden') ? 0 : Number.parseFloat(canvas.style.width) || 0),
      configurable: true,
    })
  }
  const budget = (px: number): void => {
    wrap.style.maxHeight = `${px}px`
  }
  budget(room.budget)
  panel.setData(block(64), 'IV')
  await frame()
  panel.remeasure()
  return {
    panel,
    grid,
    budget,
    handle: (which) => {
      const selector = which === 'corner' ? '.plot-corner' : `.plot-grip-${which}`
      const node = panel.el.querySelector<HTMLElement>(selector)
      if (node === null) throw new Error(`no ${which} handle`)
      Object.assign(node, { setPointerCapture: () => {}, releasePointerCapture: () => {} })
      return node
    },
    side: () => Number.parseFloat(grid.style.getPropertyValue('--map-size')),
  }
}

/** A pointer event of the main button at a point of the window. */
function point(node: HTMLElement, type: string, clientX: number, clientY: number): void {
  node.dispatchEvent(new MouseEvent(type, { button: 0, clientX, clientY, bubbles: true, cancelable: true }))
}

/** A key pressed with the focus on `node`, or anywhere on the page. */
function key(node: EventTarget, name: string): void {
  node.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
}

const heights = (store: AnnotationStore, ids: string[]): number[] =>
  ids.map((id) => store.byId(id)?.style.size ?? Number.NaN)

/**
 * Two tracks under the map, 120 and 60 pixels: a stack of 120 + 4 + 60 and four
 * more against the map, 188 in all. With a budget of 500 for the map, the
 * window has 688 for the two together.
 */
const UNDER = [
  { edge: 'bottom' as const, size: 120 },
  { edge: 'bottom' as const, size: 60 },
]

describe('a square map dragged past its room', () => {
  it('starts from a stack the stylesheet was told whole', async () => {
    const { store } = tracksOf(UNDER)
    const map = await mount(store, { width: 900, budget: 500 })
    expect(map.grid.style.getPropertyValue('--lane-bottom')).toBe('188px')
    expect(map.side()).toBe(500)
  })

  it('takes the height it is short of from the tracks under it, every one in proportion', async () => {
    const { store, ids } = tracksOf(UNDER)
    const map = await mount(store, { width: 900, budget: 500 })
    const grip = map.handle('bottom')
    point(grip, 'pointerdown', 300, 500)
    // A hundred pixels further down is a map of 600, and the 688 the two share
    // leaves the stack 88: 80 of track between two gaps. In proportion, 120 : 60
    // is 53 : 27 — two to one, to the nearest pixel.
    point(grip, 'pointermove', 300, 600)
    expect(getMapSize()).toBe(600)
    expect(heights(store, ids)).toEqual([53, 27])
    point(grip, 'pointerup', 300, 600)
    // The stack the stylesheet is then told, and the map in what it leaves:
    // together, what they had before.
    await frame()
    expect(map.grid.style.getPropertyValue('--lane-bottom')).toBe('88px')
    map.budget(688 - 88)
    map.panel.remeasure()
    expect(map.side()).toBe(600)
  })

  it('takes nothing while the map fits, and nothing from a track a drag inwards passes', async () => {
    const { store, ids } = tracksOf(UNDER)
    const map = await mount(store, { width: 900, budget: 500 })
    const grip = map.handle('bottom')
    point(grip, 'pointerdown', 300, 500)
    point(grip, 'pointermove', 300, 380)
    point(grip, 'pointerup', 300, 380)
    expect(getMapSize()).toBe(380)
    expect(heights(store, ids)).toEqual([120, 60])
  })

  it('stops taking at a track’s floor, and the map stops at the room that leaves', async () => {
    const { store, ids } = tracksOf(UNDER)
    const map = await mount(store, { width: 900, budget: 500 })
    const grip = map.handle('bottom')
    point(grip, 'pointerdown', 300, 500)
    point(grip, 'pointermove', 300, 900)
    point(grip, 'pointerup', 300, 900)
    // Asked for 900; with both tracks at their floor the stack is 12 + 4 + 12
    // + 4, and the map has the 656 that leaves. The ask is kept whole, as every
    // size asked past the room is.
    expect(heights(store, ids)).toEqual([LANE_MIN_SIZE, LANE_MIN_SIZE])
    expect(getMapSize()).toBe(900)
    await frame()
    expect(map.grid.style.getPropertyValue('--lane-bottom')).toBe(`${2 * LANE_MIN_SIZE + 8}px`)
    map.budget(688 - (2 * LANE_MIN_SIZE + 8))
    map.panel.remeasure()
    expect(map.side()).toBe(656)
  })

  it('gives the tracks back as the same drag comes back', async () => {
    const { store, ids } = tracksOf(UNDER)
    const map = await mount(store, { width: 900, budget: 500 })
    const grip = map.handle('bottom')
    point(grip, 'pointerdown', 300, 500)
    point(grip, 'pointermove', 300, 600)
    expect(heights(store, ids)).toEqual([53, 27])
    // From the heights the drag began with, not the last move's: a hand that
    // comes back finds the tracks as they were, not rounded twice.
    point(grip, 'pointermove', 300, 550)
    expect(heights(store, ids)).toEqual([87, 43])
    point(grip, 'pointermove', 300, 500)
    expect(heights(store, ids)).toEqual([120, 60])
    point(grip, 'pointerup', 300, 500)
    expect(getMapSize()).toBe(500)
  })

  it('puts the tracks and the size back on Escape, and ends the drag', async () => {
    const { store, ids } = tracksOf(UNDER)
    const map = await mount(store, { width: 900, budget: 500 })
    const grip = map.handle('bottom')
    point(grip, 'pointerdown', 300, 500)
    point(grip, 'pointermove', 300, 650)
    expect(heights(store, ids)).not.toEqual([120, 60])
    key(document.body, 'Escape')
    expect(heights(store, ids)).toEqual([120, 60])
    expect(getMapSize()).toBeNull()
    expect(grip.classList.contains('is-dragging')).toBe(false)
    // The hand is still down, and moves on: the drag is over.
    point(grip, 'pointermove', 300, 700)
    point(grip, 'pointerup', 300, 700)
    expect(heights(store, ids)).toEqual([120, 60])
    expect(getMapSize()).toBeNull()
  })

  it('takes no more than the column lets the map use', async () => {
    // 520 wide: the map can be no bigger than that however short its tracks,
    // so they give it 20 pixels and keep the rest — 160 of track, 107 : 53.
    const narrow = tracksOf(UNDER)
    const map = await mount(narrow.store, { width: 520, budget: 500 })
    const grip = map.handle('bottom')
    point(grip, 'pointerdown', 300, 500)
    point(grip, 'pointermove', 300, 600)
    point(grip, 'pointerup', 300, 600)
    expect(heights(narrow.store, narrow.ids)).toEqual([107, 53])
    // …and nothing at all where the column is already the tighter bound.
    built.splice(0, built.length).forEach((panel) => panel.destroy())
    setMapSize(null)
    const tighter = tracksOf(UNDER)
    const second = await mount(tighter.store, { width: 480, budget: 500 })
    expect(second.side()).toBe(480)
    const other = second.handle('bottom')
    point(other, 'pointerdown', 300, 480)
    point(other, 'pointermove', 300, 600)
    point(other, 'pointerup', 300, 600)
    expect(heights(tighter.store, tighter.ids)).toEqual([120, 60])
  })

  it('takes the width it is short of from the tracks beside it', async () => {
    // Two tracks on the right, 100 and 50: a stack 154 wide, which leaves a
    // 604-pixel column 450 for the map, under a budget of 600 it does not reach.
    const { store, ids } = tracksOf([
      { edge: 'right', size: 100 },
      { edge: 'right', size: 50 },
    ])
    const map = await mount(store, { width: 604, budget: 600 })
    expect(map.side()).toBe(450)
    const grip = map.handle('right')
    point(grip, 'pointerdown', 700, 300)
    // Both ends move, so 50 to the right is a map 100 wider: 550, and the stack
    // gives up the 100 — 50 of track, 33 : 17.
    point(grip, 'pointermove', 750, 300)
    point(grip, 'pointerup', 750, 300)
    expect(getMapSize()).toBe(550)
    expect(heights(store, ids)).toEqual([33, 17])
  })

  it('takes it from the corner as from an edge, and a step of the keys as a drag of one', async () => {
    const corner = tracksOf(UNDER)
    const map = await mount(corner.store, { width: 900, budget: 500 })
    const handle = map.handle('corner')
    point(handle, 'pointerdown', 400, 500)
    // Fifty right and a hundred down is a side a hundred longer (`cornerGrowth`).
    point(handle, 'pointermove', 450, 600)
    point(handle, 'pointerup', 450, 600)
    expect(getMapSize()).toBe(600)
    expect(heights(corner.store, corner.ids)).toEqual([53, 27])

    built.splice(0, built.length).forEach((panel) => panel.destroy())
    setMapSize(null)
    const keyed = tracksOf(UNDER)
    const second = await mount(keyed.store, { width: 900, budget: 500 })
    // A tenth of the side, 550: the stack gives up 50 and keeps 130 of track.
    key(second.handle('top'), 'ArrowUp')
    expect(getMapSize()).toBe(550)
    expect(heights(keyed.store, keyed.ids)).toEqual([87, 43])
  })

  it('grows every map of a deck as one, from the deepest stack whichever map the hand is on', async () => {
    // Two maps of one deck over the session's one list of tracks, drawn under
    // the first map only; the deck tells both the deepest stack on each edge
    // (§16.8), so the second reserves the 188 under it that the first fills.
    const { store, ids } = tracksOf(UNDER)
    const deck = document.createElement('div')
    deck.className = 'deck-grid'
    document.body.append(deck)
    const first = await mount(store, { width: 900, budget: 500 }, { map: LEAD_MAP, into: deck })
    const second = await mount(store, { width: 900, budget: 500 }, { map: 'p1', into: deck })
    const floor = { top: 0, right: 0, bottom: 188, left: 0 }
    first.panel.setLaneFloor(floor)
    second.panel.setLaneFloor(floor)
    expect(second.grid.style.getPropertyValue('--lane-bottom')).toBe('188px')
    const corner = second.handle('corner')
    point(corner, 'pointerdown', 400, 500)
    point(corner, 'pointermove', 450, 600)
    point(corner, 'pointerup', 450, 600)
    expect(getMapSize()).toBe(600)
    expect(heights(store, ids)).toEqual([53, 27])
  })

  it('leaves a band’s tracks alone, and Escape puts its box back', async () => {
    const { store, ids } = tracksOf(UNDER)
    const band = await mount(store, { width: 900, budget: 500 }, { turned: true })
    expect(band.grid.classList.contains('is-turned')).toBe(true)
    const grip = band.handle('right')
    const before = getTurnBox()
    point(grip, 'pointerdown', 800, 300)
    point(grip, 'pointermove', 700, 300)
    expect(getTurnBox()).not.toEqual(before)
    expect(heights(store, ids)).toEqual([120, 60])
    key(document.body, 'Escape')
    expect(getTurnBox()).toEqual(before)
    point(grip, 'pointerup', 700, 300)
  })
})
