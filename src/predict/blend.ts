/**
 * Held windows into the stretches a file is written from (SPECS §34.6).
 *
 * The **eager** counterpart of the lane's blend. A lane blends per position,
 * for the few thousand positions on screen, out of whatever the annotations
 * worker is holding (`annotations/worker/predicted.ts`'s `windowSamples`); an
 * export blends a whole sequence at once, out of everything the cache has.
 * Two shapes of the same arithmetic, and they have to agree to the bit: a
 * reader who exports what they are looking at and opens it in IGV beside this
 * app must not find two different tracks. `test/unit/predict-blend.test.ts`
 * holds them to each other rather than each to a fixture.
 *
 * What comes out is **sparse**, and that is the whole point of the format
 * choice: a predicted track is defined only where the model has been run, and
 * a bigWig and a bedGraph both carry arbitrary intervals. A stretch nobody has
 * predicted is *absent* from the file rather than written as zero, exactly as
 * a bin with no value is in every other track this app writes (§18.7).
 */

import { halfAt } from './f16'
import { outputOf, weightAt, type Grid, cellAt } from './grid'
import { toUnits, type PredictUnits } from './model'

/** One run of predicted sequence: where it is, and a value for every base of it. */
export interface PredictedSpan {
  contig: string
  start: number
  end: number
  values: Float32Array
}

/** A window as the cache gives it back: its values, or `null` for a gap. */
export interface HeldWindow {
  k: number
  values: Uint16Array | null
}

/**
 * One track of one sequence, blended from the windows held for it.
 *
 * Gaps are **holes**, not zeros, and they arise two ways: a window the model
 * refused (too much unreadable sequence) and a window nobody has computed.
 * Both leave the bases they cover out of the answer, so what the file claims
 * is exactly what the model said.
 *
 * `tracks` is how many the set's windows carry and `track` which of them to
 * read; `scale` and `space` turn the model's own numbers into the units asked
 * for, as the lane does at the same point of its own blend.
 */
export function blendTrack(options: {
  contig: string
  length: number
  grid: Grid
  circular: boolean
  tracks: number
  track: number
  scale: number
  space: 'arcsinh' | 'cpm'
  units: PredictUnits
  windows: readonly HeldWindow[]
}): PredictedSpan[] {
  const { contig, length, grid, circular, tracks, track, scale, space, units, windows } = options
  if (length <= 0 || windows.length === 0) return []
  const total = new Float64Array(length)
  const weight = new Float64Array(length)
  const width = tracks * grid.cells
  for (const window of windows) {
    const values = window.values
    if (values === null || values.length !== width) continue
    const start = outputOf(grid, window.k).start
    for (let j = 0; j < grid.output; j++) {
      const at = start + j
      // A circle has no ends to fall off: what runs past one is the other's
      // (§8.15), which is what the first and last windows' fades cross.
      const position = circular ? ((at % length) + length) % length : at
      if (position < 0 || position >= length) continue
      const w = weightAt(grid, j)
      if (w <= 0) continue
      weight[position] += w
      total[position] += w * halfAt(values, track * grid.cells + cellAt(grid, j))
    }
  }
  // …and out as runs of consecutive bases that got any weight at all.
  const out: PredictedSpan[] = []
  let from = -1
  const flush = (to: number): void => {
    if (from < 0) return
    const span = new Float32Array(to - from)
    for (let at = from; at < to; at++) {
      span[at - from] = toUnits(total[at] / weight[at], scale, space, units)
    }
    out.push({ contig, start: from, end: to, values: span })
    from = -1
  }
  for (let at = 0; at < length; at++) {
    if (weight[at] > 0) {
      if (from < 0) from = at
      continue
    }
    flush(at)
  }
  flush(length)
  return out
}

/**
 * Which windows a span of held ones needs for its edges to be right.
 *
 * A window's output overlaps its neighbours' by a fade on each side, so a base
 * at the edge of a run is only correct once the neighbour that reaches into it
 * has been read too (§34.3). Where that neighbour was never computed the base
 * keeps the one window it has, at full strength, which is what the lane does.
 * Nothing to do for the middle of a run; this exists so a caller reading the
 * cache in chunks asks for the right chunk.
 */
export function neighboursOf(windows: readonly number[], count: number): number[] {
  const wanted = new Set<number>()
  for (const k of windows) {
    for (const near of [k - 1, k, k + 1]) {
      if (near >= 0 && near < count) wanted.add(near)
    }
  }
  return [...wanted].sort((a, b) => a - b)
}

/**
 * Predicted stretches as the intervals a writer takes (§34.6).
 *
 * One interval per base, because that is the resolution the model answers at
 * and a bigWig and a bedGraph both carry arbitrary intervals — there is no
 * grid to round to and none is imposed. Separate from {@link blendTrack} so
 * the shape the writers see is the shape a test can read back.
 */
export function spansToIntervals(
  spans: readonly PredictedSpan[],
): Array<{ contig: string; starts: Int32Array; ends: Int32Array; values: Float32Array }> {
  return spans.map((span) => {
    const width = span.end - span.start
    const starts = new Int32Array(width)
    const ends = new Int32Array(width)
    for (let at = 0; at < width; at++) {
      starts[at] = span.start + at
      ends[at] = span.start + at + 1
    }
    return { contig: span.contig, starts, ends, values: span.values }
  })
}
