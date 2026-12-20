/**
 * A lane whose values a sequence model predicts, window by window (SPECS §34.4).
 *
 * The third kind of computed lane, after a registered vector (`binVector.ts`)
 * and a derived pair (§7.5), and the one that grows: a predicted track has no
 * values until windows of it are computed, and gains them while it is on
 * screen — the task's run computes an extent, and a reader browsing past it
 * asks for more. So this is not a vector registered once but a **set** of
 * windows, shared by every track the model predicts, and each predicted row
 * reads one track out of it. Every lane still asks `sample` exactly as it asks
 * a bigWig, and nothing downstream of the reply learns where the numbers came
 * from, which is §18.5's argument for computed lanes, kept.
 *
 * **Held at two resolutions.** A window's values are 116 KB (29 tracks, 2 kb,
 * half precision) and a whole yeast genome is 6,762 windows, so full resolution
 * is held under a byte budget, least recently drawn out first, while a summary
 * of every window — {@link SUMMARY_BINS} means and maxima per track, in both
 * units — is kept for as long as the set is: a chromosome drawn whole reads
 * summaries, a gene drawn at base resolution reads windows, and a window let go
 * is asked for again and comes back from the browser's cache without running the
 * model.
 *
 * **Asking for what is missing.** A window a lane needs and the set lacks is
 * reported to the page (`wants`), which reads its residues, looks it up in the
 * cache or runs the model, and sends it here; the row's revision is then bumped
 * and the lane draws it (§18.5's mechanism, unchanged). A view that would need
 * more than {@link VIEW_CAP} new windows asks for none and says so in the lane:
 * a chromosome is the task's work, priced and cancellable, never a side effect
 * of a zoom (§18.6).
 */

import { contigIndexOf } from '../../genome/naming'
import type { Attribution } from '../../predict/attribution'
import { halfAt } from '../../predict/f16'
import { VIEW_CAP, gridOf, offsetIn, weightAt, windowCount, windowsOver, type Grid, cellAt } from '../../predict/grid'
import { toUnits, type PredictUnits } from '../../predict/model'
import type { Region, TrackSampleSet, TrackSamples } from '../types'
import { fmt } from '../../units'

/** Means and maxima kept per track per window, over the window's own tile. */
export const SUMMARY_BINS = 10

/**
 * Above this many bases per pixel a lane is drawn from summaries: a summary bin
 * is a tenth of a 1.8 kb tile, 180 bp, and a pixel wider than it gains nothing
 * from the windows behind it.
 */
const SUMMARY_BPP = 200

/** At most this many intervals per region in one answer, as `binVector.ts` caps them. */
const MAX_INTERVALS = 4096

/** Windows a view may ask for while it is browsed; stated in `predict/grid.ts`. */
export { VIEW_CAP }

/** Full-resolution windows held per set, in bytes, before the oldest-drawn are let go. */
const DEFAULT_BUDGET = 160 * 1024 * 1024

/** How long a window asked for is not asked for again, in ms: the page is working on it. */
const ASK_AGAIN_MS = 4000

/** What one set of predictions is, as the page declares it. */
export interface PredictedSetSpec {
  set: string
  /** Tracks per window, in output order. */
  tracks: number
  /** The model's window geometry; the grid is derived from it here as in the page. */
  geometry: { input: number; output: number; offset: number; bin?: number }
  /** The reference's sequences, as the session names them. */
  contigs: Array<{ name: string; length: number }>
  /**
   * Those declared circular (§8.15): their first and last windows reach across
   * the origin, so a reader there is given both and the fade still crosses.
   */
  circular?: readonly string[]
  /** The space the windows' values are in, and each track's arcsinh scale. */
  space: 'arcsinh' | 'cpm'
  scale: number[]
  /** Bytes of full-resolution windows to hold; default {@link DEFAULT_BUDGET}. */
  budget?: number
}

/** One predicted row: which set, which track of it, in which units. */
export interface PredictedRow {
  set: string
  track: number
  units: PredictUnits
  /**
   * A row of **attribution** rather than of coverage (§34.13).
   *
   * The same set and the same track, read differently: not the signal the
   * model predicts here but how much each base of a scored region contributes
   * to it. There is no second model and no second set — one mutagenesis run
   * scores every track at once — so an attribution row is a view onto what the
   * set already holds, exactly as a coverage row is.
   */
  attribution?: boolean
}

/** One window, as the page sends it: its values, track-major, half precision — or a gap. */
export interface PredictedWindow {
  contig: string
  k: number
  /** `tracks × output` halves, track after track; `null` for a window the model cannot read. */
  values: Uint16Array | null
}

/** A held window. */
interface Held {
  /** Full resolution, or `null` once let go (a gap never has any). */
  values: Uint16Array | null
  /** `tracks × SUMMARY_BINS × 4`: arcsinh mean, arcsinh max, CPM mean, CPM max. */
  summary: Float32Array | null
  gap: boolean
  /** When a lane last read it at full resolution. */
  used: number
}

/** The page's ear: windows a lane needs and the set does not hold. */
export type WantsListener = (set: string, contig: string, windows: number[]) => void

/**
 * What a predicted lane says about itself, or `undefined` where it has nothing
 * to say because the whole view is drawn.
 *
 * Three states, and the reader needs to tell them apart (§34.4):
 *
 * - **filling in** — tiles are being made now, and the lane will finish by
 *   itself. The count falls as they land, so the line is a progress readout
 *   without a bar.
 * - **capped** — the view is wider than browsing will fill (`VIEW_CAP`), so
 *   nothing is happening and nothing will until the reader zooms in or runs
 *   the task. Said with the count, because *41 of 401 tiles* tells a reader
 *   what the blank stretches are far better than the word *wide* does.
 * - **drawn** — nothing missing, no note, and the lane shows its value range
 *   as every other lane does.
 *
 * **Short on purpose.** This is drawn on one line in the lane's gutter and is
 * cut in the middle where there is no room (`laneLabel.ts`), so it carries the
 * state and no advice; what to *do* about a capped view is a sentence on the
 * Predicted card, which is HTML and wraps.
 */
export function laneState(counts: {
  inView: number
  missing: number
  working: number
  capped: boolean
  asking: boolean
}): string | undefined {
  const { inView, missing, working, capped } = counts
  if (missing <= 0 || inView <= 0) return undefined
  const drawn = Math.max(0, inView - missing)
  if (capped) return `${fmt.int(drawn)} of ${fmt.int(inView)} tiles · too wide to fill in`
  if (working > 0) return `predicting — ${fmt.int(Math.min(working, missing))} tiles to go`
  // Missing, not capped, and nothing in flight: an exact read that asks for
  // nothing (a figure, an export), or a frame between the ask and the answer.
  return `${fmt.int(drawn)} of ${fmt.int(inView)} tiles predicted`
}

export class PredictedSet {
  readonly grid: Grid
  private readonly held = new Map<string, Map<number, Held>>()
  /**
   * Scores from mutagenesis, one run's worth (§34.13).
   *
   * One per set, not one per track: a run substitutes bases and reads every
   * track's answer, so all of them are scored together or none is. A second
   * run replaces the first — the region is the measurement, and two regions'
   * scores are not comparable, so there is nothing to merge.
   */
  private attribution: Attribution | null = null
  private readonly asked = new Map<string, number>()
  private readonly round: ReadonlySet<string>
  private bytes = 0
  private clock = 0

  constructor(readonly spec: PredictedSetSpec) {
    this.grid = gridOf(spec.geometry)
    this.round = new Set(spec.circular ?? [])
  }

  /** How many windows are held at all, and how many bytes at full resolution. */
  stats(): { windows: number; bytes: number } {
    let windows = 0
    for (const byContig of this.held.values()) windows += byContig.size
    return { windows, bytes: this.bytes }
  }

  private contig(name: string): { name: string; length: number } | undefined {
    const at = contigIndexOf(this.spec.contigs, name)
    return at < 0 ? undefined : this.spec.contigs[at]
  }

  /** Take windows the page computed or found in its cache. */
  add(windows: readonly PredictedWindow[]): void {
    const width = this.spec.tracks * this.grid.cells
    for (const window of windows) {
      const contig = this.contig(window.contig)
      if (contig === undefined) continue
      let byContig = this.held.get(contig.name)
      if (byContig === undefined) {
        byContig = new Map()
        this.held.set(contig.name, byContig)
      }
      const previous = byContig.get(window.k)
      if (previous?.values != null) this.bytes -= previous.values.byteLength
      this.asked.delete(`${contig.name}:${window.k}`)
      if (window.values === null || window.values.length !== width) {
        byContig.set(window.k, { values: null, summary: null, gap: true, used: 0 })
        continue
      }
      byContig.set(window.k, {
        values: window.values,
        summary: this.summarise(window.values),
        gap: false,
        used: ++this.clock,
      })
      this.bytes += window.values.byteLength
    }
    this.evict()
  }

  /** Means and maxima over each tenth of a window's own tile, per track, in both units. */
  private summarise(values: Uint16Array): Float32Array {
    const { tracks, scale, space } = this.spec
    const { output, fade, tile } = this.grid
    const out = new Float32Array(tracks * SUMMARY_BINS * 4)
    for (let t = 0; t < tracks; t++) {
      for (let b = 0; b < SUMMARY_BINS; b++) {
        const from = fade + Math.floor((b * tile) / SUMMARY_BINS)
        const to = fade + Math.floor(((b + 1) * tile) / SUMMARY_BINS)
        let sumY = 0
        let maxY = Number.NEGATIVE_INFINITY
        let sumC = 0
        let maxC = Number.NEGATIVE_INFINITY
        for (let j = from; j < to; j++) {
          const y = halfAt(values, t * output + j)
          const asinh = toUnits(y, scale[t], space, 'arcsinh')
          const cpm = toUnits(y, scale[t], space, 'cpm')
          sumY += asinh
          sumC += cpm
          if (asinh > maxY) maxY = asinh
          if (cpm > maxC) maxC = cpm
        }
        const n = Math.max(1, to - from)
        const at = (t * SUMMARY_BINS + b) * 4
        out[at] = sumY / n
        out[at + 1] = maxY
        out[at + 2] = sumC / n
        out[at + 3] = maxC
      }
    }
    return out
  }

  /** Let go of the least recently drawn full-resolution windows, keeping their summaries. */
  private evict(): void {
    const budget = this.spec.budget ?? DEFAULT_BUDGET
    if (this.bytes <= budget) return
    const all: Held[] = []
    for (const byContig of this.held.values()) {
      for (const held of byContig.values()) if (held.values !== null) all.push(held)
    }
    all.sort((a, b) => a.used - b.used)
    for (const held of all) {
      if (this.bytes <= budget * 0.9) break
      this.bytes -= held.values?.byteLength ?? 0
      held.values = null
    }
  }

  /**
   * One row's samples over the regions asked for, and the windows it lacked.
   *
   * `wants` is told about missing windows when there are at most
   * {@link VIEW_CAP} of them over **`view`**; more, and the answer carries a
   * `note` instead.
   *
   * `regions` and `view` differ by the margin every sample is fetched with
   * (`samples.ts`'s `FETCH_PAD`): half a view on each side, so a pan of up to
   * half a screen costs no read. The lane *draws* the whole of `regions` from
   * whatever it holds — a pan into the margin is then free here too — but it
   * neither works to the margin nor counts it, because the margin is bytes
   * already on their way for a file and a GPU's time for this. Counting it was
   * a bug worth naming: the cap stated as 86.4 kb of sequence turned a lane
   * off at about 43 kb of view, and a reader who scrolled from a stretch that
   * was filling in to one that was not had crossed no visible line.
   */
  sample(
    row: PredictedRow,
    regions: readonly Region[],
    basesPerPixel: number,
    exact: boolean,
    wants: WantsListener | null,
    view?: readonly Region[],
  ): TrackSampleSet {
    const coarse = !exact && basesPerPixel > SUMMARY_BPP
    const missing = new Map<string, number[]>()
    let missingCount = 0
    // What the note is written from: how many tiles the view covers, and how
    // many of those are on their way (§34.4). A reader looking at a half-drawn
    // lane cannot tell *nothing here* from *not computed yet* from *never will
    // be*, and those are three different things to do next.
    let inView = 0
    let working = 0
    // Where the tiles being made are, so the lane can draw them as such
    // (§34.4). Spans and not a count: *where* is the question — and **one span
    // per tile**, not a run of them joined, because the lane breathes
    // neighbours a fraction of a period apart and a joined run has one phase
    // and so cannot ripple. The reader asked which tiles are being made; a
    // single bar over forty of them answers a different question.
    // In ascending order, which the scan gives for free and the ripple needs.
    const pending: Region[] = []
    const out: TrackSamples[] = []
    let min = Number.POSITIVE_INFINITY
    let max = Number.NEGATIVE_INFINITY
    const now = Date.now()

    // An attribution row is a **result**, not a lane that fills in (§34.13):
    // its scores exist over the region one run scored and nowhere else, so it
    // asks for no windows, counts no tiles and reports nothing in flight.
    // Browsing past it draws blank, which is the truth — the scores there have
    // not been computed and will not be unless they are asked for, because the
    // objective is a sum over a fixed region and moving it changes every score.
    if (row.attribution === true) {
      for (const region of regions) {
        const contig = this.contig(region.contig)
        if (contig === undefined) continue
        const start = Math.max(0, Math.floor(region.start))
        const end = Math.min(contig.length, Math.ceil(region.end))
        if (!(end > start)) continue
        const samples = this.attributionSamples(row, region.contig, contig, start, end, exact)
        if (samples === null) continue
        for (const value of samples.values) {
          if (!Number.isFinite(value)) continue
          if (value < min) min = value
          if (value > max) max = value
        }
        out.push(samples)
      }
      const scored = this.attribution
      return {
        basesPerPixel,
        regions: out,
        extent: min <= max ? { min, max } : null,
        ...(scored === null
          ? { note: 'not attributed yet' }
          : {
              // **Copies, not views.** `handle` posts a reply with
              // `transfersFor`, which walks the payload for typed arrays and
              // transfers `value.buffer` — and the buffer behind a `subarray`
              // is the *whole* array it is a view of. So a view here would
              // hand the run's entire scores to the first row that asked,
              // detaching what this set holds: the second logo row's reply
              // would then carry detached buffers, `postMessage` would refuse
              // the whole message, and that row's request would never settle —
              // a lane stuck at *fetching…* for good, which is exactly what it
              // did. The same trap this file's neighbour documents for feature
              // sets, and the same answer: own your bytes before you give them
              // away. 61 bases of float and byte is nothing to copy.
              logo: {
                contig: scored.contig,
                start: scored.start,
                bases: scored.bases.slice(),
                scores: scored.scores.slice(
                  row.track * scored.length,
                  (row.track + 1) * scored.length,
                ),
              },
            }),
      }
    }

    // **What to work to**: the stretches on screen, and not the margin around
    // them. Counted separately from what is drawn, because the two spans are
    // deliberately different — see this method's own note.
    for (const region of view ?? regions) {
      const contig = this.contig(region.contig)
      if (contig === undefined) continue
      const start = Math.max(0, Math.floor(region.start))
      const end = Math.min(contig.length, Math.ceil(region.end))
      if (!(end > start)) continue
      const byContig = this.held.get(contig.name)
      for (const k of windowsOver(this.grid, contig.length, start, end, this.round.has(contig.name))) {
        inView++
        const held = byContig?.get(k)
        const lacking = held === undefined || (!held.gap && !coarse && held.values === null)
        if (!lacking) continue
        const key = `${contig.name}:${k}`
        missingCount++
        const askedAt = this.asked.get(key)
        if (askedAt !== undefined && now - askedAt < ASK_AGAIN_MS) {
          // Posted to the page and not back yet: being made, right now.
          working++
          pending.push(this.tileSpan(region.contig, contig, k))
          continue
        }
        const list = missing.get(contig.name) ?? []
        list.push(k)
        missing.set(contig.name, list)
      }
    }

    // **What to draw**: everything asked for, margin and all, out of whatever
    // is held. A pan into the margin is free where the windows happen to be
    // there — they often are, a neighbour's fade reaching into it — and simply
    // blank where they are not, which the next frame asks for.
    for (const region of regions) {
      const contig = this.contig(region.contig)
      if (contig === undefined) continue
      const start = Math.max(0, Math.floor(region.start))
      const end = Math.min(contig.length, Math.ceil(region.end))
      if (!(end > start)) continue
      const samples = coarse
        ? this.summarySamples(row, region.contig, contig, start, end)
        : this.windowSamples(row, region.contig, contig, start, end, exact)
      if (samples === null) continue
      for (const value of samples.values) {
        if (!Number.isFinite(value)) continue
        if (value < min) min = value
        if (value > max) max = value
      }
      out.push(samples)
    }

    const capped = missingCount > VIEW_CAP
    if (!capped && wants !== null) {
      for (const [contig, windows] of missing) {
        for (const k of windows) this.asked.set(`${contig}:${k}`, now)
        wants(this.spec.set, contig, windows)
        working += windows.length
        // Asked for on this very frame, so they are in flight from now too.
        const held = this.contig(contig)
        if (held !== undefined) for (const k of windows) pending.push(this.tileSpan(contig, held, k))
      }
    }
    const note = laneState({ inView, missing: missingCount, working, capped, asking: wants !== null })
    return {
      basesPerPixel,
      regions: out,
      extent: min <= max ? { min, max } : null,
      ...(note === undefined ? {} : { note }),
      ...(pending.length === 0 ? {} : { pending }),
    }
  }

  /** Window `k`'s own tile, as a span the lane can draw, under the asked name. */
  private tileSpan(asked: string, contig: { name: string; length: number }, k: number): Region {
    const { tile } = this.grid
    // The tile, not the window's whole output: the fades of two neighbours
    // overlap, and two placeholders overlapping would read as a seam.
    return {
      contig: asked,
      start: Math.max(0, k * tile),
      end: Math.min(contig.length, (k + 1) * tile),
    }
  }

  /** Per-base values, cross-faded where two windows overlap, bucketed for a frame. */
  private windowSamples(
    row: PredictedRow,
    asked: string,
    contig: { name: string; length: number },
    start: number,
    end: number,
    exact: boolean,
  ): TrackSamples | null {
    const byContig = this.held.get(contig.name)
    if (byContig === undefined) return null
    const { tile, cells } = this.grid
    const { scale, space } = this.spec
    const t = row.track
    const n = end - start
    const values = new Float32Array(n)
    const clock = ++this.clock
    // On a circle the neighbour below window 0 is the last window, and the one
    // above the last is window 0 (§8.15): their outputs reach across the
    // origin, which is why {@link offsetIn} is asked where a base falls rather
    // than told. On a line those two are simply not there.
    const round = this.round.has(contig.name)
    const count = windowCount(this.grid, contig.length)
    for (let p = start; p < end; p++) {
      const main = Math.floor(p / tile)
      let sum = 0
      let weight = 0
      // At most three, and on a circle of one or two tiles the wrap can name
      // the same window twice — a plasmid of 3 kb is two tiles — so each is
      // weighed once or the nearer of the pair would count double.
      let seen = -1
      let alsoSeen = -1
      for (let step = -1; step <= 1; step++) {
        const k = round ? ((((main + step) % count) + count) % count) : main + step
        if (k < 0 || k >= count || k === seen || k === alsoSeen) continue
        if (seen < 0) seen = k
        else alsoSeen = k
        const held = byContig.get(k)
        if (held === undefined || held.values === null) continue
        const j = offsetIn(this.grid, k, p, contig.length, round)
        if (j < 0) continue
        const w = weightAt(this.grid, j)
        if (w <= 0) continue
        held.used = clock
        sum += w * halfAt(held.values, t * cells + cellAt(this.grid, j))
        weight += w
      }
      values[p - start] = weight > 0 ? toUnits(sum / weight, scale[t], space, row.units) : Number.NaN
    }
    return bucketed(asked, start, end, values, exact ? 1 : Math.max(1, Math.ceil(n / MAX_INTERVALS)))
  }

  /** Take a mutagenesis run's scores; a later run replaces an earlier one. */
  setAttribution(attribution: Attribution | null): void {
    this.attribution = attribution
  }

  /** What has been attributed, for the card's line and the row's extent. */
  attributed(): Attribution | null {
    return this.attribution
  }

  /**
   * One track's scores over the region, per base and in no units but their own.
   *
   * `NaN` everywhere outside the scored region, which is what a track lane
   * draws as nothing at all rather than as zero — and the distinction matters
   * here more than anywhere else in this file, because zero is a real score: it
   * is what a base that makes no difference gets, and it has to look different
   * from a base nobody asked about.
   *
   * Not converted by {@link PredictedRow.units}: a score is a difference of two
   * CPM totals, so it is in CPM already, and putting a difference through the
   * model's arcsinh would be a number with no meaning — `asinh(a) − asinh(b)`
   * is not `asinh(a − b)`, and the row's own scale would silently compress
   * exactly the large scores a logo is for.
   */
  private attributionSamples(
    row: PredictedRow,
    asked: string,
    contig: { name: string; length: number },
    start: number,
    end: number,
    exact: boolean,
  ): TrackSamples | null {
    const held = this.attribution
    if (held === null || held.contig !== contig.name) return null
    const n = end - start
    if (n <= 0) return null
    const values = new Float32Array(n).fill(Number.NaN)
    const row0 = row.track * held.length
    const from = Math.max(start, held.start)
    const to = Math.min(end, held.start + held.length)
    for (let p = from; p < to; p++) {
      values[p - start] = held.scores[row0 + (p - held.start)] ?? Number.NaN
    }
    return bucketed(asked, start, end, values, exact ? 1 : Math.max(1, Math.ceil(n / MAX_INTERVALS)))
  }

  /** Summary bins over the region: each a tenth of a tile, mean and max in the row's units. */
  private summarySamples(
    row: PredictedRow,
    asked: string,
    contig: { name: string; length: number },
    start: number,
    end: number,
  ): TrackSamples | null {
    const byContig = this.held.get(contig.name)
    if (byContig === undefined) return null
    const { tile } = this.grid
    const offset = row.units === 'cpm' ? 2 : 0
    const starts: number[] = []
    const ends: number[] = []
    const means: number[] = []
    const maxes: number[] = []
    const last = windowCount(this.grid, contig.length) - 1
    const k0 = Math.max(0, Math.floor(start / tile))
    const k1 = Math.min(last, Math.floor((end - 1) / tile))
    for (let k = k0; k <= k1; k++) {
      const held = byContig.get(k)
      if (held === undefined || held.summary === null) continue
      for (let b = 0; b < SUMMARY_BINS; b++) {
        const from = k * tile + Math.floor((b * tile) / SUMMARY_BINS)
        const to = Math.min(contig.length, k * tile + Math.floor(((b + 1) * tile) / SUMMARY_BINS))
        if (to <= start || from >= end || to <= from) continue
        const at = (row.track * SUMMARY_BINS + b) * 4 + offset
        starts.push(from)
        ends.push(to)
        means.push(held.summary[at])
        maxes.push(held.summary[at + 1])
      }
    }
    if (starts.length === 0) return null
    return {
      contig: asked,
      start,
      end,
      starts: Int32Array.from(starts),
      ends: Int32Array.from(ends),
      values: Float32Array.from(means),
      min: Float32Array.from(means),
      max: Float32Array.from(maxes),
      variant: null,
      summary: true,
    }
  }
}

/**
 * Per-base values as intervals: one per base, or folded `stride` at a time into
 * buckets carrying a mean with the min and max around it, as a bigWig's summary
 * level does. `NaN` bases are skipped, so a gap stays a gap.
 */
function bucketed(contig: string, start: number, end: number, perBase: Float32Array, stride: number): TrackSamples | null {
  const slots = Math.ceil(perBase.length / stride)
  const starts = new Int32Array(slots)
  const ends = new Int32Array(slots)
  const values = new Float32Array(slots)
  const mins = stride > 1 ? new Float32Array(slots) : null
  const maxs = stride > 1 ? new Float32Array(slots) : null
  let kept = 0
  for (let slot = 0; slot < slots; slot++) {
    const from = slot * stride
    const to = Math.min(perBase.length, from + stride)
    let total = 0
    let seen = 0
    let lo = Number.POSITIVE_INFINITY
    let hi = Number.NEGATIVE_INFINITY
    for (let i = from; i < to; i++) {
      const value = perBase[i]
      if (Number.isNaN(value)) continue
      total += value
      seen++
      if (value < lo) lo = value
      if (value > hi) hi = value
    }
    if (seen === 0) continue
    starts[kept] = start + from
    ends[kept] = start + to
    values[kept] = total / seen
    if (mins !== null && maxs !== null) {
      mins[kept] = lo
      maxs[kept] = hi
    }
    kept++
  }
  if (kept === 0) return null
  return {
    contig,
    start,
    end,
    starts: starts.slice(0, kept),
    ends: ends.slice(0, kept),
    values: values.slice(0, kept),
    min: mins === null ? null : mins.slice(0, kept),
    max: maxs === null ? null : maxs.slice(0, kept),
    variant: null,
    summary: stride > 1,
  }
}
