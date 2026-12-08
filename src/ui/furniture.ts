/**
 * How much of the window's height is spent on things other than the picture a
 * view is drawn as: a map and its tracks, the map drawn round, a table (§7.2).
 *
 * A square map is as big as the window's height leaves it once everything else
 * on the page has had its share, and so are the circle and the rows of a table.
 * The stylesheet used to write that share as a constant for each of them, such
 * as `14rem`, the tab strip and the `+` edge under a map's frame. A constant is
 * right for one page only: one picture, its heading on one line, nothing over
 * the content. Every other page spent height the constant did not know about,
 * such as the banner offering the last workspace back, the deck's bar and each
 * cell's heading, or a view's heading pushed onto a second line by the columns
 * open beside it. Each of them pushed the picture further down the page, and
 * its foot below the fold: a map's tracks and the `+` edge under them, the
 * gesture that opens a second picture; the bottom of the circle; a table's
 * last rows and the border that says there are no more.
 *
 * So it is measured: how far down the window the picture begins, and how much
 * stands under it. The stylesheet subtracts the result from `100vh` as it
 * subtracted the constant (`--map-furniture`, written on a map's panel body by
 * `MapBox.refit` for the square, the band and the circle alike;
 * `--table-furniture`, written on a table by {@link watchTableFurniture}). A
 * resized window is therefore still followed at once, and the measurement only
 * has to be taken again when something other than the window moves.
 */

import { GRIP_ROOM } from '../render/lane'

/** A length as `getComputedStyle` gives it, in pixels; `0` for one it cannot resolve. */
function px(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * The height spent above and below the map drawn in `picture`, in CSS pixels:
 * the grid of a square map or a band, or the host of the map drawn round (§7.6).
 * `null` where there is nothing to measure it in: a picture that is not inside
 * the content area, or a page that is not laid out (a tab in the background, a
 * panel not mounted yet). The stylesheet's own constant stands for those.
 *
 * **Above** is where the picture begins, with the content area scrolled back to
 * its top. That one number holds the header, the tab strip, any banner over the
 * content, the content's padding, the deck's bar and the view's heading, and
 * whatever is added above them later. In a deck it is the first row's top plus
 * the deepest heading of any map's cell ({@link deckTop}), so every map in the
 * deck has the same budget.
 *
 * **Below** is whatever the content area lays out under the picture, its padding
 * and whatever is under the content area: the status bar, or a scroll bar across
 * it ({@link around}). In a frame (§16.9) it is counted from the bottom of the
 * frame's body rather than from the map's: the `+` edge and the gap above it,
 * and not a second row of cells, since a deck of several rows is taller than the
 * window and scrolling down to the next row is expected. Out of one — the whole
 * metagenome's overview, which is of this file alone — it is counted from the
 * picture's own bottom.
 *
 * **And the tail of a stack beside the map** ({@link sideTail}), which is in the
 * map's own row of the grid but in neither the map's size nor the stacks'
 * budgets above and below it — outside a deck. A deck's floor counts it under
 * every map, beside the stacks below them (`MatrixPanel.reachOn`, §16.8), so
 * the budget it hands them already holds it, and counting it here too took it
 * off the maps twice.
 */
export function mapFurniture(picture: HTMLElement): number | null {
  const content = picture.closest<HTMLElement>('.content')
  if (content === null || picture.getBoundingClientRect().height <= 0) return null
  const deck = picture.closest<HTMLElement>('.deck-grid')
  const cells = deck === null ? [] : mapCells(deck)
  const maps = deck === null ? [picture] : cells.map((cell) => cell.picture)
  const top = deck === null ? picture.getBoundingClientRect().top : deckTop(deck, cells)
  if (top === null) return null
  const frame = picture.closest<HTMLElement>('.deck-frame')
  const body = frame?.querySelector<HTMLElement>(':scope > .deck-frame-body') ?? null
  const spent = around(content, top, body ?? picture)
  // Rounded up, with one pixel to spare: the map's side is rounded to a whole
  // pixel on its way to the stylesheet, and half a pixel too many is enough to
  // give the content area a scroll bar.
  return spent === null ? null : Math.ceil(spent + (deck === null ? sideTail(maps) : 0)) + 1
}

/**
 * The height spent above and below a table in the content area, in CSS pixels
 * — the Genomes, Contigs, Chromosomes and Cells tables a file lands on (§5.1) —
 * or `null` where it is not in the content area or not laid out.
 *
 * The same two numbers as a map's: where the table begins — the header, the tab
 * strip, a banner, the view's heading and the box under it, however many lines
 * the heading wrapped to — and what stands under it. Its rows are what give
 * way, as a map's side does: the table scrolls them inside its border, which
 * then ends in the window rather than under it.
 */
export function tableFurniture(table: HTMLElement): number | null {
  const content = table.closest<HTMLElement>('.content')
  if (content === null || table.getBoundingClientRect().height <= 0) return null
  const spent = around(content, table.getBoundingClientRect().top, table)
  return spent === null ? null : Math.ceil(spent) + 1
}

/**
 * Keep a table's `--table-furniture` measured, which its `max-height` is worked
 * out from; and the function that stops.
 *
 * Measured when the table is first laid out, and again whenever the content
 * area changes size — a banner arriving or going, a note, a breadcrumb on two
 * lines — or the view the table is in does, which is the heading above it
 * wrapping onto another line as a column opens. Writing the property resizes
 * the table and therefore the view, which measures the same number again and
 * writes nothing: the loop stops on its first repeat, as a map's refit does.
 * Observed from the table's own box until it is in the document, since it is
 * built before it is mounted. `changed` is told after each new number, for the
 * rows a taller table uncovers.
 */
export function watchTableFurniture(table: HTMLElement, changed: () => void = () => {}): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  let written = ''
  let watching = false
  const observer = new ResizeObserver(() => {
    const content = table.closest<HTMLElement>('.content')
    if (content !== null && !watching) {
      watching = true
      observer.observe(content)
      if (table.parentElement !== null) observer.observe(table.parentElement)
    }
    const furniture = tableFurniture(table)
    if (furniture === null) return
    const value = `${furniture}px`
    if (value === written) return
    written = value
    table.style.setProperty('--table-furniture', value)
    changed()
  })
  observer.observe(table)
  return () => observer.disconnect()
}

/**
 * The height spent above `top` and under `last` in the window, in CSS pixels;
 * `null` where the content area lays nothing out.
 *
 * Above is `top` with the content area scrolled back to its start: scrolling
 * moves the picture and not the furniture above it. Below is what the content
 * area lays out after `last` ({@link laidOutEnd}), its padding, and the window
 * under the bottom of what the content area shows, which is the status bar and
 * a horizontal scroll bar when there is one.
 */
function around(content: HTMLElement, top: number, last: HTMLElement): number | null {
  const end = laidOutEnd(content)
  if (end === null) return null
  const port = content.getBoundingClientRect()
  if (port.height <= 0) return null
  const shown = port.top + content.clientTop + content.clientHeight
  const above = top + content.scrollTop
  const below =
    end -
    last.getBoundingClientRect().bottom +
    px(getComputedStyle(content).paddingBottom) +
    (window.innerHeight - shown)
  return above + below
}

/**
 * Where what the content area lays out ends: the lowest margin edge of its
 * children, looking through a child that draws no box of its own (a tab's
 * `display: contents` wrapper) to the ones it holds, and past one that is not
 * laid out or is out of the flow.
 */
function laidOutEnd(content: HTMLElement): number | null {
  let end = Number.NEGATIVE_INFINITY
  const visit = (parent: Element): void => {
    for (const child of parent.children) {
      if (!(child instanceof HTMLElement)) continue
      const style = getComputedStyle(child)
      if (style.display === 'contents') {
        visit(child)
        continue
      }
      if (style.display === 'none' || style.position === 'absolute' || style.position === 'fixed') continue
      end = Math.max(end, child.getBoundingClientRect().bottom + px(style.marginBottom))
    }
  }
  visit(content)
  return Number.isFinite(end) ? end : null
}

/**
 * How far a stack of tracks beside a map runs on below it, at most.
 *
 * A stack on the map's left or right is as tall as the map's canvas plus the
 * room its last lane's handle hangs in (`AnnotationLanes.tailFor`), so it makes
 * the map's row of the grid taller than the map by up to {@link GRIP_ROOM}.
 * That is counted in full: how much of it a stack needs depends on the margin
 * the map's canvas keeps under its data, which moves with the labels and the
 * zoom, and a budget that moved with it would resize the map on a pan. Asked
 * of which stacks are shown rather than of how tall their canvases are: those
 * are redrawn after the map is resized, so mid-resize they describe the map
 * before it, and measuring them would make the map chase its own tracks. A map
 * drawn round has none: its tracks are rings inside it.
 */
function sideTail(maps: readonly HTMLElement[]): number {
  const beside = maps.some(
    (map) => map.querySelector(':scope > .lane-left:not(.hidden), :scope > .lane-right:not(.hidden)') !== null,
  )
  return beside ? GRIP_ROOM : 0
}

/** A cell of a deck that holds a map, and the child of it the map is in. */
interface MapCell {
  readonly cell: HTMLElement
  /** The cell's child holding the map, which is what its `auto` margin is on. */
  readonly item: HTMLElement
  /** What the map is drawn in: the grid of the square or the band, or the circle's host. */
  readonly picture: HTMLElement
}

/**
 * What a map is drawn in under `root`, of the two a panel has: the grid of the
 * square or the band, or the host of the circle and the two lines beside it
 * (§7.6) — whichever is shown, since the other is set aside whole.
 */
function pictureIn(root: Element): HTMLElement | null {
  for (const node of root.querySelectorAll<HTMLElement>('.panel-grid, .circle-host')) {
    if (node.getBoundingClientRect().height > 0) return node
  }
  return null
}

/** The cells of a deck whose maps are on screen: every one but a parked lead (§16.9). */
function mapCells(deck: HTMLElement): MapCell[] {
  const cells: MapCell[] = []
  for (const cell of deck.children) {
    if (!(cell instanceof HTMLElement)) continue
    if (!cell.classList.contains('deck-panel') || cell.classList.contains('is-parked')) continue
    const picture = pictureIn(cell)
    if (picture === null) continue
    let item = picture
    while (item.parentElement !== null && item.parentElement !== cell) item = item.parentElement
    cells.push({ cell, item, picture })
  }
  return cells
}

/**
 * Where the maps of a deck begin: the top of the first row, plus the deepest
 * heading that any map's cell has above its map.
 *
 * The cells of a row are stretched to the height of the tallest one, and each
 * picture is pushed to the foot of its cell by an `auto` margin, which is how
 * the maps of a row line up (`.deck-panel` in `styles.css`). So a map's offset
 * in its cell is its heading *plus* whatever a taller neighbour stretched the
 * cell by. Only the heading is furniture, so the margin is taken back out (it
 * reads back as the pixels it resolved to). If it were not, a 3D model the
 * reader made taller would shrink the map, which would stretch its cell
 * further, and the map would follow it down to its floor.
 *
 * Every row is measured, and the deepest heading in any of them is used, so a
 * map in the second row is given the same budget as the first row's maps.
 */
function deckTop(deck: HTMLElement, cells: readonly MapCell[]): number | null {
  if (cells.length === 0) return null
  let heading = Number.NEGATIVE_INFINITY
  for (const { cell, item, picture } of cells) {
    const stretched = px(getComputedStyle(item).marginTop)
    heading = Math.max(heading, picture.getBoundingClientRect().top - cell.getBoundingClientRect().top - stretched)
  }
  return deck.getBoundingClientRect().top + deck.clientTop + px(getComputedStyle(deck).paddingTop) + heading
}
