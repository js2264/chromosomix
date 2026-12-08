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
 * **And a map made smaller gives it back.** The room it no longer uses is owed
 * to the tracks it was taken from, so they are given it — every one the same
 * share of what it gave up, as far as the map's new size leaves room, all of it
 * once the map is back where it started ({@link giveBackShares}). It used to be
 * kept: the tracks stayed as thin as the largest the map had ever been made, a
 * map made smaller again sat in a column of paper, and the heights had to be
 * put back by hand, a track at a time.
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

/**
 * One axis of the map, as far as the tracks owed room are concerned: the room
 * the map has along it with every track across it `share` of the way from the
 * height it has back to the height it had before a map took it — `0` as they
 * are, `1` all of the way. Never larger for a larger share.
 */
export interface GiveBackAxis {
  room(share: number): number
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
 * How much of what each axis's tracks gave up they are given back, for a map
 * made `asked` pixels on a side: `0` none of it, `1` all of it.
 *
 * {@link squeezeFactors} the other way. Each axis gives the largest share that
 * still leaves the map the size asked for: a map made smaller by the height it
 * took gives that height back, a map short of where it started from gives back
 * everything — and an axis that was never the tight one gives back at the first
 * pixel the map comes in by, as it took only what the other let the map use.
 */
export function giveBackShares(asked: number, axes: Record<keyof SqueezeFactors, GiveBackAxis>): SqueezeFactors {
  return {
    x: largestFactor((share) => axes.x.room(share) >= asked),
    y: largestFactor((share) => axes.y.room(share) >= asked),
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

/**
 * A track's height `share` of the way from the height it has, `now`, back to
 * `full`, the height it had before a map took it: in proportion to what it gave
 * up, held to what a lane may be, and each end exactly — so a track given all
 * of it back is the track it was, and one given none is left as it is.
 */
export function givenSize(now: number, full: number, share: number): number {
  if (share <= 0 || full <= now) return now
  return share >= 1 ? full : laneSize(now + (full - now) * share)
}

/**
 * Every track's height for these shares, from the heights in `now` back towards
 * those in `full` — a track with no height in `full` is owed nothing.
 *
 * A track on a stack of each axis takes the smaller share, as it takes the
 * smaller factor in {@link squeezedSizes}: given back more than one axis can
 * spare, it would take the map's room on that axis from under it.
 */
export function givenSizes(
  now: ReadonlyMap<string, number>,
  full: ReadonlyMap<string, number>,
  across: Record<keyof SqueezeFactors, ReadonlySet<string>>,
  shares: SqueezeFactors,
): Map<string, number> {
  const out = new Map<string, number>()
  for (const [id, size] of now) {
    let share = 1
    if (across.x.has(id)) share = Math.min(share, shares.x)
    if (across.y.has(id)) share = Math.min(share, shares.y)
    out.set(id, givenSize(size, full.get(id) ?? size, share))
  }
  return out
}
