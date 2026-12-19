// @dev-feature predict
/**
 * The placeholders over the tiles a model is working on (§34.4).
 *
 * A predicted lane is the one kind whose blank stretches do not all mean the
 * same thing: *no signal here*, *this tile is in the model now* and *this one
 * is not going to be made until you zoom in* paint identically without these,
 * and only the middle one is worth waiting at. So what is pinned here is what
 * makes them legible and what keeps them honest:
 *
 * - **a bar per stretch**, on the baseline, a quarter of the lane at most, so
 *   a placeholder is never mistaken for the signal it stands in for;
 * - **breathing on screen and still in a figure**, because a PDF has no frames
 *   and a figure is one picture;
 * - **neighbours out of phase**, so a run of them ripples rather than flashes;
 * - **nothing at all** where there is nothing in flight, or where the lane is
 *   too thin to hold a mark clear of its own edges.
 */

import { describe, expect, it } from 'vitest'

import type { LaneFrame } from '@/render/lane'
import { drawPending } from '@/render/tracks'

interface Bar {
  x: number
  y: number
  w: number
  h: number
  alpha: number
}

/** A canvas that remembers the bars it was asked to fill, and at what alpha. */
function recorder(): { ctx: CanvasRenderingContext2D; bars: Bar[] } {
  const bars: Bar[] = []
  const state = { alpha: 1 }
  let box: Omit<Bar, 'alpha'> | null = null
  const noop = (): void => {}
  const ctx = {
    save: noop,
    restore: noop,
    beginPath: () => void (box = null),
    rect: (x: number, y: number, w: number, h: number) => void (box = { x, y, w, h }),
    roundRect: (x: number, y: number, w: number, h: number) => void (box = { x, y, w, h }),
    fill: () => {
      if (box !== null) bars.push({ ...box, alpha: state.alpha })
    },
    fillStyle: '#f00',
    get globalAlpha() {
      return state.alpha
    },
    set globalAlpha(value: number) {
      state.alpha = value
    },
  } as unknown as CanvasRenderingContext2D
  return { ctx, bars }
}

/** A lane on the bottom edge, `thickness` across, data from 0 to 600. */
function frameOf(thickness: number): LaneFrame {
  return {
    orientation: 'bottom',
    toPixel: (unit) => unit,
    toUnit: (pixel) => pixel,
    domain: [0, 600],
    alongFrom: 0,
    alongTo: 600,
    acrossFrom: 100,
    thickness,
  }
}

const PAINT = { colour: '#d55e00', opacity: 1, flip: false }

describe('the tiles a model is working on', () => {
  it('draws one bar per stretch, on the baseline', () => {
    const { ctx, bars } = recorder()
    drawPending(ctx, frameOf(60), [[100, 200], [300, 460]], PAINT, null)
    expect(bars).toHaveLength(2)
    // A quarter of the lane at most, so a placeholder never reads as signal.
    for (const bar of bars) expect(Math.abs(bar.h)).toBeLessThanOrEqual(60 * 0.25 + 0.001)
    // Each one spans its own stretch, a little inset at each end.
    expect(Math.abs(bars[0].w)).toBeGreaterThan(90)
    expect(Math.abs(bars[0].w)).toBeLessThanOrEqual(100)
    expect(Math.abs(bars[1].w)).toBeGreaterThan(150)
  })

  it('is still in a figure and alive on screen', () => {
    const still = recorder()
    drawPending(still.ctx, frameOf(60), [[100, 200]], PAINT, null)
    // One clock, one alpha: a PDF has no frames to breathe over.
    const again = recorder()
    drawPending(again.ctx, frameOf(60), [[100, 200]], PAINT, null)
    expect(again.bars[0].alpha).toBe(still.bars[0].alpha)

    // On screen the alpha follows the clock.
    const seen = new Set<number>()
    for (const now of [0, 400, 800, 1200]) {
      const tape = recorder()
      drawPending(tape.ctx, frameOf(60), [[100, 200]], PAINT, now)
      seen.add(Math.round(tape.bars[0].alpha * 1000))
    }
    expect(seen.size).toBeGreaterThan(2)
  })

  it('keeps neighbours out of phase, so a run of them ripples', () => {
    const { ctx, bars } = recorder()
    drawPending(ctx, frameOf(60), [[0, 100], [100, 200], [200, 300]], PAINT, 0)
    expect(bars).toHaveLength(3)
    expect(bars[0].alpha).not.toBeCloseTo(bars[1].alpha, 4)
    expect(bars[1].alpha).not.toBeCloseTo(bars[2].alpha, 4)
  })

  it('never reaches full strength, so it cannot be read as data', () => {
    for (const now of [0, 200, 400, 600, 800, 1000, 1200, 1400, 1600]) {
      const { ctx, bars } = recorder()
      drawPending(ctx, frameOf(60), [[100, 200]], PAINT, now)
      expect(bars[0].alpha).toBeGreaterThan(0)
      expect(bars[0].alpha).toBeLessThan(0.45)
    }
  })

  it('follows the lane’s own opacity', () => {
    const { ctx, bars } = recorder()
    drawPending(ctx, frameOf(60), [[100, 200]], { ...PAINT, opacity: 0.5 }, null)
    const full = recorder()
    drawPending(full.ctx, frameOf(60), [[100, 200]], PAINT, null)
    expect(bars[0].alpha).toBeCloseTo(full.bars[0].alpha * 0.5, 6)
  })

  it('draws nothing where there is nothing in flight', () => {
    const { ctx, bars } = recorder()
    drawPending(ctx, frameOf(60), [], PAINT, 0)
    expect(bars).toEqual([])
  })

  it('gives up on a lane too thin to hold a mark', () => {
    const { ctx, bars } = recorder()
    drawPending(ctx, frameOf(4), [[100, 200]], PAINT, 0)
    expect(bars).toEqual([])
  })

  it('skips a stretch narrower than a pixel', () => {
    const { ctx, bars } = recorder()
    drawPending(ctx, frameOf(60), [[100, 100.4]], PAINT, 0)
    expect(bars).toEqual([])
  })

  it('sits at the other end of a flipped lane', () => {
    const up = recorder()
    drawPending(up.ctx, frameOf(60), [[100, 200]], PAINT, null)
    const down = recorder()
    drawPending(down.ctx, frameOf(60), [[100, 200]], { ...PAINT, flip: true }, null)
    // The baseline a flipped track grows from is the other edge.
    expect(down.bars[0].y).not.toBe(up.bars[0].y)
  })
})
