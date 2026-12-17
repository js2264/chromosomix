// @dev-feature predict
/**
 * What *the window on screen* means to a prediction (§34.7).
 *
 * The bug this exists for: at whole-genome zoom the view was named by the
 * sequence under its midpoint and clipped to it, which for S288c's 12.16 Mb is
 * chromosome X — so pressing **Run** on a freshly opened FASTA quietly
 * predicted all 745 kb of chromosome X, a minute of a laptop's GPU on a
 * sequence nobody had asked about. The estimate, meanwhile, had costed the
 * whole genome, so the two did not even describe the same work.
 *
 * Two questions, and the difference between them is the fix: *what shall I call
 * this view* (a label, always answerable) and *what region is this view* (a
 * computation, not always answerable).
 */

import { describe, expect, it } from 'vitest'

import { unitsToRange, unitsWithinOneContig } from '../../src/genome/assembly'
import type { Assembly } from '../../src/genome/assembly'
import { PREDICTED_TASK } from '../../src/analysis/tasks/predicted'
import { VIEW_CAP } from '../../src/predict/grid'
import type { AnalysisContext } from '../../src/analysis/types'

/** S288c as the demo carries it: sixteen chromosomes, 12.16 Mb. */
const LENGTHS: Array<[string, number]> = [
  ['I', 230_218],
  ['II', 813_184],
  ['III', 316_620],
  ['IV', 1_531_933],
  ['V', 576_874],
  ['VI', 270_161],
  ['VII', 1_090_940],
  ['VIII', 562_643],
  ['IX', 439_888],
  ['X', 745_751],
  ['XI', 666_816],
  ['XII', 1_078_177],
  ['XIII', 924_431],
  ['XIV', 784_333],
  ['XV', 1_091_291],
  ['XVI', 948_066],
]
const assembly = {
  contigs: LENGTHS.map(([name, length]) => ({ name, length })),
} as Assembly
const TOTAL = LENGTHS.reduce((sum, [, length]) => sum + length, 0)

describe('the view a prediction would run over', () => {
  it('is nothing at all over the whole genome, however the view is labelled', () => {
    // The label is still answerable, and still chromosome X — that is what it
    // is for, and it is not wrong.
    expect(unitsToRange(assembly, [0, TOTAL])?.contig).toBe('X')
    // The region is not. This is the whole bug in one line.
    expect(unitsWithinOneContig(assembly, [0, TOTAL])).toBeNull()
  })

  it('is nothing across a junction either', () => {
    const endOfI = 230_218
    expect(unitsWithinOneContig(assembly, [endOfI - 1000, endOfI + 1000])).toBeNull()
  })

  it('is the stretch itself when the view is inside one sequence', () => {
    const startOfX = LENGTHS.slice(0, 9).reduce((sum, [, length]) => sum + length, 0)
    expect(unitsWithinOneContig(assembly, [startOfX + 1000, startOfX + 3000])).toEqual({
      contig: 'X',
      start: 1000,
      end: 3000,
    })
    // Exactly one whole sequence is one sequence.
    expect(unitsWithinOneContig(assembly, [startOfX, startOfX + 745_751])).toEqual({
      contig: 'X',
      start: 0,
      end: 745_751,
    })
  })
})

/** A context with a reference loaded, a model chosen, and the given window. */
function context(window: { contig: string; start: number; end: number } | null): AnalysisContext {
  return {
    entries: [{ kind: 'sequence', id: 'ref' }],
    contigs: assembly.contigs,
    predict: { catalogue: '', checkpoints: [], tracks: [], window, tile: 1800 },
    framing: null,
  } as unknown as AnalysisContext
}

const params = { checkpoint: 'gcp-29', scope: 'window', tile: 1800 }

describe('a window-scoped run', () => {
  it('refuses a whole-genome view instead of predicting the middle of it', () => {
    const estimate = PREDICTED_TASK.estimate(context(null), params)
    expect(estimate.refusal).toMatch(/whole genome/i)
    expect(estimate.refusal).toMatch(/whole sequences/i)
  })

  it('refuses a window wider than a view fills in by itself', () => {
    const wide = { contig: 'X', start: 0, end: VIEW_CAP * 1800 + 1 }
    const estimate = PREDICTED_TASK.estimate(context(wide), params)
    expect(estimate.refusal).toMatch(/86\.4 kb/)
    expect(estimate.refusal).toMatch(/whole sequences/i)
  })

  it('costs a window it will take, and names the number of tiles', () => {
    const fits = { contig: 'X', start: 10_000, end: 10_000 + 20 * 1800 }
    const estimate = PREDICTED_TASK.estimate(context(fits), params)
    expect(estimate.refusal).toBeUndefined()
    expect(estimate.note).toMatch(/^20 windows/)
  })

  it('still costs whole sequences without a window on screen', () => {
    const estimate = PREDICTED_TASK.estimate(context(null), { ...params, scope: 'sequences' })
    expect(estimate.refusal).toBeUndefined()
    expect(estimate.note).toMatch(/windows of sequence/)
  })
})
