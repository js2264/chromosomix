/**
 * A contact map predicted from the sequence (SPECS §34.14).
 *
 * Every other model in this catalogue answers with a value per base. Orca
 * answers with a value per **pair** of bins — a 250 × 250 symmetric square of
 * log fold over the distance-expected background, for one window of 1,000,000
 * bases. No lane can draw that. What can is the square the viewer already
 * draws a cooler in, whose lower-left triangle takes a reading of its own
 * (§5.10) and whose O/E reading computes exactly the quantity this model
 * predicts. So the prediction goes below the diagonal and the measurement
 * stays above it, and the two are read against each other at every position.
 *
 * **The tiling is §34.3's, in two dimensions.** The grid is anchored to the
 * sequence and never to the view, for the reason it always was: a base pair's
 * value must be a function of the model and the residues, not of where someone
 * happened to be looking. What differs is the fade. A coverage window predicts
 * its centre with context on both sides and needs only a hundred bases of
 * overlap to hide the seam; a contact window predicts *pairs*, and a pair near
 * the window's edge has no context beyond it at all — the model cannot know
 * what it is being pulled towards. So the fade is a quarter of the window on
 * each side, the windows overlap by half, and the weight of a cell falls off
 * towards the edge in both of its coordinates at once.
 *
 * That choice has a consequence worth stating plainly: with a tile of about
 * 500 kb, **every pair of positions within about 500 kb of each other falls
 * inside some window, and no pair further apart falls inside any**. A
 * predicted square is therefore a band along the diagonal and blank beyond it.
 * That is not a limit of this module but of the 1 Mb model, which reads a
 * megabase and cannot answer for anything it has not read; the cascading
 * 1–32 Mb model is what reaches further.
 */

import { cellAt, outputOf, weightAt, windowCount, type Grid } from './grid'

/**
 * The grid of a contact model's windows.
 *
 * A {@link Grid} like any other, so `outputOf`, `inputOf`, `windowsOver`,
 * `windowCount` and `weightAt` all work on it unchanged and the invariant they
 * are tested for — two neighbours' weights summing to one across their overlap
 * — holds here too. Only the fade is computed differently, and this is the one
 * place that difference lives.
 */
export function contactGridOf(geometry: {
  input: number
  output: number
  offset: number
  bin: number
}): Grid {
  const bin = Math.max(1, Math.floor(geometry.bin))
  const cells = Math.floor(geometry.output / bin)
  // A quarter of the window at each end, in whole bins: the windows then step
  // by half the window, and a pair up to half a window apart is inside one.
  const fade = Math.floor(cells / 4) * bin
  const { input, output, offset } = geometry
  return { input, output, offset, bin, cells, fade, tile: output - 2 * fade }
}

/** The furthest apart two positions can be and still share a window. */
export function reach(grid: Grid): number {
  return grid.tile
}

/**
 * Which windows could say anything about the square `[start, end)` squared.
 *
 * Every window whose own span overlaps the view at all: a cell of the square
 * needs *both* its coordinates inside one window, so a window that touches the
 * view on one axis can still contribute to cells whose other axis it also
 * covers. Clamped to the sequence, and never a circle's wrap — a contact model
 * reads one window of residues and a square that crossed the origin would be
 * two halves of two different reads.
 */
export function windowsForSquare(grid: Grid, length: number, start: number, end: number): number[] {
  const count = windowCount(grid, length)
  if (count <= 0 || end <= start) return []
  const out: number[] = []
  for (let k = 0; k < count; k++) {
    const span = outputOf(grid, k)
    if (span.end > start && span.start < end) out.push(k)
  }
  return out
}

/** One axis of a block: where each of its cells starts and ends, in bases. */
export interface Axis {
  /** `n + 1` edges, so cell `i` covers `[edges[i], edges[i + 1])`. */
  edges: Float64Array
  /** The sequence every cell belongs to; a block crossing sequences has none. */
  contig: string
}

/** What {@link fillContacts} did, for the note a reader is given. */
export interface ContactFill {
  /** Cells given a value. */
  filled: number
  /** Cells left blank because no window holds the pair. */
  blank: number
  /** Cells left blank only because the pair is further apart than one window reaches. */
  beyond: number
}

/**
 * Fill a block of the square with the prediction, cell by cell.
 *
 * `into` is row-major `rows × cols` and is written in full: a cell no window
 * holds becomes `NaN`, which is what the renderer draws as nothing. Blank and
 * zero are different answers here and must look different — zero is a real
 * prediction, the contact a pair would have from its distance alone.
 *
 * Each cell is the weighted mean of what every window covering it says, the
 * weight being the product of the two coordinates' own ramps (`weightAt`): a
 * pair in the middle of a window counts fully, a pair against its edge barely
 * counts, and where two windows overlap their weights sum to one. The mean is
 * taken over the **ratio**, not over the logarithm of it — the values are a
 * log fold, and averaging logs is a geometric mean, which for a quantity whose
 * whole point is *how many times more contact than expected* answers a
 * different question and always answers it lower.
 *
 * A block cell wider than the model's bin covers several of them; its value is
 * the mean over those too, by the same rule and in the same pass, because the
 * cell's span is sampled rather than its centre taken. A view at 10 kb of a
 * model binned at 4 kb is the ordinary case, not an exception.
 */
export function fillContacts(options: {
  grid: Grid
  rows: Axis
  cols: Axis
  /** Window index → `cells × cells` values, row-major, as the model gave them. */
  held: ReadonlyMap<number, Float32Array>
  into: Float32Array
  /** Samples across a block cell's span, per axis. */
  samples?: number
}): ContactFill {
  const { grid, rows, cols, held, into } = options
  const nrows = rows.edges.length - 1
  const ncols = cols.edges.length - 1
  const samples = Math.max(1, Math.floor(options.samples ?? 2))
  let filled = 0
  let blank = 0
  let beyond = 0

  // The windows are few — a 1 Mb view is three of them — so they are walked
  // per cell rather than indexed. The alternative is a structure that would
  // cost more to build than the walk costs to run.
  const windows = [...held.keys()].sort((a, b) => a - b)
  const spans = new Map(windows.map((k) => [k, outputOf(grid, k)]))

  for (let r = 0; r < nrows; r++) {
    const rowFrom = rows.edges[r] ?? 0
    const rowTo = rows.edges[r + 1] ?? rowFrom
    for (let c = 0; c < ncols; c++) {
      const colFrom = cols.edges[c] ?? 0
      const colTo = cols.edges[c + 1] ?? colFrom
      let total = 0
      let weight = 0
      for (let s = 0; s < samples; s++) {
        const a = rowFrom + ((s + 0.5) / samples) * (rowTo - rowFrom)
        for (let t = 0; t < samples; t++) {
          const b = colFrom + ((t + 0.5) / samples) * (colTo - colFrom)
          for (const k of windows) {
            const span = spans.get(k)
            if (span === undefined) continue
            const i = a - span.start
            const j = b - span.start
            if (i < 0 || i >= grid.output || j < 0 || j >= grid.output) continue
            const values = held.get(k)
            if (values === undefined) continue
            const w = weightAt(grid, i) * weightAt(grid, j)
            if (!(w > 0)) continue
            const value = values[cellAt(grid, i) * grid.cells + cellAt(grid, j)]
            if (value === undefined || !Number.isFinite(value)) continue
            // The mean of the fold, not of its logarithm.
            total += w * Math.exp(value)
            weight += w
          }
        }
      }
      const at = r * ncols + c
      if (weight > 0) {
        into[at] = Math.log(total / weight)
        filled++
      } else {
        into[at] = Number.NaN
        blank++
        // Apart by more than a window reaches: not a gap in what was computed
        // but a question this model cannot be asked.
        const apart = Math.max(rowFrom, colFrom) - Math.min(rowTo, colTo)
        if (apart > reach(grid)) beyond++
      }
    }
  }
  return { filled, blank, beyond }
}

/**
 * What to tell a reader about a square that is partly blank.
 *
 * Three states, as the lane's note has three (§34.4): nothing predicted here,
 * some of it predicted, and *this is as far as the model sees*. The last is
 * the one worth most — a reader who zooms out and watches the colour stop at a
 * fixed distance from the diagonal should be told that is the model's reach
 * and not a gap waiting to fill.
 */
/**
 * A band this many cells wide or narrower is one a reader will not see, and is
 * told about in the cells it occupies rather than in the model's kilobases.
 */
const BAND_WORTH_SAYING = 12

export function contactNote(fill: ContactFill, grid: Grid, cells?: number): string | undefined {
  if (fill.filled === 0) return 'nothing predicted here yet'
  if (fill.blank === 0) return undefined
  const kb = Math.round(reach(grid) / 1000)
  if (fill.beyond >= fill.blank / 2) {
    const far = `predicted within ${kb.toLocaleString()} kb of the diagonal — as far as one window reaches`
    // **And how wide that is *here*.** A reach is a fact about the model; what
    // a reader needs is a fact about the picture in front of them. At
    // chr9:85–121.5 Mb on a 250 kb grid, Orca's 504 kb is two cells of a
    // hundred and forty-six — a hairline that looks exactly like the triangle
    // above it, which is what sent somebody looking for a bug that was not
    // there. So the band is counted in the cells it is drawn in, and the width
    // that would show it is named.
    if (cells === undefined || !(cells > 0)) return far
    const band = Math.max(1, Math.round(fill.filled / cells))
    if (band > BAND_WORTH_SAYING) return far
    const span = Math.round((2 * reach(grid)) / 100_000) / 10
    return (
      `${far}. That is ${band === 1 ? 'one cell' : `${band} cells`} of ${cells.toLocaleString()} here: ` +
      `zoom to about ${span} Mb to see it.`
    )
  }
  const share = Math.round((100 * fill.filled) / (fill.filled + fill.blank))
  return `${share}% predicted · the rest is still being computed`
}
