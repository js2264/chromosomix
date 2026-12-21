/**
 * The label block every lane carries, and the boxes it hands back.
 *
 * The drawing is not what is asserted here — a canvas is a picture and a picture
 * is not a unit test. What *is* asserted is the arithmetic that makes the block
 * pointable: where each end of the range was measured to, where the autoscale
 * mark goes, which end of the lane the caption belongs at, and when a lane is
 * too short to hold a click target clear of its own resize border. Every one of
 * those is a number, and a number can be wrong silently (spec §8.4).
 *
 * The context is a stub with a ruler in it: one width per character, so a box's
 * expected size is arithmetic rather than a font's opinion.
 */

import { describe, expect, it } from 'vitest'

import { NAME_CUT, drawLaneLabel, fitName, labelEndFor, labelReach, type LaneLabelStyle } from '@/render/laneLabel'
import type { LaneFrame } from '@/render/lane'
import type { LaneEdge } from '@/annotations/types'

/** Every glyph this ruler knows is this wide. */
const CHAR = 6

/**
 * Enough of a 2D context to be measured into.
 *
 * Only the members the label block touches, and `measureText` is the one that
 * matters: the boxes come back from the same measurement that placed the text,
 * so a ruler that answers deterministically is what makes the boxes assertable.
 */
function stubContext(): CanvasRenderingContext2D {
  const noop = (): void => {}
  return {
    save: noop,
    restore: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: noop,
    strokeText: noop,
    translate: noop,
    rotate: noop,
    measureText: (text: string) => ({ width: text.length * CHAR }) as TextMetrics,
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'round',
    textAlign: 'left',
    textBaseline: 'middle',
  } as unknown as CanvasRenderingContext2D
}

const STYLE: LaneLabelStyle = {
  nameFont: '10px sans-serif',
  rangeFont: '10px sans-serif',
  progressWidth: 40,
  progressThickness: 2,
  swatch: 9,
  nameTop: 8,
  nameLine: 11,
  detailDrop: 11,
  inset: 4,
  hitHeight: 12,
  autoSlot: 13,
  grip: 4,
}

/** A lane on any edge, `thickness` across, with data from 40 to 400. */
function frameOf(orientation: LaneEdge, thickness: number): LaneFrame {
  return {
    orientation,
    toPixel: (unit) => unit,
    toUnit: (pixel) => pixel,
    domain: [40, 400],
    alongFrom: 40,
    alongTo: 400,
    acrossFrom: 100,
    thickness,
  }
}

const PALETTE = { text: '#111', halo: '#fff' }

function label(
  frame: LaneFrame,
  overrides: Partial<Parameters<typeof drawLaneLabel>[2]> = {},
): ReturnType<typeof drawLaneLabel> {
  return drawLaneLabel(stubContext(), frame, {
    names: [{ id: 'a', text: 'cov', colour: '#f00' }],
    detail: { kind: 'limits', min: 0, max: 100 },
    labelAt: 'near',
    column: null,
    style: STYLE,
    palette: PALETTE,
    ...overrides,
  })
}

describe('the boxes a lane label hands back', () => {
  // The whole reason the block returns anything: a range that is only drawn is
  // a range a reader cannot put a caret in, which is what the two numbers beside
  // a map were before this existed.
  it('measures each end of the range into its own box', () => {
    const boxes = label(frameOf('bottom', 60))
    expect(boxes.limits.map((limit) => limit.part)).toEqual(['min', 'max'])
    expect(boxes.limits[0].value).toBe('0')
    expect(boxes.limits[1].value).toBe('100')
    // Widths are the ruler's: one character, then three.
    expect(boxes.limits[0].box[2]).toBe(1 * CHAR)
    expect(boxes.limits[1].box[2]).toBe(3 * CHAR)
    // …and `max` sits past `min` and the dash between them.
    expect(boxes.limits[1].box[0]).toBeGreaterThan(boxes.limits[0].box[0] + boxes.limits[0].box[2])
  })

  // The two edges are one implementation, so the right-hand stack's quarter turn
  // has to fall out of the geometry rather than out of a second code path.
  it('turns the boxes a quarter turn on a right-hand lane', () => {
    const bottom = label(frameOf('bottom', 60)).limits[1].box
    const right = label(frameOf('right', 60)).limits[1].box
    // Below the map a box is as wide as its text and as tall as the hit height;
    // beside it the two swap, because the text reads up the lane.
    expect(bottom[2]).toBe(3 * CHAR)
    expect(bottom[3]).toBe(STYLE.hitHeight)
    expect(right[2]).toBe(STYLE.hitHeight)
    expect(right[3]).toBe(3 * CHAR)
    // And it advances the other way: `max` starts at a smaller `along` than the
    // run before it, because a right-hand lane reads upward.
    const run = label(frameOf('right', 60)).limits
    expect(run[1].box[1]).toBeLessThan(run[0].box[1])
  })

  it('puts the autoscale mark just past the number it resets', () => {
    const boxes = label(frameOf('bottom', 60))
    const last = boxes.limits[1].box
    expect(boxes.auto).not.toBeNull()
    expect(boxes.auto?.x).toBeGreaterThan(last[0] + last[2])
  })

  // A lane too short to hold both keeps the *gesture* and gives up the caret:
  // the canvas draws the resize rule there, promising a drag, and a press that
  // opened a text box instead would be worse than either.
  it('gives up the click targets rather than overlap the resize border', () => {
    expect(label(frameOf('bottom', 60)).limits).toHaveLength(2)
    expect(label(frameOf('bottom', 14)).limits).toHaveLength(0)
    // Still drawn, though — only the boxes are withheld.
    expect(label(frameOf('bottom', 14)).nameAcross).toBe(STYLE.nameTop)
  })

  it('reports one chip per name, before the name it belongs to', () => {
    const boxes = label(frameOf('bottom', 60), {
      names: [
        { id: 'a', text: 'fwd', colour: '#f00' },
        { id: 'b', text: 'rev', colour: '#00f' },
      ],
    })
    expect(boxes.swatches.map((swatch) => swatch.id)).toEqual(['a', 'b'])
    expect(boxes.swatches[0].box[2]).toBe(STYLE.swatch)
    expect(boxes.swatches[1].box[0]).toBeGreaterThan(boxes.swatches[0].box[0])
  })

  // A phrase is not a pair, and only a pair is editable: "412 in view" under a
  // gene model is a fact, not an axis.
  it('offers no boxes for a lane whose detail is a phrase', () => {
    const boxes = label(frameOf('bottom', 60), { detail: { kind: 'text', text: '412 in view' } })
    expect(boxes.limits).toEqual([])
    expect(boxes.auto).toBeNull()
  })
})

/**
 * The name is the other thing on a lane a reader changes, so it is measured and
 * reported exactly as the range is. Everything asserted here is the arithmetic
 * that decides where the caret lands when the name is clicked.
 */
describe('the name boxes a lane label hands back', () => {
  it('measures the name into a box that starts past its colour chip', () => {
    const boxes = label(frameOf('bottom', 60))
    expect(boxes.names).toHaveLength(1)
    expect(boxes.names[0].id).toBe('a')
    expect(boxes.names[0].text).toBe('cov')
    // The ruler's: three characters. `swatchRoom` is the chip plus five.
    expect(boxes.names[0].box[2]).toBe(3 * CHAR)
    expect(boxes.names[0].box[3]).toBe(STYLE.hitHeight)
    expect(boxes.names[0].box[0]).toBe(40 + STYLE.inset + STYLE.swatch + 5)
    expect(boxes.names[0].box[1]).toBe(100 + STYLE.nameTop - STYLE.hitHeight / 2)
  })

  // A caret sized by a second opinion about the font is a caret that moves the
  // text it opens over, which is the one thing the whole arrangement prevents.
  it('carries the font the name was measured in', () => {
    expect(label(frameOf('bottom', 60)).names[0].font).toBe(STYLE.nameFont)
  })

  // An overlaid lane is several tracks under one axis, so the range belongs to
  // the lane and the names belong to the tracks. One box each is what keeps a
  // rename on the one that was pointed at.
  it('reports one box per name in an overlaid lane', () => {
    const boxes = label(frameOf('bottom', 60), {
      names: [
        { id: 'a', text: 'fwd', colour: '#f00' },
        { id: 'b', text: 'rev', colour: '#00f' },
      ],
    })
    expect(boxes.names.map((name) => name.id)).toEqual(['a', 'b'])
    // The second starts past the first, its gap, and its own chip.
    expect(boxes.names[1].box[0]).toBe(
      boxes.names[0].box[0] + boxes.names[0].box[2] + 12 + STYLE.swatch + 5,
    )
  })

  // The quarter turn falls out of `laneRect`, as it does for the limits — and
  // `along` is what stays in reading order on both edges, which is the reason it
  // is reported at all: an input's width is a width whichever way the lane runs.
  it('turns a quarter turn on a right-hand lane, but keeps its reading length', () => {
    const bottom = label(frameOf('bottom', 60)).names[0]
    const right = label(frameOf('right', 60)).names[0]
    expect(bottom.box[2]).toBe(3 * CHAR)
    expect(bottom.box[3]).toBe(STYLE.hitHeight)
    expect(right.box[2]).toBe(STYLE.hitHeight)
    expect(right.box[3]).toBe(3 * CHAR)
    expect(bottom.along).toBe(3 * CHAR)
    expect(right.along).toBe(3 * CHAR)
  })

  // The twin of the limits' rule, and the same trade: a lane too short to hold a
  // click target clear of its resize border keeps the drag and gives up the
  // caret. The name is still drawn.
  it('gives up the caret rather than overlap the resize border', () => {
    expect(label(frameOf('bottom', 60)).names).toHaveLength(1)
    expect(label(frameOf('bottom', 10)).names).toHaveLength(0)
  })
})

describe('which end of a lane the caption belongs at', () => {
  // The rule is one rule — the end farthest from the baseline — and the four
  // answers it gives are not two pairs: a bottom lane's zero is at its floor
  // while a right-hand lane's is at the edge nearest the map, so the flip
  // reverses each of them independently.
  it('follows the baseline on both edges', () => {
    const bottom = frameOf('bottom', 60)
    const right = frameOf('right', 60)
    const limits = { min: 0, max: 100 }
    expect(labelEndFor(bottom, limits, false)).toBe('near')
    expect(labelEndFor(bottom, limits, true)).toBe('far')
    expect(labelEndFor(right, limits, false)).toBe('far')
    expect(labelEndFor(right, limits, true)).toBe('near')
  })

  // A signed track's baseline is inside the lane rather than at an edge, so the
  // caption goes to whichever half of it the zero line is not in.
  it('reads a signed track from where its zero actually falls', () => {
    const frame = frameOf('bottom', 60)
    // Mostly negative: zero sits near the top, so the caption goes to the floor.
    expect(labelEndFor(frame, { min: -100, max: 10 }, false)).toBe('far')
    // Mostly positive: zero sits near the floor, and the caption stays up top.
    expect(labelEndFor(frame, { min: -10, max: 100 }, false)).toBe('near')
  })

  // A flipped track used to lose its caret: the block was measured back by the
  // name's own inset, which is smaller than the resize border plus half a hit
  // box, so the range landed inside the grip and no box was recorded.
  it('keeps the click targets clear of the border at the far end too', () => {
    const boxes = label(frameOf('bottom', 60), { labelAt: 'far' })
    expect(boxes.limits).toHaveLength(2)
    // …and it really is at the other end of the lane.
    expect(boxes.nameAcross).toBeGreaterThan(30)
  })

  // Above the map and left of it the resize border is the lane's edge *against*
  // the map — its lower one, or its right one (§8.8) — which is the end a
  // feature lane writes its name at: set out from it by the grip and half a
  // plate, as the far end is set back from a border there, or a name above the
  // map loses its caret to the drag.
  it('sets a block at the near end out from a border there, above the map and left of it', () => {
    for (const edge of ['top', 'left'] as const) {
      const boxes = label(frameOf(edge, 60))
      expect(boxes.names, edge).toHaveLength(1)
      expect(boxes.limits, edge).toHaveLength(2)
      expect(boxes.nameAcross, edge).toBe(STYLE.grip + STYLE.hitHeight / 2)
    }
    // Below the map and right of it, where the border is the far end, the plain
    // inset it has always had.
    expect(label(frameOf('bottom', 60)).nameAcross).toBe(STYLE.nameTop)
  })

  it('sets a block at the far end back by the plain inset where the border is not there', () => {
    const top = label(frameOf('top', 60), { labelAt: 'far' })
    const bottom = label(frameOf('bottom', 60), { labelAt: 'far' })
    expect(top.limits).toHaveLength(2)
    // Nearer the far edge than under the map, where the grip is kept clear of.
    expect(top.nameAcross).toBeGreaterThan(bottom.nameAcross)
  })

  // …and inside the lane's far edge, past which, in the gap, is the border of
  // the lane outside it: a plate hanging over a thin lane's edge would take that
  // border's slack for a caret. Too thin for both, the lane keeps the gestures.
  it('gives up the caret on a lane above the map too thin to hold it clear of either border', () => {
    expect(label(frameOf('top', 60)).names).toHaveLength(1)
    expect(label(frameOf('top', 12)).names).toHaveLength(0)
    expect(label(frameOf('top', 12)).limits).toHaveLength(0)
    // Still drawn, set out from the border, only the boxes withheld.
    expect(label(frameOf('top', 12)).nameAcross).toBe(STYLE.grip + STYLE.hitHeight / 2)
  })
})

/**
 * A name too long for the column it is in.
 *
 * The column is measured from the names, so this only happens once a reader has
 * *pinned* it — which they do because one long name was making a column three
 * others did not need. Wrapping and cutting are what that press has to buy, or
 * the name simply runs out over the data it belongs to.
 *
 * The ruler is six pixels a character, so every width here is arithmetic.
 */
describe('fitting a name into a column', () => {
  const measure = (text: string): number => text.length * CHAR

  it('leaves a name that fits alone', () => {
    expect(fitName(measure, 'cov', 10 * CHAR, 2)).toEqual(['cov'])
  })

  // At a word, not at the last character that fits: a name split as
  // `Yeast_ChIP_Pol2-vs-` / `input` is one line of name and one of remainder.
  it('breaks at the separator nearest the middle, and drops it', () => {
    expect(fitName(measure, 'Yeast_input', 8 * CHAR, 2)).toEqual(['Yeast', 'input'])
  })

  it('breaks at a camel-case seam when there is no punctuation', () => {
    expect(fitName(measure, 'YeastChIPInput', 8 * CHAR, 2)).toEqual(['YeastCh', 'IPInput'])
  })

  // …but never in preference to one. A separator is where the writer said a part
  // ends; a case change is this module guessing at one.
  it('prefers a separator to a case change nearer the middle', () => {
    expect(fitName(measure, 'Yeast_ChIP_input', 10 * CHAR, 2)).toEqual(['Yeast', 'ChIP_input'])
  })

  // A name with no seam at all still has to become two lines rather than one
  // line and an overflow.
  it('splits between characters when there is nowhere better', () => {
    const lines = fitName(measure, 'AAAAAAAAAAAA', 8 * CHAR, 2)
    expect(lines).toHaveLength(2)
    expect(lines.join('')).toBe('AAAAAAAAAAAA')
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(8 * CHAR)
  })

  // The ends are where the information is: a run of tracks from one experiment
  // share their beginnings, and a truncation from the right leaves eight
  // identical rows.
  it('cuts the middle when even two lines will not hold it', () => {
    const [line] = fitName(measure, 'Yeast_ChIP_Pol2_vs_input_rep1', 6 * CHAR, 1)
    expect(line).toContain(NAME_CUT)
    expect(line.startsWith('Y')).toBe(true)
    expect(line.endsWith('1')).toBe(true)
    expect(measure(line)).toBeLessThanOrEqual(6 * CHAR)
  })

  it('never gives back an empty line', () => {
    for (const line of fitName(measure, 'Yeast_ChIP_input', 2 * CHAR, 2)) {
      expect(line.length).toBeGreaterThan(0)
    }
  })

  // Two lines offered and neither half of any break fitting: the name is cut to
  // what two lines hold and that is broken — never one line of twice the
  // column's width, run out over the lane beside it.
  it('cuts a name too long for two lines to two lines, not to one line twice as wide', () => {
    const name = 'Geuvadis_chrX_GBR_ERR188428.junctions'
    const lines = fitName(measure, name, 18 * CHAR, 2)
    expect(lines).toHaveLength(2)
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(18 * CHAR)
    expect(lines.join('')).toContain(NAME_CUT)
    expect(lines[0].startsWith('Geuvadis')).toBe(true)
    expect(lines[1].endsWith('.junctions')).toBe(true)
  })

  it('never gives back a line wider than the column, however it is asked', () => {
    const name = 'Geuvadis_chrX_GBR_ERR188428.junctions'
    for (const lines of [1, 2, 3]) {
      for (const chars of [3, 5, 8, 12, 18, 30]) {
        for (const line of fitName(measure, name, chars * CHAR, lines)) {
          expect(measure(line)).toBeLessThanOrEqual(chars * CHAR)
        }
      }
    }
  })
})

describe('a long name in a narrow column', () => {
  const column = { start: 40, end: 40 + 14 * CHAR, pad: 8, nameLines: 2 }
  const long = 'Yeast_ChIP_input'
  const wrapped = (thickness: number, nameLines = 2): ReturnType<typeof drawLaneLabel> =>
    label(frameOf('bottom', thickness), {
      names: [{ id: 'a', text: long, colour: '#f00' }],
      column: { ...column, nameLines },
    })

  it('writes it on two lines and reports one box per line', () => {
    const boxes = wrapped(60)
    expect(boxes.names.length).toBe(2)
    // Both boxes belong to the same track, and both carry the *whole* name —
    // a caret over a cut name has to open on the name, not on the cut.
    expect(boxes.names.every((name) => name.id === 'a' && name.text === long)).toBe(true)
    // …on two different lines, one `nameLine` apart.
    expect(boxes.names[1].box[1] - boxes.names[0].box[1]).toBe(STYLE.nameLine)
  })

  // The anti-oscillation rule, and the reason it is asserted rather than
  // commented: `wantGutter` is measured last frame and applied this one, so a
  // wrapped width fed back would shrink the column, un-wrap the name, grow the
  // column, and wrap it again — every frame, for ever.
  it('still reports the width the unwrapped name would want', () => {
    const natural = STYLE.swatch + 5 + long.length * CHAR + column.pad
    expect(wrapped(60).wanted).toBe(natural)
  })

  // A lane dragged short has no room for a second line, so it loses the
  // *layout* rather than the fact: one line, cut in the middle.
  it('falls back to one cut line on a lane too short for two', () => {
    const boxes = wrapped(22)
    expect(boxes.names).toHaveLength(1)
    // Cut to the column, not written whole past its end — where the attribute
    // strip stands (§8.24), then the handle and the data.
    const [x, , width] = boxes.names[0].box
    expect(x + width).toBeLessThanOrEqual(column.end)
    expect(boxes.names[0].along).toBeLessThan(long.length * CHAR)
    // …and the box still carries the whole name, for the caret.
    expect(boxes.names[0].text).toBe(long)
  })

  // The map's lane stacks pass no column at all, and nothing about them moves.
  it('leaves a lane with no column exactly as it was', () => {
    const boxes = label(frameOf('bottom', 60), {
      names: [{ id: 'a', text: long, colour: '#f00' }],
    })
    expect(boxes.names).toHaveLength(1)
    expect(boxes.names[0].along).toBe(long.length * CHAR)
  })
})

/**
 * A thin lane writes the range **beside** the name, and needs the gap that goes
 * with it.
 *
 * The block puts the range under the names where the lane has the height for a
 * second line and on the same line where it has not — a clipped lane loses the
 * layout rather than the fact. What it used to lose as well was the space: the
 * range started exactly where the name ended, so `80 kb` and `-1.46` were read
 * as one mangled word. Rare while every lane was 90 pixels tall; the ordinary
 * case once a stack of heatmaps divides one lane between four tracks (§18.11).
 */
describe('the range beside a name', () => {
  it('starts clear of the name it follows', () => {
    // 20 across: `nameTop + detailDrop + 6` is 25, so there is no second line.
    const thin = label(frameOf('bottom', 20))
    const name = thin.names[0].box
    expect(thin.limits).toHaveLength(2)
    // On the same line, which is what makes the gap matter.
    expect(thin.limits[0].box[1]).toBe(name[1])
    expect(thin.limits[0].box[0]).toBeGreaterThan(name[0] + name[2])
  })

  it('still tucks it under the name where the lane has the room', () => {
    const tall = label(frameOf('bottom', 60))
    expect(tall.limits[0].box[1]).toBeGreaterThan(tall.names[0].box[1])
  })
})

/**
 * How far across a lane its label block reaches — the room the last lane of a
 * stack is given past its far edge, so the canvas and every figure saved from it
 * do not cut its name off (§8.8).
 *
 * The bound is asked before anything is drawn, so what is pinned is that it is
 * never short of what the block then draws: every rectangle (the plate, the
 * chip with its stroke, a progress bar) and every line of text with the plate's
 * half height round it, over thin and thick lanes, both ends, both edges and
 * every kind of detail line.
 */
describe('how far a label block reaches across its lane', () => {
  /** A context that remembers how far across the lane anything was put. */
  function reachOf(frame: LaneFrame, overrides: Partial<Parameters<typeof drawLaneLabel>[2]> = {}): number {
    let reach = 0
    let lineWidth = 1
    // Across runs outward from the map, which above it and to its left is the
    // canvas direction reversed: there a rectangle's outer side is its low one.
    const horizontal = frame.orientation === 'bottom' || frame.orientation === 'top'
    const outward = frame.orientation === 'top' || frame.orientation === 'left' ? -1 : 1
    const outer = (low: number, span: number): number =>
      outward > 0 ? low + span - frame.acrossFrom : frame.acrossFrom - low
    const across = (rect: [number, number, number, number]): number =>
      horizontal ? outer(rect[1], rect[3]) : outer(rect[0], rect[2])
    const noop = (): void => {}
    const ctx = {
      save: noop,
      restore: noop,
      fillRect: (...rect: [number, number, number, number]) => {
        reach = Math.max(reach, across(rect))
      },
      strokeRect: (...rect: [number, number, number, number]) => {
        reach = Math.max(reach, across(rect) + lineWidth / 2)
      },
      fillText: noop,
      strokeText: noop,
      // Text is placed by a translate to its anchor, then drawn at the origin.
      translate: (x: number, y: number) => {
        const at = outward * ((horizontal ? y : x) - frame.acrossFrom)
        reach = Math.max(reach, at + STYLE.hitHeight / 2)
      },
      rotate: noop,
      measureText: (text: string) => ({ width: text.length * CHAR }) as TextMetrics,
      font: '',
      fillStyle: '',
      strokeStyle: '',
      get lineWidth() {
        return lineWidth
      },
      set lineWidth(width: number) {
        lineWidth = width
      },
      lineJoin: 'round',
      textAlign: 'left',
      textBaseline: 'middle',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D
    drawLaneLabel(ctx, frame, {
      names: [{ id: 'a', text: 'peaks', colour: '#f00' }],
      detail: { kind: 'limits', min: 0, max: 100 },
      labelAt: 'near',
      column: null,
      style: STYLE,
      palette: PALETTE,
      ...overrides,
    })
    return reach
  }

  it('is the lane itself where the block fits inside it', () => {
    expect(labelReach(60, STYLE)).toBe(60)
    expect(labelReach(24, STYLE)).toBe(24)
  })

  it('runs past a lane too thin for its name, by what the name and its plate need', () => {
    // One line at nameTop, its plate half a hit height either side: 8 + 6.
    expect(labelReach(12, STYLE)).toBe(14)
    // And what is drawn on such a lane does reach past it — which is the defect.
    expect(reachOf(frameOf('bottom', 12))).toBeGreaterThan(12)
  })

  it('counts the range under the name on a lane just tall enough to stack it', () => {
    // nameTop + detailDrop + 6 is 25: the range's line sits at 19, its plate to 25.
    expect(labelReach(25, STYLE)).toBe(25)
    expect(labelReach(24, STYLE)).toBe(24)
    // Wider writing on the same lane stacks it a little past the lane's edge.
    const wide = { ...STYLE, hitHeight: 16 }
    expect(labelReach(25, wide)).toBe(8 + 11 + 8)
  })

  it('is never short of what the block draws, on any lane, at either end, on either edge', () => {
    const details: Array<Parameters<typeof drawLaneLabel>[2]['detail']> = [
      { kind: 'limits', min: 0, max: 100 },
      { kind: 'text', text: '12 features in view' },
      { kind: 'progress', text: 'fetching…', done: 1, total: 4 },
      null,
    ]
    for (const orientation of ['bottom', 'right', 'top', 'left'] as const) {
      for (let thickness = 12; thickness <= 64; thickness += 1) {
        for (const labelAt of ['near', 'far'] as const) {
          for (const detail of details) {
            for (const detailBeside of [false, true]) {
              const frame = frameOf(orientation, thickness)
              const drawn = reachOf(frame, { labelAt, detail, detailBeside })
              const bound = labelReach(thickness, STYLE, orientation)
              expect(drawn, `${orientation} ${thickness} ${labelAt} ${detail?.kind ?? 'none'} ${detailBeside}`).toBeLessThanOrEqual(bound + 1e-9)
            }
          }
        }
      }
    }
  })

  it('holds for a lane carrying two names in one line', () => {
    // At these sizes fourteen pixels hold the block exactly; twelve do not.
    const frame = frameOf('right', 12)
    const drawn = reachOf(frame, {
      names: [
        { id: 'a', text: 'forward', colour: '#f00' },
        { id: 'b', text: 'reverse', colour: '#00f' },
      ],
    })
    expect(drawn).toBeGreaterThan(12)
    expect(drawn).toBeLessThanOrEqual(labelReach(12, STYLE))
    expect(reachOf(frameOf('right', 14))).toBeLessThanOrEqual(14)
  })
})

/**
 * The column a stack's names stand in beside a map (§8.8): the stack's margin
 * running on into the corner that follows it clockwise, the block set flush with
 * the end beside the data — which is the far end of the column left of a bottom
 * stack and the near end right of a top one, and on a vertical stack, whose text
 * reads up the page, the top of the column below a right stack and the foot of
 * the one above a left stack.
 */
describe('a column beside a map', () => {
  const column = (overrides: Record<string, unknown> = {}) => ({ start: -100, end: 30, pad: 4, ...overrides })

  it('ends the block against the data by default, as the browser’s column does', () => {
    const boxes = label(frameOf('bottom', 60), { column: column() })
    const name = boxes.names[0].box
    expect(name[0] + name[2]).toBeCloseTo(30, 9)
  })

  it('starts the block against the data with `start`', () => {
    const boxes = label(frameOf('bottom', 60), { column: column({ align: 'start' }) })
    expect(boxes.swatches[0].box[0]).toBeCloseTo(-100, 9)
  })

  it('stops a vertical block at the column’s top with `end`, reading up the page', () => {
    const boxes = label(frameOf('right', 60), { column: column({ start: 410, end: 600 }) })
    // The name's box runs along `y` on a vertical lane; its top is where it ends.
    expect(boxes.names[0].box[1]).toBeCloseTo(410, 9)
    // …and the chip, which comes first, is at the bottom of it.
    const chip = boxes.swatches[0].box
    expect(chip[1]).toBeGreaterThan(boxes.names[0].box[1])
  })

  it('starts a vertical block at the column’s foot with `start`', () => {
    const boxes = label(frameOf('right', 60), { column: column({ start: -200, end: 30, align: 'start' }) })
    const chip = boxes.swatches[0].box
    expect(chip[1] + chip[3]).toBeCloseTo(30, 9)
  })

  it('sets the range on the other side of its name in a flipped column, the block where it was', () => {
    const plain = label(frameOf('bottom', 60), { column: column() })
    const flipped = label(frameOf('bottom', 60), { column: column({ flip: true }) })
    expect(plain.nameAcross + flipped.nameAcross).toBe(60)
    const below = (boxes: typeof plain): boolean => boxes.limits[0].box[1] > boxes.names[0].box[1]
    expect(below(plain)).toBe(true)
    expect(below(flipped)).toBe(false)
  })

  it('holds a range beside its name inside the column, on a lane too thin to stack it', () => {
    const frame = frameOf('bottom', 20)
    const loose = label(frame, { column: column() })
    const held = label(frame, { column: column({ besideToo: true }) })
    // The range and its autoscale slot are counted into what the column wants…
    expect(held.wanted).toBeGreaterThan(loose.wanted)
    // …and the line ends at the column's end with them, not past it.
    const max = held.limits[1].box
    expect(max[0] + max[2] + STYLE.autoSlot).toBeCloseTo(30, 9)
    const runs = loose.limits[1].box
    expect(runs[0] + runs[2]).toBeGreaterThan(30)
  })

  it('cuts a phrase beside its name to what the column has left, or leaves it out', () => {
    // Written whole, the phrase ran on past the column's end — under the
    // attribute strip and the handle — and was clipped there mid-word.
    const written = (orientation: LaneEdge, col: ReturnType<typeof column>): string[] => {
      const texts: string[] = []
      const ctx = stubContext()
      ctx.fillText = (text: string) => void texts.push(text)
      drawLaneLabel(ctx, frameOf(orientation, 20), {
        names: [{ id: 'a', text: 'ATAC peaks', colour: '#f00' }],
        detail: { kind: 'text', text: '175 features in view' },
        labelAt: 'near',
        column: col,
        style: STYLE,
        palette: PALETTE,
      })
      return texts.slice(1)
    }
    // Room for the name, its gap and a cut phrase: the phrase is cut in the
    // middle to what is left, the name whole before it.
    const [cut] = written('bottom', column({ start: -100, end: 30, besideToo: true }))
    expect(cut).toContain('…')
    expect(cut.length * CHAR).toBeLessThanOrEqual(130 - (STYLE.swatch + 4) - 10 * CHAR)
    expect(cut.startsWith('175')).toBe(true)
    // The same up a vertical stack, whose text reads up the page.
    expect(written('right', column({ start: 410, end: 540, besideToo: true }))[0]).toContain('…')
    // Room for the whole phrase: written whole.
    expect(written('bottom', column({ start: -300, end: 30, besideToo: true }))).toEqual(['175 features in view'])
    // Too little room for even a cut one: left out, the count still on the tooltip.
    expect(written('bottom', column({ start: -70, end: 30, besideToo: true }))).toEqual([])
    // The browser's column leaves the phrase as it was.
    expect(written('bottom', column({ start: -100, end: 30 }))).toEqual(['175 features in view'])
  })
})

/**
 * The same stub, with a tape in it: what was written, what was filled and what
 * was stroked, so a mark that is *drawn* can be asserted as well as a box that
 * is handed back.
 */
function recordingContext(): {
  ctx: CanvasRenderingContext2D
  texts: string[]
  strokes: Array<{ colour: string; width: number }>
  fills: string[]
  paths: number
} {
  const texts: string[] = []
  const strokes: Array<{ colour: string; width: number }> = []
  const fills: string[] = []
  const state = { fillStyle: '', strokeStyle: '', lineWidth: 1, paths: 0 }
  const noop = (): void => {}
  const ctx = {
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    strokeText: noop,
    moveTo: noop,
    lineTo: noop,
    beginPath: () => void state.paths++,
    stroke: () => strokes.push({ colour: state.strokeStyle, width: state.lineWidth }),
    fillRect: () => fills.push(state.fillStyle),
    strokeRect: () => strokes.push({ colour: state.strokeStyle, width: state.lineWidth }),
    fillText: (text: string) => void texts.push(text),
    measureText: (text: string) => ({ width: text.length * CHAR }) as TextMetrics,
    font: '',
    globalAlpha: 1,
    lineJoin: 'round',
    lineCap: 'round',
    textAlign: 'left',
    textBaseline: 'middle',
    get fillStyle() {
      return state.fillStyle
    },
    set fillStyle(value: string) {
      state.fillStyle = value
    },
    get strokeStyle() {
      return state.strokeStyle
    },
    set strokeStyle(value: string) {
      state.strokeStyle = value
    },
    get lineWidth() {
      return state.lineWidth
    },
    set lineWidth(value: number) {
      state.lineWidth = value
    },
  } as unknown as CanvasRenderingContext2D
  return {
    ctx,
    texts,
    strokes,
    fills,
    get paths() {
      return state.paths
    },
  }
}

function drawn(
  made: 'computed' | 'predicted' | undefined,
  overrides: Partial<Parameters<typeof drawLaneLabel>[2]> = {},
): ReturnType<typeof recordingContext> & { boxes: ReturnType<typeof drawLaneLabel> } {
  const tape = recordingContext()
  const boxes = drawLaneLabel(tape.ctx, frameOf('bottom', 60), {
    names: [{ id: 'a', text: 'cov', colour: '#f00', ...(made === undefined ? {} : { made }) }],
    detail: { kind: 'limits', min: 0, max: 100 },
    labelAt: 'near',
    column: null,
    style: STYLE,
    palette: PALETTE,
    ...overrides,
  })
  return { ...tape, boxes }
}

/**
 * The marks a lane wears when its values were not read from a file (§18.5,
 * §34.8).
 *
 * A track computed here, and a track a model predicted, look exactly like a
 * loaded bigWig once they are drawn — which is fine on screen, where the card
 * beside them says what they are, and not fine in the PNG the reader publishes,
 * where the card is not. The Tracks card has marked them with a `*` all along;
 * what is held here is that the lane does too, and that a model's track says so
 * twice more, since a prediction among measurements is the mistake that costs
 * most.
 */
describe('what a lane says about where its values came from', () => {
  it('leaves a loaded track unmarked', () => {
    const { texts, boxes } = drawn(undefined)
    expect(texts).toContain('cov')
    expect(texts).not.toContain(' *')
    // Nothing drawn at the far end either.
    expect(boxes.names).toHaveLength(1)
  })

  it('marks a computed track with the card’s own `*`', () => {
    const { texts } = drawn('computed')
    expect(texts).toContain('cov')
    expect(texts).toContain(' *')
  })

  it('marks a predicted track the same way', () => {
    expect(drawn('predicted').texts).toContain(' *')
  })

  it('keeps the mark out of the name, so a rename opens on the name', () => {
    const marked = drawn('computed')
    const plain = drawn(undefined)
    expect(marked.boxes.names[0].text).toBe('cov')
    // The caret covers the name and not the glyph after it.
    expect(marked.boxes.names[0].along).toBe(plain.boxes.names[0].along)
  })

  it('asks the column for the room the mark needs', () => {
    expect(drawn('computed').boxes.wanted).toBeGreaterThan(drawn(undefined).boxes.wanted)
  })

  it('fills a loaded track’s chip and rings a predicted one', () => {
    // A loaded track's chip is a block of its colour.
    expect(drawn(undefined).fills).toContain('#f00')
    // A predicted track's is the colour as a ring over the halo, so a run of
    // them reads as a band down the edge of a stack.
    const predicted = drawn('predicted')
    expect(predicted.fills).not.toContain('#f00')
    expect(predicted.strokes.some((stroke) => stroke.colour === '#f00')).toBe(true)
  })

  it('draws the model’s glyph at the far end, and only for a prediction', () => {
    // One stroked path for the wave; the chips are rectangles.
    expect(drawn('predicted').paths).toBe(1)
    expect(drawn('computed').paths).toBe(0)
    expect(drawn(undefined).paths).toBe(0)
  })

  it('draws it whatever the lane has written under its name', () => {
    // The block returns early once it has written the detail, and there are
    // four ways out of it — a range, a note, a progress bar and nothing at
    // all. The glyph was once drawn after all four, which meant a predicted
    // lane showing `predicting — 3 tiles to go` never wore it, and that is
    // the lane most in need of it.
    for (const detail of [
      { kind: 'limits', min: 0, max: 100 } as const,
      { kind: 'text', text: 'predicting — 3 tiles to go' } as const,
      { kind: 'progress', text: 'fetching…', done: 1, total: 4 } as const,
      null,
    ]) {
      expect(drawn('predicted', { detail }).paths, JSON.stringify(detail)).toBe(1)
    }
  })

  it('gives the glyph up on a lane too short to hold it clear of its edges', () => {
    const tape = recordingContext()
    drawLaneLabel(tape.ctx, frameOf('bottom', 10), {
      names: [{ id: 'a', text: 'cov', colour: '#f00', made: 'predicted' }],
      detail: null,
      labelAt: 'near',
      column: null,
      style: STYLE,
      palette: PALETTE,
    })
    expect(tape.paths).toBe(0)
  })
})
