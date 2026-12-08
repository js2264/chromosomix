// @vitest-environment jsdom
/**
 * The pill on a lane's resize border (§8.8) — its lower edge, or its right one
 * beside the map — the mark that says a track can be made taller before the
 * pointer has found the few pixels of border that do it.
 *
 * Beside a map and in the 1D browser alike, it is drawn on the lane under the
 * pointer and nowhere else, under the pointer along that lane, faint while the
 * hand is anywhere on the track and in the rule's blue once it is on the border
 * — and it goes along the border with the hand for as long as the hand drags
 * it. That last part is the one a pointer gesture made easy to lose: the press
 * is taken as a pointer drag, so the `mousemove` the hover is read from beside
 * a map stops arriving, and the pill stayed where the press had been.
 *
 * The canvas is a recording one: every rounded bar it fills, with the colour
 * and the strength it was filled in. The pill is told from the other bars a
 * stack draws by its size, which nothing else on these canvases has.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { GroupSettings } from '@/annotations/groups'
import { ManualStore } from '@/annotations/manual'
import { parseBed } from '@/annotations/parse'
import { LEAD_MAP } from '@/annotations/placement'
import { AnnotationStore } from '@/annotations/store'
import { defaultStyle, placementOn, type LaneEdge } from '@/annotations/types'
import { AnnotationClient } from '@/annotations/worker/client'
import { assemblyOf } from '@/genome/assembly'
import { SequenceSelection } from '@/genome/selection'
import { CROSSHAIR_COLOR } from '@/render/heatmap'
import { BORDER_PILL_ACROSS, BORDER_PILL_ALONG, type LaneFrame } from '@/render/lane'
import { LocusAxis } from '@/render/locus'
import { Scale } from '@/render/scale'
import { AnnotationLanes, type LaneGeometry } from '@/ui/AnnotationLanes'
import { BrowserView } from '@/ui/BrowserView'
import { LaneGestures } from '@/ui/LaneGestures'
import { setUpDom, silentContext, type DomTeardown } from '../support/dom'

const LENGTH = 400_000

/** A rounded bar a canvas filled, and how. */
interface Bar {
  canvas: HTMLCanvasElement
  x: number
  y: number
  width: number
  height: number
  colour: string
  alpha: number
}

let teardown: DomTeardown
let bars: Bar[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  window.sessionStorage.clear()
  bars = []
  // On top of the stub, and put back with it by the teardown.
  const prototype = window.HTMLCanvasElement.prototype as unknown as { getContext: unknown }
  prototype.getContext = function (this: HTMLCanvasElement) {
    const ctx = silentContext(this) as unknown as Record<string, unknown>
    let path: [number, number, number, number] | null = null
    ctx['beginPath'] = () => {
      path = null
    }
    ctx['roundRect'] = (x: number, y: number, width: number, height: number) => {
      path = [x, y, width, height]
    }
    ctx['fill'] = () => {
      if (path === null) return
      const [x, y, width, height] = path
      const alpha = ctx['globalAlpha']
      bars.push({ canvas: this, x, y, width, height, colour: String(ctx['fillStyle']), alpha: typeof alpha === 'number' ? alpha : 1 })
    }
    return ctx
  }
})

afterEach(() => {
  teardown()
  window.sessionStorage.clear()
})

/** The pills a canvas was given: the bars of exactly the pill's size, either way round. */
function pillsOn(canvas: HTMLCanvasElement): Bar[] {
  return bars.filter(
    (bar) =>
      bar.canvas === canvas &&
      ((bar.width === BORDER_PILL_ALONG && bar.height === BORDER_PILL_ACROSS) ||
        (bar.width === BORDER_PILL_ACROSS && bar.height === BORDER_PILL_ALONG)),
  )
}

/** Give an element the box a browser would have measured for it, and a pointer it can capture. */
function boxAt(node: HTMLElement, width: number, height: number): void {
  Object.defineProperty(node, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0 }),
  })
  Object.assign(node, { setPointerCapture: () => {}, releasePointerCapture: () => {}, hasPointerCapture: () => false })
}

const point = (node: HTMLElement, type: string, clientX: number, clientY: number): void => {
  node.dispatchEvent(new MouseEvent(type, { button: 0, clientX, clientY, bubbles: true, cancelable: true }))
}

// ---------------------------------------------------------------------------
// Beside a map
// ---------------------------------------------------------------------------

function axis(): LocusAxis {
  return new LocusAxis([{ contig: 'IV', unitStart: 0, unitEnd: LENGTH, bpStart: 0, bpPerUnit: 1, contigLength: LENGTH }])
}

/** Two peak lanes on `edge`, `a` nearest the map and `b` outside it. */
function stack(edge: LaneEdge): { lanes: AnnotationLanes; store: AnnotationStore } {
  const store = new AnnotationStore(`pill-${Math.random()}.cool`, { persist: false })
  for (const id of ['a', 'b']) {
    store.begin({
      card: 'linear',
      kind: 'segments',
      id,
      label: id,
      source: { kind: 'local', name: `${id}.bed`, file: new File([], `${id}.bed`) },
      placement: { top: edge === 'top', right: edge === 'right', bottom: edge === 'bottom', left: edge === 'left' },
      style: { ...defaultStyle('segments', '#0072b2'), size: 30 },
      visible: true,
    })
    store.update(id, { status: 'ready', payload: { kind: 'features', data: parseBed('IV\t100000\t120000\tp\n', `${id}.bed`) } })
  }
  const lanes = new AnnotationLanes({ store, onChange: () => {}, corners: true })
  lanes.setAxes({ rows: axis(), cols: axis() })
  return { lanes, store }
}

/** A 400-pixel map with a six-pixel margin, nothing pointed at. */
function geometry(over: Partial<LaneGeometry> = {}): LaneGeometry {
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
    ...over,
  }
}

/**
 * Where a lane's resize border is, in its stack's canvas: its lower edge, or
 * its right one down a side of the map — the larger of its two edges' canvas
 * coordinates, on every edge.
 */
function borderOf(lanes: AnnotationLanes, edge: LaneEdge, id: string): number {
  const frame = lanes.frameFor(edge, id, geometry()) as LaneFrame
  const outward = edge === 'top' || edge === 'left' ? -1 : 1
  return Math.max(frame.acrossFrom, frame.acrossFrom + outward * frame.thickness)
}

describe('the pill on a lane beside a map', () => {
  it('is drawn on the lane under the pointer alone, under the pointer along it', () => {
    const { lanes } = stack('bottom')
    lanes.draw(geometry({ grip: 'a', pill: { id: 'a', along: 150 } }))
    const pills = pillsOn(lanes.canvasFor('bottom'))
    expect(pills).toHaveLength(1)
    const [pill] = pills
    // Along the lane, centred on the pointer, on the lane's own lower edge.
    expect(pill.width).toBe(BORDER_PILL_ALONG)
    expect(pill.x + pill.width / 2).toBe(150)
    expect(pill.y).toBe(borderOf(lanes, 'bottom', 'a'))
    // Faint: the pointer is on the track, not yet on its border.
    expect(pill.colour).toBe('#333')
    expect(pill.alpha).toBeLessThan(1)
  })

  it('turns the rule’s blue at full strength once the pointer is on the border', () => {
    const { lanes } = stack('bottom')
    lanes.draw(geometry({ grip: 'a', border: 'a', pill: { id: 'a', along: 150 } }))
    const [pill] = pillsOn(lanes.canvasFor('bottom'))
    expect(pill.colour).toBe('#f00')
    expect(pill.alpha).toBe(1)
  })

  it('is not drawn with nothing pointed at, nor in a figure', () => {
    const { lanes } = stack('bottom')
    lanes.draw(geometry())
    expect(pillsOn(lanes.canvasFor('bottom'))).toHaveLength(0)
  })

  it('stays inside the canvas on the last lane of a stack, and on the data', () => {
    const { lanes } = stack('bottom')
    lanes.draw(geometry({ grip: 'b', pill: { id: 'b', along: 2000 } }))
    const [pill] = pillsOn(lanes.canvasFor('bottom'))
    expect(pill.y + pill.height).toBe(lanes.thicknessOf('bottom'))
    expect(pill.x + pill.width).toBeLessThanOrEqual(406)
  })

  it('stands along a lane beside the map, level with the pointer', () => {
    const { lanes } = stack('right')
    lanes.draw(geometry({ grip: 'a', pill: { id: 'a', along: 222 } }))
    const [pill] = pillsOn(lanes.canvasFor('right'))
    expect(pill.height).toBe(BORDER_PILL_ALONG)
    expect(pill.y + pill.height / 2).toBe(222)
    expect(pill.x).toBe(borderOf(lanes, 'right', 'a'))
  })

  // Above the map the border is the lane's lower edge, the one against the map,
  // as it is under the map: a track is made taller one way wherever it stands.
  it('sits on the lower edge of a lane above the map', () => {
    const { lanes } = stack('top')
    lanes.draw(geometry({ grip: 'b', pill: { id: 'b', along: 150 } }))
    const [pill] = pillsOn(lanes.canvasFor('top'))
    const frame = lanes.frameFor('top', 'b', geometry()) as LaneFrame
    // `b` is the outer lane: its lower edge is its near one, against `a`.
    expect(borderOf(lanes, 'top', 'b')).toBe(frame.acrossFrom)
    expect(pill.y).toBe(frame.acrossFrom)
    expect(pill.x + pill.width / 2).toBe(150)
  })

  it('stays inside the canvas on the lane against the map above it, whose lower edge is the canvas’s', () => {
    const { lanes } = stack('top')
    lanes.draw(geometry({ grip: 'a', pill: { id: 'a', along: 150 } }))
    const [pill] = pillsOn(lanes.canvasFor('top'))
    expect(borderOf(lanes, 'top', 'a')).toBe(lanes.thicknessOf('top'))
    expect(pill.y + pill.height).toBe(lanes.thicknessOf('top'))
  })

  it('stands on the right edge of a lane left of the map, the edge against it', () => {
    const { lanes } = stack('left')
    lanes.draw(geometry({ grip: 'b', pill: { id: 'b', along: 222 } }))
    const [pill] = pillsOn(lanes.canvasFor('left'))
    const frame = lanes.frameFor('left', 'b', geometry()) as LaneFrame
    expect(pill.height).toBe(BORDER_PILL_ALONG)
    expect(pill.x).toBe(frame.acrossFrom)
    expect(pill.y + pill.height / 2).toBe(222)
  })
})

describe('the pill, as the hand moves over a stack beside a map', () => {
  function driven(edge: LaneEdge) {
    const { lanes, store } = stack(edge)
    let gestures: LaneGestures | null = null
    /** Whether the card beside the pointer is up, as the gestures leave it. */
    const readout = { up: false }
    // What the panel hands its stacks, read off the gestures as it does.
    const live = (): LaneGeometry =>
      geometry({
        guide: gestures?.laneHover ?? null,
        border: gestures?.laneBorder ?? null,
        grip: gestures?.laneHandle ?? null,
        pill: gestures?.lanePill ?? null,
        scaling: gestures?.laneScaling ?? null,
      })
    gestures = new LaneGestures({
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
      readout: {
        hide: () => {
          readout.up = false
        },
        lane: () => {
          readout.up = true
        },
      } as never,
      grid: () => document.createElement('div'),
      editor: () => null,
      isPicking: () => false,
      laneGeometry: live,
      turned: () => null,
      locusAxes: () => ({ rows: axis(), cols: axis() }),
      schedule: () => {},
      bandDragged: () => {},
    })
    lanes.draw(live())
    const canvas = lanes.canvasFor(edge)
    boxAt(canvas, 412, lanes.thicknessOf(edge))
    gestures.watchLane(edge, canvas)
    return { lanes, store, gestures, canvas, live, readout }
  }

  /** A hover, as a browser reports one: both events, at one point. */
  const hover = (canvas: HTMLCanvasElement, x: number, y: number): void => {
    point(canvas, 'mousemove', x, y)
    point(canvas, 'pointermove', x, y)
  }

  it('comes with the pointer onto a track, and goes with it', () => {
    const { gestures, canvas, lanes } = driven('bottom')
    const frame = lanes.frameFor('bottom', 'a', geometry()) as LaneFrame
    hover(canvas, 150, frame.acrossFrom + frame.thickness / 2)
    expect(gestures.lanePill).toEqual({ id: 'a', along: 150 })
    hover(canvas, 300, frame.acrossFrom + frame.thickness / 2)
    expect(gestures.lanePill).toEqual({ id: 'a', along: 300 })
    point(canvas, 'mouseleave', 300, 0)
    expect(gestures.lanePill).toBeNull()
  })

  it('follows the hand along the border it drags, where no mousemove arrives', () => {
    const { gestures, canvas, lanes, store, live } = driven('bottom')
    const border = borderOf(lanes, 'bottom', 'a')
    hover(canvas, 200, border - 1)
    expect(gestures.laneBorder).toBe('a')
    point(canvas, 'pointerdown', 200, border - 1)
    // A pointer drag: the browser sends no `mousemove` until the button is up.
    point(canvas, 'pointermove', 260, border + 9)
    expect(store.byId('a')?.style.size).toBe(40)
    expect(gestures.lanePill).toEqual({ id: 'a', along: 260 })
    bars = []
    lanes.draw(live())
    const [pill] = pillsOn(canvas)
    expect(pill.x + pill.width / 2).toBe(260)
    expect(pill.colour).toBe('#f00')
    point(canvas, 'pointerup', 260, border + 9)
  })

  // A window too short for the map and its tracks draws the stacks above and
  // under it at a share of their heights (§7.2), and fits them again as a track
  // grows. The hand's travel is still the track's own height, which a track on
  // two edges has one of: read through the share, it made the track wider
  // beside the map, where nothing is drawn at a share, by more than the hand
  // moved.
  it('grows a track drawn at a share by the hand’s travel, the height it has whole', () => {
    const { canvas, lanes, store } = driven('bottom')
    lanes.setFit(0.5)
    const border = borderOf(lanes, 'bottom', 'a')
    hover(canvas, 200, border - 1)
    expect(lanes.laneAt('bottom', 200, border - 1)).toMatchObject({ onBorder: true })
    point(canvas, 'pointerdown', 200, border - 1)
    point(canvas, 'pointermove', 200, border + 9)
    expect(store.byId('a')?.style.size).toBe(30 + 10)
    // The stack fitted again to the taller track, at a smaller share.
    lanes.setFit(0.25)
    point(canvas, 'pointermove', 200, border + 19)
    expect(store.byId('a')?.style.size).toBe(30 + 20)
    point(canvas, 'pointerup', 200, border + 19)
  })

  it('takes the readout down while the border is held, where it would name the press', () => {
    const { canvas, lanes, readout } = driven('bottom')
    const border = borderOf(lanes, 'bottom', 'a')
    hover(canvas, 200, border - 1)
    expect(readout.up).toBe(true)
    point(canvas, 'pointerdown', 200, border - 1)
    expect(readout.up).toBe(false)
    point(canvas, 'pointermove', 260, border + 9)
    expect(readout.up).toBe(false)
    point(canvas, 'pointerup', 260, border + 9)
    // The next move after the button is up puts it back, where the hand is.
    hover(canvas, 262, border + 9)
    expect(readout.up).toBe(true)
  })

  it('is not offered through a pan, and comes back when the hand lets go', () => {
    const { gestures, canvas, lanes } = driven('bottom')
    const frame = lanes.frameFor('bottom', 'a', geometry()) as LaneFrame
    const middle = frame.acrossFrom + frame.thickness / 2
    hover(canvas, 200, middle)
    point(canvas, 'pointerdown', 200, middle)
    // Still a press, a pixel off: the pill stays until the drag is a gesture.
    point(canvas, 'pointermove', 201, middle)
    expect(gestures.lanePill).toEqual({ id: 'a', along: 200 })
    point(canvas, 'pointermove', 260, middle)
    expect(gestures.lanePill).toBeNull()
    point(canvas, 'pointerup', 260, middle)
    hover(canvas, 262, middle)
    expect(gestures.lanePill).toEqual({ id: 'a', along: 262 })
  })

  // The border is the lower edge, or the right one, on every edge, and a drag
  // down or right makes the track taller: above the map and left of it too,
  // where it was the far edge, dragged up or left, and stayed where it was while
  // the lane grew the other way and the map moved off under the hand.
  for (const edge of ['top', 'left', 'bottom', 'right'] as const) {
    it(`makes a lane ${edge === 'top' ? 'above' : edge === 'bottom' ? 'under' : `on the ${edge} of`} the map taller by a drag down or right of its border`, () => {
      const { gestures, canvas, lanes, store } = driven(edge)
      const border = borderOf(lanes, edge, 'b')
      const at = (across: number): [number, number] => (edge === 'top' || edge === 'bottom' ? [200, across] : [across, 200])
      hover(canvas, ...at(border - 1))
      expect(gestures.laneBorder).toBe('b')
      point(canvas, 'pointerdown', ...at(border - 1))
      point(canvas, 'pointermove', ...at(border + 9))
      expect(store.byId('b')?.style.size).toBe(40)
      point(canvas, 'pointermove', ...at(border - 11))
      expect(store.byId('b')?.style.size).toBe(20)
      point(canvas, 'pointerup', ...at(border - 11))
      // The lane against the map kept its height: it was not the one in the hand.
      expect(store.byId('a')?.style.size).toBe(30)
    })
  }

  it('takes a press in the gap under a lane above the map as that lane’s border, not the lane below it', () => {
    const { lanes } = driven('top')
    const border = borderOf(lanes, 'top', 'b')
    // Two pixels under the border: in the gap, towards lane `a`.
    const hit = lanes.laneAt('top', 200, border + 2)
    expect(hit?.entry.id).toBe('b')
    expect(hit?.onBorder).toBe(true)
    // Well inside `a`, it is `a`'s body.
    const frame = lanes.frameFor('top', 'a', geometry()) as LaneFrame
    expect(lanes.laneAt('top', 200, frame.acrossFrom - frame.thickness / 2)).toMatchObject({ onBorder: false })
    expect(lanes.laneAt('top', 200, frame.acrossFrom - frame.thickness / 2)?.entry.id).toBe('a')
  })

  it('is not offered while a lane is carried by its handle', () => {
    const { gestures, canvas, lanes } = driven('bottom')
    // The handle, found as a hand finds it: in the margin before lane `a`.
    const frame = lanes.frameFor('bottom', 'a', geometry()) as LaneFrame
    let at: { x: number; y: number } | null = null
    for (let x = 0; x < frame.alongFrom && at === null; x += 1) {
      for (let y = frame.acrossFrom; y < frame.acrossFrom + frame.thickness && at === null; y += 1) {
        if (lanes.gripAt('bottom', x, y, geometry())?.entry.id === 'a') at = { x, y }
      }
    }
    if (at === null) throw new Error('no handle on lane a')
    hover(canvas, at.x, at.y)
    expect(gestures.lanePill?.id).toBe('a')
    point(canvas, 'pointerdown', at.x, at.y)
    expect(canvas.classList.contains('grabbing')).toBe(true)
    expect(gestures.lanePill).toBeNull()
    point(canvas, 'pointerup', at.x, at.y)
  })
})

// ---------------------------------------------------------------------------
// In the 1D browser
// ---------------------------------------------------------------------------

class SilentWorker {
  onmessage: unknown = null
  onerror: unknown = null
  postMessage(): void {}
  terminate(): void {}
}

interface Opened {
  draw(): void
  lanes: Array<{ frame: LaneFrame; entry: { id: string } }>
}

/** A 1D browser with two 40-pixel tracks; with `map`, as a deck's tracks cell draws one. */
function browser(map?: string): { view: BrowserView; opened: Opened; canvas: HTMLCanvasElement; store: AnnotationStore } {
  const key = `pill-browser-${Math.random()}.bw`
  const store = new AnnotationStore(key, { persist: false })
  for (const at of [0, 1]) {
    const entry = store.begin({
      card: 'linear',
      kind: 'track',
      label: `t${at}`,
      source: { kind: 'remote', url: `t${at}.bw`, name: `t${at}.bw` },
    })
    store.update(entry.id, { status: 'ready' })
    store.restyle(entry.id, { size: 40 })
    // A tracks cell draws what is placed on it, as a lane let go there is.
    if (map !== undefined) {
      store.placeAt(entry.id, map, placementOn('bottom'))
      store.unplaceFrom(entry.id, LEAD_MAP)
    }
  }
  const view = new BrowserView({
    assembly: assemblyOf({ uri: key, name: key, contigs: [{ name: 'I', length: 100_000 }], origin: 'sizes' }),
    store,
    client: new AnnotationClient(() => new SilentWorker() as unknown as Worker),
    selection: new SequenceSelection(),
    groups: new GroupSettings(key),
    manual: new ManualStore(key),
    onLocusChange: () => {},
    ...(map === undefined ? {} : { map }),
  })
  document.body.append(view.el, view.sideEl)
  const stage = view.el.querySelector<HTMLElement>('.browser-stage')
  if (stage === null) throw new Error('no stage')
  Object.defineProperty(stage, 'clientWidth', { configurable: true, get: () => 800 })
  const canvas = view.el.querySelector<HTMLCanvasElement>('.browser-canvas')
  if (canvas === null) throw new Error('no canvas')
  boxAt(canvas, 800, 400)
  const opened = view as unknown as Opened
  opened.draw()
  return { view, opened, canvas, store }
}

describe('the pill in the 1D browser', () => {
  it('is drawn on the lane under the pointer, under the pointer along it, and on its border in blue', () => {
    const { view, opened, canvas } = browser()
    const [first] = opened.lanes
    const floor = first.frame.acrossFrom + first.frame.thickness
    point(canvas, 'pointermove', 300, first.frame.acrossFrom + first.frame.thickness / 2)
    bars = []
    opened.draw()
    let pills = pillsOn(canvas)
    expect(pills).toHaveLength(1)
    expect(pills[0].x + pills[0].width / 2).toBe(300)
    expect(pills[0].y).toBe(floor)
    expect(pills[0].alpha).toBeLessThan(1)

    point(canvas, 'pointermove', 300, floor - 1)
    bars = []
    opened.draw()
    pills = pillsOn(canvas)
    expect(pills).toHaveLength(1)
    expect(pills[0].colour.toLowerCase()).toBe(CROSSHAIR_COLOR.toLowerCase())
    expect(pills[0].alpha).toBe(1)
    view.destroy()
  })

  it('goes along the border with the hand that drags it', () => {
    const { view, opened, canvas, store } = browser()
    const [first] = opened.lanes
    const floor = first.frame.acrossFrom + first.frame.thickness
    point(canvas, 'pointermove', 300, floor - 1)
    point(canvas, 'pointerdown', 300, floor - 1)
    point(canvas, 'pointermove', 360, floor + 10)
    point(canvas, 'pointermove', 480, floor + 20)
    expect(store.entries[0]?.style.size).toBeGreaterThan(40)
    bars = []
    opened.draw()
    const pills = pillsOn(canvas)
    expect(pills).toHaveLength(1)
    expect(pills[0].x + pills[0].width / 2).toBe(480)
    expect(pills[0].colour.toLowerCase()).toBe(CROSSHAIR_COLOR.toLowerCase())
    point(canvas, 'pointerup', 480, floor + 20)
    view.destroy()
  })

  it('is drawn the same in a deck’s tracks cell, and follows a drag there', () => {
    const { view, opened, canvas, store } = browser('cell-1')
    const [first] = opened.lanes
    const floor = first.frame.acrossFrom + first.frame.thickness
    point(canvas, 'pointermove', 250, first.frame.acrossFrom + first.frame.thickness / 2)
    bars = []
    opened.draw()
    expect(pillsOn(canvas).map((pill) => pill.x + pill.width / 2)).toEqual([250])
    point(canvas, 'pointermove', 250, floor - 1)
    point(canvas, 'pointerdown', 250, floor - 1)
    // The first move past the slack makes the press a resize; the next one sizes.
    point(canvas, 'pointermove', 290, floor + 8)
    point(canvas, 'pointermove', 330, floor + 15)
    expect(store.entries[0]?.style.size).toBeGreaterThan(40)
    bars = []
    opened.draw()
    const pills = pillsOn(canvas)
    expect(pills.map((pill) => pill.x + pill.width / 2)).toEqual([330])
    expect(pills[0].colour.toLowerCase()).toBe(CROSSHAIR_COLOR.toLowerCase())
    point(canvas, 'pointerup', 330, floor + 15)
    view.destroy()
  })

  it('is not drawn through a pan, which is the hand busy with something else', () => {
    const { view, opened, canvas } = browser()
    const [first] = opened.lanes
    const middle = first.frame.acrossFrom + first.frame.thickness / 2
    point(canvas, 'pointermove', 300, middle)
    point(canvas, 'pointerdown', 300, middle)
    point(canvas, 'pointermove', 380, middle)
    bars = []
    opened.draw()
    expect(pillsOn(canvas)).toHaveLength(0)
    point(canvas, 'pointerup', 380, middle)
    view.destroy()
  })
})
