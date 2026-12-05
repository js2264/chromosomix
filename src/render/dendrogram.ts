/**
 * A dendrogram lane, in ink (§8.12).
 *
 * The classic picture, and nothing else: a stem from each side of a merge up to
 * the merge's height and a bar across, the leaves at the map's edge and the
 * root at the lane's far one. One colour, the lane's own — a tree has no
 * categories to tell apart, and the colour a reader picks is the one the
 * branches are drawn in, beside the map and in the figure alike.
 *
 * The geometry is `annotations/dendrogram.ts`'s, in cells and in heights from
 * 0 to 1; this module only puts it through the frame, which is what keeps a
 * leaf over its genome's cells on all four edges and in the turn.
 */

import { laneLine, laneMove, type LaneFrame } from './lane'
import { IDENTITY_CELLS, unitOfCell, type CellScale } from '../annotations/metadata'
import type { Link } from '../annotations/dendrogram'

export interface TreePaint {
  colour: string
  opacity: number
  /** The branches' width, in CSS pixels. */
  width: number
  /**
   * Room kept at the lane's far edge, across, in CSS pixels: the root's bar
   * drawn on the lane's border would be read as the border.
   */
  pad: number
}

/** The across-offset a normalised height is drawn at: `0` against the map, `1` at the far edge less the pad. */
export function heightAcross(frame: LaneFrame, height: number, pad: number): number {
  const room = Math.max(0, frame.thickness - pad)
  return (height < 0 ? 0 : height > 1 ? 1 : height) * room
}

/**
 * Draw a lane's brackets, in one path. Returns how many were drawn: a bracket
 * wholly off the picture is not.
 */
export function drawTree(
  ctx: CanvasRenderingContext2D,
  frame: LaneFrame,
  links: readonly Link[],
  paint: TreePaint,
  scale: CellScale = IDENTITY_CELLS,
): number {
  const low = Math.min(frame.alongFrom, frame.alongTo)
  const high = Math.max(frame.alongFrom, frame.alongTo)
  ctx.save()
  ctx.globalAlpha = paint.opacity
  ctx.strokeStyle = paint.colour
  ctx.lineWidth = paint.width
  ctx.lineJoin = 'miter'
  ctx.lineCap = 'butt'
  ctx.beginPath()
  let drawn = 0
  for (const link of links) {
    const a = frame.toPixel(unitOfCell(scale, link.left))
    const b = frame.toPixel(unitOfCell(scale, link.right))
    if (Math.max(a, b) < low || Math.min(a, b) > high) continue
    const across = heightAcross(frame, link.height, paint.pad)
    laneMove(ctx, frame, a, heightAcross(frame, link.leftBase, paint.pad))
    laneLine(ctx, frame, a, across)
    laneLine(ctx, frame, b, across)
    laneLine(ctx, frame, b, heightAcross(frame, link.rightBase, paint.pad))
    drawn++
  }
  ctx.stroke()
  ctx.restore()
  return drawn
}
