/**
 * A structure drawn through a `CanvasRenderingContext2D`, for the figure (§25).
 *
 * Every representation is paths, and paths are what the vector export is made
 * of (`ui/vector.ts`): five thousand beads are five thousand `arc`s, which is
 * squarely on the side of the line `ui/analysisPlots.ts` draws between *tens of
 * cells are paths* and *twelve thousand bins are pixels*. Beads are discs and
 * sticks are segments. The **tube** is a stretch per bead along the spline the
 * GPU draws it on (`structure/spline.ts`), filled band by band across its width.
 * It used to be handed back to the
 * GPU as a raster, on the argument that a lit surface is not a path; so the
 * default representation of every model left as a picture of pixels in the one
 * file that was supposed to be a drawing (§25.7). A contact map's cells are now
 * the only raster any PDF of this application carries.
 *
 * It is **not a second renderer**. The scene, the camera, the colours and what
 * is lit are the same objects the adapter is handed, projected through the
 * same arithmetic (`structure/camera.ts`), and everything the adapter adds to
 * the model — the dashes across a gap, the ruler's ticks, the centre of
 * rotation, the depth slab and the fog — is drawn here from the same numbers,
 * so the page shows the picture the screen showed. The words written on the
 * model are one function, {@link drawStructureLabels}, which the adapter's own
 * snapshot calls too: the PNG and the PDF cannot disagree about a name. It is
 * also the one path a test can exercise without a GPU: `drawingOf` runs this
 * into a `VectorPage`, and a figure that draws nothing is caught by the
 * operator stream being empty.
 *
 * Painter's algorithm: every mark is sorted by depth and drawn far to near, so
 * a bead in front covers a bead behind. Exact for discs of one radius, and the
 * right picture for sticks and a tube at the widths a figure uses.
 *
 * **Lit, as the screen is.** A model drawn in flat colour reads as a tangle of
 * ribbons beside the PNG of the same model, which reads as a solid. So every
 * surface is shaded by the screen's own light (`structure/shading.ts`, which
 * the shader is written from): a bead is a **radial shading** from its
 * highlight out to its rim — `createRadialGradient`, which the page writes as a
 * PDF shading, smooth at any zoom — and a tube or a stick, which no gradient can
 * follow round a curve, is a stack of bands, each narrower and nudged towards
 * the highlight, fine enough that the steps are under a third of a pixel, and
 * each side of a tube's band in the light that side of the tube sees. The light
 * is worked out in linear units and the page is written in sRGB, as the GPU
 * does. The model is laid on the screen's backdrop, or on the plain ground its
 * style asks for instead ({@link groundOf}), and its far side sinks into that
 * ground by the screen's own fade, mixing every colour — each of a bead's
 * stops — towards the ground's.
 */

import type { StructureStyle } from '../annotations/types'
import { fmt } from '../units'
import { basis, frameAxes, project, type Camera } from './camera'
import type { BeadColours } from './colour'
import { parseColour, UNSET_COLOUR } from './colour'
import { centroidOf, distanceBetween, type Structure } from './scene'
import {
  HIGHLIGHT,
  LIGHT_BACKDROP,
  SPHERE_MEAN,
  SPHERE_PROFILE,
  SPHERE_STOPS,
  fadeAmount,
  fadeAt,
  linearOf,
  lit,
  meanLight,
  paintBackdrop,
  plainBackdrop,
  srgbOf,
  tubeLightOver,
  type Backdrop,
  type Light,
  type Rgb,
  type Vec3,
} from './shading'
import { spanOf } from './spline'

/** Everything the painter draws from — the same object the adapter is handed. */
export interface StructureView {
  structure: Structure
  camera: Camera
  style: StructureStyle
  colours: BeadColours
  /**
   * `1` for a bead inside the deck's window, `0` for one outside it; `null`
   * where nothing is windowed and every bead is lit.
   */
  lit: Uint8Array | null
  /** Beads under the pointer, or lit by an echo from another panel. */
  hovered: readonly number[]
  /** The pinned bead, or `-1`. */
  pinned: number
  /** Two beads joined by a chord — the two ends of a hovered contact. */
  chord: readonly [number, number] | null
  /** Loops drawn as chords (§25.5): each pair's anchors, as beads. */
  chords: ReadonlyArray<readonly [number, number]>
  /** The reader's measurements: pairs of beads joined by a dashed line, with the distance written at the middle. */
  measures: ReadonlyArray<readonly [number, number]>
  /**
   * The reader's marked places (§25.4): a bead drawn in the mark's own colour
   * at {@link MARKED_BEAD} times the radius, so a place stands out of the
   * fibre it is on whether or not anything else is coloured by the marks.
   *
   * Places only. A loop is two places and a chord, and it is the chord that
   * says *these two*; two fat beads at its ends would be a third way of
   * saying what the chord and the colouring already do.
   */
  marks: ReadonlyArray<{ bead: number; colour: string }>
  /** The genomic ruler: beads that carry a tick, and what the tick says. */
  ruler: ReadonlyArray<{ bead: number; label: string }>
  /**
   * The reader's bookmarks (§25.5), as the bead in the middle of each and its
   * name — written on the model with the sequence names, under the same
   * switch. Optional: a view built with no session behind it has none.
   */
  bookmarks?: ReadonlyArray<{ bead: number; label: string }>
  /** Another model in this one's frame (`StructureStyle.compare`), or `null`. */
  overlay: { structure: Structure; colours: BeadColours } | null
  /** The one haplotype shown, as an index, or `-1` for all of them. */
  haplotype: number
}

/** What the figure is drawn in, read off the page it is drawn on. */
export interface PainterPalette {
  /** The paper of the corner key. */
  background: string
  /** The words on the model, and their halo. */
  ink: string
  halo: string
  /**
   * The lines drawn on the model — a gap's dashes, the chords, the
   * measurements, the ruler's ticks, a hovered bead's halo, the centre — in
   * the backdrop's ink, which the theme sets as it sets the backdrop.
   */
  line: string
  /** What the model is laid on, and the colour its far side fades into (§25.3). */
  backdrop: Backdrop
  /**
   * What it is laid on with its backdrop off (`StructureStyle.backdrop`), and
   * fades into instead: the page's own colour — white on the light theme, and
   * so in every export — which {@link groundOf} chooses between.
   */
  plain: string
  /**
   * The cell's words as the page sets them (`.structure-label`): their size in
   * CSS pixels, their family, and the accent a bookmark's name is in. Where a
   * figure has no cell to read them off, {@link PAPER_WORDS}.
   */
  words?: { size: number; family: string; accent: string }
}

/** The words of a figure drawn with no cell to read them off: the stylesheet's `--step--2` at the default scale. */
export const PAPER_WORDS = { size: 11.52, family: 'sans-serif', accent: '#1f5fa9' } as const

/** The opacity of a bead outside the window, under `others: 'ghost'`, where a style says nothing. */
export const GHOST_OPACITY = 0.15

/** Below this an alpha is *gone*, as the adapter's `GHOST_GONE` has it: nothing is drawn. */
const GHOST_GONE = 0.004

/** How much wider than a bead the halo round a hovered or pinned one is. */
const HALO = 1.8

/** How much wider than a bead a marked place is drawn: twice, which is four times the ink. */
export const MARKED_BEAD = 2

/** Ink drawn along or across the fibre — a gap's dashes, a loop's chord — as a share of a stick's width. */
const INK_SHARE = 0.5

/**
 * Below this many pixels across, a tube, a stick or a bead is flat. Low, since
 * the page is a drawing: a tube a pixel across on the screen's framing is a
 * reader's zoom away from being the width of a finger, and lit when it is.
 */
const TUBE_SHADED_MIN = 0.75

/** The widest a tube's band of shading is, in pixels, and the fewest and most bands one carries. */
const BAND_WIDTH = 0.3
const BANDS_MIN = 8
const BANDS_MAX = 32

/** How many bands further in a tube's band reaches under the ones over it (see {@link tubeMarks}). */
const RING_REACH = 3

/** The longest straight piece a tube's outline is drawn in, in pixels. */
const OUTLINE_STEP = 1.5

/**
 * How far, in CSS pixels, an opaque stretch of tube runs on past the midpoint
 * where it meets the next — see {@link tubeMarks}. Not for a ghosted one,
 * whose overlap would be a band of twice the alpha at every joint.
 */
const JOIN_OVERLAP = 0.5

/** The compared model's tube, as a share of this one's: thinner, so the two read apart where they cross. */
const OVERLAY_TUBE = 0.7

/** The centre of rotation's parts, as the adapter builds them, in units of its size (`structure/three.ts`). */
const CENTRE = {
  /** The whole gizmo, as a share of the camera's distance. */
  size: 0.12,
  ball: 0.075,
  shaft: { from: 0, to: 0.8, radius: 0.022 },
  head: { from: 0.8, to: 1.02, radius: 0.07 },
  stub: { from: 0, to: -0.45, radius: 0.012 },
  /** x red, y green, z blue — the colours every 3D tool uses. */
  colours: ['#d8453c', '#2f9e44', '#3b7ddd'],
  ballOpacity: 0.8,
  armOpacity: 0.95,
} as const

/** One thing on the model, at the depth it is sorted by. */
interface Mark {
  depth: number
  /**
   * Which of several marks at one depth goes first: a halo under its bead, the
   * fibre under the bead on it, a ruler's tick over both.
   */
  layer: number
  draw: () => void
}

/** Where a set of beads lands on the page, and which of them are drawn at all. */
interface Placed {
  px: Float64Array
  py: Float64Array
  depth: Float64Array
  /** Pixels per scene unit at the bead's depth. */
  size: Float64Array
  /** `1` for a bead that is drawn: placed, of the haplotype shown, not hidden, inside the slab. */
  drawn: Uint8Array
}

/**
 * Draw the view into a box, and nothing outside it.
 *
 * The context is asked for nothing outside `VectorTarget`'s subset: `arc`,
 * `moveTo`, `lineTo`, `quadraticCurveTo`, `rect`, `fillRect`, `clip`, `fill`,
 * `stroke`, `createRadialGradient`, `setLineDash`, `fillText`, `measureText`
 * and the colour and width properties. That is the whole of the contract with
 * the PDF.
 *
 * **The box is the picture's edge**, as the GPU's canvas is the screen's: a
 * model zoomed past its cell is cut there (§25.7). On a canvas of the box's
 * size that is free; on a page it is a clip, without which every bead and
 * band past the cell was still drawn — off the model's own page, where an
 * editor shows it, and over the cells beside it on a deck's.
 */
export function drawStructure(
  ctx: CanvasRenderingContext2D,
  box: { width: number; height: number },
  view: StructureView,
  palette: PainterPalette,
): void {
  const { structure, camera, style } = view
  ctx.save()
  // The screen's ground, by the function the GPU's texture is painted with.
  const ground = groundOf(style, palette)
  paintBackdrop(ctx, box, ground)
  ctx.beginPath()
  ctx.rect(0, 0, box.width, box.height)
  ctx.clip()
  ctx.beginPath()

  // The depth slab, as the adapter's two clipping planes: what lies further
  // than `half` either side of the centre of rotation, along the line of
  // sight, is not drawn.
  const half = slabHalf(structure, style)
  const inSlab = slabTest(camera, style, half)
  const placed = placeAll(structure, camera, box, inSlab, (i) => visible(view, i))
  const { px, py, depth, size, drawn } = placed

  const fade = fadeOf(camera, style, half)
  const fadeColour = linearOf(parseColour(ground.fade))
  const line = linearOf(parseColour(palette.line))
  const alphaOf = (i: number): number => (view.lit !== null && view.lit[i] === 0 ? style.opacity : 1)
  /** A bead's colour as the light adds to it: linear. */
  const tintOf = (colours: BeadColours, i: number): Rgb =>
    linearOf([colours.rgb[i * 3], colours.rgb[i * 3 + 1], colours.rgb[i * 3 + 2]])
  /** A linear colour as it reads at a depth: sunk into the backdrop by the fade, and written in sRGB. */
  const fogged = (linear: Rgb, at: number): string => css(srgbOf(mix(linear, fadeColour, fade(at))))
  /** The camera's frame, for which way a tube or a stick runs. */
  const frame = basis(camera)

  const beadRadius = structure.step * style.beadRadius
  const stickRadius = structure.step * style.tubeRadius

  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  // Every mark with its depth, then one sort. Far to near is what makes near
  // cover far; the layer orders marks at the same depth.
  const marks: Mark[] = []

  // The compared model, in this one's frame: a thinner tube in its own
  // colours, sorted in with this model's marks, since the two are one scene.
  const overlay = view.overlay
  if (overlay !== null) {
    const o = overlay.structure
    const there = placeAll(o, camera, box, inSlab, (i) => o.present[i] === 1)
    for (const chain of o.chains) {
      tubeMarks(ctx, marks, chain, there, {
        radius: stickRadius * OVERLAY_TUBE,
        colour: (i) => tintOf(overlay.colours, i),
        alpha: () => 1,
        fogged,
        position: (i) => [o.x[i], o.y[i], o.z[i]],
        camera,
        frame,
        box,
      })
    }
  }

  if (style.tube) {
    for (const chain of structure.chains) {
      if (view.haplotype >= 0 && chain.hap !== view.haplotype) continue
      tubeMarks(ctx, marks, chain, placed, {
        radius: stickRadius,
        colour: (i) => tintOf(view.colours, i),
        alpha: alphaOf,
        fogged,
        position: (i) => [structure.x[i], structure.y[i], structure.z[i]],
        camera,
        frame,
        box,
      })
    }
  }

  if (style.sticks) {
    for (const chain of structure.chains) {
      if (view.haplotype >= 0 && chain.hap !== view.haplotype) continue
      for (let r = 0; r < chain.runs.length; r += 2) {
        for (let k = chain.runs[r] + 1; k < chain.runs[r + 1]; k++) {
          const a = chain.beads[k - 1]
          const b = chain.beads[k]
          if (drawn[a] === 0 || drawn[b] === 0) continue
          marks.push({
            // Under both its beads where they are drawn: a stick runs between
            // their centres, inside both spheres, and sorted at its middle it
            // was laid over the farther one — invisible while both were one
            // flat colour, a dark bar across a lit sphere once they are not.
            depth: style.beads ? Math.max(depth[a], depth[b]) : (depth[a] + depth[b]) / 2,
            layer: 1,
            draw: () => {
              const alpha = (alphaOf(a) + alphaOf(b)) / 2
              if (alpha < GHOST_GONE) return
              const width = Math.max(0.5, stickRadius * 2 * ((size[a] + size[b]) / 2))
              ctx.globalAlpha = alpha
              ctx.setLineDash([])
              // Two-tone sticks, each half in its own bead's colour, so a
              // colouring by position or by a track reads along the fibre
              // rather than in steps — and lit, band by band, both halves'
              // band before either's next, so neither half's cap is laid
              // across the other's lighter core. A stroke has one colour, so
              // each band is the mean of what its two sides see.
              const mx = (px[a] + px[b]) / 2
              const my = (py[a] + py[b]) / 2
              const along = runsAlong(
                frame,
                [structure.x[b] - structure.x[a], structure.y[b] - structure.y[a], structure.z[b] - structure.z[a]],
                [px[b] - px[a], py[b] - py[a]],
              )
              const tintA = tintOf(view.colours, a)
              const tintB = tintOf(view.colours, b)
              for (const band of bandsOf(width, alpha, along)) {
                const [dx, dy] = nudgeOf(width, band.outer)
                ctx.lineWidth = width * band.outer
                ctx.strokeStyle = fogged(lit(tintA, band.mean), depth[a])
                ctx.beginPath()
                ctx.moveTo(px[a] + dx, py[a] + dy)
                ctx.lineTo(mx + dx, my + dy)
                ctx.stroke()
                ctx.strokeStyle = fogged(lit(tintB, band.mean), depth[b])
                ctx.beginPath()
                ctx.moveTo(mx + dx, my + dy)
                ctx.lineTo(px[b] + dx, py[b] + dy)
                ctx.stroke()
              }
            },
          })
        }
      }
    }
  }

  // A dashed run across each gap, **whatever the model is drawn as**: a gap is
  // a fact about the model, and a chain that seems to end where a bead is
  // missing is a model that looks like two. The dashes are the adapter's, in
  // the model's own units and projected one by one, so a gap seen end-on is
  // short dashes rather than the same pattern laid flat.
  for (const chain of structure.chains) {
    if (view.haplotype >= 0 && chain.hap !== view.haplotype) continue
    for (let r = 2; r < chain.runs.length; r += 2) {
      const a = chain.beads[chain.runs[r - 1] - 1]
      const b = chain.beads[chain.runs[r]]
      if (drawn[a] === 0 || drawn[b] === 0) continue
      const dashes = dashesBetween(camera, box, structure, a, b, stickRadius * 3, stickRadius * 2)
      const at = (depth[a] + depth[b]) / 2
      marks.push({
        depth: at,
        layer: 1,
        draw: () => {
          const alpha = (alphaOf(a) + alphaOf(b)) / 2
          if (alpha < GHOST_GONE) return
          ctx.globalAlpha = alpha
          ctx.strokeStyle = fogged(line, at)
          // Ink at half the stick's width: the line says *nothing is here*,
          // and a line about the fibre that outweighs the fibre reads as part
          // of it.
          ctx.lineWidth = Math.max(1, stickRadius * 2 * INK_SHARE * ((size[a] + size[b]) / 2))
          ctx.lineCap = 'butt'
          ctx.setLineDash([])
          ctx.beginPath()
          for (const [x0, y0, x1, y1] of dashes) {
            ctx.moveTo(x0, y0)
            ctx.lineTo(x1, y1)
          }
          ctx.stroke()
          ctx.lineCap = 'round'
        },
      })
    }
  }

  // The halo behind a hovered or pinned bead, under whatever is drawn there:
  // round the bead, or round the fibre where there are no beads.
  const haloRadius = HALO * (style.beads ? beadRadius : Math.max(stickRadius, beadRadius * 0.6))
  for (const i of new Set([...view.hovered, ...(view.pinned >= 0 ? [view.pinned] : [])])) {
    if (i < 0 || i >= drawn.length || drawn[i] === 0) continue
    marks.push({
      depth: depth[i],
      layer: 0,
      draw: () => {
        ctx.globalAlpha = 1
        ctx.fillStyle = palette.line
        ctx.beginPath()
        ctx.arc(px[i], py[i], Math.max(1, haloRadius * size[i]), 0, Math.PI * 2)
        ctx.fill()
      },
    })
  }

  if (style.beads) {
    for (let i = 0; i < drawn.length; i++) {
      if (drawn[i] === 0) continue
      marks.push({
        depth: depth[i],
        layer: 2,
        draw: () => {
          const alpha = alphaOf(i)
          if (alpha < GHOST_GONE) return
          const radius = Math.max(0.4, beadRadius * size[i])
          ctx.globalAlpha = alpha
          ctx.fillStyle = sphereFill(ctx, px[i], py[i], radius, tintOf(view.colours, i), (rgb) => fogged(rgb, depth[i]))
          ctx.beginPath()
          ctx.arc(px[i], py[i], radius, 0, Math.PI * 2)
          ctx.fill()
        },
      })
    }
  }

  // The ruler's ticks: a small bead of ink at each, over the fibre it marks,
  // faded with the bead it sits on as every mark is (§25.5).
  const tickRadius = Math.max(stickRadius * 1.6, beadRadius * 0.8)
  for (const tick of view.ruler) {
    const i = tick.bead
    if (i < 0 || i >= drawn.length || drawn[i] === 0) continue
    marks.push({
      depth: depth[i],
      layer: 3,
      draw: () => {
        const alpha = alphaOf(i)
        if (alpha < GHOST_GONE) return
        ctx.globalAlpha = alpha
        ctx.fillStyle = fogged(line, depth[i])
        ctx.beginPath()
        ctx.arc(px[i], py[i], Math.max(0.8, tickRadius * size[i]), 0, Math.PI * 2)
        ctx.fill()
      },
    })
  }

  marks.sort((m, o) => o.depth - m.depth || m.layer - o.layer)
  for (const mark of marks) mark.draw()
  ctx.setLineDash([])
  ctx.lineCap = 'round'

  // The reader's marked places: the bead again, twice the size, in the mark's
  // own colour. Over the fibre and under every line, so a marked place reads
  // as a place on the model rather than as another line across it.
  for (const mark of view.marks) {
    const i = mark.bead
    if (i < 0 || i >= drawn.length || drawn[i] === 0) continue
    const alpha = alphaOf(i)
    if (alpha < GHOST_GONE) continue
    const radius = Math.max(0.8, beadRadius * size[i] * MARKED_BEAD)
    ctx.globalAlpha = alpha
    ctx.fillStyle = sphereFill(ctx, px[i], py[i], radius, linearOf(parseColour(mark.colour)), (rgb) =>
      fogged(rgb, depth[i]),
    )
    ctx.beginPath()
    ctx.arc(px[i], py[i], radius, 0, Math.PI * 2)
    ctx.fill()
  }

  // Loops as chords, under the hovered one: thin, so a hundred of them read
  // as a texture of the model rather than a cage round it.
  if (view.chords.length > 0 && style.chords) {
    ctx.globalAlpha = 0.9
    ctx.strokeStyle = palette.line
    ctx.beginPath()
    let widest = 0
    for (const [a, b] of view.chords) {
      if (drawn[a] !== 1 || drawn[b] !== 1) continue
      widest = Math.max(widest, size[a], size[b])
      ctx.moveTo(px[a], py[a])
      ctx.lineTo(px[b], py[b])
    }
    ctx.lineWidth = Math.max(1, stickRadius * 2 * INK_SHARE * widest)
    ctx.stroke()
  }

  // The reader's measurements: dashed ink, the dashes the adapter's. The
  // distance is written with the other words, below.
  for (const [a, b] of view.measures) {
    if (drawn[a] !== 1 || drawn[b] !== 1) continue
    ctx.globalAlpha = 1
    ctx.strokeStyle = palette.line
    ctx.lineWidth = Math.max(1.2, stickRadius * 1.2 * ((size[a] + size[b]) / 2))
    ctx.lineCap = 'butt'
    ctx.beginPath()
    for (const [x0, y0, x1, y1] of dashesBetween(camera, box, structure, a, b, stickRadius * 2.5, stickRadius * 1.5)) {
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
    }
    ctx.stroke()
    ctx.lineCap = 'round'
  }

  // The chord on top of everything: the one line that says *these two*.
  if (view.chord !== null) {
    const [a, b] = view.chord
    if (drawn[a] === 1 && drawn[b] === 1) {
      ctx.globalAlpha = 1
      ctx.strokeStyle = palette.line
      ctx.lineWidth = Math.max(2, stickRadius * 1.6 * ((size[a] + size[b]) / 2))
      ctx.lineCap = 'butt'
      ctx.beginPath()
      for (const [x0, y0, x1, y1] of dashesBetween(camera, box, structure, a, b, stickRadius * 3, stickRadius * 2)) {
        ctx.moveTo(x0, y0)
        ctx.lineTo(x1, y1)
      }
      ctx.stroke()
      ctx.lineCap = 'round'
    }
  }

  // The centre of rotation, over the model as the adapter draws it — a centre
  // inside a tube is still the centre.
  if (style.axes) drawCentre(ctx, box, view, palette)

  ctx.globalAlpha = 1
  drawStructureLabels(ctx, box, view, palette)
  ctx.restore()
}

/**
 * Everything written on the model — the ruler's labels, the measurements'
 * distances, and under *names* the bookmarks and each chain's name — in the
 * box's own CSS pixels, **as the cell writes them**: each a chip of the halo at
 * four-fifths, from six pixels right of its point and centred on its height,
 * with the words in ink over it (`.structure-label`), a bookmark's in the
 * accent with an outline of it, a measurement's in a heavier weight, a tick's
 * and a ghosted name's faint. They used to be bare words with a halo offset
 * under them, centred on the bead, which on the model's backdrop read as a
 * smudge beside the cell's chips.
 *
 * One function for both pictures: the vector page calls it above, and the
 * adapter's snapshot calls it over the GL frame (`structure/three.ts`), so the
 * PNG and the PDF of one model carry the same words in the same places. What
 * the cell writes as DOM over its canvas is the source: a tick's label is
 * every *k*-th of at most eighty, a sequence outside the window under *hide*
 * is not named, and one ghosted is named faintly.
 *
 * Not clipped by the depth slab, as the cell's own labels are not.
 */
export function drawStructureLabels(
  ctx: CanvasRenderingContext2D,
  box: { width: number; height: number },
  view: StructureView,
  palette: PainterPalette,
): void {
  const { structure, style } = view
  const words = palette.words ?? PAPER_WORDS
  const named = (bead: number): boolean =>
    bead >= 0 &&
    bead < structure.present.length &&
    structure.present[bead] === 1 &&
    !(view.haplotype >= 0 && structure.model.hap[bead] !== view.haplotype) &&
    !(view.lit !== null && view.lit[bead] === 0 && style.others === 'hide')
  const at = (bead: number): { px: number; py: number } | null =>
    project(view.camera, box, structure.x[bead], structure.y[bead], structure.z[bead])
  /** A label as the cell lays one out, at a point. */
  const write = (text: string, x: number, y: number, how: { opacity: number; weight?: string; accent?: boolean }): void => {
    ctx.font = `${how.weight === undefined ? '' : `${how.weight} `}${words.size}px ${words.family}`
    const width = ctx.measureText(text).width + 6
    const height = words.size * 1.2
    const left = x + 6
    const top = y - height / 2
    ctx.globalAlpha = how.opacity * (how.accent === true ? 0.92 : 0.8)
    ctx.fillStyle = palette.halo
    ctx.beginPath()
    roundedRect(ctx, left, top, width, height, 3)
    ctx.fill()
    ctx.globalAlpha = how.opacity
    if (how.accent === true) {
      ctx.strokeStyle = words.accent
      ctx.lineWidth = 1
      ctx.beginPath()
      roundedRect(ctx, left + 0.5, top + 0.5, width - 1, height - 1, 2.5)
      ctx.stroke()
    }
    ctx.fillStyle = how.accent === true ? words.accent : palette.ink
    ctx.fillText(text, left + 3, y)
  }
  ctx.save()
  ctx.setLineDash([])
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'

  // The ruler's labels beside their ticks, every k-th where there are more
  // than eighty, so a whole genome is not a cloud of numbers.
  if (view.ruler.length > 0) {
    const every = Math.max(1, Math.ceil(view.ruler.length / 80))
    view.ruler.forEach((tick, index) => {
      if (index % every !== 0 || !named(tick.bead)) return
      const point = at(tick.bead)
      if (point !== null) write(tick.label, point.px, point.py, { opacity: 0.8 })
    })
  }

  // The measurements' distances, at the middle of each line, in the file's
  // own units — the number the card and the cell print.
  for (const [a, b] of view.measures) {
    if (!named(a) || !named(b)) continue
    const pa = at(a)
    const pb = at(b)
    if (pa === null || pb === null) continue
    write(fmt.num(distanceBetween(structure, a, b)), (pa.px + pb.px) / 2, (pa.py + pb.py) / 2, {
      opacity: 1,
      weight: '600',
    })
  }

  if (style.labels) {
    // The reader's bookmarks, at the bead in the middle of each (§25.5).
    for (const bookmark of view.bookmarks ?? []) {
      if (!named(bookmark.bead)) continue
      const point = at(bookmark.bead)
      if (point === null) continue
      const faint = view.lit !== null && view.lit[bookmark.bead] === 0
      write(bookmark.label, point.px, point.py, { opacity: faint ? 0.45 : 1, accent: true })
    }
    // Chain names at each chain's midpoint bead.
    for (const chain of structure.chains) {
      if (view.haplotype >= 0 && chain.hap !== view.haplotype) continue
      const mid = chain.beads[chain.beads.length >> 1]
      if (mid === undefined || !named(mid)) continue
      const point = at(mid)
      if (point === null) continue
      const name = structure.contigs[chain.contig]
      const label =
        structure.haplotypes.length > 1 && view.haplotype < 0
          ? `${name} ${structure.haplotypes[chain.hap]}`
          : name
      write(label, point.px, point.py, { opacity: view.lit !== null && view.lit[mid] === 0 ? 0.45 : 1 })
    }
  }
  ctx.restore()
}

/**
 * A rectangle with round corners, as one subpath: lines, and a quadratic curve
 * round each corner. Not `arc`, which the page begins as a subpath of its own
 * (`ui/vector.ts`), so the corners would fill as four slivers apart from the
 * sides rather than as one chip.
 */
function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + width - r, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + r)
  ctx.lineTo(x + width, y + height - r)
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height)
  ctx.lineTo(x + r, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

/**
 * One chain's tube, as a mark per bead.
 *
 * **Per bead, not per segment, and that is what makes it read as one tube.**
 * The obvious drawing is a round-capped stroke between each pair of
 * neighbours, sorted by depth — and every one of them then lays its dark rim's
 * cap over the light core of the neighbour drawn before it, so the fibre comes
 * out as a string of sausages with a dark crescent at every bead. Here each
 * bead owns its **span of the spline** (`structure/spline.ts`) — from half way
 * to its previous neighbour to half way to its next, exactly the stretch the
 * adapter colours by that bead — and the stretches meet **butt to butt** at
 * those midpoints, where the two have one tangent: no rim is ever laid across
 * another stretch's core, and a bead in front still covers a bead behind where
 * the fibre crosses itself. Each runs on {@link JOIN_OVERLAP} past its
 * midpoints, straight along the tangent, because two shapes that merely touch
 * leave a hairline of the backdrop between them in every anti-aliased reader;
 * whichever of the two is drawn second covers the overlap with its own rim
 * *and* core, so the joint shows nothing.
 *
 * **On the curve the adapter draws.** A span is a quadratic Bézier, and an
 * orthographic projection of a Bézier is the Bézier of the projected control
 * points, so the page's span is the screen's to the pixel. A run starts and
 * stops at its end beads, as the spline does, and ends round there, as the
 * adapter's cap does.
 *
 * Each stretch is lit as a cylinder is ({@link bandsOf}): a stack of bands
 * along the one curve, from the full width to a narrow core, each nudged
 * towards the highlight, and **each side of a band in the light that side of
 * the tube sees** — the side towards the key bright and the side away in
 * shadow with the rim's glow at its edge, for the way this stretch runs across
 * the page and into it. A band is filled, not stroked, as the outline of the
 * curve offset either side ({@link ribbon}), so its width can run from one
 * midpoint's to the other's. A ghosted bead, or a tube too thin to shade, is
 * one flat band at the bead's alpha, in the tube's mean light, as the adapter's
 * pixels average out at that size.
 */
function tubeMarks(
  ctx: CanvasRenderingContext2D,
  marks: Mark[],
  chain: { beads: Int32Array; runs: Int32Array },
  placed: Placed,
  options: {
    radius: number
    /** A bead's colour, linear. */
    colour: (i: number) => Rgb
    alpha: (i: number) => number
    fogged: (linear: Rgb, depth: number) => string
    position: (i: number) => [number, number, number]
    camera: Camera
    frame: ReturnType<typeof basis>
    box: { width: number; height: number }
  },
): void {
  const { drawn, depth, size, px, py } = placed
  for (let r = 0; r < chain.runs.length; r += 2) {
    // The run split wherever a bead is not drawn — hidden by the window, or
    // cut by the slab — since a tube is never drawn through what is not there.
    let run: number[] = []
    const flush = (): void => {
      if (run.length >= 2) tubeRun(run)
      run = []
    }
    for (let k = chain.runs[r]; k < chain.runs[r + 1]; k++) {
      const bead = chain.beads[k]
      if (drawn[bead] === 1) run.push(bead)
      else flush()
    }
    flush()
  }

  function tubeRun(beads: number[]): void {
    const count = beads.length
    const points = beads.map(options.position)
    for (let j = 0; j < count; j++) {
      const bead = beads[j]
      const [start, control, end] = spanOf(points, j)
      const flat = [start, control, end].flatMap((point) => {
        const at = project(options.camera, options.box, point[0], point[1], point[2])
        return at === null ? [Number.NaN, Number.NaN] : [at.px, at.py]
      })
      if (flat.some((v) => !Number.isFinite(v))) continue
      const first = j === 0
      const last = j + 1 === count
      // Which way the span runs, for its light: from its start to its end.
      const along = runsAlong(
        options.frame,
        [end[0] - start[0], end[1] - start[1], end[2] - start[2]],
        [flat[4] - flat[0], flat[5] - flat[1]],
      )
      marks.push({
        depth: depth[bead],
        layer: 1,
        draw: () => {
          const alpha = options.alpha(bead)
          if (alpha < GHOST_GONE) return
          const tint = options.colour(bead)
          const widthOf = (b: number): number => Math.max(0.5, options.radius * 2 * size[b])
          const width = widthOf(bead)
          // The width at each midpoint is the two beads' mean, from either
          // side, so two stretches meet at one width rather than a step of
          // the perspective between them.
          const before = j > 0 ? (width + widthOf(beads[j - 1])) / 2 : width
          const after = j + 1 < count ? (width + widthOf(beads[j + 1])) / 2 : width
          const overlap = alpha >= 1 ? JOIN_OVERLAP : 0
          const line = spanLine(flat, before, width, after, first ? 0 : overlap, last ? 0 : overlap)
          const bands = bandsOf(width, alpha, along)
          const fill = (light: Light): void => {
            ctx.fillStyle = options.fogged(lit(tint, light), depth[bead])
          }
          ctx.globalAlpha = alpha
          ctx.setLineDash([])
          for (let k = 0; k < bands.length; k++) {
            const band = bands[k]
            // A round end where the run stops: a disc per band, at the end
            // bead, where the spline stops — the screen's cap.
            if (first || last) {
              const [dx, dy] = nudgeOf(width, band.outer)
              fill(band.mean)
              ctx.beginPath()
              ctx.arc(px[bead] + dx, py[bead] + dy, (width * band.outer) / 2, 0, Math.PI * 2)
              ctx.fill()
            }
            // Each band is the ring of the section that is its own, and
            // reaches only RING_REACH bands in under the next: so where this
            // stretch is laid over its neighbour's end, every part of it lies
            // on the neighbour's same band, and nothing shows the seam. A band
            // laid whole over the lighter ones of the stretch below put the
            // edge of every band at one line, and the reader's anti-aliasing
            // left a dark hairline across the tube at every bead.
            const inner = k + RING_REACH < bands.length ? bands[k + RING_REACH].outer : null
            if (inner === null) {
              // The core: one shape, across the middle.
              fill(band.mean)
              ctx.beginPath()
              ribbon(ctx, line, band.outer, null, 1)
              ctx.fill()
            } else {
              fill(band.plus)
              ctx.beginPath()
              ribbon(ctx, line, band.outer, inner, 1)
              ctx.fill()
              fill(band.minus)
              ctx.beginPath()
              ribbon(ctx, line, band.outer, inner, -1)
              ctx.fill()
            }
          }
          ctx.lineCap = 'round'
        },
      })
    }
  }
}

/**
 * A span's centreline as stations, `[x0, y0, cx, cy, x1, y1]` on the page, from
 * `overlapStart` before its start to `overlapEnd` past its end, straight along
 * the tangent there; the width running from `from` at its start through
 * `width` at its bead to `to` at its end.
 */
function spanLine(
  flat: readonly number[],
  from: number,
  width: number,
  to: number,
  overlapStart: number,
  overlapEnd: number,
): Station[] {
  const [x0, y0, cx, cy, x1, y1] = flat
  const reach = Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy)
  const steps = Math.min(16, Math.max(2, Math.ceil(reach / OUTLINE_STEP)))
  const chord = Math.hypot(x1 - x0, y1 - y0)
  let tangent: [number, number] = chord > 1e-9 ? [(x1 - x0) / chord, (y1 - y0) / chord] : [1, 0]
  const stations: Station[] = []
  for (let i = 0; i <= steps; i++) {
    const u = i / steps
    const v = 1 - u
    const dx = 2 * v * (cx - x0) + 2 * u * (x1 - cx)
    const dy = 2 * v * (cy - y0) + 2 * u * (y1 - cy)
    const length = Math.hypot(dx, dy)
    if (length > 1e-9) tangent = [dx / length, dy / length]
    stations.push({
      x: v * v * x0 + 2 * u * v * cx + u * u * x1,
      y: v * v * y0 + 2 * u * v * cy + u * u * y1,
      tx: tangent[0],
      ty: tangent[1],
      width: u < 0.5 ? from + (width - from) * u * 2 : width + (to - width) * (u - 0.5) * 2,
    })
  }
  // A run's first span leaves its start with no derivative — the bead is its
  // own control point — so its first station takes the next one's tangent.
  if (stations.length > 1) {
    stations[0].tx = stations[1].tx
    stations[0].ty = stations[1].ty
  }
  if (overlapStart > 0) {
    const s = stations[0]
    stations.unshift({ x: s.x - s.tx * overlapStart, y: s.y - s.ty * overlapStart, tx: s.tx, ty: s.ty, width: from })
  }
  if (overlapEnd > 0) {
    const s = stations[stations.length - 1]
    stations.push({ x: s.x + s.tx * overlapEnd, y: s.y + s.ty * overlapEnd, tx: s.tx, ty: s.ty, width: to })
  }
  return stations
}

/**
 * Which way a tube or a stick runs, for its light: its axis in the camera's
 * frame (x right, y up, z towards the reader), and the side of it a band's `+1`
 * edge is on ({@link ribbon}), from a direction in the scene and the same
 * direction on the page.
 */
interface Along {
  tangent: Vec3
  side: Vec3
}

function runsAlong(frame: ReturnType<typeof basis>, scene: readonly number[], page: readonly [number, number]): Along {
  const { right, up, forward } = frame
  const dot3 = (a: readonly number[], b: readonly number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const t = [dot3(scene, right), dot3(scene, up), -dot3(scene, forward)]
  const length = Math.hypot(t[0], t[1], t[2])
  const tangent: Vec3 = length > 1e-12 ? [t[0] / length, t[1] / length, t[2] / length] : [1, 0, 0]
  // A band's +1 edge is offset by (−ty, tx) on the page, whose y runs down;
  // in the camera's frame, whose y runs up, that is (−ty, −tx).
  const flat = Math.hypot(page[0], page[1])
  const [tx, ty] = flat > 1e-9 ? [page[0] / flat, page[1] / flat] : [tangent[0], -tangent[1]]
  const across = Math.hypot(tx, ty) || 1
  return { tangent, side: [-ty / across, -tx / across, 0] }
}

/**
 * The dashes between two beads, as the adapter lays them: `dash` on and `gap`
 * off along the line in the model's own units, each dash projected on its
 * own. At most two hundred, so a radius of nothing cannot ask for infinitely
 * many.
 */
function dashesBetween(
  camera: Camera,
  box: { width: number; height: number },
  structure: Structure,
  a: number,
  b: number,
  dash: number,
  gap: number,
): Array<[number, number, number, number]> {
  const from: [number, number, number] = [structure.x[a], structure.y[a], structure.z[a]]
  const to: [number, number, number] = [structure.x[b], structure.y[b], structure.z[b]]
  const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])
  if (!(length > 0)) return []
  const step = Math.max(dash + gap, length / 200)
  const on = dash * (step / Math.max(dash + gap, 1e-12))
  const out: Array<[number, number, number, number]> = []
  const along = (d: number): [number, number, number] => [
    from[0] + ((to[0] - from[0]) * d) / length,
    from[1] + ((to[1] - from[1]) * d) / length,
    from[2] + ((to[2] - from[2]) * d) / length,
  ]
  for (let at = 0; at < length; at += step) {
    const p = along(at)
    const q = along(Math.min(length, at + on))
    const pp = project(camera, box, p[0], p[1], p[2])
    const qq = project(camera, box, q[0], q[1], q[2])
    if (pp === null || qq === null) continue
    out.push([pp.px, pp.py, qq.px, qq.py])
  }
  return out
}

/**
 * The centre of rotation as the adapter builds it (`structure/three.ts`): a
 * ball of ink at the camera's target and an arm per axis of the model's
 * planted frame — a shaft and a head on the positive side, a thin stub on the
 * negative — in the axis colours. Flat, as the adapter's are, and sorted far to
 * near among themselves, as three sorts its transparent parts.
 *
 * Each part is the outline a cylinder or a cone casts under the projection:
 * the convex hull of its circles' projected points and its tip. Exact for the
 * orthographic projection every model is drawn in, and right at every angle —
 * an arm pointing at the reader is the small disc the screen shows, not a line
 * of no length.
 */
function drawCentre(
  ctx: CanvasRenderingContext2D,
  box: { width: number; height: number },
  view: StructureView,
  palette: PainterPalette,
): void {
  const { camera, style } = view
  const size = camera.distance * CENTRE.size
  const [tx, ty, tz] = camera.target
  const centre = project(camera, box, tx, ty, tz)
  if (centre === null) return
  const axes = frameAxes(style.axesFrame)
  const point = (dir: readonly number[], along: number): [number, number, number] => [
    tx + dir[0] * along * size,
    ty + dir[1] * along * size,
    tz + dir[2] * along * size,
  ]
  const parts: Array<{ depth: number; draw: () => void }> = [
    {
      depth: centre.depth,
      draw: () => {
        ctx.globalAlpha = CENTRE.ballOpacity
        ctx.fillStyle = palette.line
        ctx.beginPath()
        ctx.arc(centre.px, centre.py, Math.max(1, CENTRE.ball * size * centre.pixelsPerUnit), 0, Math.PI * 2)
        ctx.fill()
      },
    },
  ]
  ;[axes.x, axes.y, axes.z].forEach((dir, index) => {
    const colour = CENTRE.colours[index]
    for (const part of [CENTRE.shaft, CENTRE.head, CENTRE.stub]) {
      const base = point(dir, part.from)
      const tip = point(dir, part.to)
      const middle = point(dir, (part.from + part.to) / 2)
      const ring = (at: [number, number, number]): Array<[number, number]> =>
        circlePoints(at, dir, part.radius * size).flatMap((p) => {
          const projected = project(camera, box, p[0], p[1], p[2])
          return projected === null ? [] : [[projected.px, projected.py] as [number, number]]
        })
      const cone = part === CENTRE.head
      const outline = convexHull([
        ...ring(base),
        ...(cone
          ? (() => {
              const t = project(camera, box, tip[0], tip[1], tip[2])
              return t === null ? [] : [[t.px, t.py] as [number, number]]
            })()
          : ring(tip)),
      ])
      if (outline.length < 3) continue
      const at = project(camera, box, middle[0], middle[1], middle[2])
      parts.push({
        depth: at === null ? centre.depth : at.depth,
        draw: () => {
          ctx.globalAlpha = CENTRE.armOpacity
          ctx.fillStyle = colour
          ctx.beginPath()
          ctx.moveTo(outline[0][0], outline[0][1])
          for (const [x, y] of outline.slice(1)) ctx.lineTo(x, y)
          ctx.closePath()
          ctx.fill()
        },
      })
    }
  })
  parts.sort((m, o) => o.depth - m.depth)
  for (const part of parts) part.draw()
  ctx.globalAlpha = 1
}

/** Sixteen points round a circle in 3D: centre, the axis it is square to, radius. */
function circlePoints(
  centre: [number, number, number],
  axis: readonly number[],
  radius: number,
): Array<[number, number, number]> {
  const helper = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const cross = (p: readonly number[], q: readonly number[]): number[] => [
    p[1] * q[2] - p[2] * q[1],
    p[2] * q[0] - p[0] * q[2],
    p[0] * q[1] - p[1] * q[0],
  ]
  const u0 = cross(axis, helper)
  const length = Math.hypot(u0[0], u0[1], u0[2]) || 1
  const u = u0.map((v) => v / length)
  const v = cross(axis, u)
  const out: Array<[number, number, number]> = []
  for (let k = 0; k < 16; k++) {
    const angle = (k / 16) * Math.PI * 2
    const c = Math.cos(angle) * radius
    const s = Math.sin(angle) * radius
    out.push([centre[0] + u[0] * c + v[0] * s, centre[1] + u[1] * c + v[1] * s, centre[2] + u[2] * c + v[2] * s])
  }
  return out
}

/** The convex hull of points on the page, in order round it (Andrew's monotone chain). */
function convexHull(points: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1])
  if (sorted.length < 3) return sorted
  const turn = (o: [number, number], a: [number, number], b: [number, number]): number =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: Array<[number, number]> = []
  for (const p of sorted) {
    while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Array<[number, number]> = []
  for (let k = sorted.length - 1; k >= 0; k--) {
    const p = sorted[k]
    while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

/** Whether a bead of the model is drawn at all, before the slab is asked. */
function visible(view: StructureView, i: number): boolean {
  const { structure, style } = view
  if (structure.present[i] === 0) return false
  if (view.haplotype >= 0 && structure.model.hap[i] !== view.haplotype) return false
  if (view.lit !== null && view.lit[i] === 0 && style.others === 'hide') return false
  return true
}

/** Every bead of a model on the page, and which of them are drawn. */
function placeAll(
  structure: Structure,
  camera: Camera,
  box: { width: number; height: number },
  inSlab: (x: number, y: number, z: number) => boolean,
  keep: (i: number) => boolean,
): Placed {
  const n = structure.set.length
  const placed: Placed = {
    px: new Float64Array(n),
    py: new Float64Array(n),
    depth: new Float64Array(n),
    size: new Float64Array(n),
    drawn: new Uint8Array(n),
  }
  for (let i = 0; i < n; i++) {
    if (!keep(i)) continue
    const x = structure.x[i]
    const y = structure.y[i]
    const z = structure.z[i]
    if (!inSlab(x, y, z)) continue
    const at = project(camera, box, x, y, z)
    if (at === null) continue
    placed.px[i] = at.px
    placed.py[i] = at.py
    placed.depth[i] = at.depth
    placed.size[i] = at.pixelsPerUnit
    placed.drawn[i] = 1
  }
  return placed
}

/**
 * Half the slab's thickness, in the scene's units — the adapter's own: the
 * model's reach from its centre, times the slab. Measured on every bead the
 * file placed, so it is a fact about the model and not about the window.
 */
function slabHalf(structure: Structure, style: StructureStyle): number {
  const all = centroidOf(structure, counting(structure.set.length))
  const reach = all === null ? 1 : Math.max(1e-3, all.radius)
  return Math.max(1e-3, reach * style.slab)
}

/** Whether a point lies between the slab's two planes; everything does at a slab of one. */
function slabTest(
  camera: Camera,
  style: StructureStyle,
  half: number,
): (x: number, y: number, z: number) => boolean {
  if (!(style.slab < 1)) return () => true
  const { forward } = basis(camera)
  const [tx, ty, tz] = camera.target
  return (x, y, z) => {
    const along = (x - tx) * forward[0] + (y - ty) * forward[1] + (z - tz) * forward[2]
    return along >= -half && along <= half
  }
}

/**
 * How far into the backdrop a depth is drawn, from 0 to 1 — the adapter's
 * fade, as arithmetic (`structure/shading.ts`): measured in half-slabs about
 * the centre of rotation, so what it says is how close a bead is to being cut
 * away, and as deep as the *fog* slider lets it go. Off is nothing.
 */
export function fadeOf(camera: Camera, style: StructureStyle, half: number): (depth: number) => number {
  const amount = fadeAmount(style.fogOn, style.fog)
  return (depth) => fadeAt(depth, camera.distance, half, amount)
}

/** `0, 1, … n − 1`, for a helper that wants an iterable of every bead. */
function* counting(n: number): Generator<number, void, void> {
  for (let i = 0; i < n; i++) yield i
}

/**
 * A bead as a lit sphere: a radial gradient from a point at its highlight to
 * the whole disc, each stop the mean light of the band of the disc it paints
 * (`SPHERE_PROFILE`), fogged as the bead is. One flat colour, the disc's mean
 * light, where the bead is too small to shade, and on a context without
 * gradients.
 */
function sphereFill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  tint: Rgb,
  fogged: (linear: Rgb) => string,
): string | CanvasGradient {
  if (radius < TUBE_SHADED_MIN / 2 || typeof ctx.createRadialGradient !== 'function') {
    return fogged(lit(tint, SPHERE_MEAN))
  }
  // Canvas y runs down the page; the camera's runs up it.
  const gradient = ctx.createRadialGradient(x + HIGHLIGHT[0] * radius, y - HIGHLIGHT[1] * radius, 0, x, y, radius)
  SPHERE_PROFILE.forEach((light, k) => gradient.addColorStop(k / SPHERE_STOPS, fogged(lit(tint, light))))
  return gradient
}

/** A band of a lit tube or stick: its share of the width, and the light on its `+1` side, its `−1` side and both. */
interface Band {
  outer: number
  plus: Light
  minus: Light
  mean: Light
}

/**
 * A lit line `width` across, as bands to lay one over the next along the
 * same path, from the full width to a narrow core, each a share `outer` of the
 * width and nudged towards the highlight by as much as it is narrower
 * ({@link nudgeOf}) — so each band shows as a strip either side of the next,
 * and each strip is given the light that stretch of the cylinder's width sees
 * (`tubeLightOver`), for the way the line runs (`along`). One flat band, the
 * mean light across the whole width, for a ghosted line (bands at an alpha
 * would add up) or one too thin to shade.
 */
function bandsOf(width: number, alpha: number, along: Along): Band[] {
  const { tangent, side } = along
  if (alpha < 1 || width < TUBE_SHADED_MIN) {
    const mean = tubeLightOver(tangent, side, -1, 1)
    return [{ outer: 1, plus: mean, minus: mean, mean }]
  }
  const count = Math.min(BANDS_MAX, Math.max(BANDS_MIN, Math.ceil(width / 2 / BAND_WIDTH)))
  // How far a band's middle moves towards the +1 side per unit it is narrower,
  // in half-widths: the nudge's share across this line.
  const towards = HIGHLIGHT[0] * side[0] + HIGHLIGHT[1] * side[1]
  const bands: Band[] = []
  for (let k = 0; k < count; k++) {
    const outer = 1 - k / count
    const middle = (1 - outer) * towards
    if (k + 1 === count) {
      const core = tubeLightOver(tangent, side, middle - outer, middle + outer)
      bands.push({ outer, plus: core, minus: core, mean: core })
      continue
    }
    const nextOuter = 1 - (k + 1) / count
    const nextMiddle = (1 - nextOuter) * towards
    const plus = tubeLightOver(tangent, side, nextMiddle + nextOuter, middle + outer)
    const minus = tubeLightOver(tangent, side, middle - outer, nextMiddle - nextOuter)
    const mean = meanLight([
      { light: plus, weight: middle + outer - (nextMiddle + nextOuter) },
      { light: minus, weight: nextMiddle - nextOuter - (middle - outer) },
    ])
    bands.push({ outer, plus, minus, mean })
  }
  return bands
}

/** How far a band a share `outer` of a line `width` across is moved towards the highlight, in canvas pixels. */
function nudgeOf(width: number, outer: number): [number, number] {
  const nudge = ((1 - outer) * width) / 2
  // Canvas y runs down the page; the camera's runs up it.
  return [HIGHLIGHT[0] * nudge, -HIGHLIGHT[1] * nudge]
}

/** A point on a tube's centreline: where, which way it runs, and how wide the tube is there. */
interface Station {
  x: number
  y: number
  /** The unit tangent. */
  tx: number
  ty: number
  width: number
}

/**
 * One side of a band of a tube, as a closed subpath: its edge on that side
 * (`side` `1` or `-1`) out and back along the band `inner` of the width in,
 * or along the other side's edge for the band in the middle (`inner` null).
 *
 * A band is a share of the tube's width wherever it is, so it narrows and
 * widens with the tube and meets its neighbour's at the midpoint exactly.
 */
function ribbon(
  ctx: CanvasRenderingContext2D,
  line: Station[],
  outer: number,
  inner: number | null,
  side: 1 | -1,
): void {
  if (inner === null && side === -1) return
  const edge = (station: Station, share: number, which: 1 | -1): [number, number] => {
    const [dx, dy] = nudgeOf(station.width, share)
    const half = (station.width * share) / 2
    return [station.x + dx - station.ty * half * which, station.y + dy + station.tx * half * which]
  }
  line.forEach((station, i) => {
    const [x, y] = edge(station, outer, side)
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  for (let i = line.length - 1; i >= 0; i--) {
    const [x, y] = inner === null ? edge(line[i], outer, -1) : edge(line[i], inner, side)
    ctx.lineTo(x, y)
  }
  ctx.closePath()
}

/** A colour mixed towards another by `t`. */
function mix(colour: Rgb, towards: Rgb, t: number): Rgb {
  if (!(t > 0)) return colour
  return [
    colour[0] + (towards[0] - colour[0]) * t,
    colour[1] + (towards[1] - colour[1]) * t,
    colour[2] + (towards[2] - colour[2]) * t,
  ]
}

/** `0..1` channels as the `rgb()` the page writes, rounded to a byte. */
function css(rgb: Rgb): string {
  const byte = (v: number): number => Math.round(Math.max(0, Math.min(1, v)) * 255)
  return `rgb(${byte(rgb[0])}, ${byte(rgb[1])}, ${byte(rgb[2])})`
}

/**
 * The weight of the rule round a model's cell in an exported figure, in CSS
 * pixels: the map's plot border's (`render/heatmap.ts`), so the two cells of a
 * deck are framed alike.
 */
export const CELL_FRAME_WIDTH = 0.75

/**
 * The cell's edge, as a thin rule round an exported model (§25.7).
 *
 * A model zoomed past its cell is cut by the cell's edge, and on screen the
 * cell's own border says where the cut is. Exported without one it floats on
 * the page with a straight side sliced off it for no visible reason — so every
 * export draws the edge: the deck's figure, the card's PNG and PDF and the
 * clipboard. Inset by half its width, so the whole of the line is on the page
 * rather than half of it cut by the page's own edge.
 */
export function drawCellFrame(
  ctx: CanvasRenderingContext2D,
  box: { width: number; height: number },
  colour: string,
  width: number,
): void {
  ctx.save()
  ctx.setLineDash([])
  ctx.strokeStyle = colour
  ctx.lineWidth = width
  ctx.strokeRect(width / 2, width / 2, box.width - width, box.height - width)
  ctx.restore()
}

/** A neutral palette for a figure with no page to read one from: the light theme's (§25.3). */
export const PAPER_PALETTE: PainterPalette = {
  background: '#ffffff',
  ink: '#17181a',
  halo: '#ffffff',
  line: '#54565a',
  backdrop: LIGHT_BACKDROP,
  plain: '#ffffff',
}

/**
 * What a model is drawn on (§25.3): the palette's backdrop, or with the
 * style's backdrop off its plain ground — which is then the colour the far
 * side fades into too. One choice for both pictures, made from the style, so
 * the GPU's ground and the page's cannot disagree about it.
 */
export function groundOf(style: Pick<StructureStyle, 'backdrop'>, palette: PainterPalette): Backdrop {
  return style.backdrop ? palette.backdrop : plainBackdrop(palette.plain)
}

/** What the painter draws a bead it knows nothing about in. */
export const PAINTER_UNSET = UNSET_COLOUR
