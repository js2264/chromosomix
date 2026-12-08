/**
 * The deck as one figure (§16.5): every cell's picture, placed as the grid
 * places it, written as a PNG or as one vector page.
 *
 * The PDF used to be the PNG on a page — the composed raster, drawn at 300
 * dpi and wrapped in a `VectorPage` — on the argument that a deck is an
 * arrangement of pictures. Every one of those pictures already had a drawing of
 * its own: a map's figure is a page of paths round one image of its cells
 * (`MatrixPanel`), the tracks are paths (`BrowserView`), a model is paths
 * (`structure/painter.ts`). So the deck's PDF threw away exactly the thing each
 * panel's own PDF exists to keep, and a reader assembling a figure of six
 * panels got six photographs of axes and track names in a file that could not
 * be restyled. Now a cell is drawn onto the deck's page as itself.
 *
 * **One composition, two destinations.** The layout — how wide a column is and
 * how tall a row, how much air between two, where the *n*-th cell stands — is
 * {@link deckLayout}, and the drawing is {@link paintDeck}, which lays the
 * page down and asks each cell to draw itself at its place. The PNG and the
 * PDF differ only in what *at its place* means: on a canvas a cell is
 * rasterised on its own and drawn in at that offset, since nothing a cell
 * draws with knows where it is on somebody else's canvas; on a page,
 * `VectorPage.setOrigin` puts everything the cell draws there, as itself. So
 * the two files cannot disagree about the arrangement — there is one
 * arrangement, and two ways of putting a cell into it.
 *
 * The deck's own furniture is the page under the cells and nothing else: each
 * cell's picture carries its own caption, key and frame, as on screen, and a
 * cell left empty is left empty rather than closed up — it is part of the
 * arrangement, and a figure that silently reflowed on the way to disk would
 * not be the picture that was on screen.
 */

import { scaleForDpi } from '../ui/export'
import { VectorPage } from '../ui/vector'

/**
 * One cell's picture, as the deck's figure asks for it.
 *
 * Its size first, because the grid is laid out from every cell's before any
 * is drawn; then the two drawings, each from the cell's own top-left.
 */
export interface CellFigure {
  /** The picture's size, in CSS pixels. */
  readonly width: number
  readonly height: number
  /**
   * The picture as pixels at `dpi`, on a canvas of its own — the PNG's, and
   * the clipboard's. `null` where the page will not give it a canvas; it may
   * throw past what a browser will rasterise, which leaves its cell empty.
   */
  raster(dpi: number): HTMLCanvasElement | null
  /**
   * The picture as paths and text — a map's matrix the one image on it — drawn
   * into `ctx` from its origin at 1:1. `ctx` is the deck's page with its
   * origin at the cell's place, so every absolute transform the cell sets is
   * the cell's own.
   */
  vector(ctx: CanvasRenderingContext2D): void
}

/** The air between cells, as a share of the widest cell's width. */
export const DECK_FIGURE_GAP = 0.02

/** Where everything on the deck's figure goes, in CSS pixels. */
export interface DeckLayout {
  width: number
  height: number
  /** How wide each column is, left to right: its widest cell. */
  columnWidths: readonly number[]
  /** How tall each row is, top to bottom: its tallest cell. */
  rowHeights: readonly number[]
  gap: number
  columns: number
  rows: number
  /** The top-left corner of the cell at `index`, in reading order. */
  at(index: number): { x: number; y: number }
}

/**
 * The grid the reader drew, each column as wide as its widest cell and each
 * row as tall as its tallest, so a column's cells start at one left edge and
 * a row's at one top.
 *
 * Not every cell the size of the largest, as it was: a figure of a map with
 * tracks above it and to its left, beside a map and over another with none,
 * gave the cell beside it the first map's tracks' width and the cell under it
 * their height, as air. Each row now takes the room its own cells need and
 * each column its own, which is what lets a deck's maps leave room only for
 * the tracks along their own row and down their own column (§16.5).
 *
 * `cells` is in reading order, an empty cell `null` and still a cell: it takes
 * its row's height and its column's width, and a row or a column with nothing
 * else in it keeps the largest cell's, so an empty card is left as a gap the
 * size of a cell rather than closed up.
 */
export function deckLayout(
  cells: ReadonlyArray<{ readonly width: number; readonly height: number } | null>,
  columns: number,
): DeckLayout {
  const across = Math.max(1, Math.floor(columns))
  const rows = Math.max(1, Math.ceil(cells.length / across))
  const largest = {
    width: Math.max(1, ...cells.map((cell) => cell?.width ?? 0)),
    height: Math.max(1, ...cells.map((cell) => cell?.height ?? 0)),
  }
  // The largest cell of those `where` picks out, or the largest of all where it
  // picks out none that holds anything.
  const widest = (where: (index: number) => boolean, side: 'width' | 'height'): number => {
    const held = cells.filter((cell, index) => cell !== null && where(index))
    return held.length === 0 ? largest[side] : Math.max(1, ...held.map((cell) => cell?.[side] ?? 0))
  }
  const columnWidths = Array.from({ length: across }, (_, column) =>
    widest((index) => index % across === column, 'width'),
  )
  const rowHeights = Array.from({ length: rows }, (_, row) =>
    widest((index) => Math.floor(index / across) === row, 'height'),
  )
  const gap = largest.width * DECK_FIGURE_GAP
  // Where each column and row starts: the ones before it and the air after each.
  const starts = (sizes: readonly number[]): number[] => {
    const out: number[] = []
    let at = 0
    for (const size of sizes) {
      out.push(at)
      at += size + gap
    }
    return out
  }
  const lefts = starts(columnWidths)
  const tops = starts(rowHeights)
  const total = (sizes: readonly number[]): number =>
    sizes.reduce((sum, size) => sum + size, 0) + (sizes.length - 1) * gap
  return {
    width: total(columnWidths),
    height: total(rowHeights),
    columnWidths,
    rowHeights,
    gap,
    columns: across,
    rows,
    at: (index) => ({ x: lefts[index % across] ?? 0, y: tops[Math.floor(index / across)] ?? 0 }),
  }
}

/** Where the composition draws: a context in the layout's CSS pixels, and a way to put a cell into it. */
interface DeckSurface {
  ctx: CanvasRenderingContext2D
  place(figure: CellFigure, x: number, y: number): void
}

/**
 * The figure, onto a surface: the page under everything, then every cell at
 * its place. The one drawing both files are made of.
 */
function paintDeck(
  surface: DeckSurface,
  figures: ReadonlyArray<CellFigure | null>,
  layout: DeckLayout,
  background: string,
): void {
  const { ctx } = surface
  ctx.fillStyle = background
  ctx.fillRect(0, 0, layout.width, layout.height)
  figures.forEach((figure, index) => {
    if (figure === null) return
    const { x, y } = layout.at(index)
    surface.place(figure, x, y)
  })
}

/**
 * The deck as one canvas at `dpi` — the PNG, and what ⌘C puts on the
 * clipboard. `null` only where there is no 2d context to draw into, which is a
 * browser that cannot export at all rather than a deck that cannot.
 */
export function rasterDeck(
  figures: ReadonlyArray<CellFigure | null>,
  columns: number,
  background: string,
  dpi: number,
): HTMLCanvasElement | null {
  const layout = deckLayout(figures, columns)
  const scale = scaleForDpi(dpi)
  const out = document.createElement('canvas')
  out.width = Math.max(1, Math.round(layout.width * scale))
  out.height = Math.max(1, Math.round(layout.height * scale))
  const ctx = out.getContext('2d')
  if (ctx === null) return null
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  paintDeck(
    {
      ctx,
      place: (figure, x, y) => {
        let drawn: HTMLCanvasElement | null = null
        try {
          drawn = figure.raster(dpi)
        } catch {
          // One panel past what a browser will rasterise must not take the
          // other five with it; the gap says which one, and every other cell
          // is right.
          return
        }
        if (drawn === null) return
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.drawImage(drawn, Math.round(x * scale), Math.round(y * scale))
        ctx.restore()
      },
    },
    figures,
    layout,
    background,
  )
  return out
}

/**
 * The deck as one vector page — the PDF. Each cell is drawn as its own PDF
 * would draw it, at its place and cut at its edge, so the only raster on the
 * page is each map's cells and nothing a cell draws reaches its neighbour.
 */
export function vectorDeck(
  figures: ReadonlyArray<CellFigure | null>,
  columns: number,
  background: string,
): VectorPage {
  const layout = deckLayout(figures, columns)
  const page = new VectorPage(layout.width, layout.height)
  const ctx = page.ctx
  paintDeck(
    {
      ctx,
      place: (figure, x, y) => {
        page.setOrigin(x, y)
        // Saved round the cell, so the clip, the alpha and the dash a cell
        // leaves behind are not the next cell's.
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        // **Cut at the cell's edge**, as the PNG is: there each cell is drawn on
        // a canvas of its own size, and whatever it draws past that is not on
        // the canvas. A page has no such edge, so a model zoomed past its cell
        // ran out of its frame here — over the gap, over the map beside it, off
        // the page — while the PNG of the same deck cut it at the frame. The
        // cell's own rectangle is the clip, and its drawing starts on an empty
        // path, as on a canvas of its own.
        ctx.beginPath()
        ctx.rect(0, 0, figure.width, figure.height)
        ctx.clip()
        ctx.beginPath()
        try {
          figure.vector(ctx)
        } catch {
          // As above: a cell that cannot draw is a gap, not a lost figure.
        } finally {
          ctx.restore()
          page.setOrigin(0, 0)
        }
      },
    },
    figures,
    layout,
    background,
  )
  return page
}
