/**
 * How much of the window's height is spent on things other than the maps and
 * their tracks (§7.2).
 *
 * A square map is as big as the window's height leaves it once everything else
 * on the page has had its share. The stylesheet used to write that share as a
 * constant: `14rem`, the tab strip and the `+` edge under the frame. A constant
 * is right for one page only: a single map, its heading on one line, nothing
 * over the content. Every other page spent height the constant did not know
 * about, such as the banner offering the last workspace back, the deck's bar
 * and each cell's heading, or a view's heading pushed onto a second line by the
 * columns open beside it. Each of them pushed the map and its tracks further
 * down the page, and the `+` edge under them, the gesture that opens a second
 * picture, ended up below the fold.
 *
 * So it is measured: how far down the window the maps begin, and how much
 * stands under the frame that holds them. The stylesheet subtracts the result
 * from `100vh` as it subtracted the constant (`--map-furniture`, written on the
 * grid by `MapBox.refit`). A resized window is therefore still followed at
 * once, and the measurement only has to be taken again when something other
 * than the window moves.
 */

import { GRIP_ROOM } from '../render/lane'

/** A length as `getComputedStyle` gives it, in pixels; `0` for one it cannot resolve. */
function px(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * The height spent above and below the map in `grid`, in CSS pixels, or `null`
 * where there is nothing to measure it in: a grid that is not in a frame inside
 * the content area, or a page that is not laid out (a tab in the background, a
 * panel not mounted yet). The stylesheet's own constant stands for those.
 *
 * **Above** is where the grid begins, with the content area scrolled back to its
 * top. That one number holds the header, the tab strip, any banner over the
 * content, the content's padding, the deck's bar and the view's heading, and
 * whatever is added above them later. In a deck it is the first row's top plus
 * the deepest heading of any map's cell ({@link deckTop}), so every map in the
 * deck has the same budget.
 *
 * **Below** is the `+` edge and the gap above it, the content's padding, and
 * whatever is under the content area: the status bar, or a scroll bar across
 * it. It is measured from the bottom of the frame's body rather than from the
 * map's, so that a second row of cells is not counted: a deck of several rows
 * is taller than the window, and scrolling down to the next row is expected.
 *
 * **And the tail of a stack beside the map** ({@link sideTail}), which is in the
 * map's own row of the grid but in neither the map's size nor the stacks'
 * budgets above and below it.
 */
export function mapFurniture(grid: HTMLElement): number | null {
  const content = grid.closest<HTMLElement>('.content')
  const frame = grid.closest<HTMLElement>('.deck-frame')
  const body = frame?.querySelector<HTMLElement>(':scope > .deck-frame-body') ?? null
  if (content === null || frame === null || body === null) return null
  const port = content.getBoundingClientRect()
  if (port.height <= 0 || grid.getBoundingClientRect().height <= 0) return null
  const deck = grid.closest<HTMLElement>('.deck-grid')
  const cells = deck === null ? [] : mapCells(deck)
  const maps = deck === null ? [grid] : cells.map((cell) => cell.grid)
  const top = deck === null ? grid.getBoundingClientRect().top : deckTop(deck, cells)
  if (top === null) return null
  // Scrolling the content moves the grid but not the furniture above it.
  const above = top + content.scrollTop
  // The bottom of what the content area shows, which is above a horizontal
  // scroll bar when there is one.
  const shown = port.top + content.clientTop + content.clientHeight
  const below =
    frame.getBoundingClientRect().bottom -
    body.getBoundingClientRect().bottom +
    px(getComputedStyle(content).paddingBottom) +
    (window.innerHeight - shown)
  // Rounded up, with one pixel to spare: the map's side is rounded to a whole
  // pixel on its way to the stylesheet, and half a pixel too many is enough to
  // give the content area a scroll bar.
  return Math.ceil(above + below + sideTail(maps)) + 1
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
 * before it, and measuring them would make the map chase its own tracks.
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
  readonly grid: HTMLElement
}

/** The cells of a deck whose maps are on screen: every one but a parked lead (§16.9). */
function mapCells(deck: HTMLElement): MapCell[] {
  const cells: MapCell[] = []
  for (const cell of deck.children) {
    if (!(cell instanceof HTMLElement)) continue
    if (!cell.classList.contains('deck-panel') || cell.classList.contains('is-parked')) continue
    const grid = cell.querySelector<HTMLElement>('.panel-grid')
    if (grid === null) continue
    let item = grid
    while (item.parentElement !== null && item.parentElement !== cell) item = item.parentElement
    cells.push({ cell, item, grid })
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
  for (const { cell, item, grid } of cells) {
    const stretched = px(getComputedStyle(item).marginTop)
    heading = Math.max(heading, grid.getBoundingClientRect().top - cell.getBoundingClientRect().top - stretched)
  }
  return deck.getBoundingClientRect().top + deck.clientTop + px(getComputedStyle(deck).paddingTop) + heading
}
