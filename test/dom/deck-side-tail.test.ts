// @vitest-environment jsdom
/**
 * A map with a stack of tracks beside it stands where the maps of its deck do
 * (§16.8).
 *
 * The stacks beside a map run on past its foot by the room their handles need
 * (`AnnotationLanes.tailBelow`), and that tail lengthens the map's row of the
 * grid: a canvas is a box like any other. The deck's cells stand on their feet,
 * so a map with genes down its left edge stood four pixels higher than the map
 * beside it — 408 against 412 in the yeast deck — whatever room the deck
 * reserved, because the tail was in neither the stack under the map nor its plot.
 *
 * jsdom lays nothing out, so the map is given its size the way a browser would
 * report it, and what is asserted is the arithmetic the stylesheet is handed:
 * what each map reports to the deck, and the padding each is told to leave.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { GroupSettings } from '@/annotations/groups'
import { ManualStore } from '@/annotations/manual'
import { AnnotationStore } from '@/annotations/store'
import type { LaneEdge } from '@/annotations/types'
import { LANE_EDGES, defaultStyle, placementOn } from '@/annotations/types'
import { deepestStacks } from '@/panels/deck'
import { GRIP_ROOM } from '@/render/lane'
import { MatrixPanel } from '@/ui/MatrixPanel'
import type { MatrixResult } from '@/worker/protocol'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
const built: MatrixPanel[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  window.localStorage.clear()
})

afterEach(() => {
  for (const panel of built.splice(0, built.length)) panel.destroy()
  teardown()
  window.localStorage.clear()
})

const SIDE = 400

function block(bins: number): MatrixResult {
  const values = new Float32Array(bins * bins)
  for (let r = 0; r < bins; r++) for (let c = 0; c < bins; c++) values[r * bins + c] = 1 / (1 + Math.abs(r - c))
  return {
    nrows: bins,
    ncols: bins,
    values,
    rowExtent: [0, bins],
    colExtent: [0, bins],
    rowGroups: [{ label: 'IV', start: 0, end: bins, unitStart: 0 }],
    colGroups: [{ label: 'IV', start: 0, end: bins, unitStart: 0 }],
    level: 'bin',
    binsPerCell: 1,
  } as unknown as MatrixResult
}

/** A track on each edge named, `size` pixels deep, ready and never read. */
function tracksOn(edges: readonly LaneEdge[], size = 40): AnnotationStore {
  const store = new AnnotationStore(`side-tail-${Math.random()}.cool`, { persist: false })
  for (const edge of edges) {
    const id = `track-${edge}`
    store.begin({
      card: 'linear',
      kind: 'track',
      id,
      label: `${edge} track`,
      source: { kind: 'remote', url: `${edge}.bw`, name: `${edge}.bw` },
      placement: placementOn(edge),
      style: { ...defaultStyle('track', '#0072b2'), size },
      visible: true,
    })
    store.update(id, { status: 'ready' })
  }
  return store
}

async function frame(): Promise<void> {
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
}

/** A map `SIDE` pixels square as the browser measured it, with a track on each of `edges`. */
async function mapWith(edges: readonly LaneEdge[], turned = false): Promise<MatrixPanel> {
  const panel = new MatrixPanel({
    binsize: 1000,
    ...(turned ? { turn: { on: true, onChange: () => {}, onAvailable: () => {} } } : {}),
    annotations: {
      store: tracksOn(edges),
      manual: new ManualStore(`side-tail-marks-${Math.random()}`),
      client: {
        request: () => new Promise(() => {}),
        cancellable: () => ({ promise: new Promise(() => {}), cancel: () => {} }),
        drop: () => {},
      } as never,
      groups: new GroupSettings(`side-tail-groups-${Math.random()}`),
      contigLength: () => undefined,
    },
  })
  built.push(panel)
  document.body.append(panel.el)
  const canvas = panel.el.querySelector<HTMLCanvasElement>('.heatmap-canvas')
  if (canvas === null) throw new Error('the panel has no map canvas')
  Object.defineProperty(canvas, 'clientWidth', { configurable: true, get: () => SIDE })
  Object.defineProperty(canvas, 'clientHeight', { configurable: true, get: () => SIDE })
  panel.setData(block(64), 'IV')
  panel.remeasure()
  await frame()
  await frame()
  return panel
}

/** What the stylesheet was told to pad one edge of a map's grid by. */
function padOf(panel: MatrixPanel, edge: LaneEdge): number {
  const grid = panel.el.querySelector<HTMLElement>('.panel-grid')
  return Number.parseFloat(grid?.style.getPropertyValue(`--lane-pad-${edge}`) ?? '') || 0
}

/** How far a stack's canvas runs on past the map's foot: its height less the map's. */
function tailOf(panel: MatrixPanel, edge: 'left' | 'right'): number {
  const canvas = panel.el.querySelector<HTMLCanvasElement>(`.lane-${edge}`)
  if (canvas === null || canvas.classList.contains('hidden')) return 0
  return Number.parseFloat(canvas.style.height) - SIDE
}

/** The deck's own arithmetic (`PanelDeck.align`): the deepest each edge takes, handed to every map. */
function align(panels: readonly MatrixPanel[]): void {
  const floor = deepestStacks(
    panels.map((panel) => ({
      top: panel.laneExtent('top'),
      right: panel.laneExtent('right'),
      bottom: panel.laneExtent('bottom'),
      left: panel.laneExtent('left'),
    })),
  )
  for (const panel of panels) panel.setLaneFloor(floor)
}

describe('a map with a stack beside it, in a deck', () => {
  it('reports the tail its stacks run on into under it, and nothing it does not have', async () => {
    const lead = await mapWith(['left'])
    const tail = tailOf(lead, 'left')
    // The handles' room under the data, less what the map leaves there itself.
    expect(tail).toBeGreaterThan(0)
    expect(tail).toBeLessThanOrEqual(GRIP_ROOM)
    expect(lead.laneExtent('bottom')).toBeCloseTo(tail, 6)
    // A map with nothing beside it has no tail to report.
    const plain = await mapWith([])
    expect(plain.laneExtent('bottom')).toBe(0)
    // And a stack under the map adds its own room to the tail, not instead of it.
    const both = await mapWith(['left', 'bottom'])
    const under = await mapWith(['bottom'])
    expect(both.laneExtent('bottom')).toBeCloseTo(under.laneExtent('bottom') + tailOf(both, 'left'), 6)
  })

  it('stands on the foot every other map of the deck stands on', async () => {
    // The reported case: genes down the first map's left edge, ATAC above it,
    // and a map beside it with no track at all.
    const lead = await mapWith(['top', 'left'])
    const companion = await mapWith([])
    align([lead, companion])
    // Under the map's top edge the first map's picture runs on by its stack's
    // tail, which the deck now has the map beside it pad out: two pictures
    // standing on their feet start at one height. It padded nothing, and the
    // map beside stood the tail lower.
    const tail = tailOf(lead, 'left')
    expect(tail).toBeGreaterThan(0)
    expect(padOf(lead, 'bottom')).toBe(0)
    expect(padOf(companion, 'bottom')).toBeCloseTo(tail, 6)
    // And above it and beside it, as before: the companion holds the strip's
    // room and the genes', and the first map pads nothing.
    expect(padOf(companion, 'top')).toBeCloseTo(lead.laneExtent('top'), 6)
    expect(padOf(companion, 'left')).toBeCloseTo(lead.laneExtent('left'), 6)
    for (const edge of LANE_EDGES) expect(padOf(lead, edge)).toBe(0)
  })

  it('holds no tail turned, where the stacks beside the map are folded above and below the band', async () => {
    const lead = await mapWith(['left'], true)
    expect(lead.el.querySelector('.lane-left')?.classList.contains('hidden')).toBe(true)
    expect(lead.laneExtent('top')).toBeGreaterThan(0)
    expect(lead.laneExtent('bottom')).toBe(0)
  })
})
