// @dev-feature predict
/**
 * A contact map predicted from the sequence (SPECS §34.14).
 *
 * The arithmetic is the claim: a square filled from the wrong windows, or
 * averaged in the wrong space, looks exactly like a square filled from the
 * right ones. So each piece is held to a hand computation — the grid, which
 * windows a square needs, what a cell is the mean of, and what is left blank
 * because the model cannot be asked.
 */

import { describe, expect, it } from 'vitest'

import {
  contactGridOf,
  contactNote,
  fillContacts,
  reach,
  windowsForSquare,
  type Axis,
} from '../../src/predict/contacts'
import { outputOf, weightAt, windowCount } from '../../src/predict/grid'
import { samePresentation, type LowerPresentation } from '@/ui/LowerReading'

/** Orca's own geometry: 1 Mb in, 250 bins of 4,000 out. */
const ORCA = { input: 1_000_000, output: 1_000_000, offset: 0, bin: 4_000 }
const grid = contactGridOf(ORCA)

/** An axis of `n` cells of `span` bases, starting at `from`. */
function axis(from: number, span: number, n: number, contig = 'chr21'): Axis {
  const edges = new Float64Array(n + 1)
  for (let at = 0; at <= n; at++) edges[at] = from + at * span
  return { edges, contig }
}

/** A window whose every cell is `value`, so a blend is checkable. */
function flat(value: number): Float32Array {
  return new Float32Array(grid.cells * grid.cells).fill(value)
}

describe('the grid a contact model tiles with', () => {
  it('is 250 bins of 4,000, stepping by half the window', () => {
    expect(grid.cells).toBe(250)
    expect(grid.bin).toBe(4_000)
    // A quarter of the window at each end, so the tile is about half of it.
    expect(grid.fade).toBe(62 * 4_000)
    expect(grid.tile).toBe(1_000_000 - 2 * 62 * 4_000)
    expect(grid.tile).toBe(504_000)
    expect(grid.fade % grid.bin).toBe(0)
    expect(grid.tile % grid.bin).toBe(0)
  })

  it('overlaps by enough that any pair within a tile shares a window', () => {
    // The property the step is chosen for: for every pair of positions less
    // than `reach` apart, some window holds both.
    const length = 10_000_000
    const count = windowCount(grid, length)
    for (const [a, b] of [
      [1_000_000, 1_000_000 + reach(grid) - 1],
      [2_345_678, 2_345_678 + 100_000],
      [5_000_000, 5_000_000 + 503_999],
    ]) {
      const shared = []
      for (let k = 0; k < count; k++) {
        const span = outputOf(grid, k)
        if (a >= span.start && b < span.end) shared.push(k)
      }
      expect(shared.length).toBeGreaterThan(0)
    }
  })

  it('fades much harder than a coverage window, and says why by its numbers', () => {
    // A coverage grid's fade is a hundred bases whatever its bin; this one is
    // a quarter of the window, because a pair at the edge has no context past
    // it rather than merely a seam.
    expect(grid.fade).toBeGreaterThan(100_000)
    expect(grid.fade / grid.output).toBeCloseTo(0.248, 3)
  })

  it('still has two neighbours’ weights summing to one across the overlap', () => {
    // The invariant every grid here keeps: where two windows both answer, the
    // blend is a proper average and not a brightening.
    for (let j = 0; j < grid.output; j += 4_000) {
      const mine = weightAt(grid, j)
      const theirs = weightAt(grid, j + grid.tile)
      const below = weightAt(grid, j - grid.tile)
      const total = mine + (j + grid.tile < grid.output ? theirs : 0) + (j - grid.tile >= 0 ? below : 0)
      expect(total).toBeCloseTo(1, 6)
    }
  })
})

describe('which windows a square needs', () => {
  it('takes every window whose own span touches the view', () => {
    const windows = windowsForSquare(grid, 10_000_000, 2_000_000, 2_500_000)
    expect(windows.length).toBeGreaterThan(0)
    for (const k of windows) {
      const span = outputOf(grid, k)
      expect(span.end).toBeGreaterThan(2_000_000)
      expect(span.start).toBeLessThan(2_500_000)
    }
  })

  it('asks for a handful at a megabase, not a genome', () => {
    expect(windowsForSquare(grid, 46_709_983, 20_000_000, 21_000_000).length).toBeLessThanOrEqual(5)
  })

  it('is empty for an empty view, and for a sequence with no windows', () => {
    expect(windowsForSquare(grid, 10_000_000, 500, 500)).toEqual([])
    expect(windowsForSquare(grid, 0, 0, 1_000)).toEqual([])
  })
})

describe('filling a square from what is held', () => {
  it('writes one window’s own value where only it answers', () => {
    const held = new Map([[2, flat(Math.log(4))]])
    const span = outputOf(grid, 2)
    // A small square in the middle of window 2, where no neighbour reaches far
    // enough to dilute it... and where they do, they hold the same value.
    const mid = span.start + grid.output / 2
    const rows = axis(mid, 4_000, 4)
    const cols = axis(mid, 4_000, 4)
    const into = new Float32Array(16)
    const fill = fillContacts({ grid, rows, cols, held, into })
    expect(fill.filled).toBe(16)
    expect(fill.blank).toBe(0)
    for (const value of into) expect(value).toBeCloseTo(Math.log(4), 6)
  })

  it('averages the fold, not its logarithm', () => {
    // Two windows that both cover the middle, one saying ×1 and one saying
    // ×100. Their weights there are equal, so the answer is the mean of the
    // folds — 50.5 — and emphatically not the geometric mean, which is 10.
    const a = outputOf(grid, 3)
    const b = outputOf(grid, 4)
    const overlapFrom = Math.max(a.start, b.start)
    const overlapTo = Math.min(a.end, b.end)
    const mid = (overlapFrom + overlapTo) / 2
    const held = new Map([
      [3, flat(Math.log(1))],
      [4, flat(Math.log(100))],
    ])
    const rows = axis(mid, 4_000, 1)
    const cols = axis(mid, 4_000, 1)
    const into = new Float32Array(1)
    fillContacts({ grid, rows, cols, held, into, samples: 1 })
    const got = Math.exp(into[0]!)
    // Weights at the exact centre of the overlap are equal, so this is 50.5.
    expect(got).toBeGreaterThan(20)
    expect(Math.log(got)).toBeGreaterThan(Math.log(10) + 0.5)
  })

  it('leaves a pair no window holds blank, and says it is beyond the reach', () => {
    const held = new Map([[0, flat(0)], [1, flat(0)], [2, flat(0)]])
    // Two stretches a long way apart: no window holds both.
    const rows = axis(0, 4_000, 2)
    const cols = axis(3_000_000, 4_000, 2)
    const into = new Float32Array(4)
    const fill = fillContacts({ grid, rows, cols, held, into })
    expect(fill.filled).toBe(0)
    expect(fill.blank).toBe(4)
    expect(fill.beyond).toBe(4)
    for (const value of into) expect(Number.isNaN(value)).toBe(true)
  })

  it('tells a blank cell from a zero one', () => {
    // Zero is a real prediction — a pair contacting exactly as much as its
    // distance predicts — so it must not be written where nothing is known.
    const held = new Map([[1, flat(0)]])
    const span = outputOf(grid, 1)
    const rows = axis(span.start + 100_000, 4_000, 1)
    const cols = axis(span.start + 120_000, 4_000, 1)
    const into = new Float32Array(1)
    const fill = fillContacts({ grid, rows, cols, held, into })
    expect(fill.filled).toBe(1)
    expect(into[0]).toBeCloseTo(0, 6)
    expect(Number.isNaN(into[0]!)).toBe(false)
  })

  it('samples a block cell wider than the model’s bin, rather than its centre', () => {
    // A view at 20 kb over a model binned at 4 kb: the cell spans five of the
    // model's, and its value is the mean of them.
    const span = outputOf(grid, 2)
    const base = span.start + 200_000
    const values = flat(0)
    // Give the five model bins under one 20 kb cell distinct values.
    const first = Math.floor((base - span.start) / grid.bin)
    for (let step = 0; step < 5; step++) {
      for (let j = 0; j < grid.cells; j++) {
        values[(first + step) * grid.cells + j] = Math.log(step + 1)
        values[j * grid.cells + (first + step)] = Math.log(step + 1)
      }
    }
    const held = new Map([[2, values]])
    const rows = axis(base, 20_000, 1)
    const cols = axis(base, 20_000, 1)
    const into = new Float32Array(1)
    fillContacts({ grid, rows, cols, held, into, samples: 5 })
    // Somewhere between the smallest and the largest of what it covers, and
    // not equal to either, which a centre-only read would have given.
    const got = Math.exp(into[0]!)
    expect(got).toBeGreaterThan(1)
    expect(got).toBeLessThan(5)
  })

  it('fills nothing, and says so, when no window is held at all', () => {
    const rows = axis(0, 4_000, 3)
    const cols = axis(0, 4_000, 3)
    const into = new Float32Array(9)
    const fill = fillContacts({ grid, rows, cols, held: new Map(), into })
    expect(fill.filled).toBe(0)
    expect(contactNote(fill, grid)).toMatch(/nothing predicted/)
  })
})

describe('what a reader is told about a half-blank square', () => {
  it('says nothing at all when the square is full', () => {
    expect(contactNote({ filled: 100, blank: 0, beyond: 0 }, grid)).toBeUndefined()
  })

  it('names the reach when the blank is the model’s own limit', () => {
    const note = contactNote({ filled: 100, blank: 100, beyond: 100 }, grid)
    expect(note).toMatch(/504 kb of the diagonal/)
    expect(note).toMatch(/as far as one window reaches/)
  })

  it('says how much is done when the blank is work still to do', () => {
    const note = contactNote({ filled: 75, blank: 25, beyond: 0 }, grid)
    expect(note).toMatch(/75%/)
    expect(note).toMatch(/still being computed/)
  })
})

describe('what the note says about this view', () => {
  const orca = contactGridOf({ input: 1_000_000, output: 1_000_000, offset: 0, bin: 4_000 })

  it('counts the band in cells of the picture, not only in the model’s kilobases', () => {
    // The real case: chr9:85,000,000–121,500,000 drawn 146 cells across at
    // 250 kb. Orca reaches 504 kb, which is a band of a few cells against a
    // hundred and forty-six — a hairline that looks exactly like the triangle
    // above it, and is what sent somebody looking for a bug.
    const said = contactNote({ filled: 998, blank: 20_318, beyond: 20_240 }, orca, 146)
    expect(said).toContain('504 kb of the diagonal')
    expect(said).toContain('of 146 here')
    expect(said).toContain('zoom to about 1 Mb')
  })

  it('says only the reach where the band is wide enough to see', () => {
    // Zoomed in: the same reach now covers most of the picture.
    const said = contactNote({ filled: 3_000, blank: 1_000, beyond: 900 }, orca, 100)
    expect(said).toBe('predicted within 504 kb of the diagonal — as far as one window reaches')
  })

  it('says only the reach when it is not told how wide the picture is', () => {
    const said = contactNote({ filled: 998, blank: 20_318, beyond: 20_240 }, orca)
    expect(said).toBe('predicted within 504 kb of the diagonal — as far as one window reaches')
  })

  it('still says nothing where the square is complete', () => {
    expect(contactNote({ filled: 100, blank: 0, beyond: 0 }, orca, 10)).toBeUndefined()
  })

  it('still says what is coming where the rest is being computed', () => {
    const said = contactNote({ filled: 50, blank: 50, beyond: 0 }, orca, 10)
    expect(said).toBe('50% predicted · the rest is still being computed')
  })
})

describe('the lower reading knows the predicted switch moved', () => {
  // The defect this guards: `LowerReading.sync` compares every field of the
  // lower presentation to decide whether the triangle must be derived again,
  // and `predicted` was missing from the list. Pressing the switch therefore
  // reported *nothing changed*, `rederive` returned before deriving anything,
  // and the only thing that moved was the switch's own label — so the triangle
  // went on showing the reading it already had, which is the map again. Both
  // halves then looked identical, because they were.
  const base = {
    on: true,
    set: false,
    scores: { choices: [], current: 'counts', onChange: () => {} },
    derive: {},
    scale: { transform: 'log10', colormap: 'default' },
    onToggle: () => {},
  } as unknown as LowerPresentation
  const withPredicted = (on: boolean, set = 'orca') =>
    ({
      ...base,
      predicted: { on, set, model: 'Orca', onToggle: () => {} },
    }) as unknown as LowerPresentation

  it('is not the same presentation when the switch is pressed', () => {
    expect(samePresentation(withPredicted(false), withPredicted(true))).toBe(false)
  })

  it('is not the same presentation when a second model takes the triangle', () => {
    expect(samePresentation(withPredicted(true, 'orca'), withPredicted(true, 'other'))).toBe(false)
  })

  it('is the same presentation when nothing about the prediction moved', () => {
    expect(samePresentation(withPredicted(true), withPredicted(true))).toBe(true)
  })

  it('is not the same when the prediction is offered where it was not', () => {
    expect(samePresentation(base, withPredicted(false))).toBe(true)
    expect(samePresentation(base, withPredicted(true))).toBe(false)
  })
})
