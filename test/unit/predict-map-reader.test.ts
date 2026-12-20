// @dev-feature predict
/**
 * The model as the file (SPECS §34.15).
 *
 * A predicted map is served to the map view by an object shaped like the
 * reader's worker, so what has to be right is the protocol: the bin table a
 * block is addressed in, the answers to `open` and `contigs`, the block
 * itself, and — the part worth the most — the refusals. A square of two
 * chromosomes is a question the model has never been asked, and a picture that
 * answered it would be an invention in the shape of data.
 */

import { describe, expect, it } from 'vitest'

import { contactGridOf } from '../../src/predict/contacts'
import {
  PredictedMapWorker,
  axisOf,
  binTable,
  contigOfBin,
  contigsResultFor,
  genomesResultFor,
  openResultFor,
  rangeFor,
  sequenceOf,
  type PredictedMapSpec,
} from '../../src/predict/mapReader'
import type { MatrixResult, OpenResult, WorkerResponse } from '../../src/worker/protocol'

const SPEC: PredictedMapSpec = {
  set: 'orca',
  title: 'Orca · H1-ESC · contact map (1 Mb)',
  // Two sequences, the second deliberately not a whole number of bins.
  contigs: [
    { name: 'chr21', length: 46_709_983 },
    { name: 'chr22', length: 50_818_468 },
  ],
  bin: 4_000,
  symmetric: true,
}

const grid = contactGridOf({ input: 1_000_000, output: 1_000_000, offset: 0, bin: 4_000 })

/** Every window of `contig` holding `value` everywhere, as the model would. */
function held(value: number): Map<number, Float32Array> {
  const out = new Map<number, Float32Array>()
  for (let k = 0; k < 120; k++) out.set(k, new Float32Array(grid.cells * grid.cells).fill(value))
  return out
}

/** Ask the worker one question and await the single response. */
async function ask(worker: PredictedMapWorker, request: Record<string, unknown>): Promise<WorkerResponse> {
  return await new Promise<WorkerResponse>((resolve) => {
    worker.onmessage = (event) => resolve(event.data)
    worker.postMessage({ id: 1, ...request })
  })
}

function workerFor(
  contacts = async () => ({ grid, held: held(Math.log(2)) }),
): PredictedMapWorker {
  return new PredictedMapWorker(SPEC, contacts as never, 'predicted:orca')
}

describe('the bin table a predicted map is read in', () => {
  const table = binTable(SPEC.contigs, SPEC.bin)

  it('cuts each sequence into whole bins, the last one short', () => {
    expect(table).toHaveLength(2)
    expect(table[0]!.from).toBe(0)
    // 46,709,983 / 4,000 is 11,677.5: twelve thousand short of a round number,
    // and the last bin covers what is left, as a cooler's does.
    expect(table[0]!.to).toBe(Math.ceil(46_709_983 / 4_000))
    expect(table[1]!.from).toBe(table[0]!.to)
  })

  it('lays them end to end, so a bin index means what it does in a cooler', () => {
    expect(contigOfBin(table, 0)?.name).toBe('chr21')
    expect(contigOfBin(table, table[0]!.to - 1)?.name).toBe('chr21')
    expect(contigOfBin(table, table[0]!.to)?.name).toBe('chr22')
    expect(contigOfBin(table, table[1]!.to)).toBeNull()
  })

  it('refuses an extent that crosses from one sequence into the next', () => {
    const answer = sequenceOf(table, [table[0]!.to - 2, table[0]!.to + 2])
    expect(typeof answer).toBe('string')
    if (typeof answer === 'string') {
      expect(answer).toContain('chr21')
      expect(answer).toContain('chr22')
      expect(answer).toMatch(/one sequence/)
    }
  })

  it('refuses an empty extent, and one past the end', () => {
    expect(typeof sequenceOf(table, [10, 10])).toBe('string')
    expect(typeof sequenceOf(table, [table[1]!.to, table[1]!.to + 5])).toBe('string')
  })
})

describe('the genomic edges of a block’s axis', () => {
  const table = binTable(SPEC.contigs, SPEC.bin)

  it('measure from the sequence’s own start, not the table’s', () => {
    const axis = axisOf(table, [table[1]!.from + 10, table[1]!.from + 14], SPEC.bin, 1)
    expect(typeof axis).not.toBe('string')
    if (typeof axis === 'string') return
    expect(axis.contig).toBe('chr22')
    // Bin 10 of chr22 is base 40,000 of chr22, not of the concatenation.
    expect(axis.edges[0]).toBe(40_000)
    expect(axis.edges[4]).toBe(56_000)
  })

  it('follow a pooled read, where a cell is several bins', () => {
    const axis = axisOf(table, [0, 40], SPEC.bin, 4)
    if (typeof axis === 'string') throw new Error(axis)
    expect(axis.edges).toHaveLength(11)
    expect(axis.edges[1]).toBe(16_000)
  })

  it('stop at the end of a short last sequence rather than running past it', () => {
    const last = table[1]!
    const axis = axisOf(table, [last.to - 2, last.to], SPEC.bin, 1)
    if (typeof axis === 'string') throw new Error(axis)
    expect(axis.edges[axis.edges.length - 1]).toBe(50_818_468)
  })
})

describe('what a predicted map says it is', () => {
  it('describes itself as a map at the model’s own resolution', () => {
    const open = openResultFor(SPEC, 'predicted:orca') as OpenResult
    expect(open.binsize).toBe(4_000)
    expect(open.nContigs).toBe(2)
    expect(open.nBins).toBe(binTable(SPEC.contigs, SPEC.bin)[1]!.to)
    expect(open.shape).toEqual([open.nBins, open.nBins])
    expect(open.layout.kind).toBe('cool')
  })

  it('offers no weights, because a prediction is already a ratio to expected', () => {
    const open = openResultFor(SPEC, 'predicted:orca') as OpenResult
    expect(open.hasWeights).toBe(false)
    expect(open.weightColumns).toEqual([])
    // And no sum or non-zero count: nothing was stored to count.
    expect(open.info.nnz).toBeNull()
    expect(open.info.sum).toBeNull()
    expect(open.sourceBytes).toBe(0)
  })

  it('offers no rungs and no cells: there is nothing to step between', () => {
    const open = openResultFor(SPEC, 'predicted:orca') as OpenResult
    expect(open.entries).toEqual([])
    expect(open.cells).toEqual([])
  })

  it('gives the reference’s own contigs table', () => {
    const contigs = contigsResultFor(SPEC)
    expect(contigs.table.data['name']).toEqual(['chr21', 'chr22'])
    expect([...(contigs.table.data['length'] as Float64Array)]).toEqual([46_709_983, 50_818_468])
  })
})

describe('the worker that answers for it', () => {
  it('answers open and contigs', async () => {
    const worker = workerFor()
    const open = await ask(worker, { kind: 'open', uri: 'predicted:orca' })
    expect(open.type).toBe('result')
    const contigs = await ask(worker, { kind: 'contigs' })
    expect(contigs.type).toBe('result')
  })

  it('answers a block with the shape and extents asked for', async () => {
    const worker = workerFor()
    const answer = await ask(worker, { kind: 'matrix', rows: [2_000, 2_060] })
    expect(answer.type).toBe('result')
    if (answer.type !== 'result') return
    const block = answer.payload as MatrixResult
    expect(block.nrows).toBe(60)
    expect(block.ncols).toBe(60)
    expect(block.rowExtent).toEqual([2_000, 2_060])
    expect(block.values).toHaveLength(3_600)
    // Every window said ×2, so every cell is the log of 2.
    expect(block.values[0]).toBeCloseTo(Math.log(2), 5)
    expect(block.rowGroups[0]?.label).toBe('chr21')
    expect(block.rowGroups[0]?.unitStart).toBe(0)
  })

  it('refuses a square of two different sequences, by name', async () => {
    const table = binTable(SPEC.contigs, SPEC.bin)
    const worker = workerFor()
    const answer = await ask(worker, {
      kind: 'matrix',
      rows: [10, 40],
      cols: [table[1]!.from + 10, table[1]!.from + 40],
    })
    expect(answer.type).toBe('error')
    if (answer.type !== 'error') return
    expect(answer.error.message).toContain('chr21')
    expect(answer.error.message).toContain('chr22')
  })

  it('refuses a circle: the model reads a straight window', async () => {
    const worker = workerFor()
    const answer = await ask(worker, { kind: 'matrix', rows: [10, 40], wrap: [0, 100] })
    expect(answer.type).toBe('error')
    if (answer.type !== 'error') return
    expect(answer.error.message).toMatch(/circle/)
  })

  it('refuses a question about a file, because there is no file', async () => {
    const worker = workerFor()
    const answer = await ask(worker, { kind: 'pairs' })
    expect(answer.type).toBe('error')
    if (answer.type !== 'error') return
    expect(answer.error.message).toMatch(/no file/)
  })

  it('says the model’s reach when a square is wholly beyond it', async () => {
    const worker = workerFor(async () => ({ grid, held: new Map() }))
    const answer = await ask(worker, { kind: 'matrix', rows: [2_000, 2_060] })
    expect(answer.type).toBe('error')
    if (answer.type !== 'error') return
    expect(answer.error.message).toMatch(/reach|could not be read/)
  })

  it('says so when the model has been closed under it', async () => {
    const worker = workerFor(async () => null as never)
    const answer = await ask(worker, { kind: 'matrix', rows: [2_000, 2_060] })
    expect(answer.type).toBe('error')
    if (answer.type !== 'error') return
    expect(answer.error.message).toMatch(/no longer open/)
  })
})

describe('a region string resolved to this map’s bins', () => {
  it('turns a window into the bins it touches', () => {
    const parsed = rangeFor(SPEC, 'chr21:31,500,000-32,500,000')
    expect(typeof parsed).not.toBe('string')
    if (typeof parsed === 'string') return
    expect(parsed.kind).toBe('contig')
    expect(parsed.label).toBe('chr21')
    // Half-open: the first bin the window touches, to one past the last.
    expect(parsed.extent).toEqual([31_500_000 / 4_000, 32_500_000 / 4_000])
  })

  it('measures a second sequence from its own place in the table', () => {
    const table = binTable(SPEC.contigs, SPEC.bin)
    const parsed = rangeFor(SPEC, 'chr22:0-40,000')
    if (typeof parsed === 'string') throw new Error(parsed)
    expect(parsed.extent).toEqual([table[1]!.from, table[1]!.from + 10])
  })

  it('takes a whole sequence where no window is given', () => {
    const table = binTable(SPEC.contigs, SPEC.bin)
    const parsed = rangeFor(SPEC, 'chr21')
    if (typeof parsed === 'string') throw new Error(parsed)
    expect(parsed.extent).toEqual([0, table[0]!.to])
  })

  it('clamps to the sequence rather than running past its end', () => {
    const table = binTable(SPEC.contigs, SPEC.bin)
    const parsed = rangeFor(SPEC, 'chr21:46,000,000-99,000,000')
    if (typeof parsed === 'string') throw new Error(parsed)
    expect(parsed.extent[1]).toBe(table[0]!.to)
  })

  it('refuses a name the reference does not have, and lists the ones it does', () => {
    const answer = rangeFor(SPEC, 'chrX:1-1000')
    expect(typeof answer).toBe('string')
    if (typeof answer === 'string') {
      expect(answer).toContain('chrX')
      expect(answer).toContain('chr21')
    }
  })

  it('is answered as the parsed range itself, not wrapped in a record', async () => {
    // The one that cost a browser run to find: `ResultMap['range']` is a
    // `ParsedRange`, and a caller destructuring `parsed.extent` off a wrapper
    // gets "undefined is not iterable" — a sentence that says nothing about
    // where it came from.
    const worker = workerFor()
    const answer = await ask(worker, { kind: 'range', range: 'chr21:0-40,000' })
    expect(answer.type).toBe('result')
    if (answer.type !== 'result') return
    const payload = answer.payload as { extent?: unknown; range?: unknown }
    expect(payload.range).toBeUndefined()
    expect(payload.extent).toEqual([0, 10])
  })
})

describe('the genomes table', () => {
  it('is empty, because a predicted map has no genome layer', () => {
    const genomes = genomesResultFor()
    expect(genomes.table.length).toBe(0)
    expect(genomes.display).toHaveLength(0)
  })

  it('is answered rather than refused: the router reads it on the way in', async () => {
    const worker = workerFor()
    const answer = await ask(worker, { kind: 'genomes' })
    expect(answer.type).toBe('result')
  })
})

describe('a map that is not symmetric', () => {
  const ASYMMETRIC: PredictedMapSpec = { ...SPEC, symmetric: false }

  it('is stored as a square, so both halves are drawn', () => {
    // Attention is row-normalised: what i gives j is not what j gives i, and
    // mirroring one triangle would state a direction the model never computed.
    expect(openResultFor(ASYMMETRIC, 'predicted:attn').info['storage-mode']).toBe('square')
    expect(openResultFor(SPEC, 'predicted:orca').info['storage-mode']).toBe('symmetric-upper')
  })
})
