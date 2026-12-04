/**
 * The model's corner key, as an exported figure carries it (§25.5, §25.7).
 *
 * The cell's key is DOM — its swatches are colour pickers, its names buttons,
 * a track's two ends boxes to type into — so the GPU's picture never had it,
 * and neither had the painter's: a model coloured by ATAC, by its sequences or
 * by a compartment call left as a PNG or a PDF of colours nobody could name,
 * on a deck whose map beside it carried its own key into the same figure. So
 * this is the key a second time, for paper, as `render/legend.ts`'s
 * `drawKey` is the map's: what must match the screen is the *content* — the
 * same title, the same rows in the same order, a ghosted sequence or a hidden
 * mark as faint — and the drawing is the map's figure key's, so the two keys
 * of one deck read alike. In the corner the screen has it in, bottom left.
 *
 * {@link figureKeyOf} decides the content from what the cell's key is painted
 * from (`StructurePanel.paintKey`), and {@link drawFigureKey} draws it through
 * the same `VectorTarget` subset the painter keeps to, so one call serves the
 * PNG, the PDF and a deck's cell of either. The rows are capped where the
 * screen's are, by the constants both read.
 */

import { describeMark, isShown, type ManualMark } from '../annotations/manual'
import { STRUCTURE_COLOUR_HAPLOTYPE, STRUCTURE_COLOUR_MARKS, STRUCTURE_COLOUR_NAMES } from '../annotations/types'
import { KEY_METRICS, drawKey, measureKey, type KeyContent } from '../render/legend'
import { fmt } from '../units'
import { rampCss, type StructureKey } from './colour'

/** How many sequences the key lists — the screen's and the figure's. */
export const KEY_SEQUENCE_ROWS = 48
/** How many of the reader's marks it lists. */
export const KEY_MARK_ROWS = 48
/** How many levels of any other colouring by category. */
export const KEY_LEVEL_ROWS = 24

/** One row of a key that lists categories: a swatch and its name. */
export interface FigureKeyRow {
  label: string
  colour: string
  /** Drawn faint, as on screen: a ghosted sequence, a hidden mark, a homologue not drawn. */
  faded: boolean
}

/** What the figure's key says. */
export type FigureKey =
  | { kind: 'ramp'; title: string; colormap: string; tint?: string; min: number; max: number }
  | {
      kind: 'rows'
      title: string
      rows: FigureKeyRow[]
      /** One column whatever the count — the marks', whose names are loci. */
      oneColumn: boolean
    }

/** What the cell's key is painted from, besides the colouring's own key. */
export interface FigureKeyContext {
  /** The style's colouring, `sequence`, `marks`, `names:…`, `track:…` and the rest. */
  colourBy: string
  /** The sequences ghosted from the key. */
  ghosted: readonly string[]
  /** The one homologue shown, or `''` for all. */
  haplotype: string
  /** The reader's marks, where the colouring is by them; `null` otherwise. */
  marks: readonly ManualMark[] | null
}

/**
 * The key a figure carries for this colouring, or `null` where the screen
 * shows none — or one with nothing to list: a key that is a title alone is
 * the screen's sentence about where to go next (*no marks yet…*, *choose a
 * model to compare with*), which is an instruction to the reader at the
 * screen and not a fact about the picture.
 */
export function figureKeyOf(key: StructureKey, on: FigureKeyContext): FigureKey | null {
  if (on.colourBy === STRUCTURE_COLOUR_MARKS && on.marks !== null) {
    const rows = on.marks.slice(0, KEY_MARK_ROWS).map((mark) => ({
      label: describeMark(mark),
      colour: mark.colour,
      faded: !isShown(mark),
    }))
    return rows.length === 0 ? null : { kind: 'rows', title: 'manual annotations', rows, oneColumn: true }
  }
  if (key.kind === 'none') return null
  if (key.kind === 'ramp') {
    return {
      kind: 'ramp',
      title: key.title,
      colormap: key.colormap,
      min: key.min,
      max: key.max,
      ...(key.tint === undefined ? {} : { tint: key.tint }),
    }
  }
  const ghosted = new Set(on.ghosted)
  const levels =
    key.title === 'sequence'
      ? key.levels.slice(0, KEY_SEQUENCE_ROWS)
      : on.colourBy.startsWith(STRUCTURE_COLOUR_NAMES)
        ? key.levels
        : key.levels.slice(0, KEY_LEVEL_ROWS)
  const soloed = on.colourBy === STRUCTURE_COLOUR_HAPLOTYPE && on.haplotype !== ''
  const rows = levels.map((level) => ({
    label: level.label,
    colour: level.colour,
    faded: key.title === 'sequence' ? ghosted.has(level.label) : soloed && level.label !== on.haplotype,
  }))
  return rows.length === 0 ? null : { kind: 'rows', title: key.title, rows, oneColumn: false }
}

/** How the key is drawn on a figure: the map's figure key's font, in the picture's own colours. */
export interface FigureKeyStyle {
  font: string
  ink: string
  paper: string
  border: string
}

/** Where the key sits from the cell's edges, as `.structure-key`'s `left` and `bottom` place it. */
export const FIGURE_KEY_INSET = 6

/** A row's height and the air under it, the chip, and the air between two columns, in CSS pixels. */
const ROW = 12
const ROW_GAP = 2
const CHIP = 9
const CHIP_GAP = 4
const COLUMN_GAP = 10
/** How faint a faded row is, the screen's `is-off`. */
const FADED = 0.45
/** How much of the cell the key may stand over before it takes another column (the screen's `max-height`). */
const MAX_SHARE = 0.55

/**
 * Draw the key into the bottom-left corner of a picture `box` CSS pixels
 * across, from the context's origin, and say where it went — `null` where
 * there is nothing to draw.
 */
export function drawFigureKey(
  ctx: CanvasRenderingContext2D,
  box: { width: number; height: number },
  key: FigureKey,
  style: FigureKeyStyle,
): { x: number; y: number; width: number; height: number } | null {
  if (key.kind === 'ramp') return drawRamp(ctx, box, key, style)
  return drawRows(ctx, box, key, style)
}

/** A ramp, as the map's figure key draws one: the title over `lo ▬ hi`. */
function drawRamp(
  ctx: CanvasRenderingContext2D,
  box: { width: number; height: number },
  key: Extract<FigureKey, { kind: 'ramp' }>,
  style: FigureKeyStyle,
): { x: number; y: number; width: number; height: number } {
  const steps = KEY_METRICS.ramp
  const stops = Array.from({ length: steps }, (_, i) => rampCss(key.colormap, i / (steps - 1), key.tint))
  const content: KeyContent = {
    title: key.title,
    lo: key.min,
    hi: key.max,
    // The screen key's numbers, written as it writes them.
    loLabel: fmt.num(key.min),
    hiLabel: fmt.num(key.max),
    loColor: stops[0],
    hiColor: stops[stops.length - 1],
    ramp: stops,
  }
  const { width, height } = measureKey(ctx, content, style.font)
  const top = box.height - FIGURE_KEY_INSET - height
  return drawKey(ctx, FIGURE_KEY_INSET + width, top, content, {
    font: style.font,
    textColor: style.ink,
    background: style.paper,
    borderColor: style.border,
  })
}

/**
 * A key of categories: the title, then a swatch and a name a row, in one
 * column to seven rows, two from eight and three from seventeen — the
 * screen's columns (`.structure-key` in the stylesheet) — and more where the
 * rows would otherwise stand over more of the model than the screen lets its
 * key, which scrolls where paper cannot. Filled row by row, as the screen's
 * grid is; a name too long for its column is cut with an ellipsis.
 */
function drawRows(
  ctx: CanvasRenderingContext2D,
  box: { width: number; height: number },
  key: Extract<FigureKey, { kind: 'rows' }>,
  style: FigureKeyStyle,
): { x: number; y: number; width: number; height: number } | null {
  const m = KEY_METRICS
  const count = key.rows.length
  if (count === 0) return null
  const titleFont = `${m.titleSize}px ${style.font}`
  const rowFont = `${m.valueSize}px ${style.font}`
  const widest = Math.max(1, box.width - FIGURE_KEY_INSET * 2)

  ctx.save()
  ctx.font = rowFont
  const natural = key.rows.map((row) => ctx.measureText(row.label).width)
  const heightOf = (columns: number): number =>
    m.padding * 2 + m.titleSize + m.lineGap + Math.ceil(count / columns) * (ROW + ROW_GAP) - ROW_GAP
  /** The room each column's names have: its widest, capped so the key fits the picture. */
  const namesOf = (columns: number): number[] => {
    const cap = (widest - m.padding * 2 - (columns - 1) * COLUMN_GAP) / columns - CHIP - CHIP_GAP
    return Array.from({ length: columns }, (_, column) => {
      let name = 0
      for (let i = column; i < count; i += columns) name = Math.max(name, natural[i])
      return Math.max(0, Math.min(name, cap))
    })
  }
  const widthOf = (columns: number): number =>
    namesOf(columns).reduce((sum, name) => sum + CHIP + CHIP_GAP + name, 0) +
    (columns - 1) * COLUMN_GAP +
    m.padding * 2

  let columns = key.oneColumn ? 1 : count >= 17 ? 3 : count >= 8 ? 2 : 1
  columns = Math.min(columns, count)
  while (
    columns < count &&
    heightOf(columns) > box.height * MAX_SHARE &&
    widthOf(columns + 1) <= widest &&
    heightOf(columns + 1) < heightOf(columns)
  ) {
    columns++
  }
  const names = namesOf(columns)
  ctx.font = titleFont
  const titleWidth = Math.min(ctx.measureText(key.title).width, widest - m.padding * 2)
  const width = Math.min(widest, Math.max(widthOf(columns), titleWidth + m.padding * 2))
  const height = heightOf(columns)
  const x = FIGURE_KEY_INSET
  const y = box.height - FIGURE_KEY_INSET - height

  ctx.setLineDash([])
  ctx.globalAlpha = 1
  ctx.fillStyle = style.paper
  ctx.fillRect(x, y, width, height)
  ctx.strokeStyle = style.border
  ctx.lineWidth = 1
  ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1)

  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = style.ink
  ctx.fillText(fitted(ctx, key.title, width - m.padding * 2), x + m.padding, y + m.padding)

  ctx.font = rowFont
  ctx.textBaseline = 'middle'
  const lefts: number[] = []
  let along = x + m.padding
  for (const name of names) {
    lefts.push(along)
    along += CHIP + CHIP_GAP + name + COLUMN_GAP
  }
  const firstRow = y + m.padding + m.titleSize + m.lineGap
  key.rows.forEach((row, i) => {
    const column = i % columns
    const left = lefts[column]
    const middle = firstRow + Math.floor(i / columns) * (ROW + ROW_GAP) + ROW / 2
    ctx.globalAlpha = row.faded ? FADED : 1
    ctx.fillStyle = row.colour
    ctx.beginPath()
    ctx.arc(left + CHIP / 2, middle, CHIP / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = style.ink
    ctx.fillText(fitted(ctx, row.label, names[column]), left + CHIP + CHIP_GAP, middle)
  })
  ctx.restore()
  return { x, y, width, height }
}

/**
 * `text` in the context's font, cut with an ellipsis to `room` pixels where it
 * is wider — by more than the half pixel two measurements of one word can
 * differ by once they have been added and taken away again.
 */
function fitted(ctx: CanvasRenderingContext2D, text: string, room: number): string {
  if (ctx.measureText(text).width <= room + 0.5) return text
  const characters = [...text]
  for (let keep = characters.length - 1; keep > 0; keep--) {
    const cut = `${characters.slice(0, keep).join('').trimEnd()}…`
    if (ctx.measureText(cut).width <= room) return cut
  }
  return '…'
}
