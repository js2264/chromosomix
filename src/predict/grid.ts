/**
 * Where the windows go: the tiling of a sequence (SPECS §34.3).
 *
 * The model reads `input` bases and predicts the central `output` of them, so
 * every stretch of output costs one whole window. A browser can afford one
 * window per stretch and no more — not the forty per base `gcp-predict`'s
 * 50 bp stride averages — and plain abutting outputs leave a step at every
 * edge, four times the usual base-to-base change and twenty for cohesin, which
 * a zoomed lane shows. So the outputs overlap by {@link FADE} bases on each side
 * and are cross-faded linearly: each sequence is cut into **tiles** of
 * `output − 2 · FADE` bases (1.8 kb for a 2 kb output), and window *k*'s output
 * covers `[k · tile − FADE, (k + 1) · tile + FADE)`. Measured on held-out
 * chromosomes against the observed tracks, that removes the seams for 11 % more
 * windows and lands within 0.003 of the 50 bp stride's correlation from a
 * thirty-sixth of its windows (yeastNN's `scripts/browser_bench/tiling_study.py`).
 *
 * **The grid is anchored to the sequence, never to the view.** A base's value is
 * a function of at most two windows, both fixed by the grid, and of the model and
 * the residues under them — so a predicted lane is a lazily read file rather
 * than a derivation of whatever the screen shows (§18.4), two readers looking at
 * one place see the same numbers, and a window computed for a lane is the window
 * a task would compute: one cache serves both.
 *
 * Not a setting. The stride and the fade are this module's, and the model's
 * output length is the model's.
 */

/**
 * How a model wants its bases laid out in the input tensor.
 *
 * `channels-first` is `[batch, 4, length]`, which is what a PyTorch `Conv1d`
 * takes and what yeastNN's exporter writes. `channels-last` is
 * `[batch, length, 4]`, which is what Keras writes and therefore what a model
 * converted with `tf2onnx` wants — ChromBPNet and BPNet among them.
 *
 * Read from the model's own metadata (`input.layout`), which has carried it
 * all along and which nothing used to read: every model was encoded planar and
 * handed over as `[batch, 4, length]`, so a channels-last graph had to be
 * exported with a transpose in front of it or it would read the sequence as
 * noise — silently, since the shapes multiply out the same.
 */
export type BaseLayout = 'channels-first' | 'channels-last'

import { contactGridOf } from './contacts'

/** Bases of overlap on each side of a window's output, cross-faded with the neighbour's. */
export const FADE = 100

/**
 * Windows a view may ask for while it is browsed: ~86 kb of a 1.8 kb grid, a
 * few seconds on a laptop's integrated GPU. Wider is the task's.
 *
 * Here rather than beside the lane that enforces it, because the task's form
 * reads it too (§34.7) and the form runs on the page: a constant imported from
 * the annotations worker would have pulled that module into the page's bundle
 * to read one number.
 */
export const VIEW_CAP = 48

/** The tiling of one model's windows. */
export interface Grid {
  /** Bases the model reads. */
  input: number
  /** Bases it predicts. */
  output: number
  /** Where the output starts within the input. */
  offset: number
  /**
   * Bases each predicted value covers: 1 for a model that answers per base,
   * 32 for one that answers in bins (§34.2).
   */
  bin: number
  /** Values per track per window: `output / bin`. */
  cells: number
  /** Bases of overlap on each side. */
  fade: number
  /** The step between windows: `output − 2 · fade`. */
  tile: number
}

/**
 * The grid for a model's window geometry.
 *
 * The fade is rounded to a whole number of bins. A binned model whose tile was
 * not a multiple of its bin would put every window's bins at a different phase,
 * so a lane's steps would not line up between neighbours and a base's two
 * windows would disagree about where its bin begins — a seam of exactly the
 * kind the fade exists to remove. At one base per value this rounds to the
 * same number it always did.
 *
 * At least one bin, because rounding is what decides it: Enformer's bins are
 * 128 bases and {@link FADE} is 100, so the nearest whole number of bins is
 * already the one that rounding up gives, and a model binned any coarser than
 * 200 would round to *no* fade at all — abutting windows and the seam this
 * module exists to remove, arrived at by arithmetic rather than by choice. The
 * floor stands aside for a window with fewer than four bins in it, where a
 * fade on each side would eat the tile.
 */
export function gridOf(geometry: {
  input: number
  output: number
  offset: number
  bin?: number
  /**
   * What the window's values are. A `matrix` model tiles differently, and
   * `predict/contacts.ts` owns that rule — this is where the choice is made,
   * so no caller has to remember to make it.
   */
  kind?: 'coverage' | 'matrix'
}): Grid {
  if (geometry.kind === 'matrix') return contactGridOf({ ...geometry, bin: geometry.bin ?? 1 })
  const bin = Math.max(1, Math.floor(geometry.bin ?? 1))
  const cells = Math.floor(geometry.output / bin)
  const fade = Math.min(Math.max(1, Math.round(FADE / bin)), Math.floor(cells / 4)) * bin
  const { input, output, offset } = geometry
  return { input, output, offset, bin, cells, fade, tile: output - 2 * fade }
}

/**
 * Which of a window's values covers output position `j`.
 *
 * The weight ({@link weightAt}) stays a function of the *base*, not of the
 * bin: a binned window is a step function and its blend with the neighbour
 * should not be, and two neighbours' per-base weights still sum to one.
 */
export function cellAt(grid: Grid, j: number): number {
  return grid.bin === 1 ? j : Math.floor(j / grid.bin)
}

/** The bases window `k`'s output covers, half-open; it may start before 0. */
export function outputOf(grid: Grid, k: number): { start: number; end: number } {
  const start = k * grid.tile - grid.fade
  return { start, end: start + grid.output }
}

/** The bases window `k` reads, half-open; it may run off either end. */
export function inputOf(grid: Grid, k: number): { start: number; end: number } {
  const start = outputOf(grid, k).start - grid.offset
  return { start, end: start + grid.input }
}

/** How many windows tile a sequence of `length` bases (every base in some tile). */
export function windowCount(grid: Grid, length: number): number {
  return Math.max(0, Math.ceil(length / grid.tile))
}

/**
 * How far the last window's output runs past the sequence's end: what wraps
 * round to the start of a circle, and falls off the end of a line.
 *
 * At least a fade, since the tiles cover the sequence and each window's output
 * is its tile with a fade on either side; more where the length is not a whole
 * number of tiles.
 */
export function overhang(grid: Grid, length: number): number {
  return windowCount(grid, length) * grid.tile + grid.fade - length
}

/**
 * The windows whose outputs reach into `[start, end)` — each tile's own window,
 * and the neighbours whose fades cross into it — clamped to the sequence.
 *
 * On a circle the clamping is a wrap (§8.15): the first window's output starts
 * a fade *before* the origin, which is the last fade of the sequence, and the
 * last window's runs past the end into the first bases. Both are real
 * predictions — {@link windowResidues} already reads a circle's input round the
 * origin — so a reader at the origin must be given them, or the two sides of it
 * would be single windows abutting with no cross-fade: exactly the seam the
 * fade exists to remove, at one place per circular sequence.
 */
export function windowsOver(
  grid: Grid,
  length: number,
  start: number,
  end: number,
  circular = false,
): number[] {
  const last = windowCount(grid, length) - 1
  if (last < 0 || end <= start) return []
  const from = Math.max(0, Math.floor((Math.max(0, start) - grid.fade) / grid.tile))
  const to = Math.min(last, Math.floor((Math.min(length, end) - 1 + grid.fade) / grid.tile))
  const out: number[] = []
  for (let k = from; k <= to; k++) out.push(k)
  if (!circular || last === 0) return out
  // The two that reach across the origin, where the view touches either end.
  if (Math.max(0, start) < overhang(grid, length) && !out.includes(last)) out.unshift(last)
  if (Math.min(length, end) > length - grid.fade && !out.includes(0)) out.push(0)
  return out
}

/**
 * Where base `p` falls in window `k`'s output, or −1 where it does not fall in
 * it at all — on a circle, counting the window's reach across the origin.
 */
export function offsetIn(grid: Grid, k: number, p: number, length: number, circular: boolean): number {
  const start = outputOf(grid, k).start
  const j = p - start
  if (j >= 0 && j < grid.output) return j
  if (!circular || length <= 0) return -1
  for (const wrapped of [j - length, j + length]) {
    if (wrapped >= 0 && wrapped < grid.output) return wrapped
  }
  return -1
}

/**
 * The weight of output position `j` of a window: ramps of `2 · fade` bases at
 * both ends, 1 between. Two neighbours' weights sum to exactly 1 across their
 * overlap, so where both are known the blend is a proper average, and where one
 * is missing the other alone is the answer, at full strength.
 */
export function weightAt(grid: Grid, j: number): number {
  const ramp = 2 * grid.fade
  if (ramp === 0) return 1
  const up = (j + 0.5) / ramp
  const down = (grid.output - j - 0.5) / ramp
  return Math.max(0, Math.min(1, up, down))
}

/**
 * The input of window `k` as residues, ready to encode: the bases the sequence
 * has under it, and what is missing at either end — off a linear sequence, or
 * wrapped round the origin of a circular one (§8.15).
 *
 * `read(start, end)` returns the residues of `[start, end)`, clamped by the
 * caller to the sequence. The answer is always `grid.input` bytes; bases off a
 * linear end are `N`.
 */
export async function windowResidues(
  grid: Grid,
  k: number,
  length: number,
  circular: boolean,
  read: (start: number, end: number) => Promise<Uint8Array | undefined>,
): Promise<Uint8Array | undefined> {
  const { start, end } = inputOf(grid, k)
  const out = new Uint8Array(grid.input).fill(78) // N
  if (circular && length > 0 && length >= grid.input) {
    // Wrapped, in up to three pieces: before the origin, the sequence, past its end.
    for (let at = start; at < end; ) {
      const position = ((at % length) + length) % length
      const run = Math.min(end - at, length - position)
      const piece = await read(position, position + run)
      if (piece === undefined) return undefined
      out.set(piece.subarray(0, run), at - start)
      at += run
    }
    return out
  }
  const from = Math.max(0, start)
  const to = Math.min(length, end)
  if (to > from) {
    const piece = await read(from, to)
    if (piece === undefined) return undefined
    out.set(piece.subarray(0, to - from), from - start)
  }
  return out
}

/** Whether an ASCII residue is one the model reads (A, C, G or T, either case). */
function known(code: number): boolean {
  switch (code | 0x20) {
    case 97: // a
    case 99: // c
    case 103: // g
    case 116: // t
      return true
    default:
      return false
  }
}

/** The share of a window that is not A, C, G or T: its `N`, and what fell off an end. */
export function unknownFraction(residues: Uint8Array): number {
  if (residues.length === 0) return 1
  let unknown = 0
  for (let at = 0; at < residues.length; at++) if (!known(residues[at])) unknown++
  return unknown / residues.length
}

/**
 * Residues as the model's input: four planar rows of `length` floats, A, C, G,
 * T, with an `N` (or anything else) all zeros — `gcp-predict`'s own encoding.
 * Written into `into` at `offset` floats, so a batch is one allocation.
 */
export function oneHot(
  residues: Uint8Array,
  into: Float32Array,
  offset = 0,
  layout: BaseLayout = 'channels-first',
): void {
  const length = residues.length
  into.fill(0, offset, offset + 4 * length)
  const last = layout === 'channels-last'
  for (let at = 0; at < length; at++) {
    let row: number
    switch (residues[at] | 0x20) {
      case 97:
        row = 0
        break
      case 99:
        row = 1
        break
      case 103:
        row = 2
        break
      case 116:
        row = 3
        break
      default:
        continue
    }
    // Planar for a graph that reads `[batch, 4, length]` and interleaved for
    // one that reads `[batch, length, 4]` — the same bits in a different
    // order, and the same `fill` of zeros behind them, so an `N` is all-zeros
    // either way (§34.2).
    into[offset + (last ? at * 4 + row : row * length + at)] = 1
  }
}
