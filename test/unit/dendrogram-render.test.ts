// @dev-feature dendrogram
/**
 * A tree lane in ink (§8.12): each merge a bracket — a stem up from each side
 * to the merge's height and a bar across — with the leaves at the map's edge
 * and the root at the far one, on every edge.
 *
 * Read off a recording context, so each segment is a pair of canvas points a
 * reader can check against the frame.
 */

import { describe, expect, it } from 'vitest'

import type { Link } from '../../src/annotations/dendrogram'
import type { LaneEdge } from '../../src/annotations/types'
import { drawTree, heightAcross, type TreePaint } from '../../src/render/dendrogram'
import type { LaneFrame } from '../../src/render/lane'

/** A lane 50 across with its edge nearest the map at 100, cells one pixel each from 0 to 200. */
function frameOf(orientation: LaneEdge, alongTo = 200): LaneFrame {
  return {
    orientation,
    toPixel: (unit) => unit,
    toUnit: (pixel) => pixel,
    domain: [0, alongTo],
    alongFrom: 0,
    alongTo,
    acrossFrom: 100,
    thickness: 50,
  }
}

/** Every path command, as `[verb, x, y]`. */
function recorder(): { ctx: CanvasRenderingContext2D; path: Array<[string, number, number]>; strokes: () => number } {
  const path: Array<[string, number, number]> = []
  let strokes = 0
  const ctx = {
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    moveTo: (x: number, y: number) => path.push(['M', x, y]),
    lineTo: (x: number, y: number) => path.push(['L', x, y]),
    stroke: () => {
      strokes++
    },
  } as unknown as CanvasRenderingContext2D
  return { ctx, path, strokes: () => strokes }
}

const PAINT: TreePaint = { colour: '#0072b2', opacity: 1, width: 1, pad: 10 }

/** Two leaves at 10 and 30 joined at half the root, and that pair joined to a leaf at 50 at the root. */
const LINKS: Link[] = [
  { left: 10, right: 30, height: 0.5, leftBase: 0, rightBase: 0 },
  { left: 20, right: 50, height: 1, leftBase: 0.5, rightBase: 0 },
]

describe('the height of a merge, across the lane', () => {
  it('runs from the map’s edge to the far edge less the pad', () => {
    const frame = frameOf('top')
    expect(heightAcross(frame, 0, 10)).toBe(0)
    expect(heightAcross(frame, 0.5, 10)).toBe(20)
    expect(heightAcross(frame, 1, 10)).toBe(40)
  })

  it('stays inside the lane for a height outside 0 to 1', () => {
    const frame = frameOf('top')
    expect(heightAcross(frame, -1, 10)).toBe(0)
    expect(heightAcross(frame, 2, 10)).toBe(40)
    expect(heightAcross(frameOf('top'), 1, 80)).toBe(0)
  })
})

describe('the brackets, in one stroke', () => {
  it('draws a stem from each side up to the merge and the bar across, above the map', () => {
    const { ctx, path, strokes } = recorder()
    expect(drawTree(ctx, frameOf('top'), LINKS, PAINT)).toBe(2)
    expect(strokes()).toBe(1)
    // Above the map, across runs up the canvas from 100: half the root is 80,
    // the root 60.
    expect(path).toEqual([
      ['M', 10, 100],
      ['L', 10, 80],
      ['L', 30, 80],
      ['L', 30, 100],
      ['M', 20, 80],
      ['L', 20, 60],
      ['L', 50, 60],
      ['L', 50, 100],
    ])
  })

  it('draws the same brackets on their side to the map’s left', () => {
    const { ctx, path } = recorder()
    drawTree(ctx, frameOf('left'), LINKS.slice(0, 1), PAINT)
    expect(path).toEqual([
      ['M', 100, 10],
      ['L', 80, 10],
      ['L', 80, 30],
      ['L', 100, 30],
    ])
  })

  it('grows away from the map below it as well', () => {
    const { ctx, path } = recorder()
    drawTree(ctx, frameOf('bottom'), LINKS.slice(0, 1), PAINT)
    expect(path[1]).toEqual(['L', 10, 120])
  })

  it('leaves out a bracket wholly off the picture, and keeps one that reaches into it', () => {
    const { ctx, path } = recorder()
    // The picture runs to 40: the second bracket, from 20 to 50, reaches in.
    expect(drawTree(ctx, frameOf('top', 40), LINKS, PAINT)).toBe(2)
    expect(drawTree(ctx, frameOf('top', 5), LINKS, PAINT)).toBe(0)
    expect(path.length).toBe(8)
  })

  it('stands a leaf through the frame’s scale, as the other metadata lanes do', () => {
    const { ctx, path } = recorder()
    // Two drawn units a cell, from 4: cell 10 is drawn at 24.
    drawTree(ctx, frameOf('top'), LINKS.slice(0, 1), PAINT, { origin: 4, per: 2 })
    expect(path[0]).toEqual(['M', 24, 100])
    expect(path[2]).toEqual(['L', 64, 80])
  })
})
