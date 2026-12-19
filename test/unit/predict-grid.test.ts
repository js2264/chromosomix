// @dev-feature predict
/**
 * The tiling a predicted lane is laid out on (§34.3), and the arithmetic under
 * it: every base covered, the weights of two overlapping windows summing to one,
 * the ends of a linear sequence refused, a circle's wrapping round its origin.
 *
 * Held against what the grid is *for* rather than against its own output: the
 * properties below are the ones a lane depends on, and each would be a visible
 * fault on screen — a seam, a gap, a shifted track.
 */

import { describe, expect, it } from 'vitest'

import { FADE, cellAt, gridOf, inputOf, offsetIn, oneHot, outputOf, overhang, unknownFraction, weightAt, windowCount, windowResidues, windowsOver } from '../../src/predict/grid'

/** The 29-track model's geometry: 16 kb in, the central 2 kb out. */
const GEOMETRY = { input: 16000, output: 2000, offset: 7000 }
const grid = gridOf(GEOMETRY)

function residuesOf(sequence: string) {
  return async (start: number, end: number): Promise<Uint8Array | undefined> => {
    if (start < 0 || end > sequence.length || end < start) return undefined
    return new TextEncoder().encode(sequence.slice(start, end))
  }
}

describe('the grid', () => {
  it('cuts tiles that are the output less its two fades', () => {
    expect(grid.fade).toBe(FADE)
    expect(grid.tile).toBe(1800)
  })

  it('reads 16 kb for every 1.8 kb it predicts', () => {
    const input = inputOf(grid, 10)
    const output = outputOf(grid, 10)
    expect(input.end - input.start).toBe(16000)
    expect(output.end - output.start).toBe(2000)
    expect(output.start - input.start).toBe(7000)
  })

  it('covers every base of a sequence, with no base left between two tiles', () => {
    const length = 100_000
    const count = windowCount(grid, length)
    const covered = new Uint8Array(length)
    for (let k = 0; k < count; k++) {
      const { start, end } = outputOf(grid, k)
      for (let at = Math.max(0, start); at < Math.min(length, end); at++) covered[at] = 1
    }
    expect([...covered].every((flag) => flag === 1)).toBe(true)
  })

  it('weights two neighbours so that their overlap sums to exactly one', () => {
    for (let j = 0; j < grid.output; j++) {
      // Position j of window k is position j - tile of window k + 1.
      const neighbour = j - grid.tile
      const total = weightAt(grid, j) + (neighbour >= 0 ? weightAt(grid, neighbour) : 0)
      const before = j + grid.tile
      const whole = total + (before < grid.output ? weightAt(grid, before) : 0)
      expect(whole).toBeCloseTo(1, 10)
    }
  })

  it('asks for the windows whose outputs reach into a region, and no others', () => {
    const length = 100_000
    // Inside tile 10, away from both fades: that one window answers it alone.
    expect(windowsOver(grid, length, 10 * grid.tile + 500, 10 * grid.tile + 600)).toEqual([10])
    // On the seam between tiles 9 and 10, where both contribute half.
    expect(windowsOver(grid, length, 10 * grid.tile, 10 * grid.tile + 1)).toEqual([9, 10])
    expect(windowsOver(grid, length, 0, 1)).toEqual([0])
    expect(windowsOver(grid, length, 5, 0)).toEqual([])
  })

  it('asks for every window a region spans, and never past the last', () => {
    const length = 10_000 // 6 windows of 1,800
    expect(windowCount(grid, length)).toBe(6)
    expect(windowsOver(grid, length, 0, length)).toEqual([0, 1, 2, 3, 4, 5])
    // The last base of the sequence is in the last window, whose output runs past it.
    expect(windowsOver(grid, length, length - 1, length)).toEqual([5])
  })

  it('reads a linear sequence’s ends as N, and a circle’s as its other end', async () => {
    const sequence = `${'A'.repeat(20_000)}${'C'.repeat(20_000)}`
    const linear = await windowResidues(grid, 0, sequence.length, false, residuesOf(sequence))
    expect(linear).toBeDefined()
    expect(linear?.length).toBe(16000)
    // Window 0's input starts 7,100 bases before the sequence does.
    expect(new TextDecoder().decode(linear!.subarray(0, 7100))).toBe('N'.repeat(7100))
    expect(new TextDecoder().decode(linear!.subarray(7100, 7200))).toBe('A'.repeat(100))

    const circular = await windowResidues(grid, 0, sequence.length, true, residuesOf(sequence))
    expect(circular).toBeDefined()
    // Wrapped: the first bases are the end of the sequence, which is C.
    expect(new TextDecoder().decode(circular!.subarray(0, 7100))).toBe('C'.repeat(7100))
    expect(circular!.length).toBe(16000)
  })

  it('counts anything that is not A, C, G or T as unreadable, in either case', () => {
    expect(unknownFraction(new TextEncoder().encode('ACGTacgt'))).toBe(0)
    expect(unknownFraction(new TextEncoder().encode('ACGTNNNN'))).toBe(0.5)
    expect(unknownFraction(new Uint8Array(0))).toBe(1)
  })

  it('encodes residues as the four planar rows the model reads, N as zeros', () => {
    const residues = new TextEncoder().encode('ACGTN')
    const into = new Float32Array(4 * 5)
    oneHot(residues, into)
    expect([...into.subarray(0, 5)]).toEqual([1, 0, 0, 0, 0]) // A
    expect([...into.subarray(5, 10)]).toEqual([0, 1, 0, 0, 0]) // C
    expect([...into.subarray(10, 15)]).toEqual([0, 0, 1, 0, 0]) // G
    expect([...into.subarray(15, 20)]).toEqual([0, 0, 0, 1, 0]) // T
  })

  it('writes a batch’s windows one after another into one array', () => {
    const into = new Float32Array(2 * 4 * 4)
    oneHot(new TextEncoder().encode('AAAA'), into, 0)
    oneHot(new TextEncoder().encode('TTTT'), into, 16)
    expect([...into.subarray(0, 4)]).toEqual([1, 1, 1, 1])
    expect([...into.subarray(16 + 12, 32)]).toEqual([1, 1, 1, 1])
  })
})

describe('the origin of a circle', () => {
  const length = 20 * grid.tile

  it('is reached by the last window and the first, both ways', () => {
    // The last window's output runs a fade past the end; the first starts a
    // fade before the origin.
    expect(overhang(grid, length)).toBe(grid.fade)
    expect(outputOf(grid, 19).end - length).toBe(grid.fade)
    expect(outputOf(grid, 0).start).toBe(-grid.fade)
  })

  it('asks for the window across it, and only where the view touches it', () => {
    expect(windowsOver(grid, length, 0, 50, true)).toEqual([19, 0])
    expect(windowsOver(grid, length, length - 50, length, true)).toEqual([19, 0])
    expect(windowsOver(grid, length, 0, 50, false)).toEqual([0])
    // The middle is untouched by the wrap.
    expect(windowsOver(grid, length, 10 * grid.tile + 500, 10 * grid.tile + 600, true)).toEqual([10])
  })

  it('places a base in the window that reaches across it', () => {
    // Base 0 is a hundred into the first window, and nineteen hundred into the last.
    expect(offsetIn(grid, 0, 0, length, true)).toBe(grid.fade)
    expect(offsetIn(grid, 19, 0, length, true)).toBe(grid.output - grid.fade)
    // Their weights still sum to one, which is what makes the blend an average.
    expect(
      weightAt(grid, offsetIn(grid, 0, 0, length, true)) + weightAt(grid, offsetIn(grid, 19, 0, length, true)),
    ).toBeCloseTo(1, 10)
    // On a line the same base is in no such window.
    expect(offsetIn(grid, 19, 0, length, false)).toBe(-1)
  })

  it('counts a length that is not whole tiles as more overhang, not a gap', () => {
    const short = 20 * grid.tile - 1000
    expect(windowCount(grid, short)).toBe(20)
    expect(overhang(grid, short)).toBe(1000 + grid.fade)
    // Every base of the circle is in some window's output.
    for (const at of [0, 500, 999, short - 1]) {
      const inside = [...Array(20).keys()].some((k) => offsetIn(grid, k, at, short, true) >= 0)
      expect(inside).toBe(true)
    }
  })
})

/**
 * The two ways a graph wants its bases (§34.2).
 *
 * The same bits in a different order, and the same number of them — which is
 * exactly why getting it wrong is dangerous: a Keras graph handed planar input
 * reads a sequence that is not there and answers confidently, and no shape
 * check anywhere would catch it. So both orderings are pinned against the
 * bases they stand for, rather than against each other.
 */
describe('one-hot, as the model wants it', () => {
  const bases = new TextEncoder().encode('ACGTN')

  it('writes four planar rows for a channels-first graph', () => {
    const out = new Float32Array(4 * 5)
    oneHot(bases, out, 0, 'channels-first')
    // Row per base, column per position: A at [0][0], C at [1][1]…
    for (const [row, at] of [[0, 0], [1, 1], [2, 2], [3, 3]]) {
      expect(out[row * 5 + at], `row ${row}`).toBe(1)
    }
    // …and the `N` column is all zeros, in every row.
    for (let row = 0; row < 4; row++) expect(out[row * 5 + 4]).toBe(0)
    expect([...out].reduce((sum, value) => sum + value, 0)).toBe(4)
  })

  it('interleaves four per base for a channels-last graph', () => {
    const out = new Float32Array(4 * 5)
    oneHot(bases, out, 0, 'channels-last')
    for (const [at, row] of [[0, 0], [1, 1], [2, 2], [3, 3]]) {
      expect(out[at * 4 + row], `base ${at}`).toBe(1)
    }
    for (let row = 0; row < 4; row++) expect(out[4 * 4 + row]).toBe(0)
    expect([...out].reduce((sum, value) => sum + value, 0)).toBe(4)
  })

  it('is channels-first when nobody says', () => {
    const said = new Float32Array(4 * 5)
    const unsaid = new Float32Array(4 * 5)
    oneHot(bases, said, 0, 'channels-first')
    oneHot(bases, unsaid, 0)
    expect([...unsaid]).toEqual([...said])
  })

  it('writes each window at its own offset, either way', () => {
    for (const layout of ['channels-first', 'channels-last'] as const) {
      const out = new Float32Array(2 * 4 * 5).fill(9)
      oneHot(bases, out, 4 * 5, layout)
      // The first window's room is untouched; the second is written whole.
      expect([...out.slice(0, 20)].every((value) => value === 9)).toBe(true)
      expect([...out.slice(20)].reduce((sum, value) => sum + value, 0)).toBe(4)
    }
  })
})

// ---------------------------------------------------------------------------
// Models that answer in bins
// ---------------------------------------------------------------------------

/**
 * A model need not answer per base. Borzoi predicts a bin every 32 bases, and
 * the lane draws each across its own bases (§34.2, §34.3). What must hold is
 * that the tiling still falls on whole bins — otherwise two neighbouring
 * windows disagree about where a base's bin begins — and that the cross-fade
 * stays a function of the base, so a step function's seams are still smoothed.
 */
describe('a model that answers in bins', () => {
  const borzoi = gridOf({ input: 524_288, output: 196_608, offset: 163_840, bin: 32 })

  it('counts its values in bins, not bases', () => {
    expect(borzoi.bin).toBe(32)
    expect(borzoi.cells).toBe(196_608 / 32)
    expect(borzoi.cells).toBe(6_144)
  })

  it('fades a whole number of bins, so tiles stay in phase', () => {
    expect(borzoi.fade % borzoi.bin).toBe(0)
    expect(borzoi.tile % borzoi.bin).toBe(0)
    // FADE is 100 bases, which is three bins and a bit; three is what fits.
    expect(borzoi.fade).toBe(96)
    expect(borzoi.tile).toBe(196_608 - 192)
  })

  it('still fades a bin where the bin is wider than the fade', () => {
    // Enformer: 128 bp bins against a 100-base fade, so the nearest whole
    // number of bins is one and the fade is wider than FADE, not narrower.
    const enformer = gridOf({ input: 196_608, output: 114_688, offset: 40_960, bin: 128 })
    expect(enformer.fade).toBe(128)
    expect(enformer.fade).toBeGreaterThan(FADE)
    expect(enformer.tile).toBe(114_688 - 256)
    // And a model binned coarsely enough for the rounding to reach zero keeps
    // one bin anyway: no fade is a seam, which is what the fade is for.
    const coarse = gridOf({ input: 100_000, output: 64_000, offset: 18_000, bin: 1_000 })
    expect(Math.round(FADE / 1_000)).toBe(0)
    expect(coarse.fade).toBe(1_000)
    expect(coarse.tile).toBe(64_000 - 2_000)
    expect(coarse.tile).toBeLessThan(coarse.output)
  })

  it('gives up the fade only where a window has too few bins to spare one', () => {
    // Fewer than four values in the window and a fade on each side would eat
    // the tile, so the floor stands aside and the windows abut.
    const tiny = gridOf({ input: 4_000, output: 300, offset: 1_850, bin: 100 })
    expect(tiny.cells).toBe(3)
    expect(tiny.fade).toBe(0)
    expect(tiny.tile).toBe(tiny.output)
  })

  it('leaves a per-base model exactly as it was', () => {
    const plain = gridOf({ input: 16_000, output: 2_000, offset: 7_000 })
    expect(plain.bin).toBe(1)
    expect(plain.cells).toBe(2_000)
    expect(plain.fade).toBe(FADE)
    expect(plain.tile).toBe(2_000 - 2 * FADE)
    // And naming the bin explicitly says the same thing.
    expect(gridOf({ input: 16_000, output: 2_000, offset: 7_000, bin: 1 })).toEqual(plain)
  })

  it('maps a base to the value that covers it', () => {
    expect(cellAt(borzoi, 0)).toBe(0)
    expect(cellAt(borzoi, 31)).toBe(0)
    expect(cellAt(borzoi, 32)).toBe(1)
    expect(cellAt(borzoi, 196_607)).toBe(6_143)
    // Every base of the output lands on a value the window actually has.
    for (const j of [0, 1, 999, 100_000, 196_607]) {
      expect(cellAt(borzoi, j)).toBeLessThan(borzoi.cells)
    }
  })

  it('cross-fades by the base, so a step function has no seam', () => {
    // Two neighbours' weights still sum to one across their overlap, which is
    // what makes the blend an average — and they vary *within* a bin, so the
    // join between two windows' steps is a ramp rather than a jump.
    const tile = borzoi.tile
    for (const p of [tile - 50, tile - 1, tile, tile + 1, tile + 50]) {
      const a = weightAt(borzoi, offsetIn(borzoi, 0, p, 1_000_000, false))
      const b = weightAt(borzoi, offsetIn(borzoi, 1, p, 1_000_000, false))
      expect(a + b).toBeCloseTo(1, 10)
    }
    expect(weightAt(borzoi, 0)).toBeLessThan(weightAt(borzoi, 31))
  })

  it('tiles a sequence with every base covered, as the per-base grid does', () => {
    const length = 2_000_000
    const count = windowCount(borzoi, length)
    expect(count * borzoi.tile).toBeGreaterThanOrEqual(length)
    for (const p of [0, 1, borzoi.tile - 1, borzoi.tile, length - 1]) {
      const ks = windowsOver(borzoi, length, p, p + 1)
      expect(ks.length).toBeGreaterThan(0)
      const covered = ks.some((k) => offsetIn(borzoi, k, p, length, false) >= 0)
      expect(covered).toBe(true)
    }
  })
})
