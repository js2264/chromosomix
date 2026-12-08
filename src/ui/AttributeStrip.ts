/**
 * The attribute strip (§8.24): what each track is, as a column of coloured
 * cells per drawn attribute, between the track names and the data.
 *
 * IGV's sample information drawn the way this app draws everything else: on
 * the canvas, so it is in the PNG and the PDF as it is on screen, and with a
 * key under a saved figure, since a figure on paper has no tooltip. Over the
 * cells on screen lies a layer of buttons — the tooltip, the click that ticks a
 * value's tracks and the press on a column's name that opens its menu — kept in
 * step with the canvas each frame, as the lanes' own controls are
 * (`LaneControls.ts`).
 *
 * The 1D browser is the one surface that draws it: beside a map the corners
 * are the names' (§8.8), and the Attributes card, the pills and the table say
 * the same there.
 */

import { attributeOf, valuesOf, type Attributes } from '../annotations/attributes'
import type { AttributeSettings } from '../annotations/attributeSettings'
import { idsOfValue, tickValue, trackColoursOf, tracksWord } from '../annotations/attributeVerbs'
import type { AnnotationStore } from '../annotations/store'
import type { AnnotationEntry } from '../annotations/types'
import { el } from './dom'
import { scaleFont, scaleLength } from './textScale'

/** A cell's width; a lane's height is its height. */
export const STRIP_CELL = 12
/** The space between two columns of cells. */
export const STRIP_GAP = 3
/** The space after the last column, before the handles' room. */
export const STRIP_RIGHT = 7
/** A column's name, written up it above the first lane. */
const HEAD_FONT = '600 10px system-ui, sans-serif'
/** The key under a saved figure. */
const KEY_FONT = '10px system-ui, sans-serif'
const KEY_NAME_FONT = '600 10px system-ui, sans-serif'

/** One drawn attribute: its name, and each value's colour and count. */
export interface StripColumn {
  name: string
  colours: ReadonlyMap<string, string>
  counts: ReadonlyMap<string, number>
}

/** What the strip draws, and how wide it is. */
export interface StripPlan {
  columns: StripColumn[]
  width: number
}

/** Every holder an attribute's legend counts: the tracks, then the maps. */
export function attributeHolders(
  store: AnnotationStore,
  settings: AttributeSettings,
): Array<Attributes | undefined> {
  return [...store.entries.map((entry) => entry.attributes), ...Object.values(settings.mapAttributes())]
}

/**
 * One attribute's values over every holder, in the legend's order, with their
 * colours and counts — the colours the tracks show, where `store`'s tracks are
 * coloured by it.
 */
export function columnOf(
  name: string,
  holders: ReadonlyArray<Attributes | undefined>,
  settings: AttributeSettings,
  store?: AnnotationStore,
): StripColumn {
  const values = valuesOf(holders, name)
  return {
    name,
    colours: settings.coloursFor(
      name,
      values.map((each) => each.value),
      store === undefined ? null : trackColoursOf(store, name),
    ),
    counts: new Map(values.map((each) => [each.value, each.count])),
  }
}

/**
 * The strip for these lanes, or `null` when it has nothing to draw: the drawn
 * attributes (§8.24) that at least one of the tracks shown holds — a column
 * every shown track leaves empty is a header over nothing.
 */
export function planStrip(
  store: AnnotationStore,
  settings: AttributeSettings,
  shown: readonly AnnotationEntry[],
): StripPlan | null {
  const holders = attributeHolders(store, settings)
  const names = settings
    .drawnFor(holders)
    .filter((name) => shown.some((entry) => attributeOf(entry.attributes, name) !== undefined))
  if (names.length === 0) return null
  const columns = names.map((name) => columnOf(name, holders, settings, store))
  return { columns, width: columns.length * STRIP_CELL + (columns.length - 1) * STRIP_GAP + STRIP_RIGHT }
}

/** A lane as the strip sees it: the tracks drawn in it, and where it is across the stack. */
export interface StripLane {
  entries: readonly AnnotationEntry[]
  acrossFrom: number
  thickness: number
}

/** A cell drawn, for the layer of buttons over it. */
export interface StripCell {
  name: string
  value: string
  box: [number, number, number, number]
}

/** A column's name drawn, for the button that opens its menu. */
export interface StripHead {
  name: string
  box: [number, number, number, number]
}

/**
 * Draw the strip beside these lanes, its first column at `x0`, and say where
 * each cell and each name went.
 *
 * A lane holding several tracks — an overlaid group (§8.1) — divides its cell
 * between them, top to bottom in the lane's order, so the cell says what each
 * of them is rather than what the first is.
 */
export function paintStrip(
  ctx: CanvasRenderingContext2D,
  plan: StripPlan,
  lanes: readonly StripLane[],
  x0: number,
  ink: string,
): { cells: StripCell[]; heads: StripHead[] } {
  const cells: StripCell[] = []
  const heads: StripHead[] = []
  if (lanes.length === 0) return { cells, heads }
  ctx.save()
  let top = Number.POSITIVE_INFINITY
  for (const lane of lanes) {
    top = Math.min(top, lane.acrossFrom)
    const share = (lane.thickness - 2) / Math.max(1, lane.entries.length)
    plan.columns.forEach((column, at) => {
      const x = x0 + at * (STRIP_CELL + STRIP_GAP)
      lane.entries.forEach((entry, part) => {
        const value = attributeOf(entry.attributes, column.name)
        if (value === undefined) return
        const y = lane.acrossFrom + 1 + part * share
        ctx.fillStyle = column.colours.get(value) ?? '#c8c8c8'
        ctx.globalAlpha = 1
        ctx.fillRect(x, y, STRIP_CELL, Math.max(1, share - (lane.entries.length > 1 ? 1 : 0)))
        cells.push({ name: column.name, value, box: [x, y, STRIP_CELL, share] })
      })
    })
  }
  if (Number.isFinite(top)) {
    ctx.font = scaleFont(HEAD_FONT)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = ink
    ctx.globalAlpha = 0.8
    // Up from above the first lane, as far as the top edge less a hair: the
    // ruler's height is all the room a name has, and a word cut is worse.
    const room = Math.max(0, top - 8)
    plan.columns.forEach((column, at) => {
      const x = x0 + at * (STRIP_CELL + STRIP_GAP) + STRIP_CELL / 2
      const text = fitText(ctx, column.name, room)
      if (text === '') return
      ctx.save()
      ctx.translate(x, top - 6)
      ctx.rotate(-Math.PI / 2)
      ctx.fillText(text, 0, 0)
      ctx.restore()
      const length = ctx.measureText(text).width
      heads.push({ name: column.name, box: [x - STRIP_CELL / 2, top - 6 - length, STRIP_CELL, length] })
    })
  }
  ctx.restore()
  return { cells, heads }
}

/** `text` cut with an ellipsis to fit `room` pixels, or nothing when not even that fits. */
function fitText(ctx: CanvasRenderingContext2D, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text
  for (let end = text.length - 1; end > 0; end--) {
    const cut = `${text.slice(0, end)}…`
    if (ctx.measureText(cut).width <= room) return cut
  }
  return ''
}

/** One run of the key: a column's name, or a value with its colour. */
interface KeyRun {
  text: string
  colour?: string
  x: number
}

/** The key laid out for a width: its lines, and how tall they stand. */
export interface StripKey {
  lines: KeyRun[][]
  height: number
}

/**
 * The key a saved figure gains under its picture (§8.24): a line per drawn
 * attribute naming its values beside their colours, carried onto another line
 * when a line is full.
 */
export function layoutKey(ctx: CanvasRenderingContext2D, plan: StripPlan, width: number): StripKey {
  const line = scaleLength(16)
  const swatch = scaleLength(9)
  const lines: KeyRun[][] = []
  const right = Math.max(120, width - 6)
  for (const column of plan.columns) {
    ctx.font = scaleFont(KEY_NAME_FONT)
    const head = `${column.name}:`
    let current: KeyRun[] = [{ text: head, x: 4 }]
    let x = 4 + ctx.measureText(head).width + 8
    const indent = x
    ctx.font = scaleFont(KEY_FONT)
    for (const [value, colour] of column.colours) {
      const need = swatch + 4 + ctx.measureText(value).width
      if (x + need > right && current.length > 1) {
        lines.push(current)
        current = []
        x = indent
      }
      current.push({ text: value, colour, x })
      x += need + 10
    }
    lines.push(current)
  }
  return { lines, height: lines.length === 0 ? 0 : lines.length * line + 8 }
}

/** Draw the key with its top at `y`. */
export function paintKey(ctx: CanvasRenderingContext2D, key: StripKey, y: number, ink: string): void {
  const line = scaleLength(16)
  const swatch = scaleLength(9)
  ctx.save()
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.globalAlpha = 1
  key.lines.forEach((runs, at) => {
    const middle = y + 4 + at * line + line / 2
    for (const run of runs) {
      if (run.colour === undefined) {
        ctx.font = scaleFont(KEY_NAME_FONT)
        ctx.fillStyle = ink
        ctx.fillText(run.text, run.x, middle)
        continue
      }
      ctx.fillStyle = run.colour
      ctx.fillRect(run.x, middle - swatch / 2, swatch, swatch)
      ctx.font = scaleFont(KEY_FONT)
      ctx.fillStyle = ink
      ctx.fillText(run.text, run.x + swatch + 4, middle)
    }
  })
  ctx.restore()
}

/** What the layer of buttons over the strip needs from the view it lies on. */
export interface StripControlsHost {
  store: AnnotationStore
  settings: AttributeSettings
  /** Open an attribute's menu at a point on the page. */
  openMenu(name: string, x: number, y: number): void
}

/**
 * The buttons over the strip: a cell's tooltip and its click, a column name's
 * menu. Rebuilt only when what is drawn changes, and moved every frame, on
 * `LaneControls`' rule.
 */
export class StripControls {
  private signature = ''

  constructor(
    private readonly layer: HTMLElement,
    private readonly host: StripControlsHost,
  ) {}

  sync(cells: readonly StripCell[], heads: readonly StripHead[]): void {
    // A cell's count is part of what it says: a track not drawn taking the
    // value changes its tooltip, and none of the cells drawn.
    const counts = new Map<string, number>()
    const countOf = (cell: StripCell): number => {
      const key = `${cell.name}\u0000${cell.value}`
      let count = counts.get(key)
      if (count === undefined) {
        count = idsOfValue(this.host.store, cell.name, cell.value).length
        counts.set(key, count)
      }
      return count
    }
    const signature = [
      ...heads.map((head) => `h:${head.name}`),
      ...cells.map((cell) => `c:${cell.name}=${cell.value}#${countOf(cell)}`),
    ].join('|')
    if (signature !== this.signature) {
      this.signature = signature
      this.layer.replaceChildren(
        ...heads.map((head) => this.headButton(head)),
        ...cells.map((cell) => this.cellButton(cell, countOf(cell))),
      )
    }
    const nodes = this.layer.children
    const boxes = [...heads.map((head) => head.box), ...cells.map((cell) => cell.box)]
    boxes.forEach(([x, y, width, height], at) => {
      const node = nodes[at]
      if (!(node instanceof HTMLElement)) return
      node.style.left = `${x}px`
      node.style.top = `${y}px`
      node.style.width = `${width}px`
      node.style.height = `${Math.max(2, height)}px`
    })
  }

  clear(): void {
    if (this.signature === '') return
    this.signature = ''
    this.layer.replaceChildren()
  }

  private headButton(head: StripHead): HTMLElement {
    const button = el('button', {
      class: 'attribute-strip-head',
      type: 'button',
      title: `${head.name}: sort, colour, group or name the tracks by it`,
      attrs: { 'aria-label': `${head.name}: what to do with it` },
    })
    button.addEventListener('click', (event) => {
      event.stopPropagation()
      const box = button.getBoundingClientRect()
      this.host.openMenu(head.name, box.right, box.top)
    })
    return button
  }

  private cellButton(cell: StripCell, count: number): HTMLElement {
    const button = el('button', {
      class: 'attribute-strip-cell',
      type: 'button',
      title:
        `${cell.name}: ${cell.value} · ${tracksWord(count)}\n` +
        `Click to tick its tracks on the Tracks card, ⇧-click to add them to what is ticked.`,
      attrs: { 'aria-label': `${cell.name}: ${cell.value}. Tick its tracks` },
    })
    button.addEventListener('click', (event) => {
      event.stopPropagation()
      tickValue(this.host.store, cell.name, cell.value, event.shiftKey)
    })
    return button
  }
}
