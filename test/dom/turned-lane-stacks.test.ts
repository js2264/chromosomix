// @vitest-environment jsdom
/**
 * The tracks of a turned map (§17.4): a stack above the band and one below it.
 *
 * A turned map has one genomic axis, along its bottom, and up its side is a
 * distance — so a track cannot be drawn beside it. Every track used to fall into
 * the one stack under the band, whatever edge it was put on, and no track could
 * be drawn above it at all: one dropped *above the map* went under it with the
 * rest, and the two rectangles down the band's sides offered places the picture
 * does not have. Now the stack above the band draws the square's top and left
 * edges, the one below it the bottom and the right, and a lane is moved between
 * the two by its grip as on a square map — off both of the square's edges its
 * stack drew, onto the one the rectangle names.
 *
 * The turn is a presentation: the placement is the square map's, and nothing
 * here rewrites it until a hand moves a lane.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { parseBed } from '@/annotations/parse'
import { LEAD_MAP, laneOf } from '@/annotations/placement'
import { AnnotationStore } from '@/annotations/store'
import { LANE_EDGES, defaultStyle, placementOn, type LaneEdge, type Placement } from '@/annotations/types'
import { LocusAxis } from '@/render/locus'
import type { RotatedBlock } from '@/render/rotate'
import { Scale } from '@/render/scale'
import { AnnotationLanes, type LaneGeometry } from '@/ui/AnnotationLanes'
import { carried, endCarry, type LaneCarry } from '@/ui/laneCarry'
import { LaneGestures } from '@/ui/LaneGestures'
import { setUpDom, type DomTeardown } from '../support/dom'

const LENGTH = 400_000

let teardown: DomTeardown

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  window.sessionStorage.clear()
})

afterEach(() => {
  endCarry()
  teardown()
  window.sessionStorage.clear()
})

function axis(): LocusAxis {
  return new LocusAxis([{ contig: 'IV', unitStart: 0, unitEnd: LENGTH, bpStart: 0, bpPerUnit: 1, contigLength: LENGTH }])
}

/** The axes of a square map, or of the same map turned: no row axis, and the turn. */
function axesOf(turned: boolean) {
  return turned
    ? { rows: null, cols: axis(), turn: { maxSeparation: 200, direction: 'up' as const, binsize: 1000, nrows: 200 } }
    : { rows: axis(), cols: axis() }
}

/** A peak lane for each placement named, in that order, every one 30 px thick. */
function tracks(placements: Record<string, Partial<Placement>>): AnnotationStore {
  const store = new AnnotationStore(`turned-stacks-${Math.random()}.cool`, { persist: false })
  for (const [id, placement] of Object.entries(placements)) {
    store.begin({
      card: 'linear',
      kind: 'segments',
      id,
      label: id,
      source: { kind: 'local', name: `${id}.bed`, file: new File([], `${id}.bed`) },
      placement: { top: false, right: false, bottom: false, left: false, ...placement },
      style: { ...defaultStyle('segments', '#0072b2'), size: 30 },
      visible: true,
    })
    store.update(id, { status: 'ready', payload: { kind: 'features', data: parseBed('IV\t100000\t120000\tp\n', `${id}.bed`) } })
  }
  return store
}

/** A 400-pixel map with a six-pixel margin, nothing pointed at. */
function geometry(): LaneGeometry {
  return {
    plot: { x: 6, y: 6, width: 400, height: 400 },
    data: { x: 6, y: 6, width: 400, height: 400 },
    colScale: new Scale([0, LENGTH], 400),
    rowScale: new Scale([0, LENGTH], 400),
    cssWidth: 412,
    cssHeight: 412,
    hover: null,
    anchors: null,
    crosshair: false,
    echo: null,
    echoAnchors: null,
    laneEcho: null,
    guide: null,
    border: null,
    handles: true,
    grip: null,
    pill: null,
    scaling: null,
    palette: { guide: '#333', halo: '#fff', crosshair: '#f00' },
  }
}

const ids = (lanes: AnnotationLanes, edge: LaneEdge): string[] => lanes.stackedOn(edge).map((entry) => entry.id)

function lanesOf(store: AnnotationStore, turned: boolean): AnnotationLanes {
  const lanes = new AnnotationLanes({ store, onChange: () => {} })
  lanes.setAxes(axesOf(turned))
  return lanes
}

describe('the stacks of a turned map', () => {
  const placed = {
    above: { top: true },
    left: { left: true },
    below: { bottom: true },
    right: { right: true },
    both: { top: true, left: true },
    across: { top: true, bottom: true },
  }

  it('draw the square’s top and left above the band, its bottom and right below it, in the list’s order', () => {
    const lanes = lanesOf(tracks(placed), true)
    expect(ids(lanes, 'top')).toEqual(['above', 'left', 'both', 'across'])
    expect(ids(lanes, 'bottom')).toEqual(['below', 'right', 'across'])
  })

  it('draw nothing beside the band, where up the side is a distance and not a place', () => {
    const lanes = lanesOf(tracks(placed), true)
    expect(ids(lanes, 'left')).toEqual([])
    expect(ids(lanes, 'right')).toEqual([])
    expect(lanes.thicknessOf('left')).toBe(0)
    expect(lanes.thicknessOf('right')).toBe(0)
    // Two stacks with room of their own, the one above the band as the one below.
    expect(lanes.thicknessOf('top')).toBeGreaterThan(4 * 30)
    expect(lanes.thicknessOf('bottom')).toBeGreaterThan(3 * 30)
  })

  it('draw a track put on two edges of one side once, and one put on both sides on both', () => {
    const lanes = lanesOf(tracks(placed), true)
    const top = ids(lanes, 'top')
    expect(top.filter((id) => id === 'both')).toHaveLength(1)
    expect(ids(lanes, 'bottom')).toContain('across')
  })

  it('edit nothing: the square map draws every track where it was put', () => {
    const store = tracks(placed)
    const lanes = lanesOf(store, true)
    lanes.setAxes(axesOf(false))
    expect(ids(lanes, 'top')).toEqual(['above', 'both', 'across'])
    expect(ids(lanes, 'left')).toEqual(['left', 'both'])
    expect(ids(lanes, 'bottom')).toEqual(['below', 'across'])
    expect(ids(lanes, 'right')).toEqual(['right'])
    for (const [id, placement] of Object.entries(placed)) {
      for (const edge of LANE_EDGES) {
        expect(store.byId(id)?.placement[edge] ?? false).toBe((placement as Partial<Placement>)[edge] ?? false)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Moving a lane by its grip, and the rectangles it is offered
// ---------------------------------------------------------------------------

/** Give an element the box a browser would have measured for it, and a pointer it can capture. */
function boxAt(node: HTMLElement, left: number, top: number, width: number, height: number): void {
  Object.defineProperty(node, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }),
  })
  Object.assign(node, { setPointerCapture: () => {}, releasePointerCapture: () => {}, hasPointerCapture: () => false })
}

const point = (node: HTMLElement, type: string, clientX: number, clientY: number): void => {
  node.dispatchEvent(new MouseEvent(type, { button: 0, clientX, clientY, bubbles: true, cancelable: true }))
}

/**
 * Where the four rectangles are on the page: inside a map drawn from 0 to 412
 * across and 500 to 912 down, under the stack above it. Each in the middle of
 * its side, as the stylesheet puts them.
 */
const ZONES: Record<LaneEdge, [number, number, number, number]> = {
  top: [50, 500, 312, 30],
  bottom: [50, 882, 312, 30],
  left: [0, 550, 30, 312],
  right: [382, 550, 30, 312],
}

/** A point inside each rectangle. */
const INSIDE: Record<LaneEdge, [number, number]> = {
  top: [200, 515],
  bottom: [200, 897],
  left: [15, 700],
  right: [397, 700],
}

/** One map's lanes and their gestures, square or turned, with its four rectangles laid out. */
function driven(store: AnnotationStore, turned: boolean) {
  const lanes = lanesOf(store, turned)
  const grid = document.createElement('div')
  document.body.append(grid)
  const gestures = new LaneGestures({
    lanes,
    store,
    mapId: LEAD_MAP,
    heatmap: {
      plotRect: geometry().plot,
      scaleX: geometry().colScale,
      scaleY: geometry().rowScale,
      panBy: () => {},
      showBandPreview: () => {},
      clearBandPreview: () => {},
    } as never,
    options: {} as never,
    readout: { hide: () => {}, lane: () => {} } as never,
    grid: () => grid,
    editor: () => null,
    isPicking: () => false,
    laneGeometry: geometry,
    // Only whether there is one is read by what is under test.
    turned: () => (turned ? ({} as RotatedBlock) : null),
    locusAxes: () => axesOf(turned),
    schedule: () => {},
    bandDragged: () => {},
  })
  const zones = {} as Record<LaneEdge, HTMLElement>
  for (const edge of LANE_EDGES) {
    zones[edge] = gestures.edgeZone(edge)
    grid.append(zones[edge])
    boxAt(zones[edge], ...ZONES[edge])
  }
  lanes.draw(geometry())
  return { lanes, gestures, zones }
}

/**
 * A lane taken by its grip on `edge` and let go at a point of the page: the
 * stack's canvas laid out across the top of the page, the grip found where
 * the hand would find it.
 */
function carryBy(
  map: ReturnType<typeof driven>,
  edge: LaneEdge,
  id: string,
  to: [number, number],
  before?: () => void,
): void {
  const { lanes, gestures } = map
  const canvas = lanes.canvasFor(edge)
  const thickness = lanes.thicknessOf(edge)
  const horizontal = edge === 'top' || edge === 'bottom'
  boxAt(canvas, 0, 0, horizontal ? 412 : thickness, horizontal ? thickness : 412)
  gestures.watchLane(edge, canvas)
  const grip = gripOf(lanes, edge, id)
  point(canvas, 'pointerdown', grip[0], grip[1])
  before?.()
  point(canvas, 'pointermove', to[0], to[1])
  point(canvas, 'pointerup', to[0], to[1])
}

/** A point on a lane's grip, searched for as a hand would find it. */
function gripOf(lanes: AnnotationLanes, edge: LaneEdge, id: string): [number, number] {
  const thickness = lanes.thicknessOf(edge)
  const horizontal = edge === 'top' || edge === 'bottom'
  for (let along = 0; along < 412; along += 1) {
    for (let across = 0; across < thickness; across += 1) {
      const [x, y] = horizontal ? [along, across] : [across, along]
      if (lanes.gripAt(edge, x, y, geometry())?.entry.id === id) return [x, y]
    }
  }
  throw new Error(`no grip for ${id} on ${edge}`)
}

const placementOf = (store: AnnotationStore, id: string): Placement | undefined =>
  laneOf(store.placements, id, LEAD_MAP)?.placement ?? store.byId(id)?.placement

describe('a lane moved by its grip on a turned map', () => {
  it('goes below the band off both edges of the square drawn above it', () => {
    // On the square's left, and on its top as well: one lane above the band.
    const store = tracks({ left: { left: true }, both: { top: true, left: true } })
    const map = driven(store, true)
    carryBy(map, 'top', 'left', INSIDE.bottom)
    expect(placementOf(store, 'left')).toEqual(placementOn('bottom'))
    carryBy(map, 'top', 'both', INSIDE.bottom)
    expect(placementOf(store, 'both')).toEqual(placementOn('bottom'))
    expect(ids(map.lanes, 'top')).toEqual([])
    expect(ids(map.lanes, 'bottom')).toEqual(['left', 'both'])
  })

  it('goes above the band off the square’s right as well as its bottom, onto its top', () => {
    const store = tracks({ right: { right: true } })
    const map = driven(store, true)
    carryBy(map, 'bottom', 'right', INSIDE.top)
    expect(placementOf(store, 'right')).toEqual(placementOn('top'))
    expect(ids(map.lanes, 'top')).toEqual(['right'])
  })

  it('is carried off every edge its stack drew, for the places off this map', () => {
    const store = tracks({ left: { left: true } })
    const map = driven(store, true)
    let held: LaneCarry | null = null
    carryBy(map, 'top', 'left', [2000, 2000], () => {
      held = carried()
    })
    expect(held).toEqual({ ids: ['left'], from: LEAD_MAP, edge: 'top', edges: ['top', 'left'] })
  })

  it('is offered no rectangle down either side of the band, and lands on neither', () => {
    const store = tracks({ above: { top: true } })
    const map = driven(store, true)
    carryBy(map, 'top', 'above', INSIDE.left, () => {
      // The one rectangle a lane above the band can go to: the stack below it.
      expect(map.zones.bottom.classList.contains('away')).toBe(false)
      expect(map.zones.top.classList.contains('away')).toBe(true)
    })
    expect(map.zones.left.classList.contains('over')).toBe(false)
    expect(placementOf(store, 'above')).toEqual(placementOn('top'))
    carryBy(map, 'top', 'above', INSIDE.right)
    expect(placementOf(store, 'above')).toEqual(placementOn('top'))
  })

  it('lands on the sides of a square map, laid out the same way', () => {
    // So that the two above are about the turn, and not about where the
    // rectangles were put.
    const store = tracks({ above: { top: true } })
    const map = driven(store, false)
    carryBy(map, 'top', 'above', INSIDE.left)
    expect(placementOf(store, 'above')).toEqual(placementOn('left'))
  })
})

describe('a turned map, as a place for a lane carried off another', () => {
  it('answers above and below its band, and not down either side of it', () => {
    const store = tracks({ other: { bottom: true } })
    const { gestures } = driven(store, true)
    const carry: LaneCarry = { ids: ['other'], from: 'p1', edge: 'bottom' }
    expect(gestures.laneSurface.landingAt(...INSIDE.left, carry)).toBeNull()
    expect(gestures.laneSurface.landingAt(...INSIDE.right, carry)).toBeNull()
    expect(gestures.laneSurface.landingAt(...INSIDE.top, carry)).not.toBeNull()
    expect(gestures.laneSurface.landingAt(...INSIDE.bottom, carry)).not.toBeNull()
    // And a square one down both.
    const square = driven(tracks({ other: { bottom: true } }), false)
    expect(square.gestures.laneSurface.landingAt(...INSIDE.left, carry)).not.toBeNull()
  })

  it('takes a lane carried off the stack above another turned band off both edges it stood for there', () => {
    const store = tracks({ track: { left: true, bottom: true } })
    store.placeAt('track', 'p1', { left: true, bottom: true })
    const { gestures } = driven(store, true)
    const carry: LaneCarry = { ids: ['track'], from: 'p1', edge: 'top', edges: ['top', 'left'] }
    gestures.laneSurface.landingAt(...INSIDE.top, carry)?.take(carry)
    // Still below the band it came from, and above this one.
    expect(laneOf(store.placements, 'track', 'p1')?.placement).toEqual(placementOn('bottom'))
    expect(placementOf(store, 'track')).toEqual({ ...placementOn('bottom'), left: true, top: true })
  })
})
