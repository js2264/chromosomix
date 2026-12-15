/**
 * Which rung answers a balanced read of one with no weights (§2,
 * `worker/weighed.ts`).
 *
 * Two ladders the lab has met. The E. coli micro-C `.mcool`, opened at 200 bp,
 * balanced 100 bp to 10 kb and not its 10 bp: a read of the 10 bp rung is
 * answered by the 100 bp one above it, as it always was. And a micro-C ladder
 * laddered 10 bp to 1 kb as this app writes one from a `.pairs`, then balanced
 * at 10, 20 and 50 bp only — opened at 50 bp, so balanced counts are on — whose
 * first picture of a chromosome, read at 1 kb, was the error page: nothing
 * above 1 kb has weights, and the read now goes down to the 50 bp rung, summed
 * to the 1 kb cell it asked for.
 */

import { describe, expect, it } from 'vitest'

import { ViewerError } from '@/errors'
import { unweightedRefusal, weighedRung, type LadderRung } from '@/worker/weighed'

/** A ladder of bin sizes, as the worker lists an `.mcool`'s entries. */
function ladderOf(sizes: readonly number[]): LadderRung[] {
  return sizes.map((binsize) => ({ name: String(binsize), binsize }))
}

/** `weighted` over a set of balanced bin sizes, and the rungs it was asked about, in order. */
function weightsAt(balanced: readonly number[]): { weighted(rung: LadderRung): Promise<boolean>; asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    weighted: async (rung) => {
      asked.push(rung.name)
      return balanced.includes(rung.binsize)
    },
  }
}

const MICRO_C = ladderOf([10, 20, 50, 100, 200, 500, 1000])
const ECOLI = ladderOf([10, 100, 200, 500, 1000, 2000, 5000, 10000])

describe('the rung a balanced read of an unbalanced rung is answered from', () => {
  it('is the nearest coarser one with weights, the pooling asked for carried onto it', async () => {
    const weights = weightsAt([100, 200, 500, 1000, 2000, 5000, 10000])
    const answer = await weighedRung({
      asked: { name: '10', binsize: 10 },
      ladder: ECOLI,
      open: 200,
      weighted: weights.weighted,
    })
    expect(answer).toEqual({ rung: { name: '100', binsize: 100 }, binsPerCell: 1, skipped: ['10'] })
    // Asked of the 100 bp rung and of nothing past it.
    expect(weights.asked).toEqual(['100'])
    // Forty 10 bp bins a cell are four 100 bp ones.
    expect((await weighedRung({ asked: { name: '10', binsize: 10 }, binsPerCell: 40, ladder: ECOLI, open: 200, weighted: weightsAt([100]).weighted })).binsPerCell).toBe(4)
  })

  it('steps over every coarser rung with no weights, and names each', async () => {
    const weights = weightsAt([10, 20, 50, 1000])
    const answer = await weighedRung({
      asked: { name: '100', binsize: 100 },
      binsPerCell: 30,
      ladder: MICRO_C,
      open: 50,
      weighted: weights.weighted,
    })
    expect(answer.rung).toEqual({ name: '1000', binsize: 1000 })
    expect(answer.binsPerCell).toBe(3)
    expect(answer.skipped).toEqual(['100', '200', '500'])
    expect(weights.asked).toEqual(['200', '500', '1000'])
  })

  it('goes down to the nearest finer one where nothing above has weights, summed to the cell asked', async () => {
    // The ladder of the report: balanced at 10, 20 and 50 bp, open at 50.
    const weights = weightsAt([10, 20, 50])
    const answer = await weighedRung({
      asked: { name: '1000', binsize: 1000 },
      ladder: MICRO_C,
      open: 50,
      weighted: weights.weighted,
    })
    expect(answer).toEqual({ rung: { name: '50', binsize: 50 }, binsPerCell: 20, skipped: ['1000', '500', '200', '100'] })
    // Every coarser rung first — there are none — then down, nearest first,
    // and nothing past the rung that answered.
    expect(weights.asked).toEqual(['500', '200', '100', '50'])
    // A pooled read keeps its cell: three 1 kb bins are sixty 50 bp ones.
    const pooled = await weighedRung({
      asked: { name: '1000', binsize: 1000 },
      binsPerCell: 3,
      ladder: MICRO_C,
      open: 50,
      weighted: weightsAt([10, 20, 50]).weighted,
    })
    expect(pooled.binsPerCell).toBe(60)
  })

  it('answers from a rung between the asked one and the open map where that one has weights', async () => {
    const answer = await weighedRung({
      asked: { name: '1000', binsize: 1000 },
      ladder: MICRO_C,
      open: 50,
      weighted: weightsAt([10, 20, 50, 200]).weighted,
    })
    expect(answer).toEqual({ rung: { name: '200', binsize: 200 }, binsPerCell: 5, skipped: ['1000', '500'] })
  })

  it('never sums a finer rung into a cell finer than the one asked', async () => {
    // A `zoomify` 1-2-5 ladder balanced at 2 kb and below: 5 kb is two and a
    // half 2 kb bins, so its cells are three of them — 6 kb, not 4 kb.
    const ladder = ladderOf([1000, 2000, 5000, 10000])
    const answer = await weighedRung({
      asked: { name: '5000', binsize: 5000 },
      ladder,
      open: 1000,
      weighted: weightsAt([1000, 2000]).weighted,
    })
    expect(answer.rung).toEqual({ name: '2000', binsize: 2000 })
    expect(answer.binsPerCell).toBe(3)
    expect(answer.skipped).toEqual(['5000', '10000'])
  })

  it('goes no further down than the open map', async () => {
    // Opened at 50 bp, and balanced only below it: the open map is not
    // stepped past, whatever the rungs under it carry.
    const weights = weightsAt([10, 20])
    const answer = await weighedRung({
      asked: { name: '1000', binsize: 1000 },
      ladder: MICRO_C,
      open: 50,
      weighted: weights.weighted,
    })
    expect(answer).toEqual({ rung: null, binsPerCell: 1, skipped: ['1000', '500', '200', '100', '50'] })
    expect(weights.asked).toEqual(['500', '200', '100', '50'])
  })

  it('stays above the open map for a read that may only read a coarser rung', async () => {
    // The whole-genome picture's first read (§7.3): going down to the open map
    // would be the pass its gate prices.
    const weights = weightsAt([10, 20, 50])
    const answer = await weighedRung({
      asked: { name: '1000', binsize: 1000 },
      ladder: MICRO_C,
      open: 50,
      reach: 'coarser',
      weighted: weights.weighted,
    })
    expect(answer).toEqual({ rung: null, binsPerCell: 1, skipped: ['1000', '500', '200', '100'] })
    expect(weights.asked).toEqual(['500', '200', '100'])
    // A rung coarser than the open map with weights still answers it.
    const between = await weighedRung({
      asked: { name: '1000', binsize: 1000 },
      ladder: MICRO_C,
      open: 50,
      reach: 'coarser',
      weighted: weightsAt([10, 20, 50, 100]).weighted,
    })
    expect(between).toEqual({ rung: { name: '100', binsize: 100 }, binsPerCell: 10, skipped: ['1000', '500', '200'] })
  })

  it('does not go down at all for a stand-in', async () => {
    const weights = weightsAt([10, 20, 50])
    const answer = await weighedRung({
      asked: { name: '500', binsize: 500 },
      ladder: MICRO_C,
      open: 50,
      reach: 'none',
      weighted: weights.weighted,
    })
    expect(answer).toEqual({ rung: null, binsPerCell: 1, skipped: ['500', '1000'] })
    expect(weights.asked).toEqual(['1000'])
  })

  it('names the open map without a rung of its own, so the worker reads it as the open map', async () => {
    // A ladder listing the open rung once, under its own name — the worker
    // leaves `rung` off a request it answers from there.
    const answer = await weighedRung({
      asked: { name: '200', binsize: 200 },
      ladder: MICRO_C,
      open: 50,
      weighted: weightsAt([50]).weighted,
    })
    expect(answer.rung?.binsize).toBe(50)
    expect(answer.binsPerCell).toBe(4)
  })
})

describe('the refusal of a read no rung in its reach answers', () => {
  it('names the rungs as bin sizes, finest first, and lists them for the view', () => {
    const refusal = unweightedRefusal(['1000', '500', '200', '100'])
    expect(refusal).toBeInstanceOf(ViewerError)
    expect(refusal.code).toBe('unsupported')
    expect(refusal.message).toContain('no /bins/weight column at 100 bp, 200 bp, 500 bp, 1 kb')
    expect(refusal.message).toContain('Run `cooler balance` on it, or view the raw counts.')
    expect(refusal.detail).toEqual({ column: 'weight', unweighted: ['1000', '500', '200', '100'] })
  })

  it('reads without a list of sizes where the rungs are not bin sizes', () => {
    expect(unweightedRefusal(['genome-a']).message).toMatch(/^This file has no \/bins\/weight column, nor/)
  })
})
