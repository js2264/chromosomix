/**
 * How far the tracks round a square map give way when the map is asked to be
 * bigger than its room (§7.2).
 *
 * A square map's height is the window's less the stacks above and under it, and
 * its width the column's less the stacks beside it, so a map with seven tracks
 * under it stopped growing where the tracks began: the handle went on with the
 * hand and the map did not. The tracks are what is in the way, and the reader
 * who drags the map past them is saying which of the two they want more of — so
 * the tracks give the map the room, **every one of them in proportion**, as the
 * 1D browser's stack bar scales them (`ui/BrowserView.ts`): a gene model drawn
 * at half the height of the coverage above it is still half its height.
 *
 * Only as far as it buys the map something. The map is a square, so it is as
 * big as the *tighter* of its two rooms: tracks under a map whose column is the
 * narrower bound would be shrunk for a map that cannot use the height, and
 * tracks are not shrunk past their floor (`trackControls.ts`), so the most the
 * map can be is the room it has with every track in its way at that floor. The
 * size aimed at is the smaller of that and what the hand asks for, and on each
 * axis the tracks shrink by the least that reaches it.
 *
 * Pure arithmetic over two functions of a factor, so that the layout it stands
 * for — the stylesheet's budget, a deck's deepest stack, the names hanging past
 * the last lane — stays with the classes that own it (`ui/MapBox.ts`).
 */

import { laneSize } from './trackControls'

/** One axis of the map, as far as its tracks are concerned. */
export interface SqueezeAxis {
  /**
   * The room the map has along this axis with every track across it at
   * `factor` of the size it had: `1` as they are, `0` every one at its floor.
   * Never larger for a larger factor.
   */
  room(factor: number): number
}

/** The factor the tracks across each axis are scaled by: `1` leaves them as they are. */
export interface SqueezeFactors {
  /** The stacks beside the map, which its width comes out of. */
  x: number
  /** The stacks above and under it, which its height comes out of. */
  y: number
}

/**
 * How far each axis's tracks shrink for a map asked to be `asked` pixels on a
 * side: `1` on both while the map fits as it is.
 */
export function squeezeFactors(asked: number, axes: Record<keyof SqueezeFactors, SqueezeAxis>): SqueezeFactors {
  // As big as asked, as big as the tighter axis allows with every track at its
  // floor — whichever is less, so that neither axis gives up height or width
  // the other will not let the map use.
  const aim = Math.min(asked, axes.x.room(0), axes.y.room(0))
  return {
    x: largestFactor((factor) => axes.x.room(factor) >= aim),
    y: largestFactor((factor) => axes.y.room(factor) >= aim),
  }
}

/**
 * The largest factor in `[0, 1]` at which `fits` holds, for a `fits` that holds
 * below some factor and not above it.
 *
 * By halving, because the room is a step function of the factor and not a line:
 * each track is a whole number of pixels, and the names past the last one hang
 * further out as it gets thinner. Twenty halvings is a millionth of the
 * tracks' height, which no stack is tall enough to show.
 */
export function largestFactor(fits: (factor: number) => boolean): number {
  if (fits(1)) return 1
  let low = 0
  let high = 1
  for (let step = 0; step < 20; step++) {
    const middle = (low + high) / 2
    if (fits(middle)) low = middle
    else high = middle
  }
  return low
}

/**
 * A track's height at `factor` of the height it had: in proportion, held to
 * what a lane may be, and the height itself at `1` — so a track the map gives
 * back is the track it was, not one rounded on the way.
 */
export function scaledSize(size: number, factor: number): number {
  return factor >= 1 ? size : laneSize(size * factor)
}

/**
 * Every track's height for these factors, from the heights in `from`.
 *
 * A track on a stack of each axis — a lane can stand beside the map and under
 * it at once, and it has one height — takes the smaller factor: a track thinner
 * than one axis needed leaves the map more room on that axis, never less.
 */
export function squeezedSizes(
  from: ReadonlyMap<string, number>,
  across: Record<keyof SqueezeFactors, ReadonlySet<string>>,
  factors: SqueezeFactors,
): Map<string, number> {
  const out = new Map<string, number>()
  for (const [id, size] of from) {
    let factor = 1
    if (across.x.has(id)) factor = Math.min(factor, factors.x)
    if (across.y.has(id)) factor = Math.min(factor, factors.y)
    out.set(id, scaledSize(size, factor))
  }
  return out
}
