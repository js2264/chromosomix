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
 */

import { parseRegionString } from '../metacooler/range'
import type { Extent, ParsedRange } from '../types'
import type {
  AxisGroup,
  ContigsResult,
  GenomesResult,
  MatrixResult,
  OpenResult,
  WorkerResponse,
} from '../worker/protocol'
import { fillContacts, reach, type Axis } from './contacts'
import type { Grid } from './grid'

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

/** One sequence's place in the bin table. */
interface Binned {
  name: string
  length: number
  /** First bin of this sequence. */
  from: number
  /** One past its last. */
  to: number
}

/**
 * The bin table a predicted map is read in.
 *
 * Every sequence cut into whole bins, the last one short where the length does
 * not divide — a cooler's own rule, so a reader who knows one knows this.
 */
export function binTable(contigs: ReadonlyArray<{ name: string; length: number }>, bin: number): Binned[] {
  const out: Binned[] = []
  let at = 0
  for (const contig of contigs) {
    const bins = Math.max(1, Math.ceil(contig.length / bin))
    out.push({ name: contig.name, length: contig.length, from: at, to: at + bins })
    at += bins
  }
  return out
}

/** The sequence a bin belongs to, or `null` past the end of the table. */
export function contigOfBin(table: readonly Binned[], bin: number): Binned | null {
  for (const entry of table) {
    if (bin >= entry.from && bin < entry.to) return entry
  }
  return null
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

/** The axis runs a block carries, which here is always one sequence. */
function groupsFor(table: readonly Binned[], extent: Extent, cells: number): AxisGroup[] {
  const sequence = sequenceOf(table, extent)
  if (typeof sequence === 'string') return []
  return [
    {
      label: sequence.name,
      name: sequence.name,
      start: 0,
      end: cells,
      unitStart: sequence.from,
      unitBin: sequence.from,
      unitLength: sequence.length,
    },
  ]
}

/**
 * The map a model describes, as an `open` answers it.
 *
 * `binsize` is the model's own, and `nBins` the reference cut into them. The
 * layout is a plain one-genome map: a predicted map has no cells, no weights,
 * no resolutions to step between, and saying so here is what keeps every
 * control that offers those from offering them.
 */
export function openResultFor(spec: PredictedMapSpec, uri: string): OpenResult {
  const table = binTable(spec.contigs, spec.bin)
  const nBins = table.length === 0 ? 0 : (table[table.length - 1]?.to ?? 0)
  return {
    uri,
    layout: { kind: 'cool', group: '/' },
    // The attribute block a cooler would carry, with this map's own answers
    // and `null` for the three a prediction has no number for: nothing is
    // stored, so there are no non-zeros and no sum, and the format is itself.
    info: {
      format: 'predicted',
      'format-url': null,
      'format-version': 1,
      'bin-size': spec.bin,
      'bin-type': 'fixed',
      ordering: null,
      assembly: null,
      'storage-mode': spec.symmetric ? 'symmetric-upper' : 'square',
      nbins: nBins,
      nnz: null,
      sum: null,
      ngenomes: null,
      ncontigs: spec.contigs.length,
    },
    metadata: { predicted: spec.title },
    binsize: spec.bin,
    shape: [nBins, nBins],
    nGenomes: 1,
    nContigs: spec.contigs.length,
    nBins,
    unassigned: null,
    displayExtent: [0, nBins],
    entries: [],
    entryGroup: '',
    cells: [],
    activeCells: [],
    cellNnz: null,
    hasGenomes: false,
    // No weights, and that is not a gap: a prediction is already a ratio to the
    // distance expected, which is what balancing a measured map is *for*.
    hasWeights: false,
    weightColumns: [],
    weightColumn: null,
    scoreColumns: [],
    sourceBytes: 0,
    contacts: null,
    // Nothing was read from anywhere. `local` is the nearer of the two: the
    // bytes this map is made of never left the machine, because there were
    // none.
    sourceKind: 'local',
  }
}

/**
 * A region string resolved to bins of this map, as `range` answers it.
 *
 * The same arithmetic a cooler's reader does, over the bin table this map was
 * given: the reference's sequences cut into the model's own bins. A name the
 * reference does not have is refused by name rather than resolved to the
 * nearest thing, which is the one way a map can be quietly wrong (§5.9).
 */
export function rangeFor(spec: PredictedMapSpec, text: string): ParsedRange | string {
  const table = binTable(spec.contigs, spec.bin)
  let name: string
  let from: number | null
  let to: number | null
  try {
    ;[name, from, to] = parseRegionString(text)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  const entry = table.find((contig) => contig.name === name)
  if (entry === undefined) {
    return `This reference has no sequence called ${name}. It has ${table.map((c) => c.name).join(', ')}.`
  }
  const start = Math.max(0, from ?? 0)
  const end = Math.min(entry.length, to ?? entry.length)
  if (!(end > start)) return `${text} is empty.`
  return {
    kind: 'contig',
    label: entry.name,
    // Half-open in bins, the first bin the window touches to one past the last.
    extent: [entry.from + Math.floor(start / spec.bin), entry.from + Math.ceil(end / spec.bin)],
  }
}

/**
 * The genomes table, which a predicted map has none of.
 *
 * Asked for all the same — the router reads it on the way to a region view —
 * so it is answered rather than refused: one empty table, nothing displayable,
 * no density. `hasGenomes` already said this; the empty answer is what saying
 * it twice looks like.
 */
export function genomesResultFor(): GenomesResult {
  return {
    table: { length: 0, columns: [], data: {} },
    display: new Int32Array(0),
    density: new Float64Array(0),
  }
}

/** The contigs table, which for a predicted map is the reference's own. */
export function contigsResultFor(spec: PredictedMapSpec): ContigsResult {
  const lengths = new Float64Array(spec.contigs.length)
  for (const [at, contig] of spec.contigs.entries()) lengths[at] = contig.length
  return {
    table: {
      length: spec.contigs.length,
      columns: ['name', 'length'],
      data: { name: spec.contigs.map((contig) => contig.name), length: lengths },
    },
  }
}

/**
 * A reader's worker, answering from a model.
 *
 * Shaped like a `Worker` because that is the seam `ReaderClient` takes one
 * through (`new ReaderClient(worker)`), which means its caching, its
 * correlation of ids and its cancellation all go on working unchanged — a
 * predicted map is a map that happens to be computed, not a second way of
 * being a map.
 */
export class PredictedMapWorker implements Pick<Worker, 'postMessage' | 'terminate'> {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  private readonly table: Binned[]

  constructor(
    private readonly spec: PredictedMapSpec,
    private readonly contacts: ContactsFor,
    private readonly uri: string,
  ) {
    this.table = binTable(spec.contigs, spec.bin)
  }

  postMessage(message: unknown): void {
    void this.handle(message as { id: number; kind: string } & Record<string, unknown>)
  }

  terminate(): void {
    this.onmessage = null
  }

  private reply(response: WorkerResponse): void {
    // Through a microtask, as a real worker's message is: a client that got its
    // answer inside its own `postMessage` would resolve before it had recorded
    // what it was waiting for.
    queueMicrotask(() => this.onmessage?.({ data: response } as MessageEvent<WorkerResponse>))
  }

  private fail(id: number, message: string): void {
    this.reply({ type: 'error', id, error: { name: 'ViewerError', message, code: 'unsupported', detail: {} } })
  }

  private async handle(request: { id: number; kind: string } & Record<string, unknown>): Promise<void> {
    const { id, kind } = request
    try {
      if (kind === 'open') {
        this.reply({ type: 'result', id, kind: 'open', payload: openResultFor(this.spec, this.uri) })
        return
      }
      if (kind === 'contigs') {
        this.reply({ type: 'result', id, kind: 'contigs', payload: contigsResultFor(this.spec) })
        return
      }
      if (kind === 'genomes') {
        this.reply({ type: 'result', id, kind: 'genomes', payload: genomesResultFor() })
        return
      }
      if (kind === 'range') {
        const parsed = rangeFor(this.spec, String(request.range ?? ''))
        if (typeof parsed === 'string') {
          this.fail(id, parsed)
          return
        }
        // The answer *is* the parsed range, not a record holding one.
        this.reply({ type: 'result', id, kind: 'range', payload: parsed })
        return
      }
      if (kind === 'matrix') {
        const payload = await this.matrix(request)
        if (typeof payload === 'string') {
          this.fail(id, payload)
          return
        }
        this.reply({ type: 'result', id, kind: 'matrix', payload })
        return
      }
      if (kind === 'cancel') {
        this.reply({ type: 'result', id, kind: 'cancel', payload: null })
        return
      }
      // Everything else a reader can be asked — a contigs table, a scan, a
      // pairs file, an export of stored pixels — is about a file, and there is
      // no file. Named rather than answered with an empty one.
      this.fail(
        id,
        `A predicted map answers for its own squares and nothing else; it has no file to be asked for ${String(kind)}.`,
      )
    } catch (error) {
      this.fail(id, error instanceof Error ? error.message : String(error))
    }
  }

  /** One block of the predicted square, or the sentence that refuses it. */
  private async matrix(
    request: Record<string, unknown>,
  ): Promise<MatrixResult | string> {
    const rows = request.rows as Extent
    const cols = (request.cols as Extent | undefined) ?? rows
    const perCell = Math.max(1, Math.floor((request.binsPerCell as number | undefined) ?? 1))
    if (request.wrap !== undefined) {
      return 'A predicted map has no circle to read round: the model reads a straight window of sequence.'
    }
    const rowAxis = axisOf(this.table, rows, this.spec.bin, perCell)
    if (typeof rowAxis === 'string') return rowAxis
    const colAxis = axisOf(this.table, cols, this.spec.bin, perCell)
    if (typeof colAxis === 'string') return colAxis
    if (rowAxis.contig !== colAxis.contig) {
      return (
        `This square is ${rowAxis.contig} against ${colAxis.contig}. A predicted map is read within one ` +
        'sequence: the model reads one window of one of them.'
      )
    }

    const from = Math.min(rowAxis.edges[0] ?? 0, colAxis.edges[0] ?? 0)
    const to = Math.max(
      rowAxis.edges[rowAxis.edges.length - 1] ?? 0,
      colAxis.edges[colAxis.edges.length - 1] ?? 0,
    )
    const answer = await this.contacts(this.spec.set, rowAxis.contig, from, to)
    if (answer === null) {
      return 'That model is no longer open. Run Predicted coverage again to make its squares.'
    }
    const nrows = rowAxis.edges.length - 1
    const ncols = colAxis.edges.length - 1
    const values = new Float32Array(nrows * ncols)
    const fill = fillContacts({ grid: answer.grid, rows: rowAxis, cols: colAxis, held: answer.held, into: values })
    if (fill.filled === 0) {
      const kb = Math.round(reach(answer.grid) / 1000).toLocaleString()
      return (
        `Nothing here is within the model's reach. It answers for pairs up to ${kb} kb apart, and ` +
        'everything in this square is further than that — or the window could not be read at all.'
      )
    }
    return {
      nrows,
      ncols,
      values,
      rowExtent: rows,
      colExtent: cols,
      rowGroups: groupsFor(this.table, rows, nrows),
      colGroups: groupsFor(this.table, cols, ncols),
      level: 'bin',
      ...(perCell === 1 ? {} : { binsPerCell: perCell }),
    }
  }
}
