/**
 * A sequence logo: the letters, each as tall as the difference it makes (SPECS §34.13).
 *
 * The convention every attribution figure in the field uses, and the reader who
 * has seen one BPNet paper knows how to read it: the reference base at each
 * position, drawn in the base colours `render/sequence.ts` uses, scaled from
 * the axis by its score. Up where the base holds the predicted signal up, down
 * where the model would predict more without it.
 *
 * **Drawn over the lane's own bars, not instead of them.** An attribution row
 * is an ordinary track lane whose values are scores (`predicted.ts`'s
 * `attributionSamples`), so it autoscales, flips, exports and prints like any
 * other lane with no special case — and at a width where no letter would be
 * legible it is simply that lane, a bar per base, which is the honest drawing
 * of the same numbers. This adds the letters on top once there is room for
 * them, the same `LETTER_MIN_WIDTH` the sequence lane uses, so the two ladders
 * step at the same zoom and a reader sees letters appear in both at once.
 *
 * A logo is not a third representation to keep in step: it is the lane, lettered.
 */

import { BASE_CODE } from '../annotations/fasta'
import type { BaseRegion } from '../annotations/types'
import { laneRect, type LaneFrame } from './lane'
import { stretchOf, unitAt, type LocusAxis } from './locus'
import { BASE_COLOURS, LETTER_MIN_WIDTH, basePixels, letterOf } from './sequence'

/** Below this, a glyph in the lane's thickness is a smudge; the bars speak alone. */
const LETTER_MIN_THICKNESS = 14

/** What the letters are drawn with. */
export interface LogoPaint {
  font: string
  opacity: number
}

/** The scores a logo is drawn from: one per base from `start`, in the lane's own units. */
export interface LogoScores {
  contig: string
  start: number
  scores: Float32Array
}

/**
 * Draw the lettered half of an attribution lane.
 *
 * `zero` is where a score of 0 sits in the lane, and `unit` how many pixels a
 * score of 1 is — the caller's own scale, so the letters and the bars under
 * them cannot disagree about height. Returns the number of letters drawn,
 * which the caller uses for nothing and a test uses for everything.
 */
export function drawLogo(
  ctx: CanvasRenderingContext2D,
  frame: LaneFrame,
  axis: LocusAxis,
  regions: readonly BaseRegion[],
  scores: LogoScores,
  zero: number,
  unit: number,
  paint: LogoPaint,
): number {
  const width = basePixels(frame)
  if (!(width >= LETTER_MIN_WIDTH) || frame.thickness < LETTER_MIN_THICKNESS) return 0

  ctx.save()
  ctx.globalAlpha = paint.opacity
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const low = Math.min(frame.alongFrom, frame.alongTo) - width
  const high = Math.max(frame.alongFrom, frame.alongTo) + width
  let drawn = 0

  for (const region of regions) {
    for (const segment of axis.segmentsOf(region.contig)) {
      if (!(segment.bpPerUnit > 0)) continue
      const [lowBp, highBp] = stretchOf(segment)
      for (let i = 0; i < region.bases.length; i++) {
        const bp = region.start + i
        if (bp < lowBp || bp >= highBp) continue
        const at = bp - scores.start
        if (at < 0 || at >= scores.scores.length) continue
        const score = scores.scores[at]
        if (score === undefined || !Number.isFinite(score) || score === 0) continue
        const a0 = frame.toPixel(unitAt(segment, bp))
        const a1 = frame.toPixel(unitAt(segment, bp + 1))
        const from = Math.min(a0, a1)
        const to = Math.max(a0, a1)
        if (to < low || from > high) continue
        // The complement is *not* taken on a reversed piece, as the sequence
        // lane takes it (§27.2). A score belongs to the base the model read,
        // and the model read the reference: drawing its complement would
        // relabel the evidence to match the direction someone is looking from.
        if (drawLetter(ctx, frame, paint, region.bases[i] ?? 0, from, to, score, zero, unit)) drawn++
      }
    }
  }
  ctx.restore()
  return drawn
}

/**
 * One letter, stretched to its score.
 *
 * Scaled rather than merely positioned: a logo's whole grammar is that height
 * *is* the number, and a row of same-sized letters at different heights is a
 * scatter plot of letters, which reads as neither. The glyph is squeezed into
 * the pixels between the axis and its value, so a base worth twice as much is
 * twice as tall, and a base worth almost nothing is a sliver — visible, as a
 * zero-height letter would not be, but plainly a sliver.
 */
function drawLetter(
  ctx: CanvasRenderingContext2D,
  frame: LaneFrame,
  paint: LogoPaint,
  byte: number,
  from: number,
  to: number,
  score: number,
  zero: number,
  unit: number,
): boolean {
  const height = Math.abs(score) * unit
  if (!(height >= 1)) return false
  const top = score > 0 ? zero - height : zero
  const [x, y, boxWidth, boxHeight] = laneRect(frame, from, to, top, height)
  if (!(boxWidth > 0) || !(boxHeight > 0)) return false

  ctx.save()
  // The glyph is drawn at its natural size into a box of the score's height and
  // the base's width, by scaling the canvas: the alternative is a font size per
  // base, which rounds to the same handful of integers and so draws a staircase
  // where the scores are a ramp.
  ctx.font = paint.font
  const natural = ctx.measureText('G')
  const glyphWidth = natural.width > 0 ? natural.width : 1
  const glyphHeight =
    natural.actualBoundingBoxAscent > 0
      ? natural.actualBoundingBoxAscent + Math.max(0, natural.actualBoundingBoxDescent)
      : glyphWidth * 1.4
  ctx.translate(x + boxWidth / 2, y + boxHeight / 2)
  ctx.scale(boxWidth / glyphWidth, boxHeight / glyphHeight)
  ctx.fillStyle = BASE_COLOURS[BASE_CODE[byte]]
  ctx.globalAlpha = paint.opacity
  ctx.fillText(letterOf(byte), 0, 0)
  ctx.restore()
  return true
}

/**
 * The scale a logo and its bars share: pixels per unit of score, and where
 * zero sits.
 *
 * Signed, so zero is placed by where the extent falls either side of it rather
 * than at the foot of the lane: a region whose scores are all positive draws
 * from the bottom, one with scores both ways draws from a line through the
 * middle, and in both cases a score of 0 is at the same place as a gap is
 * absent. A lane that put zero at its foot and drew negatives downwards off
 * the end would hide exactly the bases the model dislikes.
 */
export function logoScale(
  thickness: number,
  extent: { min: number; max: number },
): { zero: number; unit: number } {
  const low = Math.min(0, extent.min)
  const high = Math.max(0, extent.max)
  const span = high - low
  if (!(span > 0)) return { zero: thickness, unit: 0 }
  const unit = thickness / span
  return { zero: thickness - (0 - low) * unit, unit }
}
