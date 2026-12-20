/**
 * A 3D model as a map to browse (SPECS §34.17).
 *
 * *Model versus map* (§25.6) already turns a structure into squares: the
 * model's distances at the map's bins, and `1/dᵅ` beside them. They are
 * **figures** — a few hundred cells, drawn once, at one window, beside a map
 * that has to be open for the task to run at all. §34.15 made the thing that
 * was missing: a map view served by a computation rather than by a file. So
 * the same squares can now be the map itself, at every window, with the
 * navigation, the ladder, the readout, the tracks beside it and the PDF that
 * every other map gets — and with no contact map open at all, which is the
 * part that matters: a model read from a `.3dg` is a hypothesis about contacts
 * whether or not anyone has measured them.
 *
 * **What is drawn.** Two readings of the same geometry, chosen in the address:
 *
 * - `contacts` (the default) — `1/dᵅ`, α = 3. This is the reading that makes
 *   it a *map*: it runs the same way round as a contact map, so the colour
 *   scale, the log, P(s) and §34.14's lower triangle all mean what they mean
 *   everywhere else, and the picture can be put opposite a measured map
 *   without one of the two being upside down. α is the fractal-globule value
 *   and the task's own default; it is a pure power, so it scales every curve
 *   on a log axis and reorders nothing.
 * - `distance` — the distances themselves, in whatever units the file was
 *   written in (§25.6 claims no nanometre). Near is *small* here, which is the
 *   opposite of a contact map, and that is exactly why it is the reading a
 *   reader has to ask for by name.
 *
 * **Trans is answered, and that is the point.** §34.15 refuses a block whose
 * axes are two different sequences, because a window model has never been
 * asked what two chromosomes do to each other. A 3D model has: it places every
 * bead of every sequence in one space, so the distance from a bead of chrI to a
 * bead of chrII is a number the model actually gives. It is the one thing in
 * this app that can fill a whole-genome square from a model, so it does.
 *
 * **A coarsened cell is the mean of the fold, not the fold of the mean.**
 * §34.14's lesson, restated on different numbers: contacts add, so a cell
 * covering eight bins is the mean of `1/dᵅ` over the pairs it covers and never
 * `1/d(centroid, centroid)ᵅ`, which understates the near diagonal. Over a very
 * wide view the pairs are *sampled* rather than all visited — evenly spaced,
 * deterministic, and exact whenever the budget allows every one of them, which
 * is every view of a model small enough to need no pooling.
 */

import type { FeatureSet, StructureModel } from '../annotations/types'
import {
  type Binned,
  type ComputedAxis,
  type ComputedMapSpec,
  ComputedMapWorker,
  binTable,
  binsIn,
} from '../worker/computed'
import type { WorkerResponse } from '../worker/protocol'

/**
 * The address a structure's map is opened at.
 *
 * `structure:<id>`, `structure:<id>/<reading>`, `structure:<id>/<reading>/<hap>`
 * — positional and total, so a tail that means nothing falls back to the
 * defaults rather than failing to parse. The id is an annotation id (`a7`),
 * which is minted from a counter and never holds a slash.
 */
export const STRUCTURE_SCHEME = 'structure:'

/** Which of the two readings of the geometry a map is of. */
export type StructureReading = 'contacts' | 'distance'

/**
 * The exponent in `1/dᵅ`, fixed.
 *
 * The task offers it as a parameter because the task draws one picture and a
 * reader comparing it with a map may want to bend it. A *map* has no form to
 * set it in, and a pure power is the one transform that changes no ranking and
 * no O/E: it multiplies a log-log slope and nothing else. Three is the
 * fractal-globule value and `structuremap`'s own default, so the two agree.
 */
export const STRUCTURE_ALPHA = 3

/**
 * How many bin pairs one block may visit.
 *
 * At the pooled cell cap a block is 4,096 cells a side — sixteen million cells
 * — and visiting every bin pair behind them is not a thing a reader waits for.
 * The budget is spent as evenly as it goes: the samples per cell fall as the
 * cell count rises, and where it affords every bin the cell is exact. A yeast
 * model at its own bead spacing is a few hundred bins and never pooled at all,
 * so for it this constant never binds.
 */
const PAIR_BUDGET = 64e6

/** What a structure's map is of. */
export interface StructureMapSpec {
  /** The annotation row's id — the address this map is at. */
  id: string
  /** The row's label, which is the map's name. */
  label: string
  /** Which reading of the geometry. */
  reading: StructureReading
  /** The haplotype, or `-1` for a model with only one. */
  haplotype: number
  /** The haplotype's own name, where it has one. */
  haplotypeLabel: string
  /** The sequences the model covers, with the reach it covers of each. */
  contigs: ReadonlyArray<{ name: string; length: number }>
  /** The bead spacing, which is this map's one resolution. */
  bin: number
}

/** A point per bin of the whole table: where the model puts it, and how many beads said so. */
export interface BinPoints {
  x: Float64Array
  y: Float64Array
  z: Float64Array
  /** `0` where no bead of this haplotype landed in the bin. */
  present: Uint8Array
}

/** The address of a structure map, parsed. Any tail that means nothing is the default. */
export function parseStructureUri(uri: string): { id: string; reading: StructureReading; haplotype: number } {
  const rest = uri.startsWith(STRUCTURE_SCHEME) ? uri.slice(STRUCTURE_SCHEME.length) : uri
  const [id = '', reading = '', hap = ''] = rest.split('/')
  const haplotype = Number.parseInt(hap, 10)
  return {
    id,
    reading: reading === 'distance' ? 'distance' : 'contacts',
    haplotype: Number.isFinite(haplotype) && haplotype >= 0 ? haplotype : -1,
  }
}

/** The address for a row, a reading and a haplotype. */
export function structureUri(id: string, reading: StructureReading = 'contacts', haplotype = -1): string {
  if (haplotype >= 0) return `${STRUCTURE_SCHEME}${id}/${reading}/${haplotype}`
  if (reading !== 'contacts') return `${STRUCTURE_SCHEME}${id}/${reading}`
  return `${STRUCTURE_SCHEME}${id}`
}

/**
 * The sequences a model covers, and how far along each it reaches.
 *
 * **The model's own reach, not an assembly's lengths.** A `.3dg` of one cell
 * may stop two megabases short of a telomere, and a bin table that ran to the
 * chromosome's end would offer a reader a stretch of map the model has nothing
 * to say about. What it covers is what it is drawn over, rounded up to a whole
 * bead so the last bin is a bead and not a sliver.
 */
export function structureContigs(
  set: FeatureSet,
  haplotype: number,
  bin: number,
): Array<{ name: string; length: number }> {
  const model = set.model
  const out: Array<{ name: string; length: number }> = []
  for (const [c, name] of set.contigs.entries()) {
    let reach = 0
    for (let i = set.contigAt[c]; i < set.contigAt[c + 1]; i++) {
      if (model !== undefined && haplotype >= 0 && model.hap[i] !== haplotype) continue
      if (model !== undefined && !Number.isFinite(model.x[i])) continue
      if (set.end[i] > reach) reach = set.end[i]
    }
    if (reach <= 0) continue
    out.push({ name, length: Math.ceil(reach / bin) * bin })
  }
  return out
}

/**
 * Every bead placed on the bin table, one point to the bin.
 *
 * The mean of the beads whose middle falls in each bin — `binBeads`' own rule
 * (§25.6), over the whole table rather than one sequence, because a trans block
 * reads two of them. A bin no bead landed in is *absent* and not interpolated:
 * a distance to a place the model never modelled is not a number the model
 * gave.
 *
 * The whole model is four arrays over its bins — a 5,709-bead genome is 160 kB
 * — so every block afterwards is arithmetic with nothing to read and nothing to
 * wait for.
 */
export function pointsFor(
  set: FeatureSet,
  model: StructureModel,
  table: readonly Binned[],
  bin: number,
  haplotype: number,
): BinPoints {
  const n = binsIn(table)
  const x = new Float64Array(n)
  const y = new Float64Array(n)
  const z = new Float64Array(n)
  const count = new Int32Array(n)
  const place = new Map<string, Binned>()
  for (const entry of table) place.set(entry.name, entry)
  for (const [c, name] of set.contigs.entries()) {
    const entry = place.get(name)
    if (entry === undefined) continue
    for (let i = set.contigAt[c]; i < set.contigAt[c + 1]; i++) {
      if (haplotype >= 0 && model.hap[i] !== haplotype) continue
      if (!Number.isFinite(model.x[i]) || !Number.isFinite(model.y[i]) || !Number.isFinite(model.z[i])) continue
      const at = entry.from + Math.floor((set.start[i] + set.end[i]) / 2 / bin)
      if (at < entry.from || at >= entry.to) continue
      x[at] += model.x[i]
      y[at] += model.y[i]
      z[at] += model.z[i]
      count[at]++
    }
  }
  const present = new Uint8Array(n)
  for (let at = 0; at < n; at++) {
    if (count[at] === 0) continue
    x[at] /= count[at]
    y[at] /= count[at]
    z[at] /= count[at]
    present[at] = 1
  }
  return { x, y, z, present }
}

/**
 * How many bins of each cell to visit, given how many cells the block has.
 *
 * `perCell` where the budget affords all of them, which makes the cell exact;
 * otherwise as many as it affords, and never fewer than one. Evenly spaced and
 * centred, so a cell sampled once is sampled in its middle and the same view
 * always draws the same picture.
 */
export function samplesPerCell(cells: number, perCell: number): number {
  if (perCell <= 1 || cells <= 0) return 1
  const afford = Math.floor(Math.sqrt(PAIR_BUDGET / cells))
  return Math.max(1, Math.min(perCell, afford))
}

/** The global bin indices one axis visits, `samples` to the cell, row-major by cell. */
export function sampledBins(table: readonly Binned[], axis: ComputedAxis, samples: number): Int32Array {
  const cells = axis.contig.length
  const out = new Int32Array(cells * samples).fill(-1)
  const [from] = axis.extent
  for (let cell = 0; cell < cells; cell++) {
    const index = axis.contig[cell]
    if (index < 0) continue
    const entry = table[index]
    const first = from + cell * axis.perCell
    const last = Math.min(entry.to, first + axis.perCell)
    const span = last - first
    if (span <= 0) continue
    for (let s = 0; s < samples; s++) {
      const offset = Math.min(span - 1, Math.floor(((s + 0.5) * span) / samples))
      out[cell * samples + s] = first + offset
    }
  }
  return out
}

/**
 * Fill one block from the geometry.
 *
 * Every pair of sampled bins, the mean over the cell: of `1/dᵅ` for the
 * contact reading, of `d` for the distance one. A cell with no pair to average
 * is `NaN`, which is drawn transparent — including the diagonal of an unpooled
 * block, where the two bins are the same bin and a bead has no distance to
 * itself. It is the one place this map is blank, and it is blank because the
 * model is silent there rather than because the drawing failed.
 */
export function fillStructure(options: {
  table: readonly Binned[]
  points: BinPoints
  reading: StructureReading
  rows: ComputedAxis
  cols: ComputedAxis
  into: Float32Array
  alpha?: number
}): void {
  const { table, points, reading, rows, cols, into } = options
  const alpha = options.alpha ?? STRUCTURE_ALPHA
  const nrows = rows.contig.length
  const ncols = cols.contig.length
  const cells = Math.max(1, nrows * ncols)
  const samples = Math.max(samplesPerCell(cells, rows.perCell), samplesPerCell(cells, cols.perCell))
  const rowBins = sampledBins(table, rows, Math.min(samples, Math.max(1, rows.perCell)))
  const colBins = sampledBins(table, cols, Math.min(samples, Math.max(1, cols.perCell)))
  const rowEach = Math.max(1, rowBins.length / Math.max(1, nrows))
  const colEach = Math.max(1, colBins.length / Math.max(1, ncols))
  const { x, y, z, present } = points
  for (let r = 0; r < nrows; r++) {
    for (let c = 0; c < ncols; c++) {
      let sum = 0
      let n = 0
      for (let i = 0; i < rowEach; i++) {
        const a = rowBins[r * rowEach + i]
        if (a < 0 || present[a] === 0) continue
        for (let j = 0; j < colEach; j++) {
          const b = colBins[c * colEach + j]
          if (b < 0 || present[b] === 0) continue
          const d = Math.hypot(x[b] - x[a], y[b] - y[a], z[b] - z[a])
          if (reading === 'distance') {
            sum += d
            n++
            continue
          }
          // Two bins the model places at one point have no separation to turn
          // into a contact; they are left out rather than drawn as infinite.
          if (d <= 0) continue
          sum += 1 / d ** alpha
          n++
        }
      }
      into[r * ncols + c] = n === 0 ? Number.NaN : sum / n
    }
  }
}

/** What the generic reader is told about a structure's map. */
export function specFor(spec: StructureMapSpec): ComputedMapSpec {
  const reading = spec.reading === 'distance' ? 'distances' : `predicted contacts 1/d^${STRUCTURE_ALPHA}`
  const hap = spec.haplotypeLabel === '' ? '' : ` · ${spec.haplotypeLabel}`
  return {
    uri: structureUri(spec.id, spec.reading, spec.haplotype),
    title: `${spec.label}${hap} · ${reading}`,
    format: 'structure',
    contigs: spec.contigs,
    bin: spec.bin,
    // A distance is symmetric and so is any power of it, so the viewer may draw
    // one triangle and mirror it.
    symmetric: true,
    noFile: (kind) =>
      `A model's map is computed from its beads; there is no file behind it to be asked for ${kind}.`,
  }
}

/**
 * A reader's worker, answering from a 3D model.
 *
 * The generic computed reader (§34.17) with the fill only a structure can give.
 * Nothing is read and nothing is awaited: the beads were in memory before the
 * map was opened, so a pan is arithmetic and a block lands in the same frame it
 * was asked for.
 */
export class StructureMapWorker implements Pick<Worker, 'postMessage' | 'terminate'> {
  private readonly inner: ComputedMapWorker
  private readonly table: Binned[]
  private readonly points: BinPoints

  constructor(spec: StructureMapSpec, set: FeatureSet, model: StructureModel) {
    this.table = binTable(spec.contigs, spec.bin)
    this.points = pointsFor(set, model, this.table, spec.bin, spec.haplotype)
    const reading = spec.reading
    this.inner = new ComputedMapWorker(specFor(spec), ({ rows, cols, into }) => {
      fillStructure({ table: this.table, points: this.points, reading, rows, cols, into })
      return null
    })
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
}

/**
 * The spec for a loaded structure row, or `null` where there is nothing to draw.
 *
 * `null` is a row that is not a structure, a model with no finite coordinate,
 * and a haplotype the file does not have — each of which would otherwise be an
 * empty map rather than a refusal.
 */
export function structureSpecFor(options: {
  id: string
  label: string
  set: FeatureSet
  reading: StructureReading
  haplotype: number
}): StructureMapSpec | null {
  const model = options.set.model
  if (model === undefined) return null
  const many = model.haplotypes.length > 1
  const haplotype = many ? Math.max(0, Math.min(model.haplotypes.length - 1, options.haplotype)) : -1
  const bin = Math.max(1, Math.round(model.width))
  const contigs = structureContigs(options.set, haplotype, bin)
  if (contigs.length === 0) return null
  return {
    id: options.id,
    label: options.label,
    reading: options.reading,
    haplotype,
    haplotypeLabel: haplotype < 0 ? '' : (model.haplotypes[haplotype] ?? ''),
    contigs,
    bin,
  }
}
