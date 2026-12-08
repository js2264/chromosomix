/**
 * How far the tracks round a square map give way when the map is asked to be
 * bigger than its room (§7.2, `ui/laneSqueeze.ts`).
 *
 * The arithmetic alone, over rooms written down as functions of the factor the
 * tracks are scaled by: a room that grows as the tracks shrink, as the
 * stylesheet's budget does, and one that does not move, as the width does with
 * no track beside the map. Where the layout these stand for is worked out —
 * the budget, a deck's deepest stack — is `test/dom/map-squeeze.test.ts`'s.
 */

import { describe, expect, it } from 'vitest'

import {
  largestFactor,
  scaledSize,
  squeezeFactors,
  squeezedSizes,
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
