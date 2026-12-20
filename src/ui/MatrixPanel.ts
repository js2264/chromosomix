/**
 * The heatmap panel: canvas, colourbar, colour controls, hover readout.
 *
 * Shared by the genome, pair, region and overview views so that all four have
 * the same defaults, the same keys and the same readout. Two properties matter
 * enough to state:
 *
 * 1. **Pan and zoom perform zero I/O.** The whole block is already in memory
 *    (spec §2), so every interaction here is a canvas transform over data that
 *    has already arrived. Nothing in this file holds a reference to the worker
 *    client, which makes that structural rather than a promise.
 * 2. **The scale rule is `metacooler show`'s** (§7.1) — `log1p`, `vmin = 0`,
 *    `vmax` at the 99th percentile of the non-zero *transformed* values,
 *    recomputed on every view change, with a manual override. `vmax: NaN` is
 *    how {@link HeatmapView} is asked for that default, so the number the CLI
 *    computes and the number drawn here come from one implementation. The
 *    *colormap* the panel opens with is the viewer's own ramp rather than the
 *    CLI's `afmhot_r`, which the picker still offers unchanged
 *    ({@link DEFAULT_UI_COLORMAP}).
 *
 * Interaction — drag, wheel, click, and the §7.2 keyboard pan and zoom — is
 * `HeatmapView.attach()`'s, not this panel's: the view owns the transform, so
 * it is the only thing that can move it coherently.
 */

import {
  MANUAL_PALETTE,
  formatPoint,
  mintMarkId,
  orderedSpan,
  type ManualArrowhead,
  type ManualLine,
  type ManualMark,
  type ManualPoint,
  type ManualRect,
  type ManualSpan,
  type ManualStore,
} from '../annotations/manual'
import type { GroupSettings } from '../annotations/groups'
import { AnnotationStore } from '../annotations/store'
import { everyTrackOpacityField } from './AnnotationCard'
import { KEYS, keyLabel, optionKey, shiftKey, withKey } from './commands'
import { cardTitle, icon, iconButton } from './icons'
import { CircleView, type CirclePresentation } from './CircleView'
import { LinesView, paintSplitSelect } from './LinesView'
import { circleCuts, circleUnitsOf } from '../render/circle'
import { orderBlock, type AxisGenomes } from '../render/blockOrder'
import type { OrderRanks } from '../state/readerOrder'
import { devFeature } from '../state/devFeatures'
import {
  CHORD_LIMITS,
  RING_COLUMN_HINT,
  chordLimit,
  ringColumn,
  ringPlacement,
  setChordLimit,
  setRingColumn,
  setRingPlacement,
  subscribeChordLimit,
  subscribeRingColumn,
  subscribeRingPlacement,
} from './circlePrefs'
import { ideogramSwitch, pictureRow } from './ideogramSwitch'
import { LANE_EDGES, hasAMovableAxis, overlayShapeOf, type AnnotationEntry } from '../annotations/types'
import type { AnnotationClient } from '../annotations/worker/client'
import { LABEL_MIN_SPAN_BP, MAX_CATEGORICAL_TICKS } from '../constants'
import {
  KEY_FONT,
  drawKey,
  formatCount,
  keyContent,
  keyTitle,
  keyWords,
  type KeyContent,
} from '../render/legend'
import { locusAxisFrom, type LocusAxis, type LocusWindow } from '../render/locus'
import { axisThroughEdit } from '../edit/axis'
import { stretchInFile } from '../edit/places'
import type { EditedAssembly } from '../genome/edit'
import { formatLocus, formatPosition } from '../genome/assembly'
import {
  drawArrowheads,
  drawDiagonalFeatures,
  drawManualLines,
  drawManualRects,
  manualMarksAt,
  drawPairs,
  type OverlayAxes,
  type OverlayFrame,
} from '../render/overlays'
import {
  AnnotationLanes,
  CORNER_SIDE,
  LANE_GAP,
  type LaneEdge,
  type LaneGeometry,
  type MetaAxes,
  type MetaSource,
} from './AnnotationLanes'
import type { MetaBlock } from '../annotations/metadata'
import {
  COMPARE_OPS,
  alignable,
  blendAcrossDiagonal,
  combine,
  diagonalSplit,
  isCompareOp,
  type CompareOp,
} from '../render/compare'
import {
  preferredTransform,
  type DerivedValues,
  type SmoothedField,
  type SmoothingRequest,
  type Normalisation,
} from '../render/derive'
import { SMOOTH_CHOICES } from '../render/smooth'
import type { CorrelationField } from '../analysis/compartments'
import type { Cancellable } from '../worker/client'
import {
  BIN_FRACTION,
  anchorColumns,
  bandAt,
  binsForColumns,
  cellAt,
  cellLoci,
  isTurnable,
  rotateBlock,
  separationCoords,
  reachForRows,
  rowsForReach,
  separationForRows,
  turnDepthFor,
  turnedAxis,
  turnedCell,
  type RotateDirection,
  type RotatedBlock,
} from '../render/rotate'
import { alongAxis, anchorFor, turnedDense } from '../render/turnGeometry'
import {
  COLORMAP_NAMES,
  COLOR_VISION_SAFE_COLORMAPS,
  DEFAULT_DIVERGING_COLORMAP,
  DEFAULT_UI_COLORMAP,
  isDivergingColormap,
} from '../render/colormaps'
import {
  CROSSHAIR_COLOR,
  DEFAULT_LABEL_FONT,
  HeatmapView,
  type AxisCoordSet,
  type AxisSpanSet,
  type AxisCoords,
  type Cell,
  type PlotOptions,
  type DrawnBox,
  type SelectionBox,
  type SelectionText,
} from '../render/heatmap'
import { subscribeRefine, type RefineView } from './refine'
import { diagonalLocked, subscribeDiagonalLock, toggleDiagonalLock } from './diagonalLock'
import { inverseTransform, type Scale } from '../render/scale'
import type { ColorScale, DenseMatrix, Extent, Transform } from '../types'
import type { AnalysisFraming } from '../analysis/types'
import type { AnalysisGrid } from '../metacooler/coarsen'
import { BLOCK_COPY_LIMIT_BYTES, type BlockInput } from '../analysis/worker/protocol'
import type { AxisGroup, MatrixResult } from '../worker/protocol'
import { DEFAULT_ARM_WINDOW, armsInForce, armsKey, originInMiddle } from './armFrame'
import {
  axisCoordsFor,
  axisSpansFor,
  binsOf,
  bpWithin,
  frameOf,
  groupAt,
  placesOnFrame,
  separatorsFor,
  slidesAlongDiagonal,
  spanOnAxis,
  toDense,
  unitsOfPlaces,
  viewedPlaces,
  type FrameStretch,
  type ViewedPlaces,
} from './blockAxes'
import type { PlaceAxis } from '../panels/lock'
import { FIGURE_BACKGROUND, readCanvasPalette, readPageText } from './canvasPalette'
import { watchTheme } from './ThemeToggle'
import { ClipRange } from './ClipRange'
import { GroupsCard } from './GroupsCard'
import { AttributesCard } from './AttributesCard'
import { openAttributeMenu } from './attributeMenu'
import { StripControls } from './AttributeStrip'
import { attributeSettingsFor, type AttributeSettings } from '../annotations/attributeSettings'
import { LEAD_MAP, type MapId } from '../annotations/placement'
import { COUNT_SCORE as DEFAULT_COUNT_COLUMN, nameScore, type ScoreChoice } from './scores'
import {
  isArmed,
  locusText,
  pickLocus,
  subscribePick,
  type PickedLocus,
  type PickHandlers,
} from './mapPick'
import { bandRegion, onDiagonal, spanText, type SelectedAxis, type SelectedRegion } from './mapSelection'
import { framedPhrase, resolutionNote } from './mapSummary'
import { LaneControls } from './LaneControls'
import { LaneEditor, tabAlong, type EditorAt, type TabStop } from './LaneEditor'
import { LaneGestures } from './LaneGestures'
import { MapBox } from './MapBox'
import { MAP_CORRELATION_BINS, MapDerivation } from './MapDerivation'
import { MapFigure } from './MapFigure'
import { MapReadout } from './MapReadout'
import {
  fieldPair,
  heightThatFills,
  setTrackHeight,
  smallestLaneSize,
  trackHeightField,
} from './trackControls'
import { button, el, field, fmt, trimNumber } from './dom'
import { resolutionLabel } from '../units'
import { depthPhrase, type DrawnDepth } from '../contacts'
import { samplePhrase, type PairsSample } from '../pairs/sample'
import { MapKey } from './MapKey'
import {
  LowerReading,
  lastMapTab,
  rememberMapTab,
  type LowerPresentation,
  type LowerSeed,
} from './LowerReading'
import {
  type ExportFormat,
  captionStamp,
  copyPicture,
  copyTextToClipboard,
} from './export'
import { openMenu, type MenuItem } from './Menu'
import { marksMenu } from './marksMenu'
import { offerLanding } from './laneCarry'
import type { CellFigure } from '../panels/deckFigure'
import { setReadout } from './readout'
import { HOVER_SOURCE_MAP, setHoverPlace, type HoverPlace } from './hoverLocus'
import {
  CIRCLE_OPTIONS,
  MATRIX_OPTIONS,
  PLOT_OPTION_ICONS,
  PLOT_OPTION_KEYS,
  PLOT_OPTION_LABELS,
  TRACK_ONLY_OPTIONS,
  getPlotOptions,
  setPlotOption,
  subscribePlotOptions,
  type PlotOptionKey,
} from './plotOptions'
import { scaleFont, subscribeTextScale, textScaleField } from './textScale'
import { Surface, type SurfaceAccount } from '../perf/rendered'

/** A sample as the framing keeps it: its share and seed, and the number of records asked where one was. */
function sampleOfFraming(sample: PairsSample): { fraction: number; seed: number; records?: number } {
  return {
    fraction: sample.fraction,
    seed: sample.seed,
    ...(sample.records === undefined ? {} : { records: sample.records }),
  }
}

const TRANSFORMS: Transform[] = ['log1p', 'log10', 'log2', 'none']

/**
 * What each way of putting two files together is called on screen.
 *
 * `split` rather than "diagonal" or "side by side": it is the word the card and
 * the spec already use for this, and a control that renamed it would leave a
 * reader looking for the feature they read about.
 */
const COMPARE_OP_LABELS: Record<CompareOp, string> = {
  split: 'split',
  ratio: 'ratio',
  difference: 'difference',
}

/**
 * The two faces of the turn toggle: **the shape it will give you**.
 *
 * A triangle while the map is square, because pressing it produces one — a
 * domain standing on a genomic axis is what a turned map looks like — and a
 * square once it is turned, because pressing it now brings that back. The mark
 * is the destination rather than the state, which is the one reading that never
 * needs a second glance: a toggle showing what you already have makes you check
 * the picture to find out what the button does.
 */
const TURN_ICONS = { off: 'triangle', on: 'square' } as const

/**
 * What the Export card says while a coarse stand-in is on screen (§7.2,
 * {@link MatrixPanel.setPreview}): the figure the reader would save is of a
 * rung they did not ask for, with seconds to live.
 */
const PREVIEW_EXPORT_HOLD = 'waits for the map: a coarser stand-in is on screen while it reads'

/**
 * The narrowest plot a screen-sized read is sized to, in CSS pixels: below it
 * the canvas has not been laid out, and the window's size stands in
 * ({@link MatrixPanel.screenWidth}).
 */
const MIN_SCREEN_PX = 256

const TURN_HINT =
  'Turn the map 45°: position along the bottom, distance from the diagonal up the side. ' +
  'Available on one sequence against itself, which is the only block that has a diagonal ' +
  'to measure from.'

/**
 * The circle's toggle, in its two words (§7.6, §26.4): what it draws, and —
 * since the control cannot show it — what it draws it from.
 */
const CIRCLE_HINT =
  'Draw the map as a circle — each genome an arc as long as it is, joined by chords as wide as ' +
  'their contacts, the tracks as rings — from the same cells, with nothing more read.'

/** Why a block with fewer than two sections is not drawn round. */
const CIRCLE_TOO_FEW = 'A circle needs two or more genomes or contigs to join.'

/** The two lines' toggle (§7.6), in the circle's two words. */
const LINES_HINT =
  'Draw the map as two lines — the genomes split in two by a column of the Genomes table, one value ' +
  'on each line, joined by ribbons as wide as their contacts, the tracks as lanes — from the same cells.'

/**
 * One stroke along the main diagonal: the line the view is put back on.
 *
 * It was `move-diagonal-2` — the same line with an arrowhead on each end — and
 * the heads were saying the wrong thing twice. They read as *drag along here*,
 * and this button drags nothing; and at the 15 px these marks are drawn at, two
 * arrowheads are most of the ink, so the glyph chiefly showed arrows. The line
 * on its own is the diagonal, which is the whole of what the press is about.
 */
const DIAGONAL_ICON = 'diagonal'

/**
 * The diagonal lock's tooltip, in the reader's own modifier: read when the
 * button is built, since a module's constants are read before anything has
 * said which platform this is.
 */
const diagonalHint = (): string =>
  `Lock the view on the diagonal (${keyLabel(KEYS.diagonal)}). Slides it onto the nearest ` +
  'on-diagonal window at the zoom it is already at and keeps it there: a drag, a scroll, a ' +
  'zoom or an arrow key moves it along the diagonal, a sideways scroll slides down it, and ' +
  `${optionKey()} + drag draws its box on it. Pressed again, it lets go, and a sideways scroll ` +
  'is the columns alone. Far off the diagonal of a long sequence it reads the way back first. ' +
  'Greyed where the map has no diagonal to go to, and while the map is turned, where the picture ' +
  'already is one.'

const OE_HINT =
  'Observed over expected. Divide each cell by what its genomic distance predicts — the mean ' +
  'over every pair of bins that far apart, measured on this block, with one scalar between ' +
  'sequences. Contact frequency falls by orders of magnitude from the diagonal outwards and ' +
  'that decay is not what anybody is looking for; dividing it out makes the departures from it ' +
  'the picture. Drawn on a scale centred at 1, with a cell of nothing observed left as paper.'

const OE_ON_BASELINE_HINT =
  'The cells already are the expected values, so there is nothing left to divide by them. ' +
  'Choose another score to get the toggle back.'

const OE_ON_RATIO_HINT =
  'A ratio of two maps divides one by the other, and the decay with distance the two share ' +
  'goes with it: each cell is already a change against a baseline, the second map. Set the ' +
  'comparison back to split or difference to get the toggle back.'

const BASELINE_HINT =
  'The baseline O/E divides by, drawn instead of applied: every cell replaced by the mean of ' +
  'this block at that bin separation. Worth a look because an O/E is only as trustworthy as ' +
  'the curve underneath it, and at long separations that curve is averaged over few cells.'

const ARM_BASELINE_HINT =
  'The expected along both arms of a circular chromosome, drawn: every cell replaced by the mean ' +
  'of the cells as far apart along the arms, on one arm or across the two, so both diagonals are ' +
  'in it — the main one and the secondary one through the origin, which expected averages away.'

const ARMS_ON_ARM_BASELINE_HINT =
  'The cells already are the expected along both arms. Choose another score to get the toggle back.'

const ARMS_ON_RATIO_HINT =
  'The arms are which decay the O/E divides by, and a ratio of two maps is not divided by one. ' +
  'Set the comparison back to split or difference to get the toggle back.'

/** A colour scale a derivation took over, to be given back when it is switched off (§7.5). */
export interface BorrowedScale {
  transform: Transform
  colormap: string
  vmin?: number
  vmax?: number
}

/**
 * The stacks in the order a Tab walks their boxes (§26.8): under the map,
 * which is where most tracks are, then on round it clockwise — left of the
 * map, above it, right of it.
 */
const LANE_TAB_ORDER: readonly LaneEdge[] = ['bottom', 'left', 'top', 'right']

/**
 * Where a panel's genomes and contigs go (§7.6): the order's ranks now, told
 * when they change, and which genome each axis is where the block carries no
 * genome runs over it — one genome's map, a pair's two.
 */
export interface PanelOrder {
  ranks(): OrderRanks
  subscribe(listener: () => void): () => void
  axes?: AxisGenomes
  /** Whether anything has been moved from where the file has it. */
  moved?(): boolean
  /** Every genome and contig back where the file has them; absent where the panel only draws. */
  reset?(): void
}

export interface MatrixPanelOptions {
  /** Bin size in bp, for the coordinate readout. */
  binsize: number
  /** Offered aggregation levels; omit for views with no level toggle. */
  levels?: Array<'bin' | 'contig'>
  /**
   * What to *call* each level, where the file's vocabulary differs from the
   * internal name. A cooler's sequences are chromosomes, and a control offering
   * "contig" on one is the app speaking about a file in words the file does not
   * use.
   */
  levelLabels?: Partial<Record<'bin' | 'contig', string>>
  initial?: {
    transform?: Transform
    colormap?: string
    vmin?: number
    vmax?: number
    level?: 'bin' | 'contig'
    /**
     * The scale a derivation on the panel this one replaces had taken over, and
     * would have given back (§7.5): carried across a rebuild of the same map,
     * which is what a change of comparison and the second map's eye both are.
     * The seed above is then the borrowed scale, and this is what a map that
     * no longer derives anything goes back to.
     */
    restore?: BorrowedScale
    /**
     * What this map is drawn on with nothing set (§7.1), given back by a
     * derivation that arrived already drawn — a link, a reload, Back — whose
     * seed is the borrowed scale and never saw the one it replaced.
     */
    defaults?: { transform: Transform; colormap: string }
  }
  /** Whether counts are currently multiplied by their bin weights (§6.4). */
  balance?: boolean
  /**
   * What the cells can be drawn from, and which of those they are.
   *
   * One control where there were two halves of a question: a tickbox that said
   * "balanced" and no way at all to reach a file's other `/pixels` columns. See
   * `ui/scores.ts` for why balancing is in the same list as the columns despite
   * being a transform rather than one.
   *
   * Absent on a view that does not offer the choice at all.
   */
  scores?: {
    choices: readonly ScoreChoice[]
    current: string
    onChange(choice: ScoreChoice): void
  }
  onScaleChange?(scale: {
    transform: Transform
    colormap: string
    vmin?: number
    vmax?: number
  }): void
  onLevelChange?(level: 'bin' | 'contig'): void
  /**
   * A cell was clicked; offsets are block-local, ids are absolute.
   *
   * `genomes` is the genome each axis is *in* at that cell, where the block was
   * read with them (`namesGenomes`). It is what lets a view answer a click with
   * the unit a reader is looking at rather than with the unit the axis happens
   * to be indexed by: on a whole-metagenome picture the cells are bins, the
   * runs are contigs, and the thing being pointed at is a MAG.
   */
  onCellClick?(
    cell: Cell,
    groups: { row?: AxisGroup; col?: AxisGroup },
    genomes?: { row?: string; col?: string },
  ): void
  /**
   * What the exported figure is a picture *of*, for its caption.
   *
   * The panel knows the bin size, the transform and the level; it does not know
   * which file or which genome, because it is mounted by five different views
   * over the same data. The router does, and passes it down.
   */
  caption?: FigureSubject
  /**
   * An axis label was clicked. `name` is the block's own name — a genome in the
   * whole-metagenome overview, a contig everywhere else — and the view opens
   * whatever that name is.
   */
  onLabelClick?(axis: 'rows' | 'cols', name: string): void
  /**
   * A box was selected. The panel resolves it to *one* block and, at bin level,
   * to a base-pair range inside it; the view decides what opening that means.
   */
  onSelectRegion?(selection: SelectedRegion): void
  /**
   * Keep the colour controls out of the panel so the owning view can place them
   * elsewhere — the genome and region views stack them in their sidebar, above
   * the contig list. The panel still owns them; only their mount point moves.
   */
  detachedControls?: boolean
  /**
   * Suppress the panel's own title line.
   *
   * Every view already names what it is showing in its `<h2>`, so the panel
   * title repeated it one line lower ("metator_00001_00000" then
   * "metator_00001_00000 — contig level"). The level is in the controls; the
   * name is in the heading; the line said nothing either did not.
   */
  hideTitle?: boolean
  /**
   * Draw annotations beside and on the matrix (spec §8).
   *
   * Supplied on every file, a `.metacool` included (§8.5), once the session has
   * built its annotations, and absent before then — which is not a decision
   * this panel makes. With it absent the panel is byte for byte the panel it
   * was before annotations existed — no lanes, no listeners, no worker.
   */
  annotations?: AnnotationContext
  /**
   * Draw a second file in the lower-left triangle (`render/compare.ts`).
   *
   * Present only while two files are open. The *data* arrives through
   * {@link MatrixPanel.setData}; this is what the panel needs to talk about it:
   * whose numbers are on which side of the diagonal, and the one control the
   * comparison has of its own.
   */
  compare?: ComparePresentation
  /**
   * The lower triangle in a reading of its own (§5.10, `ui/LowerReading.ts`):
   * the same file, with its own score, smoothing, O/E and colour scale below
   * the diagonal, set on the Map card's second tab.
   *
   * Offered on a single map and nowhere else — beside a second file the lower
   * triangle is that file's (§5.7), and in a deck the card sets whichever map
   * is starred (§16.5) — and swapped in and out with every render
   * ({@link MatrixPanel.rederive}), since a deck forming or closing does not
   * rebuild the map it forms round. The block a score of its own needs arrives
   * through {@link MatrixPanel.setData}'s `second`, where there is no
   * comparison to claim it.
   */
  lower?: LowerPresentation
  /**
   * The predicted contact map for a block, where one has been made (§34.14).
   *
   * A function rather than values, because the prediction is made by forward
   * passes that a draw cannot wait for: this is asked on every derive, answers
   * with what is held, and starts what is not. The panel learns nothing about
   * models from it — it gets `nrows × ncols` floats at the block's own extents,
   * exactly as a second file's read would arrive.
   */
  predictedSquare?: (data: MatrixResult) => { values: Float32Array; note: string | undefined } | null
  /**
   * Values computed here rather than read (`render/derive.ts`).
   *
   * The normalisation arrives through {@link MatrixPanelOptions.scores}, because
   * to a reader it is one more answer to "what are these cells"; the baseline
   * has a control of its own, because it answers "compared to what" and composes
   * with every one of those answers.
   */
  derive?: DerivePresentation
  /**
   * Draw the map turned 45° (`render/rotate.ts`).
   *
   * Present on every view that mounts a panel; whether it is *offered* is
   * `isTurnable`'s answer about the block, which cannot be known until one has
   * arrived. The panel therefore reports back what it found rather than being
   * told — {@link TurnPresentation.onAvailable} is how the control learns to
   * grey itself.
   */
  turn?: TurnPresentation
  /**
   * Draw the block round (§7.6): its sections, the chords between them and the
   * tracks as rings — a metagenome's genomes, or a genome's contigs.
   *
   * Present only on a file with a genome layer and with the dev features on;
   * absent, the panel is the square it always was. Whether *this* block can be
   * drawn round is the panel's to find out, as the turn's is, and the control is
   * greyed with the reason where it cannot. Not `circle`, which on this panel's
   * views is §8.15's — a sequence declared circular.
   */
  round?: CirclePresentation
  /**
   * The reader's order of the file's genomes and contigs (§7.6), which the
   * block is drawn in: whole genomes moved, and whole contigs within their
   * genome, by `render/blockOrder.ts`. The block as read is kept beside it, for
   * the tasks and the ladder, which index it by absolute bin.
   */
  order?: PanelOrder
  /**
   * The window on screen changed — a pan, a zoom, a new block.
   *
   * Fired from the draw loop but **only when the window it names has actually
   * moved**, which is what makes it affordable: a drag is sixty frames a second
   * and the phrase under the map changes a handful of times across one. The
   * argument is deliberately nothing; a listener that wants the window asks
   * {@link MatrixPanel.framedRegion} for it, so there is one answer rather than
   * two that can drift.
   *
   * One caller: the zoom-out button beside the region box, which has to grey
   * itself the moment there is nothing further out to go to.
   */
  onViewMoved?(): void
  /**
   * What the heading above this panel currently says the window is, if anything.
   *
   * Paired with {@link MatrixPanel.setWindowNamedAbove}: the summary line drops
   * the locus only where this returns exactly the string the summary would have
   * opened with, so the elision can never hide a window that was not already on
   * screen. `undefined` for a panel with no heading of its own — a cell of a
   * deck — where the summary is the only place the window is written.
   */
  headingLocus?(): string | null

  /**
   * What a plain click on the map does, said as the reframe hint's last line
   * (§7.2) — `click to see the whole of IV` on a window of one sequence, where a
   * click opens the sequence it is a window on. `null`, or absent, where a click
   * does not go anywhere worth saying.
   */
  clickHint?(): string | null
}

/**
 * *This sequence is circular* — the declaration, as the session passes it round
 * (SPECS §8.15).
 *
 * **Not a control on this panel.** It was one, in the card about the map, and
 * the tickbox is gone: a declaration about the assembly asked one sequence at a
 * time, of whichever one was on screen, is a question in the wrong place, and it
 * left no way to read which sequences had been declared. The ticking is a column
 * of the Chromosomes table now (`ui/ContigsTable.ts`) and the mark is in the
 * General panel's list.
 *
 * What survives is the *reading*: `RegionView` needs to know whether this window
 * may run off the end of its sequence, and it is handed this. Still a
 * presentation rather than a boolean, on `derive`'s rule — the state lives in
 * the session (`state/circular.ts`) and nothing in a view remembers an answer —
 * and `on` is written through when the declaration changes under an open map,
 * which is what lets the ladder be re-armed without the reader losing their
 * zoom.
 */
export interface CircularPresentation {
  /** The sequence it is about, spelled as this map spells it. */
  label: string
  on: boolean
  onChange(on: boolean): void
}

/**
 * How much sequence each axis of the block a view first drew covers
 * (`MatrixPanel.frameSpan`), and the cell it was drawn at.
 */
export interface FrameSpan {
  rows: number
  cols: number
  sequences: { rows: number; cols: number }
  /** Base pairs a cell of that block covered: what its span was rounded to. */
  bpPerCell: number
}

/**
 * The stretch of one sequence a panel is showing, with the sequence's length.
 *
 * Two callers and they do different things with it: the Bookmarks card writes it
 * down, and the zoom-out button widens it. The length is here for the second —
 * widening has to stop at the end of the sequence, and neither caller carries an
 * assembly to look it up in.
 */
export interface FramedRegion {
  contig: string
  start: number
  end: number
  /** The whole sequence's length in base pairs, which is where coordinates stop. */
  length: number
  /**
   * The window runs across the sequence's own origin (§8.15), so `end` is
   * **below** `start` and the window is what lies outside the two.
   *
   * A circular axis panned across its junction shows the same sequence twice —
   * its tail, then its head — and that is one window written backwards rather
   * than two places. Which is a legal region on a declared sequence and an error
   * on every other, so it is flagged rather than left for a caller to notice
   * from the arithmetic: the zoom-out widens it, and the Bookmarks card refuses
   * it, because a BED interval cannot be written backwards.
   */
  wrapped?: boolean
}

/**
 * How big a panel came out, for whoever is laying it out beside others.
 *
 * Both halves are needed and they answer different questions: `lanes` is the
 * room a companion has to *reserve* so its picture sits at the same height,
 * and `plot` is the size that picture has to *be*.
 */
export interface PanelGeometry {
  lanes: Record<LaneEdge, number>
  /** The plot's width in CSS pixels. */
  plot: number
  /**
   * The plot's height in CSS pixels, which is **not** its width.
   *
   * It was, for as long as the only picture was a square. A turned map is a band
   * along its diagonal and is a fraction of the height of the square it came out
   * of (§17.2), so a deck that sized anything from the width alone sized it for
   * a picture that is not on screen — and the thing it sized was the empty cell,
   * which then set the height of its whole row and pushed every map in that row
   * to the foot of a rectangle of air.
   */
  plotHeight: number
}

export interface TurnPresentation {
  /** Whether the reader has asked for the turned view. */
  on: boolean
  /**
   * Absent where this panel draws the turn but does not own it.
   *
   * A companion panel of a deck (§16) is that case, and it is the same rule
   * {@link DerivePresentation.onExpectedChange} states: the turn is one of the
   * things the deck shares, every panel has to draw it, and only one may offer
   * the control. No handler, no button, and the map is still turned.
   */
  onChange?(on: boolean): void
  /**
   * Which way distance grows: `up` for a lone map and for the first file of a
   * comparison, `down` for the second, so the pair meets at one genomic axis.
   */
  direction?: RotateDirection
  /**
   * Whether this block *can* be turned, reported after every read.
   *
   * The gate is a fact about the block rather than about the view — a region of
   * one chromosome can be turned and the whole of a metagenome cannot — and the
   * block is what the panel has. The control is greyed rather than hidden on a
   * `false`, so a reader can see what exists and learn what it wants of them.
   */
  onAvailable?(possible: boolean): void
}

/**
 * What the map needs to offer and apply the arm-frame O/E (§8.15).
 *
 * The frame is the sequence the view is a window on — where it starts in the
 * file's bins, how many it has, where its origin is and whether it is round — so
 * the panel can say which bin of it each row of whatever block arrives is, a
 * rotated one included. `null` where there is no origin to read the arms from,
 * with {@link refusal} saying so.
 */
export interface ArmsPresentation {
  /** The window along the arms in bins while it is on; `undefined` while off. */
  window: number | undefined
  /**
   * The sequence the arms are of, in the **open** map's bins: where it starts
   * on the axis, how many bins it has and which holds the origin — with that
   * grid's bin size and the sequence's length in base pairs, so a block read on
   * another grid can be placed on it.
   */
  frame: {
    startBin: number
    n: number
    origin: number
    circular: boolean
    binsize: number
    length: number
    /** The origin itself, in base pairs, 0-based — what `ori` centres on. */
    originBp: number
  } | null
  /** Why it cannot be offered on this view, or `null` when it can. */
  refusal: string | null
  /** Absent on a panel that applies it without owning the control. */
  onChange?(window: number | undefined): void
  /**
   * Frame the whole circle with its origin in the middle, where the sequence is
   * circular and has one — the way every figure of a bacterial map is drawn,
   * with the arms running out to the corners and meeting at the terminus.
   *
   * @param centred Whether the origin is in the middle of what is drawn now —
   *   the button is lit then, and pressed it frames the sequence as usual again.
   */
  onCentre?(centred: boolean): void
}

const CENTRE_HINT =
  'Frame the whole circle with its origin in the middle: the arms run out to the corners and ' +
  'meet at the terminus.'

const UNCENTRE_HINT =
  'The origin is in the middle of the view. Press to frame the sequence from its first base again.'

const ARMS_HINT =
  'Divide by the decay along both arms of a bacterial chromosome — its secondary diagonal ' +
  'through the origin as well as the main one — so what is left is its compartments. Reads the ' +
  'origin on the Chromosomes table: the first base unless one is set.'

export interface DerivePresentation {
  /** Normalisation to compute from the block; absent for none. */
  normalise?: Normalisation
  /** Whether cells are divided by what their genomic distance predicts. */
  expected: boolean
  /**
   * Absent where this panel applies the derivation but does not own it.
   *
   * A companion panel of a deck (§16) is exactly that case: the derivation is
   * one of the things the deck *shares*, so every panel has to draw it and only
   * one may offer the control — five copies of a shared toggle being five ways
   * for a reader to put the deck out of step with itself. No handler, no
   * control, and the values are still derived.
   */
  onExpectedChange?(on: boolean): void
  /**
   * The baseline against **both** diagonals of a bacterial chromosome (§8.15),
   * offered where the view is one sequence.
   *
   * Absent on every view that is not a window on one sequence, and on a
   * companion that draws it without owning the control.
   */
  arms?: ArmsPresentation
  /**
   * How much despeckling, as the picker's token; `0` for none
   * (`render/smooth.ts`).
   *
   * Shared and applied exactly as {@link expected} is, including on a companion
   * that draws it without offering the control — a deck whose panels smoothed
   * differently would be five pictures that could not be compared, which is the
   * one thing a deck is for.
   */
  smooth: string
  /** Absent on a panel that applies the smoothing but does not own it. */
  onSmoothChange?(token: string): void
  /**
   * Whether the square is replaced by the correlation between its rows.
   *
   * Implies {@link expected}: a correlation of anything but observed-over-expected
   * is a correlation of the distance decay, in which every pair of rows agrees
   * and the picture says nothing. The panel forces it rather than refusing, so
   * the toggle is one click and the caption says both were applied.
   */
  correlate: boolean
  /** Absent on a panel that draws a correlation but does not own the control. */
  onCorrelateChange?(on: boolean): void
  /**
   * Whether every cell is replaced by the baseline {@link expected} divides by.
   *
   * Overrides it rather than combining with it — O/E of the baseline is 1
   * wherever it is anything — so the toggle is greyed while this is on and says
   * why. Carried by the score for the same reason the correlation is: it is one
   * of the answers to "what are these numbers" (`ui/scores.ts`).
   */
  baseline: boolean
  /**
   * Take that baseline along both arms of a circular chromosome (§8.15) — the
   * score picker's `arm decay`.
   *
   * Read along {@link arms} whether or not the toggle is on, at its window or
   * the one it turns on at: this is the arm-frame baseline and no other, so the
   * toggle is greyed while it is drawn, as the O/E's is under any baseline.
   */
  alongArms?: boolean
  /**
   * Compute one, off the main thread.
   *
   * A callback rather than a client, so this file keeps knowing nothing about
   * workers: the session owns the thread, the panel owns the block and the
   * cache, and the seam between them is one array in and one array out. Absent
   * where nothing can compute one, which is what greys the control.
   */
  correlateBlock?(
    values: Float32Array,
    n: number,
    onProgress?: (done: number, total: number) => void,
  ): Cancellable<CorrelationField>
  /**
   * A correlation failed for a reason that was not a cancellation.
   *
   * Reported rather than swallowed, and reported to the *session*, because the
   * panel's own places to put a message are both wrong for it: the veil is over
   * the map a reader is trying to look at, and the view note is rewritten on
   * every render. The toggle is switched off before this is called, so the
   * message describes something that is over.
   */
  onCorrelateFailure?(message: string): void
  /**
   * Run the adaptive despeckle off this thread.
   *
   * A callback rather than a client, exactly as {@link correlateBlock} is and for
   * its reason: the session owns the worker, the panel owns the block and the
   * cache, and the seam is the arrays in and the arrays out. Absent where nothing
   * can run one, in which case the filter is computed inline at whatever it
   * costs — which is right, because the alternative is not doing it at all.
   */
  smoothBlock?(request: SmoothingRequest): Cancellable<SmoothedField>
}

const CORRELATE_HINT =
  'Replace the square by the Pearson correlation between its rows, whose checkerboard is the ' +
  'A/B compartments — the same matrix the Compartments task solves. Implies O/E and balanced ' +
  'counts; one file, square blocks, up to ' +
  `${MAP_CORRELATION_BINS.toLocaleString()} bins a side — a fraction of a second at a thousand, a few at the most.`

/**
 * One entry of the score picker.
 *
 * The entries that are a pipeline or a model rather than a reading carry a
 * note of their own, because the field's hint has no room to say what each
 * does or what it refuses — and a reader hovering that entry is the one
 * asking.
 */
function scoreOption(choice: ScoreChoice): HTMLOptionElement {
  const option = el('option', { value: choice.id, text: choice.label })
  if (choice.correlate === true) option.title = CORRELATE_HINT
  if (choice.baseline === true) option.title = choice.alongArms === true ? ARM_BASELINE_HINT : BASELINE_HINT
  return option
}

/**
 * What a figure is a picture *of*: the file, the genome, and the total the map
 * was drawn to (§6.5) — the three things a panel cannot know from its block.
 */
export interface FigureSubject {
  file: string
  genome?: string
  /**
   * What the picture is of, where the heading does not say it — `null` to read
   * the heading, as every view but one does. A deck's companion is headed by
   * its map's name (§16.10, {@link MatrixPanel.retitle}), and the framing a
   * task runs on and a figure's title, which take the heading for the region,
   * named the file in place of the sequence: *will run on
   * 4DNFI18UHVRO.mcool:1-127,100,000*. A function, because the block it is
   * read off arrives after the panel is built.
   */
  subject?: () => string | null
  /**
   * What the map is drawn to, or `null` for the file as stored. A function,
   * because the reader's answer lands after the panel is built, and a figure
   * saved later has to say what it shows.
   */
  depth?: () => DrawnDepth | null
  /**
   * The share of a `.pairs` file's records the map was binned from, or `null`
   * where every record was (§3.7). A function on {@link depth}'s terms.
   */
  sample?: () => PairsSample | null
}

export interface ComparePresentation {
  /** The two file names, in order: above the diagonal, then below it. */
  labels: [string, string]
  /** How the two are put together — the split, or one derived field. */
  op: CompareOp
  onOpChange(op: CompareOp): void
}

/** What the panel needs to draw annotations against this file. */
export interface AnnotationContext {
  store: AnnotationStore
  /**
   * Which map's lanes this panel draws (`annotations/placement.ts`).
   *
   * The tracks are one list for the whole session; a map draws the ones placed
   * on it, with whatever patch that placement carries. Absent means the
   * session's own map, which is what every view but a deck's companions is.
   */
  map?: MapId
  manual: ManualStore
  client: AnnotationClient
  /**
   * How each group of tracks is drawn and scaled, for this file.
   *
   * The session's instance, the same one the 1D browser is handed: a group is a
   * fact about the tracks, not about whichever surface happens to be showing
   * them (`annotations/groups.ts`).
   */
  groups: GroupSettings
  /**
   * A contig's length in base pairs, from the contigs table.
   *
   * Passed as a lookup rather than a table because an *aggregated* axis carries
   * one cell per contig and no length of its own, and because the panel has no
   * business knowing the reader's table shapes.
   */
  contigLength(name: string): number | undefined
  /**
   * The edited assembly this map is drawn through, where it is drawn through
   * one (§27.7) — and `null` for the file as it is.
   *
   * The reader answers in the edited assembly; the tracks, marks and features
   * are in the file's. Asked each time an axis is built, so a map whose edit
   * changes is drawn through the new one from the next block on
   * (`edit/axis.ts`).
   */
  edited?(): EditedAssembly | null
  /**
   * Where the file's own columns come from (§8.12).
   *
   * Absent on a surface that draws no metadata lanes — the 1D browser, a panel
   * built before the tables were read — and then a metadata row on the card
   * simply has nothing to draw here, which is the same state a `/bins` column
   * is in while its slice is on its way.
   */
  metadata?: MetaSource
  /**
   * Files were dropped on one edge of the map: load them, drawn on that edge.
   *
   * The panel does not load anything itself — it has no loader and no idea what
   * a bigWig is — it only knows *where the pointer was*, which is the one thing
   * the session cannot know. The edge is the whole of what this adds over
   * dropping on the card in the sidebar: aiming at the bottom of the map is a
   * reader saying which stack they want it in, in the same gesture that brings
   * the file in.
   *
   * Absent on a file that cannot carry annotation files at all, which is also
   * what turns the drop rectangles into move-only targets.
   *
   * `null` is the rectangle in the middle, *on this map*: the files are this
   * map's, drawn on its face if they are overlays and on their usual edge if
   * they are tracks (§8.1).
   */
  loadOnEdge?(files: readonly File[], edge: LaneEdge | null): void
  /**
   * The same aim, at a row dragged out of the Files panel.
   *
   * A second door rather than a widening of {@link loadOnEdge}, because what
   * arrives is a different thing: that one takes `File`s, which the drop event
   * already holds, and this one takes the *event*, because the file behind the
   * row has to be fetched and that cannot happen while a drop handler is
   * running. Reading the payload here and awaiting it would also mean this panel
   * knowing how a connected folder is read, which is `browse/`'s business and
   * the session's.
   *
   * Absent for the same reason `loadOnEdge` is: a file that cannot carry
   * annotations has no stack to aim at, and a rectangle that lights up for a
   * drop it will not answer is a target that eats the file.
   */
  pickOnEdge?(event: DragEvent, edge: LaneEdge | null): void
  /**
   * Draw these tracks as the ideogram (§5.11): the map put down, as `v` puts it
   * down, and every chromosome whole with the tracks beside each. The switch in
   * the Tracks card's `picture` row, the browser's own; absent where the
   * ideogram is not offered — on a companion's map, and with the dev feature
   * off (§29).
   */
  ideogram?(): void
}

/**
 * A deck's answer to its lead panel's export controls.
 *
 * Each returns whether it took the gesture: `false` means the deck is one map
 * and the panel should export its own figure, vector and all.
 */
export interface DeckExport {
  save(format: ExportFormat, dpi: number): Promise<boolean>
  copy(dpi: number): Promise<boolean>
}

export class MatrixPanel {
  readonly el: HTMLElement
  /**
   * The colour controls, as a self-contained card. Always built; mounted inside
   * {@link el} unless `detachedControls` was set, in which case the owning view
   * places it. Wired either way — the panel keeps the listeners.
   */
  readonly controlsEl: HTMLElement
  /**
   * The Tracks card: how the lanes are sized, scaled and drawn.
   *
   * Separate from the colour card because the two answer different questions —
   * one is *what the matrix looks like*, the other *what the tracks beside it
   * do* — and because every view mounts this one identically, which is the whole
   * of "the same plotting options everywhere".
   */
  readonly plotEl: HTMLElement
  /**
   * The Export card: resolution, format, save, copy.
   *
   * Its own card and not a row at the foot of another one. Every other control
   * this panel offers changes the picture; this one takes the picture away, and
   * a reader arrives at it having finished with the rest.
   */
  readonly exportEl: HTMLElement
  /**
   * What the map currently *shows*, as opposed to what it holds.
   *
   * A panel-owned node the view mounts on its own subtitle line, because the
   * number changes on every wheel click while the rest of that line is written
   * once per read. The same arrangement the 1D browser's `.browser-zoom` has,
   * for the same reason — and the same words, so `chrI · 23.6 kb` means the same
   * thing whichever picture a reader is looking at.
   */
  readonly viewNote: HTMLElement = el('span', { class: 'view-span' })
  /** The window {@link MatrixPanelOptions.onViewMoved} was last fired for. */
  private framedAt = ''
  /**
   * The cards this panel contributes to whichever view's Aesthetics column.
   *
   * A list rather than two named fields, because it is no longer two: a file
   * that can carry annotations gets a Groups card as well, and every view that
   * mounts a map spreads whatever is here. Naming each card at five call sites
   * is how the fifth one ends up missing the card the other four have — which is
   * exactly how the Groups card came to exist only in the 1D browser.
   */
  readonly cards: readonly HTMLElement[]

  private readonly groupsCard: GroupsCard | null
  /** What each track and map is (§8.24), above Groups as in the 1D browser. */
  private readonly attributesCard: AttributesCard | null
  /**
   * The store the lanes are drawn from.
   *
   * The session's, where it has handed one over — every file has one, a
   * `.metacool` included (§8.5). Where it has not, an empty one that nothing
   * persists, so that everything downstream of a store can be built
   * unconditionally rather than behind four `null` checks. It stays empty: no
   * worker, no loader, no cards, and nothing that could load a file.
   */
  private readonly laneStore: AnnotationStore
  private unsubscribePick: () => void = () => {}

  private readonly canvas: HTMLCanvasElement
  /** The key in the map's top-right corner; two of them under a comparison. */
  private readonly key: MapKey
  private readonly key2: MapKey
  /**
   * The lower reading's key (§5.10), under the first. Editable, as the first is:
   * its bounds are this reading's own, set nowhere else but its tab.
   */
  private readonly keyLower: MapKey
  private readonly keySlot: HTMLElement
  /** The two keys in {@link keySlot}, hidden together where the legend is off or the screen is a phone's. */
  private readonly keys: HTMLElement
  /**
   * How to zoom into a region from here, under the keys while the pointer is
   * over the map ({@link paintReframeHint}).
   */
  private readonly reframeHint: HTMLElement
  /**
   * The box the picture is drawn in, the four handles on its edges, and the
   * room it has (`ui/MapBox.ts`).
   */
  private readonly box: MapBox
  /**
   * What the numbers in the cells are called, before the transform is added.
   *
   * The *outermost* operation, written when the block is derived: `O/E`, a
   * comparison's own phrase, or empty for cells as they were read. The score
   * itself is not in it — that is read from the picker, which is where the
   * reader chose it (see {@link keyFor}).
   */
  private laneListener: ((geometry: PanelGeometry) => void) | null = null
  private hoverListener: ((cell: { row: number; col: number } | null) => void) | null = null
  /**
   * Which map of the deck this panel *is*, for the lanes it draws.
   *
   * The lead when nothing says otherwise, which is every session with no deck in
   * it. It is a property of the panel rather than of the gesture, so anything
   * that moves a lane from here says *which map* it moved it on
   * (`annotations/store.ts`'s `placeAt`).
   */
  private readonly mapId: MapId
  /** Where another panel's pointer is, in this panel's cells. */
  private echo: { row: number; col: number } | null = null
  /** Where another panel's pointer is *on a track*, in this panel's cells. */
  private laneEcho: { axis: 'rows' | 'cols'; unit: number } | null = null
  /**
   * What was derived from the cells as read, in the panel's own word where it
   * has one — `O/E` rather than the derivation's `ICE · O/E` — and without the
   * despeckle: the second half of the key's words ({@link keyWords}).
   */
  private units = ''
  /** What the score is called, where nothing here chose it. */
  private scoreLabel = ''
  /**
   * The score picker, where this panel has one, so it can be told what changed.
   *
   * A `<select>` holds no state worth keeping — the choice belongs to whoever
   * reads the file — so this is only ever *written to*, and only from
   * {@link syncScoreChoice}. `null` on a file with one answer, where offering a
   * dropdown would be offering a choice that cannot be made.
   */
  private scoreSelect: HTMLSelectElement | null = null
  /**
   * The line under the *Map* card's title saying which map of a deck the card
   * sets (§16.5) — the starred one, or every map where none is starred.
   * Hidden on a map with no deck around it, where there is nothing to choose.
   */
  private readonly cardFor = el('p', { class: 'map-card-for hidden' })
  /** Whether the window is too narrow for a key over the picture. */
  private narrow = false
  /** Whether the key is shown — the `legend` overlay; see `ui/plotOptions.ts`. */
  private legendOn = getPlotOptions().legend
  /**
   * The Export card, and every drawing of the figure it saves — PNG, PDF, the
   * deck's cell and the clipboard's copy (`ui/MapFigure.ts`).
   */
  private readonly figure: MapFigure
  private readonly heatmap: HeatmapView
  private readonly titleNode: HTMLElement
  private readonly clip: ClipRange
  private readonly transformSelect: HTMLSelectElement
  private readonly colormapSelect: HTMLSelectElement
  private readonly overlay: HTMLElement
  /**
   * Every button that lights up for a given option — plural, because one of them
   * is offered twice. The crosshair sits in both the Map row and the Tracks row
   * (see `MATRIX_OPTIONS`), and a map keyed one-to-one silently kept only the
   * second: pressing either would work, but the first would never light.
   */
  private readonly optionButtons = new Map<PlotOptionKey, HTMLElement[]>()
  private readonly unsubscribePlotOptions: () => void
  private readonly unsubscribeTextScale: () => void
  private readonly unsubscribeDiagonalLock: () => void
  private readonly themeWatchers: () => void
  private readonly narrowWatcher: () => void
  private readonly observer: ResizeObserver | null
  /** What the figure is called, for the download name. */
  private exportName = 'contact-map'

  private data: MatrixResult | null = null
  /**
   * This map in the page's report of a finished picture (`perf/rendered.ts`):
   * its veil, a paint it has asked for, its lanes' reads and a finer block
   * being read for it are what it is waiting on. `null` until the panel has an
   * element to be on screen as.
   */
  private surface: Surface | null = null
  /** Where this panel is looking, for whoever is keeping N of them in step. */
  private viewportListener: ((rows: [number, number], cols: [number, number]) => void) | null = null
  /**
   * Who to tell where the picture is, in the reader's own bins — see
   * {@link setRefineListener}.
   *
   * A second slot rather than a use of {@link viewportListener}, because a deck
   * already owns that one and the two want different things: the lock wants
   * cells so it can translate between panels, and this wants absolute bins so a
   * read can be made of them.
   */
  private refineListener: ((view: RefineView) => void) | null = null
  /** Who puts the whole domain in hand before a fit; see {@link setWholeListener}. */
  private wholeListener: (() => void) | null = null
  /** Who reads a deck's window past the block in hand; see {@link reachViewport}. */
  private reachListener: ((view: RefineView) => void) | null = null
  /** Who is told a block went in under the view; see {@link setRegridListener}. */
  private regridListener: (() => void) | null = null
  /**
   * The second file's block, when one is open.
   *
   * Kept beside the merged values rather than only merged into them, because a
   * reader hovering a cell wants *both* numbers — the whole question a compared
   * map asks is how the two differ here — and after the merge only one of them
   * is still in the matrix.
   */
  private second: { data: MatrixResult } | null = null
  /**
   * The block and its second as they were read, in the file's order, where
   * {@link data} is what is drawn — the reader's order (§7.6). The tasks, the
   * ladder and a re-run from the top start from these.
   */
  private raw: { data: MatrixResult; second: MatrixResult | undefined } | null = null
  /** The last block put in the reader's order, and the ranks it was put in. */
  private orderedMemo: { from: MatrixResult; ranks: OrderRanks; out: MatrixResult } | null = null
  private unsubscribeOrder: () => void = () => {}
  /**
   * What this block was turned into, kept for the readout and the colourbar.
   *
   * The readout's problem is the compared map's, one step further on: after the
   * derivation the matrix holds a ratio, and a reader hovering a cell is asking
   * about a ratio *and* about the counts behind it. Both are still reachable —
   * the counts from {@link data}, the derived value from here.
   */
  private derived: DerivedValues | null = null
  /**
   * The values the heatmap is drawing — the derived field where there is one,
   * and the block's own values where there is not.
   *
   * A reference to the array already handed to the renderer, not a copy, so the
   * readout is by construction reporting the number under the colour rather than
   * a second computation that could disagree with it.
   */
  private drawn: Float32Array | null = null
  /**
   * The turned block on screen, or `null` for a square map.
   *
   * Kept because the readout cannot work without it: a pointer over a turned map
   * is over a band row and a half-bin column, and the pair of bins that produced
   * the cell is only recoverable through `render/rotate.ts`'s inverse.
   */
  private turned: RotatedBlock | null = null
  /** The turn control, greyed while the block on screen has no diagonal. */
  private turnButton: HTMLElement | null = null
  /**
   * The block drawn round (§7.6), built the first time it is asked for and kept
   * while the panel lives; and the toggle that asks, greyed where the block
   * cannot be.
   */
  private circleView: CircleView | null = null
  private circleButton: HTMLButtonElement | null = null
  /** Where the circle is mounted: beside the grid, in the panel's body. */
  private readonly circleHost: HTMLElement = el('div', { class: 'circle-host' })
  /**
   * The block drawn as two lines (§7.6), built the first time it is asked for
   * and kept beside the circle's view, in the same host, drawn instead of it;
   * and its toggle, beside the circle's.
   */
  private linesView: LinesView | null = null
  private linesButton: HTMLButtonElement | null = null
  /** The Map card's `split by` select, the two lines' own row. */
  private splitSelect: HTMLSelectElement | null = null
  /**
   * The circle's rows the two lines do not answer to — where the rings go —
   * and the two lines' own, each shown only beside its picture.
   */
  private readonly roundOnly: HTMLElement[] = []
  private readonly linesOnly: HTMLElement[] = []
  /**
   * The Map card's rows that are about the square and not the circle — the
   * score, the clip, the overlays, the other picture toggles — set aside while
   * the circle is drawn; and the one row that is only the circle's.
   */
  private readonly squareOnly: HTMLElement[] = []
  private readonly circleOnly: HTMLElement[] = []
  private unsubscribeChordLimit: () => void = () => {}
  private unsubscribeRingPlacement: () => void = () => {}
  private unsubscribeRingColumn: () => void = () => {}
  /** The Tracks card's `name column` while the circle is drawn, lit from the circle's own setting. */
  private columnButton: HTMLElement | null = null
  private tracksSelect: HTMLSelectElement | null = null
  /** The `order` row, shown while the reader's order is not the file's (§7.6). */
  private orderRow: HTMLElement | null = null
  /** The `chords` select, kept so a change made on another circle shows here. */
  private chordSelect: HTMLSelectElement | null = null
  /** The `sections` row and its select: offered where the block can be cut two ways. */
  private sectionsRow: HTMLElement | null = null
  private sectionsSelect: HTMLSelectElement | null = null
  /**
   * Told when the picture turns round or square: the Tracks card's height reads
   * the rings while the circle is drawn and the lanes while it is not.
   */
  private readonly pictureWatchers = new Set<() => void>()
  /** The diagonal lock's toggle, greyed where there is no diagonal to hold the view on. */
  private diagonalButton: HTMLElement | null = null
  /** Whether there is a diagonal to go to: one in the block, and no turn. */
  private diagonalPossible = false
  /**
   * Whether the diagonal can be read in from off the block: the view is one
   * sequence against itself, read as windows by a refine that can reach past
   * the block in hand ({@link setDiagonalReach}), and not turned.
   */
  private diagonalReachable = false
  /** Whether the block in hand can be turned (`isTurnable`). */
  private turnPossible = false
  /** Said by the refine: it reads one sequence against itself, so the diagonal is within reach. */
  private diagonalReach = false
  /**
   * A press far off the diagonal, waiting for its block ({@link reachDiagonal}):
   * the window to show on it, in absolute bins of the open map; what to do once
   * it is shown; and the window on screen when it was asked, which the reader
   * has not moved from if it still is.
   */
  private diagonalGoal: {
    then: 'diagonal' | 'turn'
    target: { rows: Extent; cols: Extent }
    from: RefineView
    /**
     * Shown already, on whichever block reached it first — often one held
     * from long before, coarser than the view, whose cells it is rounded to
     * and whose zoom may not go as far in — and put back on each block read
     * for the view after it, until one places it exactly.
     */
    landed?: boolean
  } | null = null
  /** The adaptive-resolution switch, and its unsubscribe. */
  private stopRefineWatch: (() => void) | null = null
  /** The O/E control, lit from {@link setDerive} rather than from its own click. */
  private expectedButton: HTMLElement | null = null
  /** The arm-frame toggle beside it, where the view is one sequence (§8.15). */
  private armsButton: HTMLButtonElement | null = null
  /** The `ori` action beside it, shown where there is a circle and an origin. */
  private centreButton: HTMLButtonElement | null = null

  /**
   * The despeckle picker, lit from {@link setDerive} for the O/E toggle's
   * reason: the setting is the session's and can move from a link.
   *
   * `null` on a panel that was not given {@link DerivePresentation.onSmoothChange}
   * — a deck companion, which draws the smoothing and does not offer it.
   */
  private smoothSelect: HTMLSelectElement | null = null

  /**
   * The values this panel computes rather than reads, and the jobs that compute
   * them off the main thread: the correlation and the despeckle, their caches,
   * and their lines on the veil (`ui/MapDerivation.ts`).
   */
  private readonly derivation: MapDerivation
  /**
   * The lower triangle's own reading (§5.10): its derivation and jobs, its
   * colour scale, and the Map card's second tab (`ui/LowerReading.ts`).
   */
  private readonly lowerReading: LowerReading
  /**
   * The block the lower reading was read as, where its score needed a read of
   * its own; `null` where it is derived from {@link data}, as it usually is.
   */
  private lowerBlock: MatrixResult | null = null
  /**
   * The lower reading's whole square of values while it is drawn, and `null`
   * while it is not — which is what every other part of the panel asks.
   */
  private lowerSquare: DenseMatrix | null = null
  /** The lower scale its key was last drawn for; `null` until it has been. */
  private lowerPainted: ColorScale | null = null
  /**
   * Whether the renderer's gauge is the upper reading's own square because a
   * lower reading is drawn — so a square map that gains or loses one in place
   * ({@link redraw}) knows to hand the renderer a gauge or take it back.
   */
  private lowerGauged = false
  /** Where the block on screen crosses its diagonal, for the readout's side of it. */
  private lowerSplit: { data: MatrixResult; split: Int32Array } | null = null
  /**
   * The Map card's two tabs and the two panes they show — the map's own
   * settings, and the lower triangle's. The row is hidden wherever the lower
   * reading is not offered, and the map's pane is then the whole card.
   */
  private mapTabs: {
    row: HTMLElement
    map: HTMLButtonElement
    lower: HTMLButtonElement
    mapPane: HTMLElement
    open: 'map' | 'lower'
  } | null = null
  /** The last title {@link setData} was given, so a turn can re-run it. */
  private lastTitle = ''
  /**
   * The square block the band is cut from, kept so a re-cut costs one rotation.
   *
   * The band's depth follows the zoom, so zooming out needs a deeper cut — and
   * re-running the whole derivation for it would put a normalisation and a
   * baseline pass behind a wheel click. Only the geometry has to be redone.
   */
  private square: DenseMatrix | null = null
  /**
   * The distance from the diagonal a **deck** has asked every panel to reach, in
   * base pairs, or `null` for a map that answers to its own box.
   *
   * `null` is the ordinary state and is every map outside a deck. See
   * {@link setTurnReach} for why a deck cannot leave this to the box.
   */
  private deckReach: number | null = null
  /** The neutral value of what is currently drawn, or `null` for a count field. */
  private neutral: number | null = null
  /**
   * Whether what is drawn is a ratio of two maps, whose missing cells — a zero
   * in either map — are drawn in the colormap's middle rather than as paper (§6).
   */
  private ratioOfTwo = false
  /**
   * The presentation to give back when the derivation is switched off, and the
   * transform the derived one is currently holding.
   *
   * A derived field takes over the transform, the colormap and the clip, because
   * none of the three means the same thing about a ratio as about a count — a
   * `vmax` of 8 is a sensible ceiling on `log1p` counts and nonsense on `log2`
   * of a ratio. Taking them is only defensible if they come back, so what was
   * there is held here rather than overwritten.
   */
  private divergingRestore: {
    transform: Transform
    colormap: string
    vmin: number | undefined
    vmax: number | undefined
  } | null = null
  private divergingApplied: Transform | null = null
  /**
   * Whether the scale on this panel is still the seed it was built with, and
   * nobody said what that seed was borrowed from — true until the first
   * derivation is weighed, or the reader touches the scale.
   */
  private freshSeed: boolean
  private transform: Transform
  /** `clip`, or `clip (log10)` under a transform; see {@link paintClipUnits}. */
  private readonly clipLabel: HTMLElement
  private colormap: string
  private manualVmin: number | undefined
  private manualVmax: number | undefined
  private level: 'bin' | 'contig'
  private frame = 0
  /** The scale the colourbar was last drawn for; `null` until it has been. */
  private painted: ColorScale | null = null
  /**
   * The lane stacks — all four of them, on every file.
   *
   * Built unconditionally, including on a panel handed no annotations, where
   * they stay empty. What the panel was given decides what can be *put* in the
   * stacks, not whether the stacks exist: keeping them means the drop zones,
   * the edge-to-edge drag and the loop marks are one code path rather than one
   * with a hole in it.
   */
  private readonly lanes: AnnotationLanes
  /** The grid holding the map and its lanes; the tooltip's positioning parent. */
  private readonly grid: HTMLElement
  /**
   * The map's own box inside that grid — the canvas, the key and the handles.
   *
   * Held for {@link MapBox.measureRoom}, which reads the height a square map would have
   * claimed off this element's `max-height`: the one place the layout writes
   * that number as a length rather than as the `clamp()` it comes from.
   */
  private readonly wrap: HTMLElement
  /** The cell under the pointer, so the lanes can continue the crosshair. */
  private hoverCell: Cell | null = null
  /**
   * The gestures on the lane stacks, and the rectangles inside the map a lane
   * or a file is dropped on (`ui/LaneGestures.ts`).
   */
  private readonly laneGestures: LaneGestures
  /**
   * The layer of controls over each lane stack, and the caret that opens in one.
   *
   * Positioned against {@link grid} rather than given a grid area of their own.
   * `.panel-grid`'s tracks are sized from their content, so a sized child sharing
   * a lane's cell would inflate that track and shrink the map; laid over the grid
   * absolutely, and offset each frame by the canvas's own position in it, they
   * take no space at all. It is the same conversion `MapReadout.placeTooltip`
   * performs, for the same reason.
   */
  private readonly laneLayers = new Map<LaneEdge, HTMLElement>()
  private readonly laneControls = new Map<LaneEdge, LaneControls>()
  /**
   * The buttons over each stack's attribute strip (§8.24) — its cells'
   * tooltips and clicks, its names' sorts and menus — on a layer of their own
   * laid over the grid as {@link laneLayers} are. None on a panel handed no
   * annotations, which has no attributes to draw.
   */
  private readonly stripControls = new Map<LaneEdge, StripControls>()
  private readonly stripLayers: HTMLElement[] = []
  /** The file's attributes as the reader chose to see them, shared with the 1D browser; `null` without annotations. */
  private readonly attributes: AttributeSettings | null
  private laneEditor: LaneEditor | null = null
  /** A Tab out of a lane's box, waiting for the paint of what it committed (§26.8). */
  private laneTabbing: { from: EditorAt; step: 1 | -1 } | null = null
  /**
   * The two axes as annotations see them, rebuilt with every block.
   *
   * Held here rather than only inside {@link lanes}, because the overlays and
   * the click-to-place picker need them too — and three copies of the same
   * mapping is exactly what §8.4 exists to prevent.
   */
  private locusAxes: OverlayAxes = { rows: null, cols: null }
  /**
   * The **square** block's two axes, kept under a turn as well.
   *
   * {@link locusAxes} is what the picture is drawn against, and on a turned map
   * its rows are deliberately `null`: y is distance from the diagonal, which is
   * not a place, and a lane or an overlay asking that axis for a locus is asking
   * the wrong question (`render/rotate.ts`).
   *
   * A **click** is not that question. It lands on a cell, and a cell of a turned
   * band is a cell of the square underneath it ({@link squareCell}) — which has a
   * row coordinate and a column coordinate like any other. This is the pair that
   * turns it back into two loci, and it is the same pair the readout uses, for
   * the same reason: one coordinate system for the pointer, whichever way the map
   * is drawn. Without it, `pick on map` and the right-click menu were silently
   * dead on every turned map, which is the presentation a region view opens in.
   */
  private squareAxes: OverlayAxes = { rows: null, cols: null }
  /**
   * The drawn axes in the reader's own coordinates, where the map is drawn
   * through an edit (§27.7) — the edited sequences, as the region box, the
   * heading and a band dragged for a form name them. {@link locusAxes} is the
   * same picture in the file's coordinates, which the lanes, the marks and
   * every other surface speak. The same object as that one without an edit.
   */
  private ownAxes: OverlayAxes = { rows: null, cols: null }
  /**
   * The block the colour range is measured from, and how much genome it covers.
   *
   * The widest block installed since the view was built — see {@link gaugeFor}.
   * `null` until the first one arrives.
   */
  private gaugeBlock: { spanBp: number; cellBp: number; dense: DenseMatrix } | null = null
  /** The gauge the view is currently measuring from — see {@link gaugeFor}. */
  private gaugeShown: DenseMatrix | null = null
  /**
   * The resolution, in bp, whose block is measured for a range of its own when
   * it lands: one just picked — see {@link refineNow}. Kept until a block at it
   * lands rather than spent on the next block of any grid, so a pick the window
   * is too wide for is measured when the reader zooms in far enough to see it.
   */
  private measureAt: number | null = null
  /**
   * Whether the colour range in force was last measured on a view **off** the
   * diagonal — see {@link followOffDiagonal}.
   */
  private measuredOff = false
  /** The wait for a moved view to settle before its range is followed; see {@link followOffDiagonal}. */
  private offDiagonalTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * The range's gauge as it was on the diagonal, kept while the view is off it
   * so that coming back puts it back — see {@link followOffDiagonal}.
   */
  private keptOnLine: { spanBp: number; cellBp: number; dense: DenseMatrix } | null = null
  /** The open map's own bin size — see {@link openBinsize}. */
  private readonly baseBinsize: number
  /** The plot's wider side, as the resize observer last measured it — see {@link screenWidth}. */
  private screenPx = 0
  /** A box being drawn on a turned map; see {@link previewRect}. */
  private pendingRect: ManualRect | null = null
  /** A picking mode in progress; see {@link armPicking}. */
  private picking: (PickHandlers & {
    /** Called once when the mode ends, however it ends. */
    end(): void
  }) | null = null
  /**
   * What the pointer is over, on the status bar's line and on the card beside
   * the pointer (`ui/MapReadout.ts`).
   */
  private readonly readout: MapReadout
  /**
   * Teardowns for the listeners this panel registers itself: the map's own menu,
   * Escape, the stores' subscriptions and the landing it offers carried lanes.
   * The lane canvases' pointer listeners are {@link LaneGestures}'s, and it
   * releases them.
   */
  private readonly laneListeners: Array<() => void> = []
  /** The stack thicknesses the stylesheet was last told about, per edge. */
  private laneBudget: Record<LaneEdge, number> = { top: -1, right: -1, bottom: -1, left: -1 }
  /**
   * How far the stacks' names run out into the map's corners, by the *side*
   * of the map each corner widens (§8.8) — the left of the map for the bottom
   * stack's names, and so on round.
   */
  private cornerBudget: Record<LaneEdge, number> = { top: 0, right: 0, bottom: 0, left: 0 }
  /**
   * How far the stacks beside the map run on past its foot for their handles
   * (`AnnotationLanes.tailBelow`): the map's row of the grid is that much taller
   * than the map, which a deck lining its maps up has to count (§16.8).
   */
  private laneTail = 0
  /**
   * Room to leave on each edge whether or not this panel has a stack there.
   *
   * Zero on its own, and set by a deck to the largest any of its panels needs
   * (§16.8). Kept apart from {@link laneBudget} rather than folded into it, so
   * that {@link reportGeometry} keeps answering with what this panel's *own*
   * tracks take: a deck that was told the reserved figure back would raise the
   * floor to its own floor for ever.
   */
  private laneFloor: Record<LaneEdge, number> = { top: 0, right: 0, bottom: 0, left: 0 }

  constructor(private readonly options: MatrixPanelOptions) {
    this.baseBinsize = Math.max(1, options.binsize)
    this.transform = options.initial?.transform ?? 'log1p'
    this.colormap = options.initial?.colormap ?? DEFAULT_UI_COLORMAP
    this.manualVmin = options.initial?.vmin
    this.manualVmax = options.initial?.vmax
    // A scale carried from the panel this one replaces, while a derivation had
    // it: the seed is what that derivation drew with, so it is held as applied,
    // and the next weighing either keeps it or gives back what it took.
    const carried = options.initial?.restore
    if (carried !== undefined) {
      this.divergingRestore = {
        transform: carried.transform,
        colormap: carried.colormap,
        vmin: carried.vmin,
        vmax: carried.vmax,
      }
      this.divergingApplied = this.transform
    }
    this.freshSeed = carried === undefined
    this.level = options.initial?.level ?? 'bin'
    this.derivation = new MapDerivation({
      options,
      setBusy: (busy, message) => this.setBusy(busy, message),
      redraw: () => this.redraw(),
    })
    this.lowerReading = new LowerReading({
      options,
      setBusy: (busy, message) => this.setBusy(busy, message),
      redraw: () => this.redraw(),
      rescaled: () => {
        this.installLower()
        this.lowerPainted = null
        this.schedule()
      },
      seed: () => this.lowerSeed(),
      defaults: () => this.options.initial?.defaults,
    })

    this.canvas = el('canvas', { class: 'heatmap-canvas' })
    // The readout and the card beside the pointer, which say what is under it
    // over the map and over every lane (`ui/MapReadout.ts`).
    this.readout = new MapReadout({
      options,
      data: () => this.data,
      turned: () => this.turned,
      second: () => this.second,
      squareCell: (cell) => this.squareCell(cell),
      scoreWord: () => this.scoreWord(),
      derivedReading: (row, col) => this.derivedReading(row, col),
      lower: (cell, square) =>
        this.lowerAt(cell, square)
          ? {
              word: this.lowerReading.scoreWord(),
              reading: this.lowerReading.reading(square.row * (this.data?.ncols ?? 0) + square.col),
              value:
                (this.lowerBlock ?? this.data)?.values[square.row * (this.data?.ncols ?? 0) + square.col] ??
                Number.NaN,
            }
          : null,
    })
    this.titleNode = el('h2', { class: 'panel-title', text: '' })
    this.overlay = el('div', { class: 'panel-overlay hidden' })

    // The lanes and the store behind them, before anything that can *ask* about
    // them: the first scheduled frame measures the stacks, and it runs while
    // the constructor is still building the cards below. Only the canvases are
    // made here; where they are mounted and what listens to them comes later.
    //
    // Where the panel was handed no annotations there is still a store, empty
    // and persisting nothing, so the lane machinery below has one object to be
    // built against rather than a `null` to be checked at every use.
    this.laneStore = options.annotations?.store ?? new AnnotationStore('', { persist: false })
    this.mapId = options.annotations?.map ?? LEAD_MAP
    this.attributes =
      options.annotations === undefined ? null : attributeSettingsFor(options.annotations.store.memoryKey)
    this.lanes = new AnnotationLanes({
      store: this.laneStore,
      ...(options.annotations?.map === undefined ? {} : { map: options.annotations.map }),
      ...(options.annotations?.manual === undefined ? {} : { manual: options.annotations.manual }),
      ...(options.annotations?.client === undefined ? {} : { client: options.annotations.client }),
      ...(options.annotations?.groups === undefined ? {} : { groups: options.annotations.groups }),
      ...(options.annotations?.metadata === undefined
        ? {}
        : { metadata: options.annotations.metadata }),
      // Each stack's names beside the map, in the corner that follows it
      // clockwise, rather than over its data — with the name column on, which
      // is off to begin with (§8.8).
      corners: true,
      // …and what each track is between its names and its data, as the
      // browser's column has it (§8.24).
      ...(this.attributes === null ? {} : { attributes: this.attributes }),
      onChange: () => this.schedule(),
    })

    this.heatmap = new HeatmapView(this.canvas, {
      plotOptions: getPlotOptions(),
      ...readCanvasPalette(this.canvas),
      // Contig labels are drawn only below the Python threshold; above it they
      // would be a grey smear rather than information (`ops/show.py`).
      maxLabels: MAX_CATEGORICAL_TICKS,
      // Gutters are measured from the labels themselves: real contig names run
      // to `NODE_7431_len_134871`, which no fixed margin fits, and a genome with
      // too many contigs to label should not reserve a gutter at all.
      autoMargin: true,
      labelFont: scaleFont(DEFAULT_LABEL_FONT),
      onChange: () => this.schedule(),
      // A double click, a double tap or Home: the whole domain back, not the
      // block the zoom last read ({@link fit}).
      onFit: () => this.fit(),
      onHover: (cell, event) => this.describe(cell, event),
      onCellClick: (cell) => this.emitClick(cell),
      onLabelClick: (axis, block) => this.options.onLabelClick?.(axis, block.label),
      // Shift-drag names a band of one axis. Reported as indices of the block
      // and turned into a *locus* here, because this is the object that knows
      // the axes — and a locus is what both a clipboard and a form want. The
      // renderer has already zoomed, or not, according to its band mode.
      onBand: (axis, span) => this.bandDragged(axis, span),
      // A box drawn for a form that asked for one. Resolved here, like the band
      // above and for the same reason: the renderer knows cells and this is the
      // object that knows which sequence and which base pair they are.
      onDrawn: (box: DrawnBox) => this.boxDrawn(box),
      // …and the same box on every move while it is drawn, so a turned map can
      // show what is coming. See {@link previewRect}.
      onDrawing: (box: DrawnBox | null) => this.previewRect(box),
      // Only wired when the view wants it; without it a drag zooms, which is
      // the renderer's own behaviour.
      ...(options.onSelectRegion === undefined
        ? {}
        : { onSelect: (box: SelectionBox) => this.emitSelection(box) }),
      // Wired whichever of the two a selection does: what was framed goes on the
      // clipboard either way, which is the 2D half of what Shift-drag does in
      // one dimension.
      onSelectionMade: (box: SelectionBox) => this.copySelection(box),
      // Wired whichever the drag does. The numbers are what makes a marquee
      // aimable, and a box that zooms needs them exactly as much as one that
      // opens a region — more, if anything, since a zoom leaves no address bar
      // entry saying where it went.
      selectionLabel: (box) => this.describeSelection(box),
    })
    this.heatmap.attach()
    this.watchContextMenu()
    // The reader's two bounds are editable *here*, in the corner of the map,
    // and not only in the clip card: somebody who can read a bound off a legend
    // will try to change it there. The second file's key is not editable — it
    // describes the first file's clip converted into the second's counts, and a
    // caret in it would be a control over an arithmetic result.
    this.key = new MapKey({
      onChange: (bound, value) => {
        if (bound === 'lo') this.manualVmin = value ?? undefined
        else this.manualVmax = value ?? undefined
        this.rescale()
      },
    })
    this.key2 = new MapKey()
    this.keyLower = new MapKey({ onChange: (bound, value) => this.lowerReading.setBound(bound, value) })

    const transformSelect = el('select', { class: 'select' })
    this.transformSelect = transformSelect
    for (const name of TRANSFORMS) transformSelect.appendChild(el('option', { value: name, text: name }))
    transformSelect.value = this.transform
    transformSelect.addEventListener('change', () => {
      this.transform = transformSelect.value as Transform
      // A clip is a pair of numbers in transformed units, so it does not survive
      // a change of transform: `vmax = 8` is a sensible ceiling under `log1p`
      // and a black image under `none`. Back to auto, which is right for both.
      this.manualVmin = undefined
      this.manualVmax = undefined
      this.rescale()
    })

    const colormapSelect = el('select', { class: 'select' })
    this.colormapSelect = colormapSelect
    for (const name of COLORMAP_NAMES) {
      const safe = COLOR_VISION_SAFE_COLORMAPS.includes(name)
      colormapSelect.appendChild(el('option', { value: name, text: safe ? `${name} ✓` : name }))
    }
    colormapSelect.value = this.colormap
    colormapSelect.title = 'A ✓ marks a colour-vision-safe map.'
    colormapSelect.addEventListener('change', () => {
      this.colormap = colormapSelect.value
      this.rescale()
    })

    // The unit the boxes are in, in the label: `clip (log10)`. The caption
    // under them is in counts, so without it the row shows two number systems
    // and names neither — a reader who typed the caption's own `0.089` into a
    // log10 box clipped the map a thousandfold too high and nothing said so.
    this.clipLabel = el('span', { class: 'field-label' })
    this.paintClipUnits()
    this.clip = new ClipRange({
      onChange: (clip) => {
        this.manualVmin = clip?.vmin
        this.manualVmax = clip?.vmax
        // Back to auto is measured on what is in view, whatever range was in
        // force, and kept from here as any range is (§7.1).
        if (clip === null) this.measureInView()
        this.rescale()
      },
      // The boxes are in transformed units, as the key in the map's corner is;
      // the caption says what those are in the units the readout under the
      // pointer uses — and in the word for them the key and the readout
      // already use.
      format: (value) => formatCount(inverseTransform(value, this.transform)),
      unit: () => (this.comparisonLabel() !== null ? '' : this.scoreWord()),
    })

    // Every field lives in the *Map* card, a companion's included. A companion
    // used to carry the score, the transform, the ramp and the clip in a menu
    // in its picture's corner instead; that menu is gone, and the Aesthetics
    // column shows the **starred** map's card (§16.5), so one card sets one map
    // and there is never a second copy of a control over one scale.
    // Not `field()`: that wraps its control in a `<label>`, and a label around
    // four inputs and a button focuses whichever one it feels like.
    const clipRow = el(
      'div',
      {
        class: 'field field-clip',
        title:
          'Where the colourmap starts and saturates. ' +
          'Auto is 0 to the 99th percentile of the values in view.',
      },
      // The transform in the label, because the boxes are in transformed
      // units while the caption under them is in the units the readout under
      // the pointer uses: `-4.182` and `0.000066` are the same bound written
      // two ways, and with neither of them named a reader typing a clip could
      // not tell which to type.
      this.clipLabel,
      this.clip.el,
    )
    // The circle's ramp runs over the chords drawn, not over the square's cells
    // — its diagonal is not on the circle — so the square's clip is the square's.
    this.squareOnly.push(clipRow)
    const controls: HTMLElement[] = [
      field(
        'transform',
        transformSelect,
        'How a value becomes a colour — none, log10, log2 or log1p; the same as the metacooler show command’s transform.',
      ),
      // `colours`, which is what a lane's own row calls the same control: the
      // card said `colormap`, the lane row said `colours` and the 3D card says
      // `colour by`, so one column carried two spellings and three names for
      // one kind of choice. `colormap` survives as the technical word in SPECS
      // and in the CLI, where it is a parameter rather than a label.
      field('colours', colormapSelect, 'The ramp; a ✓ marks a colour-vision-safe one. afmhot_r is what the CLI draws.'),
      ...(options.round === undefined ? [] : [this.sectionsField(), this.chordsField(), this.tracksField()]),
      ...(options.round?.lines === undefined ? [] : [this.splitField()]),
      ...(options.order?.reset === undefined ? [] : [this.orderField()]),
      clipRow,
    ]

    // Ahead of the transform in the row, because it is a question about the
    // *numbers* and the two after it are questions about the picture — and
    // because it belongs beside the score and the baseline, which is where a
    // reader looks for "what am I being shown". Offered only where this panel
    // owns the setting, on {@link DerivePresentation.onExpectedChange}'s rule.
    const onSmoothChange = options.derive?.onSmoothChange
    if (onSmoothChange !== undefined) {
      const smoothSelect = el('select', { class: 'select' })
      this.smoothSelect = smoothSelect
      for (const choice of SMOOTH_CHOICES) {
        smoothSelect.appendChild(el('option', { value: choice.id, text: choice.label }))
      }
      smoothSelect.value = options.derive?.smooth ?? '0'
      smoothSelect.addEventListener('change', () => {
        onSmoothChange(smoothSelect.value)
      })
      // One or two sentences, as a tooltip is (§26.4). What this replaces
      // was a hundred and thirty words — why a ratio smooths both files,
      // what an adaptive window does away from the diagonal, why it is off
      // by default — in a `title` that shows for a few seconds and cannot be
      // scrolled. That argument is in SPECS §7.5, where it can be read.
      const smoothRow = field(
        'smooth',
        smoothSelect,
        'Average each cell with the cells around it before anything is compared or divided. ' +
          'Adaptive widens the window where the counts thin out, and turns the O/E on.',
      )
      this.squareOnly.push(smoothRow)
      controls.unshift(smoothRow)
    }

    /**
     * One overlay toggle. It *writes* to the shared store and *reads* from the
     * subscription below, so a toggle flipped from the command palette lights
     * the same button up — the button never holds the state itself.
     */
    // The same marks the 1D browser's Tracks card uses, from the same table. A
    // column of eight worded buttons is eight lines of prose where the browser
    // beside it has two rows of glyphs — and they are the same eight options.
    const optionToggle = (key: PlotOptionKey): HTMLElement => {
      const { label, hint } = PLOT_OPTION_LABELS[key]
      const node = iconButton(
        PLOT_OPTION_ICONS[key],
        withKey(`${label} — ${hint}`, PLOT_OPTION_KEYS[key]),
        () => setPlotOption(key, !getPlotOptions()[key]),
        { class: 'btn btn-icon btn-toggle', size: 15 },
      )
      const known = this.optionButtons.get(key)
      if (known === undefined) this.optionButtons.set(key, [node])
      else known.push(node)
      return node
    }

    this.figure = new MapFigure({
      heatmap: this.heatmap,
      lanes: this.lanes,
      canvas: this.canvas,
      laneGeometry: () => this.laneGeometry(),
      renderKeys: (ctx, scale, origin) => this.renderKeys(ctx, scale, origin),
      caption: (now) => this.figureCaption(now),
      exportName: () => this.exportName,
      round: () => {
        const figure = this.roundView()?.figure() ?? null
        return figure === null ? null : { ...figure, caption: (now: Date) => this.circleCaption(now) }
      },
    })
    this.exportEl = this.figure.card

    this.plotEl = el(
      'div',
      { class: 'controls-card' },
      // "Tracks", not "Plot": beside a contact map there are two pictures on
      // screen, and everything left in this card draws on the lanes. The card
      // that draws on the matrix is called Map, and between the two names there
      // is no longer a control a reader has to find by trying it.
      cardTitle('Tracks', 'palette', 'controls-title'),
      el(
        'div',
        { class: 'panel-controls' },
        // Which picture the tracks are drawn as (§5.11): beside this map, or as
        // the ideogram, which puts the map down to draw every chromosome whole
        // with the tracks beside each — the browser's own switch, in the same
        // row of the same card.
        ...(options.annotations?.ideogram === undefined
          ? []
          : [pictureRow(ideogramSwitch(() => this.options.annotations?.ideogram?.()))]),
        // Marks rather than sentences, and the same marks the 1D browser's
        // Tracks card uses: these are the same actions, and a reader should not
        // have to learn them twice because there happens to be a matrix above
        // the tracks this time. The words survive in the tooltips.
        //
        // Under a label, like every other row in this card. Three near-identical
        // vertical arrows with no word over them were the first thing in the
        // column and the least explained thing in it.
        el(
          'div',
          { class: 'field field-block' },
          el('span', { class: 'field-label', text: 'all tracks' }),
          el(
            'div',
            { class: 'plot-icon-row' },
            iconButton(
            'chevrons-up-down',
            withKey(
              'Autoscale every track to what is in view — a group resolves as a group',
              KEYS.autoscale,
            ),
            () => this.autoscaleTracks(),
            { class: 'btn btn-icon', size: 15 },
          ),
          // Stretch, only where there are lanes to stretch. On a file that
          // cannot carry annotations (§8.5) the row would be a control that
          // never does anything, which is worse than a row of two.
          ...(options.annotations === undefined
            ? []
            : [
                iconButton(
                  'unfold-vertical',
                  withKey(
                    'Stretch every track to fill the height there is, all of them to one height',
                    KEYS.stretch,
                  ),
                  () => this.fitTracks(),
                  { class: 'btn btn-icon', size: 15 },
                ),
                iconButton(
                  'fold-vertical',
                  'Shrink every track to the height of the shortest of them',
                  () => this.shrinkTracks(),
                  { class: 'btn btn-icon', size: 15 },
                ),
                // Where the names stand: over each track, the default, or in
                // the map's corners (§8.8). The 1D browser's name column, in
                // the same place in its own card, and the same preference —
                // a reader who wants the names beside the tracks wants them
                // there on both surfaces.
                optionToggle('gutter'),
                // The attribute strip's, after it, as in the browser's card:
                // the strip stands before the data whether the names do or
                // not, with the corners opened for it alone if need be (§8.24).
                // The square's alone: the circle's rings and the two lines
                // draw no strip, so it steps aside while either is drawn.
                ((): HTMLElement => {
                  const toggle = optionToggle('strip')
                  if (this.options.round !== undefined) toggle.classList.add('square-only')
                  return toggle
                })(),
              ]),
          ),
        ),
        // The same box the browser's Tracks card carries, applying the same rule
        // to the same tracks: the two are one decision taken two ways — fill the
        // window, or this many pixels — and a reader who has just stretched two
        // lanes into two four-hundred-pixel strips reaches for this immediately
        // afterwards.
        ...(options.annotations === undefined
          ? []
          : [
              trackHeightField((px) => this.setTrackHeight(px), {
                lanes: () => this.sizedLanes(),
                subscribe: (onChange) => {
                  const off = this.laneStore.subscribe(onChange)
                  this.pictureWatchers.add(onChange)
                  return () => {
                    off()
                    this.pictureWatchers.delete(onChange)
                  }
                },
              }),
            ]),
        // The four that draw on the matrix used to sit under these, in the same
        // card, separated by a label — and a label is not a card. They are in
        // Map now, beside the transform and the ramp they belong with; stored
        // together all the same, so a crosshair turned off here is off in the 1D
        // browser too, since it is the same preference about the same gesture.
        //
        // What is left is the ones this column does not already offer above.
        // The crosshair and the card are about both pictures and used to be in
        // both rows, lit together: two identical buttons ten lines apart read as
        // two settings, and a reader who turned one off watched the other go
        // dark and wondered what else was coupled. The browser's Tracks card,
        // which has no Map card over it, still offers the whole list
        // (`ui/plotOptions.ts`).
        el(
          'div',
          { class: 'field field-block' },
          el('span', { class: 'field-label', text: 'overlays' }),
          el(
            'div',
            { class: 'plot-icon-row' },
            ...TRACK_ONLY_OPTIONS.map(optionToggle),
            // The name column, while the circle is drawn: the rings' names in
            // a column before twelve, the arcs ending short of it (§7.6). The
            // 1D browser's mark, key and word, but the circle's own setting —
            // on until the reader turns it off — so turning the map round
            // leaves the browser's column as the reader set it. Beside the
            // square the lanes are named in the map's margins and have no
            // column to switch on, so it steps aside there.
            ...(this.options.round === undefined ? [] : [this.columnToggle()]),
          ),
        ),
        // The two legibility numbers on one line, because they are one question
        // asked twice — how easily can this picture be read — and the second is
        // the same control the browser's Tracks card carries, writing the same
        // field of the same store: a reader who faded the tracks beside the map
        // and then closed it finds them faded in the browser, which is what
        // "these are the same tracks" has to mean.
        this.options.annotations === undefined
          ? textScaleField()
          : fieldPair(textScaleField(), everyTrackOpacityField(this.options.annotations.store)),
      ),
    )
    // The matrix's own labels are the one thing a scale change does not simply
    // redraw: the gutters they sit in are measured from the font, so the canvas
    // has to be told rather than repainted. Both legends, because a compared map
    // has two and updating one leaves the other at the old size.
    this.unsubscribeTextScale = subscribeTextScale(() => {
      this.heatmap.setLabelFont(scaleFont(DEFAULT_LABEL_FONT))
      this.painted = null
      this.schedule()
    })
    // Armed and disarmed from a form in the sidebar, and what changes here is
    // what the next Shift-drag on the picture means — so the map has to be told
    // rather than asked, and told at the moment the button is pressed rather
    // than at the moment the hand moves.
    this.unsubscribePick = subscribePick(() => {
      this.heatmap.setBandMode(isArmed() ? 'pick' : 'zoom')
    })
    this.unsubscribePlotOptions = subscribePlotOptions((options) => {
      this.heatmap.setPlotOptions(options)
      this.paintPlotOptions(options)
      // The key is the panel's, not the renderer's, so the renderer's copy of
      // the option changes nothing on its own: hidden here, and skipped in the
      // export, which draws what the screen shows.
      this.legendOn = options.legend
      this.keys.classList.toggle('hidden', this.narrow || !this.legendOn)
      // Put away now, not on the next pointer move: a control that needs the
      // hand to twitch before it takes effect reads as not having worked.
      if (!options.tooltip) this.readout.hide()
    })
    // The box the picture is drawn in and the handles on its edges, which
    // follow the session's two sizes from here on (`ui/MapBox.ts`).
    this.box = new MapBox({
      heatmap: this.heatmap,
      lanes: this.lanes,
      grid: () => this.grid,
      picture: () => (this.el.classList.contains('is-circle') ? this.circleHost : this.grid),
      wrap: () => this.wrap,
      turned: () => this.turned,
      hostSize: () => this.readout.hostSize,
      schedule: () => this.schedule(),
      stackRoom: (edge, sizeOf) => this.stackRoom(this.lanes.thicknessOf(edge, sizeOf), edge),
      store: () => this.laneStore,
    })
    // Every map's, a companion's as well as the lead's: a deck's maps move as
    // one, and one held on its diagonal beside one that was not would be dragged
    // off it by its own neighbour (`ui/diagonalLock.ts`).
    this.heatmap.setDiagonalLock(diagonalLocked())
    this.unsubscribeDiagonalLock = subscribeDiagonalLock((on) => {
      // Where it would land before the view moves: the foot of the picture's
      // own centre, which the slide below may only go part of the way to.
      const goal = on ? this.diagonalFoot() : null
      this.heatmap.setDiagonalLock(on)
      this.paintDiagonalLock(on)
      if (goal !== null) this.reachDiagonal('diagonal', goal)
      else if (this.diagonalGoal?.then === 'diagonal') this.diagonalGoal = null
      this.paintReframeHint()
      this.schedule()
    })

    // Offered whenever there is more than one answer. A file with no weights and
    // no extra columns has exactly one thing its cells can be, and a dropdown
    // with a single entry is a control that cannot be used — it says "you have a
    // choice here" and then refuses to make one.
    const scores = options.scores
    if (scores !== undefined && scores.choices.length > 1) {
      const select = el('select', { class: 'select' })
      this.scoreSelect = select
      select.append(...scores.choices.map(scoreOption))
      select.value = scores.current
      nameScore(select)
      select.addEventListener('change', () => {
        nameScore(select)
        // Through the list held now rather than the one built with: a circle
        // ticked since offers an entry the first never had ({@link offerScores}).
        const choices = this.options.scores?.choices ?? scores.choices
        const picked = choices.find((choice) => choice.id === select.value)
        if (picked !== undefined) scores.onChange(picked)
      })
      // No transform is forced by any of these. Balanced values are fractions, so
      // `log10` of them is negative throughout, which the auto rule used to
      // answer with `[0, 1]` — a blank panel — and the old tickbox used to dodge
      // by switching the transform to `log1p` behind the user's back. Both the
      // rule and `log10`'s treatment of zero now handle a sub-unit matrix, so the
      // transform is the user's choice again (`render/scale.ts`), which is also
      // what makes an unknown extra column safe to offer: whatever it holds, the
      // reader can find a transform that shows it.
      // **Beside its label, like the three selects under it.** It was a block
      // field, and the reason was real — beside a 6.5 rem label the select was
      // about seven characters wide and the native arrow ate the last of them,
      // so the one word a reader checks before reading a map read `balancec`.
      // The answer was the label column, not the shape of this one row: at
      // 4.6 rem every option in this card fits beside its label, and a card
      // that held one label above its dropdown and three beside theirs was
      // four rows of two different shapes for one kind of question.
      const scoreField = field(
        'score',
        select,
        // Two sentences. What this replaces was ninety words describing all
        // seven entries, in a tooltip that shows for a few seconds — and each
        // entry that needs a note already carries one on its own option, which
        // is where a reader hovering that entry will find it.
        'What the cells are: the stored counts, cooler’s balanced matrix, or a reading ' +
          'computed here from the block on screen. Each of those has its own note on hover.',
      )
      // First among the value fields: it is the question the other three answer
      // *about* — what the numbers are, before how they are transformed,
      // ramped and clipped.
      this.squareOnly.push(scoreField)
      controls.unshift(scoreField)
    }

    if (options.compare !== undefined) {
      const compare = options.compare
      const opSelect = el('select', { class: 'select' })
      for (const name of COMPARE_OPS) {
        opSelect.appendChild(el('option', { value: name, text: COMPARE_OP_LABELS[name] }))
      }
      opSelect.value = compare.op
      opSelect.addEventListener('change', () => {
        if (isCompareOp(opSelect.value)) compare.onOpChange(opSelect.value)
      })
      const compareRow = field(
        'compare',
        opSelect,
        `How the two files are put together. Split draws ${compare.labels[0]} above the ` +
          `diagonal and ${compare.labels[1]} below it, each in its own counts; ratio and ` +
          'difference draw one derived field over the whole square, centred where the two agree.',
      )
      this.squareOnly.push(compareRow)
      controls.unshift(compareRow)
    }

    // The turn and the baseline: two switches, one row, and both of them
    // toggles rather than the button and the tickbox they used to be.
    //
    // They belong together because they are the two controls that change *what
    // picture this is* — one the geometry, one the units — as against the score
    // and the clip, which change what a number is worth, and the overlays, which
    // change what is drawn over it. And they are toggles because they are
    // states, not actions: an icon button that looks the same before and after
    // it has been pressed is the one shape a reader cannot read the setting off,
    // and a tickbox beside it made the same setting look like a different kind
    // of thing. Same mark, same lit state, same `aria-pressed` as every overlay.
    const picture: HTMLElement[] = []

    // The refit, first: it is the only one of these that is an *action*, and
    // the one that says what the other three are a picture of. Unlit, as the
    // recentre-on-diagonal beside it is, because there is no state to read off
    // either of them. It stays while the circle is drawn, which zooms too.
    const refit = iconButton(
      'maximize',
      withKey('Undo every pan and zoom — a double click on the plot does too', KEYS.fit),
      () => this.fit(),
      { class: 'btn btn-icon', size: 15 },
    )
    picture.push(refit)

    // The circle, beside the refit (§7.6): the other picture of a metagenome,
    // and so the one toggle in this row that stays when it is drawn — every
    // other control here is about the square and steps aside with it. A light,
    // as `O/E` is and the turn is not: its mark is the same either way, so the
    // tint is what says it is on.
    const circle = options.round
    if (circle !== undefined && circle.onChange !== undefined) {
      const button = iconButton(
        'orbit',
        CIRCLE_HINT,
        () => {
          // Through `this.options`, for the turn's reason: the session swaps a
          // fresh presentation in on every render.
          const held = this.options.round
          held?.onChange?.(held.on !== true)
        },
        { class: 'btn btn-icon btn-toggle', size: 15 },
      )
      button.setAttribute('aria-pressed', String(circle.on === true))
      this.circleButton = button
      picture.push(button)
    }
    // The two lines (§7.6), beside the circle: the same block, its genomes split
    // in two by a column of the Genomes table. A light, as the circle is; the
    // two are one picture or the other.
    const lines = options.round?.lines
    if (lines !== undefined && lines.onChange !== undefined) {
      const button = iconButton(
        'align-vertical-space-between',
        LINES_HINT,
        () => {
          const held = this.options.round?.lines
          held?.onChange?.(held.on !== true)
        },
        { class: 'btn btn-icon btn-toggle', size: 15 },
      )
      button.setAttribute('aria-pressed', String(lines.on === true))
      this.linesButton = button
      picture.push(button)
    }

    // *Refine on zoom* is the resolution row's tick and the palette's command
    // (`ui/ResolutionRow.ts`), never a switch on one map: a deck of five maps
    // that disagreed about whether the zoom reads would be five answers to one
    // question. Watched for the note under the map; unsubscribed with the panel.
    this.stopRefineWatch = subscribeRefine(() => {
      // The note under the map tells a reader what zooming will do, and it now
      // tells them a different thing.
      this.schedule()
    })

    const turn = options.turn
    if (turn !== undefined && turn.onChange !== undefined) {
      // Read back through `this.options` rather than through the object
      // captured here. The session builds a fresh presentation on every render
      // and {@link setTurn} swaps it in, so a closure over the construction-time
      // one answers "is it turned?" with the state the panel opened in — and the
      // control becomes a one-way switch that asks for a flip that is already on
      // and can never ask for it to come off.
      const button = iconButton(
        TURN_ICONS.off,
        TURN_HINT,
        () => {
          const held = this.options.turn
          // Far off the diagonal, the stretch across the view is read as the
          // square it cuts from its own sequence first, and turned once it is
          // in: the block in hand has no diagonal to turn on (§17.2).
          if (held?.on !== true && !this.turnPossible && this.reachDiagonal('turn')) return
          held?.onChange?.(held.on !== true)
        },
        { class: 'btn btn-icon btn-toggle', size: 15 },
      )
      this.turnButton = button
      this.paintTurn(turn.on === true)
      picture.push(button)

      // Beside the turn, and offered by whoever offers it: the turn *makes* a
      // picture of the diagonal and this one *holds the view on* it, and in a
      // deck the lock is every map's. A companion, which draws the turn without
      // owning the control, has no more business owning this one.
      //
      // A toggle, lit while the view is held: it used to be an action — the view
      // slid onto the diagonal, once — and every gesture after it slid the view
      // off again, so a reader reading along the diagonal pressed it after every
      // drag. Locking does that press and then keeps to it (§7.2).
      const diagonalButton = iconButton(DIAGONAL_ICON, diagonalHint(), () => void toggleDiagonalLock(), {
        class: 'btn btn-icon btn-toggle',
        size: 15,
      })
      this.diagonalButton = diagonalButton
      // Disabled until a block says otherwise: the panel is built before
      // anything is read, and a control that is live before there is a picture
      // to move is one that does nothing when pressed.
      this.paintDiagonal(false)
      this.paintDiagonalLock(diagonalLocked())
      picture.push(diagonalButton)
    }

    // The baseline. A control of its own rather than an entry in the score
    // picker, because it composes with every entry in that list rather than
    // being one more of them: `O/E` of balanced counts is the standard reading,
    // and folding it in would make the two mutually exclusive for no reason but
    // the shape of the control.
    const derive = options.derive
    if (derive !== undefined && derive.onExpectedChange !== undefined) {
      const onExpectedChange = derive.onExpectedChange
      // Two letters and a stroke, not a glyph. Every mark in these rows stands
      // for something with a shape — a ruler, a grid, a crosshair — and a ratio
      // has none; the nearest drawn thing is a division sign, which would say
      // "divide" without saying by what. `O/E` is what the field is called in
      // every paper it appears in and what the colourbar beside it already says,
      // so the button is simply that, set to the size the marks beside it are.
      const button = el('button', {
        class: 'btn btn-icon btn-toggle btn-word',
        title: OE_HINT,
        attrs: { type: 'button', 'aria-label': OE_HINT },
      })
      button.append(el('span', { class: 'btn-word-text', text: 'O/E' }))
      button.addEventListener('click', () => {
        onExpectedChange(this.options.derive?.expected !== true)
      })
      this.expectedButton = button
      this.paintExpected(this.expectedInForce())
      this.gateExpected()
      picture.push(button)

      // Beside the O/E it modifies, and only where there is one sequence for it
      // to be about. A word, like the O/E's: the thing it divides out has no
      // shape of its own to draw a mark from.
      //
      // **Made with the O/E and shown by the presentation**, never decided once
      // here: the row is built with the panel, and the origin a task places, or
      // the circle the first open ticks, arrives after it — so a button built
      // only if the answer was already in stayed missing until the view was
      // rebuilt, and an `ori` that captured its origin centred on the old one
      // after a second run moved it. Both read the live presentation instead.
      const armsButton = el('button', {
        class: 'btn btn-icon btn-toggle btn-word',
        title: ARMS_HINT,
        attrs: { type: 'button', 'aria-label': ARMS_HINT },
      })
      armsButton.append(el('span', { class: 'btn-word-text', text: 'arms' }))
      armsButton.addEventListener('click', () => {
        const held = this.options.derive?.arms
        held?.onChange?.(held.window === undefined ? DEFAULT_ARM_WINDOW : undefined)
      })
      this.armsButton = armsButton
      picture.push(armsButton)
      // A toggle, lit while the origin is in the middle of what is drawn:
      // pressed then, it frames the sequence from its first base again (§8.15).
      // Read off the window on screen rather than off the view's named region,
      // which a pan does not move.
      const centre = el('button', {
        class: 'btn btn-icon btn-toggle btn-word',
        title: CENTRE_HINT,
        attrs: { type: 'button', 'aria-label': CENTRE_HINT, 'aria-pressed': 'false' },
      })
      centre.append(el('span', { class: 'btn-word-text', text: 'ori' }))
      centre.addEventListener('click', () =>
        this.options.derive?.arms?.onCentre?.(this.centredOnOrigin()),
      )
      this.centreButton = centre
      picture.push(centre)
      this.paintArms(derive.arms)
    }

    for (const control of picture) {
      if (control !== this.circleButton && control !== this.linesButton && control !== refit) this.squareOnly.push(control)
    }
    if (picture.length > 0) {
      controls.unshift(
        el(
          'div',
          { class: 'field field-block' },
          el('span', { class: 'field-label', text: 'picture' }),
          el('div', { class: 'plot-icon-row' }, ...picture),
        ),
      )
    }

    if (options.levels && options.levels.length > 1) {
      const levelSelect = el('select', { class: 'select' })
      for (const name of options.levels) {
        levelSelect.appendChild(
          el('option', { value: name, text: options.levelLabels?.[name] ?? name }),
        )
      }
      levelSelect.value = this.level
      levelSelect.addEventListener('change', () => {
        this.level = levelSelect.value as 'bin' | 'contig'
        options.onLevelChange?.(this.level)
      })
      const levelRow = field('level', levelSelect, 'Summed from the loaded matrix — no further reads.')
      // A genome's circle is its contigs at either level — the same chords
      // summed from bins or from contig cells — so the choice is the square's.
      this.squareOnly.push(levelRow)
      controls.unshift(levelRow)
    }

    // **There is no circular tickbox here any more** (§8.15). It sat in the card
    // about the map, which was the right card for what it *changes* and the
    // wrong place for what it *is*: a declaration about the assembly — which of
    // these sequences is a plasmid, which is the mitochondrion — asked one
    // sequence at a time, of whichever one happened to be on screen, and
    // readable nowhere. It is a column of tick boxes in the Chromosomes table
    // now, beside the lengths, where every sequence is a row; the General
    // panel's list wears the mark; and this panel still *reads* the answer
    // through `RegionViewProps.circular`, which is what arms the wrapped read.

    // The marks that draw on the matrix, in the card about the matrix. They
    // spent a release at the bottom of the Tracks card under a label reading
    // "matrix", two rows below four buttons that do nothing to it — which is a
    // card apologising for holding the wrong things.
    //
    // **Only things that light.** The refit used to lead this row, on the
    // argument that five marks fit across the column and a row of one reads as
    // a category with one member. But it is the one mark under `overlays` that
    // never lights, beside seven that do — so a reader counting what is drawn
    // on their map found an eighth overlay that was apparently off, and turned
    // it on by pressing it, and lost their pan. It is in the `picture` row
    // above with the turn and the diagonal, which is where the actions that are
    // about the picture rather than about what is drawn over it now live.
    const overlaysRow = el(
      'div',
      { class: 'field field-block' },
      el('span', { class: 'field-label', text: 'overlays' }),
      el(
        'div',
        { class: 'plot-icon-row' },
        ...MATRIX_OPTIONS.map((key) => {
          const toggle = optionToggle(key)
          // Drawn round, the names, the key, the guide line and the card are
          // the circle's too (§7.6); dividers, breaks and ticks are marks on
          // the square's cells and edges, and step aside while it is drawn.
          if (this.options.round !== undefined && !CIRCLE_OPTIONS.includes(key)) toggle.classList.add('square-only')
          return toggle
        }),
      ),
    )
    controls.push(overlaysRow)
    for (const row of this.squareOnly) row.classList.add('square-only')
    for (const row of this.circleOnly) row.classList.add('circle-only')
    for (const row of this.roundOnly) row.classList.add('round-only')
    for (const row of this.linesOnly) row.classList.add('lines-only')

    const mapPane = el('div', { class: 'panel-controls' }, ...controls)
    this.controlsEl = el(
      'div',
      { class: 'controls-card' },
      // "Map", not "View": the card beside it is about the tracks, and both of
      // them are views of something. This one is the matrix.
      cardTitle('Map', 'sliders-horizontal', 'controls-title'),
      // Which map of a deck this card sets, under the title; see {@link setCardFor}.
      this.cardFor,
      // The map's own settings and the lower triangle's (§5.10), as two tabs
      // where the second is offered; see {@link buildMapTabs}.
      this.buildMapTabs(mapPane),
      mapPane,
    )
    this.paintMapTabs()
    // After *both* rows exist, not after the first. The Map card is built well
    // below the Tracks card, so painting where the Tracks card ends left every
    // toggle in this one unlit until the next time somebody changed one — which
    // for the crosshair, offered in both rows, meant the two disagreed on sight.
    this.paintPlotOptions(getPlotOptions())

    // The four edge rectangles live **inside the map**, not over the grid that
    // holds the map and its lanes. Over the grid they covered a quarter of the
    // height and a fifth of the width of the whole thing — which is where the
    // lane stacks are — so a track dragged towards the end of its own stack met
    // a drop target instead of the gap it was aiming for, and the last position
    // in the order could not be reached at all. Inside the map they overlap
    // nothing that can be dragged, they are thirty-pixel strips rather than
    // quarters of the picture, and they still name the edge they stand for.
    //
    // Built on every file, not only where annotations can be loaded: the
    // rectangles are also where a lane already drawn is dragged to move it to
    // another edge, and that gesture needs no loader.
    // The keys, and under them how to zoom into a region: one column in the
    // corner, so the hint moves up into the corner when the legend is off and
    // stands under the keys when it is on.
    this.keys = el('div', { class: 'map-keys' }, this.key.el, this.key2.el, this.keyLower.el)
    this.keyLower.el.classList.add('hidden')
    this.reframeHint = el('div', { class: 'map-hint', attrs: { 'aria-hidden': 'true' } })
    // The spinner, left of the keys in the corner's top row: in the corner
    // itself where the legend is off (§2). An element rather than something the
    // canvas draws, so a wait animates in CSS instead of redrawing the map on
    // every frame, and a figure, drawn from the canvas, never carries one.
    this.waitMark = el('div', {
      class: 'map-wait',
      attrs: { role: 'status', 'aria-label': 'Reading a sharper picture', hidden: '' },
    })
    this.keySlot = el(
      'div',
      { class: 'map-key-slot' },
      el('div', { class: 'map-key-top' }, this.waitMark, this.keys),
      this.reframeHint,
    )
    this.paintReframeHint(false)
    // The gestures on the lane stacks and the rectangles they aim at, before the
    // map's own box: the rectangles are built into it (`ui/LaneGestures.ts`).
    this.laneGestures = new LaneGestures({
      lanes: this.lanes,
      store: this.laneStore,
      mapId: this.mapId,
      heatmap: this.heatmap,
      options,
      readout: this.readout,
      grid: () => this.grid,
      editor: () => this.laneEditor,
      isPicking: () => this.picking !== null,
      laneGeometry: () => this.laneGeometry(),
      turned: () => this.turned,
      locusAxes: () => this.locusAxes,
      schedule: () => this.schedule(),
      bandDragged: (which, span) => this.bandDragged(which, span),
    })
    const wrap = (this.wrap = el(
      'div',
      { class: 'heatmap-wrap' },
      this.canvas,
      this.overlay,
      this.keySlot,
      this.box.grips.top,
      this.box.grips.bottom,
      this.box.grips.left,
      this.box.grips.right,
      this.box.corner,
      ...LANE_EDGES.map((edge) => this.laneGestures.edgeZone(edge)),
      this.laneGestures.faceZone(),
    ))

    for (const edge of LANE_EDGES) {
      const layer = el('div', { class: 'lane-overlays' })
      this.laneLayers.set(edge, layer)
      this.laneControls.set(
        edge,
        // A track added, removed or regrouped moves the lane a caret was
        // measured into, and a box hanging over the wrong lane would commit
        // its number to the right one. A pan changes no signature, which is
        // why the caret survives one.
        new LaneControls(layer, this.laneStore, () => this.laneEditor?.close()),
      )
      const attributes = this.attributes
      if (attributes !== null) {
        const strip = el('div', { class: 'lane-overlays attribute-strip-layer' })
        this.stripLayers.push(strip)
        this.stripControls.set(
          edge,
          new StripControls(strip, {
            store: this.laneStore,
            settings: attributes,
            openMenu: (name, x, y) => openAttributeMenu({ store: this.laneStore, settings: attributes, name, x, y }),
          }),
        )
      }
    }

    // The map and its lanes are one grid, so a lane canvas is the same width as
    // the map's canvas by construction rather than by arrangement — and the
    // tooltip, parented here, can float over any of them.
    this.grid = el(
      'div',
      { class: 'panel-grid' },
      wrap,
      ...LANE_EDGES.map((edge) => this.lanes.canvasFor(edge)),
      ...LANE_EDGES.map((edge) => this.lanes.labelCanvases[edge]),
      ...this.laneLayers.values(),
      ...this.stripLayers,
      this.readout.tooltip,
    )
    this.laneEditor = new LaneEditor({
      host: this.grid,
      store: this.laneStore,
      shownLimits: (id) => this.lanes.shownLimits(id),
      onChange: () => this.schedule(),
      // Walked once the commit is painted: the next box is measured by that
      // paint, and a range's other end is read off it (§26.8).
      onTab: (from, step) => {
        this.laneTabbing = { from, step }
        this.schedule()
      },
    })
    for (const edge of LANE_EDGES) {
      this.laneGestures.watchLane(edge, this.lanes.canvasFor(edge), this.lanes.labelCanvases[edge])
    }
    this.laneGestures.watchEdgeDrops()
    this.laneListeners.push(offerLanding(this.laneGestures.laneSurface))
    // A restyle, a rename or a move of any lane is a different picture. Taken
    // on the store this panel was built against, which on a file with no
    // annotation machinery is the empty one — it never fires, and that costs
    // nothing next to a branch here.
    this.laneListeners.push(this.laneStore.subscribe(() => this.schedule()))
    const annotations = options.annotations
    if (options.annotations !== undefined) {
      this.heatmap.setOverlayPainter((ctx, frame) => this.paintOverlays(ctx, frame))
      // Escape abandons a half-finished pick. On the window rather than the
      // canvas: the gesture is armed from a button in the sidebar, so the focus
      // is very often not on the plot at the moment the reader changes their
      // mind.
      const onEscape = (event: KeyboardEvent): void => {
        if (event.key === 'Escape' && this.picking !== null) {
          event.preventDefault()
          this.cancelPicking()
        }
      }
      window.addEventListener('keydown', onEscape)
      this.laneListeners.push(() => window.removeEventListener('keydown', onEscape))
      // The cards write to the stores and the panel reads from them; neither
      // needs a reference to the other, which is what lets the cards live in the
      // shell's sidebar while the plot lives inside a view the shell replaces.
      this.laneListeners.push(options.annotations.manual.subscribe(() => this.schedule()))
    }

    // Inside the picture, in its top-right corner, where every figure in the
    // literature puts a key — and where it costs the map none of its width. The
    // strip that used to stand beside the plot took between 5.5 and 7 rem of
    // the column it was next to, which in a deck of four is four such margins
    // and maps a third narrower than the window could have drawn them.
    const body = el('div', { class: 'panel-body' }, this.grid, this.circleHost)
    // Every circle on screen thins its chords together, as every map shares its
    // overlays: how dense a reader likes the picture is how they read it.
    this.unsubscribeChordLimit = subscribeChordLimit(() => this.syncCircle())
    // …and lays its rings out the same way, inside or out.
    this.unsubscribeRingPlacement = subscribeRingPlacement(() => this.syncCircle())
    // The reader's order (§7.6): a genome or a contig moved anywhere — on this
    // circle, on another map of the file — is the block drawn again in it.
    this.unsubscribeOrder =
      this.options.order?.subscribe(() => {
        this.paintOrder()
        this.reorder()
      }) ?? (() => {})
    // …and names them the same way, in a column or across the opening.
    this.unsubscribeRingColumn = subscribeRingColumn((on) =>
      this.columnButton?.setAttribute('aria-pressed', String(on)),
    )

    // The same card the 1D browser's column has, built from the same class:
    // beside a map a group could be *made* — from the row's own select, or the
    // batch bar — and then never inspected, undone or drawn differently, which
    // made the mode a decision with nowhere to take it back.
    this.groupsCard =
      annotations === undefined
        ? null
        : new GroupsCard({
            store: annotations.store,
            groups: annotations.groups,
            onChange: () => this.schedule(),
          })
    // The strip is in the corners with the names (§8.24); the card, the pills
    // and the table are here as they are in the browser.
    this.attributesCard =
      annotations === undefined || this.attributes === null
        ? null
        : new AttributesCard({
            store: annotations.store,
            settings: this.attributes,
          })
    this.cards = [
      this.exportEl,
      this.controlsEl,
      this.plotEl,
      ...(this.attributesCard === null ? [] : [this.attributesCard.el]),
      ...(this.groupsCard === null ? [] : [this.groupsCard.el]),
    ]
    this.syncCardsShown()

    this.el = el(
      'section',
      { class: 'panel' },
      ...(options.hideTitle === true && options.detachedControls === true
        ? []
        : [
            el(
              'header',
              { class: 'panel-head' },
              ...(options.hideTitle === true ? [] : [this.titleNode]),
              ...(options.detachedControls === true
                ? []
                : [this.exportEl, this.controlsEl, this.plotEl]),
            ),
          ]),
      body,
    )
    this.surface = new Surface(this.el, () => this.renderedAccount())

    // Labels and the plot frame are page furniture, so they follow the theme.
    // The canvas cannot read a CSS variable, and the values are only correct
    // for the theme that was in force when they were read — hence a watcher on
    // both the explicit override and the system preference.
    this.themeWatchers = watchTheme(() => {
      this.heatmap.setPalette(readCanvasPalette(this.canvas))
      this.schedule()
    })

    // The key hides itself on a phone, where the plot is as wide as the screen
    // and a box in its corner covers a real fraction of the data. Same
    // breakpoint as the stylesheet's, stated once here because what the export
    // draws cannot read a media query.
    this.narrowWatcher = watchMedia(NARROW_QUERY, (narrow) => {
      this.narrow = narrow
      this.keys.classList.toggle('hidden', narrow || !this.legendOn)
      // Nor the hint, on a screen with no Option key to hold.
      this.reframeHint.classList.toggle('hidden', narrow)
      this.schedule()
    })

    this.observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            // The *grid* is what is observed, not the plot: it is the tooltip's
            // positioning parent, and it is the box that changes when a lane
            // appears — which the plot's own size does not.
            this.readout.hostSize = { width: this.grid.clientWidth, height: this.grid.clientHeight }
            // The plot's size for a screen-sized read, measured here where the
            // layout has just been made rather than on every frame of a gesture.
            this.screenPx = Math.max(this.canvas.clientWidth, this.canvas.clientHeight)
            // Room *and* box, which is what a lane appearing has to change: the
            // stack beside the map takes from the same width the band is drawn
            // in, and re-measuring without redrawing left the band overlapping
            // the tracks that had just arrived under it.
            this.box.refit()
            this.heatmap.resize()
            this.placeKey()
            this.centrePlot(body)
            this.schedule()
          })
    this.observer?.observe(this.grid)
    // …and the box the grid is centred in, which is what actually says how much
    // room a turned map has. The grid is sized by its own contents, so a window
    // widened around a map that did not change size moves this and not that.
    this.observer?.observe(body)
    // The canvas has no size until it is in the document; size it once laid out.
    // And no *computed palette* either — the three colours it borrows come from
    // the centre column it is about to be mounted in — so read them again here,
    // rather than trust the fallbacks the constructor had to use.
    requestAnimationFrame(() => {
      this.readout.hostSize = { width: this.grid.clientWidth, height: this.grid.clientHeight }
      this.box.measureRoom()
      this.heatmap.setPalette(readCanvasPalette(this.canvas))
      this.heatmap.resize()
      this.placeKey()
      this.centrePlot(body)
      this.schedule()
    })
  }

  /**
   * Bring the map into the middle of a body too narrow for it and its lanes.
   *
   * A deck cell three or four across is that body (§16.5): its lanes are wider
   * than it before the map has had a pixel, and it scrolls sideways rather than
   * painting them over the next cell. Left at the start of that scroll, the
   * cell showed its left-hand stack and no map at all — the one thing the cell
   * is of. So the map is centred, and the stacks either side of it are what the
   * reader scrolls to. A no-op anywhere the body is not a scroll box, or fits.
   */
  private centrePlot(body: HTMLElement): void {
    if (body.scrollWidth <= body.clientWidth + 1) return
    const box = body.getBoundingClientRect()
    const plot = this.wrap.getBoundingClientRect()
    const centre = plot.left - box.left + body.scrollLeft + plot.width / 2
    body.scrollLeft = Math.max(0, Math.round(centre - body.clientWidth / 2))
  }

  /**
   * Save the map as a figure — the `S` key, and the button in the Export card
   * ({@link MapFigure.savePlot}).
   */
  savePlot(): void {
    this.figure.savePlot()
  }

  /**
   * Route this panel's export to the deck it leads, or back to itself
   * ({@link MapFigure.setDeckExport}).
   */
  setDeckExport(hook: DeckExport | null): void {
    this.figure.setDeckExport(hook)
  }

  /** The same figure onto the clipboard — ⌘C ({@link MapFigure.copyPlot}). */
  copyPlot(): void {
    this.figure.copyPlot()
  }

  /**
   * Hand every lane's value axis back to the data — the `y` key, and the button.
   *
   * The browser's own button, beside a map. One press for what is otherwise one
   * press per lane, and the commonest thing a reader wants after dragging three
   * ceilings about. A group needs nothing special: `auto` resolves through the
   * group's own range, so its members come back to one shared pair.
   *
   * Public because the key is a session command: the shortcut and the mark in
   * the Tracks card have to be the same action, or one of them is a second
   * implementation waiting to drift from the other.
   */
  autoscaleTracks(): void {
    // Every lane whose axis a reader can move, as the browser's button asks —
    // not only those drawn as a profile, which left a barChart's or a junction
    // lane's typed pair standing beside a map after the button that says
    // *every track* (§8.17, §8.23).
    for (const entry of this.laneStore.entries) {
      if (!hasAMovableAxis(entry.kind) || entry.style.limits.auto) continue
      this.laneStore.restyle(entry.id, { limits: { ...entry.style.limits, auto: true } })
    }
  }

  /**
   * Share the height there is between the lanes on both edges, equally.
   *
   * The arithmetic is the browser's, out of `trackControls.ts`; what differs is
   * the *measurement*, and it differs in a way that has to be stated. Beside a
   * map the room is not a subtraction — the plot's own height is `100vh` minus
   * its furniture minus `--lane-bottom`, and `--lane-bottom` is what this writes
   * — so "fill the room left over" would divide by a number that depends on the
   * answer, and could oscillate. The budget is therefore taken **once**, from
   * what the grid currently occupies, and each edge is given its own share of
   * it: the bottom stack's budget is a height and the right stack's is a width
   * taken out of the map's own column.
   */
  /**
   * Show the tracks beside this map, or draw the map on its own.
   *
   * The third stop of the map/tracks cycle, and the only one of the three that
   * does not change which view is mounted: hiding the map swaps a browser in for
   * a panel, and hiding the *tracks* is this panel drawing fewer things. Nothing
   * is edited — see `AnnotationLanes.setBare` — so the stacks come back exactly
   * as they were.
   */
  showLanes(shown: boolean): void {
    this.lanes.setBare(!shown)
    // The stacks' thickness is what the grid reserves for them, and it is
    // written from the same measurement the map's own size comes out of, so this
    // has to go all the way round rather than only asking for a repaint.
    this.remeasure()
  }

  /**
   * Whether the O/E toggle is lit, for its command's chip (`KEYS.expected`) —
   * `null` where this panel offers none: a companion of a deck, a view with no
   * derivation to take.
   */
  get expectedLit(): boolean | null {
    return this.expectedButton === null ? null : this.expectedButton.getAttribute('aria-pressed') === 'true'
  }

  /** Whether {@link toggleExpected} has a toggle to press: one offered, and not greyed by a baseline. */
  get canToggleExpected(): boolean {
    return this.expectedButton !== null && !this.expectedButton.hasAttribute('disabled')
  }

  /** Whether the circle's toggle is offered here and can be pressed (§7.6). */
  get canToggleCircle(): boolean {
    return this.circleButton !== null && !this.circleButton.disabled
  }

  /** Whether the circle is drawn, for the palette's chip; `null` where it is not offered. */
  get circleLit(): boolean | null {
    return this.circleButton === null ? null : this.circleButton.getAttribute('aria-pressed') === 'true'
  }

  /** The palette's press on the circle's toggle, whatever its button would do. */
  toggleCircle(): void {
    if (this.canToggleCircle) this.circleButton?.click()
  }

  /** Whether the two lines' toggle is offered here and can be pressed (§7.6). */
  get canToggleLines(): boolean {
    return this.linesButton !== null && !this.linesButton.disabled
  }

  /** Whether the two lines are drawn, for the palette's chip; `null` where they are not offered. */
  get linesLit(): boolean | null {
    return this.linesButton === null ? null : this.linesButton.getAttribute('aria-pressed') === 'true'
  }

  /** The palette's press on the two lines' toggle. */
  toggleLines(): void {
    if (this.canToggleLines) this.linesButton?.click()
  }

  /** `e`: the O/E toggle's press (§7.5), whatever its button would do. */
  toggleExpected(): void {
    if (this.canToggleExpected) this.expectedButton?.click()
  }

  /**
   * Whether {@link centreOnDiagonal} has somewhere to go: a diagonal in the
   * block, or one the refine can read in from off it — and no turn.
   */
  get canCentreOnDiagonal(): boolean {
    return this.diagonalPossible || this.diagonalReachable
  }

  /**
   * The view slid onto the diagonal at the zoom it is at — what taking the
   * diagonal lock does first (§7.2), and nothing where its button is greyed: a
   * block with no diagonal that no read can bring in, or a turned map, whose
   * picture already is one. Where the block holds only part of the way there,
   * it goes that far now and the rest once the block for it lands
   * ({@link reachDiagonal}).
   */
  centreOnDiagonal(): void {
    const goal = this.diagonalFoot()
    if (this.diagonalPossible) this.heatmap.centreOnDiagonal()
    if (goal !== null) this.reachDiagonal('diagonal', goal)
  }

  /**
   * Say whether the refine reads one sequence against itself, so a diagonal
   * the block in hand does not hold is a read away (`ui/refine.ts`,
   * `attachRefine`): the lock and the turn are then offered off it as well.
   */
  setDiagonalReach(on: boolean): void {
    this.diagonalReach = on
    if (!on) this.diagonalGoal = null
    this.paintDiagonal(this.diagonalPossible, this.turned === null && this.reachesDiagonal(this.data))
    this.paintTurnOffer()
  }

  /** Whether a press far off the diagonal can read it in ({@link setDiagonalReach}). */
  private reachesDiagonal(data: MatrixResult | null): boolean {
    return (
      this.diagonalReach &&
      this.reachListener !== null &&
      data !== null &&
      data.level === 'bin' &&
      (data.contigsPerCell ?? 1) <= 1
    )
  }

  /**
   * The window on the diagonal a press of the lock goes to, in absolute bins
   * of the open map — the perpendicular foot of the picture's centre at the
   * zoom it is at, as `HeatmapView.centreOnDiagonal` finds it in the block's
   * cells — or `null` where no read can take the view there.
   */
  private diagonalFoot(): { rows: Extent; cols: Extent } | null {
    if (this.turned !== null || !this.reachesDiagonal(this.data)) return null
    const view = this.binsOnScreen()
    if (view === null) return null
    const rows = view.rows[1] - view.rows[0]
    const cols = view.cols[1] - view.cols[0]
    const foot = (view.rows[0] + view.rows[1] + view.cols[0] + view.cols[1]) / 4
    return { rows: [foot - rows / 2, foot + rows / 2], cols: [foot - cols / 2, foot + cols / 2] }
  }

  /**
   * The window on screen in absolute bins of the open map, **unrounded** —
   * {@link refineWindow}'s square case without the whole bins it rounds out to
   * for a read. A window found from it and shown again through
   * {@link cellsOfBins} is the same window: rounded, a view of 41 bins of a
   * 500 bp map came back one bin wider on each side, two and a half per cent of
   * its zoom lost to a press of the lock.
   */
  private binsOnScreen(): { rows: Extent; cols: Extent } | null {
    const data = this.data
    if (data === null || data.level !== 'bin' || this.turned !== null) return null
    if (this.raw !== null && data !== this.raw.data) return null
    if ((data.contigsPerCell ?? 1) > 1) return null
    const window = this.heatmap.cellWindow()
    const source = data.source
    if (source !== undefined) {
      const along = (view: readonly [number, number], cells: number, into: Extent): Extent => {
        const per = Math.max(1, into[1] - into[0]) / Math.max(1, cells)
        return [into[0] + view[0] * per, into[0] + view[1] * per]
      }
      return { rows: along(window.rows, data.nrows, source.rows), cols: along(window.cols, data.ncols, source.cols) }
    }
    const k = Math.max(1, data.binsPerCell ?? 1)
    const along = (view: readonly [number, number], extent: Extent): Extent => [
      extent[0] + view[0] * k,
      extent[0] + view[1] * k,
    ]
    return { rows: along(window.rows, data.rowExtent), cols: along(window.cols, data.colExtent) }
  }

  /**
   * Take the view onto the diagonal from a block that does not hold the way
   * there — a view dragged far off the line of a sequence read as windows
   * (§2), where the block is read for the view's own two stretches and has no
   * diagonal in it. The window on the diagonal is read as a deck's window past
   * the block is ({@link reachViewport}), and shown when its block lands; then
   * the lock holds it, or the turn is taken.
   *
   * `diagonal` is the lock's: `target`, the foot of the view's centre, found
   * before the lock slid the view as far as the block let it. `turn` is the
   * turn's: the square the stretch across the view cuts from its own
   * sequence, which a press of the turn keeps (§17.2). `false`, and nothing
   * asked, where the refine cannot read it, or the block in hand already
   * holds it.
   *
   * Dropped if the reader moves before the block lands: a view that went on
   * somewhere else was not waiting for it, and the read was called off.
   */
  private reachDiagonal(then: 'diagonal' | 'turn', target?: { rows: Extent; cols: Extent }): boolean {
    const listener = this.reachListener
    if (listener === null || this.turned !== null || !this.reachesDiagonal(this.data)) return false
    const from = this.refineWindow()
    const exact = this.binsOnScreen()
    if (from === null || exact === null) return false
    const wanted = target ?? { rows: exact.cols, cols: exact.cols }
    const held = this.cellsOfBins(wanted)
    if (then === 'diagonal' && held !== null && this.holdsWindow(held)) return false
    this.diagonalGoal = { then, target: wanted, from }
    // In whole bins, rounded out, as every window the refine is asked for is.
    const whole = (extent: Extent): Extent => [Math.floor(extent[0]), Math.ceil(extent[1])]
    listener({ rows: whole(wanted.rows), cols: whole(wanted.cols), screen: this.screenWidth(), fit: 1 })
    return true
  }

  /**
   * Show {@link diagonalGoal}'s window on the block that has just landed, if it
   * is the block it was waiting for: one with a diagonal — square, for a turn —
   * that holds the middle of the window. A block that lands for another
   * reason, under a view that has not moved, leaves it waiting; one that lands
   * under a view the reader moved drops it. `before` is the window on screen
   * as the block came in.
   */
  private landDiagonalGoal(before: RefineView | null): void {
    const goal = this.diagonalGoal
    if (goal === null) return
    if (before === null || !sameRefineWindow(before, goal.from)) {
      this.diagonalGoal = null
      return
    }
    const cells = this.cellsOfBins(goal.target)
    const data = this.data
    const meets =
      data !== null &&
      cells !== null &&
      (goal.then === 'turn' ? this.turnPossible : this.heatmap.hasDiagonal) &&
      this.holdsMiddle(cells)
    if (goal.landed === true) {
      // A block read for the view after it landed: the window again, on cells
      // that may now be fine enough to place it exactly.
      this.diagonalGoal = null
      if (meets && cells !== null) this.showDiagonalGoal(goal, cells)
      return
    }
    if (!meets) {
      // Carried onto the incoming block where it was: the next one to land is
      // compared with the window as this one describes it.
      goal.from = this.refineWindow() ?? goal.from
      return
    }
    this.diagonalGoal = null
    if (goal.then === 'diagonal') {
      this.showDiagonalGoal(goal, cells)
      return
    }
    this.heatmap.showCellWindow(cells.rows, cells.cols)
    const turn = this.options.turn
    if (turn?.on !== true) turn?.onChange?.(true)
  }

  /**
   * Show the lock's window on the block in hand, on the block's own line — the
   * bins of the window and the cells of the block agree to a cell, and the lock
   * holds the line, not the window — and stay owed it while the block placed
   * it only roughly ({@link diagonalGoal}'s `landed`).
   */
  private showDiagonalGoal(
    goal: NonNullable<MatrixPanel['diagonalGoal']>,
    cells: { rows: [number, number]; cols: [number, number] },
  ): void {
    this.heatmap.showCellWindow(cells.rows, cells.cols)
    this.heatmap.centreOnDiagonal()
    const now = this.refineWindow()
    if (now === null) return
    const slack = (extent: Extent): number => 1 + (extent[1] - extent[0]) * 0.005
    const near = (shown: Extent, wanted: Extent): boolean =>
      Math.abs(shown[0] - wanted[0]) <= slack(wanted) && Math.abs(shown[1] - wanted[1]) <= slack(wanted)
    if (near(now.rows, goal.target.rows) && near(now.cols, goal.target.cols)) return
    this.diagonalGoal = { ...goal, from: now, landed: true }
  }

  /**
   * A window in absolute bins of the open map, in the block's cells — the
   * inverse of {@link refineWindow}'s square case, and carried on past the
   * block's edges as {@link reachViewport}'s is. `null` where the block's cells
   * are not positions.
   */
  private cellsOfBins(window: { rows: Extent; cols: Extent }): {
    rows: [number, number]
    cols: [number, number]
  } | null {
    const data = this.data
    if (data === null || data.level !== 'bin' || this.turned !== null) return null
    if (this.raw !== null && data !== this.raw.data) return null
    if ((data.contigsPerCell ?? 1) > 1) return null
    const source = data.source
    if (source !== undefined) {
      const along = (bins: Extent, cells: number, into: Extent): [number, number] => {
        const per = Math.max(1, into[1] - into[0]) / Math.max(1, cells)
        return [(bins[0] - into[0]) / per, (bins[1] - into[0]) / per]
      }
      return { rows: along(window.rows, data.nrows, source.rows), cols: along(window.cols, data.ncols, source.cols) }
    }
    const k = Math.max(1, data.binsPerCell ?? 1)
    const along = (bins: Extent, extent: Extent): [number, number] => [
      (bins[0] - extent[0]) / k,
      (bins[1] - extent[0]) / k,
    ]
    return { rows: along(window.rows, data.rowExtent), cols: along(window.cols, data.colExtent) }
  }

  /** Whether the block holds the whole of a cell window, to within a cell. */
  private holdsWindow(cells: { rows: [number, number]; cols: [number, number] }): boolean {
    const data = this.data
    if (data === null) return false
    return cells.rows[0] >= -1 && cells.rows[1] <= data.nrows + 1 && cells.cols[0] >= -1 && cells.cols[1] <= data.ncols + 1
  }

  /** Whether the block holds the middle of a cell window, on both axes. */
  private holdsMiddle(cells: { rows: [number, number]; cols: [number, number] }): boolean {
    const data = this.data
    if (data === null) return false
    const row = (cells.rows[0] + cells.rows[1]) / 2
    const col = (cells.cols[0] + cells.cols[1]) / 2
    return row >= 0 && row <= data.nrows && col >= 0 && col <= data.ncols
  }

  fitTracks(): void {
    // Drawn round, the rings are the lanes, and the room to fill is the depth
    // between the sections and the chords (§7.6) — the grid is put away.
    const round = this.roundView()
    if (round !== null) {
      const size = round.fillingRingSize()
      if (size !== null) this.setTrackHeight(size)
      return
    }
    const box = this.grid.getBoundingClientRect()
    // Per axis rather than per edge: the stacks above and below the map take
    // from one height between them, and a half each would let four lanes take
    // the whole window. The same for the two beside it.
    for (const axis of [
      { edges: ['top', 'bottom'] as const, room: box.height },
      { edges: ['left', 'right'] as const, room: box.width },
    ]) {
      const slots = axis.edges.reduce((total, edge) => total + this.lanes.slotCount(edge), 0)
      if (slots === 0) continue
      // Half the box on the axis these stacks take from, which is the most they
      // may claim without the map ceasing to be the thing being looked at.
      const room = axis.room / 2 - LANE_GAP * (slots + 1)
      const size = heightThatFills(room, slots)
      if (size === null) continue
      for (const edge of axis.edges) {
        setTrackHeight(this.laneStore, this.lanes.lanesOn(edge), size)
      }
    }
  }

  /**
   * The other way out of a stretch: every lane down to the shortest of them.
   *
   * Across every edge rather than each on its own, which is the same rule
   * {@link setTrackHeight} follows and for the same reason: a bottom lane and a
   * right-hand one meet at the corner of one figure, and two stacks shrunk to
   * two different heights is the corner disagreeing with itself.
   */
  shrinkTracks(): void {
    const size = smallestLaneSize(this.sizedLanes())
    if (size === null) return
    this.setTrackHeight(size)
  }

  /** Give every lane on every edge one height, chosen rather than computed. */
  setTrackHeight(px: number): void {
    setTrackHeight(this.laneStore, this.sizedLanes(), px)
  }

  /**
   * The lanes the Tracks card's heights act on: the square's, on every edge —
   * or, drawn round, the rings (§7.6), which hold every track the map draws,
   * a bigWig on a genome × genome block among them, where the square has no
   * lane to put it in.
   */
  private sizedLanes(): Array<{ members: readonly AnnotationEntry[] }> {
    const round = this.roundView()
    if (round !== null) return round.ringLanes()
    return LANE_EDGES.flatMap((edge) => this.lanes.lanesOn(edge))
  }

  /**
   * Point the turn control at the picture the next press produces.
   *
   * **A swap, not a light**, and that is the whole of what changed here. Its
   * mark is the *destination*: a square map offers a triangle, and a turned one
   * offers a square. Lighting it as well said the opposite thing at the same
   * time — a turned map showed a square in accent blue, which reads as "square
   * is on" beside a band along a diagonal, and the reader has to press it to
   * find out which of the two the button meant. The neighbouring toggles are
   * lights and are right to be: `O/E` keeps one mark and changes its state, so
   * the tint is the only thing that can carry it.
   *
   * `aria-pressed` is what the stylesheet tints by, so it is the thing that has
   * to go — and with it the state has to be said in words instead, since a
   * screen reader was reading it off exactly that attribute. The label is the
   * button's whole meaning either way, which is why it is written here rather
   * than left at the construction-time hint.
   */
  private paintTurn(on: boolean): void {
    const button = this.turnButton
    if (button === null) return
    button.removeAttribute('aria-pressed')
    button.classList.remove('is-on')
    const label = on ? 'Draw this map square again' : 'Turn this map 45°, onto its diagonal'
    button.title = `${label}. ${TURN_HINT}`
    button.setAttribute('aria-label', label)
    button.replaceChildren(icon(on ? TURN_ICONS.on : TURN_ICONS.off, { size: 15 }))
  }

  /**
   * Offer the recentre control, or grey it.
   *
   * Greyed rather than hidden, on the same rule the turn beside it follows: a
   * reader looking at the trans corner of two chromosomes should be able to see
   * that the control exists and find out from its hint what it wants of them.
   *
   * Off while the map is turned as well as on a block with no diagonal, and the
   * second is not a technicality: a turned picture *is* the diagonal, so the
   * button would be offering to move the view to where it already is.
   */
  private paintDiagonal(possible: boolean, reachable = false): void {
    this.diagonalPossible = possible
    // Live as well off a block with no diagonal where a read can bring one in:
    // far off the line of a sequence read as windows, a press reads the way
    // back ({@link reachDiagonal}).
    this.diagonalReachable = reachable
    const button = this.diagonalButton
    if (button === null) return
    const live = possible || reachable
    button.classList.toggle('is-disabled', !live)
    if (button instanceof HTMLButtonElement) button.disabled = !live
  }

  /**
   * Offer the turn where the block can be turned, and where a press can read
   * the square it turns on ({@link reachDiagonal}); grey it elsewhere.
   */
  private paintTurnOffer(): void {
    const live = this.turnPossible || this.diagonalReachable
    this.turnButton?.classList.toggle('is-disabled', !live)
    if (this.turnButton instanceof HTMLButtonElement) this.turnButton.disabled = !live
  }

  /**
   * Say what a drag with a key held does from here — the words under the key
   * while the pointer is over the map (§7.2).
   *
   * Two gestures, and nothing on the picture says so: a reader who has not
   * opened the shortcuts dialog pans, wheels and gives up on both. So they are
   * said in the corner, small and with no box round it — a halo of the page for
   * legibility over cells — and only while the hand is over the map, which is
   * when the question is asked. In the reader's own modifiers, and by what each
   * does: **Shift zooms** — the band it names fills the picture, in place — and
   * **Option refocuses**, opening the box as a view of its own, read at its own
   * resolution (where the view has nowhere to open it, Option zooms too, and
   * says so). Saying what a drag will do *now*: under the diagonal lock Option
   * alone draws on the diagonal, under a turn the box is a stretch of the
   * genome, and Shift with Option only where there is a diagonal to pin a box
   * to. On a window of one sequence a last line says how to leave it: a click
   * opens the whole sequence.
   */
  private paintReframeHint(turned: boolean = this.turned !== null): void {
    const opt = optionKey()
    const shift = shiftKey()
    const opens = this.options.onSelectRegion !== undefined
    const region = opens ? 'refocus on a region' : 'zoom into a region'
    const diagonal = opens ? 'refocus along the diagonal' : 'zoom along the diagonal'
    const lines = [
      `${shift} + drag to zoom`,
      ...(turned
        ? [`${opt} + drag to ${opens ? 'refocus on a stretch' : 'zoom into a stretch'}`]
        : !this.diagonalPossible
          ? [`${opt} + drag to ${region}`]
          : diagonalLocked()
            ? [`${opt} + drag to ${diagonal}`]
            : [`${opt} + drag to ${region}`, `${shift} + ${opt} + drag to ${diagonal}`]),
    ]
    // The way back out, under the two ways in: a window has no other control on
    // the picture that says a click leaves it.
    const click = turned ? null : (this.options.clickHint?.() ?? null)
    if (click !== null) lines.push(click)
    this.reframeHint.replaceChildren(...lines.map((text) => el('div', { text })))
  }

  /**
   * Light the diagonal lock's toggle.
   *
   * From the store rather than from the press, for {@link paintTurn}'s reason:
   * the lock is every map's and is moved from the keyboard and the palette as
   * often as from here. Lit and greyed together is a state too — a lock taken
   * on a block the diagonal does not cross, waiting for the next one that it
   * does.
   */
  private paintDiagonalLock(on: boolean): void {
    const button = this.diagonalButton
    if (button === null) return
    button.setAttribute('aria-pressed', String(on))
    button.classList.toggle('is-on', on)
  }

  /**
   * Light the arms toggle, and grey it with the reason where there is no origin
   * to read the arms from — a control that does nothing when pressed is one a
   * reader concludes is broken.
   */
  private paintArms(arms: ArmsPresentation | undefined): void {
    this.centreButton?.classList.toggle('hidden', arms?.onCentre === undefined)
    this.paintCentre()
    const button = this.armsButton
    if (button === null) return
    button.classList.toggle('hidden', arms?.onChange === undefined)
    // Greyed under `arm decay`, as the O/E is under any baseline: that one is
    // read along the arms whatever the toggle says, so a press would change
    // nothing on screen (§8.15). And under a ratio of two maps, with the O/E it
    // shapes: there is none for it to take along the arms (§7.5).
    const alongArms = this.options.derive?.baseline === true && this.options.derive.alongArms === true
    const ratio = this.ratioOfMaps()
    const on = arms?.window !== undefined && arms.refusal === null && !alongArms && !ratio
    button.setAttribute('aria-pressed', String(on))
    button.classList.toggle('is-on', on)
    const refused = arms === undefined || arms.refusal !== null
    button.disabled = refused || alongArms || ratio
    const hint = refused
      ? (arms?.refusal ?? ARMS_HINT)
      : alongArms
        ? ARMS_ON_ARM_BASELINE_HINT
        : ratio
          ? ARMS_ON_RATIO_HINT
          : ARMS_HINT
    button.title = hint
    button.setAttribute('aria-label', hint)
  }

  /** Light `ori` while the origin is in the middle of what is drawn. */
  private paintCentre(): void {
    const button = this.centreButton
    if (button === null) return
    const on = this.centredOnOrigin()
    if (button.getAttribute('aria-pressed') === String(on)) return
    button.setAttribute('aria-pressed', String(on))
    button.classList.toggle('is-on', on)
    const hint = on ? UNCENTRE_HINT : CENTRE_HINT
    button.title = hint
    button.setAttribute('aria-label', hint)
  }

  /**
   * Whether the origin is in the middle of the window on screen, to within a
   * drawn cell — which is what `ori` leaves the view as, and what a zoom about
   * the middle keeps.
   */
  private centredOnOrigin(): boolean {
    const frame = this.options.derive?.arms?.frame
    const axis = this.locusAxes.cols
    if (frame === null || frame === undefined || this.data === null || axis === null) return false
    // One sequence across the whole picture: a view over two has no one origin.
    const scale = this.heatmap.scaleX
    const windows = this.framedWindows(axis, scale)
    if (windows.length === 0 || windows.some((window) => window.contig !== windows[0].contig)) {
      return false
    }
    const [from, to] = scale.domain
    const unit = (from + to) / 2
    const perUnit = axis.segmentAt(unit)?.bpPerUnit ?? 0
    // Two bins, or a pixel where a pixel is coarser. A bin is the grid the
    // picture is drawn on, and the zoom buttons scale the window about its
    // middle once its ends are rounded out to whole bins, which can move the
    // middle by up to another one: a zoom about the origin keeps it lit, and a
    // pan of any size a reader can see does not.
    const bin = Math.max(frame.binsize, this.options.binsize)
    const tolerance = Math.max(2 * bin, scale.unitsPerPixel * perUnit)
    return originInMiddle(axis.unitToLocus(unit), frame, tolerance)
  }

  /** Light the O/E toggle. Its state lives in the presentation, not in the DOM. */
  private paintExpected(on: boolean): void {
    const button = this.expectedButton
    if (button === null) return
    button.setAttribute('aria-pressed', String(on))
    button.classList.toggle('is-on', on)
  }

  /**
   * Grey the O/E toggle where it cannot act: while the score picker is showing
   * the baseline itself, and while two maps are compared as a ratio.
   *
   * Disabled rather than hidden, and with the reason in the tooltip: a control
   * that vanishes when a *different* control moves reads as a bug, while one
   * that greys and says "you are looking at the denominator" reads as an
   * explanation of the picture on screen.
   */
  private gateExpected(): void {
    const button = this.expectedButton
    if (button === null) return
    const refusal = this.expectedRefusal()
    const hint = refusal ?? OE_HINT
    button.toggleAttribute('disabled', refusal !== null)
    button.title = hint
    button.setAttribute('aria-label', hint)
  }

  /**
   * Why the O/E cannot act on this map, or `null` where it can.
   *
   * **A ratio of two maps is not divided by the expected**, either map's (§7.5).
   * The ratio is itself the comparison against a baseline — the second map —
   * and the decay with distance the two share divides out with it; what the
   * O/E would add is each library's own decay divided out first, which is a
   * different figure from the one the reader asked for. `oe` stays in the
   * address as it was, and the toggle comes back lit with it on a split or a
   * difference — the baseline's rule, for the same reason: what greys is the
   * control, and the setting is the reader's.
   */
  private expectedRefusal(): string | null {
    if (this.options.derive?.baseline === true) return OE_ON_BASELINE_HINT
    if (this.ratioOfMaps()) return OE_ON_RATIO_HINT
    return null
  }

  /**
   * Whether the O/E is in force: asked for, or forced on by the correlation,
   * and not refused. What the toggle lights for, and what is drawn.
   */
  private expectedInForce(): boolean {
    const derive = this.options.derive
    return this.expectedRefusal() === null && (derive?.expected === true || derive?.correlate === true)
  }

  /**
   * Whether this map is built for a ratio of two maps. The panel is built for
   * one comparison at construction — a change of it, or of the second map's
   * eye, rebuilds the map (§7.5) — so this is a fact about the panel.
   */
  private ratioOfMaps(): boolean {
    return this.options.compare?.op === 'ratio'
  }

  /**
   * Show the despeckle setting the panel is drawing. {@link paintExpected}'s
   * counterpart, and silent on a companion, which has no picker to set.
   *
   * Programmatic assignment to a `<select>` fires no `change` event, so this
   * cannot loop back through the handler that called it.
   */
  private paintSmooth(token: string): void {
    const select = this.smoothSelect
    if (select === null) return
    select.value = String(token)
  }


  /** Reflect the shared overlay state on the buttons. */
  private paintPlotOptions(options: PlotOptions): void {
    for (const [key, nodes] of this.optionButtons) {
      for (const node of nodes) node.setAttribute('aria-pressed', String(options[key]))
    }
  }

  /** Release the resize observer, the canvas listeners and the subscription. */
  // Before the promise below, which replaces it: fields are set in the order
  // they are written, and the other way round this no-op would overwrite the
  // resolver the promise had just handed over.
  private markFirstData: () => void = () => {}

  /**
   * Settles when this panel is handed its first block — or goes away without
   * one, so nothing waiting on it waits for ever.
   *
   * What the session holds a file's tracks behind (§8.6): the map is the
   * picture a reader opened, and the track downloads it used to race for the
   * same connection — a twelve-megabyte FASTA among them — are held until it
   * is drawn.
   */
  readonly firstData: Promise<void> = new Promise((resolve) => {
    this.markFirstData = resolve
  })

  destroy(): void {
    this.markFirstData()
    if (this.offDiagonalTimer !== null) clearTimeout(this.offDiagonalTimer)
    this.offDiagonalTimer = null
    this.stopRefineWatch?.()
    this.stopRefineWatch = null
    // A wait's grace period outlives nothing: its spinner is going away.
    this.showWaiting(false)
    // A correlation running for a panel that is going away is seconds of a
    // worker thread spent on a picture nobody will see. Cancelled rather than
    // left to resolve into a dead panel, and the client itself is the session's
    // to close.
    this.derivation.destroy()
    this.lowerReading.destroy()
    setReadout('')
    // A picking mode outlives nothing: the plot it was placing marks on is going
    // away. Ended here rather than left to be garbage-collected, because the
    // card that armed it is *not* going away — it lives in the shell — and it
    // learns the mode is over from this call. Without it, navigating with the
    // mode on leaves a button reading "done" that nothing will ever answer.
    this.cancelPicking()
    this.unsubscribePlotOptions()
    this.unsubscribePick()
    this.unsubscribeTextScale()
    this.box.destroy()
    this.unsubscribeDiagonalLock()
    this.unsubscribeChordLimit()
    this.unsubscribeRingPlacement()
    this.unsubscribeOrder()
    this.unsubscribeRingColumn()
    this.circleView?.destroy()
    this.circleView = null
    this.linesView?.destroy()
    this.linesView = null
    this.themeWatchers()
    this.narrowWatcher()
    this.observer?.disconnect()
    this.heatmap.detach()
    this.surface?.forget()
    for (const off of this.laneListeners) off()
    this.laneListeners.length = 0
    // The gestures' own listeners on the lane canvases and the window, and the
    // feature card a click on a lane opened (`ui/LaneGestures.ts`).
    this.laneGestures.destroy()
    // The lanes' sample cache goes with the panel, not with the file: the store
    // outlives this view, and a cache keyed on a view's own geometry would be
    // answering the next view's questions with the last one's data.
    this.lanes.destroy()
    // Through the editor's own close, not by detaching its node: removing a
    // focused input *is* a blur, so a raw removal would hand the blur handler a
    // live editor and commit a value on the way out — from here, that is a store
    // write by a panel that no longer exists.
    this.laneEditor?.close()
    for (const controls of this.laneControls.values()) controls.destroy()
    for (const controls of this.stripControls.values()) controls.destroy()
    this.groupsCard?.destroy()
    this.attributesCard?.destroy()
    if (this.frame !== 0) cancelAnimationFrame(this.frame)
    this.readout.destroy()
  }

  /**
   * Re-measure everything after the *shell* changed how much room there is.
   *
   * Folding or dragging a side panel is the one size change nothing here can
   * observe: the plot is normally sized by the window's height, so a wider
   * column resizes no box the `ResizeObserver` is watching — and yet the plot
   * has to grow into the space and re-centre itself in it. The view's own
   * resizes still come through the observer; this is for the ones that arrive
   * from outside it.
   */
  remeasure(): void {
    this.readout.hostSize = { width: this.grid.clientWidth, height: this.grid.clientHeight }
    this.box.refit()
    this.heatmap.resize()
    this.placeKey()
    this.schedule()
  }

  /**
   * Put the key in the top-right corner of the *plot frame*.
   *
   * Not of the wrapper: the canvas is inset by however much its axis labels
   * need, and a key flush with the wrapper's corner floats in the margin above
   * the picture rather than sitting inside it. Read from the frame rather than
   * from the data rectangle, so the key does not walk about as the reader pans
   * a block smaller than its window.
   */
  private placeKey(): void {
    this.reportGeometry()
    const plot = this.heatmap.plotRect
    const size = this.heatmap.cssSize
    this.keySlot.style.top = `${Math.round(plot.y + KEY_INSET)}px`
    this.keySlot.style.right = `${Math.round(size.width - plot.x - plot.width + KEY_INSET)}px`
    // **And away where it would cover the picture rather than annotate it.**
    // The key is capped at 14 rem, and at three cells across a deck the lead —
    // which is the one every other cell is compared against — has three side
    // lanes and about 175 px of plot left, so the box sat over the top half of
    // the data it was explaining. The same argument the phone breakpoint above
    // makes, measured against the picture instead of the window, because a
    // media query cannot see how many cells the reader has opened.
    this.keySlot.classList.toggle('is-crowded', plot.width > 0 && plot.width < KEY_MIN_PLOT)
    this.box.placeGrips()
  }

  /**
   * Undo every pan and zoom: the view's whole domain, fitted to the canvas —
   * or the circle's, while it is drawn (§7.6), which zooms on its own.
   *
   * The domain rather than the block in hand, which once a zoom reads its own
   * blocks is only the window last read around the view (SPECS §7.2): the
   * refine puts a block spanning the domain on screen first, or reads one and
   * fits it when it lands ({@link setWholeListener}). With nothing refining,
   * the block is the domain.
   */
  fit(): void {
    const round = this.roundView()
    if (round !== null) {
      round.resetZoom()
      return
    }
    this.wholeListener?.()
    this.fitBlock()
  }

  /** Fit the block in hand to the canvas, whatever part of the domain it is. */
  fitBlock(): void {
    this.heatmap.fit()
    this.schedule()
  }

  /**
   * Who puts the whole domain in hand before {@link fit} fits it — the refine
   * (`ui/refine.ts`, `BlockLadder.whole`). `null` lets go.
   */
  setWholeListener(listener: (() => void) | null): void {
    this.wholeListener = listener
  }

  /**
   * Who reads a window a deck wants shown past the block in hand — the refine
   * (`ui/refine.ts`, `BlockLadder.reach`). `null` lets go.
   */
  setReachListener(listener: ((view: RefineView) => void) | null): void {
    this.reachListener = listener
    if (listener === null) this.setDiagonalReach(false)
  }

  /**
   * Be told when a block goes in under the view ({@link regrid}) — the deck's
   * lock, which shows a map it put somewhere the deck's window again on the
   * block that lands (`panels/lock.ts`, `ViewportLock.landed`). Before the
   * redraw the block makes, so that redraw is the echo of where the lock put
   * it rather than a window the reader moved to. `null` lets go.
   */
  setRegridListener(listener: (() => void) | null): void {
    this.regridListener = listener
  }

  /**
   * The figure as one canvas, at `dpi` dots per inch, framed as the screen is
   * ({@link MapFigure.exportCanvas}).
   */
  exportCanvas(dpi: number, now = new Date()): HTMLCanvasElement {
    return this.figure.exportCanvas(dpi, now)
  }

  /**
   * The figure as one cell of the deck's (§16.5), leaving `room` round its plot
   * for the deepest stack of the deck's maps: {@link MapFigure.deckFigure}.
   */
  deckFigure(now: Date, room?: Readonly<Record<LaneEdge, number>>): CellFigure {
    return this.figure.deckFigure(now, room)
  }

  /** What this map's tracks take round its plot in a figure: {@link MapFigure.figureRoom}. */
  figureRoom(): Record<LaneEdge, number> {
    return this.figure.figureRoom()
  }

  /**
   * What the figure is of, with the coordinates it is *actually framed at*.
   *
   * A view is panned and zoomed before it is exported, and the export keeps
   * that framing — so a figure captioned `XVI` when it shows 200–600 kb of
   * chromosome XVI is wrong in the way that matters, and the reader has no way
   * to tell from the picture. The suffix is the **display form** (§26.1),
   * through `formatLocus`: 1-based inclusive with grouped digits, which is what
   * the map's own summary, the drawer's *will run on* line and the cell
   * subtitle all print. It used to be `fmt.int` of the 0-based start, which was
   * neither that form nor the region grammar it claimed to be — so one framing
   * appeared on one screen as `IV:1,000,000-1,400,000` in the drawer's head and
   * `IV:1,000,001-…` under the picture, a one-base disagreement that reads as
   * two different windows.
   *
   * Omitted only where it would add nothing: an axis with no single coordinate
   * system (a genome, whose axis is contigs), a block with two different axes
   * (contig × contig), and a picture that is the whole sequence from base zero.
   *
   * **Rows, and then columns, because a turned map has no row positions.**
   * Rotating a map puts *separation* on the vertical axis, so its rows measure
   * how far apart rather than where; asking them where the picture is used to
   * produce a locus with a negative end — `16:49,540,000--20,000` — which then
   * went into the figure's caption and into the provenance line of every track
   * computed from it. `framedRange` refuses a separation axis now
   * ({@link AxisCoords.separation}), and the genomic axis of a turned band is
   * its columns, so asking them next is what gets the region right rather than
   * merely stops it being wrong.
   */
  private framedSubject(): string {
    const subject = this.options.caption?.subject?.() ?? this.exportName
    if (subject.includes(' × ')) return subject
    const range = this.framedBpRange()
    if (range === null) return subject
    const name = subject.split(':')[0]
    return formatLocus({ contig: name, start: range.start, end: range.end })
  }

  /**
   * The window on screen in base pairs, snapped to whole bins.
   *
   * `HeatmapView.framedRange` measures the drawn lattice, and a **turned** map
   * is drawn on half bins (`render/rotate.ts`): the right half of the last bin
   * has no column, so the raw answer is half a bin short and the line under the
   * picture read `400 × 400 bins · 1.0 kb · IV:1,000,001-1,399,500 · 399.5 kb`
   * — an arithmetic a reader checks and does not get. The turn is a
   * presentation (§17.2), so the window it reports is the window the square
   * reports: both ends on a bin edge, which is where the cells are.
   *
   * `null` where there is nothing to name — no coordinates, or the whole
   * sequence from base zero, which the subject already says.
   */
  private framedBpRange(): { start: number; end: number } | null {
    const range = this.heatmap.framedRange('rows') ?? this.heatmap.framedRange('cols')
    if (range === null || range.whole) return null
    return {
      start: this.snapToBin(range.start, 'down'),
      end: this.snapToBin(range.end, 'up'),
    }
  }

  /**
   * A base-pair coordinate on the nearest bin edge, in the given direction.
   *
   * Rounded to the file's own bin size rather than to whatever the lattice
   * counts in, because that is what a bin *is*: on a square map every edge is
   * already one and this changes nothing, which is the point — one rule, one
   * answer, both presentations.
   */
  private snapToBin(bp: number, towards: 'up' | 'down'): number {
    const binsize = this.options.binsize
    if (!(binsize > 0)) return Math.round(bp)
    return towards === 'down'
      ? Math.max(0, Math.floor(bp / binsize) * binsize)
      : Math.ceil(bp / binsize) * binsize
  }

  /**
   * What the exported figure says it is: the subject, and where it came from.
   *
   * Everything here is a fact a reader of the figure would otherwise have to be
   * told separately, and every one of them has been the subject of an email
   * about a screenshot: which file, which genome, which region, what bin size,
   * and when — a contact map of the same region at two bin sizes is two
   * different pictures, and a map re-exported after a re-run is a third.
   */
  figureCaption(now: Date): { title: string; detail: string } {
    const context = this.options.caption
    const subject = this.framedSubject()
    const genome = context?.genome
    // `›` rather than `·` between the two: a contig belongs *inside* its
    // genome, which is the relationship the breadcrumb draws the same way. Not
    // added when the subject already opens with the genome — a genome's own
    // view names it once, and a pair names both.
    const title =
      genome === undefined || genome === '' || subject.startsWith(genome)
        ? subject
        : `${genome} › ${subject}`

    const parts: string[] = []
    if (context?.file !== undefined && context.file !== '') parts.push(context.file)
    // A map drawn to another total than the file's (§6.5), said beside the file
    // it was drawn from: a subsample is not the file, and an oversample is an
    // inference, and a figure that travels without its controls has to carry
    // which of the three it is.
    const depth = context?.depth?.() ?? null
    if (depth !== null && depth.mode !== 'none') parts.push(depthPhrase(depth))
    // …and a map binned from a sample of a `.pairs` file's records (§3.7), on
    // the same terms: a tenth of a library is not the library.
    const sample = context?.sample?.() ?? null
    if (sample !== null) parts.push(samplePhrase(sample))
    if (this.options.binsize > 0) parts.push(`${resolutionLabel(this.options.binsize)} bins`)
    if (this.level === 'contig') parts.push('contig level')
    if (this.options.balance === true) parts.push('balanced')
    // What the cells are, in the caption, because an exported figure leaves the
    // controls behind: a ratio map and a count map are the same picture to
    // anyone who receives one without being told which it is.
    // Both halves, and in the order they were applied: `ICE · O/E · file1 /
    // file2` is a complete account of the arithmetic, where either half alone
    // would describe a different figure.
    if (this.derived !== null && this.derived.label !== 'counts') parts.push(this.derived.label)
    const comparison = this.comparisonLabel()
    if (comparison !== null) parts.push(comparison)
    if (this.derived?.scope != null) parts.push(this.derived.scope)
    parts.push(this.transform === 'none' ? 'linear' : this.transform)
    // The two ends of the colour scale, as the key states them: a figure whose
    // key has been switched off, or two figures set side by side, are read
    // against their ranges, and a caption that left them out left the reader
    // to guess what the darkest cell was worth.
    const painted = this.painted
    if (painted !== null) {
      const key = this.keyFor(painted, '')
      parts.push(`colour ${key.loLabel} to ${key.hiLabel}`)
    }
    // The lower triangle's own reading, after the upper's and in the same order
    // of arithmetic (§5.10): a figure with two scales on it says both.
    const lowerPainted = this.lowerPainted
    if (this.lowerSquare !== null) {
      parts.push(...this.lowerReading.captionParts())
      if (lowerPainted !== null) {
        const key = this.lowerReading.keyFor(lowerPainted, '', {})
        parts.push(`colour ${key.loLabel} to ${key.hiLabel}`)
      }
    }
    parts.push(captionStamp(now))
    return { title, detail: parts.join(' · ') }
  }

  /**
   * Put the caret in the next lane box of the kind a Tab left (§26.8): the
   * next track's name, or the next end of a range — on this stack, then on
   * the next round the map: the stack under it first, where a track goes
   * first, then on clockwise — left, above, right. None past the last, where
   * the caret is let go.
   */
  private laneTabOn(from: EditorAt, step: 1 | -1): void {
    const editor = this.laneEditor
    if (editor === null) return
    const stops: TabStop[] = []
    for (const edge of LANE_TAB_ORDER) {
      const canvas = this.lanes.canvasFor(edge)
      const offset = { left: canvas.offsetLeft, top: canvas.offsetTop }
      if (from.kind === 'name') {
        for (const target of this.lanes.namesOn(edge)) {
          stops.push({
            at: { kind: 'name', id: target.entry.id, place: edge },
            open: () => editor.openName(target, offset, edge),
          })
        }
      } else {
        for (const target of this.lanes.rangesOn(edge)) {
          stops.push({
            at: { kind: 'limit', id: target.entries[0]?.id ?? '', part: target.hit.part, place: edge },
            open: () => editor.openLimit(target, offset, edge),
          })
        }
      }
    }
    tabAlong(stops, from, step)
  }

  /**
   * The framing an analysis would run on, taken **now** (§18.4).
   *
   * A snapshot and not a live view, which is the whole discipline: a finished
   * pileup is a record of the picture it was computed from, so panning
   * afterwards must not quietly change what a figure claims. The drawer prints
   * this back and offers to take a new one; nothing here follows the map.
   *
   * `binsPerCell` is *reported*, not applied. A task that reads for itself reads
   * at the file's native resolution and ignores it; a task that borrows the
   * block below must not pretend the block is finer than it is. Recording it is
   * what lets each of them be right.
   *
   * **At the resolution the crumb row names** (§3.4), `at`, where it is not
   * the open map's own bins — a rung picked, the rung the zoom has read, or a
   * resolution the reader added — every task reads the map at it, so the
   * framing is in *those* bins: the window carried onto that grid, the bin size
   * its own (with the `*` of an added one), and the cells summed past it on a
   * zoomed-out picture counted in its bins.
   */
  analysisFraming(uri: string, at: AnalysisGrid | null = null): AnalysisFraming | null {
    const data = this.data
    // A stand-in's extents are in another rung's bins, under this view's file
    // name (§7.2): a task framed on one would read the wrong stretch of the map.
    if (data === null || this.standIn) return null
    if (at !== null) return this.framingAt(uri, at, data)
    // **In the open map's bins**, whatever the block was read at. A block read
    // from a sibling rung — the screen-sized read a view opens with (§2), and
    // every refine on a laddered file — describes itself on that rung's grid:
    // its extents count the rung's bins and its `binsPerCell` the rung's bins
    // per cell. A task reads the framing as bins of the map at `uri`, and reads
    // `binsPerCell === 1` as *the block on screen is at the file's own bins*;
    // framed on the rung's numbers it read the wrong stretch of the map, and
    // took a 100 kb rung's block for 25 kb data. So the window is the one that
    // was asked for (`source`), and the grid is the rung's factor times its
    // pooling.
    const rung = Math.max(1, Math.round((data.binsize ?? this.baseBinsize) / this.baseBinsize))
    const binsPerCell = Math.max(1, Math.round(rung * (data.binsPerCell ?? 1)))
    // The open map's, not `options.binsize`: that is the *effective* resolution
    // the panel draws in, the read's bin size times its pooling, which the
    // views set before every block (`setResolution`) — and which wrote a 20 kb
    // file pooled four to the cell as `80 kb bins`.
    const binsize = this.baseBinsize
    const rowExtent = data.source?.rows ?? data.rowExtent
    const colExtent = data.source?.cols ?? data.colExtent
    return this.framingOf(uri, data, {
      rows: [rowExtent[0], rowExtent[1]],
      cols: [colExtent[0], colExtent[1]],
      binsize,
      binsPerCell,
      added: false,
    })
  }

  /**
   * {@link analysisFraming} on the grid the crumb row names: the block's
   * extents, on the grid of the rung it was read from, carried onto that one;
   * its cells counted in that grid's bins — a block coarser than the grid,
   * where the window was too wide to draw at it, sums more than one.
   */
  private framingAt(uri: string, at: AnalysisGrid, data: MatrixResult): AnalysisFraming {
    const from = data.binsize ?? this.baseBinsize
    // A contig-level block counts sequences, which no rung changes.
    const carry = (extent: Extent): [number, number] =>
      data.level === 'contig' ? [extent[0], extent[1]] : at.carry(extent, from)
    return this.framingOf(uri, data, {
      rows: carry(data.rowExtent),
      cols: carry(data.colExtent),
      binsize: at.binsize,
      binsPerCell: Math.max(1, Math.round((from * (data.binsPerCell ?? 1)) / at.binsize)),
      added: at.derived !== null,
    })
  }

  /** The framing's words and numbers, on whichever grid {@link analysisFraming} chose. */
  private framingOf(
    uri: string,
    data: MatrixResult,
    on: { rows: [number, number]; cols: [number, number]; binsize: number; binsPerCell: number; added: boolean },
  ): AnalysisFraming {
    const { binsize, binsPerCell } = on

    // The score picker's `current` is an **id**, and an id is not a column.
    // `balanced` is counts times two weights and `ICE` is computed here from
    // counts; neither names anything in `/pixels`, so handing one to the reader
    // asks for a dataset that does not exist. Unflattened through the picker's
    // own list — the same three fields `Session.setScore` splits it into — so
    // there is one definition of what a choice means rather than two.
    const scores = this.options.scores
    const choice = scores?.choices.find((entry) => entry.id === scores.current)
    const value = choice?.value ?? DEFAULT_COUNT_COLUMN
    const balance = choice?.balance ?? this.options.balance === true
    const normalise = choice?.normalise ?? null

    const parts = [this.framedSubject()]
    // **The file's bin size, not the screen's.** `binsPerCell` is how many bins
    // the *view* sums into one drawn cell when it is zoomed out, and it was
    // multiplied in here — so a 20 kb file being looked at four bins to the cell
    // reported `80.0 kb bins`, and every track computed from it carried that
    // line as the resolution it was measured at. No task is ever measured at it:
    // `run/blocks.ts` refuses a pooled block outright, so every one of them
    // reads the file at its own resolution. The pooling is a fact about the
    // picture rather than about the numbers, so it is said as one, and only
    // where there is any.
    if (binsize > 0) {
      // With the `*` the picker gives a resolution the reader added (§3.4): the
      // number somebody quotes, and not one the file contains.
      parts.push(`${resolutionLabel(binsize)}${on.added ? '*' : ''} bins`)
      if (binsPerCell > 1) parts.push(`${fmt.int(binsPerCell)} per drawn cell`)
    }
    if (this.level === 'contig') parts.push('contig level')
    // The flag and the label are two facts about one reading, and on the
    // commonest file they are the same word: the balanced entry of the score
    // picker is labelled `balanced` (`ui/scores.ts`), so pushing both wrote
    // `… · 1.0 kb bins · balanced · balanced` into every computed row's
    // provenance line and every TSV header — the one line whose job is to say
    // exactly what a model or a track was computed from, reading as though the
    // machine had stuttered. Pushed once where they agree, both where they do
    // not: `balanced · correlation` says something neither half says alone.
    const score = choice?.label ?? value
    // `balanced · normcc` is a balance named for its column (§6.4), and says it.
    if (balance && !score.startsWith('balanced')) parts.push('balanced')
    parts.push(score)
    // The total the map was drawn to (§6.5), which every count a task reads is a
    // count *of*: in the drawer's header, the provenance line and the command
    // that reproduces it.
    const depth = this.options.caption?.depth?.() ?? null
    if (depth !== null && depth.mode !== 'none') parts.push(depthPhrase(depth))
    // …and the records it was binned from, where the import drew a sample of
    // them (§3.7): an input to every count as surely as the total is.
    const sample = this.options.caption?.sample?.() ?? null
    if (sample !== null) parts.push(samplePhrase(sample))
    return {
      uri,
      rows: on.rows,
      cols: on.cols,
      binsize,
      binsPerCell,
      balance,
      ...(balance && choice?.weight !== undefined ? { weight: choice.weight } : {}),
      value,
      normalise,
      level: data.level,
      label: parts.join(' · '),
      ...(depth === null ? {} : { contacts: depth.contacts }),
      ...(sample === null ? {} : { sample: sampleOfFraming(sample) }),
      ...(on.added ? { coarsen: binsize } : {}),
    }
  }

  /**
   * The genome of a cell of the picture as drawn, from the block's genome runs
   * — or `undefined` where it has none. A view that keeps its own lists by
   * slot asks this instead, since in the reader's order (§7.6) a slot is no
   * longer where the file put it.
   */
  genomeAt(axis: 'rows' | 'cols', cell: number): string | undefined {
    const runs = axis === 'rows' ? this.data?.rowGenomes : this.data?.colGenomes
    return runs?.find((run) => cell >= run.start && cell < run.end)?.label
  }

  /**
   * A copy of the block on screen, when copying it is cheap (§18.3).
   *
   * **Copied, never transferred.** `Transferable` is the optimisation that looks
   * free here and is the one that blanks the map: the buffer handed away is the
   * one the heatmap draws from, and what is left behind is a neutered array and
   * a blank canvas several frames from the cause.
   *
   * So the size is checked *before* the copy rather than after. A yeast
   * chromosome at 1 kb is 9 MB and clones in a few milliseconds; a whole yeast
   * genome at 1 kb is 586 MB, where the copy is itself the expensive operation
   * and would stall the main thread performing it — which is exactly the frame
   * this whole arrangement exists to protect. Past the limit the answer is
   * `null` and the worker reads for itself, which is what its own mount is for.
   */
  /**
   * The block on screen, as the reader worker sent it.
   *
   * Read-only, and for one caller: a ladder being armed again mid-view has to
   * adopt the block that is *drawn* rather than the one the view first loaded,
   * or it plans its next read from an extent nobody is looking at (§8.15's
   * circular toggle is the case). Every other consumer wants
   * {@link analysisBlock}, which copies and refuses a wrapped one.
   */
  get block(): MatrixResult | null {
    // As read: a ladder plans its next read in the file's bins, and a block in
    // the reader's order (§7.6) is the same bins somewhere else on screen.
    return this.raw?.data ?? this.data
  }

  analysisBlock(rung: number = this.baseBinsize): BlockInput | null {
    // As read, in the file's order: a task indexes it by absolute bin, and a
    // block in the reader's order (§7.6) has its genomes elsewhere.
    const data = this.raw?.data ?? this.data
    // Nor is a stand-in lent to one, for the same reason (§7.2) — nor any block
    // read from another rung than the one a task reads (`rung`, in base pairs:
    // the open map's, or the one the crumb row names): its cells and extents
    // are that rung's, and a task indexes what it borrows as its own map's
    // bins. It reads for itself.
    if (data === null || this.standIn) return null
    if ((data.binsize ?? this.baseBinsize) !== rung) return null
    if (data.values.byteLength > BLOCK_COPY_LIMIT_BYTES) return null
    // **Never a block read round a circle** (SPECS §8.15). Its extents are
    // unwrapped — they run off the end of the sequence and resolve modulo it —
    // and every consumer of this one reads them as ordinary absolute bins:
    // `run/blocks.ts` asks whether the block *covers* a sequence's span and then
    // indexes straight into it. The arithmetic that keeps the two apart today is
    // a coincidence of the width cap rather than a rule, and a task reading a
    // rotated block as an unrotated one is the exact shape of wrong answer this
    // whole subtree is written against. The task reads for itself instead, which
    // is slower and right.
    if (data.wrapped !== undefined) return null
    return {
      nrows: data.nrows,
      ncols: data.ncols,
      values: data.values.slice(),
      rowExtent: [data.rowExtent[0], data.rowExtent[1]],
      colExtent: [data.colExtent[0], data.colExtent[1]],
      binsPerCell: data.binsPerCell ?? 1,
      binsize: data.binsize ?? this.baseBinsize,
    }
  }

  /**
   * Everything drawn on the data: the overlays placed on this map, then the
   * hand-drawn marks over them.
   *
   * Files first and marks second, because a mark is what the reader put there
   * and it must not end up underneath a circle from a loop table.
   */
  /**
   * The frame the overlays are painted against on screen, as it stands: what
   * the heatmap hands {@link paintOverlays}, for a point under the pointer to
   * be measured in the same pixels the marks were drawn in.
   */
  private overlayFrame(): OverlayFrame {
    return {
      plot: this.heatmap.plotRect,
      data: this.heatmap.dataRect,
      rowScale: this.heatmap.scaleY,
      colScale: this.heatmap.scaleX,
      dpr: this.heatmap.devicePixelRatio,
    }
  }

  private paintOverlays(ctx: CanvasRenderingContext2D, frame: OverlayFrame): void {
    const context = this.options.annotations
    if (context === undefined) return
    const palette = readCanvasPalette(this.canvas)

    for (const entry of context.store.overlays(this.mapId)) {
      if (entry.payload?.kind === 'features') {
        drawDiagonalFeatures(ctx, frame, this.locusAxes, entry.payload.data, {
          colour: entry.style.colour,
          opacity: entry.style.opacity,
          shape: overlayShapeOf(entry.style),
          // A point is ringed in the page's own colour, as an arrowhead is.
          halo: palette.labelHaloColor,
        })
      } else if (entry.payload?.kind === 'pairs') {
        drawPairs(ctx, frame, this.locusAxes, entry.payload.data, {
          colour: entry.style.colour,
          opacity: entry.style.opacity,
          radius: entry.style.radius,
        })
      }
    }

    // Boxes under the pointers, for the reason the files go under the marks: a
    // box is an area and a line or an arrowhead is aimed at something, and an
    // aim that disappears where it crosses an outline is an aim at the outline.
    // The one being drawn is drawn with them, because it is one of them: what
    // the reader lets go of is what they were already looking at.
    drawManualRects(
      ctx,
      frame,
      this.locusAxes,
      this.pendingRect === null
        ? context.manual.rects
        : [...context.manual.rects, this.pendingRect],
    )
    drawManualLines(ctx, frame, this.locusAxes, context.manual.lines)
    drawArrowheads(ctx, frame, this.locusAxes, context.manual.arrowheads, palette.labelHaloColor)
    this.laneGestures.paintLaneGuide(ctx, frame)
  }

  /**
   * Place marks by clicking the map, for as long as the mode is on.
   *
   * A **mode**, not a count. It used to collect a fixed number of points and
   * resolve, which meant one arming per mark: click the button, click the map,
   * click the button again. Marking up a figure is not one gesture, it is eight
   * — the corners of four domains, or every loop worth an arrowhead — and the
   * trip back to the sidebar between each was the whole cost of the feature.
   * Now the mode stays on and each click reports a point; the card ends it, and
   * so does Escape.
   *
   * While armed, a click *places* rather than navigates — the only sensible
   * reading of a click during a "pick a point" gesture, and the reason this is a
   * mode rather than a modifier.
   *
   * Each point is reported on **both** axes, because a click is one cell and a
   * cell has a row coordinate and a column coordinate. A vertical line wants the
   * column, a horizontal one the row, and an arrowhead wants both — so the panel
   * hands over both and lets the card take what it means.
   *
   * **A box is a drag**, and a form asking for one says so by handing over a
   * `box` handler instead of a `point` one ({@link PickHandlers}). Then a plain
   * drag draws a marquee rather than panning, and its release is reported as a
   * stretch per axis. A click in that mode does nothing — there is no rectangle
   * in it — rather than falling back to navigating, which would take the picture
   * out from under a reader who had merely twitched.
   *
   * @returns a function that ends the mode, for a card being torn down.
   */
  armPicking(handlers: PickHandlers, onEnd: () => void = () => {}): () => void {
    this.picking?.end()
    this.picking = { ...handlers, end: onEnd }
    this.canvas.classList.add('picking')
    this.heatmap.setDrawMode(handlers.box !== undefined)
    return () => this.cancelPicking()
  }

  /** End a picking mode. Safe to call when none is in progress. */
  cancelPicking(): void {
    const picking = this.picking
    this.picking = null
    this.canvas.classList.remove('picking')
    this.heatmap.setDrawMode(false)
    picking?.end()
  }

  /** `true` while a click would place a mark rather than navigate. */
  get isPicking(): boolean {
    return this.picking !== null
  }

  /**
   * The right-click menu on the map: copy the picture, or place a mark exactly
   * here.
   *
   * "Here" is the cell under the pointer, which is the thing a right click is
   * *for* — the two ways in that already existed are typing a coordinate you
   * know and arming a mode and clicking, and neither answers "this one, the one
   * I am pointing at". The coordinates go in the menu beside the actions so the
   * reader can see what they are about to mark before they mark it.
   *
   * **Copy this** first: the map's cells alone, as they are drawn here, onto
   * the clipboard (§7.2). The marks only where the file can carry them (§8.5),
   * and the menu only over the data, not over the gutters: a right click on a
   * label is the browser's menu, and taking it over to offer nothing would be
   * worse than leaving it.
   */
  private watchContextMenu(): void {
    const onMenu = (event: MouseEvent): void => {
      const box = this.canvas.getBoundingClientRect()
      const cell = this.heatmap.cellAt(event.clientX - box.left, event.clientY - box.top)
      if (cell === null) return
      event.preventDefault()
      const items: MenuItem[] = [
        { label: 'This map' },
        {
          label: 'Copy this',
          hint: 'PNG',
          title:
            'The map as it is drawn here — the cells alone, with no axis, key, frame or pointer — ' +
            'onto the clipboard as a PNG, at the screen’s resolution',
          run: () => copyPicture('map', this.heatmap.dataImage(FIGURE_BACKGROUND)),
        },
      ]
      const context = this.options.annotations
      const at = this.locusOf(cell)
      if (context === undefined || at === null) {
        openMenu(event.clientX, event.clientY, items)
        return
      }

      const { manual } = context
      const add = (mark: Omit<ManualLine, 'id' | 'colour'> | Omit<ManualArrowhead, 'id' | 'colour'>): void => {
        manual.add({ ...mark, id: mintMarkId(), colour: manual.nextColour() } as ManualMark)
      }
      openMenu(event.clientX, event.clientY, [
        ...items,
        { label: 'Mark this point' },
        {
          label: 'Vertical line',
          hint: formatPosition(at.cols.contig, at.cols.bp),
          run: () => add({ kind: 'line', axis: 'vertical', at: at.cols }),
        },
        {
          label: 'Horizontal line',
          hint: formatPosition(at.rows.contig, at.rows.bp),
          run: () => add({ kind: 'line', axis: 'horizontal', at: at.rows }),
        },
        {
          label: 'Crosshair',
          hint: 'both axes',
          // The row's coordinate, because a crosshair is drawn from one point on
          // both axes and on the diagonal — where these are nearly always placed
          // — the two are the same.
          run: () => add({ kind: 'line', axis: 'both', at: at.rows }),
        },
        {
          // `Arrowhead`, the word §8.1 and the Manual card's own section use
          // for this mark: it can be put at any off-diagonal point, and a
          // reader who marked a *loop* here went looking for it under Loops and
          // found Arrowheads. What it is usually marking is in the hint.
          label: 'Arrowhead',
          hint: `a loop at ${formatPosition(at.rows.contig, at.rows.bp)} × ${formatPosition(at.cols.contig, at.cols.bp)}`,
          run: () => add({ kind: 'arrowhead', a: at.rows, b: at.cols }),
        },
        // The marks the hand is on, and all of them (§8.1): measured on the
        // ink as it is drawn here, square or turned, so what the menu names is
        // what the pointer is over.
        ...marksMenu(
          manual,
          manualMarksAt(this.overlayFrame(), this.locusAxes, manual, {
            x: event.clientX - box.left,
            y: event.clientY - box.top,
          }),
        ),
        { label: 'This cell' },
        {
          label: 'Copy coordinates',
          hint: 'to the clipboard',
          run: () => {
            void navigator.clipboard?.writeText(
              `${formatPoint(at.rows)}\t${formatPoint(at.cols)}`,
            )
          },
        },
      ])
    }
    this.canvas.addEventListener('contextmenu', onMenu)
    this.laneListeners.push(() => this.canvas.removeEventListener('contextmenu', onMenu))
  }

  /**
   * Turn a clicked cell into a point on each axis.
   *
   * The cell's *centre*, not its corner: a click lands somewhere inside a cell,
   * and reporting its left edge would put every hand-placed mark half a bin
   * earlier than where the reader aimed.
   *
   * **Through the square**, exactly as the readout is ({@link describe}) and for
   * the same reason: a turned cell's row is a separation and its column is half a
   * bin, so neither is a coordinate of anything a mark can name. Read off the
   * drawn axes it answered `null` on every turned map — which took `pick on map`
   * and the whole right-click menu away in the presentation a region view opens
   * in, silently, since a click that places nothing looks exactly like a click
   * that missed. The arithmetic is `render/rotate.ts`'s, beside the rotation it
   * inverts.
   */
  private locusOf(cell: { row: number; col: number }): { rows: ManualPoint; cols: ManualPoint } | null {
    const at = cellLoci(this.squareAxes, this.turned, cell)
    if (at === null) return null
    return {
      rows: { contig: at.rows.contig, bp: Math.round(at.rows.bp) },
      cols: { contig: at.cols.contig, bp: Math.round(at.cols.bp) },
    }
  }

  /**
   * A box drawn on the map, as a stretch of genome per axis.
   *
   * The 2D counterpart of {@link bandDragged}: the renderer knows cells and this
   * is the object that knows which sequence and which base pair they are. The
   * conversion is `axisSelection`'s, which is the region selection's own — so a
   * box that opens a region and a box that becomes a mark cannot come to name
   * different stretches, and both clamp to the block's own ends.
   *
   * **The same on both presentations**, because {@link DrawnBox} has already
   * taken the drag back to the square: two rows against two columns, whether the
   * hand moved over a square map or over a band. That is what lets a rectangle
   * be drawn off the diagonal on a turned map, which is the one thing a band
   * selection there cannot say.
   *
   * `null` above bin level, where a cell is a whole sequence: a rectangle whose
   * corners are contigs has no base pairs in it, and inventing some would put a
   * mark on the map at coordinates nobody chose.
   */
  private rectFor(box: DrawnBox): { rows: ManualSpan; cols: ManualSpan } | null {
    const data = this.data
    if (data === null || data.level !== 'bin') return null
    // Through the block the drag *began* in, which is what says which sequence a
    // box laid across a boundary is of — the rule a selection follows too.
    const rowGroup = groupAt(data.rowGroups, box.anchor.row)
    const colGroup = groupAt(data.colGroups, box.anchor.col)
    if (rowGroup === undefined || colGroup === undefined) return null
    const span = (axis: SelectedAxis | null): ManualSpan | null =>
      axis?.range === undefined ? null : orderedSpan(axis.label, axis.range[0], axis.range[1])
    const rows = span(this.axisSelection(rowGroup, box.rows, data.rowExtent[0]))
    const cols = span(this.axisSelection(colGroup, box.cols, data.colExtent[0]))
    if (rows === null || cols === null) return null
    // In the file's coordinates where the map is drawn through an edit (§27.7),
    // as every mark is kept and as a clicked place already is: a box laid across
    // a junction is of the piece the drag began in, as one across an edge is of
    // the sequence.
    const edited = this.options.annotations?.edited?.() ?? null
    if (edited === null) return { rows, cols }
    const binsize = this.options.binsize
    const inFile = {
      rows: stretchInFile(edited, rows, bpWithin(rowGroup, box.anchor.row + 0.5, data.rowExtent[0], binsize)),
      cols: stretchInFile(edited, cols, bpWithin(colGroup, box.anchor.col + 0.5, data.colExtent[0], binsize)),
    }
    return inFile.rows === null || inFile.cols === null ? null : { rows: inFile.rows, cols: inFile.cols }
  }

  private boxDrawn(box: DrawnBox): void {
    const handler = this.picking?.box
    const at = this.rectFor(box)
    if (handler !== undefined && at !== null) handler(at)
  }

  /**
   * The box being drawn, shown as the mark it is about to become.
   *
   * **Only under a turn.** On a square map a rectangle of rows against columns
   * *is* a rectangle on screen, so the renderer's own rubber band already draws
   * it exactly — with the coordinate chips on its edges, which this has nowhere
   * to put. Turned, that same rectangle leans at 45° and folds where it crosses
   * the diagonal ({@link drawManualRects}), so a rubber band would be a box
   * drawn around a shape that is not a box: the preview is the mark itself,
   * through the code that will draw it for good, and what the reader lets go of
   * is exactly what they were looking at.
   *
   * The colour is the one the mark will be given, for the same reason.
   */
  private previewRect(box: DrawnBox | null): void {
    const at = box === null || this.turned === null ? null : this.rectFor(box)
    const next: ManualRect | null =
      at === null
        ? null
        : {
            id: 'drawing',
            kind: 'rect',
            a: at.rows,
            b: at.cols,
            colour: this.options.annotations?.manual.nextColour() ?? MANUAL_PALETTE[0],
          }
    if (next === null && this.pendingRect === null) return
    this.pendingRect = next
    this.schedule()
  }

  /**
   * A Shift-drag on the map, as a locus: onto the clipboard, or into a form.
   *
   * The gesture happens on a picture and the answer has to survive the picture:
   * pan, zoom, change resolution, open the browser, and the string still names
   * the same stretch of the same sequence. Block indices are none of that — they
   * are an offset into whichever block was loaded when the hand moved — so they
   * are resolved here, against the axis the drag was actually measured on. On an
   * on-diagonal block either axis gives the same locus; on a rectangular one
   * they are different sequences, and reading a horizontal drag through the row
   * axis would name somewhere the reader never pointed at.
   *
   * The end takes the *next* bin's start rather than the last bin's, so the span
   * covers the whole of the last bin rather than stopping at its first base.
   */
  private bandDragged(which: 'rows' | 'cols', span: [number, number]): void {
    const at = this.bandLocus(which, span)
    if (at === null) return
    // A form is waiting for this one, so it goes there instead of to the
    // clipboard: the reader pressed a button that said "pick on map", and
    // silently copying a string they would then have to paste would be
    // answering a different request.
    if (isArmed()) {
      pickLocus(at)
      return
    }
    void copyTextToClipboard(locusText(at)).catch(() => {
      // An insecure context, or a browser that will not have it. Not worth a
      // dialog: the zoom the same gesture asked for has already happened, and
      // that is the half the reader is looking at.
    })
  }

  /**
   * The box a selection framed, onto the clipboard.
   *
   * `chrI:1-10000|chrII:40001-50000` — the two axes in the order everything else
   * in this panel names them, rows then columns, and each of them written by
   * {@link locusText} so that one half of a 2D copy is exactly what the same
   * stretch would produce on its own. The bar is a separator no coordinate
   * grammar uses, so a pasted pair can be split on it without ambiguity.
   *
   * Nothing above bin level: a cell there *is* a contig or a genome, and a base
   * pair inside one would be an invention — the same rule
   * {@link describeSelection} follows.
   */
  private copySelection(box: SelectionBox): void {
    const data = this.data
    if (data === null || data.level !== 'bin') return
    const rowGroup = groupAt(data.rowGroups, box.anchor.row)
    const colGroup = groupAt(data.colGroups, box.anchor.col)
    if (rowGroup === undefined || colGroup === undefined) return
    const axes = [
      this.axisSelection(rowGroup, box.rows, data.rowExtent[0]),
      this.axisSelection(colGroup, box.cols, data.colExtent[0]),
    ]
    const written: string[] = []
    for (const axis of axes) {
      if (axis === null || axis.range === undefined) return
      written.push(
        locusText({
          contig: axis.label,
          start: Math.round(axis.range[0]),
          end: Math.round(axis.range[1]),
        }),
      )
    }
    void copyTextToClipboard(written.join('|')).catch(() => {
      // An insecure context, or a browser that will not have it. Not worth a
      // dialog: the selection has already done the thing it was drawn for.
    })
  }

  /** A band of one axis of the block on screen, as a locus, or `null`. */
  private bandLocus(which: 'rows' | 'cols', span: [number, number]): PickedLocus | null {
    const axis = which === 'rows' ? this.ownAxes.rows : this.ownAxes.cols
    // **Above bin level a drag names a unit, not a span.** There is no
    // `LocusAxis` on a genome × genome picture — a cell is a whole MAG and a
    // base pair inside one would be an invention — and until this the gesture
    // simply did nothing there: the reader pressed *Pick on map*, dragged
    // across the only picture a metagenome's 4C is naturally anchored from, and
    // the box stayed empty with the button still lit. The run under the drag is
    // what can honestly be reported, and a bare name is what every range
    // grammar here takes for a whole sequence or a whole genome.
    if (axis === null) return this.unitPick(which, span[0])
    return bandRegion(axis, span)
  }

  /**
   * The unit a drag began on, where the axis has no coordinates inside it.
   *
   * Refused when the axis is **pooled by units**: a slot of a pooled overview
   * holds several genomes and its label carries a `+15` saying so, so naming
   * one of them would be picking whichever the reader did not point at. Refused
   * rather than guessed, which leaves the button lit and the box empty — the
   * same answer the gesture gives anywhere else it cannot be honoured.
   */
  private unitPick(which: 'rows' | 'cols', at: number): PickedLocus | null {
    const data = this.data
    if (data === null || (data.contigsPerCell ?? 1) > 1) return null
    const group = groupAt(which === 'rows' ? data.rowGroups : data.colGroups, at)
    if (group === undefined || group.label === '') return null
    return { contig: group.label, start: 0, end: 0, whole: true }
  }

  /**
   * The lanes' view of the frame about to be drawn.
   *
   * Every number comes from the heatmap rather than from this panel: the scales
   * are the objects the heatmap's pan and zoom write, and the two rects are the
   * ones it draws in. That is the whole of §8.4's "nothing computes a second
   * mapping", stated as one function.
   */
  private laneGeometry(): LaneGeometry {
    const palette = readCanvasPalette(this.canvas)
    return {
      plot: this.heatmap.plotRect,
      data: this.heatmap.dataRect,
      colScale: this.heatmap.scaleX,
      rowScale: this.heatmap.scaleY,
      cssWidth: this.heatmap.cssSize.width,
      cssHeight: this.heatmap.cssSize.height,
      hover: this.hoverCell === null ? null : { row: this.hoverCell.row, col: this.hoverCell.col },
      // Turned, the pointer is over a contact rather than over a column, and the
      // two places it is a contact *between* are two different columns of the
      // track below. One line there would have to be drawn half way between them,
      // where nothing is — see {@link anchorColumns}.
      //
      // …except while the next press would name a stretch of the axis rather
      // than a contact ({@link HeatmapView.spanGuide}). The map draws the edge of
      // that stretch as one vertical line, and a stack answering it with a
      // contact's two anchors is the two halves of one instrument disagreeing
      // about what the hand is doing. `null` puts the ordinary single hairline
      // under the pointer's own column, which is that edge.
      anchors:
        this.turned === null || this.hoverCell === null || this.heatmap.spanGuide
          ? null
          : anchorColumns(this.turned, this.hoverCell.row, this.hoverCell.col),
      crosshair: getPlotOptions().crosshair,
      echo: this.echo,
      // The same conversion, for the same reason, on the mark another panel's
      // pointer leaves: the echoed cell is a contact and its column is the
      // midpoint of two places, so a stack answers it with one tick per anchor.
      echoAnchors:
        this.turned === null || this.echo === null
          ? null
          : anchorColumns(this.turned, this.echo.row, this.echo.col),
      laneEcho: this.laneEcho,
      guide: this.laneGestures.laneHover,
      border: this.laneGestures.laneBorder,
      handles: true,
      grip: this.laneGestures.laneHandle,
      pill: this.laneGestures.lanePill,
      scaling: this.laneGestures.laneScaling,
      palette: {
        guide: palette.labelColor,
        halo: palette.labelHaloColor,
        crosshair: CROSSHAIR_COLOR,
      },
    }
  }

  /**
   * Load a block. `HeatmapView` refits and recomputes the auto range (§7.1).
   *
   * `second` is the same block read from the second open file, and it is merged
   * across the matrix diagonal *here* rather than by the caller: the merge has
   * to happen exactly once per read, because `setMatrix` refits the view, and a
   * view that refitted whenever the colour scale moved would throw away the pan
   * and zoom the reader had arrived at.
   */
  setData(
    read: MatrixResult,
    title: string,
    readSecond?: MatrixResult,
    options: {
      /**
       * A coarse stand-in for the block being read ({@link setPreview}): drawn
       * as any block is, but not the first picture the session holds its
       * tracks, census and circularity check behind (`firstData`).
       */
      preview?: boolean
      /**
       * The block already in hand, re-run from the top because the grid it is
       * drawn on changed — a turn, or one band becoming two ({@link rederive}).
       * The region it names has not moved, so neither does {@link frameSpan};
       * nor has the stretch the reader is looking at ({@link alongDiagonal}).
       */
      again?: boolean
    } = {},
  ): void {
    // A stand-in the reader has moved gives way to its block on their window
    // (§7.2). Read here, off the axes the stand-in is drawn against and before
    // anything is replaced, then put back once the block's own axes are in.
    const carried = options.preview !== true && options.again !== true && this.previewMoved ? this.shownPlaces() : null
    const along = options.again === true ? this.alongDiagonal() : null
    // A block of its own, not this one re-run: a press far off the diagonal was
    // waiting for a read of the place the view has just left.
    if (options.again !== true) this.diagonalGoal = null
    // The block as read, kept beside the one drawn in the reader's order (§7.6).
    this.raw = { data: read, second: readSecond }
    const data = this.ordered(read)
    const second = readSecond === undefined ? undefined : this.ordered(readSecond)
    this.data = data
    this.standIn = options.preview === true
    if (options.preview !== true) this.markFirstData()
    this.syncCardsShown()
    // Before the derivation below, which builds the correlation's cache key out
    // of it. A block arriving is the one event the key cannot infer: a reader
    // moving from balanced counts to raw ones is re-read on the identical grid,
    // so every other part of the key matches and the previous quantity's
    // correlation would be drawn under the new one's caption.
    this.derivation.newBlock()
    this.lowerReading.derivation.newBlock()
    this.lastTitle = title
    // Blanked rather than left to the next frame: the outgoing block's window
    // under the incoming block's bin count is a line describing two pictures.
    this.viewNote.textContent = ''
    this.exportName = title === '' ? this.exportName : title
    this.titleNode.textContent = title
    const { dense, gauge, presentationMoved, lowerMoved, turned } = this.derive(data, second)
    this.turned = turned
    // Two legends for two files' counts — and under a ratio or a difference
    // there are no longer two sets of counts in the square but one derived
    // field, so the second strip would be a second scale for numbers that do
    // not exist.
    this.syncLegendSlots()
    // Both legends redrawn for the new block, even where a *pinned* clip
    // survives a navigation and the scale itself has not moved: the second key
    // comes and goes with the second file, and names it.
    this.painted = null
    // Which edge of the box the band stands on. A band fills its box by
    // construction, so this is not slack being distributed — it is which end of
    // the picture the diagonal is at, and therefore which end the tracks line up
    // with (§17.2). `down` is the mirrored half of a comparison, whose diagonal
    // is its top edge. Centring, which is right for a square map, is what left a
    // band floating half way up its panel with a stripe of paper between it and
    // the profiles it exists to be read against.
    //
    // A **mirrored pair** is centred, and for the same reason read the other way
    // up: its diagonal is the line down the middle rather than either edge, so
    // that is the line to pin. It also decides what a band deeper than its box
    // loses. One band is cut to the box and clipped from the top, where there is
    // nothing to see; two are cut to half of it each, and anchoring the pair by
    // an edge takes the whole surplus off *one* file — which is what a zoom out
    // and back in did, leaving the reader with a sliver of the first map above a
    // whole one of the second.
    this.heatmap.setAnchor(anchorFor(turned))
    // Both drags collapse onto the genomic axis under a turn; see
    // {@link HeatmapView.setSpanGestures}.
    this.heatmap.setSpanGestures(turned !== null)
    // A sideways scroll slides along the diagonal where the picture has one.
    this.heatmap.setDiagonalSlide(slidesAlongDiagonal(data, turned))
    // A band's rows are not a thing to fit: the block is cut to the height of
    // the box it is drawn in, so fitting them is a tautology at every zoom and
    // asking for it makes the zoom a function of a number derived from the zoom.
    this.heatmap.setFitAxis(turned === null ? 'both' : 'cols')
    // Before `setMatrix`, which measures its gutters against the canvas: the box
    // is a CSS size and the canvas has to have it before anything is fitted into
    // it, or the first frame of every turn is drawn at the square map's height.
    //
    // The room is measured again rather than taken from the cache, because *this*
    // is the path a turn arrives by: pressing the toggle re-runs the derivation
    // from the top, and a band drawn to a room measured before the last column
    // was folded is a band in the wrong window. One style read per block.
    this.box.refit()
    // No separators under a turn: `isTurnable` has already refused any block
    // spanning more than one sequence, so there is no boundary to draw — and the
    // square block's own would land at the wrong columns anyway, the axis now
    // being counted in half bins.
    // A navigation is a new view, so the gauge starts again from this block —
    // `setData` is what a reader reaches by *asking* for somewhere else, and the
    // colours of a new place are that place's. {@link regrid} is the path that
    // has to keep them.
    this.gaugeBlock = null
    this.gaugeShown = gauge ?? null
    this.measuredOff = false
    this.keptOnLine = null
    this.heatmap.setMatrix(
      dense,
      turned === null ? separatorsFor(data) : { rows: [], cols: [] },
      gauge,
    )
    this.lowerGauged = this.lowerSquare !== null
    this.installLower()
    this.gaugeBlock = {
      spanBp: Math.max(data.nrows, data.ncols) * Math.max(1, this.options.binsize),
      cellBp: Math.max(1, this.options.binsize),
      dense: this.square ?? dense,
    }
    // A new picture is measured as a whole; a pick waiting to land was for the
    // one it replaces.
    this.measureAt = null
    // A cell is a bin, so a block's span in cells is its length in base pairs:
    // the contigs worth naming in a 300-contig genome are the long ones, and
    // they are named however many short ones surround them. Above bin level a
    // cell *is* a contig or a genome, every block is one cell wide, and the
    // rule has nothing to read — hence 0, which turns it off.
    this.heatmap.setLabelMinSpan(
      data.level === 'bin' ? LABEL_MIN_SPAN_BP / Math.max(1, this.options.binsize) : 0,
    )
    this.heatmap.setAxisCoords(this.axisCoordsOf(data, turned))
    this.heatmap.setAxisSpans(this.axisSpansOf(data, turned))
    // The guides follow the two anchors rather than the two axes while this is
    // set, which is the whole of what the view is told about the turn.
    this.heatmap.setTurn(
      turned === null
        ? null
        : {
            maxSeparation: turned.maxSeparation,
            direction: turned.direction,
            ...(turned.fold === undefined ? {} : { fold: turned.fold }),
          },
    )
    this.heatmap.setTurnLabels(this.bandLabels(turned))
    const axes = this.locusAxesOf(data, turned)
    this.locusAxes = axes.drawn
    this.squareAxes = axes.square
    this.ownAxes = axes.own
    // The region this view names, as first drawn: what the deck's gate
    // compares, whatever window a refine reads inside it later — with the
    // cell it was rounded to, which is the gate's tolerance for it and which a
    // refine changes under it.
    //
    // **Not again for the block in hand.** A turn re-runs this on whatever block
    // the panel holds, and after a zoom that is a window a refine read inside
    // the region (§2) — so pressing the turn re-framed each map on its own
    // refine's window, two windows 800 bp apart on two copies of one file, and
    // the companion was told the same name had resolved against different
    // sequences. And as a **square**, turned or not: a band's rows are how far it
    // was cut from the diagonal, which is the zoom of the moment rather than
    // anything about the region — a lead stepped on to chrV from deep inside IV
    // was framed as a band two rows deep, and its companion refused on that for
    // as long as the deck stayed turned.
    if (options.again !== true || this.framed === null) {
      this.framed = { ...this.squareSpan(), bpPerCell: Math.max(1, this.options.binsize) }
      // The sequences the region lays along each axis, for the same reason and
      // kept the same way: what the lock counts places on (`lockPlaces`).
      this.lined = { rows: frameOf(axes.square.rows), cols: frameOf(axes.square.cols) }
    }
    // The presentation a derivation took over, recorded now that the block it
    // was chosen for is actually in. Announced from here rather than from
    // `syncDivergingScale` so the store is not patched — and the router not
    // re-entered — half way through installing a matrix.
    if (presentationMoved) {
      this.options.onScaleChange?.({
        transform: this.transform,
        colormap: this.colormap,
        vmin: this.manualVmin,
        vmax: this.manualVmax,
      })
    }
    if (lowerMoved) this.lowerReading.announce()
    this.lanes.setAxes(this.locusAxes)
    this.lanes.setMetaAxes(this.metaAxesOf(data, turned))
    // The caret was measured into a lane of the outgoing block, and the number
    // in it belongs to a picture that no longer exists.
    this.laneEditor?.close()
    // After every setter that can move the gutters, so the window is placed in
    // the plot it will be drawn in.
    if (carried !== null) this.showPlaces(carried)
    if (along !== null) {
      // In the plot the new grid is drawn in, measured now rather than when the
      // resize observer gets round to it: the box was rewritten for the new
      // shape above, and a window placed in the band's short plot and then
      // grown into the square by `resize` — which keeps a window's top edge —
      // came out 139 kb below the diagonal on IV.
      this.heatmap.resize()
      this.showAlong(along)
    }
    this.heatmap.setScale(this.scale())
    // The block a preview stood in for: the picture is the reader's again.
    if (options.preview !== true) this.endPreview()
    this.setBusy(false)
    // The circle is the same block drawn round, so it is handed every block the
    // square is, whether or not it is the picture on screen.
    this.syncCircle()
    this.schedule()
    this.announceResolution()
  }

  /**
   * Say, to whoever holds this panel, the resolution its block is drawn at — a
   * bubbling `chromosomix:resolution` event with the bin size in base pairs, or
   * `null` for a block of whole sequences, which has none.
   *
   * The crumb bar's resolution row follows the lead map with it while *Refine on
   * zoom* picks the resolution (§2): the bar is the session's and the block is
   * this panel's, and an event is the one road between them that does not run
   * through the four views that build one.
   */
  private announceResolution(): void {
    const binsize = this.drawnBinsize()
    this.el.dispatchEvent(new CustomEvent('chromosomix:resolution', { bubbles: true, detail: { binsize } }))
  }

  /**
   * The resolution the block on screen is drawn at, in base pairs — the rung
   * it was read from times its pooling — or `null` for a block of whole
   * sequences, which has none, and for no block at all.
   */
  drawnBinsize(): number | null {
    const data = this.data
    return data !== null && data.level === 'bin' && (data.contigsPerCell ?? 1) <= 1 ? this.options.binsize : null
  }

  /**
   * A coarse stand-in is on screen and the block it stands in for is being
   * read ({@link setPreview}).
   */
  private previewing = false

  /**
   * The block on screen is a stand-in: read at a coarser rung than the one this
   * view names. Unlike {@link previewing} it outlives a read that failed, since
   * the stand-in is then the picture there is. Either way its extents are in
   * another rung's bins, so no analysis is framed on it or borrows it
   * ({@link analysisFraming}, {@link analysisBlock}).
   */
  private standIn = false

  /**
   * Draw a coarse stand-in for the block being read (§7.2): the same window
   * from a coarser rung, on screen while the asked block reads, until
   * {@link setData} draws the block itself.
   *
   * **Live, not held.** The reader can pan, zoom and hover it at once. The
   * spinner turns in its corner, and that is the only sign the sharper picture
   * is on its way. The block lands on the window they arrived at
   * ({@link previewMoved}), and what has no business acting on a stand-in waits
   * for it. The zoom ladder is armed only after the block (`ui/RegionView.ts`),
   * the Export card's buttons are held, and no analysis is framed on it.
   *
   * Drawn as a block of its own, with its own colour range: its cells are sums
   * of many of the asked block's, so no range of one is a range of the other,
   * and the block that replaces it measures its own as any new block does. And
   * not the first picture the session waits for: what it holds back — the
   * tracks, the census, the circularity check — waits for the block the reader
   * asked for, as it did before there was a preview.
   */
  setPreview(data: MatrixResult, title: string): void {
    this.setData(data, title, undefined, { preview: true })
    this.previewing = true
    // The page's report of a finished picture waits for the block, not for
    // the stand-in (`perf/rendered.ts`).
    this.wait('preview', true)
    this.figure.hold(PREVIEW_EXPORT_HOLD)
  }

  /**
   * Whether the reader has moved the stand-in on screen (§7.2), that is,
   * zoomed it off the whole-block view it was drawn at, and perhaps panned it
   * since. At fit zoom nothing pans, so a stand-in still fitted is one nobody
   * moved. The block that replaces a moved one lands on the reader's window
   * rather than refitted, and a view opened on a bookmark leaves the bookmark
   * for where they went (`ui/RegionView.ts`).
   */
  get previewMoved(): boolean {
    return this.previewing && !this.heatmap.fitted
  }

  /**
   * Let a stand-in go without a block to replace it — the read it stood in for
   * failed or was abandoned, and the picture on screen is what there is.
   */
  endPreview(): void {
    if (!this.previewing) return
    this.previewing = false
    this.wait('preview', false)
    this.figure.hold(null)
  }

  /**
   * The window on screen as places, per axis, to the base pair and past the
   * block's edges ({@link viewedPlaces}). What {@link setData} carries from a
   * moved stand-in to the block that replaces it.
   */
  private shownPlaces(): { rows: ViewedPlaces | null; cols: ViewedPlaces | null } {
    return {
      rows: viewedPlaces(this.locusAxes.rows, this.heatmap.scaleY.domain),
      cols: viewedPlaces(this.locusAxes.cols, this.heatmap.scaleX.domain),
    }
  }

  /**
   * The stretch along the diagonal on screen, as the places both axes are to
   * show once the grid has changed under it — a turn pressed, or one band
   * becoming two — or `null` where the view is fitted to its block, which the
   * block in hand is again however it is drawn.
   *
   * The **columns** alone: the columns are the one axis that means the same on
   * a band and a square, a stretch of genome. A band's rows
   * are distance from the diagonal and name no place, and a square's rows off
   * the diagonal are a place the band has nowhere to put. So a band turned
   * square opens on the square that stretch cuts from its own sequence, and a
   * square turned opens its band on the stretch across it. The turn used to
   * refit instead: pressed on 334 kb of IV after a zoom, it showed the whole
   * 1.17 Mb that zoom had read around them — neither the reader's window nor
   * the chromosome, and the next zoom started from there.
   */
  private alongDiagonal(): ViewedPlaces | null {
    if (this.heatmap.fitted) return null
    return viewedPlaces(this.locusAxes.cols, this.heatmap.scaleX.domain)
  }

  /**
   * Show {@link alongDiagonal}'s stretch on the grid now installed: across a
   * band, or as the square it cuts from its own sequence — its width setting
   * the zoom either way (`HeatmapView.showCellSpan`). Where it cannot be placed
   * the block stays fitted, as it would have landed anyway.
   */
  private showAlong(along: ViewedPlaces): void {
    const cols = unitsOfPlaces(this.locusAxes.cols, along)
    if (cols !== null) this.heatmap.showCellSpan(cols)
  }

  /**
   * Show {@link shownPlaces} on the block now installed. Where they cannot be
   * placed (a sequence the block does not carry, or a turn the stand-in did
   * not have) the block stays fitted, as it would have landed anyway.
   */
  private showPlaces(places: { rows: ViewedPlaces | null; cols: ViewedPlaces | null }): void {
    const cols = unitsOfPlaces(this.locusAxes.cols, places.cols)
    if (cols === null) return
    // A band's rows are distance from the diagonal, not places: the stretch
    // along it is the whole of its window (`HeatmapView.showCellSpan`).
    if (this.turned !== null) {
      this.heatmap.showCellSpan(cols)
      return
    }
    const rows = unitsOfPlaces(this.locusAxes.rows, places.rows)
    if (rows === null) return
    this.heatmap.showCellWindow(rows, cols)
  }

  /**
   * Swap in a block read on a **different grid**, keeping the reader's window.
   *
   * The zoom-to-refine entry point, and the third way a block arrives. It does
   * everything {@link setData} does except decide the geometry: the derivation,
   * the compare merge, the turn, the rulers, the lanes and the overlays are all
   * rebuilt against the incoming block — which is why refining works under an
   * O/E map, under a blended pair and under a 45° turn rather than being refused
   * on each — but the picture stays over the same stretch of genome at the same
   * magnification.
   *
   * **The window is carried in base pairs, never in cells.** A cell is a
   * different number of base pairs on every grid, so preserving the transform
   * would preserve the wrong thing: a block read twice as fine would come back
   * showing half as much genome. It is read off the outgoing axes, converted
   * back through the incoming ones, and handed to `HeatmapView.regrid`. That is
   * the same conversion the deck's navigation lock makes between two panels of
   * different resolution (`panels/lock.ts`), for the same reason.
   *
   * Returns `false` when the window could not be carried — an axis with no
   * locus, a contig the incoming block does not cover — and changes nothing when
   * it does. The caller's fallback is {@link setData}, which refits: a picture in
   * the right place at the wrong zoom is recoverable, and one in the wrong place
   * is not.
   */
  regrid(read: MatrixResult, binsize: number, readSecond?: MatrixResult): boolean {
    if (this.data === null) return false
    // Where the view stood as the block came in, for a press far off the
    // diagonal still waiting for it ({@link landDiagonalGoal}).
    const before = this.diagonalGoal === null ? null : this.refineWindow()
    const data = this.ordered(read)
    const second = readSecond === undefined ? undefined : this.ordered(readSecond)
    // Read *before* anything moves, off the axes the picture is currently drawn
    // against. A turned map has no row locus, and that is not a failure: its
    // rows are distance from the diagonal and are decided by the band's own cut.
    const want = {
      rows: this.shownEdges(this.locusAxes.rows, this.heatmap.scaleY),
      cols: this.shownEdges(this.locusAxes.cols, this.heatmap.scaleX),
    }
    if (want.cols === null) return false

    const outgoing = this.data
    const outgoingRaw = this.raw
    const outgoingBinsize = this.options.binsize
    this.data = data
    this.raw = { data: read, second: readSecond }
    this.setResolution(binsize)
    // A turned band is cut to the rows the box holds **in the incoming block's
    // cells**: the zoom on screen is still the outgoing block's, and a band cut
    // at it for a block five times finer was a fifth as deep as the box, cut
    // again on the next frame — two rotations and two rasters for every block
    // a zoom landed (§2).
    const { dense, gauge, presentationMoved, lowerMoved, turned } = this.derive(
      data,
      second,
      undefined,
      outgoingBinsize / Math.max(1, binsize),
    )

    const axes = this.locusAxesOf(data, turned)
    let cols = spanOnAxis(axes.drawn.cols, want.cols, dense.ncols)
    let rows =
      turned === null
        ? spanOnAxis(axes.drawn.rows, want.rows, dense.nrows)
        : ([0, dense.nrows] as const)
    // **A press far off the diagonal lands somewhere else.** The block it read
    // is on the line and the view it was pressed on is not: that view is not
    // in it to carry, and the window the press was for is placed instead
    // ({@link reachDiagonal}). Asked of the incoming block, which `this.data`
    // now is.
    if ((cols === null || rows === null) && turned === null && this.diagonalGoal !== null) {
      const goal = this.diagonalGoal
      const cells = before !== null && sameRefineWindow(before, goal.from) ? this.cellsOfBins(goal.target) : null
      if (cells !== null && this.holdsMiddle(cells)) {
        rows = cells.rows
        cols = cells.cols
      }
    }
    if (cols === null || rows === null) {
      // Put back what was moved. `derive` has already written `this.square`,
      // `this.drawn` and `this.second`, so the caller must re-run it — which
      // `setData` does, and which is exactly what the fallback is.
      this.data = outgoing
      this.raw = outgoingRaw
      this.setResolution(outgoingBinsize)
      return false
    }

    this.turned = turned
    // A refine reads the rung the view names, or a finer one: never a stand-in.
    this.standIn = false
    this.syncLegendSlots()
    this.painted = null
    this.heatmap.setAnchor(anchorFor(turned))
    this.heatmap.setSpanGestures(turned !== null)
    this.heatmap.setDiagonalSlide(slidesAlongDiagonal(data, turned))
    this.heatmap.setFitAxis(turned === null ? 'both' : 'cols')
    this.box.refit()
    this.heatmap.regrid(
      dense,
      { rows: [rows[0], rows[1]], cols: [cols[0], cols[1]] },
      {
        separators: turned === null ? separatorsFor(data) : { rows: [], cols: [] },
        gauge: this.gaugeFor(data, gauge),
      },
    )
    this.lowerGauged = this.lowerSquare !== null
    this.installLower()
    this.heatmap.setLabelMinSpan(
      data.level === 'bin' ? LABEL_MIN_SPAN_BP / Math.max(1, this.options.binsize) : 0,
    )
    this.heatmap.setAxisCoords(this.axisCoordsOf(data, turned))
    this.heatmap.setAxisSpans(this.axisSpansOf(data, turned))
    this.heatmap.setTurn(
      turned === null
        ? null
        : {
            maxSeparation: turned.maxSeparation,
            direction: turned.direction,
            ...(turned.fold === undefined ? {} : { fold: turned.fold }),
          },
    )
    this.heatmap.setTurnLabels(this.bandLabels(turned))
    this.locusAxes = axes.drawn
    this.squareAxes = axes.square
    this.ownAxes = axes.own
    if (presentationMoved) {
      this.options.onScaleChange?.({
        transform: this.transform,
        colormap: this.colormap,
        vmin: this.manualVmin,
        vmax: this.manualVmax,
      })
    }
    if (lowerMoved) this.lowerReading.announce()
    this.lanes.setAxes(this.locusAxes)
    this.lanes.setMetaAxes(this.metaAxesOf(data, turned))
    this.laneEditor?.close()
    this.heatmap.setScale(this.scale())
    this.setBusy(false)
    this.schedule()
    this.announceResolution()
    // A block that lands after the view settled is measured as the view was:
    // the range followed off the diagonal on a coarser block's cells is a range
    // for larger numbers than this one holds.
    if (this.measuredOff) this.settleOffDiagonal()
    this.regridListener?.()
    this.landDiagonalGoal(before)
    return true
  }

  /**
   * What the colour range is measured from, across a change of grid.
   *
   * **The widest block wins, and it keeps winning while the reader zooms in.**
   * That is the whole of what stops a refine from re-brightening the map: coarse
   * cells are sums of bins, so a finer block over the same region holds
   * systematically smaller numbers and a different population of them, and a
   * range re-measured on it would move `vmax` under a reader who changed nothing
   * but the magnification. A loop that was bright at fit zoom has to be the same
   * brightness when the finer data lands, or the picture is arguing with itself.
   *
   * Widening is one case that re-measures, and it should: a reader zooming
   * out is looking at data that was not in the picture before, and pinning the
   * range to a window they have left is the opposite error.
   *
   * A block **coarser** than the one the range came from is the other: a
   * coarse cell is a sum of finer ones, so a range measured on finer cells —
   * after **back to auto** on a zoomed view ({@link measureInView}), or with a
   * resolution picked coarser than the screen's — is a range for numbers
   * several times smaller, and kept it saturates the picture.
   *
   * And a **resolution picked** of another grid than the one drawn (§3.4,
   * {@link refineNow}): the reader changing the resolution rather than the
   * magnification, whose block is measured as a map opened at that rung was.
   *
   * `undefined` leaves whatever the view holds, which is what makes the ordinary
   * refine cost nothing — the memo on the gauge survives (`render/heatmap.ts`).
   */
  private gaugeFor(data: MatrixResult, own: DenseMatrix | undefined): DenseMatrix | null | undefined {
    const cellBp = Math.max(1, this.options.binsize)
    const spanBp = Math.max(data.nrows, data.ncols) * cellBp
    const held = this.gaugeBlock
    // Wider by more than a cell of either grid. The same window read on two
    // grids ends at two cell edges — a chromosome's last bin is short by a
    // different amount on each — so a 100 kb block of a whole chromosome is a
    // few kilobases "wider" than the 250 kb block it refines, and re-measuring
    // on that was the longest stall of a zoom: the order statistics of four
    // million cells, for a range that by construction had not moved (§2).
    if (
      held === null ||
      (this.measureAt !== null && Math.abs(cellBp - this.measureAt) <= 1e-6 * this.measureAt) ||
      cellBp > held.cellBp ||
      spanBp > held.spanBp + Math.max(cellBp, held.cellBp)
    ) {
      if (this.measureAt !== null && Math.abs(cellBp - this.measureAt) <= 1e-6 * this.measureAt) this.measureAt = null
      // Wider than anything held, or the first block of a view: this is the
      // gauge from now on. `this.square` is what `derive` just produced, before
      // any rotation — the range belongs to the square whether or not the
      // picture is a band cut out of it.
      const dense = this.square ?? { ...toDense(data), values: data.values }
      this.gaugeBlock = { spanBp, cellBp, dense }
      // Off the diagonal, a wider block is the line's range from now on too: the
      // reader pulled back past the one kept, and coming back puts this one back
      // ({@link followOffDiagonal}).
      if (this.measuredOff) this.keptOnLine = this.gaugeBlock
      this.gaugeShown = own ?? null
      return this.gaugeShown
    }
    // Narrower: the range stays the wider block's. Handed over the first time
    // and then left alone, because passing a gauge invalidates the memo on it
    // (`render/heatmap.ts`) and re-measuring is the most expensive thing that
    // class does — which would put the whole cost of this feature back on every
    // step of a zoom, for a number that by construction did not move.
    if (this.gaugeShown === held.dense) return undefined
    this.gaugeShown = held.dense
    return held.dense
  }

  /**
   * **Back to auto** (§7.1): the colour range measured on the cells in view,
   * and kept from here on as a refine keeps any range — until the reader asks
   * again, or pulls back past the block it was measured on.
   *
   * The automatic range is otherwise a property of the block that was read and
   * is kept across a refine, so a zoom changes the sharpness and not the
   * brightness. That makes it a range for wherever the reader was when it was
   * measured, and asking for auto is asking for one for where they are now.
   *
   * Cut from the square the range is measured on (`derive`'s, before any
   * turn), so a turned map is measured on the square cells its band shows
   * rather than on the band, which would halve a diverging field's range.
   */
  private measureInView(): void {
    const data = this.data
    if (data === null) return
    const square = this.square ?? toDense(data)
    const window = this.heatmap.cellWindow()
    // A turned map's columns are half-bins of the rotation and its rows are
    // separations, so its window on the square is its columns' cells, both ways.
    const per = this.turned === null ? 1 : BIN_FRACTION
    const cols: Extent = cellsIn(window.cols, per, square.ncols)
    const rows: Extent = this.turned === null ? cellsIn(window.rows, 1, square.nrows) : cols
    if (rows[1] <= rows[0] || cols[1] <= cols[0]) return
    const seen = subBlock(square, rows, cols)
    this.heatmap.setGauge(seen)
    const cellBp = Math.max(1, this.options.binsize)
    this.gaugeBlock = { spanBp: Math.max(data.nrows, data.ncols) * cellBp, cellBp, dense: seen }
    this.gaugeShown = seen
  }

  /**
   * Follow the view off the diagonal, once it has stood still for
   * {@link OFF_DIAGONAL_SETTLE_MS} — from every frame that moves the window and
   * every block that lands (§7.1).
   */
  private settleOffDiagonal(): void {
    if (this.offDiagonalTimer !== null) clearTimeout(this.offDiagonalTimer)
    this.offDiagonalTimer = setTimeout(() => {
      this.offDiagonalTimer = null
      this.followOffDiagonal()
    }, OFF_DIAGONAL_SETTLE_MS)
  }

  /**
   * **An automatic range follows a view off the diagonal** (§7.1): measured on
   * the cells in view ({@link measureInView}) while the middle of the view is
   * off the line, and put back as it was on the line on the way back onto it.
   *
   * The range is otherwise kept across every pan and refine, and that is right
   * along the diagonal, where it was measured: a drag along the line meets the
   * same population of contacts it was measured on. Off it, it is not the same
   * population. Contacts fall by orders of magnitude with distance, so a range
   * measured round the line is a floor most of the field away from it is
   * under: dragged sideways off chr7 at 25 kb, ten megabases from the diagonal
   * drew white at K562's −3.3, though every block had been read — and a reader
   * looking at white after a drag concludes, reasonably, that nothing loaded.
   * Measured on the view, the same window draws its compartments.
   *
   * Back on the line, the range it had there is put back rather than measured
   * again: along the diagonal the colours hold still across pans and zooms
   * (§7.1), and an excursion off it is no reason for the diagonal to come back
   * a different colour. Measured on a view a zoom made after leaving, the same
   * stretch came back several times paler.
   *
   * Only an automatic range: a bound typed, here or in the key, is a decision,
   * and the panel never moves one. Not on a turned map, whose picture is a band
   * along the diagonal by construction, nor on a block the diagonal does not
   * cross, which a range measured for itself already describes.
   */
  private followOffDiagonal(): void {
    if (this.data === null || this.turned !== null) return
    if (this.manualVmin !== undefined || this.manualVmax !== undefined) return
    const through = this.heatmap.diagonalThroughView()
    if (through === null) return
    const off = !through
    if (!off && !this.measuredOff) return
    if (off) {
      if (!this.measuredOff) this.keptOnLine = this.gaugeBlock
      this.measuredOff = true
      this.measureInView()
    } else {
      this.measuredOff = false
      const kept = this.keptOnLine
      this.keptOnLine = null
      if (kept === null) this.measureInView()
      else {
        this.gaugeBlock = kept
        this.gaugeShown = kept.dense
        this.heatmap.setGauge(kept.dense)
      }
    }
    this.heatmap.setScale(this.scale())
    this.schedule()
  }

  /**
   * The stretch of genome an axis is showing, as its two edges, **to the base
   * pair**.
   *
   * Two loci rather than a span, because a whole-genome axis crosses sequences
   * and the far edge is not in the same one as the near edge. `null` for an axis
   * with no locus at all — a turned map's rows, an axis of whole contigs — which
   * is a fact about the picture rather than an error.
   *
   * What {@link regrid} carries a window across a change of grid by. It used to
   * be rounded out to the outgoing block's whole cells, so the window grew by up
   * to a cell at each edge on every refine — a coarse cell, at the moment a
   * coarse block is replaced — and the ladder then found a block read for
   * exactly the framed window no longer covering the view it was put on, and
   * took a coarser one back (`ui/refine.ts`). Clipped to the block.
   */
  private shownEdges(
    axis: LocusAxis | null,
    scale: Scale,
  ): { from: { contig: string; bp: number }; to: { contig: string; bp: number } } | null {
    if (axis === null) return null
    const [d0, d1] = scale.domain
    const windows = axis.windows([Math.max(0, d0), Math.min(axis.unitEnd, d1)])
    if (windows.length === 0) return null
    const first = windows[0]
    const last = windows[windows.length - 1]
    return {
      from: { contig: first.contig, bp: first.start },
      to: { contig: last.contig, bp: last.end },
    }
  }

  /**
   * The rulers a block wants, per axis.
   *
   * Split out of {@link setData} for {@link regrid}, which installs a block on a
   * different grid and has to write both of these against the incoming one. Two
   * copies of this would be two answers to "how many base pairs is a cell", and
   * the one that is wrong is invisible: a ruler is only ever read against the
   * picture it is drawn on.
   */
  private axisCoordsOf(data: MatrixResult, turned: RotatedBlock | null): AxisCoordSet {
    return {
      // Under a turn the column ruler is a genomic one at half the bin size,
      // and the row ruler is a *distance* rather than a position: a turned map's
      // vertical axis answers "how far apart", so labelling it with coordinates
      // would name places that are not there. See {@link separationCoords}.
      rows: turned === null
        ? axisCoordsFor(data.rowGroups, data.rowExtent, data.level, this.options.binsize)
        : separationCoords(turned, this.options.binsize),
      cols: axisCoordsFor(
        data.colGroups,
        data.colExtent,
        data.level,
        this.options.binsize,
        turned === null ? 1 : BIN_FRACTION,
      ),
    }
  }

  /**
   * The per-sequence rulers for the same two axes, where the axis has no single
   * one.
   *
   * A whole genome, a selection of chromosomes, a `contig × contig` block: the
   * axis is several sequences and {@link axisCoordsFor} refuses it, correctly,
   * because no one line describes it. But the reader looking at it is asking
   * the question they ask of a single chromosome — *where in this one am I* —
   * and until now the answer on those views was the contig names and nothing
   * else. One ruler per sequence answers it, each measured from that sequence's
   * own first base, with the boundaries the axis already draws saying where one
   * stops and the next begins.
   *
   * Empty wherever the single ruler already covers the axis, so the two never
   * both draw, and empty under a turn on both axes: the column axis there is one
   * sequence by {@link isTurnable}'s gate, and the row axis is a distance.
   */
  private axisSpansOf(data: MatrixResult, turned: RotatedBlock | null): AxisSpanSet {
    if (turned !== null) return { rows: [], cols: [] }
    return {
      rows: axisSpansFor(data.rowGroups, data.rowExtent, data.level, this.options.binsize),
      cols: axisSpansFor(data.colGroups, data.colExtent, data.level, this.options.binsize),
    }
  }

  /**
   * The annotations' view of the same two axes.
   *
   * Rebuilt per block rather than patched, so a stale mapping can never be drawn
   * over fresh data — the same rule `setAxisCoords` follows by being cleared in
   * `setMatrix`. Built for *every* block, and not only where there are
   * annotations to draw against it: the lanes were the first reader of §8.4's one
   * coordinate model and the line under the map is the second, and a file with no
   * tracks on it still knows what window it is showing.
   *
   * It is also what a {@link regrid} converts the reader's window through. A
   * window held in base pairs is the only form that survives a change of bin
   * size, and this is the object that turns base pairs back into cells.
   *
   * Two pairs come back, and they are the same object on a square map. The
   * *drawn* pair is the picture's, and under a turn it says out loud that there
   * is no row axis; the *square* pair is the block's, and it is what a pointer is
   * resolved through however the picture is arranged ({@link squareAxes}).
   */
  /**
   * The same two axes as **cells of the file's own tables** (§8.12).
   *
   * Everything a metadata lane needs about a block, and nothing about base
   * pairs: which runs the axis is made of, how many cells it has, which bin it
   * opens at and how many bins one cell holds. All four come off the result the
   * reader already sends, so this is a re-labelling of `MatrixResult` rather
   * than a second read of anything.
   *
   * A **turned** block gets `null` on rows, exactly as the loci do and for a
   * closely related reason: up the side of a turned map is distance from the
   * diagonal, which is not a unit of any table. The columns keep their cells,
   * so a metadata lane survives the turn along the bottom with every track.
   */
  private metaAxesOf(data: MatrixResult, turned: RotatedBlock | null): MetaAxes {
    const binsPerCell = data.binsPerCell ?? 1
    const cols: MetaBlock = {
      level: data.level,
      runs: data.colGroups,
      cells: data.ncols,
      blockStart: data.colExtent[0],
      binsPerCell,
      // A turned map is drawn on the half-bin lattice the rotation produced
      // (`render/rotate.ts`), so the cells of the *block* — which is what the
      // tables are indexed by — are two drawn columns each, counted from the
      // rotation's own origin rather than from the block's. Both facts live in
      // this pair of numbers so that nothing downstream has to know a turn can
      // happen: the same two lanes are drawn by the same two painters.
      ...(turned === null
        ? {}
        : {
            scale: {
              origin: (data.colExtent[0] - turned.originBin) / BIN_FRACTION,
              per: binsPerCell / BIN_FRACTION,
            },
          }),
    }
    if (turned !== null) return { rows: null, cols }
    return {
      rows: {
        level: data.level,
        runs: data.rowGroups,
        cells: data.nrows,
        blockStart: data.rowExtent[0],
        binsPerCell,
      },
      cols,
    }
  }

  private locusAxesOf(
    data: MatrixResult,
    turned: RotatedBlock | null,
  ): { drawn: OverlayAxes; square: OverlayAxes; own: OverlayAxes } {
    const context = this.options.annotations
    const shared = {
      level: data.level,
      binsize: this.options.binsize,
      contigLength: context?.contigLength ?? ((): number | undefined => undefined),
    }
    // Through the edit, where the map is drawn through one: the reader's runs
    // are edited sequences, and the lanes are drawn in the file's (§27.7).
    const edited = context?.edited?.() ?? null
    const ownSquare: OverlayAxes = {
      rows: locusAxisFrom({ ...shared, runs: data.rowGroups, blockStart: data.rowExtent[0] }),
      cols: locusAxisFrom({ ...shared, runs: data.colGroups, blockStart: data.colExtent[0] }),
    }
    const square: OverlayAxes =
      edited === null
        ? ownSquare
        : { rows: axisThroughEdit(ownSquare.rows, edited), cols: axisThroughEdit(ownSquare.cols, edited) }
    // A turned block has one genomic axis and one that is not: x is position,
    // measured in the half-bin columns the rotation produced, and y is distance
    // from the diagonal, which is not a place and has no locus. `null` on rows
    // is exactly right for the lanes — a stack drawn against a genomic axis has
    // nothing to draw itself against up the side, which is why a turn moves
    // every track to the bottom.
    if (turned === null) return { drawn: square, square, own: ownSquare }
    const ownCols = this.turnedLocus(turned, data)
    const turn = {
      maxSeparation: turned.maxSeparation,
      direction: turned.direction,
      binsize: this.options.binsize,
      nrows: turned.nrows,
      ...(turned.fold === undefined ? {} : { fold: turned.fold }),
    }
    return {
      own: { rows: null, cols: ownCols, turn },
      drawn: {
        rows: null,
        cols: axisThroughEdit(ownCols, edited),
        // What an overlay is placed by once there is no row axis to ask: a
        // mark names one locus or two, and the turn is a function of those
        // two (`render/overlays.ts`).
        turn,
      },
      square,
    }
  }

  /** Show or hide the "loading" veil; the canvas keeps its last picture. */
  /**
   * The bin size of the grid actually on screen, when the read decided it.
   *
   * A view builds its panel before it knows how coarse the block will come
   * back — a genome's contig count is not known until the range resolves — so
   * the resolution is set from the result rather than guessed at construction.
   * Every coordinate the panel computes is `binsize` times a cell offset, so
   * this must be called *before* {@link setData} or the first frame is drawn
   * against the previous grid.
   */
  setResolution(binsize: number): void {
    if (binsize > 0) this.options.binsize = binsize
  }

  /**
   * Rename the file an exported figure says it is a picture of.
   *
   * For the one thing that can change it without the panel being rebuilt: a
   * companion moving to another rung of its collection (§16.2) is still the same
   * panel drawing the same place, and the only part of its name that moved is
   * the `::1000` on the end. Written in place, as {@link setResolution} writes
   * the bin size beside it, and for the same reason — the caption is read at
   * draw time, so a stale one is only ever discovered in a figure somebody has
   * already sent.
   */
  setCaptionFile(file: string): void {
    if (this.options.caption === undefined) this.options.caption = { file }
    else this.options.caption = { ...this.options.caption, file }
  }

  /**
   * Rename the maps this panel is drawing.
   *
   * A rename changes every place a map is *named* and nothing about what is in
   * the picture, so it must not go through {@link setData} or {@link rederive}:
   * the first re-reads the block and the second re-derives it, and on a gated
   * whole-genome map (§7.3) rebuilding the view puts a full pixel scan back
   * behind its button — the reader types a name and their map disappears.
   *
   * Written in place, as {@link setResolution} and {@link setCaptionFile} write
   * the two facts beside it, and for the same reason: the readout, the derived
   * label and the colour key all read the name at the moment they are drawn, so
   * the only things that have to be *pushed* are the two that are painted once
   * — the heading and the names on a mirrored pair's two bands.
   *
   * `second` is absent on a map with one file behind it, which is every map but
   * one. The **heading** is not touched here, and that is not an oversight: on
   * this session's own panel it names the *region*, and only a deck companion's
   * heading is the file's name — {@link retitle} is that panel's own door.
   */
  setMapLabels(own: string, second?: string): void {
    if (own !== '') this.setCaptionFile(own)
    const compare = this.options.compare
    if (compare !== undefined && second !== undefined) {
      this.options.compare = { ...compare, labels: [own, second] }
    }
    this.heatmap.setTurnLabels(this.bandLabels(this.turned))
    // The key's title carries the comparison — `rep1 / rep2` under a ratio — and
    // is only rewritten when the colour scale moves. Forgetting what was painted
    // is what makes the next frame write it again.
    this.painted = null
  }


  /**
   * Rewrite the heading, for a panel whose heading is the map's name.
   *
   * A deck companion is the only one: everywhere else the heading names the
   * region, the genome, or the pair of them, and is a fact about the *view*
   * rather than about the file. Kept apart from {@link setMapLabels} for that
   * reason, and it moves `exportName` with it because a figure saved out of a
   * companion is named after the map it is of.
   */
  retitle(title: string): void {
    if (title === '') return
    this.lastTitle = title
    this.exportName = title
    this.titleNode.textContent = title
  }

  /**
   * Say, under the *Map* card's title, which map of a deck the card sets
   * (§16.5), or put the line away with `null`.
   *
   * Told by the deck, which owns the star: `starred` names this map, the
   * starred one, and `every` says nothing is starred and the card is setting
   * every map at once — the one state in which a change here reaches beyond
   * the picture the card was built for.
   */
  setCardFor(target: { kind: 'starred'; name: string } | { kind: 'every'; maps: number } | null): void {
    this.cardFor.classList.toggle('hidden', target === null)
    if (target === null) {
      this.cardFor.replaceChildren()
      return
    }
    const starred = target.kind === 'starred'
    this.cardFor.classList.toggle('is-every', !starred)
    this.cardFor.replaceChildren(
      icon('star', { size: 12, class: starred ? 'map-card-star is-on' : 'map-card-star' }),
      el('span', { text: starred ? target.name : `every map — all ${target.maps}` }),
    )
    this.cardFor.title = starred
      ? `This card sets ${target.name}, the starred map. Star another map to set that one instead.`
      : 'No map is starred, so a change here is made to every map of the deck. Star one to set it alone.'
  }

  /**
   * Turn the block that was read into the block that is drawn.
   *
   * Split out of {@link setData} because it has two callers with opposite needs:
   * a new block refits the view, and a *recomputed* one must not — see
   * {@link rederive}. Everything about the picture except its geometry is
   * decided here.
   */
  private derive(
    data: MatrixResult,
    second: MatrixResult | undefined,
    /**
     * How deep to cut the band, when the caller needs the shape it already has.
     *
     * The band on screen need not be as shallow as the box wants — it is re-cut
     * only when it is too *shallow* (see {@link syncTurnDepth}), so zooming in
     * leaves a deeper one standing. A **derivation** is different numbers in the
     * same grid and is swapped in as one, so a caller on that path has to ask
     * for the grid that is there rather than for the one the box would cut now.
     * Absent, the depth is the box's, which is right for a block being read.
     */
    depth?: number,
    /**
     * How many of this block's cells one cell of the zoom on screen holds, for a
     * block that lands under a zoom made for another grid ({@link regrid}):
     * what the box's rows are scaled by before the band is cut. `1` otherwise.
     */
    cellsPerRow = 1,
  ): {
    dense: DenseMatrix
    /**
     * The square block the band was cut out of, or `undefined` where the picture
     * *is* the whole read.
     *
     * What the colour range is measured from (`render/heatmap.ts`'s
     * {@link HeatmapView.autoRange}). A band holds the near-diagonal separations
     * and drops the rest, so a range measured on it is a range measured on a
     * crop — and on a diverging field the dropped separations are exactly where
     * the extremes live, which halved the scale the moment the map was turned.
     */
    gauge?: DenseMatrix
    presentationMoved: boolean
    /** Whether the lower reading's scale was handed over or back, which the caller announces. */
    lowerMoved: boolean
    turned: RotatedBlock | null
  } {
    // `second` is the second *file* while there is a comparison to claim it, and
    // the lower reading's own read of this one where there is not (§5.10).
    const compared = this.options.compare !== undefined
    // Each file's values first, with any job they wait on started on the way
    // (`ui/MapDerivation.ts`). What follows puts them together and turns them.
    const { mine, theirs, aligned } = this.derivation.derive(data, compared ? second : undefined)
    this.derived = mine

    const op = this.options.compare?.op ?? 'split'
    this.second = aligned === undefined ? null : { data: aligned }

    // The lower triangle in a reading of its own: the same block, or the read
    // its score asked for, derived by its own recipe — and on a scale of its own,
    // which is the renderer's to apply ({@link installLower}).
    const lowerSource = compared ? undefined : second
    let lowerValues: Float32Array | null = null
    let lowerMoved = false
    // A predicted map takes the triangle over (§34.14): it is the more
    // specific request, and there is one triangle. Its values are already the
    // quantity an O/E reading computes, so they are *not* put through the
    // lower reading's derivation — deriving an O/E of an O/E would be a ratio
    // of a ratio, and the scale beneath it would be of nothing nameable.
    const wantsPredicted = !compared && this.options.lower?.predicted?.on === true
    const predicted = wantsPredicted ? (this.options.predictedSquare?.(data) ?? null) : null
    if (predicted !== null) {
      lowerValues = predicted.values
      lowerMoved = this.lowerReading.adoptPredicted(data, predicted.values)
      // **And what it covers goes under the key** (§34.14). `contactNote` has
      // always said how far the model reaches; nothing read it, so a reader
      // looking at thirty megabases — where a 504 kb reach is two cells of a
      // hundred and forty-six — saw a triangle that looked exactly like the
      // one above it and was told nothing at all.
      this.predictedNote = predicted.note ?? null
    } else if (!compared && this.lowerReading.inForce(lowerSource)) {
      const block = this.lowerReading.operand(data, lowerSource)
      if (block === data || alignable(data, block)) {
        lowerMoved = this.lowerReading.derive(block)
        lowerValues = this.lowerReading.derived?.values ?? null
      }
    }
    if (predicted === null) this.predictedNote = null
    if (lowerValues === null) this.lowerReading.clear()
    this.lowerBlock =
      lowerValues !== null && lowerSource !== undefined && this.options.lower?.read != null ? lowerSource : null

    // Two aligned blocks with two axes each — under the split the merged values
    // are the first file's above the diagonal and the second's below, and
    // everything else about the block (its extents, its runs, its level) is
    // unchanged, because the two files agree on all of it. That agreement is
    // what the compare gate checks before either read is made. Under a ratio or
    // a difference there are no longer two files in the square at all, but one
    // derived field over the whole of it.
    const merged =
      theirs === undefined
        ? undefined
        : combine(
            { ...data, values: mine.values },
            { ...aligned!, values: theirs.values },
            { op },
          )
    this.neutral = merged === undefined || op === 'split' ? mine.neutral : merged.neutral
    this.ratioOfTwo = merged !== undefined && op === 'ratio'
    const presentationMoved = this.syncDivergingScale()
    // Under a lower reading, the upper's values on and above the diagonal and
    // the lower's below it — the split's merge (`render/compare.ts`), of two
    // readings rather than two files.
    const lowerMerged =
      lowerValues === null
        ? null
        : blendAcrossDiagonal({ ...data, values: mine.values }, { ...data, values: lowerValues }).values
    const dense: DenseMatrix =
      lowerMerged !== null
        ? { ...toDense(data), values: lowerMerged }
        : merged === undefined
          ? { ...toDense(data), values: mine.values }
          : { ...toDense(data), values: merged.values }
    // Turned last, over whatever the arithmetic produced: the rotation is a
    // change of *geometry* and everything above it is a change of value, so a
    // turned O/E map and a turned ratio cost this one extra pass and no special
    // case anywhere. Reported rather than assumed — whether a block has a
    // diagonal to measure from is a fact about the block.
    const canTurn = isTurnable(data)
    this.options.turn?.onAvailable?.(canTurn)
    this.turnPossible = canTurn
    let out = dense
    // **Two files under a split get two bands.** The square is the first file
    // above the matrix diagonal and the second below it, and turning it keeps
    // only the upper triangle — so the second file, which is the whole reason
    // the picture is split, disappeared the moment the reader turned it.
    // Mirrored, the pair meets at one shared genomic axis and is read against
    // itself at every position (`render/rotate.ts`'s `mirror`).
    //
    // The split alone, and that is not an omission: a ratio or a difference is
    // one derived field over the whole square, so its two triangles are the
    // same numbers twice and the mirror would draw the picture under its own
    // reflection.
    //
    // Two readings are two bands as well, and each band is read from its own
    // square: the second band's diagonal row is the lower reading's, which a
    // merge of the two would have given to the upper.
    const mirror = (merged !== undefined && op === 'split') || lowerValues !== null
    const turned =
      canTurn && this.options.turn?.on === true
        ? rotateBlock(
            { ...data, values: lowerValues === null ? dense.values : mine.values },
            {
              maxSeparation: depth ?? this.turnDepth(data, mirror, cellsPerRow),
              ...(this.options.turn.direction === undefined
                ? {}
                : { direction: this.options.turn.direction }),
              ...(mirror ? { mirror: true } : {}),
              ...(lowerValues === null ? {} : { below: lowerValues }),
            },
          )
        : null
    if (turned !== null) out = turnedDense(turned)
    // The recentre control asks a weaker question than the turn: not "are the
    // two axes the same stretch" but "do they meet at all", since a view can be
    // put back on a diagonal that only crosses a corner of the block. Off under
    // a turn, where the picture already is the diagonal.
    this.paintDiagonal(
      turned === null &&
        Math.max(data.rowExtent[0], data.colExtent[0]) <
          Math.min(data.rowExtent[1], data.colExtent[1]),
      turned === null && this.reachesDiagonal(data),
    )
    // Greyed rather than hidden: a reader looking at a whole metagenome should
    // be able to see that the control exists and find out what it wants of them.
    // Live off the diagonal where the press can read the square it turns on.
    this.paintTurnOffer()
    this.paintReframeHint(turned !== null)
    // The **square** block's values, even under a turn, because the one reader
    // of this indexes it by square row and column ({@link derivedReading}). It
    // used to be `out`, which on a turned map is a band of a different shape
    // read with the square's stride: the ratio in the tooltip was a real number
    // from a real cell, and not the cell under the pointer.
    this.drawn = dense.values
    // …and kept, so a re-cut of the band costs one rotation rather than the
    // whole derivation again. See {@link syncTurnDepth}. Under a lower reading
    // it is the **upper's own** square, whole: the band above the fold is cut
    // from it, and the upper's colour range is measured on it, so a second
    // reading put beside the first does not move the first's colours.
    this.square = lowerValues === null ? dense : { ...toDense(data), values: mine.values }
    this.lowerSquare = lowerValues === null ? null : { ...toDense(data), values: lowerValues }
    // The strip is the only place the numbers beside it are named, and a ratio
    // drawn under a caption reading `count` is worse than one with no caption.
    // `count` where nothing was derived, rather than `deriveBlock`'s own word
    // for the identity: the strip has said `count` since before any of this
    // existed and the commonest picture in the app should not have its legend
    // reworded by a feature it is not using.
    //
    // Said once: {@link keyWords} leaves out of this whatever the picker's word
    // in front of it has already said — `expected`, which names the baseline in
    // both places, and `ICE`, the first step of `ICE · O/E`. A comparison keeps
    // its label, because there the picker's word is suppressed instead and this
    // is all the key has.
    this.units = this.derivedLabel() ?? this.derived?.quantity ?? 'counts'
    const gauge = lowerValues !== null ? this.square : turned === null ? undefined : dense
    return { dense: out, ...(gauge === undefined ? {} : { gauge }), presentationMoved, lowerMoved, turned }
  }

  /**
   * What to write in each band of a mirrored pair, or `null` for one band.
   *
   * The two files' own names, which are what the compare card and the readout
   * already call them — so the picture names them the same way rather than
   * inventing a second vocabulary for the same two things.
   */
  private bandLabels(turned: RotatedBlock | null): [string, string] | null {
    if (turned === null || turned.fold === undefined) return null
    // Two readings of one file are named by what each is (§5.10).
    if (this.lowerSquare !== null) return [this.keyWords(), this.lowerReading.keyWords()]
    const labels = this.options.compare?.labels
    return labels === undefined ? null : [labels[0], labels[1]]
  }

  /**
   * The cell of the *square* block a pointer is over.
   *
   * The identity on a square map, and the rotation's inverse on a turned one.
   * Returned rather than branched on at every use, so the readout below has one
   * coordinate system rather than two — which is the same reason §8.4 gives for
   * the heatmap and the lanes sharing one.
   */
  private squareCell(cell: Cell): Cell {
    const turned = this.turned
    if (turned === null || this.data === null) return cell
    const found = cellAt(turned, cell.row, cell.col)
    if (found === null) return cell
    return { ...cell, row: found.row, col: found.col }
  }

  /**
   * The genomic axis under a turned block, or `null` where it cannot be built.
   *
   * One segment, because {@link isTurnable} refused anything wider than one
   * sequence. The length comes from the annotation context where there is one
   * and from the block otherwise, which is the same fallback `locusAxisFrom`
   * makes for a run whose contig it cannot measure.
   */
  private turnedLocus(turned: RotatedBlock, data: MatrixResult): LocusAxis | null {
    const run = data.rowGroups[0]
    const label = run?.label ?? ''
    const firstBin = run?.unitStart ?? data.rowExtent[0]
    const known = this.options.annotations?.contigLength(label)
    const length = known ?? (data.nrows + (data.rowExtent[0] - firstBin)) * this.options.binsize
    // The runs go through where there is more than one, which is a block read
    // round a circle and nothing else (§8.15): the axis is then the sequence
    // twice, and each stretch has to say which lap it is on.
    return turnedAxis(
      turned,
      { label, firstBin, length },
      this.options.binsize,
      data.rowGroups.length > 1 ? data.rowGroups : [],
    )
  }

  /**
   * How far from the diagonal the turned band reaches, in **bins**.
   *
   * A function of the box and the zoom rather than a number the reader sets, and
   * that is the whole of §17.2's "the box keeps its shape and the distance
   * follows the zoom": the picture is cut to fill the rectangle it is drawn in,
   * so the deepest contact on screen is however many bins of separation fit in
   * that many pixels at this many pixels per cell. Zoom in and the band shows
   * less distance; the rectangle does not move.
   *
   * The rule for turning rows into a separation is `render/rotate.ts`'s, because
   * it is about the geometry rather than about this panel, and so is the clamp:
   * a band cannot be deeper than the block has cells to fill.
   */
  private turnDepth(data: MatrixResult, mirror = false, cellsPerRow = 1): number {
    // A deck's distance, where a deck has set one. Every panel of a deck cuts
    // the *same* band or the pictures are not comparable, and the box is the one
    // input that cannot deliver that: the cells of a grid are laid out over
    // several frames, so two panels asking their own boxes at their own moments
    // get two answers, and neither is wrong. See {@link setTurnReach}.
    //
    // Per **band**, not per picture, which is why the deck's number needs no
    // halving: what it promises is that every panel reaches the same distance
    // from the diagonal, and a mirrored panel reaches it on both sides.
    const asked = this.deckReach
    if (asked !== null) return turnDepthFor(data, rowsForReach(asked, this.options.binsize) - 1)
    // The box is one box whether it holds one band or two, so a mirrored pair
    // gets half of it each. Without this the two bands are cut for the whole
    // height, drawn to twice it, and the picture leaves its own rectangle —
    // taking the tracks under it with it.
    const scale = Number.isFinite(cellsPerRow) && cellsPerRow > 0 ? cellsPerRow : 1
    const rows = Math.ceil(this.plotRows() * scale)
    return turnDepthFor(data, separationForRows(mirror ? Math.floor(rows / 2) : rows) - 1)
  }

  /**
   * How far this band reaches from the diagonal, in base pairs, or `null` for a
   * map that is not turned.
   *
   * Base pairs, and the same expression the deck's lock compares
   * (`panels/PanelDeck.ts`'s `lockNote`), so a deck that hands this number to
   * every panel makes that comparison pass by construction rather than by
   * hoping two boxes were measured on the same frame. A row of a turned map is
   * half a bin of *height* and a whole bin of *separation* — hence the two —
   * which is `render/rotate.ts`'s lattice seen from here.
   */
  turnReach(): number | null {
    const turned = this.turned
    if (turned === null) return null
    // The **band**, not the picture: a mirrored pair is two bands of this depth
    // meeting at a shared axis, and the distance a deck locks on is how far
    // either of them reaches from the diagonal.
    return reachForRows(turned.maxSeparation + 1, this.options.binsize)
  }

  /**
   * Cut this band to reach `bp` from the diagonal, whatever the box wants.
   *
   * The deck making one distance out of N pictures, and the reason it has to be
   * *told* rather than derived: {@link turnDepth} asks the panel's own box how
   * many rows fit, and a deck lays its cells out over several frames — a
   * companion that measured while the grid was still settling cut a band to a
   * height its cell had for one frame, and {@link syncTurnDepth} only ever
   * grows a band, so nothing brought the two back together. What the reader saw
   * was two bands of visibly different depths, the deck's own lock refusing to
   * move them together, and a refusal blaming the files' resolutions for what
   * was a layout race — cured, mysteriously, by turning the deck off and on,
   * which re-cuts both bands from boxes that have by then settled.
   *
   * `null` gives the panel its box back, which is what a map that has left a
   * deck should have.
   */
  setTurnReach(bp: number | null): void {
    const asked = bp === null || !Number.isFinite(bp) || bp <= 0 ? null : bp
    if (asked === this.deckReach) return
    this.deckReach = asked
    const data = this.data
    if (this.turned === null || this.square === null || data === null) return
    this.recutBand(
      asked === null
        ? this.turnDepth(data, this.turned.fold !== undefined)
        : turnDepthFor(data, rowsForReach(asked, this.options.binsize) - 1),
    )
  }


  /**
   * How many cells tall the plot is, at the zoom in force.
   *
   * Computed from the **box** rather than measured off the canvas, and that is
   * not a shortcut: the box is a CSS size this panel has just written, and the
   * canvas does not have it until the browser has laid out and the resize
   * observer has fired. Measured, the first frame of every turn would be cut for
   * the square map's height and corrected on the frame after — a band that
   * flashes deep and then settles.
   */
  private plotRows(): number {
    const zoom = this.heatmap.zoomLevel
    const margin = this.heatmap.margin
    const height = Math.max(1, this.box.turnBox().height - margin.top - margin.bottom)
    return zoom > 0 ? Math.ceil(height / zoom) : 1
  }

  /**
   * Re-cut the band when the zoom has changed how much of it fits the box.
   *
   * Run once per frame, before the draw, because the two things it depends on —
   * the zoom and the plot's height — are both settled by then and neither
   * announces itself. Cheap when nothing moved, which is every frame of a pan:
   * the wanted depth is an integer function of the zoom, so it is equal to the
   * band's own on any frame the zoom did not change.
   *
   * A *reshape* rather than a re-read or a re-derive: the picture is of the same
   * place at the same zoom over the same stretch of genome, and only the number
   * of rows behind it has changed.
   */
  private syncTurnDepth(): void {
    const turned = this.turned
    const square = this.square
    const data = this.data
    if (turned === null || square === null || data === null) return
    const wanted = this.turnDepth(data, turned.fold !== undefined)
    // Only when the band is too **shallow** for the box. A band deeper than the
    // box needs is not a different picture: it stands on the box's floor either
    // way, and the rows past the top edge are clipped by the same rule that
    // clips the columns past either end. So zooming *in* — which asks for less
    // distance, over and over, at whatever rate the wheel reports — costs
    // nothing at all, where it used to re-cut and re-pool the whole band on
    // every notch.
    if (wanted <= turned.maxSeparation) return
    // And when it is too shallow, cut deeper than asked. A re-cut is a rotation
    // and a fresh pooling; zooming out is a *gesture* rather than a step, so
    // buying twice the distance the box wants right now is one of those instead
    // of the several the rest of the gesture would have asked for. Bounded by
    // the block, which is `turnDepthFor`'s clamp and the reason this cannot run
    // away: past the whole triangle there is nothing left to cut.
    //
    // Not over-cut under a deck's distance: there the depth is a number every
    // panel was given rather than an appetite this one has, and reaching twice
    // as far as it says is exactly the disagreement {@link setTurnReach} exists
    // to end.
    //
    // Nor on a **mirrored pair**, where the spare rows are not spare. One band
    // stands on the box's floor and the rows past the top edge are clipped by
    // the same rule that clips the columns; two bands stand on the fold between
    // them, so buying twice the depth pushes that fold — and the whole of the
    // first file with it — off the top of the picture.
    const cheap = this.deckReach === null && turned.fold === undefined
    this.recutBand(cheap ? turnDepthFor(data, wanted * 2) : wanted)
  }

  /**
   * Re-cut the band to `cut` bins of separation, and move everything measured
   * from it.
   *
   * A *reshape* rather than a re-read or a re-derive: the picture is of the same
   * place at the same zoom over the same stretch of genome, and only the number
   * of rows behind it has changed. Shared by the per-frame sync above and by the
   * deck's {@link setTurnReach}, which is what keeps a band cut one way from
   * being re-labelled the other.
   */
  private recutBand(cut: number): void {
    const turned = this.turned
    const square = this.square
    const data = this.data
    if (turned === null || square === null || data === null) return
    const next = rotateBlock(
      { ...data, values: square.values },
      {
        maxSeparation: cut,
        ...(turned.direction === 'up' ? {} : { direction: turned.direction }),
        // A re-cut is the same picture at another depth, so a mirrored pair
        // stays a mirrored pair: dropping the second band here would put the
        // second file away on the first zoom after it was drawn.
        ...(turned.fold === undefined ? {} : { mirror: true }),
        ...(this.lowerSquare === null ? {} : { below: this.lowerSquare.values }),
      },
    )
    // Nothing to gain from a band the block could not fill: `rotateBlock` clamps
    // to what it has cells for, so asking for more than the last cut when the
    // last cut was already the whole triangle produces the same array again.
    if (next.maxSeparation === turned.maxSeparation) return
    this.turned = next
    this.heatmap.reshape(turnedDense(next))
    this.installLower()
    // The depth is half of where the guides go, so it moves with the band.
    this.heatmap.setTurn({
      maxSeparation: next.maxSeparation,
      direction: next.direction,
      ...(next.fold === undefined ? {} : { fold: next.fold }),
    })
    // The ruler up the side is `maxSeparation`'s, so it has to be rewritten with
    // the band — a band re-cut under a ruler measured for the previous depth is
    // a picture labelled with somebody else's distances.
    this.heatmap.setAxisCoords({
      rows: separationCoords(next, this.options.binsize),
      cols: axisCoordsFor(
        data.colGroups,
        data.colExtent,
        data.level,
        this.options.binsize,
        BIN_FRACTION,
      ),
    })
    // The marks are placed by the pair of loci they name, and how far up the
    // band that puts one is a function of the depth (`render/overlays.ts`), so
    // this has to move with the ruler beside it.
    const turn = this.locusAxes.turn
    if (turn !== undefined && turn !== null) {
      turn.maxSeparation = next.maxSeparation
      // And where the band ends, which is how far a line's V reaches.
      turn.nrows = next.nrows
      if (next.fold === undefined) delete turn.fold
      else turn.fold = next.fold
    }
    this.lanes.setAxes(this.locusAxes)
  }

  /**
   * How many legends there are, and how much room they need.
   *
   * A function of {@link second} and {@link neutral}, so it has to run wherever
   * either moves — which is {@link setData} *and* {@link rederive}. Left in
   * `setData` alone, ticking O/E on a compared map kept a second strip on screen
   * labelled in the second file's counts, beside a square that had become one
   * derived field: the exact misreading the rule below exists to prevent, put
   * back by the path that recomputes without re-reading.
   */
  /**
   * Whether the second file's key is on screen.
   *
   * Only under the **split**, where the square really does hold two files'
   * counts, on one scale — which is what the second key, with the first's
   * numbers, says; a second file of another depth is brought to the first's by
   * drawing both to one total (§6.5), not by rescaling its colours. Under a
   * ratio or a difference there is one derived field over the whole square —
   * `neutral` is what says so — and a second key would be a second scale for
   * numbers that no longer exist.
   */
  private syncLegendSlots(): void {
    this.key2.el.classList.toggle('hidden', this.second === null || this.neutral !== null)
    this.keyLower.el.classList.toggle('hidden', this.lowerSquare === null)
  }

  /**
   * What the key says about a scale.
   *
   * The title is **composed**, because a cell has been through up to three
   * things and a reader needs all of them: what was read — the score picker's
   * own word, `count` or `balanced` or `ICE` or a column name — what was then
   * done to it (`O/E`, a ratio against a second file), and how it is drawn. A
   * legend reading `O/E (log2)` over a map whose O/E was measured on balanced
   * counts describes a different picture from the same words over raw ones.
   *
   * The **bounds are the reader's own**, in transformed units, formatted by the
   * same trimmer the clip boxes use — so the two can never print one bound two
   * ways, and a reader who typed `[-1, 1]` reads `-1` and `1` rather than the
   * `0.5` and `2` an inverse transform would have shown them.
   */
  /**
   * The glyph the second file's key is marked with — where it is on the picture.
   *
   * `◣` is the lower-left triangle of a split square, and it stops being true
   * the moment the map is turned into a mirrored pair: the second file is then
   * the band *below the shared axis*, which is what `▼` says. The mark is the
   * one part of the key that is about geometry rather than about numbers, so it
   * has to follow the geometry.
   */
  private secondMark(): string {
    return this.turned?.fold === undefined ? '◣' : '▼'
  }

  /**
   * What the cells hold, in one word: the score picker's, else `balanced` or
   * `count`. The key's title and the readout under the pointer say the same
   * word, because a tooltip reading `count 0.003` under a key reading
   * `Balanced` was two names for one number.
   */
  private scoreWord(): string {
    const scores = this.options.scores
    const choice = scores?.choices.find((entry) => entry.id === scores.current)
    const named = choice?.label ?? this.scoreLabel ?? ''
    if (named !== '') return named
    return this.options.balance === true ? 'balanced' : 'count'
  }

  /**
   * What the cells are, in the key's words and before its transform: the
   * score, what was derived from it and the despeckle, each once.
   */
  private keyWords(): string {
    // The picker's word where there is a picker; otherwise the one fact about
    // the read that is always known. A derived field that has taken over the
    // square — a ratio, a difference — names itself and nothing else, because
    // there is no longer one file's score in the cells to name.
    const base = this.comparisonLabel() !== null ? '' : this.scoreWord()
    return keyWords(base, this.units, this.derived?.smoothing ?? null)
  }

  /** What the predicted square covers of this view, for under the lower key (§34.14). */
  private predictedNote: string | null = null

  /** That note in the shape a key takes one, or nothing to add. */
  private predictedWords(): { note?: string } {
    return this.predictedNote === null ? {} : { note: this.predictedNote }
  }

  private keyFor(scale: ColorScale, prefix = this.lowerSquare === null ? '' : this.upperMark()): KeyContent {
    const title = keyTitle([this.keyWords()], scale.transform, prefix)
    return { ...keyContent(scale, title, (value) => trimNumber(value, 3)), ...this.keyNote() }
  }

  /**
   * The cell size, for the corner of the map.
   *
   * It is on the line above the map already, and it is here as well because the
   * two answer at different moments. The line is read once, when the view opens.
   * The key is read *while looking* — and now that a zoom changes the grid under
   * the reader, the number it changes to is the one thing about the picture that
   * cannot be seen by looking at it: two maps of the same locus at 3 kb and at
   * 200 bp are different figures, and nothing in the pixels says which is which.
   *
   * It goes into the exported key too, which is where it matters most: a figure
   * that carries its own resolution needs no caption to say it, and a methods
   * section quoting a number nobody can check against the panel is how the wrong
   * one gets published.
   *
   * Empty where there is nothing to say — a contig-level block whose cells are
   * one sequence each — because a key line that is sometimes blank is better
   * than one that pads itself with `1 sequence per cell`.
   */
  private keyNote(): { note?: string } {
    const data = this.data
    if (data === null) return {}
    const note = resolutionNote(this.baseBinsize, data)
    return note === '' ? {} : { note: note.replace(/^effective resolution: /, '') }
  }

  /**
   * Draw the keys into an export, where the screen draws DOM.
   *
   * Over the picture and inset from its frame, which is where they are on
   * screen — so an exported figure is the same picture at another resolution
   * rather than a rearrangement of it. Skipped where the key is hidden, so a
   * phone exports what a phone shows.
   */
  private renderKeys(
    ctx: CanvasRenderingContext2D,
    scale: number,
    origin: { x: number; y: number },
  ): void {
    if (this.narrow || !this.legendOn) return
    const painted = this.painted
    if (painted === null) return
    const palette = readCanvasPalette(this.canvas)
    const plot = this.heatmap.plotRect
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    const style = {
      font: KEY_FONT,
      textColor: readPageText(this.canvas),
      background: FIGURE_BACKGROUND,
      borderColor: palette.labelColor,
    }
    const right = origin.x + plot.x + plot.width - KEY_INSET
    const box = drawKey(ctx, right, origin.y + plot.y + KEY_INSET, this.keyFor(painted), style)
    if (this.second !== null && this.neutral === null) {
      drawKey(
        ctx,
        right,
        box.y + box.height + 4,
        this.keyFor(painted, this.secondMark()),
        style,
      )
    }
    const lowerPainted = this.lowerPainted
    if (this.lowerSquare !== null && lowerPainted !== null) {
      drawKey(
        ctx,
        right,
        box.y + box.height + 4,
        this.lowerReading.keyFor(lowerPainted, this.secondMark(), this.predictedWords()),
        style,
      )
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
  }

  /**
   * The colour scale this panel would be drawn on if nothing were derived.
   *
   * What a *new* panel should be seeded with, and not the same thing as the
   * scale on screen: a derivation borrows the transform, the colormap and the
   * clip while it is on ({@link syncDivergingScale}), so the live values may be
   * `log2` and a diverging ramp chosen for a ratio. Handing those to a panel
   * that is going to draw plain counts puts every empty cell — most of a sparse
   * Hi-C block — at `-Infinity` on a ramp whose middle then means nothing.
   *
   * The borrowed presentation is held for exactly this reason, so this is the
   * same answer the panel itself would give back when the derivation is
   * switched off.
   */
  baseScale(): { transform: Transform; colormap: string; vmin?: number; vmax?: number } {
    const base = this.divergingRestore ?? {
      transform: this.transform,
      colormap: this.colormap,
      vmin: this.manualVmin,
      vmax: this.manualVmax,
    }
    return {
      transform: base.transform,
      colormap: base.colormap,
      ...(base.vmin === undefined ? {} : { vmin: base.vmin }),
      ...(base.vmax === undefined ? {} : { vmax: base.vmax }),
    }
  }

  /**
   * The scale a derivation on this panel has taken over, or `null` where none
   * has: what a rebuild of the same map carries to its replacement
   * (`initial.restore`), so the give-back outlives this panel.
   */
  borrowedFrom(): BorrowedScale | null {
    const back = this.divergingRestore
    if (this.divergingApplied === null || back === null) return null
    return {
      transform: back.transform,
      colormap: back.colormap,
      ...(back.vmin === undefined ? {} : { vmin: back.vmin }),
      ...(back.vmax === undefined ? {} : { vmax: back.vmax }),
    }
  }

  /**
   * Record which derivation this panel is drawing, without recomputing.
   *
   * Separate from {@link rederive} because a panel that is *about* to be handed
   * a fresh block needs the setting in place before {@link setData} reads it,
   * and recomputing the outgoing block first would be a pass over cells that are
   * being replaced.
   *
   * @returns `true` when the setting was already what was asked for.
   */
  setDerive(derive: DerivePresentation | undefined): boolean {
    const held = this.options.derive
    const same =
      held?.normalise === derive?.normalise &&
      (held?.expected === true) === (derive?.expected === true) &&
      (held?.smooth ?? 0) === (derive?.smooth ?? 0) &&
      (held?.correlate === true) === (derive?.correlate === true) &&
      (held?.baseline === true) === (derive?.baseline === true) &&
      (held?.alongArms === true) === (derive?.alongArms === true) &&
      armsKey(armsInForce(held)) === armsKey(armsInForce(derive))
    this.options.derive = derive
    this.paintArms(derive?.arms)
    // The toggle holds no state of its own — the setting is the session's, and
    // it can move from the command palette or from a link as easily as from a
    // click — so it is repainted from whatever arrives, exactly as the turn's is.
    // The O/E light follows the correlation, which forces it on: a lit map with
    // an unlit toggle is the picture disagreeing with the control that made it.
    // And it goes out where the O/E is refused, for the same reason.
    this.paintExpected(this.expectedInForce())
    this.gateExpected()
    this.paintSmooth(derive?.smooth ?? '0')
    return same
  }

  /**
   * Take the session's circle as it now stands (§7.6), and draw accordingly.
   *
   * `undefined` is nothing said, on {@link setTurn}'s rule. A change is a swap
   * of what the body shows rather than a recomputation of the square: the block
   * in hand is what the circle is drawn from, and the square stays built behind
   * it, so turning the circle off again is immediate.
   */
  setCircle(circle: CirclePresentation | undefined): void {
    if (circle === undefined) return
    this.options.round = circle
    this.syncCircle()
  }

  /** The circle or the two lines, whichever is drawn now; `null` while the square is. */
  private roundView(): CircleView | LinesView | null {
    // Neither built — which is also every call made while the panel itself is
    // being built, before it has an element to ask.
    if (this.circleView === null && this.linesView === null) return null
    if (!this.el.classList.contains('is-circle')) return null
    return this.el.classList.contains('is-lines') ? this.linesView : this.circleView
  }

  /**
   * Draw the block round, as two lines or square, as the presentation and the
   * block say.
   *
   * Each picture is built the first time it is asked for, and from then on is
   * handed every block and every scale the square is, so none disagrees with
   * the others about what they show. Where the block cannot be drawn round — one
   * section, a rectangle — the square stays and the toggle says why; the two
   * lines, asked for, are drawn whatever the block, and say on the picture what
   * they need — a column, or a second line.
   */
  private syncCircle(): void {
    const presentation = this.options.round
    const data = this.data
    if (this.chordSelect !== null) this.chordSelect.value = String(chordLimit())
    if (this.tracksSelect !== null) this.tracksSelect.value = ringPlacement()
    // The cut the block offers that the reader asked for, else its own.
    const cuts = data === null ? [] : circleCuts(data)
    const cut = cuts.includes(presentation?.cut ?? 'genomes') ? (presentation?.cut ?? 'genomes') : (cuts[0] ?? 'genomes')
    this.sectionsRow?.classList.toggle('hidden', cuts.length < 2 || presentation?.onCut === undefined)
    if (this.sectionsSelect !== null) this.sectionsSelect.value = cut
    const lines = presentation?.lines
    if (this.splitSelect !== null && lines !== undefined) {
      paintSplitSelect(this.splitSelect, lines.choices, lines.split?.column ?? null)
    }
    const linesAsked = lines?.on === true && lines.refusal === undefined
    const asked = !linesAsked && presentation?.on === true && presentation.refusal === undefined
    const drawable = data !== null && circleUnitsOf(data, {}, 1, cut) !== null
    const annotations = this.options.annotations
    const viewOptions = {
      store: this.laneStore,
      map: this.mapId,
      ...(annotations?.client === undefined ? {} : { client: annotations.client }),
      ...(annotations?.metadata === undefined ? {} : { metadata: annotations.metadata }),
      ...(annotations?.groups === undefined ? {} : { groups: annotations.groups }),
      presentation: () => this.options.round,
      keyTitle: () => this.circleKeyTitle(),
    }
    if (asked && drawable && this.circleView === null) {
      this.circleView = new CircleView(viewOptions)
      this.circleHost.appendChild(this.circleView.el)
    }
    if (linesAsked && data !== null && this.linesView === null) {
      this.linesView = new LinesView(viewOptions)
      this.circleHost.appendChild(this.linesView.el)
    }
    const scale = { transform: this.transform, colormap: this.colormap, limit: chordLimit() }
    const view = this.circleView
    if (view !== null && data !== null) {
      view.setBlock(data, Math.max(1, this.options.binsize), cut)
      view.setScale(scale)
    }
    const flat = this.linesView
    if (flat !== null && data !== null && lines !== undefined) {
      flat.setSplit(lines.split)
      flat.setBlock(data, Math.max(1, this.options.binsize), cut)
      flat.setScale(scale)
    }
    const round = asked && drawable && view !== null
    const laid = linesAsked && flat !== null
    const active = round || laid
    const was = this.el.classList.contains('is-circle')
    const wasLines = this.el.classList.contains('is-lines')
    this.el.classList.toggle('is-circle', active)
    this.el.classList.toggle('is-lines', laid)
    view?.el.classList.toggle('hidden', !round)
    flat?.el.classList.toggle('hidden', !laid)
    if (was !== active || wasLines !== laid) for (const watch of this.pictureWatchers) watch()
    for (const card of [this.controlsEl, this.plotEl]) {
      card.classList.toggle('is-circle', active)
      // …and the Tracks card, whose name column is the circle's alone.
      card.classList.toggle('is-lines', laid)
    }
    // The lower reading's tabs are the square's, and step aside with its rows.
    if (was !== active) this.paintMapTabs()
    // The window's height measured again from the picture now on screen: the
    // circle's host starts where the grid did, but has no stack beside it to
    // run on under it (`ui/furniture.ts`), and the body need not change size
    // for its observer to say so.
    if (was !== active) this.box.refit()
    this.paintCircle(presentation, data === null || drawable)
    if (round) view.schedule()
    if (laid) flat.schedule()
  }

  /**
   * Light the circle's toggle and the two lines', or grey each with its reason.
   *
   * Greyed where the session refuses this view outright — a pair, a window of
   * one sequence, and for the two lines one genome — and the circle where the
   * block in hand has fewer than two sections; lit where it is drawn.
   */
  private paintCircle(presentation: CirclePresentation | undefined, drawable: boolean): void {
    if (presentation === undefined) return
    const linesOn = presentation.lines?.on === true && presentation.lines.refusal === undefined
    const button = this.circleButton
    if (button !== null) {
      const refusal = presentation.refusal ?? (drawable ? null : CIRCLE_TOO_FEW)
      button.disabled = refusal !== null
      button.setAttribute('aria-pressed', String(presentation.on === true && refusal === null && !linesOn))
      button.title = refusal ?? CIRCLE_HINT
      button.setAttribute('aria-label', refusal ?? CIRCLE_HINT)
    }
    const lines = presentation.lines
    const linesButton = this.linesButton
    if (linesButton !== null && lines !== undefined) {
      const refusal = lines.refusal ?? null
      linesButton.disabled = refusal !== null
      linesButton.setAttribute('aria-pressed', String(linesOn))
      linesButton.title = refusal ?? LINES_HINT
      linesButton.setAttribute('aria-label', refusal ?? LINES_HINT)
    }
  }

  /**
   * The `sections` row: a block divided by genome — the whole metagenome read
   * by bin, the ticked genomes — drawn as its genomes or as its contigs grouped
   * under them (§7.6). The session's, as the toggle is: a link names the cut.
   * Hidden on every block that can only be cut one way.
   */
  private sectionsField(): HTMLElement {
    const select = el(
      'select',
      { class: 'select' },
      el('option', { value: 'genomes', text: 'genomes' }),
      el('option', { value: 'contigs', text: 'contigs' }),
    )
    select.addEventListener('change', () => {
      // Through `this.options`, for the toggle's reason.
      this.options.round?.onCut?.(select.value === 'contigs' ? 'contigs' : 'genomes')
    })
    this.sectionsSelect = select
    const row = field(
      'sections',
      select,
      'Cut the circle into its genomes, or into their contigs grouped under each genome.',
    )
    row.classList.add('hidden')
    this.sectionsRow = row
    this.circleOnly.push(row)
    return row
  }

  /**
   * The `chords` row: how many of the strongest pairs the circle draws.
   *
   * A preference kept in this browser (`ui/circlePrefs.ts`), so every circle
   * opens as thin as the reader last made one.
   */
  private chordsField(): HTMLElement {
    const select = el('select', { class: 'select' })
    for (const choice of CHORD_LIMITS) {
      select.appendChild(el('option', { value: String(choice.value), text: choice.label }))
    }
    select.value = String(chordLimit())
    select.addEventListener('change', () => setChordLimit(Number(select.value)))
    this.chordSelect = select
    const row = field(
      'chords',
      select,
      'Thin the circle to the pairs with the most contacts; the key says how many are drawn of how many there are.',
    )
    this.circleOnly.push(row)
    return row
  }

  /**
   * The `tracks` row: the rings inside the sections, between them and the
   * chords, or outside them, the sections the inner circle round the chords.
   * A preference kept in this browser (`ui/circlePrefs.ts`), as the chords'
   * density is.
   */
  private tracksField(): HTMLElement {
    const select = el(
      'select',
      { class: 'select' },
      el('option', { value: 'inside', text: 'inside' }),
      el('option', { value: 'outside', text: 'outside' }),
    )
    select.value = ringPlacement()
    select.addEventListener('change', () => setRingPlacement(select.value === 'outside' ? 'outside' : 'inside'))
    this.tracksSelect = select
    const row = field(
      'tracks',
      select,
      'Draw the tracks as rings inside the arcs, round the chords, or outside them, the arcs then the inner circle.',
    )
    this.circleOnly.push(row)
    this.roundOnly.push(row)
    return row
  }

  /**
   * The `split by` row (§7.6): the column of the Genomes table the two lines
   * split the genomes by — those that can, with their two values, and the rest
   * greyed with why not — and beside it the swap of which value is on top. The
   * session's, as the toggle is: a link names the column.
   */
  private splitField(): HTMLElement {
    const select = el('select', { class: 'select', attrs: { 'aria-label': 'Split the genomes by' } })
    select.addEventListener('change', () => {
      // Through `this.options`, for the toggle's reason.
      if (select.value !== '') this.options.round?.lines?.onColumn?.(select.value)
    })
    this.splitSelect = select
    const swap = iconButton(
      'arrow-up-down',
      'Swap the two lines: the other value on top',
      () => this.options.round?.lines?.onSwap?.(),
      { class: 'btn btn-icon', size: 15 },
    )
    // Not a `field()`, whose `<label>` would press the swap for a click on its
    // name; and the whole width of the card under its label, as the overlays
    // are, since a column is read by its name and its two values both.
    const row = el(
      'div',
      {
        class: 'field field-block',
        title: 'Split the genomes into two lines by a column of the Genomes table with two values; a genome with no value is left out.',
      },
      el('span', { class: 'field-label', text: 'split by' }),
      el('div', { class: 'split-row' }, select, swap),
    )
    this.circleOnly.push(row)
    this.linesOnly.push(row)
    return row
  }

  /**
   * The `order` row (§7.6): there once the reader has dragged a genome or a
   * contig somewhere else, with the one thing to do about it — put them all
   * back. Square or round, since the square is drawn in the same order. Not a
   * `field()`, whose `<label>` would press the button for a click on its name.
   */
  private orderField(): HTMLElement {
    const reset = button('file order', () => this.options.order?.reset?.(), {
      title: 'Put every genome and contig back where the file has them.',
    })
    // Said by whichever of the three ways to an order of the reader's is on: a
    // switch that is off is not a clause here (§29.2).
    const ways = [
      ...(devFeature('circle') ? ['they were dragged into on the circle'] : []),
      ...(devFeature('dendrogram') ? ['a tree draws them in'] : []),
      ...(devFeature('scaffolds') ? ['their scaffolds put them in'] : []),
    ]
    const row = el(
      'div',
      { class: 'field', title: `Genomes and contigs are drawn in the order ${ways.join(', or ')}.` },
      el('span', { class: 'field-label', text: 'order' }),
      reset,
    )
    this.orderRow = row
    this.paintOrder()
    return row
  }

  private paintOrder(): void {
    this.orderRow?.classList.toggle('hidden', this.options.order?.moved?.() !== true)
  }

  /**
   * The Tracks card's `name column` while the circle is drawn (§7.6): the 1D
   * browser's mark, key and word, lit from and writing to the circle's own
   * setting (`ui/circlePrefs.ts`) rather than the browser's `gutter`.
   */
  private columnToggle(): HTMLElement {
    const node = iconButton(
      PLOT_OPTION_ICONS.gutter,
      withKey(`${PLOT_OPTION_LABELS.gutter.label} — ${RING_COLUMN_HINT}`, PLOT_OPTION_KEYS.gutter),
      () => setRingColumn(!ringColumn()),
      { class: 'btn btn-icon btn-toggle circle-only round-only', size: 15 },
    )
    node.setAttribute('aria-pressed', String(ringColumn()))
    this.columnButton = node
    return node
  }

  /**
   * What the circle's key calls its numbers: the block's own values, which is
   * what a chord sums — the stored counts, or the balanced matrix where the map
   * reads one. A reading computed here from the block (an O/E, a correlation)
   * is the square's alone, so it never names the chords.
   */
  private circleKeyTitle(): string {
    const scores = this.options.scores
    const choice = scores?.choices.find((entry) => entry.id === scores.current)
    const derived = choice?.correlate === true || choice?.baseline === true || choice?.normalise != null
    const balanced = choice?.balance ?? this.options.balance === true
    // Another `/pixels` column is named by its own name; the stored counts and
    // the balanced matrix are contacts, as a chord's tooltip calls them.
    const column = choice !== undefined && !derived && choice.value !== undefined && choice.value !== DEFAULT_COUNT_COLUMN
    const words = column ? choice.label : balanced ? 'balanced contacts' : 'contacts'
    return keyTitle([words], this.transform)
  }

  /**
   * The circle's caption: the square's subject, and the facts a figure of a
   * circle needs to carry — how many sections of what, and of a zoomed view
   * how many are in it at what zoom, how many chords of how many pairs, and
   * the transform the chords are coloured through.
   */
  private circleCaption(now: Date): { title: string; detail: string } {
    const title = this.figureCaption(now).title
    const context = this.options.caption
    const parts: string[] = []
    if (context?.file !== undefined && context.file !== '') parts.push(context.file)
    const depth = context?.depth?.() ?? null
    if (depth !== null && depth.mode !== 'none') parts.push(depthPhrase(depth))
    const sample = context?.sample?.() ?? null
    if (sample !== null) parts.push(samplePhrase(sample))
    const round = this.roundView()
    const flat = round instanceof LinesView ? round : null
    const model = round?.circle ?? null
    // Ribbons between two lines, chords round a circle: the caption says which.
    const noun = flat === null ? 'chords' : 'ribbons'
    if (model !== null) {
      const sections = model.kind === 'genome' ? 'genomes' : 'contigs'
      const split = flat?.drawnSplit ?? null
      const lines = flat?.drawnLines ?? null
      if (split !== null && lines !== null) {
        // Which column split them, which value is on which line and how many
        // genomes each holds, and how many had no value and are not drawn.
        const count = (line: 0 | 1): number => model.units.filter((_, u) => lines.side[u] === line).length
        parts.push(
          `${split.column}: ${split.levels[0]} on top (${fmt.int(count(0))} ${sections}), ` +
            `${split.levels[1]} below (${fmt.int(count(1))})`,
        )
        if (lines.leftOut > 0) parts.push(`${fmt.int(lines.leftOut)} with no value left out`)
      } else {
        // A zoomed figure is a detail of the circle, and says how much of it.
        const view = round?.zoomInView() ?? null
        parts.push(
          view === null
            ? `${fmt.int(model.units.length)} ${sections}`
            : `${fmt.int(model.units.length)} ${sections}, ${fmt.int(view.sections)} in view at ×${
                view.zoom < 10 ? view.zoom.toFixed(1) : fmt.int(Math.round(view.zoom))
              }`,
        )
      }
      const drawn = round?.chordsDrawn() ?? 0
      parts.push(
        drawn >= model.pairs
          ? `${fmt.int(drawn)} ${noun}`
          : `the strongest ${fmt.int(drawn)} of ${fmt.int(model.pairs)} ${noun}`,
      )
    }
    if (this.options.balance === true) parts.push('balanced')
    parts.push(this.transform === 'none' ? 'linear' : this.transform)
    // The two ends of the ramp, as the key states them and as the square's
    // caption states its colours: with the key turned off they are the figure's
    // only statement of what the chords' colours mean.
    const range = round?.chordRange() ?? null
    if (range !== null) parts.push(`${noun} ${formatCount(range.lo)} to ${formatCount(range.hi)}`)
    parts.push(captionStamp(now))
    return { title, detail: parts.join(' · ') }
  }

  /**
   * Record which way this panel is turned, without redrawing.
   *
   * {@link setDerive}'s counterpart and its twin in every respect: a panel about
   * to be handed a fresh block needs the setting in place before
   * {@link setData} reads it, and turning the outgoing block first would rotate
   * cells that are being replaced.
   *
   * `undefined` is **nothing said**, not "square". The turn is a shared fact
   * about the deck and a panel is handed it by a thunk that can only fail to
   * produce one before the session has any state at all; reading that as a
   * request to unturn would flatten a companion for one frame on every mount.
   *
   * @returns `true` when the setting was already what was asked for.
   */
  setTurn(turn: TurnPresentation | undefined): boolean {
    if (turn === undefined) return true
    const same = (this.options.turn?.on === true) === (turn.on === true)
    this.options.turn = turn
    // The one piece of the control that is not rebuilt with the picture. It is
    // made once, in the constructor, so without this the button never lights up
    // — the map turns and the thing that turned it looks untouched.
    this.paintTurn(turn.on === true)
    return same
  }

  /**
   * A block in the reader's order (§7.6), the same block where nothing moves
   * or the panel was given no order. The last one is kept, so a re-run over the
   * same block in the same order costs no copy.
   */
  private ordered(read: MatrixResult): MatrixResult {
    const order = this.options.order
    if (order === undefined) return read
    const ranks = order.ranks()
    const memo = this.orderedMemo
    if (memo !== null && memo.from === read && memo.ranks === ranks) return memo.out
    const out = orderBlock(read, ranks, order.axes)
    this.orderedMemo = { from: read, ranks, out }
    return out
  }

  /**
   * The order moved: the block as read, drawn again in it. A new picture
   * rather than a swap, since its genomes are elsewhere — the readout, the
   * axes, the lanes and the circle all follow from the top.
   */
  private reorder(): void {
    const raw = this.raw
    if (raw === null) return
    this.setData(raw.data, this.lastTitle, raw.second)
  }

  /**
   * Recompute the picture from the block already in hand.
   *
   * What a change of derivation is: the same cells, in different units. Reading
   * them again would cost a worker round trip at best and, on a gated
   * whole-genome view (§7.3), would put a 26-million-pixel scan back behind its
   * button — so the panel is handed the new presentation and re-runs the
   * arithmetic over the block it is holding.
   *
   * The presentation is *replaced*, not merged, because a stale `derive` object
   * is exactly the bug this exists to avoid: the session builds a fresh one per
   * render and the panel's captured reference does not follow it. Written into
   * `options` in place, as {@link setResolution} writes the bin size — the
   * reference is fixed, the settings on it are not.
   */
  rederive(
    derive: DerivePresentation | undefined,
    compare?: ComparePresentation,
    turn?: TurnPresentation,
    /**
     * The lower reading (§5.10): `null` where it is not offered — a deck has
     * formed round this map, say — and `undefined` for nothing said, which is
     * what a companion of a deck is told.
     */
    lower?: LowerPresentation | null,
    /** The circle or the two lines (§7.6); `undefined` keeps what is drawn. */
    circle?: CirclePresentation,
  ): void {
    // The comparison first: the O/E and `arms` are painted from it.
    if (compare !== undefined) this.options.compare = compare
    // …and the circle, whatever else is unchanged: it is drawn from the
    // block as it stands and needs no derivation re-run to come or go.
    this.setCircle(circle)
    const turnMoved = !this.setTurn(turn)
    const lowerSame = lower === undefined || this.setLower(lower ?? undefined)
    const unchanged = this.setDerive(derive) && !turnMoved && lowerSame
    const data = this.data
    // Nothing to recompute, but the setting is recorded either way: the session
    // builds a fresh presentation object on every render and hands it over
    // whether or not a reader touched anything, and recomputing a 16 M-cell
    // block for an equal object would make every unrelated repaint expensive.
    if (data === null || (unchanged && compare === undefined)) return
    // A change of **operation** is a change of grid as surely as a change of
    // turn is: a turned split is two bands and a turned ratio is one, so the
    // values a swap would install are read with a stride they were not computed
    // for. Asked of the block on screen against what the settings now want,
    // rather than of the setting alone, because the same op means one band on a
    // map with a single file behind it.
    const bandsMoved = this.turned !== null && (this.turned.fold !== undefined) !== this.wantsBands()
    if (turnMoved || bandsMoved) {
      // A turn is a different *grid*, not different numbers in the same one, so
      // the cheap in-place swap cannot serve it: the block changes shape, its
      // axes change meaning, and the view has to be placed again on them — on
      // the stretch along the diagonal the reader was looking at, not on the
      // whole block ({@link alongDiagonal}). Re-run from the top, which is one
      // pass over a block already in memory and still costs no read.
      // From the block as read (§7.6): `setData` puts it in the reader's order,
      // and a block already in it would be moved a second time. Its second is
      // the second file's or the lower reading's own read (§5.10), as read.
      if (this.raw !== null) this.setData(this.raw.data, this.lastTitle, this.raw.second, { again: true })
      else this.setData(data, this.lastTitle, this.heldSecond(), { again: true })
      return
    }
    this.redraw()
  }

  /**
   * {@link rederive} for the lower reading alone (§5.10), every other setting
   * kept as the panel holds it — for a map shown again under a state it was not
   * built for.
   */
  relower(lower: LowerPresentation | null): void {
    this.rederive(this.options.derive, undefined, undefined, lower)
  }

  /**
   * Where the predicted triangle's values come from, set after the fact (§34.14b).
   *
   * **A panel outlives the moment it was built in, and this is the one option
   * that arrives later than all the others.** A reader opens a map and *then*
   * runs a model over it — always, in that order, because you have to be
   * looking at something to want a prediction under it — so every panel is
   * constructed when `lowerPresentation` still offers no predicted map and
   * `predictedSquare` is therefore absent. The switch arrives afterwards with
   * the lower reading, which `rederive` does refresh; the callback it asks did
   * not, so the triangle could be switched on, say it was on, and quietly draw
   * the map's own reading instead. Both halves then looked identical, which is
   * exactly what they were.
   *
   * Refreshed on every `rederive` from the session, which is what runs when a
   * model finishes and when the switch is pressed.
   */
  setPredictedSquare(predictedSquare: MatrixPanelOptions['predictedSquare']): void {
    this.options.predictedSquare = predictedSquare
  }

  /**
   * Re-run the derivation over the block in hand and swap the values in.
   *
   * {@link rederive}'s tail, split out because it has a second caller that
   * cannot go through the front door: a correlation lands *after* the render
   * that asked for it, with every setting exactly as it was, and `rederive`'s
   * own equality gate would correctly conclude that nothing had changed and
   * return. What changed is not a setting — it is that the answer arrived.
   */
  private redraw(): void {
    const data = this.data
    if (data === null) return
    // At the depth the band already has, not the one the box would cut now: this
    // is the in-place swap, and an array of another length read with the grid's
    // stride is rows of the wrong separation with unwritten memory under them.
    const { dense, gauge, presentationMoved, lowerMoved } = this.derive(
      data,
      this.heldSecond(),
      this.turned?.maxSeparation,
    )
    this.syncLegendSlots()
    this.heatmap.setValues(dense.values, gauge?.values)
    // A square map whose lower triangle became, or stopped being, a reading of
    // its own: the upper's range is measured on the upper's own square while it
    // is, and `setValues` updates a gauge but never installs or removes one.
    const gauged = this.lowerSquare !== null
    if (this.turned === null && gauged !== this.lowerGauged) {
      this.gaugeShown = gauged ? (gauge ?? null) : null
      this.heatmap.setGauge(this.gaugeShown)
    }
    this.lowerGauged = gauged
    this.installLower()
    this.lowerPainted = null
    if (lowerMoved) this.lowerReading.announce()
    // The colourbar is a function of the scale *and* of what the numbers are, and
    // neither the transform nor the clip need have moved for a ratio to want a
    // different bar from a count.
    this.painted = null
    if (presentationMoved) {
      this.options.onScaleChange?.({
        transform: this.transform,
        colormap: this.colormap,
        vmin: this.manualVmin,
        vmax: this.manualVmax,
      })
    }
    this.schedule()
  }

  /**
   * Record the lower reading this map is drawn with, without recomputing —
   * {@link setDerive}'s counterpart for the second tab (§5.10).
   *
   * A change of its colours alone is applied here and now, as a repaint: the
   * numbers below the diagonal have not moved, only how they are coloured.
   *
   * @returns `true` when what is derived below the diagonal is unchanged.
   */
  setLower(next: LowerPresentation | undefined): boolean {
    const held = this.options.lower
    this.options.lower = next
    const same = this.lowerReading.sync(next, held)
    this.paintMapTabs()
    if (this.lowerSquare !== null) {
      this.installLower()
      this.lowerPainted = null
      this.schedule()
    }
    return same
  }

  /**
   * Hand the renderer the lower reading's scale and square, or take them away.
   *
   * After every install of a block — a read, a regrid, a derivation swapped in,
   * a band re-cut — since the renderer cuts the two sides along the block it is
   * holding, and after a change of the lower scale alone.
   */
  private installLower(): void {
    const square = this.lowerSquare
    this.heatmap.setLower(square === null ? null : { scale: this.lowerReading.scale(), gauge: square })
  }

  /** The second block held for a re-derivation: the second file's, else the lower reading's own read. */
  private heldSecond(): MatrixResult | undefined {
    return this.second?.data ?? this.lowerBlock ?? undefined
  }

  /**
   * Whether a turn of this map is two bands: a split of two files, or two
   * readings of one (§5.10) — asked of the settings now, against the band on
   * screen, by {@link rederive}.
   */
  private wantsBands(): boolean {
    if (this.second !== null) return (this.options.compare?.op ?? 'split') === 'split'
    return this.options.compare === undefined && this.lowerReading.inForce(this.lowerBlock ?? undefined)
  }

  /**
   * The upper reading as it is now, for a lower reading switched on for the
   * first time to start from: its score, its O/E, its despeckle, and the scale
   * it would be drawn on with nothing derived ({@link baseScale}).
   */
  private lowerSeed(): LowerSeed {
    const derive = this.options.derive
    const scores = this.options.scores
    return {
      score: scores?.current ?? (this.options.balance === true ? 'balanced' : 'count'),
      oe: derive?.expected === true,
      smooth: derive?.smooth ?? '0',
      ...this.baseScale(),
    }
  }

  /**
   * The mark the first key wears while the lower triangle is another reading:
   * which half of the picture its numbers are — the upper triangle, or the band
   * above the axis of a turned pair.
   */
  private upperMark(): string {
    return this.turned?.fold === undefined ? '◥' : '▲'
  }

  /**
   * Whether a pointer is over the lower reading: below the diagonal of the
   * square, or in the second band of a turned pair. `false` wherever there is
   * no lower reading drawn.
   */
  private lowerAt(cell: Cell, square: Cell): boolean {
    const data = this.data
    if (this.lowerSquare === null || data === null) return false
    if (this.turned !== null) return this.turned.fold !== undefined && bandAt(this.turned, cell.row) === 1
    let held = this.lowerSplit
    if (held === null || held.data !== data) {
      held = { data, split: diagonalSplit(data) }
      this.lowerSplit = held
    }
    return square.col < (held.split[square.row] ?? 0)
  }

  /**
   * The Map card's tab row (§5.10): the map's own settings, and the lower
   * triangle's. Built on every panel and shown wherever the lower reading is
   * offered, since a deck forming round a map takes it away without
   * rebuilding the map, and closing gives it back.
   *
   * The WAI-ARIA tabs pattern, as About's are: one stop in the caret's walk —
   * the chosen tab — with ← and → moving along the row.
   */
  private buildMapTabs(mapPane: HTMLElement): HTMLElement {
    const tab = (which: 'map' | 'lower', text: string, hint: string): HTMLButtonElement => {
      const node = el('button', {
        class: 'map-tab',
        type: 'button',
        text,
        title: hint,
        attrs: { role: 'tab' },
      })
      node.addEventListener('click', () => this.openMapTab(which, false))
      node.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') {
          return
        }
        event.preventDefault()
        const to =
          event.key === 'Home' ? 'map' : event.key === 'End' ? 'lower' : which === 'map' ? 'lower' : 'map'
        this.openMapTab(to, true)
      })
      return node
    }
    const map = tab('map', '◥ map', 'The map: what it shows, how it is drawn, and what is drawn over it.')
    const lower = tab(
      'lower',
      '◣ lower',
      'The triangle below the diagonal, in a reading of its own: its own score, smoothing, O/E and colours.',
    )
    const row = el('div', { class: 'map-tabs', attrs: { role: 'tablist', 'aria-label': 'Map settings' } }, map, lower)
    mapPane.setAttribute('role', 'tabpanel')
    this.lowerReading.pane.setAttribute('role', 'tabpanel')
    this.mapTabs = { row, map, lower, mapPane, open: lastMapTab() }
    return row
  }

  /** Show one of the Map card's two tabs, and remember it for the next map. */
  private openMapTab(which: 'map' | 'lower', focus: boolean): void {
    const tabs = this.mapTabs
    if (tabs === null) return
    tabs.open = which
    rememberMapTab(which)
    this.paintMapTabs()
    if (focus) (which === 'map' ? tabs.map : tabs.lower).focus()
  }

  /** The tab row where the lower reading is offered, and the pane that is open. */
  private paintMapTabs(): void {
    const tabs = this.mapTabs
    if (tabs === null) return
    // Not while the map is drawn round or as two lines (§7.6): a chord is one
    // number for a pair, with no triangle below a diagonal to read otherwise.
    // The reading is kept, and the square comes back with it as it was.
    const offered = this.options.lower !== undefined && this.roundView() === null
    const open = offered ? tabs.open : 'map'
    tabs.row.classList.toggle('hidden', !offered)
    for (const [which, node] of [['map', tabs.map], ['lower', tabs.lower]] as const) {
      const on = which === open
      node.setAttribute('aria-selected', String(on))
      node.classList.toggle('is-on', on)
      node.tabIndex = on ? 0 : -1
    }
    // Lit while the lower triangle is drawn in its own reading, so the tab says
    // from the other one that something lives behind it.
    tabs.lower.classList.toggle('is-set', this.options.lower?.on === true)
    tabs.mapPane.classList.toggle('hidden', open !== 'map')
    // In the card only while it is offered: a card that does not offer it is the
    // card it always was, with one score, one O/E and one of every field.
    const pane = this.lowerReading.pane
    if (!offered) pane.remove()
    else if (pane.parentElement !== this.controlsEl) this.controlsEl.append(pane)
    pane.classList.toggle('hidden', open !== 'lower')
  }

  setBusy(busy: boolean, message = 'loading…'): void {
    // A correlation outlives the read that started it — see
    // {@link MapDerivation.correlationWait} — so a clear arriving from
    // `setData` puts the longer wait back rather than taking the veil away.
    const correlationNote = this.derivation.correlationWait ?? this.lowerReading.derivation.correlationWait
    if (!busy && correlationNote !== null) {
      this.overlay.textContent = correlationNote
      this.overlay.classList.remove('hidden')
    } else {
      this.overlay.textContent = message
      this.overlay.classList.toggle('hidden', !busy)
    }
    // Whoever put the veil up, the picture under it is not finished: a read, a
    // smoothing and a correlation all wait behind it (`perf/rendered.ts`).
    this.surface?.wait('veil', !this.overlay.classList.contains('hidden'))
  }

  /**
   * The colour scale as configured. An unclipped bound is `NaN`, which is how
   * {@link HeatmapView} is asked for the `metacooler show` default.
   */
  scale(): ColorScale {
    return {
      vmin: this.manualVmin ?? Number.NaN,
      vmax: this.manualVmax ?? Number.NaN,
      transform: this.transform,
      colormap: this.colormap,
      balanced: this.options.balance === true,
      ...(this.neutral === null ? {} : { neutral: this.neutral }),
      ...(this.ratioOfTwo ? { missing: 'middle' as const } : {}),
    }
  }

  /**
   * Hand the presentation over to a derived field, or hand it back.
   *
   * Driven by the *transform* the derivation wants rather than by a flag, which
   * is what makes the ratio-to-difference move work: both are derived, so a
   * boolean would see no transition and leave a difference — which is signed and
   * centred on zero — being drawn on `log2`.
   */
  private syncDivergingScale(): boolean {
    const wanted = preferredTransform(this.neutral)
    const fresh = this.freshSeed
    this.freshSeed = false
    if (wanted === this.divergingApplied) return false
    if (wanted === null) {
      const back = this.divergingRestore
      this.divergingRestore = null
      this.divergingApplied = null
      if (back === null) return false
      this.transform = back.transform
      this.colormap = back.colormap
      this.manualVmin = back.vmin
      this.manualVmax = back.vmax
      this.syncScaleControls()
      return true
    }
    // A seed that already is the borrowed scale — a link, a reload or Back
    // landing on a ratio carries what the derivation drew with, and not what it
    // took over — has nothing of its own to give back but the map's defaults.
    const defaults = this.options.initial?.defaults
    this.divergingRestore ??=
      fresh && defaults !== undefined && this.transform === wanted && isDivergingColormap(this.colormap)
        ? { transform: defaults.transform, colormap: defaults.colormap, vmin: undefined, vmax: undefined }
        : { transform: this.transform, colormap: this.colormap, vmin: this.manualVmin, vmax: this.manualVmax }
    this.transform = wanted
    // Only where the reader has not already chosen a diverging ramp: somebody
    // who picked one deliberately keeps it across a change of operation.
    if (!isDivergingColormap(this.colormap)) this.colormap = DEFAULT_DIVERGING_COLORMAP
    // The clip goes, and does not come back until the derivation does: it was
    // measured in counts, and there is no reading of it in ratios.
    this.manualVmin = undefined
    this.manualVmax = undefined
    this.divergingApplied = wanted
    this.syncScaleControls()
    return true
  }

  /**
   * What the derived field says at one cell, or `null` where nothing is derived.
   *
   * Read out of the block the heatmap draws *from* rather than recomputed, so
   * the number under the pointer is by construction the number under the
   * colour. In square-block coordinates, which is what every caller has after
   * {@link squareCell} and what a turned band cannot be indexed by. A ratio is
   * written as a multiple (`1.8×`) rather than as its logarithm: the log is how
   * it is *drawn*, because that is what centres the scale, and it is not how
   * anybody says it.
   */
  private derivedReading(row: number, col: number): string | null {
    const label = this.derivedLabel()
    if (label === null) return null
    const values = this.drawn
    if (values === null || this.data === null) return null
    const drawn = values[row * this.data.ncols + col]
    if (drawn === undefined || Number.isNaN(drawn)) return `${label} —`
    if (this.neutral === 1) {
      // `Infinity` is a real answer here — present in one file and absent in the
      // other — and printing it as a multiple would read as a bug rather than as
      // the finding it is.
      if (!Number.isFinite(drawn)) return `${label} ∞`
      return `${label} ${fmt.num(drawn)}×`
    }
    return `${label} ${fmt.num(drawn)}`
  }

  /**
   * What the derived field is called, or `null` when the cells are as read.
   *
   * The comparison wins where there is one, because it is the outermost
   * operation: the cells hold `file1 / file2` *of* whatever each file was
   * derived into, and naming the inner step would describe the operand rather
   * than the value. The caption has room for both and says both.
   */
  private derivedLabel(): string | null {
    // A baseline is called what the picker calls it — `expected`, or `arm decay`
    // for the one along the arms — which is also what keeps the key from saying
    // it twice: the picker's word leads the key, and this is left off when it
    // matches (`derive`).
    if (this.options.derive?.baseline === true) {
      const scores = this.options.scores
      const picked = scores?.choices.find((choice) => choice.id === scores.current)
      return this.comparisonLabel() ?? (picked?.baseline === true ? picked.label : 'expected')
    }
    // Which decay was divided out, where it was not the ordinary one: the two
    // pictures differ by exactly the X a figure of a bacterial map is about.
    // Two words, because the key is one line the width of its two numbers and
    // `Balanced O/E along the arms (log2)` was cut off before the part that
    // said so.
    const held = this.options.derive?.arms
    const arms = held?.refusal === null && armsKey(held) !== ''
    return this.comparisonLabel() ?? (this.options.derive?.expected === true ? (arms ? 'arm O/E' : 'O/E') : null)
  }

  /** How the two open files are being combined, or `null` for one file or a split. */
  private comparisonLabel(): string | null {
    const op = this.options.compare?.op ?? 'split'
    const labels = this.options.compare?.labels
    if (this.second === null || labels === undefined || op === 'split') return null
    return op === 'ratio' ? `${labels[0]} / ${labels[1]}` : `${labels[0]} − ${labels[1]}`
  }

  /**
   * Put the scale on screen. The announcement is the caller's, and
   * {@link setData} makes it once the block is in.
   *
   * Staying silent was tried and is not available: the session calls
   * {@link applyScale} with the *state's* scale on every render of a whole-file
   * view, so a transform this panel chose without recording it is overwritten by
   * the next render for any reason at all — and the reason is usually the very
   * patch that turned the derivation on. Announcing also makes the link right,
   * which is the stronger argument: a shared ratio map reproduces as a ratio map
   * on a diverging ramp rather than as one on `log1p` counts.
   */
  private syncScaleControls(): void {
    this.transformSelect.value = this.transform
    this.colormapSelect.value = this.colormap
    this.paintClipUnits()
    this.heatmap.setScale(this.scale())
  }

  /**
   * Name the units the clip's two boxes are in, in the row's own label.
   *
   * Written here rather than once at build time because the transform is a
   * control: a reader who moves it from `log1p` to `none` has changed what the
   * numbers in the boxes mean, and a label that went on saying `(log1p)` would
   * be the one thing on the card that was wrong rather than merely stale.
   */
  private paintClipUnits(): void {
    this.clipLabel.textContent = this.transform === 'none' ? 'clip' : `clip (${this.transform})`
  }

  /**
   * Adopt a colour scale that came from *outside* this panel — a shared link, a
   * back button, a command — without echoing it back out.
   *
   * The echo is the point of the separation. {@link rescale} is what a control
   * in this card calls, and it announces the change so the URL follows;
   * `applyScale` is what the owning view calls when the URL moved first, and
   * announcing it again would be a loop. Programmatic assignment to a `<select>`
   * fires no `change` event, so the two listeners above stay quiet.
   *
   * This is what lets `App.render` treat a colour-only state change as a repaint
   * rather than as a reason to rebuild the view and re-read the matrix.
   */
  applyScale(scale: {
    transform?: Transform
    colormap?: string
    vmin?: number
    vmax?: number
  }): void {
    this.transform = scale.transform ?? this.transform
    this.colormap = scale.colormap ?? this.colormap
    this.manualVmin = scale.vmin
    this.manualVmax = scale.vmax
    this.transformSelect.value = this.transform
    this.colormapSelect.value = this.colormap
    this.paintClipUnits()
    this.heatmap.setScale(this.scale())
    this.schedule()
  }

  /**
   * The clip this panel is **actually drawing with**, auto rule included.
   *
   * The difference from {@link scale} is the whole of what "fix all scales"
   * needs, and it is the difference between a setting and a picture. `scale`
   * reports what the *reader* has set, and `NaN` is how it spells *nobody has
   * set one* — which is the state of every map that has not had its clip nudged,
   * which is most of them. A deck asked for one map's numbers and was handed two
   * `NaN`s; the ramp and the transform travelled and the range did not, so the
   * press appeared to do nothing at all.
   *
   * What the rasteriser resolved, then, which is the same pair the colourbar
   * prints and the clip boxes offer — §7.1's rule, run once per read
   * (`render/heatmap.ts`'s `autoRange`). Handing *those* to another panel pins
   * it, which is exactly what a reader means by fixing a deck's scales: the
   * numbers under the two keys are then the same numbers.
   *
   * Falls back to the setting where nothing has been drawn, because there is no
   * resolved answer yet and inventing one would be worse than saying `NaN`.
   */
  shownScale(): ColorScale {
    return this.data === null ? this.scale() : this.heatmap.effectiveScale
  }

  private rescale(): void {
    // The reader's own scale, whatever the seed was.
    this.freshSeed = false
    this.paintClipUnits()
    this.heatmap.setScale(this.scale())
    // The circle's chords are coloured through the same transform and ramp.
    this.syncCircle()
    this.options.onScaleChange?.({
      transform: this.transform,
      colormap: this.colormap,
      vmin: this.manualVmin,
      vmax: this.manualVmax,
    })
    this.schedule()
  }

  /**
   * Ask for a frame, from outside.
   *
   * For data that arrived without the store changing — a `/bins` column landing
   * behind a metadata lane (§8.12). Everything else that redraws this panel
   * either changes the store, which the lanes subscribe to, or is a gesture on
   * the panel itself; this is the one road in from a fetch nobody is watching.
   */
  repaint(): void {
    this.schedule()
    // And the circle's and the two lines', whose rings and lanes read the same
    // columns and whose sections wait on the contigs table the same way (§7.6).
    this.circleView?.schedule()
    this.linesView?.schedule()
  }

  /**
   * The three cards that describe the picture, while there is no picture.
   *
   * Absent rather than live (§8.5). Behind the whole-genome gate — a heading,
   * what the read would cost, and a button that starts it — the column showed
   * the whole Map card: a score, eight overlay toggles, a turn, and a clip
   * reading `auto · 1 – 10` over a canvas with nothing on it. A reader who
   * nudged the clip there, pressed the turn and saw neither do anything
   * concluded the card was broken, which is the one thing a control that cannot
   * act must not be allowed to look like. They arrive with the block, and the
   * Groups card stays either way: a list of groups is true with or without a
   * matrix.
   */
  private syncCardsShown(): void {
    const waiting = this.data === null
    for (const card of [this.exportEl, this.controlsEl, this.plotEl]) {
      card.classList.toggle('hidden', waiting)
    }
  }

  /** Coalesce redraws to one per animation frame — the §12 60 fps budget. */
  private schedule(): void {
    if (this.frame !== 0) return
    this.surface?.wait('paint', true)
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      // Before the metrics and the draw: a re-cut band is a different number of
      // rows, which the stacks below it leave room against and the ruler beside
      // it is labelled from, and both are written from here.
      this.syncTurnDepth()
      this.syncLaneMetrics()
      this.heatmap.draw()
      // After the matrix and inside the same frame: the lanes read the scales
      // the heatmap has just written, so drawing them anywhere else would show
      // the previous frame's pan for one frame on every drag.
      this.lanes.draw(this.laneGeometry())
      // A Tab out of a lane's box, now that the boxes are the ones on screen.
      const tabbing = this.laneTabbing
      if (tabbing !== null) {
        this.laneTabbing = null
        this.laneTabOn(tabbing.from, tabbing.step)
      }
      // …and for the same reason: the scales the heatmap has just written are
      // what this reads, and writing it before the draw would show the previous
      // frame's window for one frame of every drag.
      // The derivation's own caveat rides on the same line, because it is the one
      // thing about the picture a reader cannot see by looking at it: a refused
      // adaptive window draws a fixed one, and a fixed one looks like a map. It
      // was already in the export caption, which is no use to somebody deciding
      // what they are looking at now.
      const caveat = this.derived?.scope ?? null
      const phrase = this.viewPhrase()
      // The *phrase* is what the change detection below compares, and it is the
      // whole window either way; what is shown may be the span alone.
      const shown = this.viewNoteText(phrase)
      this.viewNote.textContent = caveat === null ? shown : `${shown} · ${caveat}`
      // The same string decides both, because it *is* the window: a frame whose
      // phrase is what the last one said is a frame in which nothing anybody
      // outside this panel cares about has moved.
      if (phrase !== this.framedAt) {
        this.framedAt = phrase
        this.settleOffDiagonal()
        this.options.onViewMoved?.()
        // A pan moves the origin off the middle and a zoom about it does not.
        this.paintCentre()
      }
      this.syncLaneControls()
      // After the draw, because this reads a number the rasteriser resolved.
      // `effectiveScale` is the scale the raster actually used, so this is where
      // the auto rule's numbers become visible — in the colourbar and, equally,
      // in the clip boxes, which is what a reader nudges rather than invents.
      //
      // Guarded, because a pan changes neither. The legend is 256 `fillRect`s
      // and a tick layout; unguarded it redrew all of it every frame of every
      // drag, to produce the same picture it already had.
      const effective = this.heatmap.effectiveScale
      if (!sameColorScale(effective, this.painted)) {
        this.painted = { ...effective }
        this.key.set(this.keyFor(effective))
        // The second file's key carries the same numbers as the first, and is
        // worth drawing for that: what it says is that the two triangles are on
        // one scale, which is exactly the claim the reader is relying on.
        if (this.second !== null) {
          this.key2.set(this.keyFor(effective, this.secondMark()))
        }
        this.placeKey()
      }
      // The lower reading's own key and clip, from the bounds its raster
      // resolved — its own scale, measured on its own square (§5.10).
      const lowerEffective = this.lowerSquare === null ? null : this.heatmap.effectiveLowerScale
      if (lowerEffective !== null) {
        if (!sameColorScale(lowerEffective, this.lowerPainted)) {
          this.lowerPainted = { ...lowerEffective }
          this.keyLower.set(this.lowerReading.keyFor(lowerEffective, this.secondMark(), this.predictedWords()))
          this.placeKey()
        }
        this.lowerReading.showBounds(lowerEffective)
      }
      if (Number.isFinite(effective.vmin) && Number.isFinite(effective.vmax)) {
        this.clip.setValues(
          { vmin: effective.vmin, vmax: effective.vmax },
          this.manualVmin === undefined && this.manualVmax === undefined,
        )
      }
      // Last, and only where somebody is listening. A deck of panels follows
      // this (§16.3); a single map has no listener and the line costs nothing.
      // Reported from the frame rather than from the mutators because the
      // mutators are several and this is one place they all end at — which also
      // means a report is at most one per frame however hard the map is dragged.
      if (this.viewportListener !== null && this.data !== null) {
        const window = this.heatmap.cellWindow()
        this.viewportListener(window.rows, window.cols)
      }
      // After the lock's report and from the same frame, for the same reason it
      // is here rather than on the five mutators: this is the one place they all
      // converge, so a refine is considered at most once per frame however hard
      // the map is being dragged.
      if (this.refineListener !== null) {
        const view = this.refineWindow()
        if (view !== null) this.refineListener(view)
      }
      // Last, for the page's report of a finished picture (`perf/rendered.ts`):
      // the lanes asked for their windows in the draw above, so their reads are
      // counted before the paint is said to have been made.
      this.surface?.wait('lanes', this.lanes.waiting())
      // A large block's finer level still being painted between frames
      // (`render/levels.ts`): the picture on screen is about to sharpen.
      this.surface?.wait('level', this.heatmap.sharpening)
      this.surface?.wait('paint', false)
    })
  }

  /**
   * Say a sharper block is being read for the picture on screen (§2).
   *
   * The spinner in the plot's corner, over a view that goes on taking every
   * gesture: the block lands on wherever the reader has got to
   * (`MatrixPanel.regrid`). It is a method rather than something the panel
   * infers from its own busy state because the two are different waits:
   * {@link setBusy} veils the map while a *navigation* fetches a different
   * picture, and this marks the picture that is already there while a sharper
   * version of it arrives.
   */
  setWaiting(on: boolean): void {
    this.wait('refine', on)
  }

  /** The things the picture is waiting for; see {@link wait}. */
  private readonly waits = new Set<'preview' | 'refine'>()
  /** The spinner beside the keys; see {@link wait}. */
  private readonly waitMark: HTMLElement
  /** The grace period before {@link waitMark} shows; see {@link WAIT_SHOWS_AFTER_MS}. */
  private waitTimer: ReturnType<typeof setTimeout> | null = null

  /**
   * Start or stop one wait. The spinner turns while any is outstanding — a
   * preview's block, a refine's — and the page's report of a finished picture
   * (`perf/rendered.ts`) waits for each by name.
   */
  private wait(reason: 'preview' | 'refine', on: boolean): void {
    if (on) this.waits.add(reason)
    else this.waits.delete(reason)
    this.showWaiting(this.waits.size > 0)
    this.surface?.wait(reason, on)
  }

  /**
   * Show the spinner after {@link WAIT_SHOWS_AFTER_MS}, or take it away. Most
   * reads are served out of the chunk cache in a few milliseconds, and a
   * spinner that flashed on every wheel notch would be noise about nothing.
   */
  private showWaiting(on: boolean): void {
    if (!on) {
      if (this.waitTimer !== null) clearTimeout(this.waitTimer)
      this.waitTimer = null
      this.waitMark.hidden = true
      return
    }
    if (this.waitTimer !== null || !this.waitMark.hidden) return
    this.waitTimer = setTimeout(() => {
      this.waitTimer = null
      if (this.waits.size > 0) this.waitMark.hidden = false
    }, WAIT_SHOWS_AFTER_MS)
  }

  /**
   * Say this map shows something other than its picture — a refusal above it,
   * the whole-genome gate — or, with `null`, that it shows its picture again:
   * what the page's report of a finished picture says instead of `drawn`
   * (`perf/rendered.ts`).
   */
  noteRendered(status: 'gated' | 'error' | null, why = ''): void {
    this.surface?.note(status, why)
  }

  /** This map as it is on screen, for the page's report of a finished picture. */
  private renderedAccount(): SurfaceAccount {
    const lanes = this.lanes.drawnCount
    const data = this.data
    if (data === null) return { lanes }
    // The rung the block was read from, which is the open one unless a
    // whole-genome view or a wide window read a coarser one (§7.2), times the
    // bins pooled into each cell: the resolution on screen, which is the one a
    // caption quotes and the one a script that asked for another has to hear.
    const binsize = data.binsize ?? this.openBinsize()
    const binsPerCell = Math.max(1, data.binsPerCell ?? 1)
    return {
      maps: [
        {
          title: this.lastTitle,
          binsize,
          binsPerCell,
          resolution: binsize * binsPerCell,
          rows: data.nrows,
          cols: data.ncols,
          level: data.level,
        },
      ],
      lanes,
    }
  }

  /**
   * Follow this panel's window in **bins**, so somebody can read them.
   *
   * The counterpart of {@link setViewportListener}, and separate from it because
   * the two answer different questions. A deck's lock asks "where is this panel
   * looking" and wants cells, which it converts to base pairs to move its
   * neighbours. A refine asks "what would I have to read to draw this properly"
   * and wants absolute bins of the open map, which is what a `matrix` request
   * takes.
   *
   * Set from outside rather than taken as an option for the reason the viewport
   * listener is: the panel a view refines is one it did not build, and
   * `MatrixPanel` holds no reader client and must not gain one
   * (`ui/MatrixPanel.ts`, the header). The window goes up; the block comes back
   * down through {@link regrid}.
   */
  setRefineListener(listener: ((view: RefineView) => void) | null): void {
    this.refineListener = listener
  }

  /** The window on screen now, as the refine listener is told it each frame. */
  refineWindowNow(): RefineView | null {
    return this.refineWindow()
  }

  /**
   * Tell the refine listener the window on screen now, rather than at the next
   * frame a gesture paints — for a change that moved what the window wants
   * without moving the window: a resolution picked (§3.4). With `measureAt`, a
   * bin size in bp, the block that lands at it is measured for its own colour
   * range, as a map opened at that rung was ({@link gaugeFor}).
   */
  refineNow(options: { measureAt?: number } = {}): void {
    this.measureAt = options.measureAt ?? null
    const view = this.refineWindow()
    if (view !== null) this.refineListener?.(view)
  }

  /**
   * The plot's wider side in CSS pixels: what a screen-sized read is sized to,
   * a cell to each pixel of the view (§2).
   *
   * The size the canvas was last laid out at, kept by the panel's resize
   * observer, which is what every frame of a gesture asks for and costs nothing
   * to read — measuring it there forced a layout on every frame. Before the
   * observer has said — a view plans its first read moments after its panel is
   * placed — it is measured off the canvas, which forces the layout once and is
   * the point: the size it is about to be drawn at is the size to read for. A canvas not laid
   * out yet — not in the document, or measured before the page has a size —
   * reports nothing worth reading for, and gets most of the window's shorter
   * side instead, which is about what a map is given.
   */
  screenWidth(): number {
    if (this.screenPx >= MIN_SCREEN_PX) return this.screenPx
    const side = Math.max(this.canvas.clientWidth, this.canvas.clientHeight)
    if (side >= MIN_SCREEN_PX) this.screenPx = side
    if (side >= MIN_SCREEN_PX) return side
    const room = typeof window === 'undefined' ? 0 : Math.min(window.innerWidth, window.innerHeight)
    return Math.max(MIN_SCREEN_PX, Math.round(room * 0.7))
  }

  /**
   * What is on screen, in absolute bins of the file — or `null` where the
   * question has no answer.
   *
   * `null` for every axis that is not one of positions: a contig-level or
   * genome-level block, and a block whose cells hold whole sequences
   * (`contigsPerCell > 1`, the whole-metagenome picture). A cell there *is* a
   * sequence, so there is no finer grid to go to and nothing to ask for.
   *
   * A **turned** map answers with the square block's own window: the drawn
   * columns are half-bins of the rotation (`render/rotate.ts`) and the rows are
   * distance from the diagonal rather than a place, so the honest window is the
   * on-diagonal square the band was cut from — which is the block a refine would
   * replace, and which `syncTurnDepth` then re-cuts the band out of.
   */
  private refineWindow(): RefineView | null {
    const data = this.data
    if (data === null || data.level !== 'bin') return null
    // A block in the reader's order (§7.6) is not a stretch of the file's bins,
    // and a finer read planned from its window would be of somewhere else.
    if (this.raw !== null && data !== this.raw.data) return null
    if ((data.contigsPerCell ?? 1) > 1) return null
    const k = Math.max(1, data.binsPerCell ?? 1)
    const window = this.heatmap.cellWindow()
    // **A turned map's window in the square block's cells**, before anything
    // else is asked of it: its drawn columns are half-cells of the rotation
    // (`render/rotate.ts`) and its rows are distance from the diagonal rather
    // than a place, so the honest window is the on-diagonal square of its
    // columns. Asked after the rung below, as it was, a turned map read from a
    // sibling rung — which with *Refine on zoom* is every map after its first
    // block — reported its band's rows as loci and its half-cells as cells: the
    // ladder was told a window twice as wide as the view, pinned to wherever the
    // band's row count fell, read blocks that did not cover what was on screen,
    // and read again on the next notch. That was the triangle's lag (§2).
    const turned = this.turned !== null
    const cellCols: readonly [number, number] = turned
      ? [window.cols[0] * BIN_FRACTION, window.cols[1] * BIN_FRACTION]
      : window.cols
    // A block read from a sibling rung describes itself on *that* rung's grid,
    // and the caller of this is deciding what to ask for next in the space it
    // asks in — the open map's. `source` is the window that was asked for, so
    // the cell window is placed proportionally inside it rather than multiplied
    // by a bin size that belongs to another level. Proportional and not exact:
    // a contig's last bin is short by its own amount at every resolution, so
    // this can be a cell out at a sequence boundary. It decides *what to read*,
    // never where anything is drawn — that is the locus axes' job, and they are
    // exact — and every read is padded by half a window anyway.
    const source = data.source
    if (source !== undefined) {
      const spanOf = (
        view: readonly [number, number],
        cells: number,
        into: Extent,
      ): Extent => {
        const width = Math.max(1, into[1] - into[0])
        const per = width / Math.max(1, cells)
        const lo = Math.floor(into[0] + view[0] * per)
        const hi = Math.ceil(into[0] + view[1] * per)
        return [Math.max(into[0], Math.min(lo, into[1])), Math.min(into[1], Math.max(hi, into[0]))]
      }
      const cols = spanOf(cellCols, data.ncols, source.cols)
      const rows = turned ? cols : spanOf(window.rows, data.nrows, source.rows)
      return { rows, cols, ...this.screenOf() }
    }
    if (turned) {
      const span = binsOf(cellCols, data.colExtent, k)
      return { rows: span, cols: span, ...this.screenOf() }
    }
    return {
      rows: binsOf(window.rows, data.rowExtent, k),
      cols: binsOf(window.cols, data.colExtent, k),
      ...this.screenOf(),
    }
  }

  /**
   * The two things the ladder reads off the screen rather than the window: how
   * wide the plot is, which is what a read is sized to, and how the view is
   * zoomed against the block's own fit, which is what tells a fitted view from
   * a reader pushing against an edge (`ui/refine.ts`).
   */
  private screenOf(): { screen: number; fit: number } {
    const fitZoom = this.heatmap.fitZoom
    return {
      screen: this.screenWidth(),
      fit: fitZoom > 0 ? this.heatmap.zoomLevel / fitZoom : 1,
    }
  }

  /**
   * The bin size of the map the session has **open**, whatever the block on
   * screen was read at.
   *
   * Captured once, at construction, because `options.binsize` is the *effective*
   * resolution — the read's own bin size times its pooling — and
   * {@link setResolution} overwrites it on every block. Once a block can arrive
   * from a sibling rung there is no way back from the effective number to this
   * one, and the difference between them is the ratio the refine window is
   * scaled by.
   */
  private openBinsize(): number {
    return this.baseBinsize
  }

  // -------------------------------------------------------------------------
  // The shared viewport (§16.3)
  // -------------------------------------------------------------------------

  /**
   * Follow this panel's pan and zoom.
   *
   * Set after construction rather than taken as an option, because the panel a
   * deck locks to is usually one it did not build: the lead panel belongs to
   * whichever view is mounted — a region view, a genome view — and those views
   * have no idea a deck exists and should not gain one. One setter reaches all
   * five of them.
   */
  setViewportListener(listener: ((rows: [number, number], cols: [number, number]) => void) | null): void {
    this.viewportListener = listener
  }

  /**
   * Report which cell the pointer is over, whenever it moves.
   *
   * For a deck, which puts a small mark at the same place on every other panel
   * (§16.3): exactly one map has a pointer over it, and five full crosshairs
   * claim five pointers. Reported in *cells*, as the viewport is, so the deck
   * converts through the same base pairs the lock does.
   */
  setHoverListener(listener: ((cell: { row: number; col: number } | null) => void) | null): void {
    this.hoverListener = listener
  }

  /**
   * Show where another panel's pointer is, or stop showing it.
   *
   * A short cross on the map and a short tick in the lanes, rather than the
   * rules the panel under the pointer draws — see `HeatmapView.setEchoCell`.
   */
  showHoverEcho(cell: { row: number; col: number } | null): void {
    if (this.echo === null && cell === null) return
    this.echo = cell
    this.heatmap.setEchoCell(cell)
    // The lanes are a second canvas and take their geometry from here, so they
    // have to be asked; the map repaints itself off `setEchoCell`.
    this.schedule()
  }

  /**
   * Report which **place** the pointer is over when it is on a track, not a map.
   *
   * {@link setHoverListener}'s counterpart, and a second listener rather than a
   * second shape on the first, because the two carry different facts: a pointer
   * on the map names a contact — two places — and one on a stack names one. A
   * deck that folded them together would have to invent the missing half, and
   * the invention would be drawn on every other panel as though it had been
   * pointed at.
   *
   * Reported in this panel's own matrix units on the axis the stack runs along,
   * which is the same currency the cell report uses and converts through the
   * same base pairs (`panels/PanelDeck.ts`).
   */
  setLaneHoverListener(
    listener: ((at: { axis: 'rows' | 'cols'; unit: number } | null) => void) | null,
  ): void {
    this.laneGestures.laneHoverListener = listener
  }

  /**
   * Show a place another panel's *track* pointer is naming, or stop showing it.
   *
   * A tick in the stacks that measure that axis, and on the map the small form
   * of the guide the panel under the pointer is drawing — two 45° arms off the
   * diagonal where this map is turned, a cross on the diagonal where it is not
   * (`HeatmapView.setLaneEcho`).
   *
   * The map's half is refused where this block has no diagonal: a contig × contig
   * picture is of two places, and there is no point on it that is one of them.
   * The stacks still get their tick, because a track under such a block is drawn
   * against one axis and that axis does carry the position.
   */
  showLaneEcho(at: { axis: 'rows' | 'cols'; unit: number } | null): void {
    if (this.laneEcho === null && at === null) return
    this.laneEcho = at
    const diagonal = this.data !== null && isTurnable(this.data)
    this.heatmap.setLaneEcho(at === null || !diagonal ? null : at.unit)
    this.schedule()
  }

  /**
   * Show a place named by something that is not a map — a bead of a structure
   * cell (§25) — or stop showing it.
   *
   * A bead is *one* genomic place, so it takes the lane-echo shape and not the
   * cell-echo one: the small guide on the diagonal and a tick in the stacks on
   * that axis, which is what a pointer on another panel's track already gets.
   * Converted through the column axis, which is the one that means position in
   * both presentations, and through `locusToUnits`' first answer — a circular
   * sequence panned across its junction is on the axis twice, and one mark is
   * what a place gets.
   */
  /**
   * Answer a box drawn on *another* map as though it had been drawn on this
   * one — a deck's companion that is following the deck, whose box moves the
   * whole deck there by the road a box on this map takes (§16.3). A selection
   * is names and base pairs, so it means the same place on both.
   */
  selectRegion(selection: SelectedRegion): void {
    this.options.onSelectRegion?.(selection)
  }

  /**
   * The contact under one of this block's cells, as two loci, or `null`.
   *
   * For a deck carrying a pointer between two maps whose blocks are **not one
   * place** (§16.3) — a companion reading a window of its own — where the cell
   * arithmetic the lock uses would put the mark as far off as the two blocks'
   * starts are apart.
   *
   * On a turned map the contact is read through the square, as everything a
   * turned cell names is ({@link locusOf}), and the band of a mirrored pair
   * says which triangle of that square it was: the band beneath the fold is
   * the second file, the square's lower triangle, so its contact comes back
   * with its two places that way round — and a split square beside it marks
   * the lower file, as the hand on this one is reading it.
   */
  contactAt(cell: { row: number; col: number }): { rows: ManualPoint; cols: ManualPoint } | null {
    const at = this.data === null ? null : this.locusOf(cell)
    if (at === null || this.turned === null || bandAt(this.turned, cell.row) === 0) return at
    return { rows: at.cols, cols: at.rows }
  }

  /**
   * The cell of this block a contact falls in, or `null` where it falls in none
   * — {@link contactAt}'s other half.
   *
   * On a turned map, the band cell: the contact is found in the square the band
   * was turned out of and put back on the band ({@link turnedCell}), which is
   * where the reader would have to point here to name the same two places. It
   * answered `null` on every turned map, on the grounds that a band's rows are
   * separation rather than a position a locus can land on — true of a row, and
   * no reason to refuse a contact, which is a pair of positions and lands on a
   * row by their distance. Since the turn is the deck's (§16.2) and every
   * pointer carried at bin level comes through here (§16.3), a turned deck
   * echoed a pointer on a map to none of the others, while a pointer on a track
   * reached them all.
   */
  cellOfContact(contact: { rows: ManualPoint; cols: ManualPoint }): { row: number; col: number } | null {
    if (this.data === null) return null
    const axes = this.turned === null ? this.locusAxes : this.squareAxes
    const rows = axes.rows?.locusToUnits(contact.rows.contig, contact.rows.bp) ?? []
    const cols = axes.cols?.locusToUnits(contact.cols.contig, contact.cols.bp) ?? []
    if (rows.length === 0 || cols.length === 0) return null
    const turned = this.turned
    if (turned === null) return { row: Math.floor(rows[0]), col: Math.floor(cols[0]) }
    // A block read round a circle carries its sequence twice (§8.15), so a
    // place can be on the square's axis twice, and the first answer on each
    // axis can be a lap apart. The pair the band draws is the nearest one.
    let best: { row: number; col: number } | null = null
    let nearest = Number.POSITIVE_INFINITY
    for (const row of rows) {
      for (const col of cols) {
        const square = { row: Math.floor(row), col: Math.floor(col) }
        const apart = Math.abs(square.row - square.col)
        if (apart >= nearest) continue
        const cell = turnedCell(turned, square)
        if (cell === null) continue
        best = cell
        nearest = apart
      }
    }
    return best
  }

  /**
   * Where a stretch of one sequence is drawn, as the square it makes on the
   * diagonal, in viewport pixels — or `null` where this map does not draw it as
   * one: before a block has arrived, and on a turned map, whose rows are
   * separations rather than places.
   *
   * For the guided tutorial (§30), which lights the square it asks a reader to
   * drag across rather than describing it in megabases.
   */
  squareOf(stretch: { contig: string; start: number; end: number }): DOMRect | null {
    if (this.data === null || this.turned !== null) return null
    const { rows, cols } = this.locusAxes
    const r0 = rows?.locusToUnit(stretch.contig, stretch.start) ?? null
    const r1 = rows?.locusToUnit(stretch.contig, stretch.end) ?? null
    const c0 = cols?.locusToUnit(stretch.contig, stretch.start) ?? null
    const c1 = cols?.locusToUnit(stretch.contig, stretch.end) ?? null
    if (r0 === null || r1 === null || c0 === null || c1 === null) return null
    return this.heatmap.cellsOnScreen([r0, r1], [c0, c1])
  }

  showLocusEcho(locus: { contig: string; bp: number } | null): void {
    if (locus === null) {
      this.showLaneEcho(null)
      this.heatmap.setLocusEcho(null)
      return
    }
    const units = this.locusAxes.cols?.locusToUnits(locus.contig, locus.bp) ?? []
    this.showLaneEcho(units.length === 0 ? null : { axis: 'cols', unit: units[0] })
    // …and across the heatmap itself, on both axes the place is on: a bead
    // pointed at in the structure cell is a line down and a line across the
    // map, where the tick at the edge alone left the reader to find it.
    const rows = this.locusAxes.rows?.locusToUnits(locus.contig, locus.bp) ?? []
    // Turned, the echo is the V the place makes, and a place just off the side
    // of the block still has an arm reaching into it — placed by extending its
    // stretch, as a line the reader drew is (`drawManualLines`). The tick at the
    // lanes' edge above needs an edge to stand on, and keeps the landing alone.
    const cols =
      units[0] ??
      (this.turned === null ? null : (this.locusAxes.cols?.locusToUnit(locus.contig, locus.bp) ?? null))
    this.heatmap.setLocusEcho(
      cols === null && rows.length === 0 ? null : { rows: rows[0] ?? null, cols },
    )
  }

  /**
   * The stretches of sequence on screen, per axis, for a cell that lights what
   * the deck is looking at (§25).
   *
   * Empty above bin level, where a cell is a whole sequence and a window
   * inside one would be an invention, and empty before a block has arrived.
   */
  framedRanges(): { rows: LocusWindow[]; cols: LocusWindow[] } {
    return {
      rows: this.framedWindows(this.locusAxes.rows, this.heatmap.scaleY),
      cols: this.framedWindows(this.locusAxes.cols, this.heatmap.scaleX),
    }
  }

  /**
   * Report how much room this panel's lane stacks take, whenever it changes.
   *
   * For a deck, which reserves the same room on every panel beside this one so
   * the maps line up (§16.5) — including the room a *gap* takes, since a gap
   * the arithmetic did not know about is a picture pushed down by it. Reported
   * rather than read, because it changes when a track is added and nothing
   * outside this panel can know when that was.
   */
  setLaneListener(listener: ((geometry: PanelGeometry) => void) | null): void {
    this.laneListener = listener
    if (listener !== null) this.reportGeometry()
  }

  /**
   * Tell whoever is laying this panel out beside others how big it came out.
   *
   * The **measured** width, not the rule that produced it. A companion's plot
   * is sized by the same stylesheet from the same variables and still lands
   * somewhere else, because the two are in cells of different content — one
   * `clamp` bottoms out, the other is capped by its column — and chasing that
   * through CSS is chasing a derivation with four inputs. A number the deck can
   * hand to every other panel has one.
   */
  /**
   * The room this panel's own stack takes on one edge, in CSS pixels.
   *
   * The same figure {@link reportGeometry} sends, asked one edge at a time —
   * what a deck needs from a *companion*, which reports nothing because it is
   * not laying anything out. Zero for an empty edge, gap included otherwise,
   * because a stack of one still needs the space between it and the map; and
   * under the map, the tail the stacks beside it run on into ({@link reachOn}).
   */
  laneExtent(edge: LaneEdge): number {
    return this.reachOn(edge)
  }

  private reportGeometry(): void {
    this.laneListener?.({
      lanes: {
        top: this.reachOn('top'),
        right: this.reachOn('right'),
        bottom: this.reachOn('bottom'),
        left: this.reachOn('left'),
      },
      plot: this.heatmap.cssSize.width,
      plotHeight: this.heatmap.cssSize.height,
    })
  }

  /**
   * How many pixels this panel's lanes have across, for a cell matching it.
   *
   * A lane's summary level comes off its pixel count, and a pixel count is a
   * fact about the layout rather than about the genome — so a tracks cell three
   * across and the same track beside this map asked for two different levels
   * over one window and autoscaled to two different ceilings (§8.8, §16.2).
   * `annotations/samples.ts` floors every lane at 1024 px, which makes the two
   * agree at every width this application lays out below that; past it — a
   * 1-across deck in a wide window — the lead asks for the finer level it can
   * actually draw, and a cell wanting to be held against it asks for this
   * instead of for its own width. See `BrowserViewProps.sampleWidth`.
   */
  laneAcrossPixels(): number {
    return this.heatmap.cssSize.width
  }

  /** What this panel is showing, in its own cells, or `null` with no block. */
  viewport(): { rows: [number, number]; cols: [number, number] } | null {
    return this.data === null ? null : this.heatmap.cellWindow()
  }

  /**
   * Name the score this panel is drawing, for a panel with no picker of its own.
   *
   * A companion in a deck reads whatever the deck resolved and offers no
   * control over it (§16.2), so the word for it has to arrive from outside —
   * without this the key called a balanced map `Count`, which is a legend
   * describing the wrong quantity beside numbers that are right.
   */
  setScoreLabel(label: string): void {
    if (this.scoreLabel === label) return
    this.scoreLabel = label
    this.painted = null
  }

  /**
   * Point the score picker at what is actually being drawn.
   *
   * The choice does not always come from the picker. A companion's score is its
   * own only while the reader has made it so; the rest of the time it follows
   * the deck (`panels/MapPanel.ts`), and the deck's can move from the lead's own
   * picker, from a link or from the back button. A dropdown left showing the
   * previous answer beside a map drawing the new one is a control that lies
   * about the picture it is over.
   *
   * Assignment fires no `change` event, so this cannot loop back through the
   * listener — the same property {@link applyScale} relies on.
   *
   * **And the panel's own idea of the score with it**, which is more than the
   * dropdown: the key's first word and the framing every analysis of this map
   * runs on are read from it. A score that reads the same cells no longer
   * rebuilds the panel (`Session.render`), so this is where it learns of one —
   * even when the dropdown already shows it, because the reader picked it
   * there.
   */
  syncScoreChoice(id: string): void {
    const scores = this.options.scores
    // Only to a choice it has: a file that fell back to counts because it has
    // no such column would otherwise be left with a blank picker.
    if (scores === undefined || !scores.choices.some((choice) => choice.id === id)) return
    if (scores.current !== id) {
      this.options.scores = { ...scores, current: id }
      this.painted = null
    }
    const select = this.scoreSelect
    if (select !== null && select.value !== id) select.value = id
    if (select !== null) nameScore(select)
  }

  /**
   * Offer another list of scores, and point the picker at the one drawn.
   *
   * What the cells can be is a fact about the view as well as the file: a
   * circle ticked on the sequence on screen — by the reader, or by a first
   * open that measured it after the view was built — offers the baseline
   * along its arms, and unticked takes it away (§8.15). The declaration does
   * not rebuild the view, so the picker is told here rather than built again;
   * a list with the same entries leaves the options alone and is
   * {@link syncScoreChoice} exactly.
   */
  offerScores(choices: readonly ScoreChoice[], id: string): void {
    const scores = this.options.scores
    if (scores === undefined) return
    const same =
      scores.choices.length === choices.length &&
      scores.choices.every((choice, i) => choice.id === choices[i].id && choice.label === choices[i].label)
    if (!same) {
      this.options.scores = { ...scores, choices }
      this.painted = null
      this.scoreSelect?.replaceChildren(...choices.map(scoreOption))
    }
    this.syncScoreChoice(id)
  }

  /**
   * Say whether the cells have been through the file's weights.
   *
   * Not cosmetic. A balanced cell is a fraction, so under `log10` every value
   * in the block is *negative* — and the automatic range knows to keep them
   * only because it is told the matrix is balanced (`render/scale.ts`). A
   * companion built without this drew a blank rectangle from a range of
   * `[0, ~0]`, over data that was perfectly good, while its key called the
   * numbers counts.
   */
  setBalanced(balanced: boolean): void {
    if ((this.options.balance === true) === balanced) return
    this.options.balance = balanced
    this.painted = null
  }

  /**
   * Whether the block on screen is a turned band rather than a square.
   *
   * What the panel *found*, not what it was asked for: a block with no diagonal
   * is drawn square however the toggle is set, so the deck has to read this
   * rather than the shared setting when it is deciding what the row axis of
   * this panel means (`panels/PanelDeck.ts`).
   */
  isTurned(): boolean {
    return this.turned !== null
  }

  /**
   * How many cells each axis of the **drawn** grid has — the lock's clamp.
   *
   * The band, on a turned map, and not the square it was rotated out of. Both
   * this and {@link bpPerCell} answer questions about the grid a viewport is
   * expressed in (`panels/lock.ts`), and the viewport this panel reports is the
   * one the reader is looking at. Answering with the square while reporting the
   * band mixes two grids in one conversion: a band is `2n − 1` columns wide, so
   * a whole-band window came back as `2n` cells, was multiplied by a whole bin
   * into twice the base pairs it covers, and was then clamped back to `n` cells
   * at the far end — every turned panel of a deck showing half of what the one
   * beside it was showing, under a bar that says one navigation.
   */
  /**
   * Whether this panel has a block to be compared with.
   *
   * {@link cellCount} answers `1 × 1` for a panel that has not read one, because
   * a divisor of zero is worse than a divisor of one — but *one cell* is also a
   * legitimate answer, so the two cannot be told apart from outside. The deck's
   * lock has to: comparing a companion against a lead that is still reading
   * produced "this block spans 16.6 Mb × 16.6 Mb where the first map spans
   * 1.0 kb × 1.0 kb", which is one bin of the lead's binsize dressed up as a
   * measurement — and the sentence went on to blame the sequences.
   */
  get hasBlock(): boolean {
    return this.data !== null
  }

  cellCount(): { rows: number; cols: number } {
    const turned = this.turned
    if (turned !== null) return { rows: turned.nrows, cols: turned.ncols }
    return { rows: this.data?.nrows ?? 1, cols: this.data?.ncols ?? 1 }
  }

  /**
   * Base pairs one cell covers, after whatever pooling the read chose.
   *
   * Half a bin under a turn, on both axes, because that is what the rotated
   * lattice *is* rather than a scale chosen for it: `b1 + b2` advances by one
   * whenever either end moves by one bin (`render/rotate.ts`). The vertical
   * half-bin is a half-bin of *separation*, which is the axis a turned panel
   * has up its side — so two turned panels lock to each other in distance from
   * the diagonal, which is the only thing they could honestly share there.
   */
  bpPerCell(): number {
    return this.turned === null ? this.options.binsize : this.options.binsize * BIN_FRACTION
  }

  /**
   * Where the first cell of the block on screen sits in its sequence, in base
   * pairs, per axis — the origin the deck's lock counts a window from
   * (`panels/lock.ts`). Zero for a block that begins its sequence, which is
   * every block read whole; where a refine read its window from otherwise, so
   * two maps whose zooms read different windows are put on one place rather
   * than at one offset into two blocks. Read off the axes the picture is
   * labelled with, so it is right for a block read from a sibling rung and for
   * one pooled, whose bins are not the file's. Only the whole story on an axis
   * of one sequence: across several, {@link lockPlaces} says where each cell is.
   */
  lockOrigin(): { rows: number; cols: number } {
    const at = (axis: LocusAxis | null): number => {
      const first = axis?.segments[0]
      return first === undefined ? 0 : first.bpStart - first.unitStart * first.bpPerUnit
    }
    return { rows: this.turned === null ? at(this.locusAxes.rows) : 0, cols: at(this.locusAxes.cols) }
  }

  /**
   * Where the cells of the block on screen are, per axis, where
   * {@link lockOrigin} cannot say it: an axis of more than one sequence — the
   * whole genome, a selection — whose cells the deck's lock counts as places
   * along the sequences the view was first drawn over, laid end to end
   * (`panels/lock.ts`, `PlaceAxis`; `ui/blockAxes.ts`, `placesOnFrame`).
   *
   * An origin is where the block begins *in its sequence*, and a block a zoom
   * read inside the genome begins in one of them: the yeast deck zoomed fast
   * into the whole genome held one block from chrVII and one from chrI, and
   * counted from each block's start the two maps were put on chrVII:378 kb and
   * on chrII:148 kb, which is 378 kb into the genome.
   *
   * `null` on an axis of one sequence, which its origin and its step say
   * exactly; above bin level, where the lock counts cells; under a turn, which
   * only a single sequence has; and where cells pool several sequences.
   */
  lockPlaces(): { rows: PlaceAxis | null; cols: PlaceAxis | null } | null {
    const data = this.data
    if (data === null || data.level !== 'bin' || this.turned !== null) return null
    if ((data.contigsPerCell ?? 1) > 1) return null
    const lined = this.lined
    const { rows, cols } = this.locusAxes
    const held = this.placesHeld
    if (held !== null && held.lined === lined && held.rows === rows && held.cols === cols) return held.places
    const across = placesOnFrame(lined?.rows ?? null, rows)
    const along = placesOnFrame(lined?.cols ?? null, cols)
    const places = across === null && along === null ? null : { rows: across, cols: along }
    this.placesHeld = { lined, rows, cols, places }
    return places
  }

  /** The line each axis of the region was first drawn over: see {@link lockPlaces}. */
  private lined: { rows: FrameStretch[] | null; cols: FrameStretch[] | null } | null = null

  /** {@link lockPlaces}' answer, for the block and the line it was worked out on. */
  private placesHeld: {
    lined: { rows: FrameStretch[] | null; cols: FrameStretch[] | null } | null
    rows: LocusAxis | null
    cols: LocusAxis | null
    places: { rows: PlaceAxis | null; cols: PlaceAxis | null } | null
  } | null = null

  /**
   * The span of the block this view first drew — the region it names, read
   * whole — in the shape {@link blockSpan} answers, or `null` before one.
   *
   * What the deck's gate compares (§16.4): whether one name resolved to the
   * same length of sequence in two files is a question about the *region*. A
   * block a zoom refined is a window read inside it, and two maps whose zooms
   * read different windows were told the same name had resolved against
   * different sequences, and were let off the lock for it.
   *
   * `bpPerCell` is the cell that block was drawn at, which its span was
   * rounded up to a whole number of. The gate's tolerance is that cell and not
   * the one on screen now: a chromosome first drawn at 1.6 kb a cell spans up
   * to 1.6 kb more than it is long, and measured against the 100 bp cell a
   * zoom had since read, a companion first drawn at another grid was told the
   * same name had resolved against a different sequence (§16.4).
   *
   * Always the **square**, on a turned map too, and kept through a turn: see
   * {@link setData}'s `again`.
   */
  frameSpan(): FrameSpan | null {
    return this.framed
  }

  /** See {@link frameSpan}: set by {@link setData} for a new block, kept through every {@link regrid} and every turn. */
  private framed: FrameSpan | null = null

  /**
   * What one cell of the drawn block *is* — a stretch of a sequence, a whole
   * sequence, or a whole genome. `null` before anything has been read.
   *
   * Published because {@link bpPerCell} is only a length above bin level by
   * accident. A contig-level cell is a whole chromosome, and the number this
   * panel answers there is the file's bin size, which is a fact about the file
   * and nothing at all about the width of a cell. Everything that multiplies
   * cells by base pairs has to know which of those two worlds it is in first:
   * the deck's lock and its pointer echoes did not, and marked chromosome 3 of
   * a 5 kb map for chromosome 12 of the 1 kb map beside it (`panels/PanelDeck.ts`).
   */
  blockLevel(): 'bin' | 'contig' | 'genome' | null {
    return this.data?.level ?? null
  }

  /**
   * How much sequence each axis of the block covers, and across how many
   * sequences it was rounded to whole cells — the deck's compatibility gate
   * (§16.4, `panels/lock.ts`).
   *
   * `cells × bpPerCell` is the answer **at bin level only**, and using it
   * everywhere is what made two roll-ups of one 16-chromosome genome, at 1 kb
   * and at 5 kb, report spans of 16 kb and 80 kb and accuse each other of
   * having resolved the same names against different sequences. Above bin level
   * a cell is a whole sequence, so the length of the axis is not in the cell
   * count at all: it is in the block's **bin** extent, which an aggregate still
   * reports on the file's own grid, times the bin size — and there
   * `options.binsize` is exactly that, because a roll-up carries no
   * `binsPerCell` for {@link setResolution} to fold in.
   *
   * `sequences` is the width of the tolerance the comparison needs rather than
   * a fact anybody draws. A cell never straddles a sequence
   * (`metacooler/pooling.ts`), so an axis of N sequences rounds N last cells up
   * — the same short-last-bin allowance §3.3 makes, N times over. A one-contig
   * region view answers 1, which is the only case the old one-cell tolerance
   * was ever right for.
   */
  blockSpan(): { rows: number; cols: number; sequences: { rows: number; cols: number } } {
    const data = this.data
    // A turn only ever cuts a band out of a bin-level square, and its rows are
    // separation rather than position — both of which the cell arithmetic gets
    // right and the extent arithmetic below would not.
    if (this.turned === null) return this.squareSpan()
    const cells = this.cellCount()
    const bp = this.bpPerCell()
    return {
      rows: cells.rows * bp,
      cols: cells.cols * bp,
      sequences: {
        rows: data?.rowContigs ?? data?.rowGroups.length ?? 1,
        cols: data?.colContigs ?? data?.colGroups.length ?? 1,
      },
    }
  }

  /**
   * {@link blockSpan} of the block as read — the square, whether or not it is
   * drawn turned. Both axes are places along the genome here, which is what
   * {@link frameSpan} records: the region a view names is the square a turn
   * rotates, and the depth the band was cut to is a fact about the zoom of the
   * moment rather than about the region.
   */
  private squareSpan(): { rows: number; cols: number; sequences: { rows: number; cols: number } } {
    const data = this.data
    if (data === null || data.level === 'bin') {
      const bp = Math.max(1, this.options.binsize)
      return {
        rows: (data?.nrows ?? 1) * bp,
        cols: (data?.ncols ?? 1) * bp,
        sequences: {
          rows: data?.rowContigs ?? data?.rowGroups.length ?? 1,
          cols: data?.colContigs ?? data?.colGroups.length ?? 1,
        },
      }
    }
    const binsize = Math.max(1, this.options.binsize)
    return {
      rows: (data.rowExtent[1] - data.rowExtent[0]) * binsize,
      cols: (data.colExtent[1] - data.colExtent[0]) * binsize,
      sequences: {
        rows: data.rowContigs ?? data.rowGroups.length,
        cols: data.colContigs ?? data.colGroups.length,
      },
    }
  }

  /**
   * Show a cell window that came from outside — the deck's lock.
   *
   * The counterpart of {@link applyScale}, and separate from the panel's own
   * gestures for the same reason: a control in here announces what it did, and
   * this is what the panel is *told*. The listener still fires on the next
   * frame, because a redraw is a redraw; the lock recognises its own broadcast
   * coming back rather than this pretending it did not happen (`panels/lock.ts`).
   */
  showViewport(rows: [number, number], cols: [number, number]): boolean {
    // The return is what the lock needs, not a convenience. A panel with no
    // block cannot move and therefore will never report, and a lock that had
    // already recorded a report as owed would wait for it forever — swallowing
    // this panel's *first* genuine gesture when its block finally arrives.
    if (this.data === null) return false
    this.heatmap.showCellWindow(rows, cols)
    return true
  }

  /**
   * Read a window the deck's lock wants shown and the block on screen holds
   * only part of — in this block's cells, counted from its first as
   * {@link showViewport}'s are, and reaching below zero or past the last cell
   * (`panels/lock.ts`, `LockMember.reach`).
   *
   * Turned into absolute bins of the open map as {@link refineWindow} turns the
   * window on screen, but carried on past the block's edges rather than held
   * inside them, and handed to the refine, which clips it to the view's domain
   * and reads it. Nothing where there is no refine, and nothing above bin
   * level or where a cell holds whole sequences, as there.
   */
  reachViewport(rows: [number, number], cols: [number, number]): void {
    const listener = this.reachListener
    const data = this.data
    if (listener === null || data === null || data.level !== 'bin') return
    if ((data.contigsPerCell ?? 1) > 1) return
    // A turned map's columns are half-cells of the rotation and its rows are
    // distance from the diagonal: the window is the on-diagonal square of its
    // columns, as on screen.
    const turned = this.turned !== null
    const cellCols: [number, number] = turned ? [cols[0] * BIN_FRACTION, cols[1] * BIN_FRACTION] : cols
    const source = data.source
    let bins: { rows: Extent; cols: Extent }
    if (source !== undefined) {
      // Proportionally inside the window that was asked for, as on screen: a
      // block read from a sibling rung describes itself on that rung's grid.
      const along = (view: readonly [number, number], cells: number, into: Extent): Extent => {
        const per = Math.max(1, into[1] - into[0]) / Math.max(1, cells)
        return [Math.floor(into[0] + view[0] * per), Math.ceil(into[0] + view[1] * per)]
      }
      const across = along(cellCols, data.ncols, source.cols)
      bins = { rows: turned ? across : along(rows, data.nrows, source.rows), cols: across }
    } else {
      const k = Math.max(1, data.binsPerCell ?? 1)
      const along = (view: readonly [number, number], extent: Extent): Extent => [
        extent[0] + Math.floor(view[0] * k),
        extent[0] + Math.ceil(view[1] * k),
      ]
      const across = along(cellCols, data.colExtent)
      bins = { rows: turned ? across : along(rows, data.rowExtent), cols: across }
    }
    listener({ ...bins, screen: this.screenWidth(), fit: 1 })
  }

  /**
   * Put a stretch of genome on screen **on the diagonal**, without re-cutting the
   * block — what a bookmark means by "take me there" (§8.10).
   *
   * The distinction from opening `region=chrI:1200000-1260000` is the point of
   * the whole feature: that reads a block cut at those coordinates, so the edges
   * of the picture are the edges of the data and panning off them shows paper.
   * This is a *zoom* over a block that was read whole, so the rest of the
   * chromosome is still behind the window and one drag reaches it.
   *
   * On the diagonal because a locus is one coordinate and a contact map takes
   * two: the square a stretch cuts out of its own chromosome is the only block
   * one locus names, and it is the block the reader means. Which is the same
   * resolution {@link turnedWindow} makes for a drag across a band, arrived at
   * from the other end.
   *
   * Both presentations are served from the same window, and neither is a special
   * case of the other. A **square** map takes the window on both axes, which is
   * literally the on-diagonal square. A **turned** one takes it on the column
   * axis alone and lets the row axis follow ({@link HeatmapView.showCellSpan}):
   * up the side is distance from the diagonal, so there is no row window to ask
   * for and asking for one would pin the zoom to the band's own depth.
   *
   * `false` when the window could not be placed — no block yet, a contig this one
   * does not cover, a locus above bin level — and nothing moves when it cannot.
   * The caller's fallback is the fitted view it already has: §8.4's rule is that
   * a picture in the wrong place is worse than one at the wrong zoom, and a
   * bookmark quietly landing on another chromosome is exactly that.
   */
  showLocus(window: { contig: string; start: number; end: number }): boolean {
    if (this.data === null) return false
    const want = {
      from: { contig: window.contig, bp: window.start },
      to: { contig: window.contig, bp: window.end },
    }
    const cells = this.cellCount()
    const cols = spanOnAxis(this.locusAxes.cols, want, cells.cols)
    if (cols === null) return false
    if (this.turned !== null) {
      this.heatmap.showCellSpan([cols[0], cols[1]])
      return true
    }
    const rows = spanOnAxis(this.locusAxes.rows, want, cells.rows)
    if (rows === null) return false
    this.heatmap.showCellWindow([rows[0], rows[1]], [cols[0], cols[1]])
    return true
  }

  /**
   * The map's own values between one place and many — the row through a
   * pinned bead, for the structure cell to colour by (§25.5).
   *
   * Read out of the block the picture is drawn from, on the square axes, so
   * a bead's colour is by construction the colour of the cell it names; a
   * turned map reads the same square. `NaN` for a place off the block or in
   * an empty cell, and `null` where there is no block, no square axis, or
   * the first place is not on it. Zero I/O: the block is in hand.
   */
  contactsBetween(
    from: { contig: string; bp: number },
    to: ReadonlyArray<{ contig: string; bp: number }>,
  ): Float32Array | null {
    const data = this.data
    // The upper reading's own square where the lower triangle is another
    // reading (§5.10): a row through the bead is a row of one quantity.
    const values = this.lowerSquare === null ? this.drawn : (this.square?.values ?? this.drawn)
    const rows = this.squareAxes.rows
    const cols = this.squareAxes.cols
    if (data === null || values === null || rows === null || cols === null) return null
    const rowUnit = rows.locusToUnit(from.contig, from.bp)
    if (rowUnit === null) return null
    const row = Math.floor(rowUnit)
    if (row < 0 || row >= data.nrows) return null
    const out = new Float32Array(to.length).fill(Number.NaN)
    for (let i = 0; i < to.length; i++) {
      const at = to[i]
      const colUnit = cols.locusToUnit(at.contig, at.bp)
      if (colUnit === null) continue
      const col = Math.floor(colUnit)
      if (col < 0 || col >= data.ncols) continue
      out[i] = values[row * data.ncols + col]
    }
    return out
  }

  /**
   * Put a stretch on the **column** axis and leave the rows where they are —
   * what a tracks cell of the deck asks for when the reader pans it (§25.3).
   *
   * {@link showLocus} is for a locus, which on a square map is the on-diagonal
   * square; a stack of tracks names one axis, and moving both would take a
   * reader looking off the diagonal back onto it for having scrolled a track.
   * On a turned map the column axis is the only one there is, and the two
   * calls are the same. `false` where nothing moved, on {@link showLocus}'s
   * terms.
   */
  showLocusOnColumns(window: { contig: string; start: number; end: number }): boolean {
    if (this.data === null) return false
    const want = {
      from: { contig: window.contig, bp: window.start },
      to: { contig: window.contig, bp: window.end },
    }
    const cells = this.cellCount()
    const cols = spanOnAxis(this.locusAxes.cols, want, cells.cols)
    if (cols === null) return false
    if (this.turned !== null) {
      this.heatmap.showCellSpan([cols[0], cols[1]])
      return true
    }
    const held = this.heatmap.cellWindow()
    this.heatmap.showCellWindow(held.rows, [cols[0], cols[1]])
    return true
  }

  /**
   * The stretch of genome the picture is showing, for something that wants to
   * write it down — the *take a bookmark* button, today.
   *
   * The **column** axis, because that is the one that means position in both
   * presentations: a turned band has no row locus at all, and on a square
   * on-diagonal map the two axes are the same stretch anyway. Off the diagonal
   * they are not, and the honest answer there is still the columns — a
   * contig × contig block is a picture of two places, and a bookmark is one.
   *
   * `null` where the answer would be a guess: no block, no locus axis (a contig
   * or genome level cell is a whole sequence), or a window spanning **more than
   * one contig**. That last is a refusal rather than a truncation: a whole-genome
   * map framed across four chromosomes is not at a location, and saving its first
   * chromosome would be saving somewhere the reader is not looking.
   */
  framedRegion(): FramedRegion | null {
    if (this.data === null) return null
    const windows = this.framedWindows(this.ownAxes.cols, this.heatmap.scaleX)
    // **Two runs of one sequence is one window on a circle**, not two places: a
    // wrapped axis carries the sequence's tail and then its head, with the
    // second run a lap along (§8.15). Reported as the window a reader would
    // type — `chr:4,500,000-150,000` — and flagged, because that is a region
    // only a declared sequence accepts.
    if (windows.length === 2) {
      const [tail, head] = windows
      if (tail.contig !== head.contig || tail.segment === head.segment) return null
      return {
        contig: tail.contig,
        start: tail.start,
        end: head.end,
        length: tail.segment.contigLength,
        wrapped: true,
      }
    }
    if (windows.length !== 1) return null
    const only = windows[0]
    return only.end > only.start
      ? {
          contig: only.contig,
          start: only.start,
          end: only.end,
          // The sequence's own length travels with the window, because the two
          // callers that widen one have nowhere else to learn where it stops: a
          // region view is a window on one contig and carries no assembly.
          length: only.segment.contigLength,
        }
      : null
  }

  /**
   * The sequences the block read runs over along each axis, in axis order —
   * what a deck cell's heading says its map is on (§16.3). Off the block's own
   * runs, so in this map's own names and whatever the window on screen.
   */
  blockSequences(): { rows: string[]; cols: string[] } {
    const names = (groups: MatrixResult['rowGroups'] | undefined): string[] => [
      ...new Set((groups ?? []).map((group) => group.label)),
    ]
    return { rows: names(this.data?.rowGroups), cols: names(this.data?.colGroups) }
  }

  /**
   * Tell the stylesheet how much vertical budget the horizontal stacks take, and
   * re-measure whenever any stack changes thickness.
   *
   * The plot's size is `100vh` minus its furniture, and a stack of tracks above
   * or below it is furniture: without the properties, six tracks push the map
   * off the bottom of the window. The *vertical* stacks need no property — the
   * grid's own `max-width` takes them out of the plot's width, since a
   * percentage written here would resolve against the plot's own track and chase
   * its own tail — but they still have to be watched, because a lane appearing
   * beside the map resizes the map just as surely as one appearing under it.
   *
   * Written only when a thickness changes, because assigning a custom property
   * invalidates layout and this runs on every frame of a drag.
   */
  private syncLaneMetrics(): void {
    const next = {
      top: this.lanes.thicknessOf('top'),
      right: this.lanes.thicknessOf('right'),
      bottom: this.lanes.thicknessOf('bottom'),
      left: this.lanes.thicknessOf('left'),
    }
    const corners = { top: 0, right: 0, bottom: 0, left: 0 }
    for (const edge of LANE_EDGES) corners[CORNER_SIDE[edge]] = this.lanes.cornerOf(edge)
    const tail = this.lanes.tailBelow({ cssHeight: this.heatmap.cssSize.height, data: this.heatmap.dataRect })
    if (
      LANE_EDGES.every((edge) => next[edge] === this.laneBudget[edge]) &&
      LANE_EDGES.every((side) => corners[side] === this.cornerBudget[side]) &&
      // A hundredth of a pixel is no change: a zoom moves the foot of a map
      // whose block falls short of its plot by fractions, every frame.
      Math.abs(tail - this.laneTail) < 0.01
    ) {
      return
    }
    this.laneBudget = next
    this.cornerBudget = corners
    this.laneTail = tail
    this.writeLaneMetrics()
    // …and to whoever is laying this panel out beside others. A deck exists so
    // that N pictures of one place can be compared, and a picture inset by a
    // stack of tracks beside a picture that is not is a comparison the eye has
    // to correct for before it can start (§16).
    this.reportGeometry()
    // Re-measure *now*, in the same frame, rather than waiting for the resize
    // observer. The observer watches the grid, and the grid's width is the wider
    // of the plot and the lane below it — so a plot that has just shrunk under a
    // lane still as wide as the plot used to be leaves the grid's box unchanged,
    // the observer silent, and the two canvases permanently out of step. This is
    // the one forced layout in the draw path, and it happens only when a lane is
    // added, removed or resized.
    this.heatmap.resize()
  }

  /**
   * Reserve room on each edge that this panel's own tracks do not fill.
   *
   * A deck's promise is that its pictures are of one place and can be read
   * against each other, and that survives only if every map is the same size at
   * the same height in its cell. Once a track can be placed on one map and not
   * on the next (§16.8) that stops being free: a companion with a strip above it
   * and a lead without one draw the same window at two heights, and the eye has
   * to correct for the offset before it can start.
   *
   * So the deck reserves the *largest* stack any of its panels has on each edge
   * and hands the figure to all of them; each pads out the difference between
   * that and its own. A panel on its own is never given one, and nothing about
   * its layout changes.
   */
  setLaneFloor(floor: Record<LaneEdge, number>): void {
    if (LANE_EDGES.every((edge) => floor[edge] === this.laneFloor[edge])) return
    this.laneFloor = { ...floor }
    this.writeLaneMetrics()
    // The floor changes the plot's height budget, and the observer on the grid
    // will not see it: the grid's box is unchanged, only what is inside it.
    this.heatmap.resize()
  }

  /**
   * What this panel's own stack takes on one edge, gap included.
   *
   * Zero for an empty edge, because a stack that is not there needs no air
   * between itself and the map.
   */
  private roomOn(edge: LaneEdge): number {
    return this.stackRoom(this.laneBudget[edge], edge)
  }

  /**
   * How far this panel's own picture reaches past the map on one edge: its
   * stack ({@link roomOn}) and, under the map, the tail the stacks beside it
   * run on into ({@link laneTail}), which lengthens the map's row of the grid
   * rather than the stack's. What a deck lines its maps up by (§16.8): its
   * cells stand on their feet, so a map with a stack at its side and one
   * without stood the tail apart in height, whatever the deck reserved.
   */
  private reachOn(edge: LaneEdge): number {
    return this.roomOn(edge) + (edge === 'bottom' ? this.laneTail : 0)
  }

  /**
   * {@link roomOn} for a stack of any thickness: the figure the stylesheet would
   * be told for it, which is what a map grown into its tracks asks of a stack
   * it has not shrunk yet (`ui/MapBox.ts`, §7.2).
   */
  private stackRoom(thickness: number, edge: LaneEdge): number {
    const stack = thickness <= 0 ? 0 : thickness + LANE_GAP
    // …or the corner on that side, where a stack's names run out wider than
    // the stack beside it (§8.8): the grid's track is the wider of the two.
    return Math.max(stack, this.cornerBudget[edge])
  }

  /**
   * Tell the stylesheet what the stacks cost, this panel's own and the deck's.
   *
   * Two mechanisms, because room above the map does not cost the same thing as
   * room beside it. The **padding** is where the reserved room physically is,
   * which is what puts every picture at the same height in its cell. The two
   * custom properties are the *height budget* the square is computed from —
   * `.heatmap-wrap` is `100vh` minus its furniture — and they carry the deck's
   * figure rather than this panel's, because two squares computed from two
   * different budgets come out two different sizes however they are padded.
   */
  private writeLaneMetrics(): void {
    for (const edge of LANE_EDGES) {
      const pad = Math.max(0, this.laneFloor[edge] - this.reachOn(edge))
      this.grid.style.setProperty(`--lane-pad-${edge}`, `${pad}px`)
    }
    this.grid.style.setProperty(
      '--lane-top',
      `${Math.max(this.roomOn('top'), this.laneFloor.top)}px`,
    )
    this.grid.style.setProperty(
      '--lane-bottom',
      `${Math.max(this.roomOn('bottom'), this.laneFloor.bottom)}px`,
    )
    // **And the box fitted to what they leave** (§7.2). The two stacks above and
    // under the map are taken out of the height budget the box is fitted to
    // (`--map-budget`), and the grid's own box does not move when the map gives up
    // exactly the height a lane took — so the observer is silent and nothing
    // re-fitted it. A track grown under the map left the map at its old width
    // under a ceiling that had come down, a rectangle by accident, until the next
    // touch of an edge measured the room again and snapped it back to a smaller
    // square. Every change to the budget comes through here, so the square
    // follows it: it gives up both sides at once.
    this.box.refit()
  }

  /**
   * Put each stack's controls where the paint says they go.
   *
   * The offset converts a lane canvas's own pixels into the grid's, which is what
   * the layers are positioned against — `offsetLeft`/`offsetTop` carry the grid
   * gap and the canvas's own margin with them, so nothing here has to know that
   * `.lane-bottom` sits four pixels down.
   */
  private syncLaneControls(): void {
    for (const [edge, controls] of this.laneControls) {
      const canvas = this.lanes.canvasFor(edge)
      const strip = this.stripControls.get(edge)
      const drawn = this.lanes.stripDrawnOn(edge)
      if (canvas.classList.contains('hidden')) {
        controls.clear()
        strip?.clear()
        continue
      }
      const offset = { left: canvas.offsetLeft, top: canvas.offsetTop }
      controls.sync(this.lanes.marksOn(edge), offset)
      // In the stack's own pixels too, though most of it is drawn over the
      // corner beside it: the corner continues the stack's canvas (§8.8).
      if (drawn === null) strip?.clear()
      else strip?.sync(drawn.cells, drawn.heads, offset)
    }
  }

  private emitClick(cell: Cell): void {
    if (this.data === null) return
    // A picking mode owns the click outright. Navigating *and* placing would put
    // the mark on a view the reader can no longer see. The mode stays on after
    // the mark is placed: it ends when the card or Escape says so, not when a
    // click lands.
    //
    // Including a mode that has no use for a click: a form waiting for a box
    // swallows one rather than letting it navigate, because a press that did not
    // travel is a drag the reader gave up on, not a request to go somewhere.
    const picking = this.picking
    if (picking !== null) {
      const point = this.locusOf(cell)
      if (point !== null) picking.point?.(point)
      return
    }
    // Through the square, for the readout's reason: a turned cell's row is a
    // separation, and a view asked to open "the block at row 3" of a band would
    // be handed whichever sequence sits three bins from the diagonal.
    const square = this.squareCell(cell)
    this.options.onCellClick?.(
      square,
      {
        row: groupAt(this.data.rowGroups, square.row),
        col: groupAt(this.data.colGroups, square.col),
      },
      // The same runs the tooltip names the genome from, so what a click opens
      // and what the pointer said it was over cannot come apart.
      {
        row: groupAt(this.data.rowGenomes, square.row)?.label,
        col: groupAt(this.data.colGenomes, square.col)?.label,
      },
    )
  }

  /**
   * Resolve a dragged box to one block per axis, and hand it on.
   *
   * Each axis is resolved through the block the *anchor* sits in on that axis —
   * where the drag began, which is what says which sequence the box is of when
   * it overruns a boundary — and clamped to that block. A box in the trans
   * corner therefore comes back naming both sequences, and the view opens their
   * intersection.
   */
  /**
   * The two spans a drag covers, as the chips on the box write them.
   *
   * Through the same `axisSelection` the *release* commits to, so what the
   * numbers promise is what opens — including the clamp to the sequence's own
   * length, which is what stops a box overrunning a short last bin and naming a
   * coordinate the reader would refuse.
   */
  /**
   * The window on screen as a locus, for a surface that has one axis.
   *
   * What the 1D browser opens at when the map is put down: the row axis, since
   * on the diagonal it is also the column axis and off it the rows are the ones
   * the reader's eye follows down the page. `undefined` where the answer would
   * be a lie — several sequences at once, or a level at which a cell is a whole
   * sequence — and there the browser opens on the whole genome, which is that
   * picture's own analogue of a whole-file map.
   */
  framedLocus(): string | undefined {
    const windows = this.framedWindows(this.ownAxes.rows, this.heatmap.scaleY)
    const only = windows.length === 1 ? windows[0] : undefined
    return only === undefined ? undefined : formatLocus(only)
  }


  /**
   * The stretches of sequence one axis currently shows, on bin edges.
   *
   * The domain is floored and ceiled to whole *units* of the axis, which on a
   * square map is a bin and on a **turned** one is half of one: the rotated
   * lattice counts in half bins (`render/rotate.ts`) and the last bin's right
   * half has no column to be ceiled up to, so the same block came out
   * `IV:1,000,001-1,399,500 · 399.5 kb` turned and `-1,400,000 · 400.0 kb`
   * square — 400 bins of 1 kb reported as 399.5 kb, which is an arithmetic a
   * reader checks. So the window is snapped to the file's own bins afterwards,
   * which is a no-op on every square map and the missing half bin on a band.
   */
  private framedWindows(axis: LocusAxis | null, scale: Scale): LocusWindow[] {
    if (axis === null) return []
    const [d0, d1] = scale.domain
    const lo = Math.max(0, Math.floor(d0))
    const hi = Math.min(axis.unitEnd, Math.ceil(d1))
    if (!(hi > lo)) return []
    return axis.windows([lo, hi]).map((window) => ({
      ...window,
      start: this.snapToBin(window.start, 'down'),
      // Never past the sequence's own end, which `LocusAxis.windows` has
      // already clamped to and which is not on a bin edge when the last bin is
      // short.
      end: Math.min(window.segment.contigLength, this.snapToBin(window.end, 'up')),
    }))
  }

  /**
   * The window on screen, read off the scales the pan and the zoom write.
   *
   * Bin-aligned, because the cells are: what is reported is the window drawn
   * rather than the fractional domain the transform happens to hold. Empty above
   * bin level, where a cell is a whole sequence and a coordinate inside one
   * would be an invention — and empty on an axis whose runs carry no length,
   * which is the same refusal `axisCoordsFor` makes about its ticks.
   */
  private viewPhrase(): string {
    return framedPhrase(
      this.framedWindows(this.ownAxes.rows, this.heatmap.scaleY),
      this.framedWindows(this.ownAxes.cols, this.heatmap.scaleX),
    )
  }

  /**
   * Say that the window is already named in a heading above this panel.
   *
   * The region view's bar printed the locus three times over: as its own `h2`,
   * inside the box beside it, and again in the summary line between the two —
   * `IV:1,000,001-1,400,000` at the top left, in the middle of the sentence
   * under it, and in the box at the top right, all on one bar and all the same
   * string. The summary's own contribution is the *span*, which is the one thing
   * the heading does not say.
   *
   * Set from outside rather than inferred, because this panel does not know what
   * is drawn above it: the same panel is a cell of a deck with no heading of its
   * own, and there the locus is the only place the window is written down.
   */
  setWindowNamedAbove(named: boolean): void {
    this.windowNamedAbove = named
  }

  /** See {@link setWindowNamedAbove}. */
  private windowNamedAbove = false

  /**
   * The summary's own half of the window: the span, where a heading above has
   * already named the place, and the whole phrase otherwise.
   *
   * Only where the two would be *identical*, which is the on-diagonal single
   * window the heading can name. A genome pair, a `contig × contig` block and a
   * multi-sequence frame each say something the heading does not, so they are
   * printed whole.
   */
  private viewNoteText(phrase: string): string {
    if (!this.windowNamedAbove) return phrase
    const heading = this.options.headingLocus?.() ?? null
    if (heading === null || heading === '') return phrase
    return phrase.startsWith(`${heading} · `) ? phrase.slice(heading.length + 3) : phrase
  }

  /**
   * The window a drag over a **turned** map names, in the square block's cells.
   *
   * A band on a turned map is a stretch of the genome and nothing else — up the
   * side is distance from the diagonal, which bounds no window — so what the
   * gesture asks for is the on-diagonal square that stretch cuts out: the same
   * range on both axes, which is exactly what `Shift` gives on a square map
   * (`render/heatmap.ts`'s diagonal lock). Turning it on is therefore not a
   * second gesture to learn; it is the only one of the two that still means
   * anything, and it is what the drag falls back to.
   *
   * The arithmetic is the rotation's, halved: a turned column is half a bin, so
   * a column index divided by two is a bin index into the block the band came
   * out of. `null` where the block is not turned, which is the caller's cue that
   * the ordinary two-axis resolution applies.
   */
  private turnedSpan(box: SelectionBox): [number, number] | null {
    const data = this.data
    if (this.turned === null || data === null) return null
    return binsForColumns(box.cols, Math.min(data.nrows, data.ncols))
  }

  /** One axis of a turned drag, resolved through the block's single sequence. */
  private turnedAxisSelection(box: SelectionBox): SelectedAxis | null {
    const data = this.data
    const span = this.turnedSpan(box)
    if (data === null || span === null) return null
    // `isTurnable` has already refused any block spanning more than one, so the
    // run the span starts in is the run the whole of it is in.
    const group = groupAt(data.rowGroups, span[0])
    return group === undefined ? null : this.axisSelection(group, span, data.rowExtent[0])
  }

  private describeSelection(box: SelectionBox): SelectionText | null {
    const data = this.data
    // Above bin level a cell *is* a contig or a genome, and the axis labels
    // already name it: a base pair inside one would be an invention.
    if (data === null || data.level !== 'bin') return null
    if (this.turned !== null) {
      // One set of chips, on the axis that has coordinates. The band is the full
      // height of the plot, so a second column of numbers beside it would be
      // labelling the panel rather than the selection.
      const only = this.turnedAxisSelection(box)
      return only === null ? null : { rows: null, cols: spanText(only) }
    }
    const rowGroup = groupAt(data.rowGroups, box.anchor.row)
    const colGroup = groupAt(data.colGroups, box.anchor.col)
    const rows = rowGroup === undefined ? null : this.axisSelection(rowGroup, box.rows, data.rowExtent[0])
    const cols = colGroup === undefined ? null : this.axisSelection(colGroup, box.cols, data.colExtent[0])
    if (rows === null && cols === null) return null
    return { rows: rows === null ? null : spanText(rows), cols: cols === null ? null : spanText(cols) }
  }

  private emitSelection(box: SelectionBox): void {
    const emit = this.options.onSelectRegion
    const data = this.data
    if (emit === undefined || data === null) return
    if (this.turned !== null) {
      const span = this.turnedAxisSelection(box)
      if (span === null) return
      // The same window on both axes, and `diagonal` says so: a turned map is
      // one sequence against itself, so the region a band names is the square it
      // was rotated out of — which is the on-diagonal selection, arrived at
      // without the reader having to hold anything down for it.
      emit({
        rows: span,
        cols: span,
        diagonal: true,
        level: data.level,
        anchor: this.squareCell(box.anchor),
      })
      return
    }
    const rowGroup = groupAt(data.rowGroups, box.anchor.row)
    const colGroup = groupAt(data.colGroups, box.anchor.col)
    if (rowGroup === undefined || colGroup === undefined) return

    const level = data.level
    const sameBlock = rowGroup.label === colGroup.label && rowGroup.start === colGroup.start
    if (level !== 'bin') {
      // A cell *is* the unit here, so same block is the whole of same window.
      emit({
        rows: { label: rowGroup.label },
        cols: { label: colGroup.label },
        diagonal: sameBlock,
        level,
        anchor: box.anchor,
      })
      return
    }
    const rows = this.axisSelection(rowGroup, box.rows, data.rowExtent[0])
    const cols = this.axisSelection(colGroup, box.cols, data.colExtent[0])
    if (rows === null || cols === null) return
    emit({ rows, cols, diagonal: sameBlock && onDiagonal(box), level, anchor: box.anchor })
  }

  /**
   * One axis of a selection: the block, and the base pairs of it the box covers.
   *
   * The last bin of a contig is usually a short one, so the bin arithmetic runs
   * past the end of the sequence — `VII` at 2 kb is 546 bins, which is
   * 1,092,000 bp against a chromosome of 1,090,940 — and the region built from
   * that is refused as out of bounds by the very reader that would open it. The
   * contig's own length has the last word wherever the reader has sent one.
   */
  private axisSelection(
    group: AxisGroup,
    span: [number, number],
    blockStart: number,
  ): SelectedAxis | null {
    const lo = Math.max(span[0], group.start)
    const hi = Math.min(span[1], group.end)
    if (!(hi > lo)) return null
    const binsize = this.options.binsize
    const start = Math.max(0, bpWithin(group, lo, blockStart, binsize))
    const raw = bpWithin(group, hi, blockStart, binsize)
    const end = group.unitLength === undefined ? raw : Math.min(raw, group.unitLength)
    return { label: group.label, range: [start, end] }
  }

  /**
   * The place under the pointer, for whatever is not a map (§25.4).
   *
   * Two loci ordinarily — a contact is a pair, and the structure cell lights
   * both of its beads and draws the chord between them. **One** while the span
   * modifier is held, because that is the gesture the reader is in the middle
   * of: the crosshair has already stood up as a single line and the readout has
   * already stopped naming a contact, so a model still joining two beads is the
   * one surface left answering the question the pointer stopped asking. The one
   * place is the position along the diagonal, which is what the line is drawn
   * at and what the readout names.
   */
  private hoverPlaceFor(cell: Cell | null, span: boolean): HoverPlace | null {
    if (cell === null || this.data === null) return null
    if (span) {
      const along = alongAxis(this.squareCell(cell))
      const one = cellLoci(this.squareAxes, null, { row: along, col: along })
      return one === null
        ? null
        : { loci: [{ contig: one.rows.contig, bp: Math.round(one.rows.bp) }], source: HOVER_SOURCE_MAP }
    }
    const at = this.locusOf(cell)
    return at === null
      ? null
      : {
          loci: [
            { contig: at.rows.contig, bp: at.rows.bp },
            { contig: at.cols.contig, bp: at.cols.bp },
          ],
          source: HOVER_SOURCE_MAP,
        }
  }

  private describe(cell: Cell | null, at?: { x: number; y: number; span?: boolean }): void {
    // Recorded whatever happens: the lanes continue the crosshair through the
    // hovered column, and they can only do that if they are told it has moved.
    const moved =
      (this.hoverCell === null) !== (cell === null) ||
      (cell !== null && this.hoverCell !== null && (cell.row !== this.hoverCell.row || cell.col !== this.hoverCell.col))
    this.hoverCell = cell
    if (moved && this.lanes !== null && getPlotOptions().crosshair) this.schedule()
    // The deck puts a small mark at the same place on every other panel, so it
    // has to be told on every move — including the move off the edge, which is
    // what takes the other panels' marks away with the pointer.
    if (moved) this.hoverListener?.(cell === null ? null : { row: cell.row, col: cell.col })
    // …and the *place*, for whatever is not a map: a structure cell lights the
    // beads at both ends of the contact under the pointer (§25). Published as
    // loci rather than cells because a bead has no cell to be converted into,
    // and through the square block so a turned map names the contact it is
    // over rather than a band row and a half-bin.
    if (moved) setHoverPlace(this.hoverPlaceFor(cell, at?.span === true))
    // …and what it is over, in words: on the status line and on the card.
    this.readout.describe(cell, at)
  }
}

/**
 * Whether two resolved scales would paint the same legend.
 *
 * Every field the colourbar reads, and nothing else — a change of matrix with
 * an identical scale draws an identical bar.
 */
function sameColorScale(a: ColorScale, b: ColorScale | null): boolean {
  return (
    b !== null &&
    a.vmin === b.vmin &&
    a.vmax === b.vmax &&
    a.transform === b.transform &&
    a.colormap === b.colormap &&
    a.balanced === b.balanced
  )
}

/** Whether two windows in bins are the same window — the view has not moved between them. */
function sameRefineWindow(a: RefineView, b: RefineView): boolean {
  return a.rows[0] === b.rows[0] && a.rows[1] === b.rows[1] && a.cols[0] === b.cols[0] && a.cols[1] === b.cols[1]
}

/** The width below which the plot takes the whole column; `styles.css` agrees. */
const NARROW_QUERY = '(max-width: 34rem)'

/** The whole cells of an axis of `count` a view's window covers, `per` drawn cells to one. */
function cellsIn(window: readonly [number, number], per: number, count: number): Extent {
  const lo = Math.max(0, Math.min(count, Math.floor(window[0] * per)))
  const hi = Math.max(lo, Math.min(count, Math.ceil(window[1] * per)))
  return [lo, hi]
}

/** `rows` × `cols` of `block`, copied, as a block of its own. */
function subBlock(block: DenseMatrix, rows: Extent, cols: Extent): DenseMatrix {
  const nrows = rows[1] - rows[0]
  const ncols = cols[1] - cols[0]
  const values = new Float32Array(nrows * ncols)
  for (let r = 0; r < nrows; r++) {
    const from = (rows[0] + r) * block.ncols + cols[0]
    values.set(block.values.subarray(from, from + ncols), r * ncols)
  }
  return {
    nrows,
    ncols,
    values,
    rowExtent: [block.rowExtent[0] + rows[0], block.rowExtent[0] + rows[1]],
    colExtent: [block.colExtent[0] + cols[0], block.colExtent[0] + cols[1]],
  }
}

/** How far inside the plot frame the key sits, in CSS pixels. */
const KEY_INSET = 6

/**
 * How long a wait lasts before the spinner shows ({@link MatrixPanel.showWaiting}).
 * Long enough that a read out of the chunk cache is silent, short enough that a
 * real one is announced before the reader wonders.
 */
const WAIT_SHOWS_AFTER_MS = 140

/**
 * How long a moved view stands still before an automatic range follows it off
 * the diagonal ({@link MatrixPanel.followOffDiagonal}): past the gaps between
 * a drag's frames and a wheel's notches, so a range is measured once per
 * gesture rather than under a reader's hand.
 */
const OFF_DIAGONAL_SETTLE_MS = 250

/**
 * The narrowest picture the key may stand on, in CSS pixels.
 *
 * The key's own `max-width` — 14 rem, about 224 px — plus its inset: below
 * that the box is wider than the plot it is a key to, which is a legend with
 * the data behind it rather than beside it. Stated here rather than measured,
 * because the answer must not depend on how much text this particular key
 * happens to hold.
 */
const KEY_MIN_PLOT = 240

/**
 * Watch a media query, calling back with its state now and on every change.
 * Returns the teardown.
 */
function watchMedia(query: string, onChange: (matches: boolean) => void): () => void {
  const media = window.matchMedia?.(query)
  if (media === undefined) return () => {}
  const listener = (): void => onChange(media.matches)
  media.addEventListener?.('change', listener)
  onChange(media.matches)
  return () => media.removeEventListener?.('change', listener)
}

