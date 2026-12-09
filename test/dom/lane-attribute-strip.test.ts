// @vitest-environment jsdom
/**
 * The attribute strip beside a map (§8.24, §8.8): what each track is, before a
 * stack's data, in the corner its names stand in or would.
 *
 * Held to where it goes on each of the four sides — a column of cells to a
 * horizontal stack, a row of them across a vertical one, after the names and
 * before the handle or group bar they are clear of — to the room it takes: the
 * corner opens by the strip's width, or for the strip alone where the names
 * are written over the lanes, and the stack keeps a band past its last lane,
 * its outer end, for the columns' names, which are written there; to when it
 * is drawn at all: with the *attribute strip* on, whether the names stand in
 * the corners or over the lanes and whether the track text is on or off, a
 * drawn attribute held by a track of the stack, on a surface that mounts the
 * corners and reads attributes; to its switch on the map's Tracks card, beside
 * the name column's; and to the key a figure gains, every stack's columns
 * named once in the drawn order, a line each under the plot. The cells and the
 * names are measured off the paint the buttons over them are laid from
 * (`stripDrawnOn`), on a context that answers every call and draws nothing —
 * the strip's own drawing is held to its calls in `attribute-strip.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { attributeSettingsFor, type AttributeSettings } from '@/annotations/attributeSettings'
import { GroupSettings } from '@/annotations/groups'
import { ManualStore } from '@/annotations/manual'
import { cycleSort } from '@/annotations/attributeVerbs'
import type { Attributes } from '@/annotations/attributes'
import { parseBed } from '@/annotations/parse'
import { AnnotationStore } from '@/annotations/store'
import { defaultStyle, type LaneEdge } from '@/annotations/types'
import { GRIP_ROOM, GROUP_BAR } from '@/render/lane'
import { LocusAxis } from '@/render/locus'
import { Scale } from '@/render/scale'
import { AnnotationLanes, LANE_GAP, type LaneGeometry } from '@/ui/AnnotationLanes'
import { STRIP_CELL, STRIP_GAP, STRIP_RIGHT } from '@/ui/AttributeStrip'
import { resetExportPrefsForTests, setExportPref } from '@/ui/exportPrefs'
import { MatrixPanel } from '@/ui/MatrixPanel'
import { getPlotOptions, PLOT_OPTION_LABELS, setPlotOption, setPlotOptions } from '@/ui/plotOptions'
import { getTextScale, setTextScale } from '@/ui/textScale'
import type { MatrixResult } from '@/worker/protocol'
import { setUpDom, type DomTeardown } from '../support/dom'

const LENGTH = 400_000
/** The gap a corner's names keep from the handle or bar beside them, and from the strip. */
const CORNER_GAP = 4
/** The air at a corner's outer edge (`AnnotationLanes.ts`). */
const CORNER_PAD = 4
/** Between a stack's data and its group bars (`AnnotationLanes.ts`). */
const GROUP_GAP = 2
/**
 * Where a bottom lane's handle begins: the six-pixel margin less its room,
 * which is more than the margin — so at the canvas's own edge, as the names'
 * column has it.
 */
const HANDLE = Math.max(0, 6 - GRIP_ROOM)
/** Two columns drawn: assay, then kind. */
const WIDTH = 2 * STRIP_CELL + STRIP_GAP + STRIP_RIGHT
/**
 * The band past the last lane for the columns' names: six pixels out, the
 * longest name (`assay`, at the stub's seven pixels a character), the arrow's
 * room and a hair.
 */
const HEAD = 6 + 5 * 7 + 4 + 7 + 2

let teardown: DomTeardown
let scaleBefore = 1
let textBefore = true
let gutterBefore = false
let stripBefore = true
let made = 0

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  scaleBefore = getTextScale()
  textBefore = getPlotOptions().text
  gutterBefore = getPlotOptions().gutter
  stripBefore = getPlotOptions().strip
  setTextScale(1)
  // The names in the corners, for the strip to stand after: the measures
  // below are taken from where they end.
  setPlotOptions({ text: true, gutter: true, strip: true })
  sessionStorage.clear()
})

afterEach(() => {
  setTextScale(scaleBefore)
  setPlotOptions({ text: textBefore, gutter: gutterBefore, strip: stripBefore })
  teardown()
  sessionStorage.clear()
})

function axis(): LocusAxis {
  return new LocusAxis([
    { contig: 'IV', unitStart: 0, unitEnd: LENGTH, bpStart: 0, bpPerUnit: 1, contigLength: LENGTH },
  ])
}

/** A peak lane to open: its name, its edges, how thick, what it is. */
interface Spec {
  id: string
  edges: LaneEdge[]
  size?: number
  attributes?: Attributes
}

interface Made {
  lanes: AnnotationLanes
  store: AnnotationStore
  settings: AttributeSettings
  asked: () => number
}

/** Peak lanes on a store of their own, its settings drawing assay then kind; `attributes: false` reads none. */
function stack(specs: Spec[], options: { attributes?: boolean; corners?: boolean } = {}): Made {
  made += 1
  const store = new AnnotationStore(`strip-${made}.cool`, { persist: false })
  for (const spec of specs) {
    store.begin({
      card: 'linear',
      kind: 'segments',
      id: spec.id,
      label: spec.id,
      source: { kind: 'local', name: `${spec.id}.bed`, file: new File([], `${spec.id}.bed`) },
      placement: {
        top: spec.edges.includes('top'),
        right: spec.edges.includes('right'),
        bottom: spec.edges.includes('bottom'),
        left: spec.edges.includes('left'),
      },
      style: { ...defaultStyle('segments', '#0072b2'), size: spec.size ?? 24 },
      visible: true,
      ...(spec.attributes === undefined ? {} : { attributes: spec.attributes }),
    })
    store.update(spec.id, {
      status: 'ready',
      payload: { kind: 'features', data: parseBed('IV\t100000\t120000\tp1\n', `${spec.id}.bed`) },
    })
  }
  const settings = attributeSettingsFor(store.memoryKey)
  settings.setDrawn(['assay', 'kind'])
  let asked = 0
  const lanes = new AnnotationLanes({
    store,
    corners: options.corners ?? true,
    ...(options.attributes === false ? {} : { attributes: settings }),
    onChange: () => {
      asked += 1
    },
  })
  lanes.setAxes({ rows: axis(), cols: axis() })
  return { lanes, store, settings, asked: () => asked }
}

/** Two described peak lanes on `edge`, the first nearest the map. */
function twoOn(edge: LaneEdge, options: { attributes?: boolean; corners?: boolean } = {}): Made {
  return stack(
    [
      { id: 'ATAC peaks', edges: [edge], attributes: { assay: 'ATAC-seq', kind: 'peaks' } },
      { id: 'Pol II peaks', edges: [edge], attributes: { assay: 'ChIP-seq', kind: 'peaks' } },
    ],
    options,
  )
}

/** A 400-pixel map with a six-pixel margin all round, as the heatmap draws one with no labels. */
function geometry(handles = true): LaneGeometry {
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
    handles,
    grip: null,
    pill: null,
    scaling: null,
    palette: { guide: '#333', halo: '#fff', crosshair: '#f00' },
  }
}

/** Two frames: the first measures the names, the second lays the corner out for them. */
function settle(lanes: AnnotationLanes): void {
  lanes.draw(geometry())
  lanes.draw(geometry())
}

/** What the last paint drew of a stack's strip, or a failure saying there was none. */
function drawn(lanes: AnnotationLanes, edge: LaneEdge): NonNullable<ReturnType<AnnotationLanes['stripDrawnOn']>> {
  const strip = lanes.stripDrawnOn(edge)
  if (strip === null) throw new Error(`no strip on the ${edge} stack`)
  return strip
}

describe('when a stack draws a strip', () => {
  it('draws one beside a stack whose names stand in its corner', () => {
    const { lanes } = twoOn('bottom')
    settle(lanes)
    const strip = drawn(lanes, 'bottom')
    expect(strip.heads.map((head) => head.name)).toEqual(['assay', 'kind'])
    expect(strip.cells.map((cell) => `${cell.name}=${cell.value}`)).toEqual([
      'assay=ATAC-seq',
      'kind=peaks',
      'assay=ChIP-seq',
      'kind=peaks',
    ])
  })

  it('draws none with the attribute strip off, or no corners mounted', () => {
    setPlotOptions({ strip: false })
    const off = twoOn('bottom')
    settle(off.lanes)
    expect(off.lanes.stripDrawnOn('bottom')).toBeNull()
    expect(off.lanes.keyPlan()).toBeNull()
    setPlotOptions({ strip: true })
    const stage = twoOn('bottom', { corners: false })
    settle(stage.lanes)
    expect(stage.lanes.stripDrawnOn('bottom')).toBeNull()
  })

  it('draws one with the names over the tracks, and with the track text off', () => {
    setPlotOptions({ gutter: false })
    const over = twoOn('bottom')
    settle(over.lanes)
    expect(drawn(over.lanes, 'bottom').heads.map((head) => head.name)).toEqual(['assay', 'kind'])
    setPlotOptions({ gutter: true, text: false })
    const bare = twoOn('bottom')
    settle(bare.lanes)
    expect(drawn(bare.lanes, 'bottom').cells).toHaveLength(4)
  })

  it('draws none on a surface that reads no attributes, nor where no track of the stack holds one drawn', () => {
    const blind = twoOn('bottom', { attributes: false })
    settle(blind.lanes)
    expect(blind.lanes.stripDrawnOn('bottom')).toBeNull()
    expect(blind.lanes.keyPlan()).toBeNull()
    const undescribed = stack([
      { id: 'genes', edges: ['bottom'] },
      { id: 'ATAC', edges: ['right'], attributes: { assay: 'ATAC-seq' } },
    ])
    settle(undescribed.lanes)
    expect(undescribed.lanes.stripDrawnOn('bottom')).toBeNull()
    expect(drawn(undescribed.lanes, 'right').heads.map((head) => head.name)).toEqual(['assay'])
  })

  it('leaves a screen paint’s hit boxes to the screen: a figure records none', () => {
    const { lanes } = twoOn('bottom')
    lanes.draw(geometry(false))
    expect(lanes.stripDrawnOn('bottom')).toBeNull()
  })
})

describe('where it stands', () => {
  it('stands between a bottom stack’s names and its handle, a column of cells per attribute', () => {
    const { lanes } = twoOn('bottom')
    settle(lanes)
    const { cells } = drawn(lanes, 'bottom')
    const from = HANDLE - WIDTH
    const second = 24 + LANE_GAP
    // A cell per lane, down the lane, a pixel inside it: the first lane nearest the map.
    expect(cells.map((cell) => cell.box)).toEqual([
      [from, 1, STRIP_CELL, 22],
      [from + STRIP_CELL + STRIP_GAP, 1, STRIP_CELL, 22],
      [from, second + 1, STRIP_CELL, 22],
      [from + STRIP_CELL + STRIP_GAP, second + 1, STRIP_CELL, 22],
    ])
    // The names end before it, the corner's gap apart.
    const names = lanes.namesOn('bottom')
    expect(names).toHaveLength(2)
    for (const { hit } of names) expect(hit.box[0] + hit.box[2]).toBeLessThanOrEqual(from - CORNER_GAP + 0.5)
  })

  it('stands where it stood with the names over the lanes, alone in a corner opened for it', () => {
    setPlotOptions({ gutter: false })
    const { lanes } = twoOn('bottom')
    settle(lanes)
    const { cells } = drawn(lanes, 'bottom')
    expect(cells[0].box[0]).toBe(HANDLE - WIDTH)
    // The corner is the strip, the gap before it and the corner's own air.
    expect(lanes.cornerOf('bottom')).toBe(CORNER_PAD + CORNER_GAP + WIDTH - HANDLE)
    expect(cells[0].box[0] + lanes.cornerOf('bottom')).toBe(CORNER_PAD + CORNER_GAP)
    expect(lanes.labelCanvases.bottom.classList.contains('hidden')).toBe(false)
    // The names are on their lanes, after the data's start.
    const names = lanes.namesOn('bottom')
    expect(names).toHaveLength(2)
    for (const { hit } of names) expect(hit.box[0]).toBeGreaterThanOrEqual(6)
  })

  it('shuts a corner it alone held open the moment it is put away', () => {
    setPlotOptions({ gutter: false })
    const { lanes, asked } = twoOn('bottom')
    settle(lanes)
    expect(lanes.cornerOf('bottom')).toBeGreaterThan(0)
    setPlotOptions({ strip: false })
    expect(lanes.cornerOf('bottom')).toBe(0)
    const before = asked()
    settle(lanes)
    expect(lanes.labelCanvases.bottom.classList.contains('hidden')).toBe(true)
    expect(asked()).toBeGreaterThan(before)
  })

  it('opens the corner by the strip’s width, and keeps a band past the last lane for the names', () => {
    const plain = twoOn('bottom', { attributes: false })
    settle(plain.lanes)
    const { lanes } = twoOn('bottom')
    settle(lanes)
    expect(lanes.cornerOf('bottom') - plain.lanes.cornerOf('bottom')).toBe(WIDTH)
    expect(lanes.thicknessOf('bottom') - plain.lanes.thicknessOf('bottom')).toBe(HEAD)
    expect(lanes.labelCanvases.bottom.style.height).toBe(`${lanes.thicknessOf('bottom')}px`)
  })

  it('writes the columns’ names down past a bottom stack’s last lane, in the band it keeps', () => {
    const { lanes } = twoOn('bottom')
    settle(lanes)
    const { heads } = drawn(lanes, 'bottom')
    const total = lanes.thicknessOf('bottom')
    const end = total - HEAD
    for (const [at, head] of heads.entries()) {
      const [x, y, width, height] = head.box
      expect(x).toBe(HANDLE - WIDTH + at * (STRIP_CELL + STRIP_GAP))
      expect(width).toBe(STRIP_CELL)
      expect(y).toBe(end + 6)
      expect(y + height).toBeLessThanOrEqual(total)
    }
  })

  it('writes them up past a top stack’s outer end, the strip after the group bars beyond its data', () => {
    const { lanes } = twoOn('top')
    settle(lanes)
    const { cells, heads } = drawn(lanes, 'top')
    const from = 6 + 400 + GROUP_GAP + GROUP_BAR + STRIP_RIGHT
    expect(cells[0].box[0]).toBe(from)
    expect(cells[1].box[0]).toBe(from + STRIP_CELL + STRIP_GAP)
    // The lane nearest the map is the last one down the canvas.
    expect(cells[0].box[1]).toBeGreaterThan(cells[2].box[1])
    for (const head of heads) {
      expect(head.box[1]).toBeGreaterThanOrEqual(0)
      expect(head.box[1] + head.box[3]).toBe(HEAD - 6)
    }
  })

  it('lays a row of cells across a right stack, under its data and handle, the names to its right', () => {
    const { lanes } = twoOn('right')
    settle(lanes)
    const { cells, heads } = drawn(lanes, 'right')
    const from = 6 + 400 + GRIP_ROOM + STRIP_RIGHT
    expect(cells.map((cell) => [cell.box[1], cell.box[3]])).toEqual([
      [from, STRIP_CELL],
      [from + STRIP_CELL + STRIP_GAP, STRIP_CELL],
      [from, STRIP_CELL],
      [from + STRIP_CELL + STRIP_GAP, STRIP_CELL],
    ])
    expect(cells[0].box[0]).toBe(1)
    const end = lanes.thicknessOf('right') - HEAD
    expect(heads.map((head) => [head.box[0], head.box[1]])).toEqual([
      [end + 6, from],
      [end + 6, from + STRIP_CELL + STRIP_GAP],
    ])
  })

  it('lays a row across a left stack, over its group bars and data, the names to its left', () => {
    const { lanes } = twoOn('left')
    settle(lanes)
    const { cells, heads } = drawn(lanes, 'left')
    const from = 6 - GROUP_GAP - GROUP_BAR - WIDTH
    expect(cells[0].box[1]).toBe(from)
    expect(cells[1].box[1]).toBe(from + STRIP_CELL + STRIP_GAP)
    for (const head of heads) {
      expect(head.box[0]).toBeGreaterThanOrEqual(0)
      expect(head.box[0] + head.box[2]).toBe(HEAD - 6)
    }
  })

  it('takes the arrow of the sort into the name’s box on screen, within the band', () => {
    const { lanes, store, settings } = twoOn('bottom')
    settle(lanes)
    const before = drawn(lanes, 'bottom').heads[0].box[3]
    cycleSort(store, settings, 'assay')
    settle(lanes)
    const after = drawn(lanes, 'bottom').heads[0].box
    expect(after[3]).toBe(before + 4 + 7)
    expect(after[1] + after[3]).toBeLessThanOrEqual(lanes.thicknessOf('bottom'))
  })
})

describe('what it is drawn from', () => {
  it('is planned again when the columns drawn change, and asks for a frame', () => {
    const { lanes, settings, asked } = twoOn('bottom')
    settle(lanes)
    const before = asked()
    settings.setDrawn(['kind'])
    expect(asked()).toBeGreaterThan(before)
    settle(lanes)
    expect(drawn(lanes, 'bottom').heads.map((head) => head.name)).toEqual(['kind'])
    settings.setDrawn([])
    settle(lanes)
    expect(lanes.stripDrawnOn('bottom')).toBeNull()
  })

  it('is planned once for as long as nothing it is drawn from moves', () => {
    const { lanes, store, settings } = twoOn('bottom')
    settle(lanes)
    // The key's columns are the stacks' own, so the same objects while the plan is kept.
    const first = lanes.keyPlan()?.columns[0]
    lanes.thicknessOf('bottom')
    settle(lanes)
    expect(lanes.keyPlan()?.columns[0]).toBe(first)
    store.describe(new Map([['Pol II peaks', { assay: 'ChIP-seq', kind: 'summits' }]]))
    const described = lanes.keyPlan()?.columns[0]
    expect(described).not.toBe(first)
    settings.setDrawn(['assay', 'kind'])
    expect(lanes.keyPlan()?.columns[0]).not.toBe(described)
  })

  it('follows a value written on a track', () => {
    const { lanes, store } = twoOn('bottom')
    settle(lanes)
    store.describe(new Map([['Pol II peaks', { assay: 'CUT&RUN', kind: 'peaks' }]]))
    settle(lanes)
    expect(drawn(lanes, 'bottom').cells[2].value).toBe('CUT&RUN')
  })

  it('names every stack’s columns once for a figure’s key, in the order they are drawn', () => {
    const { lanes, settings } = stack([
      { id: 'genes', edges: ['bottom'], attributes: { kind: 'genes' } },
      { id: 'ATAC', edges: ['right'], attributes: { assay: 'ATAC-seq', kind: 'signal' } },
    ])
    settle(lanes)
    expect(lanes.keyPlan()?.columns.map((column) => column.name)).toEqual(['assay', 'kind'])
    settings.setDrawn(['kind', 'assay'])
    settle(lanes)
    expect(lanes.keyPlan()?.columns.map((column) => column.name)).toEqual(['kind', 'assay'])
    // The names over the lanes leave it as it is; the strip put away takes it.
    setPlotOptions({ gutter: false })
    expect(lanes.keyPlan()?.columns.map((column) => column.name)).toEqual(['kind', 'assay'])
    setPlotOptions({ strip: false })
    expect(lanes.keyPlan()).toBeNull()
  })
})

describe('the buttons over it, beside a map', () => {
  class DeadWorker {
    onmessage: unknown = null
    onerror: unknown = null
    postMessage(): void {}
    terminate(): void {}
    addEventListener(): void {}
    removeEventListener(): void {}
  }
  const built: MatrixPanel[] = []
  let hadWorker: unknown

  beforeEach(() => {
    hadWorker = (globalThis as Record<string, unknown>).Worker
    ;(globalThis as Record<string, unknown>).Worker = DeadWorker
  })

  afterEach(() => {
    for (const panel of built.splice(0, built.length)) panel.destroy()
    ;(globalThis as Record<string, unknown>).Worker = hadWorker
  })

  afterEach(() => resetExportPrefsForTests())

  /** A map of the file `store` holds the tracks of, or of a file that can carry none. */
  function panel(store: AnnotationStore | null): MatrixPanel {
    const made = new MatrixPanel({
      binsize: 1000,
      detachedControls: true,
      hideTitle: true,
      ...(store !== null
        ? {
            annotations: {
              store,
              manual: new ManualStore(`strip-panel-marks-${Math.random()}`),
              // A read that never comes back: the lanes are drawn empty, at their size.
              client: {
                request: () => new Promise(() => {}),
                cancellable: () => ({ promise: new Promise(() => {}), cancel: () => {} }),
                drop: () => {},
              } as never,
              groups: new GroupSettings(`strip-panel-groups-${Math.random()}`),
              contigLength: () => undefined,
            },
          }
        : {}),
    })
    built.push(made)
    document.body.append(made.el, made.controlsEl)
    return made
  }

  /** Forty bins of IV for a map to draw. */
  function block(): MatrixResult {
    const n = 40
    const values = new Float32Array(n * n)
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) values[r * n + c] = 40 / (1 + Math.abs(r - c))
    return {
      nrows: n,
      ncols: n,
      values,
      rowExtent: [0, n],
      colExtent: [0, n],
      rowGroups: [{ label: 'IV', start: 0, end: n, unitStart: 0 }],
      colGroups: [{ label: 'IV', start: 0, end: n, unitStart: 0 }],
      level: 'bin',
      binsPerCell: 1,
    } as unknown as MatrixResult
  }

  it('lies on a layer per stack over the map’s grid, where the lanes’ own controls lie', () => {
    const store = new AnnotationStore(`strip-panel-${Math.random()}.cool`, { persist: false })
    const layers = [...panel(store).el.querySelectorAll('.panel-grid > .attribute-strip-layer')]
    expect(layers).toHaveLength(4)
    for (const layer of layers) expect(layer.classList.contains('lane-overlays')).toBe(true)
  })

  it('is not laid on a file that can carry no tracks', () => {
    expect(panel(null).el.querySelectorAll('.attribute-strip-layer')).toHaveLength(0)
  })

  /** The map's Tracks card's switch for the strip, or none. */
  const stripSwitch = (of: MatrixPanel): HTMLButtonElement | undefined =>
    [...of.plotEl.querySelectorAll<HTMLButtonElement>('.btn-toggle')].find((node) =>
      node.title.startsWith(PLOT_OPTION_LABELS.strip.label),
    )

  it('has a switch on the Tracks card, after the name column’s, on to begin with', () => {
    const store = new AnnotationStore(`strip-panel-${Math.random()}.cool`, { persist: false })
    const toggle = stripSwitch(panel(store))
    expect(toggle?.getAttribute('aria-pressed')).toBe('true')
    // In the row of controls for every track, straight after the name column's.
    const before = toggle?.previousElementSibling as HTMLButtonElement | null
    expect(before?.title.startsWith(PLOT_OPTION_LABELS.gutter.label)).toBe(true)
    expect(toggle?.closest('.field')?.querySelector('.field-label')?.textContent).toBe('all tracks')
    toggle?.click()
    expect(getPlotOptions().strip).toBe(false)
    expect(toggle?.getAttribute('aria-pressed')).toBe('false')
    setPlotOption('strip', true)
    expect(toggle?.getAttribute('aria-pressed')).toBe('true')
    // The square's alone: a map that can be drawn round puts it away with the square's rows.
    expect(toggle?.classList.contains('square-only')).toBe(false)
    expect(stripSwitch(panel(null))).toBeUndefined()
  })

  it('gives a saved figure a key under the plot and its lanes: a line per column drawn', () => {
    // A track to the map's right only, so that its strip widens the figure and
    // the key alone deepens it; no caption, whose lines a wider figure rewraps.
    setExportPref('caption', false)
    const { store, settings } = twoOn('right')
    const map = panel(store)
    map.setData(block(), 'IV')
    const now = new Date(2026, 11, 8)
    settings.setDrawn([])
    const bare = map.exportCanvas(96, now)
    settings.setDrawn(['assay'])
    const one = map.exportCanvas(96, now)
    settings.setDrawn(['assay', 'kind'])
    const two = map.exportCanvas(96, now)
    // At 96 dpi a CSS pixel is a pixel: sixteen to a line, and four above and below.
    expect(one.height - bare.height).toBe(16 + 8)
    expect(two.height - bare.height).toBe(2 * 16 + 8)
    // The band past the right stack's last lane, for the columns' names.
    expect(one.width - bare.width).toBe(HEAD)
  })
})
