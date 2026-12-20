// @dev-feature predict
/**
 * Attribution by mutagenesis (SPECS §34.13).
 *
 * The arithmetic is the whole of the claim here: a logo drawn from the wrong
 * scores is a figure that looks exactly like a logo drawn from the right ones,
 * and the reader has no way to tell. So each piece is checked against a hand
 * computation — the mutants written, the totals summed, the scores taken — and
 * the whole thing is checked end to end against a model whose answer is known
 * by construction.
 */

import { describe, expect, it } from 'vitest'

import {
  ALTERNATIVES,
  ATTRIBUTION_CAP,
  peakOf,
  planAttribution,
  rowOf,
  scoresFrom,
  totalOver,
  writeBase,
  writeMutants,
} from '../../src/predict/attribution'
import { gridOf, oneHot } from '../../src/predict/grid'

const yeast = gridOf({ input: 16_000, output: 2_000, offset: 7_000 })
const binned = gridOf({ input: 524_288, output: 196_608, offset: 163_840, bin: 32 })

const residuesOf = (text: string): Uint8Array => new Uint8Array([...text].map((c) => c.charCodeAt(0)))

describe('what one attribution run will do', () => {
  it('names the window whose output holds the region', () => {
    const plan = planAttribution(yeast, 1_000_000, { start: 10_000, end: 10_100 })
    expect(typeof plan).not.toBe('string')
    if (typeof plan === 'string') return
    expect(plan.start).toBe(10_000)
    expect(plan.end).toBe(10_100)
    expect(plan.passes).toBe(100 * ALTERNATIVES)
    // The region really is inside that window's output, at the offset given.
    const start = plan.k * yeast.tile - yeast.fade
    expect(plan.at).toBe(10_000 - start)
    expect(plan.at).toBeGreaterThanOrEqual(0)
    expect(plan.at + 100).toBeLessThanOrEqual(yeast.output)
  })

  it('prices itself in passes, three a base', () => {
    for (const bases of [1, 7, 50, ATTRIBUTION_CAP]) {
      const plan = planAttribution(yeast, 1_000_000, { start: 20_000, end: 20_000 + bases })
      if (typeof plan === 'string') throw new Error(plan)
      expect(plan.passes).toBe(bases * 3)
    }
  })

  it('refuses a view too wide to score, and says what to do', () => {
    const plan = planAttribution(yeast, 1_000_000, { start: 10_000, end: 10_000 + ATTRIBUTION_CAP + 1 })
    expect(typeof plan).toBe('string')
    if (typeof plan !== 'string') return
    expect(plan).toContain(String(ATTRIBUTION_CAP))
    expect(plan).toContain('Zoom in')
  })

  it('refuses an empty region rather than returning a plan for nothing', () => {
    expect(typeof planAttribution(yeast, 1_000_000, { start: 500, end: 500 })).toBe('string')
    expect(typeof planAttribution(yeast, 1_000_000, { start: 900, end: 500 })).toBe('string')
  })

  it('holds for a binned model, whose window is a hundred times wider', () => {
    const plan = planAttribution(binned, 46_709_983, { start: 1_000_000, end: 1_000_120 })
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.passes).toBe(360)
    const start = plan.k * binned.tile - binned.fade
    expect(plan.at).toBe(1_000_000 - start)
  })

  it('clamps to the sequence rather than scoring past its end', () => {
    const plan = planAttribution(yeast, 10_000, { start: 9_950, end: 10_050 })
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.end).toBe(10_000)
    expect(plan.passes).toBe(50 * ALTERNATIVES)
  })
})

describe('the mutants a batch is made of', () => {
  const text = 'ACGTACGTAC'
  const residues = residuesOf(text)
  const length = text.length

  const encode = (layout: 'channels-first' | 'channels-last'): Float32Array => {
    const buffer = new Float32Array(4 * length)
    oneHot(residues, buffer, 0, layout)
    return buffer
  }

  it('differs from the reference at exactly one base, and is otherwise it', () => {
    const reference = encode('channels-first')
    const into = new Float32Array(4 * length * 6)
    const { filled, of } = writeMutants(
      reference,
      into,
      { at: 0, bases: 2 },
      residues,
      'channels-first',
      0,
      6,
      length,
    )
    expect(filled).toBe(6)
    expect(of).toHaveLength(6)
    for (let slot = 0; slot < filled; slot++) {
      const window = into.subarray(slot * 4 * length, (slot + 1) * 4 * length)
      const differs: number[] = []
      for (let at = 0; at < length; at++) {
        for (let row = 0; row < 4; row++) {
          if (window[row * length + at] !== reference[row * length + at]) {
            if (!differs.includes(at)) differs.push(at)
          }
        }
      }
      expect(differs).toEqual([of[slot]!.base])
      // And the one base it differs at is one-hot, at the row claimed.
      let hot = 0
      for (let row = 0; row < 4; row++) hot += window[row * length + of[slot]!.base] ?? 0
      expect(hot).toBe(1)
      expect(window[of[slot]!.row * length + of[slot]!.base]).toBe(1)
    }
  })

  it('tries each of the three bases it is not, and never the one it is', () => {
    const reference = encode('channels-first')
    const into = new Float32Array(4 * length * 12)
    const { of } = writeMutants(reference, into, { at: 0, bases: 4 }, residues, 'channels-first', 0, 12, length)
    for (let base = 0; base < 4; base++) {
      const tried = of.filter((m) => m.base === base).map((m) => m.row)
      expect(tried).toHaveLength(ALTERNATIVES)
      expect(new Set(tried).size).toBe(ALTERNATIVES)
      expect(tried).not.toContain(rowOf(residues[base]!))
    }
  })

  it('writes the layout the model asked for', () => {
    for (const layout of ['channels-first', 'channels-last'] as const) {
      const reference = encode(layout)
      const into = new Float32Array(4 * length * 3)
      const { of } = writeMutants(reference, into, { at: 2, bases: 1 }, residues, layout, 0, 3, length)
      const first = of[0]!
      const at = 2 + first.base
      const read = (row: number): number =>
        layout === 'channels-last' ? (into[at * 4 + row] ?? 0) : (into[row * length + at] ?? 0)
      expect(read(first.row)).toBe(1)
      expect([0, 1, 2, 3].reduce((sum, row) => sum + read(row), 0)).toBe(1)
    }
  })

  it('resumes where it stopped, so a batch boundary loses no substitution', () => {
    const reference = encode('channels-first')
    const into = new Float32Array(4 * length * 4)
    const seen: Array<{ base: number; row: number }> = []
    let from = 0
    for (let round = 0; round < 10; round++) {
      const batch = writeMutants(reference, into, { at: 0, bases: 5 }, residues, 'channels-first', from, 4, length)
      if (batch.filled === 0) break
      seen.push(...batch.of)
      from = batch.next
    }
    expect(seen).toHaveLength(5 * ALTERNATIVES)
    // Every (base, substitution) pair exactly once.
    expect(new Set(seen.map((m) => `${m.base}:${m.row}`)).size).toBe(seen.length)
  })

  it('skips an N, which is no base and could not have been another', () => {
    const withN = residuesOf('ACNTA')
    const reference = new Float32Array(4 * 5)
    oneHot(withN, reference, 0, 'channels-first')
    const into = new Float32Array(4 * 5 * 32)
    const { filled, of } = writeMutants(reference, into, { at: 0, bases: 5 }, withN, 'channels-first', 0, 32, 5)
    expect(filled).toBe(4 * ALTERNATIVES)
    expect(of.some((m) => m.base === 2)).toBe(false)
  })
})

describe('one base of an encoded window, rewritten', () => {
  it('leaves four floats with exactly one of them set, either way round', () => {
    for (const layout of ['channels-first', 'channels-last'] as const) {
      const buffer = new Float32Array(4 * 8)
      oneHot(residuesOf('ACGTACGT'), buffer, 0, layout)
      writeBase(buffer, 0, 3, 1, layout, 8)
      const read = (at: number, row: number): number =>
        layout === 'channels-last' ? (buffer[at * 4 + row] ?? 0) : (buffer[row * 8 + at] ?? 0)
      expect(read(3, 1)).toBe(1)
      expect([0, 2, 3].every((row) => read(3, row) === 0)).toBe(true)
      // Its neighbours are untouched: G at 2, A at 4.
      expect(read(2, 2)).toBe(1)
      expect(read(4, 0)).toBe(1)
    }
  })
})

describe('the total a score is a difference of', () => {
  it('sums one track over the region, and only that track', () => {
    const values = new Float32Array([1, 2, 3, 4, 5, 10, 20, 30, 40, 50])
    const grid = gridOf({ input: 20, output: 5, offset: 7 })
    expect(totalOver(values, grid, 0, 1, 3)).toBe(2 + 3 + 4)
    expect(totalOver(values, grid, 1, 1, 3)).toBe(20 + 30 + 40)
  })

  it('counts a binned model’s cell once for every base it covers', () => {
    // Two tracks, four cells of 32 bases.
    const grid = gridOf({ input: 400, output: 128, offset: 136, bin: 32 })
    expect(grid.cells).toBe(4)
    const values = new Float32Array([1, 2, 3, 4, 10, 20, 30, 40])
    // A region of 32 bases wholly inside cell 1 is 32 × that cell.
    expect(totalOver(values, grid, 0, 32, 32)).toBe(32 * 2)
    // One that straddles cells 0 and 1 is the two, weighted by how much of each.
    expect(totalOver(values, grid, 0, 16, 32)).toBe(16 * 1 + 16 * 2)
    expect(totalOver(values, grid, 1, 16, 32)).toBe(16 * 10 + 16 * 20)
  })
})

describe('the scores themselves', () => {
  it('are the drop from the reference, averaged over the three substitutions', () => {
    // One track; base 0 matters (every substitution loses a lot), base 1 does not.
    const of = [
      { base: 0, row: 1 },
      { base: 0, row: 2 },
      { base: 0, row: 3 },
      { base: 1, row: 0 },
      { base: 1, row: 2 },
      { base: 1, row: 3 },
    ]
    const totals = [[2, 4, 6, 99, 100, 101]]
    const scores = scoresFrom([100], totals, of, 2)
    expect(scores).toHaveLength(2)
    expect(scores[0]).toBeCloseTo(100 - (2 + 4 + 6) / 3, 10)
    expect(scores[1]).toBeCloseTo(100 - (99 + 100 + 101) / 3, 10)
    expect(scores[0]).toBeGreaterThan(90)
    expect(Math.abs(scores[1]!)).toBeLessThan(1)
  })

  it('are negative where the reference base holds the signal down', () => {
    const of = [
      { base: 0, row: 1 },
      { base: 0, row: 2 },
      { base: 0, row: 3 },
    ]
    const scores = scoresFrom([10], [[40, 50, 60]], of, 1)
    expect(scores[0]).toBeCloseTo(10 - 50, 10)
    expect(scores[0]).toBeLessThan(0)
  })

  it('score every track from one set of mutants, which is the point', () => {
    const of = [
      { base: 0, row: 1 },
      { base: 0, row: 2 },
      { base: 0, row: 3 },
    ]
    const totals = [
      [0, 0, 0],
      [5, 5, 5],
      [20, 20, 20],
    ]
    const scores = scoresFrom([9, 5, 10], totals, of, 1)
    expect(scores[0]).toBeCloseTo(9, 10)
    expect(scores[1]).toBeCloseTo(0, 10)
    expect(scores[2]).toBeCloseTo(-10, 10)
  })

  it('leave an unscored base at exactly zero, not at the reference', () => {
    const of = [
      { base: 0, row: 1 },
      { base: 0, row: 2 },
      { base: 0, row: 3 },
    ]
    // Three bases asked for, only the first substituted: an N in the middle.
    const scores = scoresFrom([100], [[1, 1, 1]], of, 3)
    expect(scores[0]).toBeCloseTo(99, 10)
    expect(scores[1]).toBe(0)
    expect(scores[2]).toBe(0)
  })
})

describe('scaling a logo', () => {
  const attribution = {
    contig: 'chrI',
    start: 0,
    tracks: 2,
    length: 3,
    scores: new Float32Array([1, -4, 2, 0.1, 0.2, -0.05]),
    bases: residuesOf('ACG'),
  }

  it('takes the largest absolute score, so a trough scales as a peak does', () => {
    expect(peakOf(attribution, 0)).toBe(4)
  })

  it('takes it per track, so a quiet track is not drawn flat', () => {
    expect(peakOf(attribution, 1)).toBeCloseTo(0.2, 6)
  })
})
