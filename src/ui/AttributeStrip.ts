/**
 * The attribute strip (§8.24): what each track is, as a column of coloured
 * cells per drawn attribute, before the data.
 *
 * IGV's sample information drawn the way this app draws everything else: on
 * the canvas, so it is in the PNG and the PDF as it is on screen, and with a
 * key under a saved figure, since a figure on paper has no tooltip. Over the
 * cells on screen lies a layer of buttons — the tooltip, the click that ticks a
 * value's tracks, the press on a column's name that sorts the tracks by it and
 * the right-click that opens its menu — kept in step with the canvas each
 * frame, as the lanes' own controls are (`LaneControls.ts`). They show, too,
 * what a click would tick and what is ticked: the screen's alone.
 *
 * Drawn under a switch of its own, the *attribute strip*: in the 1D browser
 * after the names' column, or alone before the handles where the names stand
 * over the tracks; beside a map in the corner each stack's names stand in, or
 * would (§8.8, `AnnotationLanes.ts`) — the columns' names written past the
 * stack's end that has room for them.
 */

import { attributeKey, attributeOf, valuesOf, type Attributes } from '../annotations/attributes'
import type { AttributeSettings } from '../annotations/attributeSettings'
import {
  cycleSort,
  idsOfValue,
  sortedBy,
  tickValue,
  trackColoursOf,
  tracksWord,
  type SortDirection,
} from '../annotations/attributeVerbs'
import type { AnnotationStore } from '../annotations/store'
import type { AnnotationEntry } from '../annotations/types'
import { el } from './dom'
import { getTextScale, scaleFont, scaleLength } from './textScale'

/**
 * A cell's width; a lane's height is its height. Eight pixels, which was
 * twelve: a mark of colour reads at that width, and the strip is room taken
 * from the data, on every lane, all the way down.
 */
export const STRIP_CELL = 8
/** The space between two columns of cells. */
export const STRIP_GAP = 2
/** The space after the last column, before the handles' room. */
export const STRIP_RIGHT = 7
/**
 * A column's name, written up it above the first lane, at nine pixels: a pixel
 * under the lanes' own writing, so that two names a column apart, ten pixels,
 * do not touch.
 */
const HEAD_PX = 9
/** Between the lanes and the start of a column's name. */
const HEAD_GAP = 6
/** The arrow after the name the tracks stand sorted by, on screen: its width, and the air before it. */
const ARROW = 7
const ARROW_GAP = 4
/**
 * The longest a column's name runs out from a stack beside a map before it is
 * cut: the room it takes is the panel's, past the stack, on every map of a deck.
 */
export const HEAD_MAX = 72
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

/**
 * A lane as the strip sees it: the tracks drawn in it, and the band it takes
 * across the stack, in canvas pixels — from its top in a stack of lanes laid
 * down the page, from its left in one laid across it.
 */
export interface StripLane {
  entries: readonly AnnotationEntry[]
  acrossFrom: number
  thickness: number
}

/**
 * Where the strip stands beside a stack (§8.24).
 *
 * In the 1D browser the lanes run along x, stacked down the page, and the
 * columns of cells stand between the names and the data with their names
 * written up above the first lane. Beside a map a stack's lanes run along
 * either axis, so a column of cells is a *row* of them down the map's side,
 * and the names are written past whichever end of the stack has the room:
 * the first lane in the browser, where the ruler is; the stack's outer end
 * beside a map, where nothing else is.
 */
export interface StripPlacement {
  /** Lanes that run along x, stacked down the page; else along y, stacked across it. */
  horizontal: boolean
  /** Where the first column of cells starts, along the lanes. */
  from: number
  /** Which end of the stack the columns' names are written past: before its first lane, or after its last. */
  head: 'before' | 'after'
  /** How long a name may run, out from the stack. */
  room: number
}

/** A cell drawn, for the layer of buttons over it. */
export interface StripCell {
  name: string
  value: string
  /** The track it is drawn for, which the layer draws faint while others are ticked. */
  id: string
  box: [number, number, number, number]
}

/** A column's name drawn, for the button that sorts by it. */
export interface StripHead {
  name: string
  box: [number, number, number, number]
}

/** The tracks' sort by the strip's names, to mark on screen; never in a figure. */
export interface StripSorted {
  name: string
  direction: SortDirection
}

/**
 * How much the text scale in force grows the columns' names: as much as it
 * grows the rest of the writing, up to their own size and never past it. The
 * writing grows and the columns do not — they are the strip's geometry, and
 * its width is taken from the data — so a name past nine pixels would run into
 * its neighbour's, ten pixels away.
 */
function headScale(): number {
  return Math.min(1, getTextScale())
}

/** The columns' names' font, at {@link headScale}. */
export function headFont(): string {
  return `600 ${Math.round(HEAD_PX * headScale() * 10) / 10}px system-ui, sans-serif`
}

/** How much room the longest of the columns' names takes out from a stack, the gap before it included. */
export function headRoom(ctx: CanvasRenderingContext2D, plan: StripPlan, cap = HEAD_MAX): number {
  ctx.save()
  ctx.font = headFont()
  const longest = Math.max(0, ...plan.columns.map((column) => ctx.measureText(column.name).width))
  ctx.restore()
  // The arrow's room too, so marking the sort does not cut the name it marks,
  // nor sorting move the map beside it.
  return Math.ceil(HEAD_GAP + Math.min(Math.round(cap * headScale()), longest) + ARROW_GAP + ARROW + 2)
}

/** A context to measure with off screen; asked again while none is to be had. */
let measuring: CanvasRenderingContext2D | null = null

/**
 * {@link headRoom} where there is no context in hand: what a stack beside a
 * map asks of every measure of itself. A document with no 2D context — a
 * test's — is answered at six pixels a character, the font's own average.
 */
export function headRoomOf(plan: StripPlan, cap = HEAD_MAX): number {
  measuring ??= document.createElement('canvas').getContext('2d')
  if (measuring !== null) return headRoom(measuring, plan, cap)
  const longest = Math.max(0, ...plan.columns.map((column) => column.name.length * 6 * headScale()))
  return Math.ceil(HEAD_GAP + Math.min(Math.round(cap * headScale()), longest) + ARROW_GAP + ARROW + 2)
}

/** How far a column's name may run in a band {@link headRoom} measured: the band, less the gap before it and a hair. */
export function headTextRoom(band: number): number {
  return Math.max(0, band - HEAD_GAP - 2)
}

/**
 * Draw the strip beside these lanes and say where each cell and each name
 * went.
 *
 * A lane holding several tracks — an overlaid group (§8.1) — divides its cell
 * between them, in the lane's order down or across it, so the cell says what
 * each of them is rather than what the first is.
 */
export function paintStrip(
  ctx: CanvasRenderingContext2D,
  plan: StripPlan,
  lanes: readonly StripLane[],
  placement: StripPlacement,
  ink: string,
  sorted: StripSorted | null = null,
): { cells: StripCell[]; heads: StripHead[] } {
  const cells: StripCell[] = []
  const heads: StripHead[] = []
  if (lanes.length === 0) return { cells, heads }
  const { horizontal, from } = placement
  ctx.save()
  let low = Number.POSITIVE_INFINITY
  let high = Number.NEGATIVE_INFINITY
  for (const lane of lanes) {
    low = Math.min(low, lane.acrossFrom)
    high = Math.max(high, lane.acrossFrom + lane.thickness)
    const share = (lane.thickness - 2) / Math.max(1, lane.entries.length)
    plan.columns.forEach((column, at) => {
      const along = from + at * (STRIP_CELL + STRIP_GAP)
      lane.entries.forEach((entry, part) => {
        const value = attributeOf(entry.attributes, column.name)
        if (value === undefined) return
        const across = lane.acrossFrom + 1 + part * share
        const span = Math.max(1, share - (lane.entries.length > 1 ? 1 : 0))
        ctx.fillStyle = column.colours.get(value) ?? '#c8c8c8'
        ctx.globalAlpha = 1
        const box: [number, number, number, number] = horizontal
          ? [along, across, STRIP_CELL, span]
          : [across, along, span, STRIP_CELL]
        ctx.fillRect(...box)
        // The button over it takes the whole share, the gap between two tracks' cells included.
        const hit: [number, number, number, number] = horizontal
          ? [along, across, STRIP_CELL, share]
          : [across, along, share, STRIP_CELL]
        cells.push({ name: column.name, value, id: entry.id, box: hit })
      })
    })
  }
  if (Number.isFinite(low)) {
    ctx.font = headFont()
    ctx.textBaseline = 'middle'
    ctx.fillStyle = ink
    ctx.globalAlpha = 0.8
    const before = placement.head === 'before'
    // Where the names start, out from the stack, and which way they run.
    const start = before ? low - HEAD_GAP : high + HEAD_GAP
    const out = before ? -1 : 1
    plan.columns.forEach((column, at) => {
      const middle = from + at * (STRIP_CELL + STRIP_GAP) + STRIP_CELL / 2
      const arrow = sorted !== null && attributeKey(sorted.name) === attributeKey(column.name)
      const text = fitText(ctx, column.name, Math.max(0, placement.room - (arrow ? ARROW + ARROW_GAP : 0)))
      if (text === '' && !arrow) return
      const length = text === '' ? 0 : ctx.measureText(text).width
      ctx.save()
      if (horizontal) {
        // Up the column above the first lane, as the browser's always were;
        // down it under the last, beside a map — read from the stack outward.
        ctx.translate(middle, start)
        ctx.rotate(before ? -Math.PI / 2 : Math.PI / 2)
        ctx.textAlign = 'left'
        ctx.fillText(text, 0, 0)
      } else {
        ctx.textAlign = before ? 'right' : 'left'
        ctx.fillText(text, start, middle)
      }
      ctx.restore()
      // The arrow past the end of the name, upright whichever way the name
      // runs: up for the legend's order, down for its reverse.
      const tip = start + out * (length + (length > 0 ? ARROW_GAP : 0) + ARROW / 2)
      if (arrow && sorted !== null) {
        const [x, y] = horizontal ? [middle, tip] : [tip, middle]
        ctx.save()
        ctx.globalAlpha = 1
        ctx.beginPath()
        const half = ARROW / 2
        const rise = sorted.direction === 'up' ? -1 : 1
        ctx.moveTo(x - half, y - (rise * half) / 1.4)
        ctx.lineTo(x + half, y - (rise * half) / 1.4)
        ctx.lineTo(x, y + (rise * half) / 1.4)
        ctx.closePath()
        ctx.fill()
        ctx.restore()
      }
      const reach = length + (arrow ? (length > 0 ? ARROW_GAP : 0) + ARROW : 0)
      const near = before ? start - reach : start
      heads.push({
        name: column.name,
        box: horizontal
          ? [middle - STRIP_CELL / 2, near, STRIP_CELL, reach]
          : [near, middle - STRIP_CELL / 2, reach, STRIP_CELL],
      })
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
 * What the pointer is over in the strips of one store's tracks, and the strips
 * that show it (§8.24).
 *
 * One for every strip of the store — a map's four stacks, the browser's one —
 * because a click on a cell ticks its value's tracks wherever they are drawn,
 * and the preview of that click is only true if every strip shows it.
 */
interface StripPointer {
  /** The cell under the pointer, by what it says; `null` for none. */
  over: { name: string; value: string } | null
  /** That cell has been clicked since the pointer came to it: its outline is put away. */
  pressed: boolean
  readonly members: Set<StripControls>
  /** Stop hearing the store's ticks. */
  off(): void
}

const pointers = new WeakMap<AnnotationStore, StripPointer>()

/**
 * The buttons over the strip: a cell's tooltip and its click, a column name's
 * sort and its menu. Rebuilt only when what is drawn changes, and moved every
 * frame, on `LaneControls`' rule.
 *
 * They are where the strip says what a click on it does, on screen and never in
 * a figure. Under the pointer a cell and every cell of its value in the column
 * are outlined with a hairline, and the column's other values drawn faint —
 * the tracks a click ticks, and the ones it leaves. Clicked, the outlines go
 * and the faintness stays: while any track is ticked, the cells of the tracks
 * that are not are drawn faint, in every column, whoever ticked them.
 */
export class StripControls {
  private signature = ''
  /** What the last sync laid out: the cells, after as many heads. */
  private cells: readonly StripCell[] = []
  private heads = 0
  private readonly pointer: StripPointer

  constructor(
    private readonly layer: HTMLElement,
    private readonly host: StripControlsHost,
  ) {
    let pointer = pointers.get(host.store)
    if (pointer === undefined) {
      const made: StripPointer = { over: null, pressed: false, members: new Set(), off: () => {} }
      // Ticks from anywhere — a cell, a pill, the Tracks card's own boxes —
      // change which cells are drawn faint, and change no picture.
      made.off = host.store.subscribeTicks(() => {
        for (const member of made.members) member.paintState()
      })
      pointers.set(host.store, made)
      pointer = made
    }
    pointer.members.add(this)
    this.pointer = pointer
  }

  /**
   * Lay the buttons over what the paint drew. `offset` converts the canvas's
   * own pixels into the layer's — none in the browser, whose layer lies over
   * its canvas; a stack's place in the grid beside a map, as `LaneControls`
   * takes it.
   */
  sync(
    cells: readonly StripCell[],
    heads: readonly StripHead[],
    offset: { left: number; top: number } = { left: 0, top: 0 },
  ): void {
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
    // Which name the tracks stand sorted by, so its button says what a press
    // on it does next.
    const sorted = sortedBy(this.host.store)
    const stateOf = (name: string): SortDirection | null =>
      sorted !== null && attributeKey(sorted.name) === attributeKey(name) ? sorted.direction : null
    const signature = [
      ...heads.map((head) => `h:${head.name}:${stateOf(head.name) ?? ''}`),
      ...cells.map((cell) => `c:${cell.name}=${cell.value}#${countOf(cell)}`),
    ].join('|')
    if (signature !== this.signature) {
      this.signature = signature
      this.layer.replaceChildren(
        ...heads.map((head) => this.headButton(head, stateOf(head.name))),
        ...cells.map((cell) => this.cellButton(cell, countOf(cell))),
      )
    }
    // Which track each cell is drawn for, as of this paint: the buttons are
    // kept while their signature holds, and two tracks of one value can trade
    // places under them.
    this.cells = cells
    this.heads = heads.length
    const nodes = this.layer.children
    const boxes = [...heads.map((head) => head.box), ...cells.map((cell) => cell.box)]
    boxes.forEach(([x, y, width, height], at) => {
      const node = nodes[at]
      if (!(node instanceof HTMLElement)) return
      node.style.left = `${offset.left + x}px`
      node.style.top = `${offset.top + y}px`
      node.style.width = `${width}px`
      node.style.height = `${Math.max(2, height)}px`
    })
    this.paintState()
  }

  clear(): void {
    this.cells = []
    this.heads = 0
    if (this.signature === '') return
    this.signature = ''
    this.layer.replaceChildren()
  }

  /** Stop showing the store's pointer and ticks: the view this layer is on has gone. */
  destroy(): void {
    this.pointer.members.delete(this)
    if (this.pointer.members.size > 0) return
    this.pointer.off()
    if (pointers.get(this.host.store) === this.pointer) pointers.delete(this.host.store)
  }

  /**
   * Show the pointer's cell and the ticks on the buttons ({@link StripControls}):
   * a class each, which the stylesheet draws — `is-match` a hairline round the
   * cell, `is-faint` the page laid over it.
   */
  private paintState(): void {
    const { over, pressed } = this.pointer
    const { store } = this.host
    const ticked = store.ticked
    // A tick of a track that has gone is no tick: until the Tracks card prunes
    // it, it would have drawn every cell faint.
    const ticking = ticked.size > 0 && store.entries.some((entry) => ticked.has(entry.id))
    const nodes = this.layer.children
    this.cells.forEach((cell, at) => {
      const node = nodes[this.heads + at]
      if (!(node instanceof HTMLElement)) return
      // The preview, in the column under the pointer until it is clicked; the
      // ticks everywhere else.
      const previewing = over !== null && !pressed && attributeKey(over.name) === attributeKey(cell.name)
      const match = previewing && over.value === cell.value
      const faint = previewing ? !match : ticking && !ticked.has(cell.id)
      node.classList.toggle('is-match', match)
      node.classList.toggle('is-faint', faint)
    })
  }

  /** Put the pointer on a cell, or on none, in every strip of the store. */
  private point(over: { name: string; value: string } | null, pressed = false): void {
    this.pointer.over = over
    this.pointer.pressed = pressed
    for (const member of this.pointer.members) member.paintState()
  }

  private headButton(head: StripHead, sorted: SortDirection | null): HTMLElement {
    const next =
      sorted === null
        ? 'sort the tracks by it'
        : sorted === 'up'
          ? 'the tracks are sorted by it; sort them the other way'
          : 'the tracks are sorted by it, the other way; put them back in their order'
    const button = el('button', {
      class: 'attribute-strip-head',
      type: 'button',
      title:
        `${head.name}: click to sort the tracks by it, again for the reverse, a third time to put them back.\n` +
        `Right-click to colour, group or name them by it.`,
      attrs: { 'aria-label': `${head.name}: ${next}` },
    })
    button.addEventListener('click', (event) => {
      event.stopPropagation()
      const change = cycleSort(this.host.store, this.host.settings, head.name)
      if (change !== null) this.host.settings.noteChange(change)
    })
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault()
      event.stopPropagation()
      // At the pointer for a click; beside the name for the menu key, whose
      // event has no pointer to be at.
      const box = button.getBoundingClientRect()
      const pointer = event.clientX !== 0 || event.clientY !== 0
      this.host.openMenu(head.name, pointer ? event.clientX : box.right, pointer ? event.clientY : box.top)
    })
    return button
  }

  private cellButton(cell: StripCell, count: number): HTMLElement {
    const button = el('button', {
      class: 'attribute-strip-cell',
      type: 'button',
      title:
        `${cell.name}: ${cell.value} · ${tracksWord(count)}\n` +
        `Click to tick its tracks on the Tracks card, again to untick them; ⇧-click to add them to what is ticked.`,
      attrs: { 'aria-label': `${cell.name}: ${cell.value}. Tick its tracks` },
    })
    const at = { name: cell.name, value: cell.value }
    button.addEventListener('pointerenter', () => this.point(at))
    button.addEventListener('pointerleave', () => this.point(null))
    button.addEventListener('click', (event) => {
      event.stopPropagation()
      // The outlines put away before the ticks are, so the strips the tick
      // repaints show the ticks and not the preview of them.
      this.point(at, true)
      const store = this.host.store
      const ids = idsOfValue(store, cell.name, cell.value)
      // A second click on what is ticked unticks it: the faint cells are the
      // strip's to put away, not only the Tracks card's `clear`.
      const again = !event.shiftKey && ids.length === store.ticked.size && ids.every((id) => store.ticked.has(id))
      if (again) store.tick([])
      else tickValue(store, cell.name, cell.value, event.shiftKey)
    })
    return button
  }
}
