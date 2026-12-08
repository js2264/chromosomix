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
import type { TurnPresentation } from '@/ui/MatrixPanel'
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
        rowGroups: [{ label: 'chr4', start: 0, end: nrows, unitStart: 0, unitBin: 0, unitLength: BINS * BIN }],
        colGroups: [{ label: 'chr4', start: 0, end: ncols, unitStart: 0, unitBin: 0, unitLength: BINS * BIN }],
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

/** The turn as the session hands it over: a press writes `flip` and re-derives. */
function turnFor(view: () => RegionView, presses: boolean[]): TurnPresentation {
  const turn: TurnPresentation = {
    on: false,
    onChange: (on) => {
      presses.push(on)
      view().panel.rederive(undefined, undefined, { ...turn, on })
    },
  }
  return turn
}

function open(asked: Asked[], turn?: TurnPresentation): RegionView {
  const view = new RegionView({
    ...(turn === undefined ? {} : { turn }),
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

/** The picture row's two toggles: the turn, and the diagonal lock beside it. */
function toggles(view: RegionView): { turn: HTMLButtonElement; lock: HTMLButtonElement } {
  const buttons = [...view.panel.controlsEl.querySelectorAll<HTMLButtonElement>('button')]
  const turn = buttons.find((button) => (button.getAttribute('aria-label') ?? '').startsWith('Turn this map'))
  const lock = buttons.find((button) => (button.title ?? '').startsWith('Lock the view on the diagonal'))
  if (turn === undefined || lock === undefined) throw new Error('no turn or lock on the map')
  return { turn, lock }
}

/** Whether a block's two axes meet, in megabases of the open map. */
function meets(view: RegionView): boolean {
  const block = view.panel.block
  if (block === null) return false
  const per = (block.binsize ?? BIN) / 1e6
  const rows = [block.rowExtent[0] * per, block.rowExtent[1] * per]
  const cols = [block.colExtent[0] * per, block.colExtent[1] * per]
  return Math.max(rows[0], cols[0]) < Math.min(rows[1], cols[1])
}

/**
 * Let the refine forget every block but the one on screen, as a long browse
 * does once it has read more than it keeps: a press far off the diagonal then
 * has to read its way back.
 */
function forgetAllButShown(view: RegionView): void {
  const ladder = (view as unknown as { ladder: { held: Array<{ result: unknown }> } }).ladder
  ladder.held = ladder.held.filter((held) => held.result === view.panel.block)
}

describe('far off the diagonal of one sequence (§8.9, §17.2)', () => {
  it('offers the lock and the turn over a block with no diagonal in it', async () => {
    const presses: boolean[] = []
    let view: RegionView | null = null
    view = open([], turnFor(() => view as RegionView, presses))
    await settle()
    // 120–128 Mb against 180–188 Mb: sixty megabases above the line, so far
    // that no block read for the view comes near it.
    show(view, [120, 128], [180, 188])
    await settle()
    expect(meets(view), 'the block is read for the view, off the line').toBe(false)
    const { turn, lock } = toggles(view)
    expect(lock.disabled).toBe(false)
    expect(turn.disabled).toBe(false)
    expect(view.panel.canCentreOnDiagonal).toBe(true)
  })

  it('takes the lock onto the foot of the view, on a block it already holds', async () => {
    let view: RegionView | null = null
    view = open([], turnFor(() => view as RegionView, []))
    await settle()
    show(view, [120, 128], [180, 188])
    await settle()
    // Space, or the button: the lock is every map's, and the press is the store's.
    setDiagonalLocked(true)
    // The first block, the whole of chr4, is still held: the view is on the
    // line at once, on its cells.
    expect(meets(view)).toBe(true)
    await settle()
    // The foot of the view's centre (124, 184) on the line is 154 Mb: the view
    // goes there at the zoom it was at, eight megabases a side, and is held.
    const at = shown(view)
    expect((at.rows[0] + at.rows[1]) / 2).toBeCloseTo(154, 0)
    expect((at.cols[0] + at.cols[1]) / 2).toBeCloseTo(154, 0)
    expect(at.rows[1] - at.rows[0]).toBeCloseTo(8, 0)
    expect(at.cols[1] - at.cols[0]).toBeCloseTo(8, 0)
    expect(meets(view), 'a block with the diagonal in it').toBe(true)
    expect(view.panel.block?.binsize ?? BIN, 'read again finer for the view').toBeLessThan(320_000)
  })

  it('takes the lock by reading the way back where nothing held reaches it', async () => {
    const asked: Asked[] = []
    let view: RegionView | null = null
    view = open(asked, turnFor(() => view as RegionView, []))
    await settle()
    show(view, [120, 128], [180, 188])
    await settle()
    forgetAllButShown(view)
    const before = asked.length
    setDiagonalLocked(true)
    // Nothing yet: the read is on its way, and the view waits where it was.
    expect(shown(view).rows[0]).toBeCloseTo(120, 0)
    await settle()
    const at = shown(view)
    expect((at.rows[0] + at.rows[1]) / 2).toBeCloseTo(154, 0)
    expect((at.cols[0] + at.cols[1]) / 2).toBeCloseTo(154, 0)
    expect(at.cols[1] - at.cols[0]).toBeCloseTo(8, 0)
    // The read that brought it was one square on the line, round the foot.
    const reach = asked.slice(before).find((request) => request.kind === 'matrix')
    expect(reach?.cols).toEqual(reach?.rows)
    const square = reach?.rows as [number, number]
    expect(square[0]).toBeLessThanOrEqual(15_000)
    expect(square[1]).toBeGreaterThanOrEqual(15_800)
  })

  it('turns by reading the square the columns cut from the sequence, then turning', async () => {
    const presses: boolean[] = []
    let view: RegionView | null = null
    view = open([], turnFor(() => view as RegionView, presses))
    await settle()
    show(view, [120, 128], [180, 188])
    await settle()
    forgetAllButShown(view)
    toggles(view).turn.click()
    // Not turned on the press: the block in hand has no diagonal to turn on.
    expect(presses).toEqual([])
    await settle()
    expect(presses).toEqual([true])
    expect(view.panel.isTurned()).toBe(true)
    // The stretch across the view is kept, as a turn always keeps it.
    const at = shown(view)
    expect(at.cols[0]).toBeCloseTo(180, 0)
    expect(at.cols[1]).toBeCloseTo(188, 0)
  })

  it('turns nothing where the view is moved before the read lands', async () => {
    const presses: boolean[] = []
    let view: RegionView | null = null
    view = open([], turnFor(() => view as RegionView, presses))
    await settle()
    show(view, [120, 128], [180, 188])
    await settle()
    forgetAllButShown(view)
    toggles(view).turn.click()
    // Moved on before the square lands: the press was for where the view was.
    show(view, [121, 129], [180, 188])
    await settle()
    expect(presses).toEqual([])
    expect(view.panel.isTurned()).toBe(false)
    expect(shown(view).rows[0]).toBeCloseTo(121, 0)
  })
})
