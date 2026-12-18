/**
 * The *track outline* preference, and the one mode it must leave alone.
 *
 * The outline is a dark hairline along the edge of a filled shape — what turns
 * four stacked areas into four legible shapes (§8.8). A **line** track has no
 * shape under it: the line is the whole mark, and drawn in the plot's ink every
 * line track of a lane, a figure or a ring was the same black, told apart by
 * nothing. So a line keeps its own colour and weight whatever the preference
 * says, and so does an area drawn with its fill off — the same picture by
 * another name. The rule is one function (`outlinesProfile`) and three painters
 * read it: a lane's (`drawTrack`), the lines view's (`paintLane`) and a ring's
 * (`paintRing`); each is held to it here.
 */

import { describe, expect, it } from 'vitest'

import type { TrackMode } from '@/annotations/types'
import type { LaneFrame } from '@/render/lane'
import { paintRing, type CircleBins, type RingInk, type RingPaint } from '@/render/circleRings'
import { paintLane, type LinesGeometry } from '@/render/lines'
import { drawTrack, outlinesProfile, type PixelProfile, type TrackPaint } from '@/render/tracks'
import type { CircleGeometry } from '@/render/circle'

const COLOUR = '#d55e00'
const INK = '#222222'

/** A context that records every stroke, with the style and width it was made in. */
function inked(): { ctx: CanvasRenderingContext2D; strokes: Array<{ style: string; width: number }> } {
  const strokes: Array<{ style: string; width: number }> = []
  const state: Record<string, unknown> = { fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, lineJoin: '' }
  const ctx = new Proxy(state, {
    get: (target, key: string) => {
      if (key in target) return target[key]
      if (key === 'stroke') return () => strokes.push({ style: String(target.strokeStyle), width: Number(target.lineWidth) })
      return () => {}
    },
    set: (target, key: string, value) => {
      target[key] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, strokes }
}

describe('outlinesProfile', () => {
  it('edges a filled area and the tops of bars, and never a line', () => {
    expect(outlinesProfile('area', true)).toBe(true)
    expect(outlinesProfile('bar', true)).toBe(true)
    // Bars are the mark itself: filled whatever `fills` says, and edged.
    expect(outlinesProfile('bar', false)).toBe(true)
    expect(outlinesProfile('line', true)).toBe(false)
    expect(outlinesProfile('line', false)).toBe(false)
    // An area with no fill is a line by another name.
    expect(outlinesProfile('area', false)).toBe(false)
    // Nothing to edge: a colour per pixel, a dot per value.
    expect(outlinesProfile('heatmap', true)).toBe(false)
    expect(outlinesProfile('points', true)).toBe(false)
  })
})

describe('a lane (drawTrack)', () => {
  const frame: LaneFrame = {
    orientation: 'bottom',
    toPixel: (unit) => unit,
    toUnit: (pixel) => pixel,
    domain: [0, 6],
    alongFrom: 0,
    alongTo: 6,
    acrossFrom: 0,
    thickness: 40,
  }
  const profile: PixelProfile = {
    from: 0,
    mean: Float32Array.from([1, 4, 2, 8, 3, 5]),
    low: Float32Array.from([1, 4, 2, 8, 3, 5]),
    high: Float32Array.from([1, 4, 2, 8, 3, 5]),
    envelope: false,
    variant: null,
    extent: null,
  }
  const paint = (mode: TrackMode, over: Partial<TrackPaint> = {}): TrackPaint => ({
    colour: COLOUR,
    mode,
    limits: { min: 0, max: 10 },
    guideColour: INK,
    haloColour: '#fff',
    font: '10px sans-serif',
    opacity: 1,
    fills: true,
    outline: true,
    flip: false,
    baseline: false,
    ...over,
  })
  /**
   * The strokes of the track's own line, without the zero rule — the half-pixel
   * rule in the ink every lane draws at zero, whatever the preferences say.
   */
  const lineStrokes = (mode: TrackMode, over: Partial<TrackPaint> = {}): Array<{ style: string; width: number }> => {
    const { ctx, strokes } = inked()
    drawTrack(ctx, frame, profile, paint(mode, over))
    return strokes.filter((stroke) => stroke.width !== 0.5)
  }

  it('draws a line track in its own colour with the outline on', () => {
    expect(lineStrokes('line')).toEqual([{ style: COLOUR, width: 1.25 }])
  })

  it('draws it the same with the outline off', () => {
    expect(lineStrokes('line', { outline: false })).toEqual([{ style: COLOUR, width: 1.25 }])
  })

  it('edges a filled area in the plot’s ink, a hairline', () => {
    expect(lineStrokes('area')).toEqual([{ style: INK, width: 0.75 }])
  })

  it('leaves an unfilled area’s line in its own colour', () => {
    expect(lineStrokes('area', { fills: false })).toEqual([{ style: COLOUR, width: 1 }])
  })

  it('still edges bars', () => {
    expect(lineStrokes('bar').map((stroke) => stroke.style)).toEqual([INK])
  })
})

/** One section, ten bins of ten units each, on the top line, and on the circle. */
const bins: CircleBins = {
  count: 10,
  unit: new Int32Array(10),
  from: Float64Array.from({ length: 10 }, (_, i) => i * 10),
  to: Float64Array.from({ length: 10 }, (_, i) => (i + 1) * 10),
  a0: Float64Array.from({ length: 10 }, (_, i) => i * 10),
  a1: Float64Array.from({ length: 10 }, (_, i) => (i + 1) * 10),
  first: Int32Array.from([0, 10]),
}

function ring(mode: TrackMode): RingPaint {
  return {
    id: 'r',
    label: 'r',
    colour: COLOUR,
    opacity: 1,
    content: {
      kind: 'values',
      values: { kind: 'quantitative', values: Float32Array.from([1, 2, 3, 2, 1, 1, 2, 3, 2, 1]), extent: { min: 1, max: 3 } },
      limits: { min: 0, max: 3 },
      mode,
      colormap: 'default',
      flip: false,
    },
  }
}

const ink = (over: Partial<RingInk> = {}): RingInk => ({ guide: INK, fills: true, outline: true, baseline: false, ...over })

describe('the lines view (paintLane)', () => {
  const geometry = {
    arcs: Float64Array.from([0, 100]),
    side: Uint8Array.from([0]),
    members: [Int32Array.from([0]), new Int32Array(0)],
  } as unknown as LinesGeometry
  const strokes = (mode: TrackMode, over: Partial<RingInk> = {}): Array<{ style: string; width: number }> => {
    const { ctx, strokes: out } = inked()
    paintLane(ctx, ring(mode), { y0: 0, y1: 40 }, 0, geometry, bins, null, ink(over))
    return out
  }

  it('keeps a line in its own colour with the outline on', () => {
    expect(strokes('line')).toEqual([{ style: COLOUR, width: 1.25 }])
  })

  it('edges a filled area and leaves an unfilled one its colour', () => {
    expect(strokes('area')).toEqual([{ style: INK, width: 0.75 }])
    expect(strokes('area', { fills: false })).toEqual([{ style: COLOUR, width: 1 }])
  })
})

describe('a ring (paintRing)', () => {
  const geometry = {
    cx: 200,
    cy: 200,
    arcs: Float64Array.from([0, 1]),
  } as unknown as CircleGeometry
  const band = { inner: 50, outer: 80 }
  const strokes = (mode: TrackMode, over: Partial<RingInk> = {}): Array<{ style: string; width: number }> => {
    const { ctx, strokes: out } = inked()
    paintRing(ctx, ring(mode), band, geometry, bins, null, ink(over))
    return out
  }

  it('keeps a line ring in its own colour with the outline on', () => {
    expect(strokes('line')).toEqual([{ style: COLOUR, width: 1.25 }])
  })

  it('edges a filled area ring and leaves an unfilled one its colour', () => {
    expect(strokes('area')).toEqual([{ style: INK, width: 0.75 }])
    expect(strokes('area', { fills: false })).toEqual([{ style: COLOUR, width: 1 }])
  })
})
