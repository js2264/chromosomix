/**
 * How far the tracks round a square map give way when the map is asked to be
 * bigger than its room, and how much of it they are given back when the map is
 * made smaller again (§7.2, `ui/laneSqueeze.ts`).
 *
 * The arithmetic alone, over rooms written down as functions of the factor the
 * tracks are scaled by: a room that grows as the tracks shrink, as the
 * stylesheet's budget does, and one that does not move, as the width does with
 * no track beside the map. Where the layout these stand for is worked out —
 * the budget, a deck's deepest stack — is `test/dom/map-squeeze.test.ts`'s.
 */

import { describe, expect, it } from 'vitest'

import {
  giveBackShares,
  givenSize,
  givenSizes,
  largestFactor,
  scaledSize,
  squeezeFactors,
  squeezedSizes,
  type GiveBackAxis,
  type SqueezeAxis,
} from '@/ui/laneSqueeze'
import { LANE_MIN_SIZE, laneSize } from '@/ui/trackControls'

/** A room the tracks give `given` pixels of at their floor, `room` with them as they are. */
const giving = (room: number, given: number): SqueezeAxis => ({ room: (factor) => room + given * (1 - factor) })
/** A room no track bears on. */
const fixed = (room: number): SqueezeAxis => ({ room: () => room })

describe('the factor a stack is scaled by', () => {
  it('is 1 wherever the map fits as it is', () => {
    expect(squeezeFactors(480, { x: fixed(900), y: giving(500, 200) })).toEqual({ x: 1, y: 1 })
    expect(squeezeFactors(500, { x: fixed(900), y: giving(500, 200) })).toEqual({ x: 1, y: 1 })
  })

  it('is the least that makes the room the map is asked for, on the axis that is short', () => {
    // Short by 100 of the 200 the tracks under the map can give: half of them.
    const factors = squeezeFactors(600, { x: fixed(900), y: giving(500, 200) })
    expect(factors.x).toBe(1)
    expect(factors.y).toBeCloseTo(0.5, 5)
    // …and never less than enough: the room at the factor found is the size asked.
    expect(giving(500, 200).room(factors.y)).toBeGreaterThanOrEqual(600)
  })

  it('takes no more than the other axis lets the map use', () => {
    // A column of 550 holds the map at 550 however short its tracks: 50 of the
    // 200 is all that buys anything.
    const factors = squeezeFactors(600, { x: fixed(550), y: giving(500, 200) })
    expect(factors.y).toBeCloseTo(0.75, 5)
    // A column already the tighter bound buys nothing at all.
    expect(squeezeFactors(600, { x: fixed(480), y: giving(500, 200) })).toEqual({ x: 1, y: 1 })
  })

  it('goes to the floor and no further where the map is asked for more than every track gives', () => {
    expect(squeezeFactors(1000, { x: fixed(900), y: giving(500, 200) })).toEqual({ x: 1, y: 0 })
  })

  it('shrinks both axes where both are short, each by what it lacks', () => {
    const factors = squeezeFactors(600, { x: giving(550, 100), y: giving(500, 200) })
    expect(factors.x).toBeCloseTo(0.5, 5)
    expect(factors.y).toBeCloseTo(0.5, 5)
  })
})

describe('the largest factor that fits', () => {
  it('is 1 where 1 fits, and the threshold of a step to a millionth where it does not', () => {
    expect(largestFactor(() => true)).toBe(1)
    const found = largestFactor((factor) => factor <= 0.3)
    expect(found).toBeLessThanOrEqual(0.3)
    expect(found).toBeGreaterThan(0.3 - 1e-5)
  })

  it('is 0 where only nothing fits', () => {
    expect(largestFactor((factor) => factor === 0)).toBe(0)
  })
})

describe('a track’s height at a factor', () => {
  it('is in proportion, to the pixel, held to what a lane may be — as the 1D browser’s stack bar scales it', () => {
    expect(scaledSize(120, 0.5)).toBe(60)
    expect(scaledSize(120, 0.4444)).toBe(53)
    expect(scaledSize(20, 0.1)).toBe(LANE_MIN_SIZE)
    for (const [size, factor] of [
      [90, 0.37],
      [33, 0.5],
      [400, 0.999],
    ] as const) {
      expect(scaledSize(size, factor)).toBe(laneSize(size * factor))
    }
  })

  it('is the height itself at 1, rounded or held to nothing', () => {
    expect(scaledSize(10, 1)).toBe(10)
    expect(scaledSize(57, 1)).toBe(57)
  })

  it('takes the smaller of two factors for a track on a stack of each axis', () => {
    const from = new Map([
      ['beside', 100],
      ['under', 100],
      ['both', 100],
    ])
    const sizes = squeezedSizes(
      from,
      { x: new Set(['beside', 'both']), y: new Set(['under', 'both']) },
      { x: 0.8, y: 0.5 },
    )
    expect(Object.fromEntries(sizes)).toEqual({ beside: 80, under: 50, both: 50 })
  })
})

/** A room the tracks take `owed` pixels of when given all of it back, `room` with them as they are. */
const owing = (room: number, owed: number): GiveBackAxis => ({ room: (share) => room - owed * share })

describe('the share of it a stack is given back', () => {
  it('is all of it once the map is back where it started from, or smaller', () => {
    // The map took 100 from the tracks under it to be 600: at 500 or less they have it all back.
    expect(giveBackShares(500, { x: fixed(900), y: owing(600, 100) })).toEqual({ x: 1, y: 1 })
    expect(giveBackShares(420, { x: fixed(900), y: owing(600, 100) })).toEqual({ x: 1, y: 1 })
  })

  it('is what the map no longer uses, on the way there', () => {
    // Made 40 smaller, the map leaves 40 of the 100: two fifths of it.
    const shares = giveBackShares(560, { x: fixed(900), y: owing(600, 100) })
    expect(shares.x).toBe(1)
    expect(shares.y).toBeCloseTo(0.4, 5)
    // …and never more than that: the map keeps the size asked for.
    expect(owing(600, 100).room(shares.y)).toBeGreaterThanOrEqual(560)
  })

  it('is nothing while the map is as big as it was', () => {
    expect(giveBackShares(600, { x: fixed(900), y: owing(600, 100) }).y).toBe(0)
  })

  it('gives at the first pixel in what an axis had to spare', () => {
    // A map drawn at 550 with 10 pixels to spare in its height and 30 in its
    // width — the window made wider since the tracks beside it gave up 60.
    // A pixel in, those have the 30 and the 1 the map gave up: 31 of the 60;
    // the tracks under it, 11 of their 100.
    const axes = { x: owing(580, 60), y: owing(560, 100) }
    const shares = giveBackShares(549, axes)
    expect(shares.x).toBeCloseTo(31 / 60, 5)
    expect(shares.y).toBeCloseTo(11 / 100, 5)
    expect(giveBackShares(529, axes).x).toBeCloseTo(51 / 60, 5)
  })
})

describe('a track’s height given back', () => {
  it('is the same share of what each track gave up, to the pixel', () => {
    expect(givenSize(53, 120, 0.5)).toBe(laneSize(86.5))
    expect(givenSize(27, 60, 0.5)).toBe(laneSize(43.5))
    expect(givenSize(LANE_MIN_SIZE, 40, 0.25)).toBe(19)
  })

  it('is the height it has at nothing, and the height it had at all of it, exactly', () => {
    expect(givenSize(53, 120, 0)).toBe(53)
    expect(givenSize(53, 120, 1)).toBe(120)
    expect(givenSize(53, 120, 2)).toBe(120)
  })

  it('is left alone where it is owed nothing', () => {
    expect(givenSize(70, 70, 0.6)).toBe(70)
    expect(givenSize(70, 50, 0.6)).toBe(70)
  })

  it('takes the smaller of two shares for a track on a stack of each axis, and gives nothing to one it has no height for', () => {
    const now = new Map([
      ['beside', 50],
      ['under', 50],
      ['both', 50],
      ['new', 30],
    ])
    const full = new Map([
      ['beside', 100],
      ['under', 100],
      ['both', 100],
    ])
    const sizes = givenSizes(
      now,
      full,
      { x: new Set(['beside', 'both']), y: new Set(['under', 'both', 'new']) },
      { x: 0.8, y: 0.5 },
    )
    expect(Object.fromEntries(sizes)).toEqual({ beside: 90, under: 75, both: 75, new: 30 })
  })
})
