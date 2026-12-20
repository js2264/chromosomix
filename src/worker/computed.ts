/**
 * A map that is computed rather than read (SPECS §34.17).
 *
 * §34.15 made the first one: a contact map served by a model instead of by a
 * cooler, through an object shaped like the reader's worker, so that the whole
 * map view — navigation, the ladder, the turn, O/E, the colour scale, the PDF
 * — went on working with nothing behind it. That object was written against
 * one producer. There is now a second, and a third is easy to imagine, so the
 * file-shaped half of it lives here and the producer supplies the one thing
 * only it can: the numbers.
 *
 * **What this is, exactly.** Everything a reader is asked that is *about a
 * file* — its bin table, its contigs, the `open` attributes, resolving a
 * region string, refusing the questions a file would answer — computed from a
 * list of sequences and a bin size. What it is *not* is the values: those come
 * from one callback, {@link FillBlock}, handed the cells of both axes and the
 * array to write into.
 *
 * **The axes are general, the policy is not.** A block's axis here may cross
 * from one sequence into the next and the two axes may be different sequences,
 * because that is what a cooler's axis does and the generic half has no reason
 * to forbid it. Whether a particular producer can *answer* such a block is the
 * producer's own question — the sequence model of §34.15 cannot, a 3D model
 * can — so the refusal is written where the knowledge is, inside the fill, and
 * reaches the reader as the sentence that fill returns.
 */

import { parseRegionString } from '../metacooler/range'
import type { Extent, ParsedRange } from '../types'
import { idRuns } from './groups'
import type { AxisGroup, ContigsResult, GenomesResult, MatrixResult, OpenResult, WorkerResponse } from './protocol'

/**
 * The schemes a computed map is addressed under.
 *
 * Opaque addresses, not paths: `structure:a1/distance` has a slash in it and
 * no segment of it is a file name, so anything that treats a uri as a path has
 * to be told. One list, because the two places that need it — the router,
 * which must not go looking for bytes, and the tab label, which must not call
 * the last segment a file — would otherwise each keep their own and drift.
 */
export const COMPUTED_SCHEMES = ['predicted:', 'structure:'] as const

/** Whether a uri addresses a map that is computed rather than read. */
export function isComputedUri(uri: string): boolean {
  return COMPUTED_SCHEMES.some((scheme) => uri.startsWith(scheme))
}

/** What a computed map is of: the file-shaped facts, with no file. */
export interface ComputedMapSpec {
  /** The address it is open at, scheme and all. */
  uri: string
  /** Its name, which goes in `metadata` under {@link format}. */
  title: string
  /**
   * What `info.format` calls it — `predicted`, `structure`.
   *
   * It is read by anything that prints what kind of file is open, and it is the
   * one word that says this map was computed. A reader who exports the view
   * and comes back to it a year later should be able to tell.
   */
  format: string
  /** The sequences, in the order they are binned. */
  contigs: ReadonlyArray<{ name: string; length: number }>
  /** The bin size, which is this map's one resolution. */
  bin: number
  /**
   * Whether `a[i][j]` equals `a[j][i]`.
   *
   * A contact map is, and the viewer may then draw one triangle and mirror it.
   * Attention is not (§34.16): a row of it sums to one, so what *i* gives *j*
   * is not what *j* gives *i*. Such a map is `square`, and both halves are
   * drawn because they differ.
   */
  symmetric: boolean
  /**
   * What to say when asked a question only a file can answer — a scan, a pairs
   * file, an export of stored pixels. One sentence, naming what is missing
   * rather than returning an empty answer (§10).
   */
  noFile: (kind: string) => string
}

/** One axis of a block, a cell at a time, in the terms a producer computes in. */
export interface ComputedAxis {
  /** Index into {@link ComputedMapSpec.contigs}, per cell. */
  contig: Int32Array
  /** The first base this cell covers, within its own sequence. */
  start: Float64Array
  /** One past the last base it covers, within its own sequence. */
  end: Float64Array
  /** The bin extent the axis was asked for, for a producer that works in bins. */
  extent: Extent
  /** Bins to the cell: 1 at the file's own resolution. */
  perCell: number
}

/**
 * Fill one block, or refuse it in a sentence.
 *
 * `into` is `rows.contig.length × cols.contig.length` of `Float32Array`, row
 * major, and arrives zeroed; `NaN` is drawn transparent, which is how a cell
 * the producer has nothing for is said. The return is `null` when the block is
 * filled and a sentence when it is not — and the sentence is shown to the
 * reader, so it should name what was wrong with *this* block.
 */
export type FillBlock = (block: {
  rows: ComputedAxis
  cols: ComputedAxis
  into: Float32Array
}) => Promise<string | null> | (string | null)

/** One sequence's place in the bin table. */
export interface Binned {
  name: string
  length: number
  /** First bin of this sequence. */
  from: number
  /** One past its last. */
  to: number
}

/**
 * The bin table a computed map is read in.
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

/** How many bins the whole table holds. */
export function binsIn(table: readonly Binned[]): number {
  return table.length === 0 ? 0 : (table[table.length - 1]?.to ?? 0)
}

/** The sequence a bin belongs to, or `null` past the end of the table. */
export function contigOfBin(table: readonly Binned[], bin: number): Binned | null {
  for (const entry of table) {
    if (bin >= entry.from && bin < entry.to) return entry
  }
  return null
}

/** The index of the sequence a bin belongs to, or `-1`. */
export function contigIndexOfBin(table: readonly Binned[], bin: number): number {
  // Binary search: a whole-genome axis asks this once per cell, and a
  // metagenome's table is thousands of sequences long.
  let lo = 0
  let hi = table.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const entry = table[mid]
    if (bin < entry.from) hi = mid - 1
    else if (bin >= entry.to) lo = mid + 1
    else return mid
  }
  return -1
}

/**
 * The cells of one axis of a block: which sequence each is on, and the bases it
 * covers there.
 *
 * A cell that runs off the end of the table is dropped rather than invented, so
 * an axis asked past the last bin is shorter than it was asked for — and the
 * block says so in its own `nrows`, which is what the viewer draws.
 */
export function axisFor(table: readonly Binned[], extent: Extent, bin: number, perCell: number): ComputedAxis {
  const [from, to] = extent
  const cells = Math.max(0, Math.ceil((to - from) / perCell))
  const contig = new Int32Array(cells)
  const start = new Float64Array(cells)
  const end = new Float64Array(cells)
  for (let at = 0; at < cells; at++) {
    const first = from + at * perCell
    const index = contigIndexOfBin(table, first)
    contig[at] = index
    if (index < 0) {
      start[at] = Number.NaN
      end[at] = Number.NaN
      continue
    }
    const entry = table[index]
    // A cell never crosses a sequence boundary in base pairs: it is clipped to
    // the sequence its first bin is on, which is the same clipping a cooler's
    // own last bin gets.
    const last = Math.min(entry.to, first + perCell)
    start[at] = Math.min(entry.length, (first - entry.from) * bin)
    end[at] = Math.min(entry.length, (last - entry.from) * bin)
  }
  return { contig, start, end, extent, perCell }
}

/** The axis runs a block carries: one per stretch of the axis on one sequence. */
export function groupsFor(table: readonly Binned[], axis: ComputedAxis): AxisGroup[] {
  return idRuns(
    axis.contig,
    (id) => table[id]?.name ?? String(id),
    (id) => table[id]?.from ?? 0,
    (id) => table[id]?.length ?? 0,
    (id) => table[id]?.from ?? 0,
  )
}

/**
 * The map, as an `open` answers it.
 *
 * A plain one-genome map: no cells, no weights, no resolutions to step
 * between, and saying so here is what keeps every control that offers those
 * from offering them.
 */
export function openResultFor(spec: ComputedMapSpec): OpenResult {
  const table = binTable(spec.contigs, spec.bin)
  const nBins = binsIn(table)
  return {
    uri: spec.uri,
    layout: { kind: 'cool', group: '/' },
    // The attribute block a cooler would carry, with this map's own answers and
    // `null` for the ones a computed map has no number for: nothing is stored,
    // so there are no non-zeros and no sum.
    info: {
      format: spec.format,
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
    metadata: { [spec.format]: spec.title },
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
    // No weights, and that is not a gap: nothing here was sequenced, so there
    // is no coverage bias for a balancing to take out.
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
 * given. A name the reference does not have is refused by name rather than
 * resolved to the nearest thing, which is the one way a map can be quietly
 * wrong (§5.9).
 */
export function rangeFor(spec: ComputedMapSpec, text: string): ParsedRange | string {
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
    return `This map has no sequence called ${name}. It has ${table.map((c) => c.name).join(', ')}.`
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
 * The genomes table, which a computed map has none of.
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

/** The contigs table, which for a computed map is the sequence list it was given. */
export function contigsResultFor(spec: ComputedMapSpec): ContigsResult {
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
 * A reader that refuses everything it is asked, in one sentence.
 *
 * What a computed address resolves to when the thing that would compute it is
 * not here: a link to a predicted map opened in a tab that has run no model, a
 * model's map restored by a reload that did not restore the model.
 *
 * It exists because of what happens without it. A `predicted:` or `structure:`
 * uri with nothing behind it fell through to the reader that reads *files*,
 * which tried to fetch it, failed, and put up **That host will not let this
 * page read the file** over a paragraph about CORS and Content-Range — every
 * word of it true about something, and none of it about what was wrong. §10
 * asks a refusal to name what is wrong, and what is wrong is that the thing
 * that computes this map is not in this tab.
 */
export class AbsentMapWorker implements Pick<Worker, 'postMessage' | 'terminate'> {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  private stopped = false

  constructor(private readonly message: string) {}

  postMessage(message: unknown): void {
    const { id } = message as { id: number }
    queueMicrotask(() => {
      if (this.stopped) return
      this.onmessage?.({
        data: {
          type: 'error',
          id,
          error: { name: 'ViewerError', message: this.message, code: 'computed-map', detail: {} },
        },
      } as MessageEvent<WorkerResponse>)
    })
  }

  terminate(): void {
    this.stopped = true
    this.onmessage = null
  }
}

/**
 * A reader's worker, answering from a callback.
 *
 * Shaped like a `Worker` because that is the seam `ReaderClient` takes one
 * through (`new ReaderClient(worker)`), which means its caching, its
 * correlation of ids and its cancellation all go on working unchanged — a
 * computed map is a map that happens to be computed, not a second way of being
 * a map.
 */
export class ComputedMapWorker implements Pick<Worker, 'postMessage' | 'terminate'> {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  private readonly table: Binned[]
  private stopped = false

  constructor(
    private readonly spec: ComputedMapSpec,
    private readonly fill: FillBlock,
  ) {
    this.table = binTable(spec.contigs, spec.bin)
  }

  postMessage(message: unknown): void {
    void this.handle(message as { id: number; kind: string } & Record<string, unknown>)
  }

  terminate(): void {
    this.stopped = true
    this.onmessage = null
  }

  private reply(response: WorkerResponse): void {
    // Through a microtask, as a real worker's message is: a client that got its
    // answer inside its own `postMessage` would resolve before it had recorded
    // what it was waiting for.
    queueMicrotask(() => {
      if (!this.stopped) this.onmessage?.({ data: response } as MessageEvent<WorkerResponse>)
    })
  }

  private fail(id: number, message: string): void {
    this.reply({ type: 'error', id, error: { name: 'ViewerError', message, code: 'computed-map', detail: {} } })
  }

  private async handle(request: { id: number; kind: string } & Record<string, unknown>): Promise<void> {
    const { id, kind } = request
    try {
      if (kind === 'open') {
        this.reply({ type: 'result', id, kind: 'open', payload: openResultFor(this.spec) })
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
      // Everything else a reader can be asked — a scan, a pairs file, an export
      // of stored pixels — is about a file, and there is no file. Named rather
      // than answered with an empty one.
      this.fail(id, this.spec.noFile(String(kind)))
    } catch (error) {
      this.fail(id, error instanceof Error ? error.message : String(error))
    }
  }

  /** One block, or the sentence that refuses it. */
  private async matrix(request: Record<string, unknown>): Promise<MatrixResult | string> {
    const rowExtent = request.rows as Extent
    const colExtent = (request.cols as Extent | undefined) ?? rowExtent
    const perCell = Math.max(1, Math.floor((request.binsPerCell as number | undefined) ?? 1))
    if (request.wrap !== undefined) {
      return 'A computed map has no circle to read round: it is evaluated on a straight axis.'
    }
    const rows = axisFor(this.table, rowExtent, this.spec.bin, perCell)
    const cols = axisFor(this.table, colExtent, this.spec.bin, perCell)
    const nrows = rows.contig.length
    const ncols = cols.contig.length
    if (nrows === 0 || ncols === 0) return 'There is nothing in that window.'
    const values = new Float32Array(nrows * ncols)
    const refusal = await this.fill({ rows, cols, into: values })
    if (refusal !== null) return refusal
    return {
      nrows,
      ncols,
      values,
      rowExtent,
      colExtent,
      rowGroups: groupsFor(this.table, rows),
      colGroups: groupsFor(this.table, cols),
      level: 'bin',
      ...(perCell === 1 ? {} : { binsPerCell: perCell }),
    }
  }
}
