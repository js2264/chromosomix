// @dev-feature predict
/**
 * The logo a lane is lettered with (SPECS §34.13).
 *
 * Two things are worth a test here rather than an eye. The scale, because a
 * logo's whole grammar is that height is the number and an off-by-one in where
 * zero sits turns *this base holds the signal up* into *this base holds it
 * down*. And the letters themselves, because a glyph drawn at the wrong width
 * is a figure that still looks like a logo.
 */

import { describe, expect, it } from 'vitest'

import { drawLogo, logoScale } from '../../src/render/logo'
import type { LaneFrame } from '../../src/render/lane'
import type { LocusAxis } from '../../src/render/locus'

/**
 * A lane `thickness` tall across `pixels`, showing 100 bases: ten pixels a base
 * at the default, which is comfortably past `LETTER_MIN_WIDTH`.
 */
function frameOf(thickness = 100, pixels = 1000): LaneFrame {
  return {
    orientation: 'bottom',
    toPixel: (unit: number) => (unit / 100) * pixels,
    toUnit: (pixel: number) => (pixel / pixels) * 100,
    domain: [0, 100] as const,
    alongFrom: 0,
    alongTo: pixels,
    acrossFrom: 0,
    thickness,
  }
}

/** One ungapped stretch of `contig`, 100 bases over the frame's 100 units. */
function axisOf(contig: string, start: number): LocusAxis {
  return {
    segmentsOf: (name: string) =>
      name === contig
        ? [
            {
              contig,
              unitStart: 0,
              unitEnd: 100,
              bpStart: start,
              bpPerUnit: 1,
              contigLength: start + 1_000,
            },
          ]
        : [],
  } as unknown as LocusAxis
}

/** A canvas that records what it was asked to draw. */
function recorder(): {
  ctx: CanvasRenderingContext2D
  letters: Array<{ text: string; colour: string }>
} {
  const letters: Array<{ text: string; colour: string }> = []
  const state = { fillStyle: '#000', font: '12px sans', globalAlpha: 1 }
  const ctx = {
    get fillStyle() {
      return state.fillStyle
    },
    set fillStyle(value: string) {
      state.fillStyle = value
    },
    get font() {
      return state.font
    },
    set font(value: string) {
      state.font = value
    },
    get globalAlpha() {
      return state.globalAlpha
    },
    set globalAlpha(value: number) {
      state.globalAlpha = value
    },
    textAlign: 'center',
    textBaseline: 'middle',
    save: () => {},
    restore: () => {},
    translate: () => {},
    scale: () => {},
    fillRect: () => {},
    measureText: () => ({ width: 8, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2 }),
    fillText: (text: string) => letters.push({ text, colour: state.fillStyle }),
  } as unknown as CanvasRenderingContext2D
  return { ctx, letters }
}

const residuesOf = (text: string): Uint8Array => new Uint8Array([...text].map((c) => c.charCodeAt(0)))

describe('where zero sits in an attribution lane', () => {
  it('puts it at the foot when every score is positive', () => {
    const { zero, unit } = logoScale(100, { min: 0, max: 4 })
    expect(zero).toBe(100)
    expect(unit).toBe(25)
  })

  it('puts it at the head when every score is negative', () => {
    const { zero } = logoScale(100, { min: -4, max: 0 })
    expect(zero).toBe(0)
  })

  it('puts it in the middle when the scores go both ways equally', () => {
    const { zero, unit } = logoScale(100, { min: -2, max: 2 })
    expect(zero).toBe(50)
    expect(unit).toBe(25)
  })

  it('puts it where the extent says, not at the half, for a lopsided region', () => {
    // Three units up, one down: zero sits a quarter of the way from the foot.
    const { zero, unit } = logoScale(100, { min: -1, max: 3 })
    expect(unit).toBe(25)
    expect(zero).toBe(75)
  })

  it('always includes zero, so a score of nothing is on the lane', () => {
    // An extent that does not straddle zero still has zero at an edge: a base
    // that makes no difference has to be drawable as making no difference.
    for (const extent of [{ min: 2, max: 9 }, { min: -9, max: -2 }]) {
      const { zero } = logoScale(100, extent)
      expect(zero).toBeGreaterThanOrEqual(0)
      expect(zero).toBeLessThanOrEqual(100)
    }
  })

  it('draws nothing rather than dividing by a zero span', () => {
    expect(logoScale(100, { min: 0, max: 0 }).unit).toBe(0)
  })
})

describe('the letters', () => {
  const scores = {
    contig: 'chrI',
    start: 1_000,
    scores: new Float32Array([1, -0.5, 0, 0.25]),
  }
  const regions = [{ contig: 'chrI', start: 1_000, end: 1_004, bases: residuesOf('ACGT') }]

  it('are the reference bases, in the base colours', () => {
    const { ctx, letters } = recorder()
    const { zero, unit } = logoScale(100, { min: -0.5, max: 1 })
    const drawn = drawLogo(ctx, frameOf(), axisOf('chrI', 1_000), regions, scores, zero, unit, {
      font: '12px sans',
      opacity: 1,
    })
    // Three of four: the base scoring exactly 0 is not drawn, because a letter
    // of no height is not a letter and a letter of some height would be a lie.
    expect(drawn).toBe(3)
    expect(letters.map((letter) => letter.text)).toEqual(['A', 'C', 'T'])
    // A green, a blue and a red — the browser's own base colours, not the
    // lane's own colour, which is what makes a logo readable as a logo.
    expect(new Set(letters.map((letter) => letter.colour)).size).toBe(3)
  })

  it('are not drawn at all where a base is narrower than a glyph', () => {
    const { ctx, letters } = recorder()
    // The same region across 20 px rather than 1,000: a fifth of a pixel a base.
    const narrow = frameOf(100, 20)
    const drawn = drawLogo(ctx, narrow, axisOf('chrI', 1_000), regions, scores, 100, 25, {
      font: '12px sans',
      opacity: 1,
    })
    expect(drawn).toBe(0)
    expect(letters).toHaveLength(0)
  })

  it('are not drawn in a lane too thin to read one in', () => {
    const { ctx, letters } = recorder()
    const drawn = drawLogo(ctx, frameOf(8), axisOf('chrI', 1_000), regions, scores, 8, 2, {
      font: '12px sans',
      opacity: 1,
    })
    expect(drawn).toBe(0)
    expect(letters).toHaveLength(0)
  })

  it('skip a base the run did not score', () => {
    const { ctx, letters } = recorder()
    const short = { contig: 'chrI', start: 1_000, scores: new Float32Array([1]) }
    const drawn = drawLogo(ctx, frameOf(), axisOf('chrI', 1_000), regions, short, 100, 25, {
      font: '12px sans',
      opacity: 1,
    })
    expect(drawn).toBe(1)
    expect(letters.map((letter) => letter.text)).toEqual(['A'])
  })

  it('draw nothing for a region of another sequence', () => {
    const { ctx, letters } = recorder()
    drawLogo(ctx, frameOf(), axisOf('chrII', 1_000), regions, scores, 100, 25, {
      font: '12px sans',
      opacity: 1,
    })
    expect(letters).toHaveLength(0)
  })
})
