// @vitest-environment jsdom
/**
 * A region view of one sequence, dragged off its diagonal (§2).
 *
 * Its reads used to carry the rows' window alone, which the reader reads on
 * both axes, so every block that landed was the square of the rows. A view
 * dragged off the diagonal had its columns outside that square, and was put
 * back inside it: pulled towards the diagonal at every landing. On a human
 * chromosome, dragged straight up from the diagonal near the end of chr4, the
 * view slid along the line instead of leaving it, and never got further than
 * about 6 Mb from it. A yeast chromosome is read whole, which is why only a
 * large map showed it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetDiagonalLock, setDiagonalLocked } from '@/ui/diagonalLock'
import { RegionView } from '@/ui/RegionView'
import { REFINE_DEFAULT, setRefineEnabled } from '@/ui/refine'
import type { ReaderClient } from '@/worker/client'
import type { MatrixResult } from '@/worker/protocol'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
const views: RegionView[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  setRefineEnabled(true)
  // Let go, as a reader who wants to look off the line has.
  setDiagonalLocked(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
})

afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  setRefineEnabled(REFINE_DEFAULT)
  resetDiagonalLock()
  vi.restoreAllMocks()
  teardown()
})

/** chr4 of a 10 kb `.mcool` with a zoomify ladder: 190.2 Mb. */
const BIN = 10_000
const BINS = 19_021
const RUNGS = ['10000', '20000', '40000', '80000', '160000', '320000', '640000']

type Asked = Record<string, unknown> & { kind: string }

/**
 * A reader that answers as the worker does: a `matrix` read is the rows asked
 * against the columns asked — the rows again where none are — at the rung
 * named, its extents on that rung's bins and `source` the window asked.
 */
function reader(asked: Asked[]): ReaderClient {
  const answer = (request: Asked): unknown => {
    asked.push(request)
    if (request.kind === 'range') return { kind: 'contig', label: 'chr4', extent: [0, BINS] }
    if (request.kind === 'matrix') {
      const rows = request.rows as [number, number]
      const cols = (request.cols as [number, number] | undefined) ?? rows
      const rung = request.rung === undefined ? BIN : Number(request.rung)
      const per = rung / BIN
      const onRung = (extent: [number, number]): [number, number] => [
        Math.floor(extent[0] / per),
        Math.ceil(extent[1] / per),
      ]
      const r = onRung(rows)
      const c = onRung(cols)
      const nrows = r[1] - r[0]
      const ncols = c[1] - c[0]
      return {
        nrows,
        ncols,
        values: new Float32Array(nrows * ncols),
        rowExtent: r,
        colExtent: c,
        rowGroups: [{ label: 'chr4', start: 0, end: nrows, unitStart: 0, unitBin: 0 }],
        colGroups: [{ label: 'chr4', start: 0, end: ncols, unitStart: 0, unitBin: 0 }],
        level: 'bin',
        binsPerCell: 1,
        ...(rung === BIN ? {} : { binsize: rung, source: { rows, cols } }),
      } as unknown as MatrixResult
    }
    throw new Error(`not asked of this reader: ${request.kind}`)
  }
  return {
    request: async (request: Asked) => answer(request),
    cancellable: (request: Asked) => ({ promise: Promise.resolve().then(() => answer(request)), cancel: () => {} }),
  } as unknown as ReaderClient
}

function open(asked: Asked[]): RegionView {
  const view = new RegionView({
    client: reader(asked),
    binsize: BIN,
    rungs: RUNGS,
    region: 'chr4',
    scale: { transform: 'log10', colormap: 'default' },
    balance: false,
    hasWeights: false,
    noun: 'chromosome',
    onScoreChange: () => {},
    onChangeRegion: () => {},
    onScaleChange: () => {},
    onOpenGenome: () => {},
    onError: (err: unknown) => {
      throw err
    },
  } as unknown as ConstructorParameters<typeof RegionView>[0])
  views.push(view)
  document.body.append(view.el)
  return view
}

/** Long enough for the first read, a frame, the zoom's pause and a read landing. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 4; turn++) await new Promise((resolve) => setTimeout(resolve, 150))
}

/**
 * Show a window of chr4, given in megabases on each axis, on the block in hand:
 * its cells are bins of the rung it was read from, counted from its first.
 */
function show(view: RegionView, rowsMb: [number, number], colsMb: [number, number]): void {
  const block = view.panel.block
  if (block === null) throw new Error('no block on screen')
  const per = (block.binsize ?? BIN) / 1e6
  const cells = (mb: [number, number], extent: readonly [number, number]): [number, number] => [
    mb[0] / per - extent[0],
    mb[1] / per - extent[0],
  ]
  view.panel.showViewport(cells(rowsMb, block.rowExtent), cells(colsMb, block.colExtent))
}

/** The window on screen, in megabases. */
function shown(view: RegionView): { rows: [number, number]; cols: [number, number] } {
  const window = view.panel.refineWindowNow()
  if (window === null) throw new Error('no window on screen')
  const mb = (bins: readonly [number, number]): [number, number] => [(bins[0] * BIN) / 1e6, (bins[1] * BIN) / 1e6]
  return { rows: mb(window.rows), cols: mb(window.cols) }
}

describe('a region view of one sequence, off its diagonal', () => {
  it('reads the columns the view is on, and leaves the view where it was put', async () => {
    const asked: Asked[] = []
    const view = open(asked)
    await settle()
    const first = asked.filter((request) => request.kind === 'matrix')
    expect(first).toHaveLength(1)

    // 170–178 Mb against 180–188 Mb: ten megabases above the diagonal, which
    // is not in the view.
    show(view, [170, 178], [180, 188])
    await settle()
    const refine = asked.filter((request) => request.kind === 'matrix').slice(1)
    expect(refine.length).toBeGreaterThan(0)
    const last = refine[refine.length - 1]
    // Asked for both, each around its own stretch.
    expect(last.cols, 'the columns the view is on are asked for').toBeDefined()
    const rows = last.rows as [number, number]
    const cols = last.cols as [number, number]
    expect(rows[0]).toBeLessThanOrEqual(17_000)
    expect(rows[1]).toBeGreaterThanOrEqual(17_800)
    expect(cols[0]).toBeLessThanOrEqual(18_000)
    expect(cols[1]).toBeGreaterThanOrEqual(18_800)
    expect(view.panel.block?.binsize ?? BIN, 'the finer block is on screen').toBeLessThan(320_000)

    // And the block that landed holds the view where it was: the columns used
    // to be pulled back inside the rows' square, 6 Mb towards the diagonal.
    const at = shown(view)
    expect(at.rows[0]).toBeCloseTo(170, 0)
    expect(at.rows[1]).toBeCloseTo(178, 0)
    expect(at.cols[0]).toBeCloseTo(180, 0)
    expect(at.cols[1]).toBeCloseTo(188, 0)
  })

  it('reads one square for both axes while the diagonal is in the view', async () => {
    const asked: Asked[] = []
    const view = open(asked)
    await settle()
    // Two megabases above the line: the diagonal crosses the view.
    show(view, [170, 178], [172, 180])
    await settle()
    const refine = asked.filter((request) => request.kind === 'matrix').slice(1)
    expect(refine.length).toBeGreaterThan(0)
    const last = refine[refine.length - 1]
    expect(last.cols).toEqual(last.rows)
    const square = last.rows as [number, number]
    expect(square[0]).toBeLessThanOrEqual(17_000)
    expect(square[1]).toBeGreaterThanOrEqual(18_000)
    // A block with a diagonal through it, so the turn is offered over it.
    const block = view.panel.block
    expect(block?.rowExtent).toEqual(block?.colExtent)
    const at = shown(view)
    expect(at.cols[0]).toBeCloseTo(172, 0)
    expect(at.rows[0]).toBeCloseTo(170, 0)
  })
})
