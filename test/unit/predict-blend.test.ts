// @dev-feature predict
/**
 * The blend an export is written from, held against the one a lane draws
 * (§34.6).
 *
 * There are two, and there have to be: a lane blends the few thousand
 * positions on screen out of whatever the worker is holding, and an export
 * blends whole sequences out of everything the cache has. What must never
 * differ is the number. A reader who exports the stretch they are looking at
 * and opens it in IGV beside this app would otherwise find two tracks with one
 * name, and no way to tell which is the model's opinion — so these are held to
 * **each other**, base for base, rather than each to a fixture of its own.
 *
 * What is pinned besides: a stretch nobody predicted is a hole and not a zero,
 * a window the model refused is the same hole, and a circle's origin is
 * crossed by the same fade here as there.
 */

import { describe, expect, it } from 'vitest'

import { PredictedSet, type PredictedWindow } from '@/annotations/worker/predicted'
import { blendTrack, neighboursOf, type HeldWindow } from '@/predict/blend'
import { packHalf } from '@/predict/f16'
import { gridOf, windowCount } from '@/predict/grid'

const TRACKS = 2
const GEOMETRY = { input: 16000, output: 2000, offset: 7000 }
const grid = gridOf(GEOMETRY)
const LENGTH = 60_000
const SCALE = [2, 4]

/** A window whose values ramp, so a blend that shifts anything shows it. */
function ramp(k: number): Uint16Array {
  const out = new Float32Array(TRACKS * grid.output)
  for (let t = 0; t < TRACKS; t++) {
    for (let j = 0; j < grid.output; j++) {
      // Distinct per track, per window and per base, and inside half
      // precision's exact range so neither side loses anything to rounding.
      out[t * grid.output + j] = (t + 1) * 0.25 + k * 0.5 + j / 4096
    }
  }
  return packHalf(out)
}

function setOf(windows: readonly number[], circular = false): PredictedSet {
  const set = new PredictedSet({
    set: 'set',
    tracks: TRACKS,
    geometry: GEOMETRY,
    contigs: [{ name: 'I', length: LENGTH }],
    ...(circular ? { circular: ['I'] } : {}),
    space: 'arcsinh',
    scale: SCALE,
  })
  set.add(windows.map((k): PredictedWindow => ({ contig: 'I', k, values: ramp(k) })))
  return set
}

function heldOf(windows: readonly number[]): HeldWindow[] {
  return windows.map((k) => ({ k, values: ramp(k) }))
}

/** What the export writes, as one value per base or `NaN` where there is none. */
function exported(windows: readonly number[], units: 'cpm' | 'arcsinh', circular = false): Float64Array {
  const out = new Float64Array(LENGTH).fill(Number.NaN)
  for (const span of blendTrack({
    contig: 'I',
    length: LENGTH,
    grid,
    circular,
    tracks: TRACKS,
    track: 0,
    scale: SCALE[0],
    space: 'arcsinh',
    units,
    windows: heldOf(windows),
  })) {
    for (let at = span.start; at < span.end; at++) out[at] = span.values[at - span.start]
  }
  return out
}

/** What the lane draws over the same bases, read at its own resolution. */
function drawn(windows: readonly number[], units: 'cpm' | 'arcsinh', circular = false): Float64Array {
  const set = setOf(windows, circular)
  const out = new Float64Array(LENGTH).fill(Number.NaN)
  const answer = set.sample(
    { set: 'set', track: 0, units },
    [{ contig: 'I', start: 0, end: LENGTH }],
    1,
    true,
    null,
  )
  for (const region of answer.regions) {
    for (const [at, value] of region.values.entries()) {
      const base = region.starts[at]
      if (base >= 0 && base < LENGTH) out[base] = value
    }
  }
  return out
}

function agree(windows: readonly number[], units: 'cpm' | 'arcsinh', circular = false): void {
  const file = exported(windows, units, circular)
  const lane = drawn(windows, units, circular)
  let compared = 0
  for (let at = 0; at < LENGTH; at++) {
    const a = file[at]
    const b = lane[at]
    // A hole on one side is a hole on the other.
    expect(Number.isNaN(a), `base ${at}`).toBe(Number.isNaN(b))
    if (Number.isNaN(a)) continue
    expect(a, `base ${at}`).toBeCloseTo(b, 6)
    compared++
  }
  expect(compared).toBeGreaterThan(0)
}

describe('the blend an export is written from', () => {
  it('is the lane’s, base for base, across a run of windows', () => {
    agree([5, 6, 7, 8], 'cpm')
  })

  it('is the lane’s in the model’s own units too', () => {
    agree([5, 6, 7, 8], 'arcsinh')
  })

  it('is the lane’s where a window stands alone, fades and all', () => {
    // No neighbour to cross-fade with: both sides take the one window at full
    // strength over its whole output, ramps included.
    agree([11], 'cpm')
  })

  it('is the lane’s across a hole, which neither side fills', () => {
    agree([4, 5, 9, 10], 'cpm')
  })

  it('is the lane’s round the origin of a circle (§8.15)', () => {
    const count = windowCount(grid, LENGTH)
    agree([0, 1, count - 2, count - 1], 'cpm', true)
  })

  it('writes a hole rather than a zero where nothing was predicted', () => {
    const spans = blendTrack({
      contig: 'I',
      length: LENGTH,
      grid,
      circular: false,
      tracks: TRACKS,
      track: 0,
      scale: SCALE[0],
      space: 'arcsinh',
      units: 'cpm',
      windows: heldOf([5, 6]),
    })
    // One run, covering those two windows' outputs and nothing else: window
    // k's output runs from `k * tile - fade` for `output` bases, so two
    // neighbours cover from the first's start to the second's end.
    expect(spans).toHaveLength(1)
    expect(spans[0].start).toBe(5 * grid.tile - grid.fade)
    expect(spans[0].end).toBe(6 * grid.tile - grid.fade + grid.output)
    expect(spans[0].values).toHaveLength(spans[0].end - spans[0].start)
    expect([...spans[0].values].every((value) => Number.isFinite(value))).toBe(true)
  })

  it('leaves a window the model refused out, as the lane does', () => {
    const spans = blendTrack({
      contig: 'I',
      length: LENGTH,
      grid,
      circular: false,
      tracks: TRACKS,
      track: 0,
      scale: SCALE[0],
      space: 'arcsinh',
      units: 'cpm',
      // The middle one is a gap: too much unreadable sequence for the model.
      windows: [{ k: 5, values: ramp(5) }, { k: 6, values: null }, { k: 7, values: ramp(7) }],
    })
    // Two runs, with the refused window's own tile between them — the fades of
    // its neighbours still reach into it, so the hole is its tile less those.
    expect(spans.length).toBe(2)
    expect(spans[0].end).toBeLessThan(spans[1].start)
  })

  it('reads one track and not its neighbour', () => {
    const one = blendTrack({
      contig: 'I', length: LENGTH, grid, circular: false, tracks: TRACKS, track: 0,
      scale: SCALE[0], space: 'arcsinh', units: 'arcsinh', windows: heldOf([5]),
    })
    const two = blendTrack({
      contig: 'I', length: LENGTH, grid, circular: false, tracks: TRACKS, track: 1,
      scale: SCALE[1], space: 'arcsinh', units: 'arcsinh', windows: heldOf([5]),
    })
    expect(one[0].values[100]).not.toBeCloseTo(two[0].values[100], 4)
  })

  it('answers nothing for a sequence with nothing held', () => {
    expect(
      blendTrack({
        contig: 'I', length: LENGTH, grid, circular: false, tracks: TRACKS, track: 0,
        scale: SCALE[0], space: 'arcsinh', units: 'cpm', windows: [],
      }),
    ).toEqual([])
  })

  it('asks for the neighbours a run’s edges need', () => {
    expect(neighboursOf([5, 6], 100)).toEqual([4, 5, 6, 7])
    // Never past the ends of the sequence's own grid.
    expect(neighboursOf([0], 100)).toEqual([0, 1])
    expect(neighboursOf([99], 100)).toEqual([98, 99])
  })
})

// ---------------------------------------------------------------------------
// A binned model
// ---------------------------------------------------------------------------

/**
 * What a bin means on the way out: one predicted value standing for 32 bases.
 *
 * The lane and the export both read a window's values through `cellAt`, so a
 * bin is drawn flat across its own bases — and the cross-fade still runs per
 * base, so where two windows overlap their steps are averaged into a ramp
 * rather than meeting as a cliff.
 */
describe('a window whose values are bins', () => {
  const BIN = 32
  const BINNED = { input: 8_192, output: 4_096, offset: 2_048, bin: BIN }
  const binned = gridOf(BINNED)
  const SEQ = 40_000

  /** Window `k`'s bins, each a value of its own so any smearing shows. */
  const bins = (k: number): Uint16Array => {
    const out = new Float32Array(1 * binned.cells)
    for (let c = 0; c < binned.cells; c++) out[c] = k * 100 + c / 16
    return packHalf(out)
  }

  const held = (ks: readonly number[]): HeldWindow[] =>
    ks.map((k) => ({ k, values: bins(k) }))

  const spansOf = (ks: readonly number[]) =>
    blendTrack({
      contig: 'I',
      length: SEQ,
      grid: binned,
      circular: false,
      tracks: 1,
      track: 0,
      scale: 1,
      space: 'cpm' as const,
      units: 'cpm' as const,
      windows: held(ks),
    })

  it('draws each bin flat across its own bases', () => {
    const spans = spansOf([1])
    expect(spans.length).toBe(1)
    const { start, values } = spans[0]
    // Inside the window, away from either fade, a run of 32 bases is one value.
    const at = binned.fade + 3 * BIN - (start % BIN === 0 ? 0 : 0)
    const first = values[at]
    for (let d = 0; d < BIN; d++) {
      // The bases of one bin, found by stepping from a bin boundary.
      const base = at - (at % BIN) + d
      expect(values[base]).toBeCloseTo(values[at - (at % BIN)], 6)
    }
    expect(first).toBeGreaterThan(0)
    // …and the next bin is a different value, so nothing has been flattened.
    const next = at - (at % BIN) + BIN
    expect(values[next]).not.toBeCloseTo(values[at - (at % BIN)], 6)
  })

  it('averages two windows across the overlap rather than stepping', () => {
    const one = spansOf([2])
    const both = spansOf([2, 3])
    expect(one.length).toBe(1)
    expect(both.length).toBe(1)
    // Where only window 2 reaches, the two agree; where 3 also reaches, the
    // blend has moved towards 3's much larger values.
    const deep = binned.tile * 2 + binned.fade + 500 - both[0].start
    const seam = binned.tile * 3 - both[0].start
    expect(both[0].values[deep]).toBeCloseTo(one[0].values[deep + (one[0].start - both[0].start)], 3)
    expect(both[0].values[seam]).toBeGreaterThan(one[0].values[seam + (one[0].start - both[0].start)])
  })

  it('covers a sequence with no holes, as the per-base grid does', () => {
    const all = [...Array(windowCount(binned, SEQ)).keys()]
    const spans = spansOf(all)
    const covered = spans.reduce((n, s) => n + (s.end - s.start), 0)
    expect(covered).toBe(SEQ)
    for (const span of spans) {
      for (const v of span.values) expect(Number.isNaN(v)).toBe(false)
    }
  })
})
