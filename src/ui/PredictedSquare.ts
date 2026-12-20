/**
 * The predicted contact map, as a block the square can draw (SPECS §34.14).
 *
 * The lower-left triangle of a map takes a reading of its own (§5.10) — its
 * own score, its own O/E, its own scale — and the operand it derives from is a
 * block of values with the same shape and position as the upper triangle's.
 * That is all a predicted map has to be. `render/compare.ts` merges the two
 * across the diagonal, `render/heatmap.ts` colours and pools them, and neither
 * learns that a model exists: the prediction arrives as `nrows × ncols` floats
 * at the view's own extents, exactly as a second file's read would.
 *
 * What the prediction *is* lines up with it too. Orca answers in log fold over
 * the distance-expected background, and the viewer's own O/E reading of an
 * observed map computes that same quantity. So the comparison a reader gets is
 * between two numbers that mean the same thing, which is the whole reason this
 * belongs in a square rather than beside one.
 *
 * **Asked for, not awaited.** A square's values take forward passes to make —
 * two or three a view, a second or so each on a GPU — and a draw cannot wait
 * for them. So this holds what it has, hands that back immediately, and starts
 * what it lacks; the page redraws when the answer lands. The same bargain
 * `ui/MapDerivation.ts` strikes for a correlation, and for the same reason.
 */

import { contactNote, fillContacts, type Axis, type ContactFill } from '../predict/contacts'
import type { PredictSession } from '../predict/session'
import type { MatrixResult } from '../worker/protocol'
import { axisCoordsFor } from './blockAxes'

/** What a square needs to know to ask for a prediction over this view. */
export interface SquareRequest {
  /** The open model's set id. */
  set: string
  data: MatrixResult
  /** Bases a bin of the *file* covers, which the prediction is resampled onto. */
  binsize: number
  level: 'bin' | 'contig' | 'genome'
  /** Cells per bin where the axis is pooled; 1 on a dense block. */
  fraction?: number
}

/** A prediction in hand, and what it covers. */
export interface SquareValues {
  values: Float32Array
  fill: ContactFill
  /** The sentence under the key, or absent where the square is complete. */
  note: string | undefined
}

/**
 * The axes of a block, in base pairs, or `null` where there is no such thing.
 *
 * One sequence on each side at bin level and nothing else. A map of several
 * contigs, or of whole contigs as cells, is not refused out of caution: a
 * predicted contact between two chromosomes is a question this model has never
 * been asked — it reads one window of one sequence — and a picture that
 * answered it would be an invention. `axisCoordsFor` draws exactly this line
 * for the ruler, and the same line is right here.
 */
export function squareAxes(request: SquareRequest): { rows: Axis; cols: Axis } | null {
  const { data, binsize, level } = request
  const fraction = request.fraction ?? 1
  const rowCoords = axisCoordsFor(data.rowGroups, data.rowExtent, level, binsize, fraction)
  const colCoords = axisCoordsFor(data.colGroups, data.colExtent, level, binsize, fraction)
  if (rowCoords === null || colCoords === null) return null
  const rowContig = data.rowGroups[0]?.name ?? data.rowGroups[0]?.label ?? ''
  const colContig = data.colGroups[0]?.name ?? data.colGroups[0]?.label ?? ''
  if (rowContig === '' || rowContig !== colContig) return null
  const edgesOf = (n: number, coords: { bpPerCell: number; bpAtOrigin: number }): Float64Array => {
    const edges = new Float64Array(n + 1)
    for (let at = 0; at <= n; at++) edges[at] = coords.bpAtOrigin + at * coords.bpPerCell
    return edges
  }
  return {
    rows: { edges: edgesOf(data.nrows, rowCoords), contig: rowContig },
    cols: { edges: edgesOf(data.ncols, colCoords), contig: colContig },
  }
}

/** The key a held square is remembered under: the view, exactly. */
function keyOf(request: SquareRequest, rows: Axis, cols: Axis): string {
  const first = rows.edges[0] ?? 0
  const last = rows.edges[rows.edges.length - 1] ?? 0
  const colFirst = cols.edges[0] ?? 0
  const colLast = cols.edges[cols.edges.length - 1] ?? 0
  return [
    request.set,
    rows.contig,
    request.data.nrows,
    request.data.ncols,
    first,
    last,
    colFirst,
    colLast,
  ].join(':')
}

export class PredictedSquare {
  private held: { key: string; answer: SquareValues } | null = null
  private running: string | null = null
  /** Keys that produced nothing, so a draw does not ask for them every frame. */
  private readonly empty = new Set<string>()

  constructor(
    private readonly session: () => PredictSession | null,
    /** Called when an answer lands, so the page can draw it. */
    private readonly onReady: () => void,
    /** Called while a square is being made, for the note under the key. */
    private readonly onProgress?: (done: number, total: number) => void,
  ) {}

  /**
   * The prediction for this view, or `null` while it is being made.
   *
   * Asking starts the work; asking again for the same view does not start it
   * twice, and asking for a different one abandons nothing — the windows are
   * cached by the engine, so a pan back is free.
   */
  valuesFor(request: SquareRequest): SquareValues | null {
    const axes = squareAxes(request)
    if (axes === null) return null
    const key = keyOf(request, axes.rows, axes.cols)
    if (this.held?.key === key) return this.held.answer
    if (this.running !== key && !this.empty.has(key)) void this.start(key, request, axes)
    return null
  }

  /** Forget everything held: a model closed, a reference edited. */
  clear(): void {
    this.held = null
    this.running = null
    this.empty.clear()
  }

  private async start(key: string, request: SquareRequest, axes: { rows: Axis; cols: Axis }): Promise<void> {
    const session = this.session()
    if (session === null) return
    this.running = key
    try {
      const from = axes.rows.edges[0] ?? 0
      const to = axes.rows.edges[axes.rows.edges.length - 1] ?? 0
      const colFrom = axes.cols.edges[0] ?? 0
      const colTo = axes.cols.edges[axes.cols.edges.length - 1] ?? 0
      // Every window either axis touches: a cell needs both its coordinates
      // inside one window, and the two axes are different stretches off the
      // diagonal.
      const answer = await session.contacts(
        request.set,
        axes.rows.contig,
        Math.min(from, colFrom),
        Math.max(to, colTo),
        this.onProgress,
      )
      if (answer === null || answer.held.size === 0) {
        this.empty.add(key)
        return
      }
      const values = new Float32Array(request.data.nrows * request.data.ncols)
      const fill = fillContacts({
        grid: answer.grid,
        rows: axes.rows,
        cols: axes.cols,
        held: answer.held,
        into: values,
      })
      if (fill.filled === 0) {
        this.empty.add(key)
        return
      }
      // The block's own width, so the note can say the band in cells of *this*
      // picture rather than only in the model's kilobases.
      const note = contactNote(fill, answer.grid, request.data.nrows)
      this.held = { key, answer: { values, fill, note } }
      this.onReady()
    } catch {
      // A model that will not run says so through the task that opened it; a
      // square that cannot be made simply is not drawn, and the triangle is
      // the mirror it was before.
      this.empty.add(key)
    } finally {
      if (this.running === key) this.running = null
    }
  }
}
