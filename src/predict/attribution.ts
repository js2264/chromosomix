/**
 * Which bases the model was reading: attribution, by mutagenesis (SPECS §34.13).
 *
 * A predicted lane says *how much signal is here*. It does not say *why*, and
 * the why is most of what a sequence model is for: a lane that rises over a
 * promoter is only interesting once you can see that it rises because of the
 * eight bases a factor binds. This module computes that, for any model in the
 * catalogue, and the lane that draws it is a sequence logo — the reference
 * letters, each as tall as the difference it makes.
 *
 * **In silico mutagenesis, because it is the only method a forward pass can
 * do.** The field's usual attributions — DeepLIFT, DeepSHAP, gradient × input
 * — all need a backward pass, and onnxruntime's inference build has no
 * autograd: there is no gradient to be had from a `.onnx` file in a browser,
 * whatever the model. What there is, is the forward pass, and mutagenesis asks
 * the question directly rather than by linearising it: *change this base, and
 * see.* Three substitutions per base, each a whole window through the model,
 * and the score is how much the signal falls.
 *
 * That is slower than a gradient by the length of the region — 3 × 150 passes
 * for 150 bases, against the 2 or 3 a backward pass would cost — and it is
 * exact where a gradient is an approximation, since a saturated network's
 * gradient can be zero at a base that matters enormously. It also works on
 * every checkpoint already published, including other people's, which is the
 * property that decided it: the alternative is a second graph baked into each
 * file at conversion time, which nobody else's model will ever carry.
 *
 * **What is attributed.** One number per base: the drop in the chosen track's
 * total over the region when that base is changed, averaged over the three
 * bases it could have been.
 *
 *     score(i) = total(reference) − mean over b ≠ ref(i) of total(base i := b)
 *
 * Positive means the base the reference has is *holding the signal up* — take
 * it away and less is predicted. Negative means the opposite: the model would
 * predict more without it. The total is in CPM, the coverage itself, not the
 * arcsinh the model computes in, so the number is one a reader can mean
 * something by; and it is a sum over a **fixed region**, so every base in a
 * logo was scored against the same question.
 *
 * **The region is fixed when the run starts, and does not follow the view.**
 * The objective is a sum over an interval, so moving the interval changes
 * every score, not only the scores of the bases that came into view: a logo
 * that re-scored itself as you panned would be a different measurement every
 * frame, each one costing minutes. So attribution is a result, with an extent,
 * like anything else a task computes — it is drawn where it was computed and
 * nowhere else, and browsing does not fill it in (§34.4 is about coverage, not
 * about this).
 *
 * **One run serves every track.** The mutants go through the model once and it
 * answers for all of its tracks at once, so attributing six tracks costs
 * exactly what attributing one costs. That is why the form asks whether to
 * attribute rather than which track to attribute.
 */

import type { Grid } from './grid'
import { outputOf } from './grid'

/**
 * The most bases one run will attribute.
 *
 * Three passes a base, so this is 450 windows through the model: a second on
 * BPNet, most of a minute on the 29-track yeast model on an integrated GPU,
 * and hours on Borzoi — which is why {@link planAttribution} prices a plan in
 * passes and lets the caller refuse it, rather than trusting a base count to
 * mean the same thing for every model.
 *
 * 150 bases is also about what a screen can draw as letters (`LETTER_MIN_WIDTH`
 * is 6 px), and a logo whose letters are not legible is a bar chart with extra
 * steps. The two limits agreeing is not a coincidence — a logo is worth
 * computing exactly where it is worth reading — but they are set separately,
 * because a figure exported at 4,000 px wide can draw more letters than a
 * screen can.
 */
export const ATTRIBUTION_CAP = 150

/** Substitutions tried at each base: every one it is not. */
export const ALTERNATIVES = 3

/** A region's attribution, once it has been computed. */
export interface Attribution {
  contig: string
  /** First base scored, zero-based. */
  start: number
  /** One score per base from {@link start}, per track, track-major. */
  scores: Float32Array
  /** Tracks the scores cover, in the model's output order. */
  tracks: number
  /** Bases scored: `scores.length / tracks`. */
  length: number
  /**
   * The residues those scores are of, as the reference has them.
   *
   * Carried with the scores rather than fetched again at draw time, for two
   * reasons. It is free — the run had to read them to mutate them — and it is
   * *right*: a logo's letters are the sequence the model was given, and a
   * reference edited between the run and the drawing (§8.8) would otherwise
   * letter one measurement with another sequence's bases, silently.
   */
  bases: Uint8Array
}

/** What one attribution run will do, or why it will not. */
export interface AttributionPlan {
  /** The window whose output covers the whole region, and whose input is read. */
  k: number
  /** First base attributed, zero-based and absolute. */
  start: number
  /** One past the last. */
  end: number
  /** Where `start` falls in the window's output. */
  at: number
  /** Forward passes it costs: {@link ALTERNATIVES} per base. */
  passes: number
}

/**
 * The plan for attributing `[start, end)` of a sequence, or a sentence saying
 * why not.
 *
 * Refused rather than trimmed where the region will not do, because a logo
 * over *almost* what was asked for is a figure that silently answers a
 * different question. The three ways it will not do:
 *
 * - **too wide.** More than {@link ATTRIBUTION_CAP} bases.
 * - **not inside one window.** The score is a sum over the region, so every
 *   mutant has to be read by the same window with the same context; a region
 *   that straddles two windows' outputs would be two measurements pretending
 *   to be one. Any region up to the cap fits inside some window unless it
 *   crosses a tile boundary near the edge of the sequence, where no window's
 *   output reaches across it.
 * - **nothing to score.** An empty region.
 */
export function planAttribution(
  grid: Grid,
  length: number,
  region: { start: number; end: number },
): AttributionPlan | string {
  const start = Math.max(0, Math.floor(region.start))
  const end = Math.min(length, Math.ceil(region.end))
  const bases = end - start
  if (bases <= 0) return 'There is nothing in view to attribute.'
  if (bases > ATTRIBUTION_CAP) {
    return `Attribution reads one window of the model for every base it scores, three times over, so it is limited to ${ATTRIBUTION_CAP} bases at a time — this view is ${bases.toLocaleString()}. Zoom in until the letters of the sequence are legible, which is the only scale a logo can be read at anyway.`
  }
  // The window whose output holds the whole region, preferring the one whose
  // tile the region starts in: its own context is centred on these bases.
  const total = Math.max(0, Math.ceil(length / grid.tile))
  for (const k of candidates(grid, start, total)) {
    const out = outputOf(grid, k)
    if (start >= out.start && end <= out.end) {
      return { k, start, end, at: start - out.start, passes: bases * ALTERNATIVES }
    }
  }
  return 'These bases are not covered by one window of the model, so there is no single context to score them in. Move a little either way.'
}

/** Windows worth trying for a region starting at `start`: its own tile's, then its neighbours'. */
function candidates(grid: Grid, start: number, total: number): number[] {
  const own = Math.floor(start / grid.tile)
  return [own, own - 1, own + 1].filter((k) => k >= 0 && k < total)
}

/**
 * Write one batch of mutants into `into`, from an encoded reference window.
 *
 * The reference is encoded once by the caller and copied per slot, then four
 * floats are rewritten: a mutant differs from it at exactly one base, and
 * re-encoding 16,000 bases to change one of them would cost more than the
 * forward pass it is being prepared for. The zeros an `N` encodes as are
 * already in the copy, so a slot whose base the caller skipped is the
 * reference exactly.
 *
 * Returns how many slots were filled — fewer than `want` at the end of the
 * region, and 0 once there is nothing left — together with `next`, the
 * substitution to resume at. The caller cannot work `next` out from `filled`,
 * because the `N`s this skips consume substitutions without filling slots.
 */
export function writeMutants(
  reference: Float32Array,
  into: Float32Array,
  plan: { at: number; bases: number },
  residues: Uint8Array,
  layout: 'channels-first' | 'channels-last',
  from: number,
  want: number,
  inputLength: number,
): { filled: number; next: number; of: Array<{ base: number; row: number }> } {
  const of: Array<{ base: number; row: number }> = []
  const all = plan.bases * ALTERNATIVES
  let filled = 0
  let n = from
  for (; n < all && filled < want; n++) {
    const base = Math.floor(n / ALTERNATIVES)
    const was = rowOf(residues[plan.at + base] ?? 0)
    // An N is no base at all: there is nothing it could have been instead, and
    // a score for it would be a score for the model's padding.
    if (was < 0) continue
    const row = (was + 1 + (n % ALTERNATIVES)) % 4
    const slot = filled * 4 * inputLength
    into.set(reference, slot)
    writeBase(into, slot, plan.at + base, row, layout, inputLength)
    of.push({ base, row })
    filled++
  }
  return { filled, next: n, of }
}

/** One base of an encoded window, rewritten: the four floats of position `at`. */
export function writeBase(
  into: Float32Array,
  slot: number,
  at: number,
  row: number,
  layout: 'channels-first' | 'channels-last',
  length: number,
): void {
  if (layout === 'channels-last') {
    const cell = slot + at * 4
    into[cell] = 0
    into[cell + 1] = 0
    into[cell + 2] = 0
    into[cell + 3] = 0
    into[cell + row] = 1
    return
  }
  for (let r = 0; r < 4; r++) into[slot + r * length + at] = r === row ? 1 : 0
}

/** Which one-hot row a residue is, or −1 for anything that is not a base. */
export function rowOf(residue: number): number {
  switch (residue | 0x20) {
    case 97:
      return 0
    case 99:
      return 1
    case 103:
      return 2
    case 116:
      return 3
    default:
      return -1
  }
}

/**
 * The total of one track over `[at, at + bases)` of a window's output.
 *
 * In whatever space the window's values are in: the caller converts, because
 * the conversion is the model's own arcsinh scale and lives with the model.
 * A binned model's cells are summed by base, each cell counted once per base
 * it covers, so the total means the same thing for a 1 bp and a 128 bp model
 * and two models' logos over one region are on one scale.
 */
export function totalOver(
  values: ArrayLike<number>,
  grid: Grid,
  track: number,
  at: number,
  bases: number,
): number {
  let sum = 0
  const row = track * grid.cells
  for (let j = at; j < at + bases; j++) {
    const cell = grid.bin === 1 ? j : Math.floor(j / grid.bin)
    sum += values[row + cell] ?? 0
  }
  return sum
}

/**
 * Scores from one reference total and the mutants' totals, per track.
 *
 * `totals[track][n]` is the total with mutant `n` in place, in the order
 * {@link writeMutants} made them. A base whose alternatives were all skipped —
 * an `N` — keeps a score of exactly 0, which draws as no letter rather than as
 * a letter of no height.
 */
export function scoresFrom(
  reference: readonly number[],
  totals: ReadonlyArray<readonly number[]>,
  of: ReadonlyArray<{ base: number }>,
  bases: number,
): Float32Array {
  const tracks = reference.length
  const scores = new Float32Array(tracks * bases)
  const counted = new Uint16Array(bases)
  const dropped = new Float64Array(tracks * bases)
  for (let n = 0; n < of.length; n++) {
    const base = of[n]?.base ?? 0
    counted[base] = (counted[base] ?? 0) + 1
    for (let track = 0; track < tracks; track++) {
      dropped[track * bases + base] += totals[track]?.[n] ?? 0
    }
  }
  for (let track = 0; track < tracks; track++) {
    const ref = reference[track] ?? 0
    for (let base = 0; base < bases; base++) {
      const seen = counted[base] ?? 0
      if (seen === 0) continue
      scores[track * bases + base] = ref - (dropped[track * bases + base] ?? 0) / seen
    }
  }
  return scores
}

/**
 * The largest absolute score in a track's row, for scaling a logo.
 *
 * Per track, not over all of them: two tracks of one model can differ by orders
 * of magnitude in how much signal they carry, and a logo scaled to the loudest
 * of them would draw the others flat.
 */
export function peakOf(attribution: Attribution, track: number): number {
  let peak = 0
  const row = track * attribution.length
  for (let at = 0; at < attribution.length; at++) {
    const value = Math.abs(attribution.scores[row + at] ?? 0)
    if (value > peak) peak = value
  }
  return peak
}
