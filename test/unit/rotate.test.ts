/**
 * The map turned 45°.
 *
 * Every failure here draws a picture that looks like a Hi-C figure and is one of
 * something else, which is why the tests below are arithmetic rather than
 * snapshots:
 *
 * - a lattice filled on one parity only is a checkerboard, and at fit zoom the
 *   pooling hides it — so it looks like a slightly dim map until somebody
 *   measures one;
 * - a row order taken from the array rather than from the direction puts the
 *   diagonal along the *top*, which is a picture of the same data upside down
 *   and reads as a completely different genome;
 * - an inverse that ignores the half-bin column width names the wrong pair for
 *   every second column, so the readout disagrees with the picture by one bin
 *   half the time;
 * - and a gate that lets an off-diagonal block through draws "distance from the
 *   diagonal" for a block that has no diagonal.
 *
 * The identity used throughout: a matrix whose value *is* the separation of its
 * two bins. Turned, every row of the result must then be constant and equal to
 * the separation that row stands for — one assertion that pins the geometry, the
 * row order and the lattice fill at once.
 */

import { describe, expect, it } from 'vitest'

import {
  BIN_FRACTION,
  anchorColumns,
  anchorRays,
  bandAt,
  binsForColumns,
  cellAt,
  isTurnable,
  placeRays,
  turnedAxis,
  positionAt,
  reachForRows,
  rotateBlock,
  rowForSeparation,
  rowsForReach,
  separationAt,
  separationBp,
  separationCoords,
  turnDepthFor,
  turnedCell,
  turnedCentre,
  type RotatableBlock,
} from '@/render/rotate'
import { bpTicks } from '@/render/heatmap'
import { anchorFor } from '@/render/turnGeometry'

function block(
  n: number,
  fill: (row: number, col: number) => number,
  extent: [number, number] = [0, n],
): RotatableBlock {
  const values = new Float32Array(n * n)
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) values[r * n + c] = fill(r, c)
  }
  return { nrows: n, ncols: n, values, rowExtent: extent, colExtent: extent }
}

/** A matrix whose every cell holds the separation of its own two bins. */
function separationMatrix(n: number): RotatableBlock {
  return block(n, (r, c) => Math.abs(r - c))
}

/** One row of a turned block, as a plain array. */
function rowOf(rotated: { ncols: number; values: Float32Array }, row: number): number[] {
  return [...rotated.values.subarray(row * rotated.ncols, (row + 1) * rotated.ncols)]
}

describe('the turned lattice', () => {
  it('fills every column, rather than half of them', () => {
    // `b1 + b2` and `b2 - b1` share parity, so the natural rotated grid is a
    // checkerboard. A gap every other column is invisible at fit zoom — the
    // pooling covers it — and is a comb of blank stripes as soon as anybody
    // zooms in.
    const turned = rotateBlock(separationMatrix(8), { maxSeparation: 3 })
    // The band's own row: separation 0 reaches every column of the block.
    const axis = rowOf(turned, rowForSeparation(turned, 0))
    expect(axis.every((value) => Number.isFinite(value))).toBe(true)
  })

  it('gives each row the separation it stands for', () => {
    // The whole geometry in one assertion: a matrix of separations, turned, must
    // be constant along every row and equal to that row's own distance.
    const turned = rotateBlock(separationMatrix(10), { maxSeparation: 5 })
    for (let separation = 0; separation <= 5; separation++) {
      const values = rowOf(turned, rowForSeparation(turned, separation)).filter((v) =>
        Number.isFinite(v),
      )
      expect(values.length).toBeGreaterThan(0)
      for (const value of values) expect(value).toBe(separation)
    }
  })

  it('is half a bin per column, so a cell is square', () => {
    // Both axes advance by half a bin, which is what lets the result be handed
    // to a renderer that assumes uniform square cells.
    expect(BIN_FRACTION).toBe(0.5)
    const turned = rotateBlock(separationMatrix(6), { maxSeparation: 2 })
    expect(turned.ncols).toBe(2 * 6 - 1)
    expect(positionAt(turned, 2) - positionAt(turned, 0)).toBeCloseTo(1, 10)
  })
})

describe('which way is up', () => {
  it('puts the diagonal along the bottom by default', () => {
    // Rows are emitted in draw order, so a top-to-bottom raster needs no notion
    // of which way up this is. Upside down it is a picture of the same data that
    // reads as a different genome entirely.
    const turned = rotateBlock(separationMatrix(6), { maxSeparation: 3 })
    expect(turned.direction).toBe('up')
    expect(separationAt(turned, turned.nrows - 1)).toBe(0)
    expect(separationAt(turned, 0)).toBe(3)
  })

  it('mirrors for the second file of a comparison', () => {
    const turned = rotateBlock(separationMatrix(6), { maxSeparation: 3, direction: 'down' })
    expect(separationAt(turned, 0)).toBe(0)
    expect(separationAt(turned, turned.nrows - 1)).toBe(3)
  })

  it('reads the same data whichever way it is drawn', () => {
    const up = rotateBlock(separationMatrix(7), { maxSeparation: 4 })
    const down = rotateBlock(separationMatrix(7), { maxSeparation: 4, direction: 'down' })
    for (let separation = 0; separation <= 4; separation++) {
      expect(rowOf(up, rowForSeparation(up, separation))).toEqual(
        rowOf(down, rowForSeparation(down, separation)),
      )
    }
  })
})

describe('reading a position back out', () => {
  it('names the pair of bins a cell came from', () => {
    // A matrix that encodes its own coordinates, so the inverse can be checked
    // against the value rather than against a second copy of the arithmetic.
    const n = 9
    const coded = block(n, (r, c) => Math.min(r, c) * 100 + Math.max(r, c))
    const turned = rotateBlock(coded, { maxSeparation: 4 })
    for (let row = 0; row < turned.nrows; row++) {
      for (let column = 0; column < turned.ncols; column++) {
        const value = turned.values[row * turned.ncols + column]
        if (!Number.isFinite(value)) continue
        const cell = cellAt(turned, row, column)
        expect(cell).not.toBeNull()
        expect(cell!.row * 100 + cell!.col).toBe(value)
      }
    }
  })

  it('gives the two columns of one cell the same answer', () => {
    // A column is half a bin, so a cell covers two of them and which one the
    // pointer is over is not a fact about the data.
    const turned = rotateBlock(separationMatrix(8), { maxSeparation: 3 })
    const row = rowForSeparation(turned, 2)
    const a = cellAt(turned, row, 4)
    const b = cellAt(turned, row, 5)
    expect(a).toEqual(b)
  })

  it('reports the separation the row stands for', () => {
    const turned = rotateBlock(separationMatrix(8), { maxSeparation: 3 })
    const cell = cellAt(turned, rowForSeparation(turned, 3), 5)
    expect(cell?.separation).toBe(3)
    expect(Math.abs((cell?.col ?? 0) - (cell?.row ?? 0))).toBe(3)
  })

  it('places column 0 at the block’s own first bin', () => {
    const turned = rotateBlock(separationMatrix(5), { maxSeparation: 2 })
    expect(turned.originBin).toBe(0)
    const shifted = rotateBlock(
      block(5, (r, c) => Math.abs(r - c), [1000, 1005]),
      { maxSeparation: 2 },
    )
    expect(shifted.originBin).toBe(1000)
    expect(positionAt(shifted, 0)).toBeCloseTo(1000.25, 10)
  })
})

/**
 * The other way: a cell of the square put back on the band (`turnedCell`).
 *
 * What a deck needs to carry a pointer onto a turned map (§16.3). The pointer
 * arrives as a contact, which is found in the square the band was turned out
 * of — and until there was a way back from there, every turned map in a deck
 * answered *nowhere* and drew no mark at all.
 */
describe('putting a cell of the square back on the band', () => {
  /** Every pair of bins on a block of `n`, each way round. */
  function everyPair(n: number): Array<{ row: number; col: number }> {
    const out: Array<{ row: number; col: number }> = []
    for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) out.push({ row, col })
    return out
  }

  it('lands on a cell that names the same pair, either way up', () => {
    const n = 9
    // Held to the band's own contents rather than to `cellAt`: the value under
    // the cell it answers is the pair coded into the square.
    const coded = block(n, (r, c) => Math.min(r, c) * 100 + Math.max(r, c))
    for (const direction of ['up', 'down'] as const) {
      const turned = rotateBlock(coded, { maxSeparation: 4, direction })
      for (const pair of everyPair(n)) {
        const cell = turnedCell(turned, pair)
        if (Math.abs(pair.row - pair.col) > 4) {
          expect(cell).toBeNull()
          continue
        }
        expect(cell).not.toBeNull()
        const value = turned.values[cell!.row * turned.ncols + cell!.col]
        expect(value).toBe(Math.min(pair.row, pair.col) * 100 + Math.max(pair.row, pair.col))
        expect(separationAt(turned, cell!.row)).toBe(Math.abs(pair.row - pair.col))
      }
    }
  })

  it('is undone by cellAt, which reads the band back to the upper triangle', () => {
    const turned = rotateBlock(separationMatrix(8), { maxSeparation: 3 })
    for (const pair of everyPair(8)) {
      const cell = turnedCell(turned, pair)
      if (cell === null) continue
      const back = cellAt(turned, cell.row, cell.col)
      expect(back?.row).toBe(Math.min(pair.row, pair.col))
      expect(back?.col).toBe(Math.max(pair.row, pair.col))
    }
  })

  it('answers a cell below the diagonal with its mirror image on a single band', () => {
    const turned = rotateBlock(separationMatrix(8), { maxSeparation: 3 })
    expect(turnedCell(turned, { row: 5, col: 3 })).toEqual(turnedCell(turned, { row: 3, col: 5 }))
  })

  it('puts the lower triangle in the band beneath the fold of a mirrored pair', () => {
    // The same two-sided matrix the mirrored pair is tested on: positive above
    // the diagonal, negative below. A pointer over either triangle of a split
    // square must land in the band that draws that triangle's file.
    const twoSided = block(8, (r, c) => (r > c ? -(r - c) : c - r))
    const turned = rotateBlock(twoSided, { maxSeparation: 3, mirror: true })
    const upper = turnedCell(turned, { row: 2, col: 5 })
    const lower = turnedCell(turned, { row: 5, col: 2 })
    expect(bandAt(turned, upper!.row)).toBe(0)
    expect(bandAt(turned, lower!.row)).toBe(1)
    expect(turned.values[upper!.row * turned.ncols + upper!.col]).toBe(3)
    expect(turned.values[lower!.row * turned.ncols + lower!.col]).toBe(-3)
    expect(upper!.col).toBe(lower!.col)
  })

  it('refuses what is off the band rather than clamping it onto the top row', () => {
    const turned = rotateBlock(separationMatrix(8), { maxSeparation: 3 })
    expect(turnedCell(turned, { row: 0, col: 4 })).toBeNull()
    expect(turnedCell(turned, { row: -1, col: 1 })).toBeNull()
    expect(turnedCell(turned, { row: 7, col: 8 })).toBeNull()
  })
})

describe('the corners nothing reaches', () => {
  it('leaves them empty rather than calling them zero', () => {
    // A cell at the left edge and high up needs a partner off the end of the
    // block, which was never read. Drawn as paper, not as an absence of
    // contacts — the two are different findings.
    const turned = rotateBlock(separationMatrix(8), { maxSeparation: 5 })
    const top = rowOf(turned, rowForSeparation(turned, 5))
    expect(Number.isNaN(top[0])).toBe(true)
    expect(Number.isNaN(top[top.length - 1])).toBe(true)
    // …and the middle of that row is real.
    expect(Number.isFinite(top[Math.floor(top.length / 2)])).toBe(true)
  })

  it('never asks for a separation the block cannot hold', () => {
    const turned = rotateBlock(separationMatrix(4), { maxSeparation: 999 })
    expect(turned.maxSeparation).toBe(3)
    expect(turned.nrows).toBe(4)
  })

  it('survives a block with one cell in it', () => {
    const turned = rotateBlock(separationMatrix(1), { maxSeparation: 4 })
    expect(turned.maxSeparation).toBe(0)
    expect(turned.nrows).toBe(1)
    expect(turned.ncols).toBe(1)
  })

  /**
   * The band is *not* blanked before it is filled — a second pass over the
   * largest array a turned map allocates, to set values the loop is about to
   * overwrite — so the emptiness of the corners is arithmetic rather than a
   * fallback. Which makes this the assertion that arithmetic has to earn: a
   * `Float32Array` arrives zeroed, so a corner the fill misses does not come out
   * blank, it comes out as a **contact count of nothing**, in the one place on a
   * contact map where "no data" and "no contacts" look most alike.
   */
  it('has no cell it neither filled nor emptied, at any depth or either way up', () => {
    const n = 11
    // Every value non-zero, so a zero in the output can only be a cell that was
    // never written at all.
    const ones = block(n, () => 1)
    for (const direction of ['up', 'down'] as const) {
      for (let depth = 0; depth < n; depth++) {
        const turned = rotateBlock(ones, { maxSeparation: depth, direction })
        for (let row = 0; row < turned.nrows; row++) {
          const separation = separationAt(turned, row)
          for (let column = 0; column < turned.ncols; column++) {
            const value = turned.values[row * turned.ncols + column]
            // The reach of a row, from `rotateBlock`: a cell `s` apart at the
            // left edge needs a partner `s` before the block began.
            const inside = column >= separation && column <= 2 * n - separation - 1
            expect(inside ? value === 1 : Number.isNaN(value)).toBe(true)
          }
        }
      }
    }
  })
})

describe('what may be turned at all', () => {
  const square = { level: 'bin' as const, rowExtent: [0, 100] as const, colExtent: [0, 100] as const }

  it('accepts one sequence against itself', () => {
    expect(isTurnable(square)).toBe(true)
    expect(isTurnable({ ...square, rowGroups: [{}] })).toBe(true)
  })

  it('refuses a block between two different stretches', () => {
    // No diagonal, so no distance from one.
    expect(isTurnable({ ...square, colExtent: [100, 200] as const })).toBe(false)
  })

  it('refuses a block spanning more than one sequence', () => {
    // A boundary between two sequences is a discontinuity in the x axis, and the
    // "distance" across it is not a distance.
    expect(isTurnable({ ...square, rowGroups: [{}, {}] })).toBe(false)
  })

  it('refuses a level where a cell is a whole sequence', () => {
    expect(isTurnable({ ...square, level: 'contig' })).toBe(false)
    expect(isTurnable({ ...square, level: 'genome' })).toBe(false)
  })

  /**
   * A block read round a circle carries one sequence **twice** — its tail, then
   * its head (SPECS §8.15) — and the one-run rule above refused it. That refusal
   * was silent in the worst way: `MatrixPanel.regrid` declines a block it cannot
   * turn, so the ladder read the very block the reader was sliding towards and
   * the picture simply stopped at the last bin, with no error anywhere.
   */
  it('accepts one sequence carried twice, which is what a circle looks like', () => {
    const wrapped = {
      ...square,
      wrapped: [0, 100] as const,
      rowGroups: [{ label: 'plasmid' }, { label: 'plasmid' }],
    }
    expect(isTurnable(wrapped)).toBe(true)
  })

  it('still refuses two runs of two different sequences, wrapped or not', () => {
    const two = [{ label: 'chrI' }, { label: 'chrII' }]
    expect(isTurnable({ ...square, rowGroups: two })).toBe(false)
    expect(isTurnable({ ...square, wrapped: [0, 100] as const, rowGroups: two })).toBe(false)
    // And a block with two runs of one name that was *not* read round a circle
    // is not a thing this viewer makes; refusing it costs nothing and keeps the
    // gate about the one case it was widened for.
    expect(isTurnable({ ...square, rowGroups: [{ label: 'x' }, { label: 'x' }] })).toBe(false)
  })
})

/**
 * The genomic axis under a turned block that crosses a junction.
 *
 * The turned picture's x axis is the thing every track, tick and annotation on
 * it is placed through (§8.4), so a wrapped block whose axis says the second
 * stretch is *past the end of the sequence* rather than *the beginning of it*
 * draws everything on the far side of the join a chromosome away.
 */
describe('the turned axis, round a junction', () => {
  const BINSIZE = 1000
  // A 100-bin sequence starting at absolute bin 0, read from bin 90 for 20 bins:
  // ten bins of its tail, then ten of its head.
  const LAP = 100

  it('reads the two stretches as the two ends of one sequence', () => {
    const axis = turnedAxis(
      { ncols: 40, originBin: 90 },
      { label: 'plasmid', firstBin: 0, length: LAP * BINSIZE },
      BINSIZE,
      [
        { start: 0, end: 10, unitStart: 0 },
        { start: 10, end: 20, unitStart: 100 },
      ],
    )
    expect(axis).not.toBeNull()
    expect(axis?.segments).toHaveLength(2)
    // A turned column is half a bin, so ten bins is twenty columns.
    expect(axis?.segments.map((seg) => [seg.unitStart, seg.unitEnd])).toEqual([
      [0, 20],
      [20, 40],
    ])
    // Column 0 is ten bins from the end of the sequence…
    expect(axis?.unitToLocus(0)?.bp).toBe(90 * BINSIZE)
    // …and the first column past the join is its very beginning, not a lap on.
    expect(axis?.unitToLocus(20)?.bp).toBe(0)
    expect(axis?.unitToLocus(24)?.bp).toBe(2 * BINSIZE)
  })

  it('is the ordinary single stretch when the block does not wrap', () => {
    const axis = turnedAxis(
      { ncols: 40, originBin: 90 },
      { label: 'plasmid', firstBin: 0, length: LAP * BINSIZE },
      BINSIZE,
    )
    expect(axis?.segments).toHaveLength(1)
    expect(axis?.unitToLocus(0)?.bp).toBe(90 * BINSIZE)
    expect(axis?.unitToLocus(2)?.bp).toBe(91 * BINSIZE)
  })
})

describe('the mirrored pair', () => {
  /**
   * A matrix that is *not* symmetric, so the two triangles can be told apart:
   * every cell above the matrix diagonal holds its separation, and every cell
   * below it holds the negative of the same number. Turned with the mirror on,
   * the first band must then be all non-negative and the second all
   * non-positive — which is one assertion that the second band is the other
   * file and not a second copy of the first.
   */
  function twoSided(n: number): RotatableBlock {
    return block(n, (r, c) => (r > c ? -(r - c) : c - r))
  }

  it('draws the block\u2019s other triangle beneath the first', () => {
    const turned = rotateBlock(twoSided(8), { maxSeparation: 3, mirror: true })
    expect(turned.fold).toBe(4)
    expect(turned.nrows).toBe(8)
    for (let separation = 0; separation <= 3; separation++) {
      const upper = rowOf(turned, rowForSeparation(turned, separation)).filter((v) =>
        Number.isFinite(v),
      )
      const lower = rowOf(turned, (turned.fold as number) + separation).filter((v) =>
        Number.isFinite(v),
      )
      expect(upper.length).toBeGreaterThan(0)
      expect(lower.length).toBe(upper.length)
      for (const value of upper) expect(value).toBe(separation)
      // The transpose: the same separation, taken from the other triangle.
      // `toBeCloseTo` rather than `toBe`, for the one cell where the two
      // triangles agree: the diagonal negates to `-0`, which is the same number.
      for (const value of lower) expect(value).toBeCloseTo(-separation, 10)
    }
  })

  it('gives both bands the same separation at the same height from the axis', () => {
    // The whole claim a mirrored pair makes: a contact 100 kb apart stands the
    // same distance above the shared axis in one file and below it in the other,
    // so the two are read against each other without reflecting either.
    const turned = rotateBlock(twoSided(10), { maxSeparation: 4, mirror: true })
    for (let separation = 0; separation <= 4; separation++) {
      expect(separationAt(turned, rowForSeparation(turned, separation))).toBe(separation)
      expect(separationAt(turned, (turned.fold as number) + separation)).toBe(separation)
    }
  })

  it('leaves the diagonal in both bands, since both files hold it', () => {
    // `blendAcrossDiagonal` gives the diagonal to the first file, and the
    // mirror reads the same cells for its own axis row: the alternative is a
    // dashed line of alternating owners down the middle of the picture.
    const turned = rotateBlock(twoSided(6), { maxSeparation: 2, mirror: true })
    const above = rowOf(turned, rowForSeparation(turned, 0)).filter((v) => Number.isFinite(v))
    const below = rowOf(turned, turned.fold as number).filter((v) => Number.isFinite(v))
    expect(above.every((v) => v === 0)).toBe(true)
    expect(below.every((v) => v === 0)).toBe(true)
  })

  it('says which band a row is in, and always the first without a mirror', () => {
    const turned = rotateBlock(twoSided(8), { maxSeparation: 3, mirror: true })
    expect(bandAt(turned, 0)).toBe(0)
    expect(bandAt(turned, 3)).toBe(0)
    expect(bandAt(turned, 4)).toBe(1)
    expect(bandAt(turned, 7)).toBe(1)
    const plain = rotateBlock(twoSided(8), { maxSeparation: 3 })
    expect(plain.fold).toBeUndefined()
    expect(bandAt(plain, 0)).toBe(0)
    expect(bandAt(plain, 3)).toBe(0)
  })

  it('names the same pair of bins from either band', () => {
    // A cell of the mirrored band came from `[j][i]`, and the pair it names is
    // still `(i, j)`: a contact is between two places whichever file drew it,
    // and everything downstream — the readout, a mark, the two hairlines under
    // the picture — indexes the square by that pair.
    const turned = rotateBlock(twoSided(8), { maxSeparation: 3, mirror: true })
    for (let column = 0; column < turned.ncols; column++) {
      const above = cellAt(turned, rowForSeparation(turned, 2), column)
      const below = cellAt(turned, (turned.fold as number) + 2, column)
      expect(below).toEqual(above)
    }
  })

  it('is pinned by its middle, where a single band is pinned by an edge', () => {
    // Which edge a turned block stands on is which end its *diagonal* is at, and
    // a mirrored pair's diagonal is the line down the middle rather than either
    // edge. It decides what a band deeper than its box loses: an edge takes the
    // whole surplus off one of the two files (`heatmap-navigation.test.ts`).
    const paired = rotateBlock(twoSided(8), { maxSeparation: 3, mirror: true })
    expect(anchorFor(paired)).toBe('middle')
    expect(anchorFor(rotateBlock(twoSided(8), { maxSeparation: 3 }))).toBe('end')
    expect(
      anchorFor(rotateBlock(twoSided(8), { maxSeparation: 3, direction: 'down' })),
    ).toBe('start')
    // A square map is centred like any picture.
    expect(anchorFor(null)).toBe('middle')
  })

  it('reaches no further than the block, on both sides', () => {
    // `maxSeparation` is clamped to what the block has cells for, and the
    // mirror is twice that band rather than twice whatever was asked for.
    const turned = rotateBlock(twoSided(4), { maxSeparation: 99, mirror: true })
    expect(turned.maxSeparation).toBe(3)
    expect(turned.fold).toBe(4)
    expect(turned.nrows).toBe(8)
  })
})

describe('the folded ruler', () => {
  it('runs outwards from the shared axis in both directions', () => {
    // One ruler read twice, which is what says the two bands are the same
    // measurement of two files. Without the fold the line simply carries on and
    // the lower band is labelled with negative distances.
    const turned = rotateBlock(separationMatrix(24), { maxSeparation: 11, mirror: true })
    const coords = separationCoords(turned, 1000)
    expect(coords.fold).toBe(12)
    const ticks = bpTicks(coords, [0, turned.nrows], 8)
    expect(ticks.length).toBeGreaterThan(1)
    for (const tick of ticks) expect(tick.bp).toBeGreaterThanOrEqual(0)
    // Every tick lands where the row it names actually stands: the separation
    // at that row, in base pairs.
    for (const tick of ticks) {
      const row = Math.floor(tick.unit)
      if (row < 0 || row >= turned.nrows) continue
      expect(separationAt(turned, row) * 1000).toBeCloseTo(tick.bp, 6)
    }
  })

  it('puts the same distance on both sides of the fold', () => {
    const turned = rotateBlock(separationMatrix(24), { maxSeparation: 11, mirror: true })
    const coords = separationCoords(turned, 1000)
    const ticks = bpTicks(coords, [0, turned.nrows], 8)
    const fold = coords.fold as number
    const above = ticks.filter((tick) => tick.unit < fold).map((tick) => tick.bp)
    const below = ticks.filter((tick) => tick.unit > fold).map((tick) => tick.bp)
    expect(above.length).toBeGreaterThan(0)
    expect(new Set(above)).toEqual(new Set(below))
  })

  it('leaves an unmirrored band exactly as it was', () => {
    const turned = rotateBlock(separationMatrix(24), { maxSeparation: 11 })
    expect(separationCoords(turned, 1000).fold).toBeUndefined()
  })
})

describe('the ruler up the side', () => {
  it('reads zero on the diagonal and grows towards the top', () => {
    // The gradient is negative because separation grows up the picture while a
    // row index grows down it — the one thing about this ruler that is not the
    // same as every other one.
    const coords = separationCoords({ maxSeparation: 40, direction: 'up' }, 1000)
    expect(coords.bpPerCell).toBe(-1000)
    // Row 40 is the diagonal, and its centre is at 40.5.
    expect(coords.bpAtOrigin + 40.5 * coords.bpPerCell).toBeCloseTo(0, 9)
    // Row 0 is the top of the band: 40 bins of separation, in base pairs.
    expect(coords.bpAtOrigin + 0.5 * coords.bpPerCell).toBeCloseTo(40_000, 9)
  })

  it('grows downward on the mirrored half of a comparison', () => {
    const coords = separationCoords({ maxSeparation: 40, direction: 'down' }, 1000)
    expect(coords.bpPerCell).toBe(1000)
    expect(coords.bpAtOrigin + 0.5 * coords.bpPerCell).toBeCloseTo(0, 9)
    expect(coords.bpAtOrigin + 40.5 * coords.bpPerCell).toBeCloseTo(40_000, 9)
  })

  it('agrees with the separation the readout names, row for row', () => {
    // Two answers to "how far from the diagonal is this row", derived
    // separately: the ruler's line and `separationAt`'s index arithmetic. A
    // ruler that disagreed with the readout under the pointer would be the
    // worst kind of wrong, because each on its own looks right.
    const rotated = { maxSeparation: 25, direction: 'up' as const }
    const coords = separationCoords(rotated, 2000)
    for (const row of [0, 1, 7, 24, 25]) {
      expect(coords.bpAtOrigin + (row + 0.5) * coords.bpPerCell).toBeCloseTo(
        separationBp(separationAt(rotated, row), 2000),
        9,
      )
    }
  })
})

describe('ticks on a descending axis', () => {
  it('are the same round steps as on an ascending one', () => {
    const up = separationCoords({ maxSeparation: 40, direction: 'up' }, 1000)
    const down = separationCoords({ maxSeparation: 40, direction: 'down' }, 1000)
    const ofUp = bpTicks(up, [0, 41], 6).map((t) => t.bp).sort((a, b) => a - b)
    const ofDown = bpTicks(down, [0, 41], 6).map((t) => t.bp).sort((a, b) => a - b)
    expect(ofUp).toEqual(ofDown)
    expect(ofUp[0]).toBe(0)
  })

  it('puts each tick back on the row that carries it', () => {
    const coords = separationCoords({ maxSeparation: 40, direction: 'up' }, 1000)
    for (const tick of bpTicks(coords, [0, 41], 6)) {
      expect(coords.bpAtOrigin + tick.unit * coords.bpPerCell).toBeCloseTo(tick.bp, 6)
      // …and inside the band, rather than off the top of it.
      expect(tick.unit).toBeGreaterThanOrEqual(0)
      expect(tick.unit).toBeLessThanOrEqual(41)
    }
  })
})

describe('how deep the band opens', () => {
  it('is a quarter of the block until somebody says otherwise', () => {
    expect(turnDepthFor({ nrows: 500, ncols: 500 }, null)).toBe(125)
    // A fraction, not a distance: the same rule has to serve a 4.6 Mb bacterial
    // chromosome and a 250 Mb human one.
    expect(turnDepthFor({ nrows: 40, ncols: 40 }, null)).toBe(10)
  })

  it('takes the shorter axis, so a rectangle cannot ask for rows it has not got', () => {
    expect(turnDepthFor({ nrows: 500, ncols: 60 }, null)).toBe(15)
  })

  it('gives the reader what they dragged to, inside the block', () => {
    expect(turnDepthFor({ nrows: 500, ncols: 500 }, 300)).toBe(300)
    expect(turnDepthFor({ nrows: 500, ncols: 500 }, 9_000)).toBe(499)
  })

  it('bottoms out at one row rather than at none', () => {
    // Dragging the edge onto the diagonal means "as shallow as it goes", not
    // "gone" — and a band of zero rows is a picture with no picture in it.
    expect(turnDepthFor({ nrows: 500, ncols: 500 }, 0)).toBe(1)
    expect(turnDepthFor({ nrows: 500, ncols: 500 }, -40)).toBe(1)
  })

  it('has something to draw even for a block two bins across', () => {
    expect(turnDepthFor({ nrows: 2, ncols: 2 }, null)).toBe(1)
    expect(turnDepthFor({ nrows: 1, ncols: 1 }, null)).toBe(1)
  })

  /**
   * The currency a **deck** shares, and why it is a distance rather than a
   * depth.
   *
   * A band is cut as deep as the box it is drawn in has rows for, which is the
   * right rule for one map and cannot work for several: a grid lays its cells
   * out over more than one frame, so two panels asking their own boxes at their
   * own moments cut two different bands — and the deck's lock then refused to
   * move them together, in a sentence blaming the files' resolutions for what
   * was a layout race. The fix is the one the lock itself already makes: share
   * the *distance*, and let each panel convert it through its own bin size.
   */
  describe('as a distance every panel can convert', () => {
    it('is the row count in bins, which is the lattice’s own identity', () => {
      // A row is half a bin of height and a whole bin of separation
      // (`separationForRows`), so a band of 400 rows on a 9 kb grid reaches
      // 3.6 Mb from the diagonal.
      expect(reachForRows(400, 9000)).toBe(3_600_000)
      expect(rowsForReach(3_600_000, 9000)).toBe(400)
    })

    it('round-trips at whatever bin size the panel is on', () => {
      for (const binsize of [1000, 5000, 9000, 250_000]) {
        expect(rowsForReach(reachForRows(137, binsize), binsize)).toBe(137)
      }
    })

    it('puts two panels of unequal resolution at the same distance', () => {
      // The case the shared *depth* could never serve: 400 rows means 3.6 Mb on
      // one grid and 400 kb on the other, so a deck that shared the row count
      // would have drawn the two bands to wildly different reaches and called it
      // one navigation.
      const reach = reachForRows(400, 9000)
      expect(rowsForReach(reach, 1000)).toBe(3600)
      expect(reachForRows(rowsForReach(reach, 1000), 1000)).toBe(reach)
    })

    it('rounds rather than floors, so neither side loses a bin', () => {
      // The two panels are converting the same number through different sizes,
      // and a floor on both would drift them apart by up to a bin each.
      expect(rowsForReach(3_599_999, 9000)).toBe(400)
      expect(rowsForReach(3_604_000, 9000)).toBe(400)
    })

    it('is never nothing, on `turnDepthFor`’s rule', () => {
      expect(rowsForReach(0, 9000)).toBe(1)
      expect(rowsForReach(-1, 9000)).toBe(1)
      // A bin size that never arrived must not divide by zero.
      expect(rowsForReach(12, 0)).toBe(12)
      expect(reachForRows(3, 0)).toBe(3)
    })
  })

  it('produces a block whose rows are the depth, plus the diagonal', () => {
    // The join between the two: `watchDepth` reads a band's depth back as
    // `maxSeparation + 1`, and a drag that did not agree with what the rotation
    // produced would creep by a row per press.
    const depth = turnDepthFor({ nrows: 40, ncols: 40 }, 12)
    expect(rotateBlock(block(40, () => 1), { maxSeparation: depth }).nrows).toBe(depth + 1)
  })
})

/**
 * A drag across a turned map, read back as bins.
 *
 * The gesture's half of the inverse. `cellAt` answers for one cell and this
 * answers for a *band*, which is what a selection and a 4C anchor both are — and
 * the two have to agree, or the region a marquee opens is not the region its
 * chips were written for.
 */
describe('the bins a band of turned columns covers', () => {
  it('halves the columns, because a column is half a bin', () => {
    expect(binsForColumns([20, 40], 100)).toEqual([10, 20])
  })

  it('rounds outward, so a band names every bin it touched', () => {
    // Columns 21–39 lie inside bins 10–20: a reader who dragged across them
    // meant those bins, not the ones the band wholly covered.
    expect(binsForColumns([21, 39], 100)).toEqual([10, 20])
  })

  it('is at least one bin, however small the drag', () => {
    expect(binsForColumns([20, 20], 100)).toEqual([10, 11])
    expect(binsForColumns([21, 21], 100)).toEqual([10, 11])
  })

  it('stops at the block, since a drag is clamped to the plot and not to the data', () => {
    expect(binsForColumns([0, 4_000], 100)).toEqual([0, 100])
    // …and still hands back a band when the whole drag is past the end.
    expect(binsForColumns([500, 600], 100)).toEqual([99, 100])
  })

  it('agrees with the cell inverse about where a column is', () => {
    // The band from one column, against `cellAt`'s answer for the same column on
    // the diagonal row: both must name the bin the reader is pointing at.
    const rotated = rotateBlock(block(16, (r, c) => Math.abs(r - c)), { maxSeparation: 6 })
    for (const column of [0, 1, 8, 9, 20, 21]) {
      const cell = cellAt(rotated, rowForSeparation(rotated, 0), column)
      expect(binsForColumns([column, column + 1], 16)[0]).toBe(cell?.row)
    }
  })
})

/**
 * The guides on a turned map, as geometry rather than as canvas calls.
 *
 * What the picture must not do is answer "which two places is this?" with a
 * cross. A turned map's two directions are not its two axes: hold one anchor
 * still and the contact walks *diagonally* as the separation grows, so a
 * vertical rule through the pointer crosses contacts between two other places
 * at every row but its own. The assertions below are the two that make the
 * difference visible — a ray must land on the anchor's own column when it
 * reaches the axis, and the two rays must leave the pointer in opposite
 * directions.
 */
describe('the rays a guide follows', () => {
  it('meets the axis at each of the two anchors', () => {
    const rotated = rotateBlock(separationMatrix(16), { maxSeparation: 6 })
    const row = rowForSeparation(rotated, 4)
    // Bins 3 and 7: the cell fills columns 10 and 11, so the pointer is over
    // either of them and the answer must not depend on which.
    for (const column of [10, 11]) {
      const at = turnedCentre(rotated, row, column)
      // The diagonal's own row, where separation is nothing and the picture's
      // two anchors have become one place.
      const axis = rowForSeparation(rotated, 0) + 0.5
      const met = anchorRays(at, [axis]).map((ray) => ray.to.col)
      expect(met.sort((a, b) => a - b)).toEqual(anchorColumns(rotated, row, column))
    }
  })

  it('names the pair the readout names', () => {
    const rotated = rotateBlock(separationMatrix(16), { maxSeparation: 6 })
    const row = rowForSeparation(rotated, 4)
    const cell = cellAt(rotated, row, 10)
    // A bin is two columns wide, so its middle is `2b + 1` — the coordinate a
    // track under the map is drawn in.
    expect(anchorColumns(rotated, row, 10)).toEqual([2 * cell!.row + 1, 2 * cell!.col + 1])
  })

  it('answers a contact with itself with one line, not two', () => {
    const rotated = rotateBlock(separationMatrix(16), { maxSeparation: 6 })
    expect(anchorColumns(rotated, rowForSeparation(rotated, 0), 8)).toHaveLength(1)
  })

  it('leaves the point in both directions, at one column per row', () => {
    const rays = anchorRays({ col: 20, row: 6.5 }, [0])
    expect(rays.map((ray) => ray.to.col).sort((a, b) => a - b)).toEqual([13.5, 26.5])
    for (const ray of rays) {
      expect(Math.abs(ray.to.col - ray.from.col)).toBeCloseTo(Math.abs(ray.to.row - ray.from.row), 10)
    }
  })

  it('reaches both edges of the band, so the X is whatever part of one fits', () => {
    const rotated = rotateBlock(separationMatrix(16), { maxSeparation: 6 })
    const at = turnedCentre(rotated, rowForSeparation(rotated, 3), 12)
    const rows = anchorRays(at, [0, rotated.nrows]).map((ray) => ray.to.row)
    expect(rows.filter((row) => row === 0)).toHaveLength(2)
    expect(rows.filter((row) => row === rotated.nrows)).toHaveLength(2)
  })

  it('puts the contact’s middle between the two columns it fills', () => {
    const rotated = rotateBlock(separationMatrix(16), { maxSeparation: 6 })
    const row = rowForSeparation(rotated, 4)
    expect(turnedCentre(rotated, row, 10)).toEqual(turnedCentre(rotated, row, 11))
    expect(turnedCentre(rotated, row, 10).col).toBe(11)
  })
})

/**
 * What a **place** casts on a turned map — the V a pointer on a track draws, and
 * what a line the reader drew becomes there (§17.4).
 */
describe('the rays a place casts', () => {
  it('stands a V on the diagonal and opens it to the far edge', () => {
    const rotated = rotateBlock(separationMatrix(16), { maxSeparation: 6 })
    const rays = placeRays(rotated, 9)
    expect(rays).toHaveLength(2)
    const axis = rowForSeparation(rotated, 0) + 0.5
    for (const ray of rays) expect(ray.from).toEqual({ col: 9, row: axis })
    expect(rays.map((ray) => ray.to.row)).toEqual([0, 0])
    // Each ray meets the columns of the contacts it anchors: one bin further
    // apart per row, and a bin is two columns, of which the pair moves one.
    expect(rays.map((ray) => ray.to.col).sort((a, b) => a - b)).toEqual([9 - axis, 9 + axis])
  })

  it('opens downwards on a band turned the other way', () => {
    const rotated = rotateBlock(separationMatrix(16), { maxSeparation: 6, direction: 'down' })
    const rays = placeRays(rotated, 9)
    for (const ray of rays) expect(ray.from.row).toBe(0.5)
    expect(rays.map((ray) => ray.to.row)).toEqual([rotated.nrows, rotated.nrows])
  })

  it('stands one V in each band of a mirrored pair', () => {
    const rotated = rotateBlock(separationMatrix(16), { maxSeparation: 6, mirror: true })
    const rays = placeRays(rotated, 9)
    expect(rays).toHaveLength(4)
    expect(rays.filter((ray) => ray.to.row === 0)).toHaveLength(2)
    expect(rays.filter((ray) => ray.to.row === rotated.nrows)).toHaveLength(2)
    expect(rays.filter((ray) => ray.from.row === rotated.fold! + 0.5)).toHaveLength(2)
  })
})
