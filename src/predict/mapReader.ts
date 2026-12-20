/**
 * The model *as the file* (SPECS §34.15).
 *
 * §34.14 put a predicted contact map under the diagonal of a map that was
 * already open. This is the other half: a square with no file behind it at
 * all. A reference and a checkpoint, and the picture is what the model says
 * the Hi-C would look like — no experiment, no cooler, nothing measured.
 *
 * **It is a reader, not a view.** The whole map view — navigation, the
 * resolution ladder, the turn, O/E, the colour scale, tracks beside it, the
 * PDF it exports — is written against one thing: a client that answers
 * `matrix`. So that is what this is. The predicted map is served by an object
 * shaped like the reader's worker, answering the same protocol from forward
 * passes instead of from HDF5, and `RegionView` cannot tell the difference
 * because there is no difference to tell: it gets `nrows × ncols` floats at
 * the extents it asked for, with the axis runs that describe them.
 *
 * **The bin table is the model's.** A cooler's bins come from its own file;
 * these come from the reference and the model's output bin — every sequence
 * cut into bins of `bin` bases, laid end to end, so a bin index means the same
 * kind of thing it means in a cooler and every coordinate the UI computes is
 * right without knowing where the numbers came from.
 *
 * **What it refuses, and why.** A block whose two axes are different
 * sequences, or either axis crossing from one sequence into the next: the 1 Mb
 * model reads one window of one sequence and has never been asked what two
 * chromosomes do to each other. A picture that answered would be an invention,
 * and an invention in the shape of data. Refused by name, which is what §10
 * asks of a refusal — the reader is told the model's reach rather than shown a
 * square of nothing.
 *
 * **The file-shaped half now lives elsewhere.** §34.17 wanted a second
 * computed map — a 3D model's distances — and everything in here that was
 * about *being a file* rather than about *being a prediction* was wanted
 * unchanged, so it moved to `worker/computed.ts`. What is left is the two
 * things only a prediction knows: the one-sequence reach, and the fill that
 * runs the forward passes.
 */

import type { Extent, ParsedRange } from '../types'
import {
  type Binned,
  type ComputedAxis,
  type ComputedMapSpec,
  ComputedMapWorker,
  binTable,
  contigIndexOfBin,
  contigOfBin,
  contigsResultFor as computedContigsResultFor,
  genomesResultFor,
  openResultFor as computedOpenResultFor,
  rangeFor as computedRangeFor,
} from '../worker/computed'
import type { ContigsResult, OpenResult, WorkerResponse } from '../worker/protocol'
import { fillContacts, reach, type Axis } from './contacts'
import type { Grid } from './grid'

export { binTable, contigOfBin, genomesResultFor }
export type { Binned }

/**
 * The address a predicted map is opened at: `predicted:` and the model's set.
 *
 * A scheme rather than a flag on the state, because what is open really is a
 * different map — its own bins, its own contigs table, its own resolution —
 * and everything that routes on a uri then routes this correctly without being
 * told about models: the breadcrumb, the tab, the link a reader copies.
 */
export const PREDICTED_SCHEME = 'predicted:'

/** What a predicted map is of. */
export interface PredictedMapSpec {
  /** The open model's set id, for asking it for squares. */
  set: string
  /** The checkpoint's title, which is the map's name. */
  title: string
  /** The reference's sequences, in the order they are binned. */
  contigs: ReadonlyArray<{ name: string; length: number }>
  /** The model's output bin, which is this map's resolution. */
  bin: number
  /**
   * Whether `a[i][j]` equals `a[j][i]`.
   *
   * A contact map is symmetric and the viewer may draw one triangle and mirror
   * it. **Attention is not** (§34.16): a row of it sums to one, so what *i*
   * gives *j* is not what *j* gives *i*, and mirroring would state a direction
   * the model never computed. Such a map is `square` instead, and the two
   * halves differ because the thing they show differs.
   */
  symmetric: boolean
}

/** The squares covering a stretch, as the session makes them. */
export type ContactsFor = (
  set: string,
  contig: string,
  start: number,
  end: number,
  onProgress?: (done: number, total: number) => void,
) => Promise<{ grid: Grid; held: Map<number, Float32Array> } | null>

/** What the generic reader is told about a predicted map. */
function specFor(spec: PredictedMapSpec, uri: string): ComputedMapSpec {
  return {
    uri,
    title: spec.title,
    format: 'predicted',
    contigs: spec.contigs,
    bin: spec.bin,
    symmetric: spec.symmetric,
    noFile: (kind) =>
      `A predicted map answers for its own squares and nothing else; it has no file to be asked for ${kind}.`,
  }
}

/**
 * The one sequence an extent lies in, or a sentence saying why there is not one.
 *
 * An extent that begins in one sequence and ends in another is not a window
 * this model can be asked about; neither is an empty one.
 */
export function sequenceOf(table: readonly Binned[], extent: Extent): Binned | string {
  const [from, to] = extent
  if (!(to > from)) return 'There is nothing in that window to predict.'
  const first = contigOfBin(table, from)
  const last = contigOfBin(table, to - 1)
  if (first === null || last === null) return 'That window runs past the end of the reference.'
  if (first.name !== last.name) {
    return (
      `That window runs from ${first.name} into ${last.name}. A predicted map is read within one ` +
      'sequence: the model reads one window of one of them and has never been asked what two do to each other.'
    )
  }
  return first
}

/** The genomic edges of a block's axis, from its bin extent. */
export function axisOf(table: readonly Binned[], extent: Extent, bin: number, perCell: number): Axis | string {
  const sequence = sequenceOf(table, extent)
  if (typeof sequence === 'string') return sequence
  const [from, to] = extent
  const cells = Math.ceil((to - from) / perCell)
  const edges = new Float64Array(cells + 1)
  for (let at = 0; at <= cells; at++) {
    edges[at] = Math.min(sequence.length, (from - sequence.from + at * perCell) * bin)
  }
  return { edges, contig: sequence.name }
}

/** The map a model describes, as an `open` answers it. */
export function openResultFor(spec: PredictedMapSpec, uri: string): OpenResult {
  return computedOpenResultFor(specFor(spec, uri))
}

/** A region string resolved to bins of this map, as `range` answers it. */
export function rangeFor(spec: PredictedMapSpec, text: string): ParsedRange | string {
  const answer = computedRangeFor(specFor(spec, ''), text)
  // One word of the generic refusal is wrong here: it is the *reference* that
  // has no such sequence, not a file, and a reader looking at a prediction has
  // a reference in mind rather than a map.
  return typeof answer === 'string' ? answer.replace('This map has no sequence', 'This reference has no sequence') : answer
}

/** The contigs table, which for a predicted map is the reference's own. */
export function contigsResultFor(spec: PredictedMapSpec): ContigsResult {
  return computedContigsResultFor(specFor(spec, ''))
}

/**
 * A reader's worker, answering from a model.
 *
 * The generic computed reader with the one fill only a prediction can supply:
 * the squares the session makes from forward passes, resampled onto the cells
 * the block asked for.
 */
export class PredictedMapWorker implements Pick<Worker, 'postMessage' | 'terminate'> {
  private readonly inner: ComputedMapWorker
  private readonly table: Binned[]

  constructor(
    private readonly spec: PredictedMapSpec,
    private readonly contacts: ContactsFor,
    uri: string,
  ) {
    this.table = binTable(spec.contigs, spec.bin)
    this.inner = new ComputedMapWorker(specFor(spec, uri), (block) => this.fill(block))
  }

  get onmessage(): ((event: MessageEvent<WorkerResponse>) => void) | null {
    return this.inner.onmessage
  }

  set onmessage(handler: ((event: MessageEvent<WorkerResponse>) => void) | null) {
    this.inner.onmessage = handler
  }

  get onerror(): ((event: ErrorEvent) => void) | null {
    return this.inner.onerror
  }

  set onerror(handler: ((event: ErrorEvent) => void) | null) {
    this.inner.onerror = handler
  }

  postMessage(message: unknown): void {
    this.inner.postMessage(message)
  }

  terminate(): void {
    this.inner.terminate()
  }

  /**
   * One block of the predicted square, or the sentence that refuses it.
   *
   * The generic axis is permissive — it will hand over a block spanning two
   * chromosomes — so the policy is checked here, where the reason for it is: a
   * window model reads one window of one sequence.
   */
  private async fill(block: { rows: ComputedAxis; cols: ComputedAxis; into: Float32Array }): Promise<string | null> {
    const rowAxis = axisOf(this.table, block.rows.extent, this.spec.bin, block.rows.perCell)
    if (typeof rowAxis === 'string') return rowAxis
    const colAxis = axisOf(this.table, block.cols.extent, this.spec.bin, block.cols.perCell)
    if (typeof colAxis === 'string') return colAxis
    if (rowAxis.contig !== colAxis.contig) {
      return (
        `This square is ${rowAxis.contig} against ${colAxis.contig}. A predicted map is read within one ` +
        'sequence: the model reads one window of one of them.'
      )
    }

    const from = Math.min(rowAxis.edges[0] ?? 0, colAxis.edges[0] ?? 0)
    const to = Math.max(rowAxis.edges[rowAxis.edges.length - 1] ?? 0, colAxis.edges[colAxis.edges.length - 1] ?? 0)
    const answer = await this.contacts(this.spec.set, rowAxis.contig, from, to)
    if (answer === null) {
      return 'That model is no longer open. Run Predicted coverage again to make its squares.'
    }
    const fill = fillContacts({
      grid: answer.grid,
      rows: rowAxis,
      cols: colAxis,
      held: answer.held,
      into: block.into,
    })
    if (fill.filled === 0) {
      const kb = Math.round(reach(answer.grid) / 1000).toLocaleString()
      return (
        `Nothing here is within the model's reach. It answers for pairs up to ${kb} kb apart, and ` +
        'everything in this square is further than that — or the window could not be read at all.'
      )
    }
    return null
  }
}

// Kept for the one caller that works in table indices rather than entries.
export { contigIndexOfBin }
