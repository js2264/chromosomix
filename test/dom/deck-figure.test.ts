// @vitest-environment jsdom
/**
 * The deck's figure (§16.5): one arrangement, written as a PNG or as one
 * vector page.
 *
 * What is pinned is the PDF's promise — that it is a *drawing*: each map's
 * cells the one image on it, at the size of that map's plot, and every axis,
 * label, track, model and caption round them paths and text, placed where the
 * PNG places them. It used to be the PNG on a page, one image the size of the
 * page, which is exactly what the operator stream is read for here: an image
 * as large as the page is the old figure, and any image on a deck of a model
 * and no map is a raster that should not be there.
 *
 * And that its maps are lined up, and no looser than they need be (§16.5):
 * each leaves room round its plot for the deepest stack of tracks along its
 * own row (above and below) and down its own column (to either side), and each
 * row is as tall as its tallest cell and each column as wide as its widest, so
 * a map with tracks above it and to its left stands at the height of the map
 * beside it and over the one under it, and neither of those is given air for
 * tracks it does not have. Each cell is placed from its own top-left, and the
 * first map's image used to stand lower and further right than its
 * neighbour's by exactly its tracks; then every cell was the size of the
 * largest, and every map left room for every track of the deck.
 *
 * The streams are read the way `vector.test.ts` reads them — inflated, and
 * asserted on coarsely: which images, where, and that paths and text are
 * there at all.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { parseG3d } from '@/annotations/g3d'
import { GroupSettings } from '@/annotations/groups'
import { AnnotationStore } from '@/annotations/store'
import type { AnnotationEntry, AnnotationStyle, LaneEdge } from '@/annotations/types'
import { defaultStyle, placementOn } from '@/annotations/types'
import { DECK_FIGURE_GAP, deckLayout, rasterDeck, vectorDeck, type CellFigure } from '@/panels/deckFigure'
import { PanelDeck } from '@/panels/PanelDeck'
import type { DeckExport, MatrixPanel } from '@/ui/MatrixPanel'
import { MatrixPanel as RealMatrixPanel } from '@/ui/MatrixPanel'
import { ManualStore } from '@/annotations/manual'
import { getExportPrefs, setExportPref } from '@/ui/exportPrefs'
import { getPlotOptions, setPlotOptions } from '@/ui/plotOptions'
import { remember } from '@/state/UiMemory'
import type { VectorPage } from '@/ui/vector'
import type { ViewState } from '@/types'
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
let shimmedBlob: typeof Blob
let hadWorker: unknown

beforeEach(async () => {
  teardown = setUpDom({ canvas: 'stub' })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  hadWorker = (globalThis as Record<string, unknown>).Worker
  ;(globalThis as Record<string, unknown>).Worker = DeadWorker
  sessionStorage.clear()
  // jsdom's `Blob` has no `stream()`, which the page's deflate and the inflate
  // below both need; the platform's has, as every browser's does.
  const { Blob: PlatformBlob } = await import('node:buffer')
  shimmedBlob = globalThis.Blob
  Object.defineProperty(globalThis, 'Blob', { value: PlatformBlob, configurable: true })
})

afterEach(() => {
  Object.defineProperty(globalThis, 'Blob', { value: shimmedBlob, configurable: true })
  ;(globalThis as Record<string, unknown>).Worker = hadWorker
  delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
  vi.restoreAllMocks()
  teardown()
})

// ---------------------------------------------------------------------------
// Reading a page back
// ---------------------------------------------------------------------------

function latin1(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes)
}

/** Object 4's stream, inflated, located by its declared length. */
async function contentOf(bytes: Uint8Array): Promise<string> {
  const text = latin1(bytes)
  const header = /4 0 obj\n<< \/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/.exec(text)
  if (header === null) throw new Error('no content stream')
  const at = (header.index ?? 0) + header[0].length
  const raw = bytes.slice(at, at + Number(header[1]))
  if (header[2] === undefined) return latin1(raw)
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))
  return latin1(new Uint8Array(await new Response(stream).arrayBuffer()))
}

async function bytesOf(page: VectorPage): Promise<Uint8Array> {
  return new Uint8Array(await (await page.toBlob({ title: 'deck', created: new Date(0) })).arrayBuffer())
}

/**
 * Every image the page places: the box its `cm` puts it in, in the page's own
 * CSS pixels (the stream opens with the one `cm` that turns those into points,
 * and every placement is inside it).
 */
function placements(content: string): Array<{ width: number; height: number; x: number; y: number }> {
  return [...content.matchAll(/^([\d.-]+) 0 0 ([\d.-]+) ([\d.-]+) ([\d.-]+) cm\n\/Im\d+ Do$/gm)].map((m) => ({
    width: Number(m[1]),
    height: Number(m[2]),
    x: Number(m[3]),
    y: Number(m[4]),
  }))
}

/** The page's size in CSS pixels, from its `MediaBox` in points. */
function pageSize(bytes: Uint8Array): { width: number; height: number } {
  const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(latin1(bytes))
  if (box === null) throw new Error('no MediaBox')
  return { width: (Number(box[1]) * 96) / 72, height: (Number(box[2]) * 96) / 72 }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A cell that draws a path and a word, at its own origin. */
function pathCell(width: number, height: number, word: string): CellFigure {
  return {
    width,
    height,
    raster: () => null,
    vector: (ctx) => {
      ctx.fillStyle = '#336699'
      ctx.fillRect(5, 5, 20, 10)
      ctx.font = '11px sans-serif'
      ctx.fillStyle = '#000000'
      ctx.fillText(word, 5, 30)
    },
  }
}

/** A block of 40 × 40 bins for a map to draw. */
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
    rowGroups: [{ label: 'chr1', start: 0, end: n, unitStart: 0 }],
    colGroups: [{ label: 'chr1', start: 0, end: n, unitStart: 0 }],
    level: 'bin',
    binsPerCell: 1,
  } as unknown as MatrixResult
}

const built: RealMatrixPanel[] = []

afterEach(() => {
  for (const panel of built.splice(0)) panel.destroy()
})

function map(): RealMatrixPanel {
  const panel = new RealMatrixPanel({ binsize: 1000, detachedControls: true, hideTitle: true })
  built.push(panel)
  document.body.append(panel.el, panel.controlsEl)
  panel.setData(block(), 'chr1')
  return panel
}

const G3D = Array.from({ length: 12 }, (_, i) => `chr1\t${i * 5000}\t${i * 0.9}\t${i * 0.4 - 1}\t${0.3 * i}`).join(
  '\n',
)

function structureEntry(): AnnotationEntry {
  return {
    id: 'a1',
    card: 'linear',
    kind: 'structure',
    label: 'model.g3d',
    source: { kind: 'detached', name: 'model.g3d' },
    status: 'ready',
    visible: true,
    placement: 'bottom',
    style: defaultStyle('structure', '#1f5fa9'),
    payload: { kind: 'features', data: parseG3d(G3D, 'model.g3d') },
  } as unknown as AnnotationEntry
}

function fakeStore(entries: AnnotationEntry[]) {
  return {
    entries,
    subscribe: () => () => {},
    restyle: (_id: string, _patch: Partial<AnnotationStyle>) => {},
    update: () => {},
  }
}

/** A lead the deck can drive and nothing more: no figure of its own. */
function leadPanel() {
  const state = { exporter: null as { save(format: string, dpi: number): Promise<boolean> } | null }
  const panel = {
    setRegridListener: () => {},
    reachViewport: () => {},
    setViewportListener: () => {},
    setDeckExport: (exporter: typeof state.exporter) => {
      state.exporter = exporter
    },
    setCardFor: () => {},
    setLaneListener: () => {},
    setHoverListener: () => {},
    setLaneHoverListener: () => {},
    showLaneEcho: () => {},
    showLocusEcho: () => {},
    framedRanges: () => null,
    showLocusOnColumns: () => true,
    turnReach: () => null,
    setLaneFloor: () => {},
    remeasure: () => {},
    bpPerCell: () => 1000,
    cellCount: () => ({ rows: 400, cols: 400 }),
    blockLevel: () => 'bin',
    // The region as first drawn, and where its first cell sits (`panels/lock.ts`):

    // a block read whole, as every block here is.

    frameSpan: () => null,

    lockOrigin: () => ({ rows: 0, cols: 0 }),

    lockPlaces: () => null,

    blockSpan: () => ({ rows: 400000, cols: 400000, sequences: { rows: 1, cols: 1 } }),
    viewport: () => ({ rows: [0, 400], cols: [0, 400] }),
    get hasBlock(): boolean {
      return true
    },
    isTurned: () => false,
    showViewport: () => true,
    scale: () => ({ vmin: Number.NaN, vmax: Number.NaN, transform: 'log10', colormap: 'fall' }),
    shownScale: () => ({ vmin: -3, vmax: -1, transform: 'log10', colormap: 'fall' }),
    baseScale: () => undefined,
  }
  return { panel: panel as unknown as MatrixPanel, state }
}

/** The save dialog, answered: what it was asked to call the file, and what was written. */
function savePicker(): { names: string[]; blobs: Blob[] } {
  const seen = { names: [] as string[], blobs: [] as Blob[] }
  ;(window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = async (options: {
    suggestedName: string
  }) => {
    seen.names.push(options.suggestedName)
    return {
      name: options.suggestedName,
      createWritable: async () => ({
        write: async (blob: Blob) => {
          seen.blobs.push(blob)
        },
        close: async () => {},
      }),
    }
  }
  return seen
}

// ---------------------------------------------------------------------------
// The layout
// ---------------------------------------------------------------------------

describe('the deck’s layout', () => {
  it('makes each column as wide as its widest cell and each row as tall as its tallest, with air between', () => {
    const layout = deckLayout(
      [
        { width: 100, height: 50 },
        { width: 80, height: 60 },
        { width: 90, height: 40 },
        { width: 70, height: 30 },
      ],
      2,
    )
    expect(layout.columnWidths).toEqual([100, 80])
    expect(layout.rowHeights).toEqual([60, 40])
    // The air is the widest cell's share, between every two columns and rows.
    expect(layout.gap).toBeCloseTo(100 * DECK_FIGURE_GAP, 9)
    expect(layout.rows).toBe(2)
    expect(layout.width).toBeCloseTo(100 + 80 + layout.gap, 9)
    expect(layout.height).toBeCloseTo(60 + 40 + layout.gap, 9)
    expect(layout.at(0)).toEqual({ x: 0, y: 0 })
    expect(layout.at(1)).toEqual({ x: 100 + layout.gap, y: 0 })
    expect(layout.at(2)).toEqual({ x: 0, y: 60 + layout.gap })
    expect(layout.at(3)).toEqual({ x: 100 + layout.gap, y: 60 + layout.gap })
  })

  it('keeps an empty cell as a gap, the largest cell’s size where nothing else is in its row or column', () => {
    // An empty card beside the first map, and a map under it.
    const layout = deckLayout([{ width: 100, height: 50 }, null, { width: 80, height: 60 }], 2)
    // The empty card's column holds nothing else: the largest cell's width.
    expect(layout.columnWidths).toEqual([100, 100])
    // Its row holds the first map, and is that map's height.
    expect(layout.rowHeights).toEqual([50, 60])
    expect(layout.width).toBeCloseTo(2 * 100 + layout.gap, 9)
    expect(layout.height).toBeCloseTo(50 + 60 + layout.gap, 9)
    expect(layout.at(2)).toEqual({ x: 0, y: 50 + layout.gap })
    // A row of nothing but empty cells keeps the tallest cell's height.
    expect(deckLayout([{ width: 100, height: 50 }, null, null], 1).rowHeights).toEqual([50, 50, 50])
  })

  it('places the PNG’s cells where the PDF’s go, at the resolution asked for', () => {
    // A context that writes down where each cell's picture was put.
    const drawn: Array<{ source: unknown; x: number; y: number }> = []
    const recorder = {
      setTransform: () => {},
      save: () => {},
      restore: () => {},
      fillRect: () => {},
      set fillStyle(_value: string) {},
      drawImage: (source: unknown, x: number, y: number) => drawn.push({ source, x, y }),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      recorder as unknown as CanvasRenderingContext2D,
    )
    const first = { width: 10, height: 10 } as HTMLCanvasElement
    const second = { width: 10, height: 10 } as HTMLCanvasElement
    const cells: Array<CellFigure | null> = [
      { width: 100, height: 50, raster: () => first, vector: () => {} },
      null,
      { width: 80, height: 60, raster: () => second, vector: () => {} },
    ]
    const out = rasterDeck(cells, 2, '#ffffff', 192)
    const layout = deckLayout(cells, 2)
    expect(out?.width).toBe(Math.round(layout.width * 2))
    expect(out?.height).toBe(Math.round(layout.height * 2))
    expect(drawn).toEqual([
      { source: first, x: 0, y: 0 },
      { source: second, x: 0, y: Math.round(layout.at(2).y * 2) },
    ])
  })
})

// ---------------------------------------------------------------------------
// The PDF
// ---------------------------------------------------------------------------

describe('the deck’s PDF', () => {
  it('draws each cell at its place on the page, as paths and text', async () => {
    const page = vectorDeck([pathCell(100, 50, 'first'), pathCell(100, 50, 'second')], 2, '#ffffff')
    const bytes = await bytesOf(page)
    const content = await contentOf(bytes)
    expect(latin1(bytes)).not.toContain('/Subtype /Image')
    expect(content).toContain('(first) Tj')
    expect(content).toContain('(second) Tj')
    // The second cell's rectangle is the first's, one cell and the air across;
    // the page's y runs up, so a corner 5 px down is `height - 5`.
    const gap = 100 * DECK_FIGURE_GAP
    expect(content).toContain(`5 45 m`)
    expect(content).toContain(`${Number((105 + gap).toFixed(3))} 45 m`)
  })

  it('cuts each cell at its own edge, as the PNG’s canvas of the cell’s size does', async () => {
    // A cell drawing past its box on every side — a model zoomed past its cell.
    const spilling: CellFigure = {
      width: 100,
      height: 50,
      raster: () => null,
      vector: (ctx) => {
        ctx.fillStyle = '#336699'
        ctx.fillRect(-40, -40, 300, 200)
        ctx.font = '11px sans-serif'
        ctx.fillText('first', 5, 30)
      },
    }
    const page = vectorDeck([spilling, pathCell(100, 50, 'second')], 2, '#ffffff')
    const content = await contentOf(await bytesOf(page))
    // The page is 50 tall and its y runs up: each cell's rectangle, corner by
    // corner, as the clip its drawing is made under.
    const clip = (x: number): string => {
      const right = Number((x + 100).toFixed(3))
      return `${x} 50 m\n${right} 50 l\n${right} 0 l\n${x} 0 l\nh\nW n`
    }
    const second = Number((100 + 100 * DECK_FIGURE_GAP).toFixed(3))
    const first = content.indexOf(clip(0))
    const next = content.indexOf(clip(second))
    expect(first).toBeGreaterThan(-1)
    expect(next).toBeGreaterThan(first)
    // The spill is drawn after its cell's clip and before the clip is let go.
    const spill = content.indexOf('(first) Tj')
    expect(spill).toBeGreaterThan(first)
    expect(content.lastIndexOf('\nQ\n', next)).toBeGreaterThan(spill)
    expect(content.indexOf('(second) Tj')).toBeGreaterThan(next)
  })

  it('holds a map’s cells as one image the size of its plot, and the rest as paths and text', async () => {
    const panel = map()
    const now = new Date(2026, 9, 1, 12, 0, 0)
    const figure = panel.deckFigure(now)
    const page = vectorDeck([figure, pathCell(120, 80, 'beside')], 2, '#ffffff')
    const bytes = await bytesOf(page)
    const content = await contentOf(bytes)
    const size = pageSize(bytes)

    // One image, the map's cells — and not the page: the old figure was one
    // image exactly as large as the page.
    expect((latin1(bytes).match(/\/Subtype \/Image/g) ?? []).length).toBe(1)
    const [image] = placements(content)
    expect(image).toBeDefined()
    expect(image.width).toBeLessThan(figure.width)
    expect(image.height).toBeLessThan(figure.height)
    // …and nothing like the page, which holds the cell beside it as well.
    expect(image.width).toBeLessThan(size.width - 120)

    // Everything else is drawing: the caption and the cell beside it as text,
    // the frame and the cell's mark as paths.
    expect(content).toContain('(beside) Tj')
    expect((content.match(/ Tj$/gm) ?? []).length).toBeGreaterThan(1)
    expect(content).toMatch(/^S$/m)
    expect(content).toMatch(/^f$/m)
  })
})

describe('saving the deck', () => {
  it('writes its PDF as a drawing, a model and all, under a name with no resolution in it', async () => {
    const lead = leadPanel()
    const deck = new PanelDeck({
      onMapsChange: () => {},
      memoryKey: () => 'deck-figure-test',
      leadName: () => 'lead.cool',
      leadLabel: () => 'lead.cool',
      structure: {
        store: () => fakeStore([structureEntry()]) as never,
        manual: () => new ManualStore(`deck-figure-marks-${Math.random()}`),
        contacts: () => null,
        onGoTo: () => {},
        onDrop: () => {},
        onDropUrl: () => {},
      },
    })
    document.body.appendChild(deck.el)
    const view = document.createElement('div')
    view.appendChild(document.createElement('div')).className = 'view-head'
    deck.frame(view)
    deck.setLead(lead.panel)
    deck.add({ kind: 'structure' })

    const saved = savePicker()
    expect(await lead.state.exporter?.save('pdf', 600)).toBe(true)
    expect(saved.names).toHaveLength(1)
    expect(saved.names[0]).toMatch(/^deck-\d{8}-\d{6}\.pdf$/)
    const bytes = new Uint8Array(await saved.blobs[0].arrayBuffer())
    const content = await contentOf(bytes)
    // The model is the painter's paths — its tube, by default, as closed
    // outlines, a band of its shading each — and its name is text: no raster
    // anywhere on a deck with no map's cells on it.
    expect(latin1(bytes)).not.toContain('/Subtype /Image')
    expect(content).toMatch(/^h$/m)
    expect(content).toContain('(chr1) Tj')
    // …and its key, as the cell has it: what its colours are (§25.7).
    expect(content).toContain('(sequence) Tj')
    deck.destroy()
  })

  it('leaves the model’s key off its figure where the legend switch is off, as on screen', async () => {
    const lead = leadPanel()
    const deck = new PanelDeck({
      onMapsChange: () => {},
      memoryKey: () => 'deck-figure-test-legend',
      leadName: () => 'lead.cool',
      leadLabel: () => 'lead.cool',
      structure: {
        store: () => fakeStore([structureEntry()]) as never,
        manual: () => new ManualStore(`deck-figure-marks-${Math.random()}`),
        contacts: () => null,
        onGoTo: () => {},
        onDrop: () => {},
        onDropUrl: () => {},
      },
    })
    document.body.appendChild(deck.el)
    const view = document.createElement('div')
    view.appendChild(document.createElement('div')).className = 'view-head'
    deck.frame(view)
    deck.setLead(lead.panel)
    deck.add({ kind: 'structure' })

    const before = getPlotOptions().legend
    setPlotOptions({ legend: false })
    try {
      const saved = savePicker()
      expect(await lead.state.exporter?.save('pdf', 600)).toBe(true)
      const content = await contentOf(new Uint8Array(await saved.blobs[0].arrayBuffer()))
      expect(content).toContain('(chr1) Tj')
      expect(content).not.toContain('(sequence) Tj')
    } finally {
      setPlotOptions({ legend: before })
      deck.destroy()
    }
  })
})

// ---------------------------------------------------------------------------
// The maps lined up (§16.8)
// ---------------------------------------------------------------------------

/**
 * A track on each edge named, 40 pixels deep, ready and never read: the room
 * it takes and nothing drawn in it, which is all a figure's layout asks of it.
 */
function tracksOn(edges: readonly LaneEdge[]): AnnotationStore {
  const store = new AnnotationStore(`deck-figure-lanes-${Math.random()}.cool`, { persist: false })
  for (const edge of edges) {
    const id = `track-${edge}`
    store.begin({
      card: 'linear',
      kind: 'track',
      id,
      label: `${edge} track`,
      source: { kind: 'remote', url: `${edge}.bw`, name: `${edge}.bw` },
      placement: placementOn(edge),
      style: { ...defaultStyle('track', '#0072b2'), size: 40 },
      visible: true,
    })
    store.update(id, { status: 'ready' })
  }
  return store
}

/** {@link map}'s block, with a track on each of `edges` drawn round it. */
function mapWithTracks(edges: readonly LaneEdge[]): RealMatrixPanel {
  const panel = new RealMatrixPanel({
    binsize: 1000,
    detachedControls: true,
    hideTitle: true,
    annotations: {
      store: tracksOn(edges),
      manual: new ManualStore(`deck-figure-lane-marks-${Math.random()}`),
      // A read that never comes back: the lanes are drawn empty, at their size.
      client: {
        request: () => new Promise(() => {}),
        cancellable: () => ({ promise: new Promise(() => {}), cancel: () => {} }),
        drop: () => {},
      } as never,
      groups: new GroupSettings(`deck-figure-groups-${Math.random()}`),
      contigLength: () => undefined,
    },
  })
  built.push(panel)
  document.body.append(panel.el, panel.controlsEl)
  panel.setData(block(), 'chr1')
  return panel
}

/** {@link block}'s sequence, as a companion's file holds it: 40 bins of 1 kb. */
const BINS = 40

function companionBlock(rows: [number, number]): MatrixResult {
  const n = rows[1] - rows[0]
  const values = new Float32Array(n * n)
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) values[r * n + c] = 40 / (1 + Math.abs(r - c))
  const groups = [{ label: 'chr1', start: 0, end: n, unitStart: 0, unitBin: 0, unitLength: BINS * 1000 }]
  return {
    nrows: n,
    ncols: n,
    values,
    rowExtent: rows,
    colExtent: rows,
    rowGroups: groups,
    colGroups: groups.map((group) => ({ ...group })),
    level: 'bin',
    binsPerCell: 1,
  } as unknown as MatrixResult
}

/** A worker that opens any cooler as {@link companionBlock}'s file and reads it. */
class MapWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: unknown = null
  postMessage(message: { kind: string; id: number; uri?: string; rows?: [number, number] }): void {
    const payload =
      message.kind === 'open'
        ? {
            uri: message.uri ?? '',
            layout: { kind: 'cooler', group: '/' },
            info: { format: 'HDF5::Cooler', 'bin-size': 1000, 'storage-mode': 'symmetric-upper' },
            metadata: {},
            binsize: 1000,
            shape: [BINS, BINS],
            nGenomes: 0,
            nContigs: 1,
            nBins: BINS,
            unassigned: null,
            displayExtent: [0, BINS],
            entries: [],
            entryGroup: 'resolutions',
            cells: [],
            activeCells: [],
            cellNnz: null,
            hasGenomes: false,
            hasWeights: false,
            scoreColumns: ['count'],
            sourceBytes: 4096,
            contacts: null,
            sourceKind: 'remote',
          }
        : message.kind === 'range'
          ? { kind: 'contig', label: 'chr1', extent: [0, BINS] }
          : message.kind === 'matrix'
            ? companionBlock(message.rows ?? [0, BINS])
            : null
    const reply =
      payload === null
        ? { type: 'error', id: message.id, error: { name: 'Error', code: null, message: 'nothing here', detail: {} } }
        : { type: 'result', id: message.id, payload }
    setTimeout(() => this.onmessage?.({ data: reply }), 0)
  }
  terminate(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

async function settled(): Promise<void> {
  for (let i = 0; i < 30; i++) await new Promise((done) => setTimeout(done, 0))
}

/** Where an image's top edge is, down from the top of a page `height` tall. */
const topOf = (image: { y: number; height: number }, height: number): number => height - image.y - image.height

describe('the maps of the deck’s figure', () => {
  it('leave the room they are asked for round the plot, and none unasked', async () => {
    const panel = map()
    const now = new Date(2026, 9, 1, 12, 0, 0)
    const own = panel.deckFigure(now)
    // Unasked, the map's own figure: the box its Export card saves.
    const alone = panel.exportCanvas(96, now)
    expect(alone.width).toBe(Math.round(own.width))
    expect(alone.height).toBe(Math.round(own.height))
    // Nothing more on the right, where the caption would have more room to run
    // in and might be set on fewer lines.
    const padded = panel.deckFigure(now, { top: 30, right: 0, bottom: 20, left: 50 })
    expect(padded.width).toBe(own.width + 50)
    expect(padded.height).toBe(own.height + 50)
    const [before] = placements(await contentOf(await bytesOf(vectorDeck([own], 1, '#ffffff'))))
    const [after] = placements(await contentOf(await bytesOf(vectorDeck([padded], 1, '#ffffff'))))
    expect(after.x).toBeCloseTo(before.x + 50, 6)
    expect(topOf(after, padded.height)).toBeCloseTo(topOf(before, own.height) + 30, 6)
  })

  it('draw their PNG in the box their PDF is measured in, the room and all', () => {
    const panel = mapWithTracks(['top', 'left'])
    const now = new Date(2026, 9, 1, 12, 0, 0)
    const room = { top: 0, right: 30, bottom: 25, left: 0 }
    const figure = panel.deckFigure(now, room)
    expect(figure.width).toBe(panel.deckFigure(now).width + 30)
    // At 192 dpi a CSS pixel is two: the canvas the deck's PNG draws in at
    // this cell's place is the cell's box, not the map's own figure's.
    const canvas = figure.raster(192)
    expect(canvas?.width).toBe(Math.round(figure.width * 2))
    expect(canvas?.height).toBe(Math.round(figure.height * 2))
  })

  it('take only the room a track of their own needs where they hold more', () => {
    const panel = mapWithTracks(['top', 'left'])
    // The track's own 40 pixels, which hold its name, above the map and left of it.
    const own = panel.figureRoom()
    expect(own.top).toBe(40)
    expect(own.left).toBe(40)
    const now = new Date(2026, 9, 1, 12, 0, 0)
    // A deck's room smaller than its own stacks on every edge: its own stand.
    expect(panel.deckFigure(now, { top: 1, right: 0, bottom: 0, left: 1 }).width).toBe(panel.deckFigure(now).width)
    expect(panel.deckFigure(now, { top: 1, right: 0, bottom: 0, left: 1 }).height).toBe(panel.deckFigure(now).height)
  })

  it('line a map with tracks above it and to its left up with a map with none', async () => {
    ;(globalThis as Record<string, unknown>).Worker = MapWorker
    const lead = mapWithTracks(['top', 'left'])
    const room = lead.figureRoom()
    const deck = new PanelDeck({
      onMapsChange: () => {},
      memoryKey: () => 'deck-figure-aligned',
      leadName: () => 'lead.cool',
      leadLabel: () => 'lead.cool',
    })
    document.body.appendChild(deck.el)
    const view = document.createElement('div')
    view.appendChild(document.createElement('div')).className = 'view-head'
    view.append(lead.el)
    deck.frame(view)
    const exports = vi.spyOn(lead, 'setDeckExport')
    deck.setLead(lead)
    deck.apply({ uri: 'lead.cool', view: 'region', region: 'chr1' } as unknown as ViewState)
    deck.add({ kind: 'remote', uri: 'https://x.example.org/rep2.cool' })
    await settled()
    const companion = deck.analysable()[0]?.panel.map ?? null
    if (companion === null) throw new Error('the companion drew nothing')
    expect(companion.figureRoom()).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
    const hook = exports.mock.calls.at(-1)?.[0] as DeckExport | null | undefined
    if (hook == null) throw new Error('the deck took no export from its first map')

    try {
      // The PDF: the two maps' cells, one image each, the first map's first.
      const saved = savePicker()
      expect(await hook.save('pdf', 300)).toBe(true)
      const bytes = new Uint8Array(await saved.blobs[0].arrayBuffer())
      const size = pageSize(bytes)
      const images = placements(await contentOf(bytes))
      expect(images).toHaveLength(2)
      const [first, second] = images
      expect(second.width).toBeCloseTo(first.width, 6)
      // Their tops at one height, the first map's tracks above it or not: the
      // map beside it stood that much higher, at the top of its cell.
      expect(topOf(second, size.height)).toBeCloseTo(topOf(first, size.height), 1)
      expect(topOf(first, size.height)).toBeGreaterThan(room.top)
      // And the second one plot and the air across from the first, the first
      // column being the first map's tracks and its plot and the second the
      // companion's plot alone: no air on its left for tracks it does not
      // have, as every cell the size of the largest gave it.
      const plot = companion.deckFigure(new Date()).width
      const gap = (room.left + plot) * DECK_FIGURE_GAP
      expect(second.x - first.x).toBeCloseTo(plot + gap, 1)
      expect(size.width).toBeCloseTo(room.left + plot + gap + plot, 1)
    } finally {
      deck.destroy()
    }
  })

  /**
   * Two across, three maps: the first with tracks above it and to its left, a
   * companion beside it and another under it, neither with a track. The map
   * beside it shares its row, so stands at its height, and leaves no room on
   * its left; the map under it shares its column, so stands under it, and
   * leaves no room above it. Every cell the size of the largest, and every
   * map leaving room for every track of the deck, gave both of them the first
   * map's tracks as air, across and down.
   */
  it('leave room only for the tracks along their own row and down their own column', async () => {
    ;(globalThis as Record<string, unknown>).Worker = MapWorker
    remember('deck-figure-tight', 'deck:columns', 2)
    // No caption, so that a figure's height is its room and its plot.
    const captioned = getExportPrefs().caption
    setExportPref('caption', false)
    const lead = mapWithTracks(['top', 'left'])
    const room = lead.figureRoom()
    const deck = new PanelDeck({
      onMapsChange: () => {},
      memoryKey: () => 'deck-figure-tight',
      leadName: () => 'lead.cool',
      leadLabel: () => 'lead.cool',
    })
    document.body.appendChild(deck.el)
    const view = document.createElement('div')
    view.appendChild(document.createElement('div')).className = 'view-head'
    view.append(lead.el)
    deck.frame(view)
    const exports = vi.spyOn(lead, 'setDeckExport')
    deck.setLead(lead)
    deck.apply({ uri: 'lead.cool', view: 'region', region: 'chr1' } as unknown as ViewState)
    deck.add({ kind: 'remote', uri: 'https://x.example.org/rep2.cool' })
    deck.add({ kind: 'remote', uri: 'https://x.example.org/rep3.cool' })
    await settled()
    const companions = deck.analysable().map((entry) => entry.panel.map)
    expect(companions).toHaveLength(2)
    const beside = companions[0] ?? null
    if (beside === null) throw new Error('the companion drew nothing')
    const hook = exports.mock.calls.at(-1)?.[0] as DeckExport | null | undefined
    if (hook == null) throw new Error('the deck took no export from its first map')

    try {
      const saved = savePicker()
      expect(await hook.save('pdf', 300)).toBe(true)
      const bytes = new Uint8Array(await saved.blobs[0].arrayBuffer())
      const size = pageSize(bytes)
      const images = placements(await contentOf(bytes))
      expect(images).toHaveLength(3)
      const [first, right, under] = images
      // Lined up: along the first row at one height, down the first column at
      // one place.
      expect(topOf(right, size.height)).toBeCloseTo(topOf(first, size.height), 1)
      expect(under.x).toBeCloseTo(first.x, 1)
      // A companion's own figure, with no track and no caption, is its plot.
      const plot = beside.deckFigure(new Date())
      const gap = (room.left + plot.width) * DECK_FIGURE_GAP
      // The map beside the first stands a plot and the air across from it,
      // with nothing on its left; the map under it a plot and the air down,
      // with nothing above it.
      expect(right.x - first.x).toBeCloseTo(plot.width + gap, 1)
      expect(topOf(under, size.height) - topOf(first, size.height)).toBeCloseTo(plot.height + gap, 1)
      // So the page holds the first map's tracks once across and once down.
      expect(size.width).toBeCloseTo(room.left + 2 * plot.width + gap, 1)
      expect(size.height).toBeCloseTo(room.top + 2 * plot.height + gap, 1)
    } finally {
      setExportPref('caption', captioned)
      deck.destroy()
    }
  })
})
