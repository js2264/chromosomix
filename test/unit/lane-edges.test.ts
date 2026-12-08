/**
 * Four edges, one geometry.
 *
 * A lane can be drawn above the map, below it, or down either side, and the
 * whole of what makes that cheap is that nothing outside `render/lane.ts` knows
 * which of *along* and *across* is x, which way each of them points, or where a
 * value of zero sits. Two things follow, and both fail silently if they are
 * wrong: `across` always runs **outward, away from the map**, so "the far
 * edge" is `thickness` on every edge; and an unflipped lane grows in the
 * conventional direction for its axis — up the page, or right across it — which
 * is towards the matrix on two edges and away from it on the other two. The
 * border a lane is resized by is the one fact about the page rather than the
 * map: its lower edge, or its right edge down a side, wherever it stands.
 *
 * Asserted as arithmetic rather than looked at on screen, because the failure
 * mode of a mirrored coordinate is a picture that looks plausible and is upside
 * down (spec §8.4).
 */

import { describe, expect, it } from 'vitest'

import { LANE_EDGES, type LaneEdge } from '../../src/annotations/types'
import {
  BORDER_PILL_ACROSS,
  BORDER_PILL_ALONG,
  BORDER_RULE,
  GRIP_GAP,
  acrossToCanvas,
  borderAcross,
  borderIsFar,
  borderPillAlong,
  borderRuleAt,
  canvasToAcross,
  drawBorderPill,
  drawnFlip,
  gripBox,
  gripFrom,
  laneGrowsInward,
  laneIsHorizontal,
  laneOutward,
  laneRect,
  laneStartsFlipped,
  stackEdges,
  turnedStack,
  valueAcross,
  type LaneFrame,
} from '../../src/render/lane'
import { ceilingFactor } from '../../src/render/tracks'

/**
 * A lane on one edge, `thickness` across, with its near-the-map edge at
 * `acrossFrom` and data running from 40 to 400 along.
 */
function frameOf(orientation: LaneEdge, thickness = 40, acrossFrom = 100): LaneFrame {
  return {
    orientation,
    toPixel: (unit) => unit,
    toUnit: (pixel) => pixel,
    domain: [40, 400],
    alongFrom: 40,
    alongTo: 400,
    acrossFrom,
    thickness,
  }
}

describe('which axis an edge runs along', () => {
  it('puts the genomic axis across the page above and below the map', () => {
    expect(laneIsHorizontal('top')).toBe(true)
    expect(laneIsHorizontal('bottom')).toBe(true)
    expect(laneIsHorizontal('left')).toBe(false)
    expect(laneIsHorizontal('right')).toBe(false)
  })

  // The handle hangs immediately before the lane's *name*, which is a fact about
  // the reading direction and therefore about the axis — not about the side. A
  // lane above the map and one below it read the same way round.
  it('hangs the handle off the same end for both edges of an axis', () => {
    const before = 40 - GRIP_GAP
    expect(gripFrom(frameOf('top'))).toBe(gripFrom(frameOf('bottom')))
    expect(gripFrom(frameOf('bottom'))).toBeLessThan(before)
    expect(gripFrom(frameOf('left'))).toBe(gripFrom(frameOf('right')))
    expect(gripFrom(frameOf('right'))).toBe(400 + GRIP_GAP)
  })
})

/**
 * The convention the rest of the application is written against: `across` counts
 * from the map outward. Below and beside the map that is the canvas direction;
 * above it and to its left it is the canvas direction reversed, and every hit
 * test, clip and label depends on the two being told apart exactly here.
 */
describe('across, measured outward from the map', () => {
  it('runs with the canvas below and beside the map, and against it above and left', () => {
    expect(laneOutward('bottom')).toBe(1)
    expect(laneOutward('right')).toBe(1)
    expect(laneOutward('top')).toBe(-1)
    expect(laneOutward('left')).toBe(-1)
  })

  it('puts the lane’s far edge at `thickness` on every edge', () => {
    for (const edge of LANE_EDGES) {
      const frame = frameOf(edge)
      // Whatever the canvas direction, zero is against the map and `thickness`
      // is the edge away from it.
      // `toBeCloseTo` rather than `toBe`, only because `-1 * 0` is `-0` and
      // `Object.is` tells the two zeroes apart. Nothing else does.
      expect(canvasToAcross(frame, acrossToCanvas(frame, 0))).toBeCloseTo(0)
      expect(canvasToAcross(frame, acrossToCanvas(frame, frame.thickness))).toBe(frame.thickness)
    }
  })

  it('mirrors the canvas coordinate above the map and to its left', () => {
    expect(acrossToCanvas(frameOf('bottom'), 10)).toBe(110)
    expect(acrossToCanvas(frameOf('right'), 10)).toBe(110)
    expect(acrossToCanvas(frameOf('top'), 10)).toBe(90)
    expect(acrossToCanvas(frameOf('left'), 10)).toBe(90)
  })

  // A rectangle is always its low corner and a positive span, so the mirrored
  // edges cannot be allowed to hand back a negative width.
  it('gives a rectangle its low corner and a positive span on every edge', () => {
    for (const edge of LANE_EDGES) {
      const [x, y, width, height] = laneRect(frameOf(edge), 100, 200, 0, 40)
      expect(width).toBeGreaterThan(0)
      expect(height).toBeGreaterThan(0)
      if (laneIsHorizontal(edge)) {
        expect([x, width]).toEqual([100, 100])
        expect([y, height]).toEqual(edge === 'bottom' ? [100, 40] : [60, 40])
      } else {
        expect([y, height]).toEqual([100, 100])
        expect([x, width]).toEqual(edge === 'right' ? [100, 40] : [60, 40])
      }
    }
  })

  it('keeps the handle inside the canvas its stack occupies', () => {
    // The handle hangs outside the lane *along* the axis and inside it *across*,
    // so on a mirrored edge its box must still land on the drawn strip.
    for (const edge of LANE_EDGES) {
      const frame = frameOf(edge, 40, laneOutward(edge) > 0 ? 0 : 40)
      const [x, y, width, height] = gripBox(frame, 8)
      const low = laneIsHorizontal(edge) ? y : x
      const span = laneIsHorizontal(edge) ? height : width
      expect(low).toBeGreaterThanOrEqual(0)
      expect(low + span).toBeLessThanOrEqual(40)
    }
  })
})

/**
 * Which way a lane grows, which is the one thing about the four edges that is
 * not a coordinate: unflipped, a horizontal lane's values grow up the page and a
 * vertical one's grow right across it — the conventional orientation of each
 * axis — and the side of the map decides whether that points at the matrix.
 */
describe('which way an unflipped lane grows', () => {
  it('grows towards the map from below it and from its left', () => {
    expect(laneGrowsInward('bottom')).toBe(true)
    expect(laneGrowsInward('left')).toBe(true)
    expect(laneGrowsInward('top')).toBe(false)
    expect(laneGrowsInward('right')).toBe(false)
  })

  /**
   * …and which way a lane *starts*, which is a policy on top of that geometry
   * and is two rules rather than one.
   *
   * A horizontal lane keeps the conventional reading of a track under a ruler —
   * up from a floor — above the map and below it alike, because that convention
   * is universal and beats the picture's own symmetry. A vertical lane is a
   * horizontal one mirrored in the diagonal: the left stack is the top one
   * turned over it, growing away from the map, and the right stack the bottom
   * one, growing towards it — both leftward, so both edges beside the map turn.
   */
  it('starts a lane turned round on the two edges beside the map, and not above or below it', () => {
    expect(laneStartsFlipped('right')).toBe(true)
    expect(laneStartsFlipped('left')).toBe(true)
    expect(laneStartsFlipped('top')).toBe(false)
    expect(laneStartsFlipped('bottom')).toBe(false)
  })

  it('starts every horizontal lane growing up the page', () => {
    for (const edge of ['top', 'bottom'] as const) {
      const frame = frameOf(edge)
      const flip = laneStartsFlipped(edge)
      const full = acrossToCanvas(frame, valueAcross(frame, flip ? 0 : 1))
      const floor = acrossToCanvas(frame, valueAcross(frame, flip ? 1 : 0))
      expect(full).toBeLessThan(floor)
    }
  })

  it('starts every vertical lane growing leftward: away from the map on its left, towards it on its right', () => {
    for (const edge of ['left', 'right'] as const) {
      const frame = frameOf(edge)
      const flip = laneStartsFlipped(edge)
      // Canvas x, not lane across: the claim is about the picture.
      const full = acrossToCanvas(frame, valueAcross(frame, flip ? 0 : 1))
      const floor = acrossToCanvas(frame, valueAcross(frame, flip ? 1 : 0))
      expect(full).toBeLessThan(floor)
    }
    // …which on the left is *away* from the map: `across` runs outward by
    // construction, so away is `across` increasing.
    const left = frameOf('left')
    expect(valueAcross(left, 0)).toBeGreaterThan(valueAcross(left, 1))
  })

  it('draws a full value up the page on both horizontal edges', () => {
    // Canvas y, not lane across: the claim is about the picture. A value of one
    // is higher up the page than a value of zero, above the map and below it.
    for (const edge of ['top', 'bottom'] as const) {
      const frame = frameOf(edge)
      const full = acrossToCanvas(frame, valueAcross(frame, 1))
      const floor = acrossToCanvas(frame, valueAcross(frame, 0))
      expect(full).toBeLessThan(floor)
    }
  })

  it('draws a full value to the right on both vertical edges', () => {
    for (const edge of ['left', 'right'] as const) {
      const frame = frameOf(edge)
      const full = acrossToCanvas(frame, valueAcross(frame, 1))
      const floor = acrossToCanvas(frame, valueAcross(frame, 0))
      expect(full).toBeGreaterThan(floor)
    }
  })

  // The baseline is the edge of the strip a track fills from, and it has to be
  // one of the two ends of the lane rather than somewhere in the middle of it.
  it('puts the baseline against one end of the lane on every edge', () => {
    for (const edge of LANE_EDGES) {
      const frame = frameOf(edge)
      expect([0, frame.thickness]).toContain(valueAcross(frame, 0))
      expect([0, frame.thickness]).toContain(valueAcross(frame, 1))
      expect(valueAcross(frame, 0)).not.toBe(valueAcross(frame, 1))
    }
  })
})

/**
 * The rule that marks the border a resize drag grabs.
 *
 * It is drawn a pixel outside the lane, in the gap before the next one — and the
 * lane at the end of a stack has no gap, because its border *is* the canvas's own
 * edge.
 * A rule centred past that edge is drawn entirely outside the canvas: invisible,
 * while the drag it announces goes on working perfectly. That is the worst of
 * both, because a reader finds the gesture by accident or not at all, and it is
 * the kind of thing that fails silently in exactly one of a stack's lanes.
 */
/**
 * A turned map has a stack above the band and one below it, and every lane falls
 * into one of them (§17.4): above from the square's top and left, below from its
 * bottom and right. Drawn with its own flip there, a lane from beside the map —
 * turned on arrival to grow away from it on that side, where a computed track
 * opens — hung downwards from its ceiling among lanes that rose from their
 * floors. Every lane grows up the page instead, as a track over a genomic axis
 * does: towards the band under it, and away from it over it.
 */
describe('a lane under a turned map', () => {
  it('grows up the page whatever it is stored as', () => {
    for (const flip of [false, true]) {
      // Unflipped is up the page on both horizontal edges: towards the band
      // below it, away from it above.
      expect(laneGrowsInward('bottom') !== drawnFlip({ flip }, true)).toBe(true)
      expect(laneGrowsInward('top') !== drawnFlip({ flip }, true)).toBe(false)
    }
  })

  it('grows up the page from every edge it was put on, and as it was beside the square map', () => {
    for (const edge of LANE_EDGES) {
      const stored = laneStartsFlipped(edge)
      expect(drawnFlip({ flip: stored }, true)).toBe(laneStartsFlipped(turnedStack(edge)))
      // Back on the square map the lane is drawn as it is stored: the turn
      // edited nothing.
      expect(drawnFlip({ flip: stored }, false)).toBe(stored)
    }
    // On the left of a square map a lane grows away from it, as the top's does.
    expect(laneGrowsInward('left') !== drawnFlip({ flip: laneStartsFlipped('left') }, false)).toBe(false)
  })

  it('stands in the stack above the band from the square’s top or left, and below it from its bottom or right', () => {
    expect(LANE_EDGES.map((edge) => [edge, turnedStack(edge)])).toEqual([
      ['top', 'top'],
      ['right', 'bottom'],
      ['bottom', 'bottom'],
      ['left', 'top'],
    ])
    expect(stackEdges('top', true)).toEqual(['top', 'left'])
    expect(stackEdges('bottom', true)).toEqual(['bottom', 'right'])
    // Beside the band there is no stack: up its side is a distance.
    expect(stackEdges('left', true)).toEqual([])
    expect(stackEdges('right', true)).toEqual([])
    // Square, every stack draws its own edge and no other.
    for (const edge of LANE_EDGES) expect(stackEdges(edge, false)).toEqual([edge])
    // The two answers agree: each edge of the square is drawn by exactly the
    // turned stack it is said to fall into.
    for (const edge of LANE_EDGES) {
      const drawing = LANE_EDGES.filter((stack) => stackEdges(stack, true).includes(edge))
      expect(drawing).toEqual([turnedStack(edge)])
    }
  })

  it('keeps the flip of a lane drawn as a heatmap, which reverses its colours rather than its direction', () => {
    expect(drawnFlip({ flip: true, mode: 'heatmap' }, true)).toBe(true)
    expect(drawnFlip({ flip: false, mode: 'heatmap' }, true)).toBe(false)
    expect(drawnFlip({ flip: true, mode: 'area' }, true)).toBe(false)
  })
})

/**
 * The border a resize drag grabs: a lane's lower edge, or its right edge down a
 * side of the map, on all four edges (§8.8) — so that a track is made taller one
 * way wherever it stands, and the border goes with the hand. Above the map and
 * left of it that is the edge *against* the map: the stacks there hang from the
 * top of the panel and start at its left, and grow down and right as every
 * stack does, so a border on their far side stayed put under a hand dragging
 * it up or left while the lane grew the other way.
 */
describe('the border a lane is resized by', () => {
  it('is the edge away from the map below it and right of it, and the edge against it above and left', () => {
    expect(borderIsFar('bottom')).toBe(true)
    expect(borderIsFar('right')).toBe(true)
    expect(borderIsFar('top')).toBe(false)
    expect(borderIsFar('left')).toBe(false)
    expect(borderAcross('bottom', 40)).toBe(40)
    expect(borderAcross('top', 40)).toBe(0)
  })

  it('is the lane’s lower edge, or its right one, in the canvas on every edge', () => {
    for (const edge of LANE_EDGES) {
      const frame = frameOf(edge)
      const ends = [acrossToCanvas(frame, 0), acrossToCanvas(frame, frame.thickness)]
      // The larger canvas coordinate: down the page, or right across it.
      expect(acrossToCanvas(frame, borderAcross(edge, frame.thickness))).toBe(Math.max(...ends))
    }
  })
})

describe('the rule on a lane’s resize border', () => {
  const total = 200

  it('sits in the gap past the border, under it or right of it, on every edge', () => {
    expect(borderRuleAt(90, total)).toBe(91)
    expect(borderRuleAt(110, total)).toBe(111)
  })

  it('stays inside the canvas where the border is the canvas’s own edge', () => {
    // The last lane's lower edge under the map, and the first one's above it.
    expect(borderRuleAt(total, total)).toBe(total - BORDER_RULE / 2)
  })

  // The property the cases above are examples of, and the one that actually
  // matters: wherever the border is, the whole stroke lands on the canvas.
  it('never draws a stroke outside the canvas, at any border', () => {
    for (let border = 0; border <= total; border += 1) {
      const at = borderRuleAt(border, total)
      expect(at - BORDER_RULE / 2).toBeGreaterThanOrEqual(0)
      expect(at + BORDER_RULE / 2).toBeLessThanOrEqual(total)
    }
  })
})

/**
 * The pill on the resize border of the lane under the pointer: where along the
 * lane it is centred, where across, and the box it fills on each edge.
 */
describe('the pill on a lane’s resize border', () => {
  it('starts at the lane’s edge, as the rule does, and stays inside the canvas', () => {
    // Out into the gap from the same edge the rule starts at, a pixel further.
    expect(borderRuleAt(90, 200, BORDER_PILL_ACROSS)).toBe(90 + BORDER_PILL_ACROSS / 2)
    for (let border = 0; border <= 200; border += 1) {
      const at = borderRuleAt(border, 200, BORDER_PILL_ACROSS)
      expect(at - BORDER_PILL_ACROSS / 2).toBeGreaterThanOrEqual(0)
      expect(at + BORDER_PILL_ACROSS / 2).toBeLessThanOrEqual(200)
    }
  })

  it('is centred under the pointer along the lane', () => {
    const frame = frameOf('bottom')
    expect(borderPillAlong(frame, 120)).toBe(120)
    expect(borderPillAlong(frame, 333)).toBe(333)
  })

  it('never hangs off either end of the data, however far the pointer is past it', () => {
    // The handle's margin before the lane is where a pointer on the lane's
    // handle is, and the pill stops at the data rather than following it there.
    for (const edge of LANE_EDGES) {
      const frame = frameOf(edge)
      for (const pointer of [-50, 0, 40, 45, 395, 400, 900]) {
        const along = borderPillAlong(frame, pointer)
        expect(along - BORDER_PILL_ALONG / 2).toBeGreaterThanOrEqual(frame.alongFrom)
        expect(along + BORDER_PILL_ALONG / 2).toBeLessThanOrEqual(frame.alongTo)
      }
    }
  })

  it('sits in the middle of a lane too short to hold it', () => {
    const frame = { ...frameOf('bottom'), alongFrom: 100, alongTo: 110 }
    expect(borderPillAlong(frame, 0)).toBe(105)
    expect(borderPillAlong(frame, 500)).toBe(105)
  })

  it('lies along the lane on every edge: long along it, thin across it', () => {
    for (const edge of LANE_EDGES) {
      const boxes: number[][] = []
      const ctx = {
        save() {},
        restore() {},
        beginPath() {},
        fill() {},
        globalAlpha: 1,
        fillStyle: '',
        roundRect: (x: number, y: number, w: number, h: number) => boxes.push([x, y, w, h]),
      } as unknown as CanvasRenderingContext2D
      drawBorderPill(ctx, frameOf(edge), 200, 141.5, '#000', 1)
      const [x, y, w, h] = boxes[0]
      if (laneIsHorizontal(edge)) {
        expect([x, y, w, h]).toEqual([200 - BORDER_PILL_ALONG / 2, 140, BORDER_PILL_ALONG, BORDER_PILL_ACROSS])
      } else {
        expect([x, y, w, h]).toEqual([140, 200 - BORDER_PILL_ALONG / 2, BORDER_PILL_ACROSS, BORDER_PILL_ALONG])
      }
    }
  })
})

/**
 * The ceiling drag, which is direct manipulation in the one sense that survives
 * four edges and the flip: dragging **towards the signal's own growing
 * direction** makes the signal taller, which is the ceiling coming down.
 *
 * Which screen direction that is cannot be written down — it is `valueAcross`'s
 * answer, and it is opposite on the two ends of each axis and reversed again by
 * `flip`. So the property is asserted rather than the number, on every edge and
 * both ways round: eight cases, one rule.
 */
describe('a drag on a lane’s ceiling', () => {
  /** The lane-local across a value of one is drawn at, which is where to drag. */
  const towardsFull = (frame: LaneFrame, flip: boolean): number =>
    valueAcross(frame, flip ? 0 : 1)

  it('lowers the ceiling when the drag goes the way the signal grows', () => {
    for (const edge of LANE_EDGES) {
      for (const flip of [false, true]) {
        const frame = frameOf(edge)
        const middle = frame.thickness / 2
        const factor = ceilingFactor(frame, middle, towardsFull(frame, flip), flip)
        expect(factor).toBeLessThan(1)
      }
    }
  })

  it('raises it when the drag goes the other way', () => {
    for (const edge of LANE_EDGES) {
      for (const flip of [false, true]) {
        const frame = frameOf(edge)
        const middle = frame.thickness / 2
        const away = frame.thickness - towardsFull(frame, flip)
        expect(ceilingFactor(frame, middle, away, flip)).toBeGreaterThan(1)
      }
    }
  })

  // The gesture composes: the same travel back is the same factor inverted, so
  // a drag out and back leaves the axis where it started.
  it('is its own inverse over the same travel', () => {
    for (const edge of LANE_EDGES) {
      const frame = frameOf(edge)
      const out = ceilingFactor(frame, 10, 30, false)
      const back = ceilingFactor(frame, 30, 10, false)
      expect(out * back).toBeCloseTo(1, 10)
    }
  })
})
