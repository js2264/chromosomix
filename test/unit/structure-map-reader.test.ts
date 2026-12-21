/**
 * A 3D model as a map to browse (SPECS §34.17), and the computed reader under it.
 *
 * Two halves, tested apart. `worker/computed.ts` is the file-shaped one — a bin
 * table, an `open`, a region string, the refusals a thing with no file owes —
 * and §34.15's prediction and this model's distances both ride on it unchanged.
 * `structure/mapReader.ts` is the half only a model knows: where the beads are,
 * what a coarsened cell means, and the one thing a sequence model cannot answer
 * and this can — a square of one chromosome against another.
 */

import { describe, expect, it } from 'vitest'

import { parseG3d } from '@/annotations/g3d'
import {
  AbsentMapWorker,
  ComputedMapWorker,
  axisFor,
  binTable,
  binsIn,
  contigIndexOfBin,
  contigOfBin,
  COMPUTED_SCHEMES,
  contigsResultFor,
  genomesResultFor,
  groupsFor,
  isComputedUri,
  openResultFor,
  rangeFor,
  type ComputedMapSpec,
} from '@/worker/computed'
import {
  STRUCTURE_ALPHA,
  STRUCTURE_SCHEME,
  StructureMapWorker,
  fillStructure,
  parseStructureUri,
  pointsFor,
  sampledBins,
  samplesPerCell,
  structureContigs,
  structureSpecFor,
  structureUri,
} from '@/structure/mapReader'
import { beadsOf, binBeads, distanceMatrix } from '@/structure/versusMap'
import { PREDICTED_SCHEME } from '@/predict/mapReader'
import { fileBaseLabel } from '@/ui/labels'
import type { MatrixResult, OpenResult, WorkerResponse } from '@/worker/protocol'

// ---------------------------------------------------------------------------
// The computed reader
// ---------------------------------------------------------------------------

const SPEC: ComputedMapSpec = {
  uri: 'computed:test',
  title: 'A map with nothing behind it',
  format: 'computed',
  // The second length deliberately not a whole number of bins.
  contigs: [
    { name: 'chrA', length: 40_000 },
    { name: 'chrB', length: 25_000 },
  ],
  bin: 10_000,
  symmetric: true,
  noFile: (kind) => `No file here, so no ${kind}.`,
}

/** Ask a worker one question and await the single response. */
async function ask(
  worker: Pick<Worker, 'postMessage'> & { onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null },
  request: Record<string, unknown>,
): Promise<WorkerResponse> {
  return await new Promise<WorkerResponse>((resolve) => {
    worker.onmessage = (event) => resolve(event.data)
    worker.postMessage({ id: 1, ...request })
  })
}

describe('the bin table of a map with no file', () => {
  it('cuts each sequence into whole bins, the last one short', () => {
    const table = binTable(SPEC.contigs, SPEC.bin)
    expect(table.map((entry) => [entry.from, entry.to])).toEqual([
      [0, 4],
      [4, 7],
    ])
    expect(binsIn(table)).toBe(7)
  })

  it('gives a sequence shorter than one bin a bin all the same', () => {
    expect(binTable([{ name: 'tiny', length: 10 }], 10_000)).toEqual([
      { name: 'tiny', length: 10, from: 0, to: 1 },
    ])
  })

  it('finds the sequence a bin is on, and says so by index as well', () => {
    const table = binTable(SPEC.contigs, SPEC.bin)
    expect(contigOfBin(table, 0)?.name).toBe('chrA')
    expect(contigOfBin(table, 3)?.name).toBe('chrA')
    expect(contigOfBin(table, 4)?.name).toBe('chrB')
    expect(contigOfBin(table, 7)).toBeNull()
    expect(contigIndexOfBin(table, 0)).toBe(0)
    expect(contigIndexOfBin(table, 6)).toBe(1)
    expect(contigIndexOfBin(table, 7)).toBe(-1)
    expect(contigIndexOfBin(table, -1)).toBe(-1)
  })
})

describe('an axis of a computed block', () => {
  const table = binTable(SPEC.contigs, SPEC.bin)

  it('is a cell per bin at the file’s own resolution, clipped to the sequence', () => {
    const axis = axisFor(table, [0, 4], SPEC.bin, 1)
    expect(Array.from(axis.contig)).toEqual([0, 0, 0, 0])
    expect(Array.from(axis.start)).toEqual([0, 10_000, 20_000, 30_000])
    expect(Array.from(axis.end)).toEqual([10_000, 20_000, 30_000, 40_000])
  })

  it('clips the last cell of a sequence whose length does not divide', () => {
    const axis = axisFor(table, [4, 7], SPEC.bin, 1)
    expect(Array.from(axis.contig)).toEqual([1, 1, 1])
    expect(axis.end[2]).toBe(25_000)
  })

  it('crosses from one sequence into the next without complaint — the policy is not here', () => {
    const axis = axisFor(table, [3, 6], SPEC.bin, 1)
    expect(Array.from(axis.contig)).toEqual([0, 1, 1])
  })

  it('never lets a pooled cell straddle a boundary in base pairs', () => {
    const axis = axisFor(table, [0, 7], SPEC.bin, 4)
    // Two cells: bins 0–3 (all of chrA) and bins 4–7, whose first bin is chrB's.
    expect(Array.from(axis.contig)).toEqual([0, 1])
    expect(Array.from(axis.start)).toEqual([0, 0])
    expect(Array.from(axis.end)).toEqual([40_000, 25_000])
  })

  it('marks a cell past the end of the table rather than inventing one', () => {
    const axis = axisFor(table, [6, 9], SPEC.bin, 1)
    expect(Array.from(axis.contig)).toEqual([1, -1, -1])
    expect(Number.isNaN(axis.start[1])).toBe(true)
  })

  it('carries one run per stretch on one sequence, with where that sequence begins', () => {
    const groups = groupsFor(table, axisFor(table, [3, 6], SPEC.bin, 1))
    expect(groups.map((run) => [run.label, run.start, run.end])).toEqual([
      ['chrA', 0, 1],
      ['chrB', 1, 3],
    ])
    expect(groups[1].unitStart).toBe(4)
    expect(groups[1].unitBin).toBe(4)
    expect(groups[1].unitLength).toBe(25_000)
  })
})

describe('what a computed map says it is', () => {
  it('reports its own bins, its own sequences and no weights', () => {
    const open = openResultFor(SPEC)
    expect(open.nBins).toBe(7)
    expect(open.shape).toEqual([7, 7])
    expect(open.binsize).toBe(10_000)
    expect(open.hasWeights).toBe(false)
    expect(open.weightColumns).toEqual([])
    expect(open.cells).toEqual([])
    expect(open.sourceBytes).toBe(0)
    expect(open.sourceKind).toBe('local')
  })

  it('names the format it was given, and puts its title under that name', () => {
    const open = openResultFor(SPEC)
    expect(open.info.format).toBe('computed')
    expect(open.metadata).toEqual({ computed: 'A map with nothing behind it' })
  })

  it('is read as an upper triangle when symmetric and as a square when not', () => {
    expect(openResultFor(SPEC).info['storage-mode']).toBe('symmetric-upper')
    expect(openResultFor({ ...SPEC, symmetric: false }).info['storage-mode']).toBe('square')
  })

  it('has no non-zeros and no sum, because nothing is stored', () => {
    const open = openResultFor(SPEC)
    expect(open.info.nnz).toBeNull()
    expect(open.info.sum).toBeNull()
  })

  it('hands back its sequences as a contigs table, and an empty genomes one', () => {
    const contigs = contigsResultFor(SPEC)
    expect(contigs.table.data.name).toEqual(['chrA', 'chrB'])
    expect(Array.from(contigs.table.data.length as Float64Array)).toEqual([40_000, 25_000])
    expect(genomesResultFor().table.length).toBe(0)
  })
})

describe('a region string on a computed map', () => {
  it('resolves to the bins the window touches', () => {
    expect(rangeFor(SPEC, 'chrB:1-15,000')).toEqual({ kind: 'contig', label: 'chrB', extent: [4, 6] })
  })

  it('takes a bare sequence name as all of it', () => {
    expect(rangeFor(SPEC, 'chrA')).toEqual({ kind: 'contig', label: 'chrA', extent: [0, 4] })
  })

  it('refuses a name the map has not got, and lists the ones it has', () => {
    const answer = rangeFor(SPEC, 'chrZ')
    expect(typeof answer).toBe('string')
    expect(answer).toContain('chrZ')
    expect(answer).toContain('chrA, chrB')
  })
})

describe('the computed worker’s protocol', () => {
  const workerFor = (fill: ConstructorParameters<typeof ComputedMapWorker>[1] = () => null) =>
    new ComputedMapWorker(SPEC, fill)

  it('answers open, contigs and genomes', async () => {
    const worker = workerFor()
    expect((await ask(worker, { kind: 'open' })).type).toBe('result')
    expect((await ask(worker, { kind: 'contigs' })).type).toBe('result')
    expect((await ask(worker, { kind: 'genomes' })).type).toBe('result')
  })

  it('answers range with the parsed range itself, not a record holding one', async () => {
    const reply = await ask(workerFor(), { kind: 'range', range: 'chrA:1-20,000' })
    expect(reply.type).toBe('result')
    const payload = (reply as { payload: unknown }).payload
    expect(payload).toEqual({ kind: 'contig', label: 'chrA', extent: [0, 2] })
  })

  it('refuses every question only a file can answer, in the words it was given', async () => {
    const reply = await ask(workerFor(), { kind: 'pixels' })
    expect(reply.type).toBe('error')
    expect((reply as { error: { message: string } }).error.message).toBe('No file here, so no pixels.')
  })

  it('refuses a wrapped read: there is no circle to go round', async () => {
    const reply = await ask(workerFor(), { kind: 'matrix', rows: [0, 4], wrap: 4 })
    expect(reply.type).toBe('error')
    expect((reply as { error: { message: string } }).error.message).toContain('no circle')
  })

  it('hands the fill both axes and the array, and reports its shape', async () => {
    let seen: { nrows: number; ncols: number } | null = null
    const worker = workerFor(({ rows, cols, into }) => {
      seen = { nrows: rows.contig.length, ncols: cols.contig.length }
      into.fill(7)
      return null
    })
    const reply = await ask(worker, { kind: 'matrix', rows: [0, 4], cols: [4, 7] })
    expect(reply.type).toBe('result')
    const data = (reply as { payload: MatrixResult }).payload
    expect(seen).toEqual({ nrows: 4, ncols: 3 })
    expect([data.nrows, data.ncols]).toEqual([4, 3])
    expect(Array.from(data.values)).toEqual(Array.from({ length: 12 }, () => 7))
    expect(data.rowGroups[0].label).toBe('chrA')
    expect(data.colGroups[0].label).toBe('chrB')
  })

  it('passes a fill’s refusal through as the reader’s error', async () => {
    const reply = await ask(
      workerFor(() => 'This producer will not answer that.'),
      { kind: 'matrix', rows: [0, 4] },
    )
    expect(reply.type).toBe('error')
    expect((reply as { error: { message: string } }).error.message).toBe('This producer will not answer that.')
  })

  it('says binsPerCell only when it pooled', async () => {
    const plain = (await ask(workerFor(), { kind: 'matrix', rows: [0, 4] })) as { payload: MatrixResult }
    expect(plain.payload.binsPerCell).toBeUndefined()
    const pooled = (await ask(workerFor(), { kind: 'matrix', rows: [0, 7], binsPerCell: 4 })) as {
      payload: MatrixResult
    }
    expect(pooled.payload.binsPerCell).toBe(4)
  })

  it('refuses by name when nothing here can compute the map', async () => {
    // What this replaced: the address fell through to the reader that reads
    // files, which tried to fetch `structure:a1` and put up *That host will not
    // let this page read the file* over a paragraph about CORS — true about
    // something, and about nothing that had happened.
    const worker = new AbsentMapWorker('No 3D model is loaded here under that row.')
    for (const kind of ['open', 'contigs', 'matrix', 'range']) {
      const reply = await ask(worker, { kind })
      expect(reply.type).toBe('error')
      const error = (reply as { error: { message: string; code: string } }).error
      expect(error.message).toBe('No 3D model is loaded here under that row.')
      expect(error.code).toBe('computed-map')
    }
  })

  it('tells a computed refusal apart from a metacooler one, by its code', async () => {
    // `unsupported` carries advice about running the equivalent metacooler
    // command, which is the wrong help for a map that has no file at all.
    const reply = await ask(workerFor(), { kind: 'scan' })
    expect((reply as { error: { code: string } }).error.code).toBe('computed-map')
  })

  it('stops answering once terminated', async () => {
    const worker = workerFor()
    let heard = false
    worker.onmessage = () => {
      heard = true
    }
    worker.postMessage({ id: 1, kind: 'open' })
    worker.terminate()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(heard).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// The model's own half
// ---------------------------------------------------------------------------

/**
 * A straight chain of six 10 kb beads along x on chrA, and three on chrB that
 * sit five units away in y — so every chrA-against-chrB distance is a number
 * the model gives and no window model could.
 */
const MODEL = [
  'chrA 0 0 0 0',
  'chrA 10000 1 0 0',
  'chrA 20000 2 0 0',
  'chrA 30000 3 0 0',
  'chrA 40000 4 0 0',
  'chrA 50000 5 0 0',
  'chrB 0 0 5 0',
  'chrB 10000 1 5 0',
  'chrB 20000 2 5 0',
].join('\n')

function model() {
  const set = parseG3d(MODEL)
  if (set.model === undefined) throw new Error('no model')
  return { set, model: set.model }
}

describe('the address a model’s map is at', () => {
  it('round-trips the row, the reading and the haplotype', () => {
    expect(structureUri('a7')).toBe('structure:a7')
    expect(structureUri('a7', 'distance')).toBe('structure:a7/distance')
    expect(structureUri('a7', 'contacts', 1)).toBe('structure:a7/contacts/1')
    expect(parseStructureUri('structure:a7')).toEqual({ id: 'a7', reading: 'contacts', haplotype: -1 })
    expect(parseStructureUri('structure:a7/distance')).toEqual({ id: 'a7', reading: 'distance', haplotype: -1 })
    expect(parseStructureUri('structure:a7/contacts/1')).toEqual({ id: 'a7', reading: 'contacts', haplotype: 1 })
  })

  it('falls back to the defaults on a tail that means nothing, rather than failing to parse', () => {
    expect(parseStructureUri('structure:a7/sideways/banana')).toEqual({
      id: 'a7',
      reading: 'contacts',
      haplotype: -1,
    })
    expect(parseStructureUri(`${STRUCTURE_SCHEME}a7/distance/-3`).haplotype).toBe(-1)
  })
})

describe('the sequences a model covers', () => {
  it('reaches as far as its own last bead, rounded up to a whole bead', () => {
    const { set } = model()
    expect(structureContigs(set, -1, 10_000)).toEqual([
      { name: 'chrA', length: 60_000 },
      { name: 'chrB', length: 30_000 },
    ])
  })

  it('leaves out a sequence with no placed bead', () => {
    const set = parseG3d(['chrA 0 0 0 0', 'chrA 10000 1 0 0', 'chrB 0 nan nan nan'].join('\n'))
    expect(structureContigs(set, -1, 10_000).map((contig) => contig.name)).toEqual(['chrA'])
  })

  it('reads one haplotype of a phased file', () => {
    const phased = parseG3d(
      ['chr1 0 0 0 0 m', 'chr1 0 1 0 0 p', 'chr1 10000 0 1 0 m', 'chr1 20000 1 1 0 p'].join('\n'),
    )
    expect(structureContigs(phased, 0, 10_000)).toEqual([{ name: 'chr1', length: 20_000 }])
    expect(structureContigs(phased, 1, 10_000)).toEqual([{ name: 'chr1', length: 30_000 }])
  })
})

describe('the beads on the bin table', () => {
  it('places one point per bin, as the mean of the beads in it, over every sequence at once', () => {
    const { set, model: m } = model()
    const contigs = structureContigs(set, -1, 10_000)
    const table = binTable(contigs, 10_000)
    const points = pointsFor(set, m, table, 10_000, -1)
    expect(points.present).toHaveLength(9)
    expect(Array.from(points.present)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1])
    // chrA's beads run along x; chrB's sit at y = 5.
    expect(points.x[0]).toBeCloseTo(0)
    expect(points.x[5]).toBeCloseTo(5)
    expect(points.y[6]).toBeCloseTo(5)
  })

  it('agrees with binBeads, one sequence at a time', () => {
    const { set, model: m } = model()
    const table = binTable(structureContigs(set, -1, 10_000), 10_000)
    const points = pointsFor(set, m, table, 10_000, -1)
    const alone = binBeads(set, m, beadsOf(set, 'chrA', -1), 10_000, 6)
    for (let b = 0; b < 6; b++) {
      expect(points.x[b]).toBeCloseTo(alone.x[b])
      expect(points.present[b]).toBe(alone.present[b])
    }
  })

  it('leaves a bin no bead landed in absent rather than interpolated', () => {
    const gappy = parseG3d(['chrA 0 0 0 0', 'chrA 10000 1 0 0', 'chrA 30000 3 0 0'].join('\n'))
    const m = gappy.model
    if (m === undefined) throw new Error('no model')
    const table = binTable(structureContigs(gappy, -1, 10_000), 10_000)
    const points = pointsFor(gappy, m, table, 10_000, -1)
    expect(Array.from(points.present)).toEqual([1, 1, 0, 1])
  })
})

describe('how much of a cell is visited', () => {
  it('visits every bin of a cell where the budget affords it', () => {
    expect(samplesPerCell(100, 8)).toBe(8)
    expect(samplesPerCell(1, 1)).toBe(1)
  })

  it('falls to one bin a cell once the block is too big for them all', () => {
    expect(samplesPerCell(4096 * 4096, 64)).toBe(1)
  })

  it('never claims more samples than the cell has bins', () => {
    expect(samplesPerCell(4, 2)).toBe(2)
  })

  it('samples a cell’s bins centred and evenly, so one sample is its middle', () => {
    const table = binTable(SPEC.contigs, SPEC.bin)
    const axis = axisFor(table, [0, 4], SPEC.bin, 4)
    expect(Array.from(sampledBins(table, axis, 1))).toEqual([2])
    expect(Array.from(sampledBins(table, axis, 4))).toEqual([0, 1, 2, 3])
    expect(Array.from(sampledBins(table, axis, 2))).toEqual([1, 3])
  })

  it('never samples past the sequence a cell is on', () => {
    const table = binTable(SPEC.contigs, SPEC.bin)
    // chrB is three bins; a cell of four must not reach into nothing.
    const axis = axisFor(table, [4, 7], SPEC.bin, 4)
    expect(Array.from(sampledBins(table, axis, 4)).every((bin) => bin >= 4 && bin < 7)).toBe(true)
  })
})

describe('the two readings of the geometry', () => {
  const { set, model: m } = model()
  const contigs = structureContigs(set, -1, 10_000)
  const table = binTable(contigs, 10_000)
  const points = pointsFor(set, m, table, 10_000, -1)

  function square(reading: 'contacts' | 'distance', rows: [number, number], cols = rows, perCell = 1) {
    const rowAxis = axisFor(table, rows, 10_000, perCell)
    const colAxis = axisFor(table, cols, 10_000, perCell)
    const into = new Float32Array(rowAxis.contig.length * colAxis.contig.length)
    fillStructure({ table, points, reading, rows: rowAxis, cols: colAxis, into })
    return { values: into, nrows: rowAxis.contig.length, ncols: colAxis.contig.length }
  }

  it('gives back exactly the distance matrix, bin for bin', () => {
    const { values } = square('distance', [0, 6])
    const direct = distanceMatrix(binBeads(set, m, beadsOf(set, 'chrA', -1), 10_000, 6))
    for (let i = 0; i < direct.length; i++) expect(values[i]).toBeCloseTo(direct[i], 6)
  })

  it('reads contacts as one over the distance cubed', () => {
    const { values } = square('contacts', [0, 6])
    expect(STRUCTURE_ALPHA).toBe(3)
    // Beads one unit apart along x: the neighbour of bin 0 is at distance 1.
    expect(values[0 * 6 + 1]).toBeCloseTo(1, 6)
    expect(values[0 * 6 + 2]).toBeCloseTo(1 / 8, 6)
    expect(values[0 * 6 + 3]).toBeCloseTo(1 / 27, 6)
  })

  it('is symmetric in both readings', () => {
    for (const reading of ['contacts', 'distance'] as const) {
      const { values, ncols } = square(reading, [0, 6])
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 6; c++) {
          // The diagonal of a contact reading is blank at both ends of the
          // comparison, which is the same answer either way round.
          if (r === c) continue
          expect(values[r * ncols + c]).toBeCloseTo(values[c * ncols + r], 6)
        }
      }
    }
  })

  it('leaves the diagonal of a contact reading blank: a bead has no distance to itself', () => {
    const { values, ncols } = square('contacts', [0, 6])
    for (let r = 0; r < 6; r++) expect(Number.isNaN(values[r * ncols + r])).toBe(true)
    // The distance reading has a number there, and it is zero.
    const distance = square('distance', [0, 6])
    for (let r = 0; r < 6; r++) expect(distance.values[r * distance.ncols + r]).toBe(0)
  })

  it('leaves a cell against an absent bin blank', () => {
    const gappy = parseG3d(['chrA 0 0 0 0', 'chrA 10000 1 0 0', 'chrA 30000 3 0 0'].join('\n'))
    const gm = gappy.model
    if (gm === undefined) throw new Error('no model')
    const gapTable = binTable(structureContigs(gappy, -1, 10_000), 10_000)
    const gapPoints = pointsFor(gappy, gm, gapTable, 10_000, -1)
    const axis = axisFor(gapTable, [0, 4], 10_000, 1)
    const into = new Float32Array(16)
    fillStructure({ table: gapTable, points: gapPoints, reading: 'distance', rows: axis, cols: axis, into })
    for (let r = 0; r < 4; r++) expect(Number.isNaN(into[r * 4 + 2])).toBe(true)
  })
})

describe('what only a 3D model can answer', () => {
  const { set, model: m } = model()
  const table = binTable(structureContigs(set, -1, 10_000), 10_000)
  const points = pointsFor(set, m, table, 10_000, -1)

  it('fills a square of one chromosome against another', () => {
    const rows = axisFor(table, [0, 6], 10_000, 1)
    const cols = axisFor(table, [6, 9], 10_000, 1)
    const into = new Float32Array(18)
    fillStructure({ table, points, reading: 'distance', rows, cols, into })
    expect(Array.from(into).every((value) => Number.isFinite(value))).toBe(true)
    // chrA bin 0 is at the origin; chrB bin 0 is five units away in y.
    expect(into[0]).toBeCloseTo(5, 6)
    // chrA bin 3 is at x = 3, so hypot(3, 5).
    expect(into[3 * 3 + 0]).toBeCloseTo(Math.hypot(3, 5), 6)
  })

  it('fills a block that crosses from one sequence into the next on both axes', () => {
    const axis = axisFor(table, [4, 8], 10_000, 1)
    const into = new Float32Array(16)
    fillStructure({ table, points, reading: 'distance', rows: axis, cols: axis, into })
    expect(Array.from(into).every((value) => Number.isFinite(value))).toBe(true)
  })
})

describe('a coarsened cell', () => {
  const { set, model: m } = model()
  const table = binTable(structureContigs(set, -1, 10_000), 10_000)
  const points = pointsFor(set, m, table, 10_000, -1)

  it('is the mean of the fold, not the fold of the mean', () => {
    const axis = axisFor(table, [0, 4], 10_000, 2)
    const into = new Float32Array(4)
    fillStructure({ table, points, reading: 'contacts', rows: axis, cols: axis, into })
    // Cell 0 is bins 0–1 (x = 0, 1); cell 1 is bins 2–3 (x = 2, 3). The four
    // pairs between them are 1, 2, 2 and 3 units apart.
    const meanOfFold = (1 / 1 ** 3 + 1 / 2 ** 3 + 1 / 2 ** 3 + 1 / 3 ** 3) / 4
    expect(into[1]).toBeCloseTo(meanOfFold, 6)
    // And the cheap answer, which it is not: the centroids are two apart.
    const foldOfMean = 1 / 2 ** 3
    expect(into[1]).not.toBeCloseTo(foldOfMean, 3)
    expect(into[1]).toBeGreaterThan(foldOfMean)
  })

  it('averages the distances themselves for the distance reading', () => {
    const axis = axisFor(table, [0, 4], 10_000, 2)
    const into = new Float32Array(4)
    fillStructure({ table, points, reading: 'distance', rows: axis, cols: axis, into })
    expect(into[1]).toBeCloseTo((1 + 2 + 2 + 3) / 4, 6)
    // The diagonal cell holds one real pair out of four — the two bins against
    // each other, both ways — and the two self-pairs, which are zero.
    expect(into[0]).toBeCloseTo((0 + 1 + 1 + 0) / 4, 6)
  })
})

describe('a model’s map, end to end', () => {
  function workerFor(reading: 'contacts' | 'distance' = 'contacts', haplotype = -1) {
    const { set, model: m } = model()
    const spec = structureSpecFor({ id: 'a7', label: 'cell 1', set, reading, haplotype })
    if (spec === null) throw new Error('no spec')
    return { worker: new StructureMapWorker(spec, set, m), spec }
  }

  it('opens as a map of the model’s own bins and sequences', async () => {
    const { worker, spec } = workerFor()
    expect(spec.bin).toBe(10_000)
    const reply = (await ask(worker, { kind: 'open' })) as { payload: OpenResult }
    expect(reply.payload.binsize).toBe(10_000)
    expect(reply.payload.nBins).toBe(9)
    expect(reply.payload.nContigs).toBe(2)
    expect(reply.payload.info.format).toBe('structure')
    expect(reply.payload.info['storage-mode']).toBe('symmetric-upper')
    expect(reply.payload.metadata).toEqual({ structure: 'cell 1 · predicted contacts 1/d^3' })
  })

  it('names the reading in its title', async () => {
    const { worker } = workerFor('distance')
    const reply = (await ask(worker, { kind: 'open' })) as { payload: OpenResult }
    expect(reply.payload.metadata).toEqual({ structure: 'cell 1 · distances' })
    expect(reply.payload.uri).toBe('structure:a7/distance')
  })

  it('answers a block with no await anywhere behind it', async () => {
    const { worker } = workerFor('distance')
    const reply = (await ask(worker, { kind: 'matrix', rows: [0, 6] })) as { payload: MatrixResult }
    expect([reply.payload.nrows, reply.payload.ncols]).toEqual([6, 6])
    expect(reply.payload.values[0 * 6 + 1]).toBeCloseTo(1, 6)
    expect(reply.payload.rowGroups[0].label).toBe('chrA')
  })

  it('refuses the questions a file would answer, naming the beads instead', async () => {
    const { worker } = workerFor()
    const reply = await ask(worker, { kind: 'scan' })
    expect(reply.type).toBe('error')
    expect((reply as { error: { message: string } }).error.message).toContain('computed from its beads')
  })
})

describe('the spec a row yields', () => {
  it('refuses a row that is not a structure', () => {
    const set = parseG3d('chrA 0 0 0 0')
    const bare = { ...set, model: undefined }
    expect(structureSpecFor({ id: 'a1', label: 'x', set: bare, reading: 'contacts', haplotype: -1 })).toBeNull()
  })

  it('refuses a model with nothing placed', () => {
    // A file whose every bead is `nan` is refused by the parser itself, so the
    // case this guards against is a model that lost its places afterwards — a
    // row detached across a reload (§25.7).
    const set = parseG3d(['chrA 0 0 0 0', 'chrA 10000 1 0 0'].join('\n'))
    const model = set.model
    if (model === undefined) throw new Error('no model')
    model.x.fill(Number.NaN)
    expect(structureSpecFor({ id: 'a1', label: 'x', set, reading: 'contacts', haplotype: -1 })).toBeNull()
  })

  it('carries a phased model’s haplotype name, and clamps one the file has not got', () => {
    const phased = parseG3d(['chr1 0 0 0 0 m', 'chr1 0 1 0 0 p', 'chr1 10000 0 1 0 m'].join('\n'))
    const spec = structureSpecFor({ id: 'a1', label: 'cell', set: phased, reading: 'contacts', haplotype: 1 })
    expect(spec?.haplotype).toBe(1)
    // `m` and `p` are the file's shorthand; the parser spells them out.
    expect(spec?.haplotypeLabel).toBe('paternal')
    const clamped = structureSpecFor({ id: 'a1', label: 'cell', set: phased, reading: 'contacts', haplotype: 9 })
    expect(clamped?.haplotype).toBe(1)
  })

  it('leaves an unphased model with no haplotype at all', () => {
    const { set } = model()
    const spec = structureSpecFor({ id: 'a1', label: 'cell', set, reading: 'contacts', haplotype: 3 })
    expect(spec?.haplotype).toBe(-1)
    expect(spec?.haplotypeLabel).toBe('')
  })
})

describe('the schemes a computed map is addressed under', () => {
  it('holds both of them, so the router and the tab label agree', () => {
    expect([...COMPUTED_SCHEMES]).toEqual(['predicted:', 'structure:'])
    expect(COMPUTED_SCHEMES).toContain(STRUCTURE_SCHEME)
    expect(COMPUTED_SCHEMES).toContain(PREDICTED_SCHEME)
    expect(isComputedUri('structure:a1/distance')).toBe(true)
    expect(isComputedUri('predicted:orca')).toBe(true)
    expect(isComputedUri('https://example.org/a.mcool')).toBe(false)
  })

  it('keeps such an address whole in a tab label, slash and all', () => {
    // Taking the last segment named the tab `distance`: a word that says
    // neither which model nor that it is a model.
    expect(fileBaseLabel('structure:a1/distance')).toBe('structure:a1/distance')
    expect(fileBaseLabel('predicted:orca')).toBe('predicted:orca')
    expect(fileBaseLabel('https://example.org/data/a.mcool')).toBe('a.mcool')
  })
})
