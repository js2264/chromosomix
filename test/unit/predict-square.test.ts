// @dev-feature predict
/**
 * The predicted square, as a block for the lower triangle (SPECS §34.14).
 *
 * The arithmetic of filling it is `predict-contacts.test.ts`'s. What is held
 * to here is the other half: which views a prediction may be drawn over at
 * all, and that the block it produces is the shape the compare path takes —
 * because a block of the wrong shape is not refused by anything downstream, it
 * is merged, and merged wrongly.
 */

import { describe, expect, it } from 'vitest'

import { squareAxes, type SquareRequest } from '../../src/ui/PredictedSquare'
import { alignable } from '../../src/render/compare'
import type { AxisGroup, MatrixResult } from '../../src/worker/protocol'

/** One sequence filling the axis, at bin level, starting at `unitStart`. */
function group(label: string, cells: number, unitStart = 0): AxisGroup {
  return { label, start: 0, end: cells, unitStart }
}

/** A block of `n × n` cells over one contig, opening at bin `from`. */
function blockOf(n: number, from: number, contig = 'chr21', colContig = contig): MatrixResult {
  return {
    nrows: n,
    ncols: n,
    values: new Float32Array(n * n),
    rowExtent: [from, from + n],
    colExtent: [from, from + n],
    rowGroups: [group(contig, n)],
    colGroups: [group(colContig, n)],
  } as unknown as MatrixResult
}

const BINSIZE = 10_000

function request(data: MatrixResult, over: Partial<SquareRequest> = {}): SquareRequest {
  return { set: 'orca', data, binsize: BINSIZE, level: 'bin', ...over }
}

describe('which views a prediction may be drawn over', () => {
  it('gives an edge per cell, in base pairs, from the block’s own ruler', () => {
    const axes = squareAxes(request(blockOf(100, 50)))
    expect(axes).not.toBeNull()
    if (axes === null) return
    expect(axes.rows.edges).toHaveLength(101)
    expect(axes.rows.contig).toBe('chr21')
    // Bin 50 of a 10 kb file is base 500,000, and each cell is a bin wide.
    expect(axes.rows.edges[0]).toBe(500_000)
    expect(axes.rows.edges[1]).toBe(510_000)
    expect(axes.rows.edges[100]).toBe(1_500_000)
  })

  it('measures from the contig’s own origin, not the block’s', () => {
    // A block that opens at bin 50 of a contig whose own bins start at 30:
    // the first cell is base (50 − 30) × 10 kb into that contig.
    const data = blockOf(10, 50)
    data.rowGroups = [group('chr21', 10, 30)]
    data.colGroups = [group('chr21', 10, 30)]
    const axes = squareAxes(request(data))
    expect(axes?.rows.edges[0]).toBe(200_000)
  })

  it('follows a pooled axis, where a cell is several bins', () => {
    const axes = squareAxes(request(blockOf(100, 0), { fraction: 4 }))
    // Four bins a cell: the cell is 40 kb, not 10.
    expect(axes?.rows.edges[1]).toBe(40_000)
  })

  it('refuses a square of two different sequences', () => {
    // A contact between two chromosomes is a question this model has never
    // been asked: it reads one window of one sequence.
    expect(squareAxes(request(blockOf(10, 0, 'chr21', 'chr22')))).toBeNull()
  })

  it('refuses an axis of several sequences', () => {
    const data = blockOf(10, 0)
    data.rowGroups = [group('chr21', 5), { label: 'chr22', start: 5, end: 10, unitStart: 0 }]
    expect(squareAxes(request(data))).toBeNull()
  })

  it('refuses a view above bin level, where a cell is a whole sequence', () => {
    expect(squareAxes(request(blockOf(10, 0), { level: 'contig' }))).toBeNull()
    expect(squareAxes(request(blockOf(10, 0), { level: 'genome' }))).toBeNull()
  })

  it('refuses a block with no bin size to measure with', () => {
    expect(squareAxes(request(blockOf(10, 0), { binsize: 0 }))).toBeNull()
  })
})

describe('the block a prediction becomes', () => {
  it('is alignable with the view it was made for, which is what merges it', () => {
    // The gate `MatrixPanel` puts the lower reading's operand through: same
    // shape, same position. A predicted block is the view with other values,
    // so it passes by construction — and this is the test that keeps it so.
    const data = blockOf(64, 100)
    const axes = squareAxes(request(data))
    expect(axes).not.toBeNull()
    const predicted = { ...data, values: new Float32Array(data.nrows * data.ncols) }
    expect(alignable(data, predicted)).toBe(true)
  })

  it('is not alignable with a block of another window, which is what refuses it', () => {
    const here = blockOf(64, 100)
    const elsewhere = blockOf(64, 500)
    expect(alignable(here, elsewhere)).toBe(false)
  })
})
