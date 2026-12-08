/**
 * The box a map is drawn in, and the four handles on its edges (§17.2).
 *
 * A square map's box is one number, its side (`ui/mapSize.ts`); a turned band's
 * is two, its width and its depth (`ui/turnBox.ts`). Both are the session's, so
 * that a deck of maps is one shape, and both are clamped on the way out to the
 * room this panel has — measured against the panel rather than against the grid
 * the box is in, which would follow the box down. This writes the box onto the
 * grid as the custom properties the stylesheet lays the map and its lanes out
 * from, lays the handles along the picture on every frame, and turns a drag or
 * a key on one of them into a new size in the store — and, where a square map
 * is asked to be bigger than its room, into new heights for the tracks round it,
 * which is where the room went, given back when the map is made smaller again
 * ({@link MapBox.askSquare}).
 *
 * Out of `ui/MatrixPanel.ts` because it is layout and not data: it reads which
 * presentation is on screen, and two rectangles off the renderer, and nothing
 * of the block. How deep a band is cut to fill the box stays with the panel —
 * `MatrixPanel.syncTurnDepth` re-cuts the turned block the panel holds and the
 * axes measured from it, and asks this only how tall the box is.
 */

import type { AnnotationStore } from '../annotations/store'
import { LANE_EDGES, type AnnotationEntry, type LaneEdge } from '../annotations/types'
import type { HeatmapView } from '../render/heatmap'
import type { RotatedBlock } from '../render/rotate'
import type { AnnotationLanes } from './AnnotationLanes'
import { el } from './dom'
import {
  giveBackShares,
  givenSize,
  givenSizes,
  largestFactor,
  scaledSize,
  squeezeFactors,
  squeezedSizes,
  type GiveBackAxis,
  type SqueezeAxis,
} from './laneSqueeze'
import { mapFurniture } from './furniture'
import { MIN_MAP_SIZE, fitMapSize, getMapSize, setMapSize, subscribeMapSize } from './mapSize'
import type { MatrixPanel } from './MatrixPanel'
import {
  MIN_TURN_HEIGHT,
  MIN_TURN_WIDTH,
  fitTurnBox,
  getTurnBox,
  setTurnBox as rememberTurnBox,
  subscribeTurnBox,
  type TurnBox,
} from './turnBox'

/**
 * What the box needs of the panel: the renderer and the lane stacks it is laid
 * out with, the two elements its size is written onto and read back from, and
 * which presentation is on screen.
 */
export interface BoxHost {
  /** The renderer: the rectangles the handles lie along, and a canvas to tell when its box changes. */
  readonly heatmap: HeatmapView
  /** The lane stacks, whose columns beside the map come out of the width a box has. */
  readonly lanes: AnnotationLanes
  /** The grid holding the map and its lanes, where the box is written; built after this is. */
  grid(): HTMLElement
  /**
   * What the map is drawn in now: the grid, or the host beside it while the map
   * is drawn round or as two lines (§7.6). Where the window's height is measured
   * from ({@link MapBox.refit}).
   */
  picture(): HTMLElement
  /** The map's own box inside the grid, whose `max-height` is the height a square map claims. */
  wrap(): HTMLElement
  /** The turned band on screen, or `null` for a square map: which picture's box this is. */
  turned(): RotatedBlock | null
  /** The grid's last measured size, which the room falls back on before the panel is laid out. */
  hostSize(): { width: number; height: number }
  /** Ask the panel for a frame. */
  schedule(): void
  /**
   * The room one edge's stack would take with each of its tracks at the height
   * `sizeOf` gives: the figure the stylesheet is told for that edge, the gap
   * and the corner its names run into included (`MatrixPanel.roomOn`).
   */
  stackRoom(edge: LaneEdge, sizeOf: (entry: AnnotationEntry) => number): number
  /** The store the lanes are drawn from, whose tracks' heights a map grown into them sets. */
  store(): AnnotationStore
}

/**
 * The floor and the ceiling of a square map's height budget, in rem: the two
 * ends of `--map-budget`'s `clamp()` in `styles.css`, which
 * `test/unit/map-budget-css.test.ts` keeps the same as these.
 */
export const MAP_BUDGET_REM = { floor: 20, ceiling: 60 } as const

/**
 * Every box on screen, so that a drag on one can find the others of its deck,
 * whose tracks are in the same budget (§16.8).
 */
const boxes = new Set<MapBox>()

/**
 * What a square map took from each track it was made bigger into, by store and
 * id: the height the track had before, and the height the map left it at — what
 * a map made smaller gives back (§7.2, {@link MapBox.askSquare}).
 *
 * Kept for as long as the page is open, and only while the track is still at
 * the height the map left it: a track resized since, by its border, its box or
 * a stretch, is the reader's, and nothing is given back to it. In a module
 * rather than on a box, because the tracks are the session's and a deck's maps
 * share them — what one map took, another made smaller gives back — and a
 * change of resolution builds the panel again.
 */
const taken = new WeakMap<AnnotationStore, Map<string, { before: number; after: number }>>()

/**
 * The tracks round the maps of one view as a drag found them, and the room a
 * square map would have on each axis with all of them scaled
 * (`ui/laneSqueeze.ts`), or given back what a map took from them.
 */
interface Squeeze {
  /** Every track's height when the drag began, by id. */
  from: ReadonlyMap<string, number>
  /**
   * The height each would be given back to, by id: the one it had before a map
   * took its room ({@link taken}), or the one it has where it is owed nothing.
   */
  full: ReadonlyMap<string, number>
  /** The side the map was drawn at when the drag began: bigger takes, smaller gives back. */
  drawn: number
  /** The store each of them is in: a deck's maps share the session's, but nothing here needs them to. */
  stores: ReadonlyMap<string, AnnotationStore>
  /** The tracks beside the maps (`x`), and above or under them (`y`). */
  across: Record<'x' | 'y', ReadonlySet<string>>
  /** The room the map has on each axis at a factor of those heights. */
  axes: Record<'x' | 'y', SqueezeAxis>
  /** The room it has on each axis with the tracks a share of the way back to `full`; `null` where none is owed any. */
  back: Record<'x' | 'y', GiveBackAxis> | null
  /** The heights last written, so that a move that changes none writes nothing. */
  written: Map<string, number>
}

/** A drag on one of the handles, from the press to the release. */
interface Gesture {
  /** The square map's size as the reader had asked for it, for Escape to put back. */
  asked: number | null
  /** The band's box, likewise. */
  box: TurnBox
  /** The tracks a square map may grow into, or `null` for a band or where there are none. */
  squeeze: Squeeze | null
  /** Let go of the window's Escape. */
  stop(): void
}

/** The box one map is drawn in, its handles, and the room it has. */
export class MapBox {
  /**
   * The four edges of the picture, as things a hand can take hold of.
   *
   * Bars rather than strips of live canvas, and visible on approach rather than
   * only under the pointer, because how big the picture is drawn is a decision
   * the reader has to be able to *find* — a gesture nobody can see is a gesture
   * nobody uses.
   *
   * Which of them are shown, and what a drag on one means, is the whole of the
   * difference between the two presentations:
   *
   * - **A square map** shows all four, and every one sets the same number — the
   *   side of the box (`ui/mapSize.ts`). A square block has no shape to choose,
   *   so a box of another shape would be paper down two sides of the picture.
   * - **A band** shows three. Its width and its depth are separate numbers
   *   (`ui/turnBox.ts`), and its fourth edge is the diagonal itself: the band
   *   stands on the axis, so there is nothing to drag there. Which of the
   *   horizontal pair is the far edge follows the direction the band grows in —
   *   up on an ordinary turn, down on the mirrored half of a comparison.
   */
  readonly grips: Record<PlotEdge, HTMLElement> = {
    top: plotGrip('top'),
    bottom: plotGrip('bottom'),
    left: plotGrip('left'),
    right: plotGrip('right'),
  }
  /**
   * The picture's lower-right corner, as the handle a reader already knows.
   *
   * The edges are right, but they are a line along the frame, and a line along
   * the frame of a figure reads as the frame: readers did not find them. A mark
   * cut across the corner is what a text box has, and what every window has
   * had, to say *this can be made bigger*, so it says it without a word. Two
   * short strokes in the six pixels of gutter the plot keeps on its right and
   * under it, so they lie outside the picture rather than on its data.
   *
   * A drag on it does what the edges it joins do, at once: the bottom edge
   * follows the hand and both ends move about the middle. On a **square map**
   * that is one number, its size (`ui/mapSize.ts`), so the map stays square and
   * centred and the size taken is the one whose corner lands nearest the hand
   * ({@link cornerGrowth}). On a **band** it is the two numbers its box has
   * (`ui/turnBox.ts`), so the corner stays under the hand: the box is centred
   * across its column and hangs from the top of it, so it is twice as much
   * wider as the hand moved across and as much taller as it moved down. A
   * band's lower edge can be the diagonal it stands on, which is not a bar to
   * take hold of along its length; its corner is the end of the box like any
   * other, in the gutter beside the diagonal rather than on it.
   *
   * Not focusable: the four edges already take the keys, and a fifth stop on
   * the way through the panel would be one more press to the same numbers.
   */
  readonly corner: HTMLElement = plotCorner()
  /** Which presentation the grips are labelled for; see {@link placeGrips}. */
  private gripMode: 'square' | 'band' | null = null
  /** The room the box has, measured once per resize. See {@link measureRoom}. */
  private room: { width: number; height: number } | null = null
  /**
   * What the page spends of the window's height on anything other than the
   * maps and their tracks, as last measured; `null` until it has been
   * ({@link measureFurniture}).
   */
  private furniture: number | null = null
  /** The drag under way on one of the handles, if any; see {@link begin}. */
  private gesture: Gesture | null = null
  private readonly unsubscribeTurnBox: () => void
  private readonly unsubscribeMapSize: () => void
  private readonly heatmap: HeatmapView
  private readonly lanes: AnnotationLanes

  constructor(private readonly host: BoxHost) {
    this.heatmap = host.heatmap
    this.lanes = host.lanes
    // Every panel, not only the one whose handle was dragged: the box is the
    // session's, so a deck of bands is one shape (§17.3).
    this.unsubscribeTurnBox = subscribeTurnBox(() => this.applyTurnBox())
    // The square map's own size, on the same terms and through the same call: one
    // reader, one shape, however many pictures are drawn from it.
    this.unsubscribeMapSize = subscribeMapSize(() => this.applyTurnBox())
    this.watchGrips()
    this.watchCorner()
    boxes.add(this)
  }

  /** The turned band on screen, as the panel holds it now. */
  private get turned(): RotatedBlock | null {
    return this.host.turned()
  }

  /** The grid the box is written onto. */
  private get grid(): HTMLElement {
    return this.host.grid()
  }

  /** The map's own box, which the room's height is read back off. */
  private get wrap(): HTMLElement {
    return this.host.wrap()
  }

  /**
   * Take the room again, and redraw the box in it.
   *
   * Every road into this panel from a change of *space* ends here, and there are
   * four of them: the shell folding a column ({@link MatrixPanel.remeasure}),
   * the view's own `ResizeObserver` for a window resize or a lane appearing, a
   * turn arriving or leaving, and a deck relaying out. They used to end in
   * different places and only some of them redrew the box, so a turned band
   * kept the width of the window it was first drawn in: folding two columns gave
   * the map three hundred pixels it never took, and adding a track under it left
   * the band as wide as it was before the stack was there.
   *
   * A square map needs none of this — its canvas is sized by the stylesheet, and
   * `HeatmapView.resize` reads that — which is exactly why the turned one was
   * missed: it is the one picture in the app whose size is a number this class
   * computes.
   *
   * The band's *depth* follows on the next frame with nothing to arrange:
   * {@link MatrixPanel.syncTurnDepth} runs before every draw and re-cuts the
   * band whenever the box it has to fill has changed shape.
   *
   * Idempotent, and it has to be: writing the box resizes the grid, which is what
   * the observer is watching. The room is measured against the *panel* and never
   * against the grid the box is in ({@link measureRoom}), so a second pass over
   * the same window computes the same numbers and the loop stops on the first
   * repeat.
   *
   * The height starts from what the page spends above and below the maps,
   * measured again first ({@link measureFurniture}). That measurement does not
   * depend on the box either: it is where the grid begins and what stands under
   * the frame, and neither moves when the map changes size.
   */
  refit(): void {
    this.measureFurniture()
    this.fitTracks()
    this.measureRoom()
    this.writeTurnBox()
  }

  /**
   * Tell the stylesheet how much of the window's height the page spends on
   * anything other than the maps and their tracks (`--map-furniture`, which
   * `--map-room` is worked out from, and the circle's budget): the banner over
   * the content, a deck's bar and its cells' headings, a heading on two lines,
   * the `+` edge under the frame (`ui/furniture.ts`, §7.2). Left as it was where
   * there is nothing to measure, so a panel in a tab in the background keeps the
   * room it had.
   *
   * Measured from whichever picture is on screen, and written on the panel's
   * body, which holds both: the grid of the square and the band, and the host of
   * the circle and the two lines (§7.6), which is sized against the same window
   * and was run under its foot by a banner as the square was.
   */
  private measureFurniture(): void {
    const furniture = mapFurniture(this.host.picture())
    if (furniture === null) return
    this.furniture = furniture
    const body = this.grid.parentElement ?? this.grid
    body.style.setProperty('--map-furniture', `${furniture}px`)
  }

  /**
   * Draw the tracks above and under the map shorter, all in proportion, while
   * the window is too short for them and the map at its smallest (§7.2).
   *
   * The map is what gives way first: it takes whatever height the page and the
   * tracks leave it, down to its floor. Past the floor the page used to scroll,
   * with the last tracks and the `+` edge under them below the bottom of the
   * window. Now the tracks are drawn at the share of their heights that fits,
   * the same share for every one of them, as when a map is dragged into its
   * tracks (`ui/laneSqueeze.ts`). Unlike that drag, nothing is written: the
   * heights the reader gave the tracks are kept, and the tracks are drawn at
   * them again as soon as the window has the room, when a banner is dismissed,
   * the window made taller or a deck put away.
   *
   * One share for every map of a deck, worked out from the deepest stack on each
   * edge of any of them, which is what the deck reserves for all of them
   * (§16.8). The first frame after a change draws the stacks at the new share,
   * and the refit that follows it finds the same share again and stops.
   */
  private fitTracks(): void {
    const factor = this.furniture === null ? 1 : this.trackFit(window.innerHeight - this.furniture)
    if (this.lanes.setFit(factor)) this.host.schedule()
  }

  /**
   * The largest share of their heights the tracks above and under the maps of
   * this view can be drawn at, with `open` pixels of the window's height for
   * them and a map: `1` while they fit as they are.
   *
   * What the map needs is what it is drawn at, up to its floor: a map narrower
   * than the floor, four across a deck, or one the reader made smaller, takes
   * no more height than its side, and the tracks are not shrunk for height it
   * would not use. A map that would be bigger than its floor shrinks to it
   * before any track does, which is what the stylesheet's budget already does.
   */
  private trackFit(open: number): number {
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const drawn = this.turned === null ? this.mapSize() : this.turnBox().height
    const need = Math.min(MAP_BUDGET_REM.floor * rem, drawn)
    const maps = this.sharers()
    return largestFactor((factor) => {
      const sizeOf = (entry: AnnotationEntry): number => scaledSize(entry.style.size, factor)
      let stacks = 0
      for (const edge of ['top', 'bottom'] as const) {
        stacks += Math.max(0, ...maps.map((map) => map.host.stackRoom(edge, sizeOf)))
      }
      return open - stacks >= need
    })
  }

  /**
   * Every map whose stacks share the window's height with this one's: the maps
   * of its deck, turned or not, since the deck reserves the deepest stack of
   * any of them on each edge for all of them (§16.8); or this one alone.
   */
  private sharers(): MapBox[] {
    const deck = this.grid.closest('.deck-grid')
    if (deck === null) return [this]
    const others = [...boxes].filter(
      (box) => box !== this && box.grid.isConnected && box.grid.closest('.deck-grid') === deck,
    )
    return [this, ...others]
  }

  /**
   * Lay the size handles along the edges of the picture.
   *
   * Placed from the measured rectangles on every frame, exactly as the key is, so
   * they follow a pan and a zoom with nothing to keep in step.
   *
   * The **plot** frame for a square map, on all four edges: the plot is what a
   * reader sees as the map — the canvas around it is the gutter its axis labels
   * live in — and the box being dragged is the canvas, so a handle on the frame
   * is the honest place to take hold of it.
   *
   * The band keeps the rectangle each of its own handles was always on. Its far
   * edge follows the **data**, because a band is as wide as its block while the
   * plot is as wide as the panel, and a bar across the plot would run out past
   * the picture at every zoom that does not fill it. Its two ends follow the
   * *plot*'s height for the opposite reason: a band fills its box vertically by
   * construction, so a handle that stopped at the last column would sit in the
   * middle of the picture pointing at nothing.
   */
  placeGrips(): void {
    const turned = this.turned
    const plot = this.heatmap.plotRect
    const data = this.heatmap.dataRect
    // `down` is the mirrored half of a comparison, where separation grows towards
    // the bottom of the picture and the far edge is the bottom one. The other
    // horizontal edge is the diagonal the band stands on, and is not a handle.
    //
    // A **mirrored pair** has no idle edge at all: the diagonal is in the middle
    // of the picture, both horizontal edges are far edges, and each of them sets
    // the same one number — how tall the box is — from its own side.
    const idle: PlotEdge | null =
      turned === null || turned.fold !== undefined
        ? null
        : turned.direction === 'up'
          ? 'bottom'
          : 'top'
    for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
      this.grips[edge].classList.toggle('hidden', edge === idle)
    }
    this.labelGrips(turned === null ? 'square' : 'band')
    // On the frame's corner itself, a square's or a band's; the stylesheet
    // centres the box on it. A band fills its box from top to bottom, so the
    // plot's corner is the box's, at the far end of the diagonal or of the far
    // edge alike.
    this.corner.classList.remove('hidden')
    this.corner.style.left = `${Math.round(plot.x + plot.width)}px`
    this.corner.style.top = `${Math.round(plot.y + plot.height)}px`

    for (const edge of ['left', 'right'] as const) {
      const grip = this.grips[edge]
      grip.style.top = `${Math.round(plot.y)}px`
      grip.style.height = `${Math.round(plot.height)}px`
      grip.style.left = `${Math.round(edge === 'left' ? plot.x : plot.x + plot.width)}px`
    }
    for (const edge of ['top', 'bottom'] as const) {
      if (edge === idle) continue
      const grip = this.grips[edge]
      // The band's far edge sits on the data; a square map's edges are the frame.
      const box = turned === null ? plot : data
      grip.style.top = `${Math.round(edge === 'top' ? box.y : box.y + box.height)}px`
      grip.style.left = `${Math.round(box.x)}px`
      grip.style.width = `${Math.round(box.width)}px`
    }
  }

  /**
   * What the handles say they do, which is not the same thing in the two
   * presentations.
   *
   * Written when the presentation changes rather than on every frame: a title is
   * a DOM write, and {@link placeGrips} runs before every draw.
   */
  private labelGrips(mode: 'square' | 'band'): void {
    if (mode === this.gripMode) return
    this.gripMode = mode
    const same = 'Double-click for as much room as there is.'
    this.corner.title =
      mode === 'square'
        ? SQUARE_CORNER
        : `Drag to set how wide and how tall this band is drawn — the corner moves the bottom ` +
          `edge and both ends together, so the box stays centred and the corner stays under ` +
          `the hand. The distance from the diagonal it reaches follows from the zoom. ${same}`
    for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
      this.grips[edge].title =
        mode === 'square'
          ? `Drag to set how big this map is drawn — every edge sets the same size, because a ` +
            `square block has no shape to choose. ${GIVE_WAY} ${REOPEN}`
          : edgeAxis(edge) === 'y'
            ? `Drag to set how tall this band is drawn. The distance from the diagonal it ` +
              `reaches follows from the zoom — the box keeps its shape and the picture fills ` +
              `it. ${same}`
            : `Drag to set how wide this band is drawn. Both ends move, so the box stays ` +
              `centred, and the tracks under it follow. ${same}`
    }
  }

  /**
   * A drag on a handle sets how big the picture is drawn.
   *
   * Pixels, straight through: a handle is on the edge of a box measured in them,
   * so the edge goes exactly where the hand puts it. What each of the four edges
   * *means* is read at the moment of the drag rather than wired once, because the
   * same edge belongs to two pictures — the left edge of a band is one end of its
   * width, and the left edge of a square map is one side of its size — and a
   * panel changes between them under the reader's hand.
   *
   * The **band** keeps the numbers it always had (`ui/turnBox.ts`): its far
   * horizontal edge is the depth, its two ends are the width, and the width moves
   * at twice the hand because the box is centred — the edge under the pointer has
   * to stay under it, so the far end goes out by the same amount.
   *
   * A **square map** has one number and every edge sets it (`ui/mapSize.ts`). The
   * two ends move it at twice the hand, for the same centring reason. The two
   * horizontal edges move it at once: the picture hangs from the stack above it,
   * so its top is where the panel starts and a taller box grows downward. The top
   * handle therefore reads as *out is bigger* rather than as an edge that follows
   * the pointer — which is what an edge handle means anyway, and the alternative
   * is a picture that floats in the middle of a reserved column with its tracks
   * detached from it.
   *
   * Keyboard too, because this is the only way to reach the number without a
   * pointer and a `role="separator"` that answers no keys is a control that says
   * it is one.
   */
  private watchGrips(): void {
    for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
      const axis = edgeAxis(edge)
      // Out of the box: left and up are negative on screen, right and down are
      // positive, and "out" is whichever of them leaves the picture's middle.
      const away = edge === 'left' || edge === 'top' ? -1 : 1
      this.dragEdge(this.grips[edge], {
        axis,
        away: () => away,
        held: () =>
          this.turned === null
            ? this.mapSize()
            : axis === 'x'
              ? this.turnBox().width
              : this.turnBox().height,
        // Both ends of a centred box move; one horizontal edge moves alone.
        gain: axis === 'x' ? 2 : 1,
        set: (value) => {
          if (this.turned === null) this.askSquare(value)
          else if (axis === 'x') this.setTurnBox({ width: value })
          else this.setTurnBox({ height: value })
        },
        reset: () => {
          if (this.turned === null) this.reopen()
          else if (axis === 'x') this.setTurnBox({ width: null })
          else this.setTurnBox({ height: null })
        },
      })
    }
  }

  /**
   * One edge of the box, as something a hand or a keyboard can move.
   *
   * The four handles differ in three numbers and nothing else — which axis they
   * travel on, which way out of the box is, and how much the box grows per pixel
   * travelled — so they are one gesture parameterised rather than four listeners
   * that have to be kept saying the same thing.
   */
  private dragEdge(
    grip: HTMLElement,
    rule: {
      axis: 'x' | 'y'
      away: () => number
      held: () => number
      gain: number
      set(value: number): void
      reset(): void
    },
  ): void {
    let from: { at: number; size: number; pointer: number } | null = null
    const release = (): void => {
      if (from === null) return
      grip.releasePointerCapture(from.pointer)
      from = null
      grip.classList.remove('is-dragging')
    }
    const onDown = (event: PointerEvent): void => {
      // No guard on the presentation any more: both of them have a size for this
      // handle to move, and the one edge that has none — the diagonal a band
      // stands on — is hidden rather than inert ({@link placeGrips}).
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      from = {
        at: rule.axis === 'x' ? event.clientX : event.clientY,
        size: rule.held(),
        pointer: event.pointerId,
      }
      grip.setPointerCapture(event.pointerId)
      grip.classList.add('is-dragging')
      this.begin(release)
    }
    const onMove = (event: PointerEvent): void => {
      if (from === null) return
      const now = rule.axis === 'x' ? event.clientX : event.clientY
      rule.set(from.size + (now - from.at) * rule.away() * rule.gain)
    }
    const onUp = (): void => {
      if (from === null) return
      release()
      this.end()
    }
    const onKey = (event: KeyboardEvent): void => {
      const size = rule.held()
      // A tenth of the box per press, a half with Shift — the step the map's own
      // arrow keys pan by, so one hand learns one rule.
      const step = Math.max(1, Math.round(size * (event.shiftKey ? 0.5 : 0.1)))
      const grow = rule.axis === 'x' ? 'ArrowRight' : 'ArrowUp'
      const shrink = rule.axis === 'x' ? 'ArrowLeft' : 'ArrowDown'
      if (event.key === grow) rule.set(size + step)
      else if (event.key === shrink) rule.set(size - step)
      else if (event.key === 'Home' || event.key === '0') rule.reset()
      else return
      event.preventDefault()
    }

    grip.addEventListener('pointerdown', onDown)
    grip.addEventListener('pointermove', onMove)
    grip.addEventListener('pointerup', onUp)
    grip.addEventListener('pointercancel', onUp)
    grip.addEventListener('keydown', onKey)
    // A double-click puts the default back, which is the way out of an edge
    // dragged somewhere useless.
    grip.addEventListener('dblclick', () => rule.reset())
  }

  /**
   * A drag on the {@link corner} sets the box from both directions the hand
   * moves in.
   *
   * The corner is where the bottom edge meets the right end, so a hand on it
   * moves in two directions. A **square map** has one number to move: how far
   * the corner goes for a size is fixed by the layout ({@link cornerGrowth}),
   * and the size taken is the one that keeps the corner nearest the pointer.
   * Down, right, or down and to the right all grow the map, and their reverse
   * shrinks it; only a hand going square across the corner's own path — two to
   * the right for every one up — leaves it as it is, as no size puts the corner
   * there.
   *
   * A **band** has two, and each follows its own direction ({@link bandGrowth}),
   * so the corner goes wherever the hand does, within the room the panel has —
   * what its two ends and its far edge would do, at once. What it means is read
   * at each move, as on the edges, because a panel can change shape under the
   * hand.
   */
  private watchCorner(): void {
    const corner = this.corner
    let from: { x: number; y: number; size: number; box: { width: number; height: number }; pointer: number } | null =
      null
    const release = (): void => {
      if (from === null) return
      corner.releasePointerCapture(from.pointer)
      from = null
      corner.classList.remove('is-dragging')
    }
    corner.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      from = {
        x: event.clientX,
        y: event.clientY,
        size: this.mapSize(),
        box: this.turnBox(),
        pointer: event.pointerId,
      }
      corner.setPointerCapture(event.pointerId)
      corner.classList.add('is-dragging')
      this.begin(release)
    })
    corner.addEventListener('pointermove', (event) => {
      if (from === null) return
      const dx = event.clientX - from.x
      const dy = event.clientY - from.y
      if (this.turned === null) this.askSquare(from.size + cornerGrowth(dx, dy))
      else this.setTurnBox(bandGrowth(from.box, dx, dy))
    })
    const up = (): void => {
      if (from === null) return
      release()
      this.end()
    }
    corner.addEventListener('pointerup', up)
    corner.addEventListener('pointercancel', up)
    // What a double-click on any edge does, for the same reason: the size the
    // map opens at, or the band's box as much as there is room for.
    corner.addEventListener('dblclick', () => {
      if (this.turned === null) this.reopen()
      else this.setTurnBox({ width: null, height: null })
    })
  }

  /**
   * The box a turned map is drawn in, in CSS pixels.
   *
   * The reader's, where they have said (`ui/turnBox.ts`), and otherwise a
   * default expressed against the width — a third of it, which is the shape of
   * the figures this is a viewer for. A rule and not a number, which is why what
   * the store holds on an untouched axis is `null`: "as wide as there is room
   * for" cannot be written down as a width, since the room changes with the
   * window and the number would not.
   *
   * Clamped on the way **out** rather than only where the reader drags. What is
   * stored is one box for the session and the panels drawing from it need not
   * have the same room — a deck of four is four narrower panels — so a box the
   * reader shaped beside one map has to be readable as "and as much of that as
   * fits" beside the next. Which is also what makes the size survive a window
   * resize: it is remembered whole and drawn to fit.
   */
  turnBox(): { width: number; height: number } {
    return fitTurnBox(getTurnBox(), this.turnRoom())
  }

  /**
   * How much room there is to draw the box in, in CSS pixels.
   *
   * Measured against the **panel**, and never against the grid the box is in.
   * The grid is sized by its contents, so a box narrowed by a drag narrows the
   * grid with it — and a ceiling read from there is a ceiling that follows the
   * box down. That is what made the ends of the band a one-way control: every
   * drag inwards lowered the limit to wherever the edge had just got to, so the
   * width could be given away and never taken back.
   *
   * Both numbers are the room a *map* has, which is not the room the panel has:
   * a stack of tracks beside or under the picture is drawn out of the same
   * budget, and a box sized to the whole of it would push its own tracks off the
   * edge. What is left after them is the difference between the grid and the
   * map's own box, which is a fact about the tracks and does not move when the
   * box does.
   *
   * The height is the one a square map would have claimed — `--map-budget`, read
   * back off the grid's `min-height`, which §17.2 already reserves so that
   * turning the map does not resize the panel. Growing past it would push the
   * page down, and the panel would grow again on the next drag: a ceiling that
   * rises as you press on it is not a ceiling.
   */
  private turnRoom(): { width: number; height: number } {
    return this.room ?? this.measureRoom()
  }

  /**
   * Measure it, and keep the answer.
   *
   * Cached because {@link turnBox} is read on every frame — the depth the band
   * is cut to is a function of the box and the zoom — and this is four layout
   * reads and a `getComputedStyle`, which is a synchronous relayout of the
   * document per frame of every pan. Refreshed where the room can actually have
   * changed, which is a resize of the panel, and it is the resize observer that
   * says so.
   */
  measureRoom(): { width: number; height: number } {
    const body = this.grid.parentElement
    // The stacks themselves, rather than whatever is left of the grid once the
    // map is taken out of it: the grid is held open at the height a square map
    // would have claimed, so "the grid less the map" is mostly *slack*, and a
    // ceiling computed from it would shrink by exactly as much as the box grew.
    // Nothing to subtract on the vertical, where `--map-budget` has already
    // taken the stacks out of the window for itself — subtracting them again is
    // how a map with ten tracks under it got a ceiling below its own floor, and
    // every drag of the top edge collapsed the band to the minimum.
    const beside =
      this.lanes.canvasFor('left').clientWidth + this.lanes.canvasFor('right').clientWidth
    const width = (body?.clientWidth ?? this.host.hostSize().width) - beside
    // The wrap's `max-height` rather than the custom property it is written
    // from: a custom property comes back as the `clamp()` that was written,
    // unresolved, and the number wanted here is the one the browser worked out
    // from it. It is the height a square map would have claimed, which is the
    // point past which a band has stopped being one.
    const budget = Number.parseFloat(getComputedStyle(this.wrap).maxHeight)
    const height = Number.isFinite(budget) ? budget : this.host.hostSize().height
    this.room = {
      width: Math.max(MIN_TURN_WIDTH, Math.round(width)),
      height: Math.max(MIN_TURN_HEIGHT, Math.round(height)),
    }
    return this.room
  }

  /**
   * Write the box onto the grid, and put the handles where its edges are.
   *
   * The size lives in CSS custom properties rather than in inline widths so that
   * the map, the lane stacks under it and the centring are one layout decided in
   * one place — the stacks take their width from the map's canvas, so a box that
   * narrowed only the map would leave the tracks pointing at the wrong base
   * pairs (`ui/AnnotationLanes.ts`).
   */
  private writeTurnBox(): void {
    const turned = this.turned !== null
    this.grid.classList.toggle('is-turned', turned)
    if (!turned) {
      this.grid.style.removeProperty('--turn-width')
      this.grid.style.removeProperty('--turn-height')
      // A square map's side, on the same terms: one number, written where the
      // stylesheet's own default sits so that the default is what an unset size
      // falls back to (`--map-size` defaults to `--map-budget` in `styles.css`).
      // Written on every refit rather than only on a drag, because "as much as
      // there is" is a rule and the room moves under it.
      this.grid.style.setProperty('--map-size', `${Math.round(this.mapSize())}px`)
      return
    }
    this.grid.style.removeProperty('--map-size')
    const box = this.turnBox()
    this.grid.style.setProperty('--turn-width', `${Math.round(box.width)}px`)
    this.grid.style.setProperty('--turn-height', `${Math.round(box.height)}px`)
  }

  /**
   * The side a square map is drawn at, in CSS pixels.
   *
   * {@link turnBox}'s counterpart, and clamped on the way out for the same
   * reasons: what is stored is one number for the session, the panels drawing
   * from it need not have the same room, and "as much as there is" is a rule that
   * has to be re-read whenever the room changes rather than a width remembered
   * from another window.
   */
  private mapSize(): number {
    return fitMapSize(getMapSize(), this.turnRoom())
  }

  /**
   * Set the square map's size from a hand or a key, in CSS pixels, and take the
   * room it lacks from the tracks in its way (§7.2).
   *
   * Floored at the smallest map worth drawing before it reaches the store,
   * because the store takes a size that is not one — zero or less — as no
   * answer, and no answer is all the room there is: an end dragged in past the
   * middle of the map, at twice the hand, made it jump to the biggest it could
   * be, the opposite of what the hand was asking for. The ceiling is left to
   * {@link mapSize}, which fits what is asked to the room on the way out.
   *
   * **And the tracks give way.** The room is what the window leaves once the
   * stacks above, under and beside the map are taken out of it, so a map with
   * seven tracks under it stopped where they began, and the handle went on with
   * the hand alone. A size asked for past the room is now taken from them, every
   * track in proportion, as far as it buys the map anything
   * (`ui/laneSqueeze.ts`); the map then fits the room they leave, through the
   * same refit every change of a stack makes ({@link refit}).
   *
   * From the heights the tracks had when the drag began rather than the ones a
   * move before, so that the drag is elastic until it is let go: a hand that
   * comes back gives the tracks back, and Escape puts them as they were. A key
   * press is a drag of one step.
   *
   * **And a later drag inwards gives it back.** What the map took is noted when
   * the hand lets go ({@link taken}), and a map made smaller than it was drawn
   * at gives the room it leaves to the tracks it was taken from, every one the
   * same share of what it gave up, as far as the size asked for leaves room —
   * all of it, and the map no smaller than asked, once it is back where it
   * started from (`giveBackShares`). Kept, the room stayed the tracks' loss: a
   * map made big and then small again sat in a column of paper over tracks still
   * as thin as the biggest it had been, and only a hand on each could put them
   * back. A drag that goes in and then out past where it began is elastic about
   * that point as about any other: in, the tracks get back what they are owed;
   * out, they give way from the heights they have.
   */
  private askSquare(value: number): void {
    const asked = Math.max(MIN_MAP_SIZE, value)
    const squeeze = this.gesture !== null ? this.gesture.squeeze : this.squeezeFrom()
    if (squeeze !== null) {
      this.writeSizes(
        squeeze,
        asked < squeeze.drawn && squeeze.back !== null
          ? givenSizes(squeeze.from, squeeze.full, squeeze.across, giveBackShares(asked, squeeze.back))
          : squeezedSizes(squeeze.from, squeeze.across, squeezeFactors(asked, squeeze.axes)),
      )
      // A key press is over as soon as it is made.
      if (this.gesture === null) this.remember(squeeze)
    }
    setMapSize(asked)
  }

  /**
   * The size the map opens at, with every track it took room from given its
   * height back: a double-click on a handle, or Home on one. The tracks first,
   * so the map then fits the room they leave, which is the room it opened with.
   */
  private reopen(): void {
    const squeeze = this.squeezeFrom()
    if (squeeze !== null) {
      this.writeSizes(squeeze, squeeze.full)
      this.remember(squeeze)
    }
    setMapSize(null)
  }

  /**
   * A drag on a handle has begun: note what Escape puts back, and the tracks a
   * square map may grow into.
   *
   * Escape is the drag's while it lasts, as it is on the 1D browser's stack bar
   * (`ui/BrowserView.ts`): it puts the size and every track back as they were
   * when the hand went down, and ends the drag — `release` lets go of the
   * pointer the handle captured.
   */
  private begin(release: () => void): void {
    this.end()
    const escape = (event: KeyboardEvent): void => {
      const gesture = this.gesture
      if (event.key !== 'Escape' || gesture === null) return
      event.preventDefault()
      event.stopPropagation()
      if (gesture.squeeze !== null) this.writeSizes(gesture.squeeze, gesture.squeeze.from)
      setMapSize(gesture.asked)
      rememberTurnBox(gesture.box)
      release()
      this.end()
    }
    window.addEventListener('keydown', escape, true)
    this.gesture = {
      asked: getMapSize(),
      box: getTurnBox(),
      squeeze: this.squeezeFrom(),
      stop: () => window.removeEventListener('keydown', escape, true),
    }
  }

  /**
   * The drag is over, kept as it stands — and what it took from the tracks, or
   * gave back, noted for the next ({@link remember}). After Escape that is
   * nothing: every track is at the height it began at.
   */
  private end(): void {
    const gesture = this.gesture
    if (gesture === null) return
    gesture.stop()
    this.gesture = null
    if (gesture.squeeze !== null) this.remember(gesture.squeeze)
  }

  /**
   * The tracks round the maps of this view as they are now, for a size that
   * may be taken from them.
   *
   * Every track of every edge of every map the size is drawn by ({@link peers}),
   * because the size is one number for all of them: in a deck the stacks over
   * and under each map are the deepest of any map's (§16.8), so a map grows
   * only as far as the deepest stack lets it, and that is the one to take from
   * — and a track has one height whichever map it stands by, so it is shrunk
   * once for all of them. `null` for a band, whose box is not this one number,
   * and where there is no track to take anything from.
   *
   * Each track with the height it would be given back to: the one a map took it
   * from, while it is still at the height the map left it ({@link taken}). One
   * resized since is forgotten here, once and for good.
   */
  private squeezeFrom(): Squeeze | null {
    if (this.turned !== null) return null
    const peers = this.peers()
    const from = new Map<string, number>()
    const full = new Map<string, number>()
    const stores = new Map<string, AnnotationStore>()
    const across = { x: new Set<string>(), y: new Set<string>() }
    for (const peer of peers) {
      const store = peer.host.store()
      const owed = taken.get(store)
      for (const edge of LANE_EDGES) {
        for (const entry of peer.lanes.stackedOn(edge)) {
          const size = entry.style.size
          const was = owed?.get(entry.id)
          if (was !== undefined && was.after !== size) owed?.delete(entry.id)
          from.set(entry.id, size)
          full.set(entry.id, was !== undefined && was.after === size ? Math.max(size, was.before) : size)
          stores.set(entry.id, store)
          across[edge === 'left' || edge === 'right' ? 'x' : 'y'].add(entry.id)
        }
      }
    }
    if (from.size === 0) return null
    const at =
      (factor: number) =>
      (entry: AnnotationEntry): number =>
        scaledSize(from.get(entry.id) ?? entry.style.size, factor)
    const back =
      (share: number) =>
      (entry: AnnotationEntry): number => {
        const now = from.get(entry.id) ?? entry.style.size
        return givenSize(now, full.get(entry.id) ?? now, share)
      }
    const owing = [...full].some(([id, size]) => size > (from.get(id) ?? size))
    return {
      from,
      full,
      drawn: this.mapSize(),
      stores,
      across,
      axes: { x: this.widthAxis(peers, at), y: this.heightAxis(peers, at) },
      back: owing ? { x: this.widthAxis(peers, back), y: this.heightAxis(peers, back) } : null,
      written: new Map(from),
    }
  }

  /**
   * Note what the heights now written took from each track or gave back
   * ({@link taken}): a track made thinner keeps the height it had before the
   * first map that took from it, and one given all of that back is owed nothing.
   * A track this left as it was is left as it is noted.
   */
  private remember(squeeze: Squeeze): void {
    for (const [id, size] of squeeze.written) {
      const store = squeeze.stores.get(id)
      const start = squeeze.from.get(id)
      if (store === undefined || start === undefined || size === start) continue
      const before = squeeze.full.get(id) ?? start
      let owed = taken.get(store)
      if (size >= before) {
        owed?.delete(id)
        continue
      }
      if (owed === undefined) {
        owed = new Map()
        taken.set(store, owed)
      }
      owed.set(id, { before, after: size })
    }
  }

  /**
   * The maps a square size asked of this one is drawn by, this one first: the
   * others of its deck, whose size it is as much as this one's, or this one
   * alone.
   */
  private peers(): MapBox[] {
    const deck = this.grid.closest('.deck-grid')
    if (deck === null) return [this]
    const others = [...boxes].filter(
      (box) =>
        box !== this &&
        box.turned === null &&
        box.grid.isConnected &&
        box.grid.closest('.deck-grid') === deck,
    )
    return [this, ...others]
  }

  /**
   * The height a square map has with the stacks above and under the maps of its
   * view at a factor of their tracks' heights — or a share of the way back to
   * what they had, for whatever `at` makes of the number it is given.
   *
   * The stylesheet's own arithmetic run forward: `--map-budget` is the window
   * less its furniture less the two stacks, clamped to a floor and a ceiling
   * (`styles.css`). The window less its furniture is read back — `--map-room`,
   * the budget before it is clamped, plus the two stacks the stylesheet was told
   * — so the stacks are all this has to work out, and the panel works them out
   * with its own arithmetic ({@link BoxHost.stackRoom}). The deepest of the
   * maps' on each edge, which is what a deck tells every one of them.
   */
  private heightAxis(peers: MapBox[], at: (factor: number) => (entry: AnnotationEntry) => number): SqueezeAxis {
    const told = (name: string): number => {
      const value = Number.parseFloat(this.grid.style.getPropertyValue(name))
      return Number.isFinite(value) ? value : 0
    }
    const open = this.openHeight() + told('--lane-top') + told('--lane-bottom')
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const floor = MAP_BUDGET_REM.floor * rem
    const ceiling = MAP_BUDGET_REM.ceiling * rem
    return {
      room: (factor) => {
        const sizeOf = at(factor)
        let stacks = 0
        for (const edge of ['top', 'bottom'] as const) {
          stacks += Math.max(0, ...peers.map((peer) => peer.host.stackRoom(edge, sizeOf)))
        }
        return Math.max(floor, Math.min(ceiling, open - stacks))
      },
    }
  }

  /**
   * The height the window leaves a square map before the stylesheet clamps it:
   * `--map-room`, registered as a length so that it reads back as one rather
   * than as the `calc()` it was written as.
   *
   * Where it does not — a browser without `@property`, jsdom — the budget the
   * map was given, which is the same number until it is clamped.
   */
  private openHeight(): number {
    const room = getComputedStyle(this.grid).getPropertyValue('--map-room').trim()
    const value = room.endsWith('px') ? Number.parseFloat(room) : Number.NaN
    return Number.isFinite(value) ? value : this.measureRoom().height
  }

  /**
   * The width a square map has with the stacks beside the maps of its view at a
   * factor of their tracks' heights, or a share of the way back, as for
   * {@link heightAxis}: each map's room as {@link measureRoom} takes it, given
   * back what its two stacks would give up — or less what they would take — and
   * the narrowest of them, since the size is all of theirs.
   */
  private widthAxis(peers: MapBox[], at: (factor: number) => (entry: AnnotationEntry) => number): SqueezeAxis {
    const rooms = peers.map((peer) => {
      const beside = (factor: number): number => {
        const sizeOf = at(factor)
        return peer.lanes.thicknessOf('left', sizeOf) + peer.lanes.thicknessOf('right', sizeOf)
      }
      // The stacks as they are, which the room was measured with.
      const now = peer.lanes.thicknessOf('left') + peer.lanes.thicknessOf('right')
      const width = (peer === this ? peer.measureRoom() : peer.turnRoom()).width
      return (factor: number): number => width + now - beside(factor)
    })
    return { room: (factor) => Math.min(...rooms.map((room) => room(factor))) }
  }

  /**
   * Give the tracks these heights: only the ones that moved since the last
   * write, and each store told once (`AnnotationStore.restyleEach`), so that a
   * move of the hand is one change to the session however many tracks it moves.
   */
  private writeSizes(squeeze: Squeeze, sizes: ReadonlyMap<string, number>): void {
    const moved = new Map<AnnotationStore, string[]>()
    for (const [id, size] of sizes) {
      const store = squeeze.stores.get(id)
      if (store === undefined || squeeze.written.get(id) === size) continue
      squeeze.written.set(id, size)
      moved.set(store, [...(moved.get(store) ?? []), id])
    }
    for (const [store, ids] of moved) {
      store.restyleEach(ids, (style, id) => ({ size: sizes.get(id) ?? style.size }))
    }
  }

  /**
   * Resize the box, in CSS pixels. `null` on either axis puts the default back.
   *
   * Written to the store rather than to a field here, so it outlives this panel:
   * a change of resolution or of chromosome destroys the panel and builds
   * another, and a box held on the instance is one the reader loses the first
   * time they go and look at something in it (`ui/turnBox.ts`).
   *
   * Clamped against the panel rather than against the block — the box is a fact
   * about the figure, so what bounds it is how much room there is to draw in —
   * and against *this* panel's room, which is the one the hand is in. Reading it
   * back clamps again, for the panels the hand is not in.
   */
  private setTurnBox(next: { width?: number | null; height?: number | null }): void {
    const room = this.turnRoom()
    const fit = (value: number, low: number, high: number): number =>
      Math.max(low, Math.min(high, Math.round(value)))
    const asked: Partial<TurnBox> = {}
    if (next.width !== undefined) {
      asked.width = next.width === null ? null : fit(next.width, MIN_TURN_WIDTH, room.width)
    }
    if (next.height !== undefined) {
      asked.height = next.height === null ? null : fit(next.height, MIN_TURN_HEIGHT, room.height)
    }
    rememberTurnBox(asked)
  }

  /**
   * Draw the box at whatever size it now is.
   *
   * The subscription's half of the resize, and every panel runs it — the one the
   * hand is in and the others of a deck, which is what keeps a deck of bands one
   * shape (§17.3). Both presentations arrive here: a square map has a size to be
   * drawn at too, and the panel the hand is *not* in has to follow it.
   */
  private applyTurnBox(): void {
    this.writeTurnBox()
    // The canvas has a new CSS size, and nothing else will tell the view: the
    // resize observer watches the *grid*, whose own size need not have changed.
    this.heatmap.resize()
    this.host.schedule()
  }

  /** Stop following the session's two sizes: the panel is going away. */
  destroy(): void {
    this.end()
    boxes.delete(this)
    this.unsubscribeTurnBox()
    this.unsubscribeMapSize()
  }
}

/** One edge of the picture; see {@link MapBox.grips}. */
type PlotEdge = 'top' | 'bottom' | 'left' | 'right'

/** Whether an edge is dragged along x or along y. */
function edgeAxis(edge: PlotEdge): 'x' | 'y' {
  return edge === 'left' || edge === 'right' ? 'x' : 'y'
}

/**
 * How much a square map's side grows for a drag of its lower-right corner by
 * `dx`, `dy` CSS pixels.
 *
 * The map hangs from the top of its column and is centred across it, so a side
 * longer by `s` puts its corner `s / 2` further right and `s` further down. A
 * hand does not move along that line, so the side taken is the one whose corner
 * lands nearest the pointer — the least-squares solution of `(s / 2, s) =
 * (dx, dy)`, which is `(2·dx + 4·dy) / 5`. A drag straight down grows the side
 * by four fifths of the travel where the bottom edge gives one for one: near
 * enough that the hand does not notice.
 */
export function cornerGrowth(dx: number, dy: number): number {
  return (2 * dx + 4 * dy) / 5
}

/**
 * What a square map's handles say about its tracks: that a map dragged past its
 * room takes the room from them, and how to have them back
 * ({@link MapBox.askSquare}). A reader whose tracks thin under a drag of the map
 * is otherwise left to work out why.
 */
const GIVE_WAY =
  'Dragged past its room, the map takes it from the tracks round it, each in proportion, and ' +
  'gives it back when it is made smaller again; Escape before letting go puts them back.'

/** What a double-click on a square map's handle does ({@link MapBox.reopen}). */
const REOPEN = 'Double-click for the size it opens at, with every track it took from given its height back.'

/** What the corner says on a square map; a band's is written with its grips' ({@link MapBox.corner}). */
const SQUARE_CORNER =
  'Drag to set how big this map is drawn — the corner moves the bottom edge and both ' +
  `ends together, so the map stays square. ${GIVE_WAY} ${REOPEN}`

/**
 * The box a band is drawn in once its lower-right corner has been dragged by
 * `dx`, `dy` CSS pixels from where it was when the box was `from`.
 *
 * The box is centred across its column, so a box wider by `w` puts its right
 * end `w / 2` further right; and it hangs from the top of its column, under the
 * stack above it, so a box taller by `h` puts its bottom edge `h` further down.
 * The corner therefore stays under the hand at twice the travel across and the
 * travel down — the gain the band's ends and its far edge each have. Not
 * clamped: the room the panel has is applied on the way into the store
 * (`MapBox.setTurnBox`).
 */
export function bandGrowth(from: { width: number; height: number }, dx: number, dy: number): { width: number; height: number } {
  return { width: from.width + 2 * dx, height: from.height + dy }
}

/** The picture's lower-right corner; see {@link MapBox.corner}. */
function plotCorner(): HTMLElement {
  return el('div', {
    class: 'plot-corner hidden',
    title: SQUARE_CORNER,
    // The edges carry the role and the keys; this is the same control again.
    attrs: { 'aria-hidden': 'true' },
  })
}

/** One end of the turned band's box, as a bar a hand can take hold of. */
function plotGrip(edge: PlotEdge): HTMLElement {
  const axis = edgeAxis(edge)
  return el('div', {
    class: `plot-grip plot-grip-${axis} plot-grip-${edge} hidden`,
    attrs: {
      role: 'separator',
      // Which way the *separator* lies, which is across the axis it travels on.
      'aria-orientation': axis === 'x' ? 'vertical' : 'horizontal',
      tabindex: '0',
    },
  })
}
