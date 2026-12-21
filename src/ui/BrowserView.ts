/**
 * The 1D genome browser: tracks along a genome, with no contact map under them.
 *
 * Everything it draws is drawn by code that already existed — `render/tracks.ts`
 * for a bigWig, `render/features.ts` for a gene model or a peak set, both
 * through the same {@link LaneFrame} the lanes beside a heatmap use, and both
 * addressed through the same {@link LocusAxis} (§8.4). What is new is only the
 * coordinate system underneath: instead of an axis of matrix bins, the axis is
 * the whole assembly laid end to end, one unit per base pair
 * (`genome/assembly.ts`). One mapping, two entry points; a track cannot be drawn
 * at two positions because there is only one thing that knows where a base pair
 * is.
 *
 * That is also why every gesture the heatmap has works here without being
 * reinvented: a drag pans, Option-drag selects a range to zoom into, the wheel
 * zooms about the pointer, a double click fits, two fingers pinch. The one
 * gesture that is this view's own is ⌘-scroll over a lane, which raises or lowers
 * *that track's* ceiling — the thing a reader reaches for constantly in a genome
 * browser and which has no analogue on a map.
 */

import { madeOf } from './synthetic'
import { attributeSettingsFor, type AttributeSettings } from '../annotations/attributeSettings'
import { sortedBy } from '../annotations/attributeVerbs'
import { openAttributeMenu } from './attributeMenu'
import { AttributesCard } from './AttributesCard'
import {
  layoutKey,
  paintKey,
  paintStrip,
  planStrip,
  StripControls,
  type StripKey,
  type StripPlan,
} from './AttributeStrip'
import { BaseCache } from '../annotations/bases'
import { featureLabel, featureRange } from '../annotations/featureset'
import { findFeatures, hitLabel, hitLocus, paddedSpan } from '../annotations/search'
import {
  OVERLAY_DIM,
  extentFor,
  planStack,
  resolveGroupExtents,
  type GroupSettings,
  type StackSlot,
} from '../annotations/groups'
import { SampleCache } from '../annotations/samples'
import type { AnnotationStore } from '../annotations/store'
import type { AnnotationClient } from '../annotations/worker/client'
import {
  colormapOf,
  nestsAsRibbons,
  stacksAsHeatmaps,
  drawnFromSamples,
  hasAMovableAxis,
  laneLabelOf,
  readsOf,
  scaleOf,
  unitOf,
  searchesByName,
  translationOf,
} from '../annotations/types'
import { READING_FRAMES, codonAt, frameName, type ReadingFrame } from '../annotations/codons'
import { ReadCache } from '../annotations/reads'
import {
  packPile,
  pileBands,
  rowsAcross,
  type PileLayout,
  drawReads,
  MOD_INK,
  modsNear,
  pileDetail,
  READ_ROW,
  READ_ROW_GAP,
  readAt,
  readColoursFor,
  readRungFor,
  rowsFor,
  type ReadRung,
} from '../render/alignments'
import { barLimitsOf } from '../render/barchart'
import { drawSashimi, junctionsOfSamples } from '../render/sashimi'
import { featureColouring } from '../render/featureInk'
import { featuresOf } from '../annotations/fields'
import type {
  AnnotationEntry,
  AnnotationKind,
  BaseRegion,
  FeatureSet,
  ReadPile,
  ReadWindow,
  TrackSampleSet,
} from '../annotations/types'
import { combineSamples } from '../annotations/derived'
import {
  assemblyAxis,
  findContig,
  formatLocus,
  formatPosition,
  lengthsAreExact,
  parseLocus,
  rangeToUnits,
  unitsToRange,
  unitsWithinOneContig,
  type Assembly,
  type LocusRange,
} from '../genome/assembly'
import type { SequenceSelection } from '../genome/selection'
import {
  RULER_FONT,
  TICK_FONT,
  drawAnchor,
  drawArcs,
  drawBoundaries,
  drawGuide,
  drawRuler,
  drawSelection,
  rulerHeightFor,
  type RulerBand,
} from '../render/browser'
import {
  orderedSpan,
  rectSpans,
  type ManualMark,
  type ManualPoint,
  type ManualStore,
} from '../annotations/manual'
import { MARK_REACH } from '../render/overlays'
import {
  getTextScale,
  scaleFont,
  scaleLength,
  subscribeTextScale,
  textScaleField,
} from './textScale'
import {
  LABEL_BAND,
  drawFeatures,
  featureAt,
  featureCaption,
  featureLayoutFor,
  glyphExtentOf,
  glyphExtentOfRow,
  layoutFeatures,
  type FeatureLayout,
} from '../render/features'
import {
  laneBand,
  laneBands,
  MARK_WASH,
  BORDER_PILL_ACROSS,
  GRIP_ROOM,
  GROUP_BAR,
  GROUP_FONT,
  borderPillAlong,
  clipLane,
  drawBorderPill,
  drawGrip,
  drawGroupBars,
  gripAcross,
  gripBox,
  groupRuns,
  laneRect,
  laneText,
  snapTo,
  withinGrip,
  type LaneFrame,
} from '../render/lane'
import {
  drawLaneLabel,
  labelEndFor,
  positionLabel,
  type LabelBox,
  type LaneLabelBoxes,
  type LaneLabelSpec,
  type LaneLabelStyle,
  type LimitBox,
  type NameBox,
  progressDetail,
} from '../render/laneLabel'
import { bpAt, strandOf, type LocusAxis, type LocusWindow } from '../render/locus'
import { axisThroughEdit } from '../edit/axis'
import { stretchInFile } from '../edit/places'
import type { EditedAssembly } from '../genome/edit'
import { WAS_MAX, basesFromText, changesOf, type EditMark, type EditedReference, type SequenceStep } from '../genome/sequenceEdit'
import type { SequenceEditHost } from '../state/sequenceEdit'
import { caretAt, editForKey, isBaseKey, pasteAt, spotStretch, type EditSpot } from './sequenceEditing'
import { SequenceFind, type FoundHit } from './sequenceFind'
import { editedFasta, editsVcf, openedNames } from './sequenceExport'
import { VERSION } from '../version'
import type { MapId } from '../annotations/placement'
import { setHoverPlace } from './hoverLocus'
import { Scale } from '../render/scale'
import { drawLogo, logoScale } from '../render/logo'
import { basesAreDrawable, baseAt, drawSequence } from '../render/sequence'
import {
  FRAME_ROW,
  TICKS_MAX_BASES_PER_PIXEL,
  drawFrames,
  frameAtAcross,
  frameRows,
  framesRungFor,
  framesThickness,
  type FramesRung,
} from '../render/frames'
import {
  ceilingFactor,
  drawLogRules,
  drawLogWords,
  drawPending,
  drawTrack,
  drawTrackScaling,
  formatScaledLimit,
  logAxisTicks,
  type LogTick,
  nudgedLimits,
  profileOf,
  resolveLimits,
  scaledTo,
  type PixelProfile,
  laneNote,
} from '../render/tracks'
import { button, el, fmt } from './dom'
import { codonStretch, copyStretch, stretchBetween, type SequenceStretch } from './sequenceCopy'
import { GroupsCard } from './GroupsCard'
import {
  CEILING_MODIFIER,
  CEILING_STEP,
  DRAG_SLACK,
  LaneControls,
  type LaneMark,
} from './LaneControls'
import { LaneEditor, tabAlong, type EditorAt, type TabStop } from './LaneEditor'
import { Modal } from './Modal'
import { openFeatureDialog } from './FeatureDialog'
import { openReadDialog } from './ReadDialog'
import { noteModCodes } from './modCodes'
import { modLabel, modName, modStateOf } from '../annotations/bam/basemods'
import { FLAG } from '../annotations/bam/format'
import {
  NAME_COLUMN_DEFAULT,
  clampNameColumn,
  readNameColumn,
  writeNameColumn,
} from './nameColumn'
import {
  LANE_MIN_SIZE,
  fieldPair,
  heightThatFills,
  laneSize,
  setTrackHeight,
  smallestLaneSize,
  stepperField,
  trackHeightField,
} from './trackControls'
import {
  EXPORT_DPI_CHOICES,
  EXPORT_FORMATS,
  canvasToPng,
  captionStamp,
  copyPicture,
  copyPngToClipboard,
  copyTextToClipboard,
  chooseSaveTarget,
  exportBaseName,
  fileStamp,
  largestDpiThatFits,
  scaleForDpi,
  type ExportFormat,
  type SaveTarget,
} from './export'
import { locusText, type PickHandlers } from './mapPick'
import { VectorPage } from './vector'
import type { CellFigure } from '../panels/deckFigure'
import { KEYS, isTypingTarget, keyLabel, matchesKeys, shiftKey, wantsTextCopy, withKey } from './commands'
import { messageToast } from './toast'
import { exportRow } from './exportRow'
import { fitPlaceholder, locusPlaceholder, searchKey } from './SearchBox'
// The map's own zoom steps and the button that draws one. §26.6: one bar shape
// for every locus bar, so the browser's four buttons *are* the region bar's.
import { ZOOM_STEPS, zoomButton } from './RegionView'
import { revealTrack } from './revealTrack'
import { cardTitle, iconButton, setPressed } from './icons'
import {
  CROSSHAIR_COLOR,
  SELECTION_CHIP,
  SELECTION_FONT,
  SELECTION_PAD,
} from '../render/heatmap'
import { everyTrackOpacityField } from './AnnotationCard'
import { laneMenuFeature, openLaneMenu } from './laneMenu'
import { FIGURE_BACKGROUND, readCanvasPalette } from './canvasPalette'
import type { DeckExport } from './MatrixPanel'
import { marksMenu } from './marksMenu'
import { openMenu, type MenuItem } from './Menu'
import { endCarry, landingAt, startCarry, type LaneCarry, type LaneLanding } from './laneCarry'
import {
  PLOT_OPTION_ICONS,
  PLOT_OPTION_KEYS,
  PLOT_OPTION_LABELS,
  TRACK_OPTIONS,
  getPlotOptions,
  setPlotOption,
  subscribePlotOptions,
  type PlotOptionKey,
} from './plotOptions'
import { captionField, getExportPrefs } from './exportPrefs'
import { setReadout } from './readout'
import { Surface } from '../perf/rendered'
import {
  alongOf,
  cameraOf,
  drawBodyAnchor,
  drawChromosome,
  drawChromosomeNames,
  drawKaryotypeSelection,
  drawRuleAcross,
  drawTransArcs,
  drawWashAcross,
  drawWindowPlace,
  KARYOTYPE_PAD,
  laneIndexAt,
  layoutKaryotype,
  middleOf,
  onSequence,
  panBy,
  placeAt,
  REST_CAMERA,
  zoomAbout,
  type ChromosomePaint,
  type ChromosomePlace,
  type KaryotypeCamera,
  type KaryotypeLayout,
  type KaryotypeOptions,
  type KaryotypeOrientation,
  type KaryotypeSequence,
} from '../render/karyotype'
import {
  DEFAULT_IDEOGRAM_LOOK,
  IDEOGRAM_GAP,
  IDEOGRAM_LENGTH,
  IDEOGRAM_WIDTH,
  type IdeogramLook,
  type IdeogramSettings,
} from '../state/ideogramLook'
import { devFeature } from '../state/devFeatures'
import { iscnName } from '../annotations/cytoband'
import { contigIndexOf } from '../genome/naming'
import { rampCss, TRACK_TINT_RAMP } from '../structure/colour'
import { ideogramSwitch, pictureRow } from './ideogramSwitch'
import { drawKey, KEY_METRICS, measureKey } from '../render/legend'
import { noteDrawnLimits } from './drawnLimits'
import { colormapCss } from '../render/colormaps'

/** Gap between two stacked lanes, in CSS pixels. Same as beside the map. */
const LANE_GAP = 4
/**
 * The room the stack bar takes under the last lane, on screen: its seven
 * pixels, one either side, clear of the last lane's own border, which a lane
 * keeps for resizing itself ({@link LANE_GRIP} past its foot).
 */
const STACK_BAR_ROOM = 10
/** How far one press of an arrow key on the stack bar moves the stack's foot, in pixels. */
const STACK_KEY_STEP = 24
/** How close to a lane's lower border counts as being on it. */
const LANE_GRIP = 4
/**
 * How close to the name column's edge counts as being on it.
 *
 * The same four pixels a lane's border takes, and for the same reason: a border
 * is a line, and a line is not something a hand can be asked to hit.
 */
const COLUMN_GRIP = 4
const LANE_FONT = '10px system-ui, sans-serif'
/**
 * The value range under a track's name.
 *
 * Bigger than the rest of the small print on a lane, because it is the only
 * part of it a reader *uses*: it is the axis every value on the track is read
 * against, and it is a text box. Ten pixels was small enough that finding the
 * caret in it was aiming.
 */
const RANGE_FONT = '11.5px system-ui, sans-serif'
/** The bar under a lane's name while its read is on its way, and its thickness. */
const PROGRESS_WIDTH = 56
const PROGRESS_THICKNESS = 3
/**
 * The track name, which is the one word on a lane a reader looks for.
 *
 * Bigger than everything else drawn on the lane and heavier, because in a
 * browser the name is what identifies the row — the value range beside it is a
 * fact about the axis and belongs in the small print, not at the same weight.
 */
const NAME_FONT = '600 12px system-ui, sans-serif'
/**
 * The residues of a sequence lane.
 *
 * Not a monospace, though a column of letters is the one place it would be the
 * reflex: every glyph here is placed individually at the centre of its own base,
 * so nothing is gained by their all being the same width — and the page's own
 * face keeps a lane of bases looking like part of the same drawing as the names
 * above them.
 */
const BASE_FONT = '600 11px system-ui, sans-serif'
/**
 * The amino acids in a reading frame's codons, and the frames' names (§8.8):
 * a size under the residues', since a row is twelve pixels and not a lane.
 */
const FRAME_FONT = '600 9.5px system-ui, sans-serif'
/** Milliseconds within which a second click is a double click. */
const DOUBLE_CLICK_MS = 250
/** Smallest window the browser will zoom to: forty bases fill a wide screen. */
const MIN_SPAN = 40
/**
 * The ink an edit of the bases is marked in (§8.8): a purple no base, no state
 * and no selection takes, so a mark in it says one thing — *not as the file has
 * it* — beside the four bases' colours and the selection's blue.
 */
const EDIT_INK = '#8a3ffc'
/** Pixels a base takes for a find's hit to be read where it is, letters and all (§8.8). */
const FIND_LEGIBLE_PX = 6
/** …and the pixels a base is given when the window moves to show one. */
const FIND_SHOW_PX = 11
/** The most letters selected that ⌘F takes into its box as the query. */
const FIND_SEED_MAX = 200
export interface BrowserViewProps {
  assembly: Assembly
  store: AnnotationStore
  client: AnnotationClient
  /**
   * The edited assembly the session is drawn through, where it is drawn
   * through one (§27.7): the axis is then the edited sequences, and the tracks
   * — which are in the file's — are fetched and drawn through
   * {@link BrowserView.trackAxis}. `null` or absent for the file as it is.
   */
  edited?(): EditedAssembly | null
  /**
   * The reader's edit of the reference's bases (§8.8), where this browser may
   * make one: a session with no map. The axis is then the edited sequences, at
   * their edited lengths; the edited reference's letters are drawn on it as
   * the worker answers them, and every other track is drawn through the edit
   * to the file's coordinates, as {@link edited} draws them. Absent or `null`
   * where nothing here may be edited.
   */
  sequenceEdit?: SequenceEditHost | null
  /**
   * Which of the assembly's sequences are on the axis.
   *
   * Shared with the Sequences card rather than owned here, because both are
   * views of one decision: the card is where it is made and this is where it is
   * *visible*, and a copy on either side is a copy that can disagree.
   */
  selection: SequenceSelection
  /** The window to open at, from the view state. Absent means the whole genome. */
  locus?: string
  /** The view moved; the hash follows. `undefined` is the whole genome. */
  onLocusChange(locus: string | undefined): void
  /**
   * Whether `+` and `−` zoom this browser while it has the focus. Absent is yes.
   *
   * `false` in a deck's tracks cell (`panels/TracksPanel.ts`), where the two
   * keys are the deck's resolution (`KEYS.coarser`, `KEYS.finer`) and are heard
   * on the window: a cell that zoomed on them as well would answer one
   * keystroke twice. A browser of its own has no resolution to step, and keeps
   * the 3× pair on them (§5.4).
   */
  zoomKeys?: boolean
  /**
   * How each group is drawn and scaled, for this file.
   *
   * The session's, not this view's: a group made here is the same group beside
   * the map, so the two surfaces are handed one object rather than a copy each
   * (`annotations/groups.ts`).
   */
  groups: GroupSettings
  /**
   * The reader's own marks (§8.1), drawn over the tracks.
   *
   * The session's store and not a copy, exactly as `groups` is: a mark placed
   * here is the same mark the map draws, which is the whole reason it is stated
   * in (contig, base pair) rather than in pixels. Optional because a file that
   * cannot carry marks (§8.5) has no store at all, and because a view that is
   * handed none simply draws none.
   */
  manual?: ManualStore
  /**
   * Draw only the tracks **placed on this map**, by the deck's id for the cell
   * (§25.3). Absent — the session's own browser — every visible track is a
   * lane, since one axis is the only place there is to draw it.
   */
  map?: MapId
  /**
   * The pixel width to choose this view's sample resolution at, where another
   * surface's picture of the same window owns that decision.
   *
   * For a tracks cell of a deck (§25.3). The resolution a lane is fetched at
   * decides which of a file's summary levels its numbers come from, and
   * therefore what its value axis autoscales to — so a cell 265 pixels wide and
   * the lead's lanes at 900 were drawn from two different sets of means and
   * ceilinged differently over the same window, which is a difference in the
   * layout wearing the clothes of a difference in the data. `SampleCache` floors
   * every lane at `SAMPLE_PIXELS_FLOOR`, which covers the widths this
   * application lays out; this is how a cell can be exact about it instead.
   *
   * Absent — the session's own browser — the view's own width decides, which is
   * what it has always done.
   */
  sampleWidth?(): number
  /**
   * The window moved, by any road — a pan, the box, a link, the deck. What the
   * deck listens to when this view is its lead (§25.3), because a link
   * moving the view does not report a locus and the cells still have to
   * follow. Nothing is passed: the listener asks {@link framedWindows}.
   */
  onWindowChange?(): void
  /**
   * What this view's pointer is published as (`ui/hoverLocus.ts`): `browser`
   * for the session's own, a cell's id for a tracks cell of the deck, so a
   * cell ignores its own echo and answers everybody else's.
   */
  hoverSource?: string
  /**
   * The ideogram this browser opens as (§5.11), from the view state: every
   * chromosome whole, standing in a row or lying in a column. Absent is the
   * browser's own picture. Offered only on the session's own browser, and only
   * with the dev feature on (§29).
   */
  ideogram?: KaryotypeOrientation
  /**
   * How the ideogram draws its chromosomes, for this file — the session's, as
   * {@link groups} is, so the Tracks card's ideogram rows and the picture hear
   * one change.
   */
  look?: IdeogramSettings
  /**
   * Put the ideogram on, turn it, or put it away — and, where a click or a drag
   * on a chromosome is what put it away, where the browser opens: one step in
   * the view state, so Back comes back to the ideogram.
   */
  onIdeogramChange?(orientation: KaryotypeOrientation | undefined, locus?: string): void
}

/**
 * The ideogram (§5.11), laid out and filled for one frame: what its paint, its
 * hit test, its readout and its key share — the browser's {@link Lane}s, one
 * per slot of the stack beside every chromosome, so a lane beside a chromosome
 * is filled and painted by the code that fills and paints one under the ruler.
 */
interface KaryotypeFrame {
  /**
   * What the ideogram draws: the sequences the Sequences card has ticked, or
   * the whole genome — less, there, the sequences too short to be drawn — and
   * no more than the longest {@link KARYOTYPE_MAX}; and the axis it is laid
   * end to end on, in the browser's units and through its edit where there is
   * one (§27.7).
   */
  assembly: Assembly
  axis: LocusAxis
  trackAxis: LocusAxis
  layout: KaryotypeLayout
  /**
   * What was laid out, and how, less the camera: what a magnification lays out
   * again to find where the point under the pointer goes.
   */
  sequences: KaryotypeSequence[]
  options: KaryotypeOptions
  /** The stack's slots, in order: every chromosome has a lane of each. */
  slots: Array<StackSlot<AnnotationEntry>>
  chromosomes: Array<{
    place: ChromosomePlace
    lanes: Lane[]
    /** Its bands, where the cytoBand covers it: its outline, and its fill under `bands`. */
    bands: FeatureLayout | null
    /** What a track or a feature set fills it with, where one does. */
    body: PixelProfile | FeatureLayout | null
  }>
  /**
   * Each track's value range over **every** chromosome, by id: one axis per
   * track, so a peak on chromosome 1 and one on chromosome 21 are drawn against
   * the same ceiling — ideogram.js's *absolute* histogram scaling, its default,
   * and the only reading under which two chromosomes can be compared.
   */
  extents: Map<string, { min: number; max: number }>
  /** The cytoBand the chromosomes are traced from, where one is open. */
  bands: { entry: AnnotationEntry; set: FeatureSet } | null
  /** What fills the chromosomes. */
  fill:
    | { kind: 'bands' | 'plain' }
    | { kind: 'track'; entry: AnnotationEntry }
    | { kind: 'features'; entry: AnnotationEntry; set: FeatureSet }
  /**
   * The key over the chromosomes: each slot's names and range, the top-right
   * corner of the colour scale where a track fills them, and how tall it is.
   */
  key: {
    items: Array<{ slot: StackSlot<AnnotationEntry>; frame: LaneFrame }>
    scale: { right: number; top: number } | null
    height: number
  }
  /** How many sequences are drawn, of how many the axis has. */
  shown: number
  of: number
  /** Whether any were left out for being too short to draw (the whole genome only). */
  floored: boolean
}

/**
 * What a lane's samples are read for, where it is not the browser's window: the
 * scope they are held under, the stretch of the axis and the pixels it is drawn
 * across — and the scope whose samples stand in while these are on their way.
 */
interface Sampling {
  scope: string
  domain: readonly [number, number]
  pixels: number
  fallback?: string
}

/** The ideogram's flip, as its switch says it. */
const FLIP_HINT =
  'Flip — the chromosomes lying in one column, each read left to right with its tracks above it. ' +
  'Off, they stand in one row, each read downward with its tracks to its right'
/** …and where there is one chromosome to draw, which lies either way. */
const FLIP_ALONE_HINT =
  'One chromosome is drawn lying, as the browser reads one — tick another on the Sequences card to stand them in a row'
/** The scope the ideogram's samples are read under: the whole axis, apart from the browser's window. */
const KARYOTYPE_SCOPE = 'karyotype'
/**
 * …and one chromosome's stretch in view, magnified, under a scope of its own —
 * the name written so a `:` or a `|` in it cannot be read as the cache's own
 * separator (`SampleCache.prune` takes a key's last `:` for its end).
 */
const karyotypeScope = (contig: string): string => `${KARYOTYPE_SCOPE}@${encodeURIComponent(contig)}`
/**
 * How far the ideogram is magnified before each chromosome in view is read for
 * its own stretch rather than drawn from the read of the whole axis: twice,
 * which is the first magnification a finer level of a file comes back at (the
 * cache rounds a resolution to a power of two). Under it the whole axis's read
 * is the right one, and a read per chromosome is forty for nothing.
 */
const KARYOTYPE_WINDOWED = 2
/** The wheel's magnification per pixel it scrolls — the browser's own, so the two feel like one hand. */
const KARYOTYPE_WHEEL = 0.002
/** …and per line, where a wheel counts in lines: a notch of three lines a step a little under a fifth. */
const KARYOTYPE_WHEEL_LINE = 0.05
/** One press of `+` or `−` over the ideogram, and the bar's inner pair of buttons: three, as in the browser. */
const KARYOTYPE_STEP = 3
/** A chromosome's name, over it or before it. */
const CHROMOSOME_FONT = '600 11px system-ui, sans-serif'
/** The row the standing chromosomes' names are written in. */
const NAMES_ROW = 18
/** Between a chromosome and its first lane, and between two lanes. */
const KARYOTYPE_LANE_GAP = 3
/** One line of the key: a name, and the range under it. */
const KEY_ROW = 32
/** Between two entries of the key. */
const KEY_GAP = 18
/** The colour scale's font: the map's, as its key is drawn into an export. */
const SCALE_FONT = 'system-ui, sans-serif'
/** The scale's two numbers before they are known: as wide as a limit is written. */
const SCALE_PLACEHOLDER = '−00.00'
/** How wide a chromosome is drawn before its bands are named inside it. */
const BAND_NAMES_WIDTH = 18
/**
 * The most sequences the ideogram draws: the longest, in the axis's order.
 *
 * Forty: a dog's karyotype — thirty-eight autosomes, X and Y — is forty, and a
 * row of more is a row of pills too thin to read, its lanes at their floor and
 * the picture scrolling. A draft assembly's forty thousand scaffolds are what
 * this is for. The key says how many were left out, and ticking sequences on
 * the Sequences card chooses which are drawn.
 */
const KARYOTYPE_MAX = 40
/**
 * A sequence under this fraction of the longest is left out of the ideogram:
 * at the longest view it draws it is a pixel or less — a human mitochondrion is
 * fifteen-thousandths of chromosome 1 — and a dot is not a chromosome.
 */
const KARYOTYPE_FLOOR = 500

/**
 * Whether a slot is pair sets every pair of which joins two chromosomes: drawn
 * as curves between them and nowhere beside one, so its lane takes no room.
 */
function betweenOnly(slot: StackSlot<AnnotationEntry>): boolean {
  return [slot.host, ...slot.overlaid].every((entry) => {
    if (entry.payload?.kind !== 'pairs') return false
    const pairs = entry.payload.data
    for (let i = 0; i < pairs.length; i++) if (pairs.contig1[i] === pairs.contig2[i]) return false
    return true
  })
}

/** One of the reader's marks (§8.1) on one chromosome, in pixels along it. */
interface KaryotypeMark {
  id: string
  kind: 'line' | 'band' | 'anchor'
  colour: string
  place: ChromosomePlace
  from: number
  to: number
}

/** One lane, resolved for a frame: where it goes and what goes in it. */
interface Lane {
  entry: AnnotationEntry
  /** Tracks drawn *into* this lane, when its group is in overlay mode. */
  overlaid: AnnotationEntry[]
  frame: LaneFrame
  /**
   * The axis the frame's units are on, where it is not the browser's own: the
   * ideogram's, which is the whole genome whatever the browser's window has
   * ticked (§5.11). Absent is {@link BrowserView.trackAxis}.
   */
  axis?: LocusAxis
  /**
   * The value tracks drawn in this lane — and, for a BAM's depth, the introns
   * its reads skipped in the same window, for the arcs drawn over it (§8.23).
   */
  profiles: Array<{
    entry: AnnotationEntry
    profile: PixelProfile
    junctions?: FeatureSet | null
    /** A BAM's depth drawn as a fraction modified: the code it is of (§8.13). */
    modCode?: string
    /** An attribution lane's letters, drawn over its bars as a logo (§34.13). */
    logo?: { contig: string; start: number; bases: Uint8Array; scores: Float32Array }
  }>
  /**
   * Residues to draw, for a FASTA zoomed in far enough to show them.
   *
   * Exclusive with {@link profiles} for the same entry: a sequence lane is a GC
   * line or a row of bases, never both, and which one it is is decided per frame
   * from the frame itself (`basesAreDrawable`).
   */
  residues: Array<{ entry: AnnotationEntry; regions: BaseRegion[] }>
  /**
   * A sequence lane's six reading frames, where its settings ask for them (§8.8).
   *
   * Drawn in a band of the lane's own, under the residues: `sequence` is the
   * strip the residues or the GC line are drawn in — the height the reader set —
   * and `band` the strip under it, which the lane is that much taller for. One
   * lane rather than a second one in the stack, so the frames move, close and
   * hide with the sequence they are a reading of, and a drag on the lane's
   * border still sets the residues' height and nothing else.
   */
  translation: {
    sequence: LaneFrame
    band: LaneFrame
    /** One row's thickness, at the reader's text size. */
    row: number
    code: number
    rung: FramesRung
    regions: BaseRegion[]
  } | null
  /**
   * The read this lane is waiting on, where it is waiting on one: a window of
   * samples or of letters still on its way from the worker, with how far it
   * has got. Drawn as the detail line, over the limits and over a note — the
   * one thing a reader wants to know about a lane that is blank is whether
   * something is coming (§8.8).
   */
  pending: { done: number; total: number } | null
  /**
   * The reads to draw, for a pile lane zoomed in far enough (§8.13).
   *
   * Empty rather than falling back to anything when the lane is too wide for a
   * read to be a shape: a pile lane's only picture is the pile, and the depth a
   * reader wants out here is the row beside this one.
   *
   * The rung is carried alongside so the paint and the hit test cannot come to
   * different conclusions about which picture is on screen.
   */
  reads: Array<{
    entry: AnnotationEntry
    window: ReadWindow
    rung: ReadRung
    /**
     * Where every read of the window sits, packed for the window on screen.
     *
     * One layout per pile, sharing one row space — see `packPile`. Resolved
     * here so the paint and the hit test use the same one, and so the caption
     * can say how much of the pile did not fit.
     */
    placed: PileLayout[]
  }>
}

/**
 * One hand-drawn mark (§8.1), resolved onto this view's single axis.
 *
 * The plan the paint draws from, and the plan a test reads: jsdom refuses a 2D
 * context, so what a figure would put on the canvas has to be askable of the
 * figure itself rather than scraped off it — the same bargain `SequenceBar`
 * makes with its `hairlineAt`. Resolved to **axis units** and not to pixels,
 * because that is where the decisions are: which contig a mark is on, whether it
 * is on the axis at all, and whether it is in the window. The one step left,
 * unit → pixel, is `Scale`'s and is the same call every track on screen makes.
 */
export interface BrowserMark {
  /** The mark this came from, so two marks at one coordinate stay two. */
  id: string
  /**
   * What to draw: a rule at a coordinate, a wash over a stretch, or a triangle
   * pointing at one end of a mark whose other end is elsewhere.
   */
  kind: 'line' | 'band' | 'anchor'
  colour: string
  /** Where it starts on the axis; the coordinate itself for a line or anchor. */
  from: number
  /** Where it stops; the same number as {@link from} for a line or an anchor. */
  to: number
}

export class BrowserView {
  readonly el: HTMLElement
  /** The controls column, mounted by the session in the Aesthetics panel. */
  readonly sideEl: HTMLElement

  /**
   * The assembly this view is *of*: the whole one, or the ticked part of it.
   *
   * Not `props.assembly`, which stays the genome in full so the locus box, the
   * feature search and the Sequences card can all still name a sequence that is
   * not currently on screen.
   */
  private view: Assembly
  private axis: LocusAxis
  /**
   * The same axis in the file's own coordinates, where the session is drawn
   * through an edit (§27.7) — what every track, mark and read is fetched and
   * drawn through. The axis itself where there is no edit.
   */
  private trackAxis: LocusAxis
  private readonly scale: Scale
  private readonly canvas: HTMLCanvasElement
  private readonly stage: HTMLElement
  private readonly overlays = el('div', { class: 'browser-overlays' })
  private readonly tooltip = el('div', { class: 'cell-tip hidden' })
  /**
   * How to zoom into a stretch, in the corner under the ruler while the pointer
   * is over the tracks — the map's hint (`MatrixPanel.paintReframeHint`) for this
   * picture's gestures: Option and a drag over the tracks, or a drag along the
   * ruler with nothing held.
   */
  private readonly reframeHint = el('div', { class: 'browser-hint', attrs: { 'aria-hidden': 'true' } })
  /** The bar under the stack that scales every lane together, where this view has one ({@link stackBarFor}). */
  private readonly stackBar: HTMLElement | null
  /**
   * Where the tooltip is pointing and how large it turned out to be.
   *
   * Two facts kept apart because they arrive at different times: the pointer is
   * known the instant it moves, the size only after the card has been laid out.
   * Placing on the first and correcting on the second is what lets the box be
   * *flipped* away from an edge without reading layout on every pointer move —
   * the same arrangement `MapReadout.placeTooltip` uses, for the same reason.
   */
  private tipAt: { x: number; y: number } | null = null
  private tipSize = { width: 0, height: 0 }
  private tipFrame = 0
  /**
   * The open feature card, so a second click replaces it rather than stacking.
   *
   * Held rather than fired and forgotten because this view can be torn down
   * under it — a tab closed, a map dropped on the tracks — and a dialog whose
   * opener has gone is a panel with a zoom button that navigates nothing.
   */
  private featureDialog: Modal | null = null
  /** The one box: a locus, a sequence name or a feature name, all three. */
  private readonly locusInput: HTMLInputElement
  private readonly searchList = el('div', { class: 'browser-hits hidden' })
  private readonly zoomNote = el('span', { class: 'browser-zoom' })
  /**
   * The four zoom steps, in {@link ZOOM_STEPS} order, held so they can be greyed.
   *
   * The map's buttons, built by the map's own factory: §26.6 makes one bar shape
   * for every locus bar in the application, and a reader who has learnt that one
   * press is 3× on the map must get 3× here. Each greys itself the moment there
   * is nothing in its direction to go to, which the pair of bare magnifiers this
   * replaced never did — the zoom-out stayed live with the whole genome already
   * on screen.
   */
  private readonly zooms: HTMLButtonElement[]
  private readonly groupsCard: GroupsCard
  /** What each track is (§8.24): the card above Groups. */
  private readonly attributesCard: AttributesCard
  /** The reader's choices about attributes, for this file. */
  private readonly attributes: AttributeSettings
  /** The attribute strip this frame draws in the name column, or `null` (§8.24). */
  private strip: StripPlan | null = null
  /** The buttons over the strip's cells and names. */
  private readonly stripLayer = el('div', { class: 'browser-overlays attribute-strip-layer' })
  private readonly stripControls: StripControls
  private readonly exportStatus = el('span', { class: 'clip-note export-note' })
  private readonly cache: SampleCache
  private readonly bases: BaseCache
  /** The reads each alignment lane is drawing, kept between frames. */
  private readonly piles: ReadCache
  private readonly unsubscribes: Array<() => void> = []
  private readonly observer: ResizeObserver | null

  private dpr = 1
  private frameHandle = 0
  private disposed = false
  private bands: RulerBand[] = []
  private lanes: Lane[] = []
  /**
   * These lanes in the page's report of a finished picture (`perf/rendered.ts`):
   * a paint asked for, and a window, a residue or a pile still being read.
   */
  private surface: Surface | null = null
  /** Feature layouts from the last draw, for hit testing without a re-layout. */
  private readonly layouts = new Map<string, { frame: LaneFrame; layout: ReturnType<typeof layoutFeatures> }>()
  /**
   * The band each pile lane's reads were drawn in, for the same reason.
   *
   * The pile sits under the lane's name strip, and recomputing that split at
   * click time would be the geometry written twice, which §8.4 exists to
   * forbid. What is kept is the frame the paint actually used, so a click
   * cannot land on a different row from the one under the pointer.
   */
  private readonly piled = new Map<
    string,
    { frame: LaneFrame; window: ReadWindow; placed: PileLayout[]; entry: AnnotationEntry }
  >()
  private hover: { x: number; y: number } | null = null
  /** The lane whose lower border the pointer is on, so the grip can be drawn. */
  private gripping: string | null = null
  /** Whether track text is drawn at all — the shared `text` plot option. */
  private text = true
  /** Whether the frame being painted is the live one; an export is still. */
  private liveFrame = true
  /** Whether a lane drew a placeholder last frame, so the next one is asked for. */
  private breathing = false
  /** Whether the shaded areas are drawn — the shared `fills` plot option. */
  private fills = true
  /** Whether each track's line is drawn in ink — the shared `outline` option. */
  private outline = false
  /** Whether each lane gets a rule along its floor — the `baseline` option. */
  private baseline = true
  /** Whether a guide line follows the pointer — the shared `crosshair` option. */
  private crosshair = true
  /**
   * Where each lane's two limits were drawn, from the last frame.
   *
   * Recorded by the label pass rather than recomputed, because the box a reader
   * is pointing at is the box the text was measured into: any second measurement
   * is a second opinion about the same font, and the difference between the two
   * is exactly the pixel the click misses by.
   */
  private rangeHits: RangeHit[] = []
  /**
   * Where each track's name was drawn, from the last frame.
   *
   * The same bargain the ranges make, for the same reason: a name that is only
   * drawn is a name a reader has to go and correct somewhere else, and the box
   * they point at has to be the box the text was measured into.
   */
  private nameHits: NameHit[] = []
  /**
   * The axis each track was drawn against in the last frame, by entry id —
   * what its row on the Tracks card is told while it is on autoscale (§8.8,
   * `ui/drawnLimits.ts`). Filled by every paint, reported by the screen's.
   */
  private drawnPairs = new Map<string, { min: number; max: number }>()
  /** A Tab out of a lane's box, waiting for the paint of what it committed (§26.8). */
  private tabbing: { from: EditorAt; step: 1 | -1 } | null = null
  /** This frame's on-lane controls, in the order the layer holds them. */
  private marks: LaneMark[] = []
  /**
   * The line each lane's handle sits on, by entry, from the labels being drawn.
   *
   * The handle is level with the track's *name*, and where a name sits is a
   * layout question the label pass answers per lane — a column or the data, a
   * flipped track hanging from the ceiling, one line or one per overlaid name. So
   * the pass that places the name says where the handle goes, exactly as it
   * already does for the limits and the swatches.
   */
  private gripRows = new Map<string, number>()
  private readonly controls: LaneControls
  private readonly editor: LaneEditor
  private drag:
    // `from` is the domain start at the press, so Escape can put the view back
    // where the pan began: a pan abandoned half-way is not a shorter pan.
    | { mode: 'pan'; x: number; from: number }
    | { mode: 'select'; x0: number; x: number }
    | { mode: 'column'; x0: number; from: number }
    // `x` is where the hand is along the border, which the pill follows.
    | { mode: 'resize'; entry: AnnotationEntry; y0: number; size: number; x: number }
    | {
        mode: 'reorder'
        entry: AnnotationEntry
        over: number
        /** In a tracks cell, the lane in the hand as the deck's other places see it. */
        carry: LaneCarry | null
        /** …and the place off this cell it would land on, if it is over one. */
        landing: LaneLanding | null
      }
    | { mode: 'scale'; lane: Lane; members: AnnotationEntry[]; from: number }
    | { mode: 'press'; x0: number; y0: number; lane: Lane | null; onBorder: boolean }
    // Across a sequence lane's letters, or one reading frame's: a stretch to copy (§8.8).
    | { mode: 'residues'; entry: string; row: ResidueRow; x0: number; x: number }
    | null = null
  /**
   * A stretch of a sequence lane's residues, or of one reading frame's amino
   * acids, dragged across to be copied (§8.8): in the file's coordinates,
   * snapped to whole bases — or to whole codons of the frame — and drawn until a
   * click elsewhere on the tracks or Escape puts it away.
   */
  private residueSelection: { entry: string; row: ResidueRow; stretch: SequenceStretch } | null = null
  /** The selection's own copy button, over its far end while the pointer is on it. */
  private readonly residueCopy: HTMLButtonElement
  /** …and its edit button beside it, where the letters may be edited (§8.8). */
  private readonly residueEdit: HTMLButtonElement
  /**
   * A reference being edited (§8.8): its row, and where the reader is in it —
   * a caret, or a stretch selected from where it was begun. While it is set,
   * a letter typed is a base and not a shortcut, and the letters' selection is
   * this spot's.
   */
  private editing: { entry: string; spot: EditSpot } | null = null
  /** What says a reference is being edited, and how to stop. */
  private readonly editBadge = el('div', { class: 'residue-badge hidden', attrs: { 'aria-live': 'polite' } })
  /** ⌘F's find (§8.8): its row, the box over that row's right end, and the hits it walks. */
  private readonly find: SequenceFind
  /** The edit the axis was last built through, to notice when it changes or its row comes or goes. */
  private drawnEdit: EditedReference | null = null
  /**
   * Whether the paint under way is the screen's — with its controls, the caret
   * and the find's ring among them — or a saved figure's, which has none.
   */
  private chrome = true
  /** A picking mode in progress; see {@link armPicking}. */
  private picking: (PickHandlers & {
    /** Called once when the mode ends, however it ends. */
    end(): void
  }) | null = null
  /**
   * The lane whose ceiling is being dragged, and how far it has moved.
   *
   * Held here rather than written to the store on every frame, and that is what
   * makes the gesture readable: the store is what the *faded* copy is drawn
   * from, so it has to stand still while the hand moves. One write, on release.
   */
  private scaling: { id: string; factor: number } | null = null
  /** Set while a navigation is ticking a sequence on its way — see {@link ensureOnAxis}. */
  private adopting = false
  /**
   * Width of the column the track names are drawn in; 0 when they are not.
   *
   * The whole of what the `gutter` option does. Every frame starts at it, the
   * ruler starts at it, and every canvas x is turned back into a base pair
   * through it ({@link atUnit}) — one number, applied once, so the ruler and the
   * tracks under it cannot start in different places.
   */
  private gutter = GRIP_MARGIN
  /**
   * How much of {@link gutter} the *names* have; 0 when they are off.
   *
   * The two are not the same number any more: the axis always starts past the
   * handles' margin, and only the part beyond it is a name column. Everything
   * that asks "is there a column" asks this one.
   */
  private nameColumn = 0
  /**
   * How much of {@link gutter} the groups' names have; 0 when no track shown
   * here is in a group, or names are off (§8.8).
   *
   * Their own band, between the bars they name and the handles' room. Written
   * past the handles instead, a group's name ran across the first letters of
   * the track names in the column — two words in one place, read as neither.
   */
  private labelBand = 0
  /**
   * The width a reader dragged the column to; `null` leaves it to the names.
   *
   * The difference between the two is the difference between a measurement and
   * a decision. Measured, the column is as wide as the widest name and no
   * wider — right until one long name makes a column three others do not need.
   * Pinned, it is what the reader said, and a name that no longer fits wraps or
   * is cut rather than running out over the data.
   */
  private pinnedColumn: number | null = readNameColumn()
  /**
   * How tall the ruler is, at the text scale in force.
   *
   * A field and not a constant, because it is *both* a layout and a hit test:
   * everything below it starts at this number and a press above it is a range
   * selection. Two numbers there and clicking a chromosome's name silently
   * stops navigating.
   */
  private rulerHeight = rulerHeightFor(getTextScale())
  /** Whether the pointer is on the column's own edge, which resizes it. */
  private onColumn = false
  /**
   * What the gutter *wants* to be, measured from the labels last drawn.
   *
   * A frame behind, and unavoidably so: the width depends on the text, the text
   * is measured while drawing it, and the drawing needs the width. It cannot
   * oscillate — a name's width does not depend on where the name is drawn — and
   * a change settles on the next frame, which is the same frame the change
   * itself lands on.
   */
  private wantGutter = NAME_COLUMN_DEFAULT
  /** The widest label this paint has drawn so far; becomes {@link wantGutter}. */
  private measuredGutter = 0
  /** The canvas width the last frame was drawn at, which the export saves. */
  private canvasWidth = 0
  private exportDpi = 300
  private exportFormat: ExportFormat = 'pdf'
  /** Where this view's export goes while it leads a deck; see {@link setDeckExport}. */
  private deckExport: DeckExport | null = null
  private clickTimer: number | null = null
  private reportTimer: number | null = null
  /**
   * The last locus this view *sent*, so the one that comes back is ignored.
   *
   * The shell writes the locus into the view state and the state comes back as
   * a render, which would otherwise re-apply a window this view is already at —
   * and `formatLocus` rounds to whole base pairs, so re-applying it mid-drag
   * snaps the view by a fraction of a pixel on every frame.
   */
  private reported: string | undefined
  /** Another surface's pointer on this axis — every place it names; see {@link showLocusEcho}. */
  private echo: ReadonlyArray<{ contig: string; bp: number }> = []
  /** Whether the last thing published to the hover store was this view's. */
  private published = false
  /**
   * Which way the ideogram's chromosomes run while this browser draws one
   * (§5.11), or `null` while it draws its own picture.
   */
  private karyotype: KaryotypeOrientation | null = null
  /** The ideogram as the last frame laid it out and filled it. */
  private karyo: KaryotypeFrame | null = null
  /**
   * A press on a chromosome, and the stretch of it a drag is choosing — in
   * pixels along the chromosome, held to its two ends.
   */
  private kdrag: { place: ChromosomePlace; from: number; to: number; x0: number; y0: number; moved: boolean } | null =
    null
  /** Where on a chromosome the hand is, for the hairline across it. */
  private khover: { place: ChromosomePlace; along: number } | null = null
  /**
   * Where the ideogram is looked at from (§5.11): magnified by the wheel about
   * the pointer and moved by a drag or a sideways scroll. At rest as the
   * ideogram opens, and again when it is flipped or draws other chromosomes;
   * held through anything else that lays it out again — a look, a track, the
   * window's size — by the point of the picture in the middle of the window.
   */
  private kcam: KaryotypeCamera = { ...REST_CAMERA }
  /** The chromosomes the camera was set over, which it is put back to rest for leaving. */
  private kdrawn = ''
  /**
   * A press that moves the ideogram under the window when it travels — on the
   * paper, or on a chromosome while it is magnified — and, on a chromosome,
   * opens it when it does not.
   */
  private kpan: { x0: number; y0: number; from: KaryotypeLayout; place: ChromosomePlace | null; moved: boolean } | null =
    null
  /**
   * Where the pointer last was over the ideogram, and whether it held a key
   * that makes a drag a stretch: read again once the camera has moved the
   * picture under a pointer that did not move.
   */
  private kpointer: { x: number; y: number; clientX: number; clientY: number; choosing: boolean } | null = null
  /** Whether the next frame reads {@link kpointer} again: the wheel moved the picture under it. */
  private kreread = false
  /** The Tracks card's switch for the ideogram, where this view offers one. */
  private readonly ideogramToggle: HTMLButtonElement | null
  /**
   * The Tracks card, which carries the ideogram's rows as well as the lanes'
   * (§5.11) and shows each set while its picture is drawn (`is-ideogram`).
   */
  private readonly tracksEl: HTMLElement
  /** Its flip, which turns the chromosomes from standing to lying. */
  private flipToggle: HTMLButtonElement | null = null

  constructor(private readonly props: BrowserViewProps) {
    this.drawnEdit = props.sequenceEdit?.reference() ?? null
    this.view = props.selection.restrict(this.genome())
    this.axis = assemblyAxis(this.view)
    this.trackAxis = axisThroughEdit(this.axis, this.lens()) ?? this.axis
    this.scale = new Scale([0, Math.max(1, this.view.total)], 1)

    this.canvas = el('canvas', { class: 'browser-canvas', attrs: { tabindex: '0' } })
    this.residueCopy = button('copy', () => this.copyResidues(), {
      class: 'btn residue-copy hidden',
      title: withKey('Copy the selected sequence as plain text', KEYS.copyPlot),
    })
    this.residueEdit = button('edit', () => this.startEditing(), {
      class: 'btn residue-copy residue-edit hidden',
      title: 'Edit these letters: type a base over them, ⌫ to take them out (Enter)',
    })
    for (const floating of [this.residueCopy, this.residueEdit]) {
      floating.addEventListener('pointerleave', (event) => {
        const to = event.relatedTarget
        if (to !== this.canvas && to !== this.residueCopy && to !== this.residueEdit) {
          this.residueCopy.classList.add('hidden')
          this.residueEdit.classList.add('hidden')
        }
      })
    }
    this.find = new SequenceFind({
      client: props.client,
      store: props.store,
      reference: () => this.findReference(),
      // Every sequence on the axis, for a reference held whole; the ones in
      // view for one read by range, where every base searched is a base read.
      sequences: (reference) =>
        reference.byRange === undefined
          ? this.axis.contigs()
          : [...new Set(this.axis.windows(this.scale.domain).map((window) => window.contig))],
      unitOf: (contig, bp) => this.findAxis().locusToUnit(contig, bp),
      here: () => this.findFrom(),
      show: (hit) => this.showHit(hit),
      leave: () => this.canvas.focus({ preventScroll: true }),
      changed: () => this.schedule(),
    })
    this.stage = el(
      'div',
      { class: 'browser-stage' },
      this.canvas,
      this.overlays,
      this.stripLayer,
      this.tooltip,
      this.reframeHint,
      this.residueCopy,
      this.residueEdit,
      this.editBadge,
      this.find.bar,
    )
    // The 1D browser's own, and only its own: a deck's tracks cell has the
    // cell's height bar under it (`panels/cellHeight.ts`), and beside a map the
    // lanes are the map's (§5.8).
    this.stackBar = props.map === undefined ? this.stackBarFor() : null
    if (this.stackBar !== null) this.stage.append(this.stackBar)
    // Shift first, and named as the map names it (§7.2): a band dragged with
    // Shift zooms, here as on the map. Option does the same here, as it always
    // has, but on the map it refocuses — opens the box as a view of its own —
    // and one hint spelling one key two ways on two surfaces taught neither.
    this.reframeHint.append(
      el('div', { text: `${shiftKey()} + drag to zoom into a stretch` }),
      el('div', { text: 'or drag along the ruler' }),
    )
    this.reframeHint.style.top = `${this.rulerHeight + LANE_GAP}px`

    // One box, not two. What a reader types into a genome browser is "where do
    // I want to be", and `chrIV:1,000-2,000`, `chrIV` and `GAL4` are three
    // spellings of that one question — asking which of two boxes each spelling
    // belonged in was a taxonomy the reader had to learn in order to type a
    // word. The parser already accepts the first two and the name index answers
    // the third, so the box tries both and the text decides.
    this.locusInput = el('input', {
      class: 'input input-region',
      type: 'text',
      placeholder: '',
    })
    this.syncPlaceholder()
    // A click selects what is in the box, because what is in the box is where
    // you already are. Merging the two boxes made this necessary rather than
    // merely convenient: the search box was always empty, and this one is
    // always full of the current locus, so a click that only placed the caret
    // would turn "find GAL4" into `IV:400,000-500,000GAL4`. `mouseup` is
    // suppressed for that first click alone — otherwise the browser collapses
    // the selection back to where the pointer landed — and a second click
    // inside the box behaves as any text field does.
    let takingFocus = false
    this.locusInput.addEventListener('mousedown', () => {
      takingFocus = document.activeElement !== this.locusInput
    })
    this.locusInput.addEventListener('mouseup', (event) => {
      if (!takingFocus) return
      takingFocus = false
      event.preventDefault()
    })
    this.locusInput.addEventListener('focus', () => this.locusInput.select())
    this.locusInput.addEventListener('input', () => this.search())
    this.locusInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.closeSearch()
      if (event.key === 'Enter') this.submit()
    })
    this.locusInput.addEventListener('blur', () => {
      // Deferred, or the blur beats the click on the hit it is about to take.
      window.setTimeout(() => this.closeSearch(), 150)
    })

    // Built before the bar that holds them, greyed after the first frame by
    // {@link syncZoom}. The step's factor is *how many times wider the window
    // becomes*, which is the region bar's grammar; `zoomBy` takes a
    // magnification, which is this view's — hence the reciprocal.
    this.zooms = ZOOM_STEPS.map((step) => zoomButton(step, () => this.zoomBy(1 / step.factor)))
    // The ideogram's switch (§5.11), in the Tracks card's `picture` row: the
    // session's own browser only, and only with the dev feature on (§29) — off
    // is absent, not greyed. The standing chromosomes are the picture a press
    // gives, as the turn's mark is.
    const offered = props.map === undefined && devFeature('ideogram')
    this.ideogramToggle = offered ? ideogramSwitch(() => this.toggleIdeogram()) : null

    const head = el(
      'header',
      { class: 'view-head' },
      el(
        'div',
        { class: 'title-bar browser-bar' },
        // No title. The file's name is on its tab, in the Genome card and in
        // the crumb; a fourth copy of it took the width the locus box wants
        // and said nothing the other three had not.
        //
        // The box and its hit list are one element, because the list is
        // positioned against the box it belongs to.
        //
        // The badge rides in the box rather than beside it, and steps out of
        // the way as soon as the caret arrives: `/` is worth knowing exactly
        // once, and after that it is furniture over the placeholder. **Only on
        // the session's own browser**, though: in a deck's tracks cell the
        // lead map's box is the one `/` reaches, and a second badge was a
        // promise printed in a box the key does not land in (§25.3).
        el(
          'div',
          { class: 'browser-search search-box' },
          this.locusInput,
          ...(props.map === undefined ? [searchKey()] : []),
          this.searchList,
        ),
        // …and no `go` in a cell either. Enter submits, the lead's bar above
        // the grid carries the button, and the cell's bar has to stay on one
        // line at three cells across with a side column open — every control
        // past that puts an orphaned button on a line of its own under the
        // box and pushes the cell's ruler out of line with the maps beside it.
        ...(props.map === undefined ? [button('go', () => this.submit())] : []),
        // No switch back to the map here: the eye in the Contact maps card is
        // where a reader says which pictures are drawn, and a second control
        // for it cost a slot in six title bars.
        //
        // **The map's own four steps, from the map's own pair.** It was two
        // bare magnifiers at 1.8×, which is a factor nobody can predict or
        // undo, beside a region bar carrying `⊖10× ⊖3× ⊕3× ⊕10×` on the same
        // screen — two zoom vocabularies for one gesture over two pictures of
        // one genome (§26.6). `ZOOM_STEPS` and `zoomButton` come from
        // `RegionView` so there is one row of buttons and not a second copy of
        // it, and the group does not break between them.
        el('div', { class: 'zoom-steps' }, ...this.zooms),
        // The three lane-height marks are **not** here. They were, and they
        // were the same three the Tracks card draws a few inches to the right
        // — six identical glyphs on one screen, which makes a reader check
        // whether the pair do different things — while the map's own bar
        // carries none of them. A second way to do a thing is not a
        // convenience when the first way is a row already in front of the
        // reader (§5.4), and dropping them is what makes room for the four
        // steps above.
      ),
      el(
        'p',
        { class: 'summary' },
        this.zoomNote,
        el('span', {
          class: 'hint',
          // **A label, not the explanation.** The words *rounded up* have to
          // be here — the lengths are each sequence's last feature rounded up
          // to three figures (`contigsOf`), so a reader told the sequence ends
          // at its last feature would read the blank margin past it as real
          // sequence with nothing in it, and would take the right-hand edge
          // for a coordinate this file supports, which is the one thing an
          // inferred length cannot be. But the sentence that said all of that
          // made this the longest line on the page and said it for the third
          // time on one screen: the Genome card's `lengths` row carries the
          // same label and the card's hint carries the way out of it. §5.8
          // asks for a label wherever the genome is described, so this is the
          // label.
          text: lengthsAreExact(props.assembly) ? '' : ' · lengths inferred (rounded up)',
        }),
      ),
    )
    this.el = el(
      'section',
      { class: 'view view-browser' },
      // **A tracks cell of the deck has no heading of its own** — no locus box,
      // no zoom steps, no summary line — only the axis: the chromosome's bar
      // and its ruler, drawn at the top of the picture. Where to look is the
      // maps' question, answered by the locus box above the grid, and a second
      // box and four more buttons in every tracks cell were a second way of
      // asking it that moved one cell out of step with the maps it follows.
      ...(props.map === undefined ? [head] : []),
      this.stage,
    )
    this.surface = new Surface(this.el, () => ({ lanes: this.lanes.length }))

    // Plot first, Groups under it. Plot is the card that acts on *this picture*
    // — refit, stretch, autoscale, the overlays, the export — and it is there
    // whatever the file is; Groups is empty until a reader has made one, and a
    // column that opens with an empty card reads as a column with nothing in
    // it.
    this.groupsCard = new GroupsCard({
      store: props.store,
      groups: props.groups,
      onChange: () => this.schedule(),
    })
    // Attributes above Groups: what the tracks are comes before how they are
    // drawn together, and a group is often made *from* an attribute (§8.24).
    this.attributes = attributeSettingsFor(props.store.memoryKey)
    this.attributesCard = new AttributesCard({ store: props.store, settings: this.attributes })
    this.stripControls = new StripControls(this.stripLayer, {
      store: props.store,
      settings: this.attributes,
      openMenu: (name, x, y) => openAttributeMenu({ store: props.store, settings: this.attributes, name, x, y }),
    })
    this.tracksEl = this.tracksCard()
    this.sideEl = el(
      'aside',
      { class: 'side' },
      this.exportCard(),
      this.tracksEl,
      this.attributesCard.el,
      this.groupsCard.el,
    )

    // The two layers over the canvas. Both are handed the stage rather than
    // built into it, because beside a map the same two classes are given a layer
    // positioned against a grid — which is the whole reason they are not methods
    // of this view.
    this.controls = new LaneControls(this.overlays, props.store, () => this.editor.close())
    this.editor = new LaneEditor({
      host: this.stage,
      store: props.store,
      shownLimits: (id) => this.shownLimits(id),
      onChange: () => this.schedule(),
      // Walked once the commit is painted, from that paint's boxes (§26.8).
      onTab: (from, step) => {
        this.tabbing = { from, step }
        this.schedule()
      },
    })

    this.cache = new SampleCache(props.client, () => this.schedule())
    this.bases = new BaseCache(props.client, () => this.schedule())
    this.piles = new ReadCache(props.client, () => this.schedule())
    this.unsubscribes.push(
      props.store.subscribe(() => {
        // The placeholder as well as the picture: whether the box can answer a
        // gene name is a fact about what is loaded, and it changes here.
        this.syncPlaceholder()
        // The find's row closed from the Tracks card, and the edited
        // reference's row arriving or going — which draws the edit or not.
        this.find.sync()
        if ((this.props.sequenceEdit?.reference() ?? null) !== this.drawnEdit) this.applySequenceEdit(null)
        this.schedule()
      }),
    )
    if (props.sequenceEdit != null) {
      this.unsubscribes.push(props.sequenceEdit.subscribe(() => this.applySequenceEdit(this.pendingSplice)))
    }
    this.unsubscribes.push(props.groups.subscribe(() => this.schedule()))
    this.unsubscribes.push(this.attributes.subscribe(() => this.schedule()))
    if (props.look !== undefined) {
      this.unsubscribes.push(
        props.look.subscribe(() => {
          this.syncIdeogram()
          this.schedule()
        }),
      )
    }
    // The cards write to the store and this view reads from it, exactly as the
    // matrix panel does: neither holds a reference to the other, which is what
    // lets the Manual annotations card live in the shell's sidebar while the
    // picture it marks up is inside a view the shell replaces.
    if (props.manual !== undefined) {
      this.unsubscribes.push(props.manual.subscribe(() => this.schedule()))
    }
    this.unsubscribes.push(
      subscribePlotOptions((plot) => {
        // Put the card away now rather than on the next pointer move — see the
        // map's twin. The repaint below is for the overlays that draw on canvas.
        if (!plot.tooltip) this.tooltip.classList.add('hidden')
        this.schedule()
      }),
    )
    // The ruler's height is the one thing a scale change moves that is not
    // simply redrawn: everything below it starts at that number, and a press
    // above it means something else.
    this.unsubscribes.push(
      subscribeTextScale((scale) => {
        this.rulerHeight = rulerHeightFor(scale)
        this.reframeHint.style.top = `${this.rulerHeight + LANE_GAP}px`
        this.schedule()
      }),
    )
    this.unsubscribes.push(props.selection.subscribe(() => this.applySelection()))
    this.watchPointer()
    this.watchKeys()

    this.observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => this.remeasure())
    this.observer?.observe(this.stage)

    // The ideogram first, so a window it is drawn over ticks nothing.
    this.applyIdeogram(props.ideogram)
    this.applyLocus(props.locus)
    this.syncIdeogram()
    requestAnimationFrame(() => this.remeasure())
  }

  destroy(): void {
    this.disposed = true
    this.publishHover(null)
    // A lane still in the hand as its cell closes: the places it lit go out.
    if (this.drag?.mode === 'reorder' && this.drag.carry !== null) endCarry()
    // A picking mode outlives nothing: the picture it was placing marks on is
    // going away. Ended here rather than left to be collected, because the card
    // that armed it is *not* going away — it lives in the shell — and it learns
    // the mode is over from this call. The map's panel does the same, for the
    // same reason: without it, navigating with the mode on leaves a button
    // reading "done" that nothing will ever answer.
    this.cancelPicking()
    this.featureDialog?.close()
    this.featureDialog = null
    this.editor.close()
    this.controls.destroy()
    this.stripControls.destroy()
    this.groupsCard.destroy()
    this.attributesCard.destroy()
    if (this.frameHandle !== 0) cancelAnimationFrame(this.frameHandle)
    this.surface?.forget()
    if (this.tipFrame !== 0) cancelAnimationFrame(this.tipFrame)
    if (this.clickTimer !== null) clearTimeout(this.clickTimer)
    if (this.reportTimer !== null) clearTimeout(this.reportTimer)
    for (const off of this.unsubscribes) off()
    this.observer?.disconnect()
    this.cache.destroy()
    this.bases.destroy()
    this.piles.destroy()
    this.find.destroy()
    setReadout('')
  }

  // -------------------------------------------------------------------------
  // Picking (spec §8.1)
  // -------------------------------------------------------------------------

  /**
   * Place hand-drawn marks by pointing at the tracks, for as long as the mode
   * lasts.
   *
   * The same method the matrix panel offers and the same {@link PickHandlers}
   * it takes, because it is the same mode reached through the same card: the
   * Manual annotations card arms whatever is mounted through `armAll`
   * (`ui/mapPick.ts`), and a surface that answered a different call would be a
   * second implementation of the arming, the `Done` state and the Escape road.
   *
   * What is this view's own is what a gesture on **one axis** can mean. A click
   * names a base pair and a drag names a stretch of one — there is no second
   * coordinate here to report, and inventing one would be a lie about where the
   * reader pointed. So both are reported as the place on the map's diagonal that
   * they are: the click as the same locus on both axes, flagged
   * {@link PickedPlace.oneAxis} so the line form knows to draw a crosshair; the
   * drag as the same stretch on both axes, which *is* the on-diagonal square.
   * Every mark a track can make is therefore an ordinary two-axis mark, drawn
   * here as one rule or one band and on the map as the shape it always was.
   *
   * While armed, a gesture *places* rather than navigates — the only sensible
   * reading of a click during "pick a place", and the reason this is a mode
   * rather than a modifier. A drag in a `box` mode draws the marquee this view
   * already draws for a zoom, coordinate chips and all, so what the reader lets
   * go of is what they were looking at.
   *
   * @returns a function that ends the mode, for a card being torn down.
   */
  armPicking(handlers: PickHandlers, onEnd: () => void = () => {}): () => void {
    this.picking?.end()
    this.picking = { ...handlers, end: onEnd }
    // The mode has to be visible on the surface the gesture happens on, not only
    // on the button across the window that turned it on. The class is the map's
    // own (`ui/styles.css`); a stylesheet that has not yet been told about this
    // canvas costs the cursor and nothing else.
    this.canvas.classList.add('picking')
    return () => this.cancelPicking()
  }

  /** End a picking mode. Safe to call when none is in progress. */
  cancelPicking(): void {
    const picking = this.picking
    this.picking = null
    this.canvas.classList.remove('picking')
    picking?.end()
  }

  /** `true` while a gesture would place a mark rather than navigate. */
  get isPicking(): boolean {
    return this.picking !== null
  }

  /**
   * A click, as the place on the diagonal it names.
   *
   * Through {@link atUnit} and the axis, which is the one mapping this view has
   * (§8.4): the readout, the tooltip, the selection chips and this all ask the
   * same two functions the same question, so a mark cannot land a pixel away
   * from the coordinate the pointer said it was over. Nothing is placed for a
   * press before the axis begins — the handles' margin and the name column hold
   * no coordinate at all — or for one past the end of the last sequence.
   */
  private pickPlace(x: number): void {
    const handler = this.picking?.point
    if (handler === undefined) return
    const at = this.pointAt(x)
    if (at === null) return
    handler({ rows: at, cols: at, oneAxis: true })
  }

  /**
   * A drag, as the on-diagonal square it names.
   *
   * **Within one sequence only**, and refused rather than clamped when it is
   * not — the same rule, for the same reason, that {@link copyBand} applies to
   * the drag that copies a locus: the axis is a concatenation, so a drag can
   * begin in one chromosome and end in another, and the near end of one of them
   * is not what the reader drew.
   */
  private pickSpan(from: number, to: number, anchor: number, axis: LocusAxis = this.axis): void {
    const handler = this.picking?.box
    if (handler === undefined) return
    const start = axis.unitToLocus(from)
    const end = axis.unitToLocus(to)
    if (start === null || end === null || start.contig !== end.contig) return
    // In the file's coordinates where the tracks are drawn through an edit, as
    // every mark is kept (§27.7): a drag across a junction is of the piece it
    // began in, as one across an edge is refused for being of two sequences.
    const began = axis.unitToLocus(anchor)
    const span = stretchInFile(
      this.props.edited?.() ?? null,
      orderedSpan(start.contig, start.bp, end.bp),
      began === null ? start.bp : began.bp,
    )
    if (span === null) return
    handler({ rows: span, cols: span })
  }

  /**
   * A canvas x as a genomic point, or `null` where there is no coordinate — in
   * the file's coordinates, as a mark is kept, where the view is drawn through
   * an edit (§27.7); `null` in a gap, which is nowhere in the file.
   */
  private pointAt(x: number): ManualPoint | null {
    if (x < this.gutter) return null
    const locus = this.trackAxis.unitToLocus(this.atUnit(x))
    return locus === null ? null : { contig: locus.contig, bp: Math.round(locus.bp) }
  }

  /**
   * Save this view as a figure — the `S` key, and the button in the Export card.
   *
   * The same call either way, in the format and at the resolution the card is
   * set to: a shortcut that exported something *else* than the button beside it
   * would be a second export to keep in step.
   */
  savePlot(): void {
    void this.save()
  }

  /**
   * The same figure onto the clipboard — ⌘C, and the button beside the save.
   *
   * PNG whatever the format select says, for the reason the map's copy is one:
   * a clipboard holds an image, and a vector PDF pasted into a slide arrives as
   * a file attachment rather than a picture. The chosen resolution still counts,
   * and so does the caption — this is the figure, not a screenshot of it.
   */
  copyPlot(): void {
    void this.copy()
  }

  /**
   * Route this view's export to the deck it leads, or back to itself — the
   * map's own hook (`MatrixPanel.setDeckExport`), for the browser as a lead
   * (§25.3). With a model beside the tracks, the Export card and the
   * keys are asked for the arrangement; with the tracks hidden and the model
   * alone on screen (§16.9), for the one picture there is — never for the
   * tracks the reader took off it.
   */
  setDeckExport(hook: DeckExport | null): void {
    this.deckExport = hook
  }

  private async copy(): Promise<void> {
    this.exportStatus.textContent = 'copying…'
    if (this.deckExport !== null && (await this.deckExport.copy(this.exportDpi))) {
      this.exportStatus.textContent = 'copied the deck'
      return
    }
    const { width, height } = this.figureSize()
    const now = new Date()
    const caption = `${this.props.assembly.name} · ${this.zoomPhrase()} · ${captionStamp(now)}`
    const ink = readCanvasPalette(this.canvas).labelColor
    try {
      // Drawn first, so a resolution this figure cannot reach reports itself
      // through `rasterFigure`'s own message rather than as a clipboard failure.
      const png = await this.rasterFigure(width, height, caption, ink)
      // An empty blob is `rasterFigure` refusing a size it has already explained
      // in the status line; overwriting that with "copied" would hide the reason.
      if (png.size === 0) return
      await copyPngToClipboard(Promise.resolve(png))
      this.exportStatus.textContent = 'copied'
    } catch (err) {
      this.exportStatus.textContent =
        err instanceof Error ? `copy failed: ${err.message}` : 'copy failed'
    }
  }

  /**
   * Put the caret in the box — the `/` key, and the palette.
   *
   * Named as every other view names it, because the shell now asks all of them
   * the same question. There is one box here and it is both things: `chrIV`,
   * `chrIV:1,000-2,000` and `GAL4` are three spellings of *where do I want to
   * be*, and the text decides which. It answered to `l` as well until `l` was
   * found to be the labels overlay too — see `SessionCommands`.
   */
  focusSearch(): void {
    this.locusInput.focus()
    this.locusInput.select()
  }

  /**
   * Go somewhere, because something outside asked — the Sequences card.
   *
   * Directly rather than through the view state, and that is the whole point.
   * A locus that reaches this view as a state patch has to survive two equality
   * gates on the way: `ViewStore.set` drops a patch that serialises to what is
   * already stored, and `applyLocus` drops one equal to what it last reported.
   * Both gates are right for what they were built for — no redundant history
   * entries, no re-applying a window mid-drag — and both are wrong for a click
   * on a list, which must move the view whether or not the address bar happens
   * to differ. Reporting still happens, so the hash follows as it always did.
   */
  showLocus(text: string): void {
    this.goTo(text)
  }

  /**
   * The stretch on screen, or `null` where the view is the whole genome or
   * straddles two sequences — what a deck cell reports to the maps (§25.3).
   */
  framedRange(): LocusRange | null {
    return this.currentRange()
  }

  /**
   * The stretch on screen **only where it is one** — `null` over the whole
   * genome, or across a junction.
   *
   * {@link framedRange} names the view by the sequence under its midpoint and
   * clips to it (`unitsToRange`), which is what a label and a deck's lock want.
   * A caller that is going to *compute over* the answer wants the other
   * question, and asking the first one got chromosome X predicted whole from a
   * whole-genome view (§34.7, `unitsWithinOneContig`).
   */
  framedWindow(): LocusRange | null {
    return unitsWithinOneContig(this.view, this.scale.domain as [number, number])
  }

  /**
   * Adopt the stretches another surface is looking at, **without reporting**.
   *
   * The deck's road into a tracks cell: the lead map's window, as loci. One
   * window is a locus; several — a genome-level map framed across sequences —
   * are shown from the first's start to the last's end, since the axis here
   * lays the sequences end to end as the map's does. Not reported back, which
   * is what keeps the cell out of the lock's feedback loop: the cell that was
   * *told* where to look does not then tell the deck. `false` where nothing
   * here answers to those sequences.
   */
  applyWindows(windows: readonly LocusWindow[]): boolean {
    const first = windows[0]
    const last = windows[windows.length - 1]
    if (first === undefined || last === undefined) return false
    const from = rangeToUnits(this.view, { contig: first.contig, start: first.start, end: first.end })
    const to = rangeToUnits(this.view, { contig: last.contig, start: last.start, end: last.end })
    if (from === null || to === null) return false
    const lo = Math.min(from[0], to[0])
    const hi = Math.max(from[1], to[1])
    if (!(hi > lo)) return false
    const [d0, d1] = this.scale.domain
    // Already there, to the pixel: the window the cell asked the maps for
    // has come back round. Moving again would be a frame of nothing and, on
    // a trackpad, a fight between two hands.
    // …once the view has been measured: before its first layout the scale is
    // one pixel wide and every window is "within a pixel" of every other.
    const tolerance = this.scale.pixels > 1 ? this.scale.unitsPerPixel : 0
    if (Math.abs(d0 - lo) <= tolerance && Math.abs(d1 - hi) <= tolerance) return true
    this.scale.setDomain([lo, hi])
    this.afterMove(false)
    return true
  }

  /**
   * Mark where another surface's pointer is, on this axis (§25.4).
   *
   * The lane-echo shape the map draws for a pointer on another panel's track,
   * for the same reason: one guide, wherever "here" came from. `null` clears.
   */
  showLocusEcho(
    loci: ReadonlyArray<{ contig: string; bp: number }> | { contig: string; bp: number } | null,
  ): void {
    // One place or several: a track or a bead names one, a cell of a map two —
    // the two ends of its contact, both of which the lanes beside that map mark.
    const next = loci === null ? [] : 'contig' in loci ? [loci] : [...loci]
    const same =
      next.length === this.echo.length &&
      next.every((locus, at) => locus.contig === this.echo[at]?.contig && locus.bp === this.echo[at]?.bp)
    if (same) return
    this.echo = next
    this.schedule()
  }

  /**
   * The tracks as one cell of the deck's figure (§16.5, §25.3): what
   * {@link rasterFigure} and {@link vectorFigure} draw before their caption,
   * on the deck's terms — the deck composes cells and writes no caption per
   * cell. Pixels at a dpi for its PNG, paths and text for its PDF, from one
   * size measured once.
   */
  deckFigure(): CellFigure {
    const { width, height } = this.figureSize()
    return {
      width,
      height,
      raster: (dpi) => this.exportCanvas(dpi),
      vector: (ctx) => this.paintPage(ctx, width, height),
    }
  }

  /**
   * How large the figure is: the whole canvas, name column included, down to
   * the last track — or the ideogram's own extent, key and names and all, which
   * is past the window where its chromosomes could not fit in one (§5.11).
   */
  private figureSize(): { width: number; height: number } {
    const frame = this.karyo
    if (this.karyotype !== null && frame !== null) {
      // Magnified, the window as the reader framed it (§5.11).
      if (frame.layout.zoom > 1) return { width: frame.options.width, height: frame.options.height }
      return { width: Math.ceil(frame.layout.width), height: Math.ceil(frame.layout.height) }
    }
    return { width: Math.max(this.canvasWidth, this.gutter + this.scale.pixels), height: this.heightOf(this.lanes) }
  }

  /**
   * The plot as a canvas at an export dpi, for the deck's PNG. `null` where
   * the page cannot open a canvas, which is a browser that cannot export at
   * all.
   */
  private exportCanvas(dpi: number): HTMLCanvasElement | null {
    const { width, height } = this.figureSize()
    const scale = scaleForDpi(dpi)
    const out = document.createElement('canvas')
    out.width = Math.max(1, Math.round(width * scale))
    out.height = Math.max(1, Math.round(height * scale))
    const ctx = out.getContext('2d')
    if (ctx === null) return null
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    this.paint(ctx, width, height, false)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, out.width, out.height)
    ctx.globalCompositeOperation = 'source-over'
    return out
  }

  /**
   * Publish the place under the pointer, or `null` once it has left — in the
   * file's coordinates, as the map publishes it, where the view is drawn
   * through an edit (§27.7): a model's beads and a deck's companions are the
   * file's.
   */
  private publishHover(x: number | null): void {
    const locus = x === null || x < this.gutter ? null : this.trackAxis.unitToLocus(this.atUnit(x))
    if (locus === null) {
      if (this.published) setHoverPlace(null)
      this.published = false
      return
    }
    this.published = true
    setHoverPlace({ loci: [{ contig: locus.contig, bp: locus.bp }], source: this.props.hoverSource ?? 'browser' })
  }

  /** Re-measure after a column was folded or the window changed shape. */
  remeasure(): void {
    const width = Math.max(1, this.stage.clientWidth)
    this.scale.setPixels(Math.max(1, width - this.gutter))
    this.schedule()
  }

  /**
   * Adopt a locus that came from *outside* — a link, the back button.
   *
   * The inverse of {@link report}, and required to be: what the hash carries has
   * to be what the box would accept, or a shared view opens somewhere else.
   */
  applyLocus(locus: string | undefined): void {
    // While the ideogram is drawn the window is where the browser goes back
    // to, and not a reason to tick a sequence: the ideogram draws the ticked
    // ones (§5.11). Left unapplied, so the ideogram put away applies it.
    if (this.karyotype !== null) return
    if (locus === this.reported) return
    this.reported = locus
    if (locus === undefined || locus === '') {
      this.scale.reset()
      this.afterMove(false)
      return
    }
    const parsed = parseLocus(locus, this.genome())
    if (parsed === null) {
      this.scale.reset()
      this.afterMove(false)
      return
    }
    if (parsed === 'whole') {
      this.scale.reset()
      this.afterMove(false)
      return
    }
    this.ensureOnAxis(parsed.contig)
    const units = rangeToUnits(this.view, parsed)
    if (units === null) return
    this.scale.setDomain(units)
    this.afterMove(false)
  }

  // -------------------------------------------------------------------------
  // Which sequences are on the axis
  // -------------------------------------------------------------------------

  /**
   * Rebuild the axis around the ticked sequences.
   *
   * The restriction is not a filter over a whole-genome axis; it *is* the axis,
   * built from a narrower assembly by the same function that builds the wide one
   * (§8.4). That is what makes a pan unable to leave the selection — there is
   * nothing outside it to pan to — rather than requiring a second clamp that the
   * wheel, the arrow keys and the drag-to-zoom would each have to remember.
   *
   * The window survives where it can. Ticking a second chromosome while reading
   * a promoter on the first should not throw the promoter away; opening the
   * whole of a selection, on the other hand, is what ticking one chromosome
   * *means*, so a view that was showing everything goes on showing everything.
   */
  private applySelection(): void {
    const next = this.props.selection.restrict(this.genome())
    if (next.contigs.length === 0) return
    const keep = this.reportedLocus() === undefined ? null : this.currentRange()
    this.view = next
    this.axis = assemblyAxis(next)
    this.trackAxis = axisThroughEdit(this.axis, this.lens()) ?? this.axis
    // Resets the domain to all of the new selection, which is the answer when
    // there is no window worth keeping.
    this.scale.setFull([0, Math.max(1, next.total)])
    const units = keep === null ? null : rangeToUnits(next, keep)
    if (units !== null) this.scale.setDomain(units)
    // The caret was measured into a lane of the outgoing axis, and the number in
    // it belongs to a view that no longer exists.
    this.editor.close()
    if (this.adopting) {
      this.clamp()
      this.schedule()
      return
    }
    this.afterMove(true)
  }

  /**
   * Tick a sequence that is being navigated to but is not on the axis.
   *
   * `adopting` is what keeps the hash honest across the two-step move that
   * follows. Ticking notifies, {@link applySelection} runs *inside* this call,
   * and reporting from there would write "the whole selection" to the address
   * bar a moment before the caller sets the window it was actually asked for —
   * which is only ever seen when the second report is suppressed, as it is when
   * a locus is being adopted *from* the hash.
   */
  private ensureOnAxis(contig: string): void {
    if (this.axis.segmentOf(contig) !== null) return
    this.adopting = true
    try {
      this.props.selection.ensure(contig)
    } finally {
      this.adopting = false
    }
  }

  // -------------------------------------------------------------------------
  // The reference's bases, edited, and ⌘F (§8.8)
  // -------------------------------------------------------------------------

  /** The genome on the axis: the assembly at the lengths the edit of its bases leaves them. */
  private genome(): Assembly {
    return this.props.sequenceEdit?.reference()?.assembly(this.props.assembly) ?? this.props.assembly
  }

  /** The lens every file's track is drawn through: §27's edit of a map, else the edit of the bases. */
  private lens(): EditedAssembly | null {
    return this.props.edited?.() ?? this.props.sequenceEdit?.reference()?.lens() ?? null
  }

  /** The reference row being edited, while a step of it is applied. */
  private editedEntry(): string | null {
    return this.props.sequenceEdit?.editedEntry() ?? null
  }

  /**
   * The axis a lane is drawn through where it is not the file's: the edited
   * reference, whose letters and GC the worker answers in edited coordinates,
   * and a find of it, whose hits are in them too. `undefined` for every other
   * track, which is drawn through the edit from the file's coordinates.
   */
  private ownAxisOf(entry: AnnotationEntry): LocusAxis | undefined {
    const edited = this.editedEntry()
    if (edited === null) return undefined
    if (entry.id === edited) return this.axis
    if (entry.id === this.find.rowId && this.find.reference === edited) return this.axis
    return undefined
  }

  /** Whether the letters of this row may be edited here: a reference, in a browser that edits, not another's turn. */
  private mayEdit(entry: string): boolean {
    const host = this.props.sequenceEdit
    if (host == null || this.props.edited?.() != null) return false
    if (this.props.store.byId(entry)?.kind !== 'sequence') return false
    const edited = host.editedEntry()
    return edited === null || edited === entry
  }

  /** The step this view is making, spliced into the letters it holds when the edit's listener hears of it. */
  private pendingSplice: SequenceStep | null = null

  /**
   * The edit changed — a step, an undo, a revert, or the row it edits came or
   * went: the axis at the new lengths, the window kept where it was in axis
   * units, the edited reference's letters spliced or read again and its GC read
   * again, the caret held to the sequence, and the find run over what the
   * sequence now reads.
   */
  private applySequenceEdit(step: SequenceStep | null): void {
    this.pendingSplice = null
    const was = this.drawnEdit
    const now = this.props.sequenceEdit?.reference() ?? null
    this.drawnEdit = now
    const domain: [number, number] = [this.scale.domain[0], this.scale.domain[1]]
    // A view of the whole genome stays one, however long the edit made it.
    const whole = domain[0] <= this.scale.full[0] && domain[1] >= this.scale.full[1]
    const next = this.props.selection.restrict(this.genome())
    if (next.contigs.length > 0) {
      this.view = next
      this.axis = assemblyAxis(next)
      this.trackAxis = axisThroughEdit(this.axis, this.lens()) ?? this.axis
      this.scale.setFull([0, Math.max(1, next.total)])
      if (!whole) this.scale.setDomain(domain)
    }
    // The step this view made is spliced into the letters it holds — before
    // the first step they are the file's, in the same coordinates — and every
    // other change reads them again.
    for (const entry of new Set([was?.edit.entry, now?.edit.entry])) {
      if (entry === undefined) continue
      if (step !== null && entry === now?.edit.entry) this.bases.splice(entry, step)
      else this.bases.invalidate(entry)
      this.cache.invalidate(entry)
    }
    this.holdEditing()
    this.find.rerun()
    this.afterMove(false)
  }

  /**
   * Edit a reference's letters (§8.8): from the letters selected on its lane,
   * or from the caret `at` names. Said in a toast, and not begun, where this
   * browser edits nothing or another reference is already being edited.
   */
  startEditing(at?: { entry: string; spot: EditSpot }): void {
    const held = this.residueSelection
    const from =
      at ??
      (held === null || held.row !== 'bases'
        ? null
        : { entry: held.entry, spot: { contig: held.stretch.contig, anchor: held.stretch.start, head: held.stretch.end } })
    if (from === null) {
      messageToast('Drag across a sequence’s letters, or click between two of them, to edit them.')
      return
    }
    if (!this.mayEdit(from.entry)) {
      messageToast(this.whyNotEdit(from.entry))
      return
    }
    this.editing = from
    this.residueCopy.classList.add('hidden')
    this.residueEdit.classList.add('hidden')
    this.syncEditing()
    this.canvas.focus({ preventScroll: true })
    this.schedule()
  }

  /** Stop editing: the keys are the app's again, and the letters selected stay selected — a caret goes. */
  stopEditing(): void {
    if (this.editing === null) return
    const { start, end } = spotStretch(this.editing.spot)
    this.editing = null
    if (!(end > start)) this.residueSelection = null
    this.syncEditing()
    this.schedule()
  }

  /** Whether a reference's letters are being edited. */
  get isEditing(): boolean {
    return this.editing !== null
  }

  /** Why a row's letters may not be edited here, in a sentence. */
  private whyNotEdit(entry: string): string {
    if (this.props.sequenceEdit == null || this.props.edited?.() != null) {
      return 'The letters are edited in the 1D browser with no map open: beside a map they are its file’s.'
    }
    if (this.props.store.byId(entry)?.kind !== 'sequence') return 'Only a sequence’s letters can be edited.'
    return 'Another sequence is being edited: revert its edits, or close it, to edit this one.'
  }

  /** Whether a reference's letters are drawn on its lane now: where they are not, nothing is typed into them. */
  private lettersDrawn(entry: string): boolean {
    const lane = this.lanes.find((each) => each.entry.id === entry)
    return lane !== undefined && this.residueRowFrame(lane, 'bases') !== null
  }

  /** The letters' selection, and the badge, as {@link editing} says. */
  private syncEditing(): void {
    const editing = this.editing
    if (editing !== null) {
      const { start, end } = spotStretch(editing.spot)
      this.residueSelection = { entry: editing.entry, row: 'bases', stretch: { contig: editing.spot.contig, start, end, reversed: false } }
    }
    this.editBadge.classList.toggle('hidden', editing === null)
    if (editing === null) return
    const { start, end } = spotStretch(editing.spot)
    const where =
      end > start
        ? `${fmt.bp(end - start)} selected · ${keyLabel(KEYS.copyPlot)} copies`
        : start === 0
          ? `before ${formatPosition(editing.spot.contig, 0)}`
          : `after ${formatPosition(editing.spot.contig, start - 1)}`
    this.editBadge.replaceChildren(el('strong', { text: 'editing' }), el('span', { text: ` · ${where} · Esc stops` }))
    this.editBadge.title =
      'Type A, C, G, T or N over the selection or at the caret, or paste any IUPAC code; ⌫ and ⌦ delete; ← → move, with ⇧ to select; ' +
      `${keyLabel('mod+v')} pastes, ${keyLabel('mod+x')} cuts, ${keyLabel(KEYS.undo)} undoes, ` +
      `${keyLabel(KEYS.redo)} redoes; Esc or Enter stops.`
  }

  /**
   * Hold the caret to the sequence after the edit changed under it — an undo
   * can take back the bases it stood after — and stop editing a row that is no
   * longer there to edit.
   */
  private holdEditing(): void {
    const editing = this.editing
    if (editing === null) return
    if (!this.mayEdit(editing.entry)) {
      this.stopEditing()
      return
    }
    const length = this.genome().contigs.find((contig) => contig.name === editing.spot.contig)?.length ?? 0
    const clamp = (at: number): number => Math.max(0, Math.min(length, at))
    this.editing = { entry: editing.entry, spot: { contig: editing.spot.contig, anchor: clamp(editing.spot.anchor), head: clamp(editing.spot.head) } }
    this.syncEditing()
  }

  /** The boundary between two bases nearest a canvas x, on a reference's lane: where a click puts the caret. */
  private caretAtX(entry: string, x: number): EditSpot | null {
    const locus = this.residueAxis(entry).unitToLocus(this.atUnit(x))
    if (locus === null) return null
    const length = this.genome().contigs.find((contig) => contig.name === locus.contig)?.length ?? 0
    return caretAt(locus.contig, Math.max(0, Math.min(length, Math.round(locus.bp))))
  }

  /** The bases a drag across a reference's letters touched, from the end it began at. */
  private spotBetween(entry: string, x0: number, x1: number): EditSpot | null {
    const stretch = this.residueStretch('bases', x0, x1, entry)
    if (stretch === null) return null
    return x1 >= x0
      ? { contig: stretch.contig, anchor: stretch.start, head: stretch.end }
      : { contig: stretch.contig, anchor: stretch.end, head: stretch.start }
  }

  /**
   * The letters selected, as they read, where every one of them is in hand and
   * there are no more than a step keeps (`WAS_MAX`): what a substitution's row
   * in the history says it replaced.
   */
  private selectedLetters(entry: string, spot: EditSpot, most = WAS_MAX): string | undefined {
    const { start, end } = spotStretch(spot)
    if (!(end > start) || end - start > most) return undefined
    const lane = this.lanes.find((each) => each.entry.id === entry)
    for (const { regions } of lane?.residues ?? []) {
      for (const region of regions) {
        if (region.contig !== spot.contig || region.start > start || region.end < end) continue
        return String.fromCharCode(...region.bases.subarray(start - region.start, end - region.start)).toUpperCase()
      }
    }
    return undefined
  }

  /** Make a step of the edit, and splice it into the letters in hand as the edit's listener hears of it. */
  private makeStep(entry: string, step: SequenceStep): boolean {
    const host = this.props.sequenceEdit
    if (host == null) return false
    this.pendingSplice = step
    if (host.apply(entry, step)) return true
    this.pendingSplice = null
    messageToast(this.whyNotEdit(entry))
    return false
  }

  /**
   * A key, while a reference is edited: a base typed, ⌫ ⌦, the arrows, ⌘Z
   * and ⇧⌘Z, ⌘X, ⌘A, Escape. `true` where the key was the edit's — and then it
   * is nobody else's: a letter typed here is a base and never a shortcut, a
   * letter that is no base is swallowed rather than let through to toggle a
   * panel under the reader's hands.
   */
  private editKey(event: KeyboardEvent): boolean {
    const editing = this.editing
    const host = this.props.sequenceEdit
    if (editing === null || host == null) return false
    // Zoomed out past the letters, or the lane put away: the editing is over,
    // and the key is the app's — a base typed where none can be seen is a base
    // nobody meant to type.
    if (!this.lettersDrawn(editing.entry)) {
      this.stopEditing()
      return false
    }
    // Only the tracks' keys: a box with the caret — the find's, the locus
    // box, a lane's name — types into itself, and a button presses.
    const target = event.target
    if (target !== this.canvas && target !== document.body && target !== document.documentElement && target !== null) {
      if (target instanceof Element && !this.stage.contains(target)) return false
      if (isTypingTarget(target) || target instanceof HTMLButtonElement) return false
    }
    if (event.metaKey || event.ctrlKey) {
      const key = event.key.toLowerCase()
      if (key === 'z') {
        if (event.shiftKey) host.redo()
        else host.undo()
        return true
      }
      if (key === 'y') {
        host.redo()
        return true
      }
      if (key === 'x') {
        this.cutLetters()
        return true
      }
      if (key === 'a') {
        const length = this.genome().contigs.find((contig) => contig.name === editing.spot.contig)?.length ?? 0
        this.editing = { entry: editing.entry, spot: { contig: editing.spot.contig, anchor: 0, head: length } }
        this.syncEditing()
        this.schedule()
        return true
      }
      // ⌘C copies, ⌘V pastes (the paste event), ⌘F finds: theirs.
      return false
    }
    if (event.altKey) return false
    if (event.key === 'Escape' || event.key === 'Enter') {
      this.stopEditing()
      return true
    }
    const length = this.genome().contigs.find((contig) => contig.name === editing.spot.contig)?.length ?? 0
    const done = editForKey(event, editing.spot, length, this.selectedLetters(editing.entry, editing.spot))
    if (done === null) {
      if (event.key.length !== 1) return false
      // Any other key that would type is kept from the app — a slip of the
      // finger between two bases must not open a dialog or leave the view —
      // and says what it would take to have it back.
      const shown = event.key === ' ' ? 'Space' : `“${event.key}”`
      messageToast(`${shown} types nothing: only A, C, G, T and N are typed, and another IUPAC code is pasted. Esc stops editing, and gives the keys back to the app.`)
      return true
    }
    if ('step' in done && !this.makeStep(editing.entry, done.step)) return true
    if (this.editing === null) return true
    this.editing = { entry: editing.entry, spot: done.spot }
    this.syncEditing()
    this.keepCaretInView()
    this.schedule()
    return true
  }

  /** ⌘V while editing: the bases on the clipboard over the selection, or at the caret. */
  private pasteLetters(text: string): void {
    const editing = this.editing
    if (editing === null) return
    const read = basesFromText(text)
    if ('reason' in read) {
      messageToast(`Nothing pasted: ${read.reason}`)
      return
    }
    if (read.bases === '') return
    const done = pasteAt(editing.spot, read.bases, this.selectedLetters(editing.entry, editing.spot))
    if (!this.makeStep(editing.entry, done.step) || this.editing === null) return
    this.editing = { entry: editing.entry, spot: done.spot }
    this.syncEditing()
    this.keepCaretInView()
    this.schedule()
  }

  /** ⌘X while editing: the letters selected onto the clipboard, then taken out. */
  private cutLetters(): void {
    const editing = this.editing
    if (editing === null) return
    const { start, end } = spotStretch(editing.spot)
    if (!(end > start)) return
    const stretch = { contig: editing.spot.contig, start, end, reversed: false }
    const entry = editing.entry
    const was = this.selectedLetters(entry, editing.spot)
    // Read before the step is made, which the worker hears of after this read.
    void copyStretch(this.props.client, entry, stretch).then(() => {
      if (this.editing?.entry !== entry) return
      if (!this.makeStep(entry, { op: 'replace', contig: stretch.contig, start, end, bases: '', ...(was === undefined ? {} : { was }) })) return
      this.editing = { entry, spot: caretAt(stretch.contig, start) }
      this.syncEditing()
      this.schedule()
    })
  }

  /** Pan so the caret is on screen, a little in from the edge it left by. */
  private keepCaretInView(): void {
    const editing = this.editing
    if (editing === null) return
    const unit = this.residueAxis(editing.entry).locusToUnit(editing.spot.contig, editing.spot.head)
    if (unit === null) return
    const [d0, d1] = this.scale.domain
    const margin = (d1 - d0) * 0.08
    if (unit < d0 + margin) this.scale.setDomain([unit - margin, unit - margin + (d1 - d0)])
    else if (unit > d1 - margin) this.scale.setDomain([unit + margin - (d1 - d0), unit + margin])
    else return
    this.nudged()
  }

  /**
   * A sequence lane's rows for its letters (§8.8): edit them — from the letters
   * selected on it, else at the place clicked — or stop; find in them; undo,
   * redo and revert the edit; and save the sequence the edit makes. Each says
   * why where it cannot act, and none is offered where this browser edits
   * nothing.
   */
  private editItems(lane: Lane, x: number): MenuItem[] {
    const host = this.props.sequenceEdit
    if (host == null) return []
    const entry = lane.entry.id
    const editingHere = this.editing?.entry === entry
    const lettersShown = lane.residues.length > 0
    const may = this.mayEdit(entry)
    const held = this.residueSelection?.entry === entry && this.residueSelection.row === 'bases' ? this.residueSelection : null
    const begin: MenuItem = editingHere
      ? { label: 'Stop editing the letters', hint: 'Esc', run: () => this.stopEditing() }
      : {
          label: held !== null && held.stretch.end > held.stretch.start ? 'Edit the letters selected' : 'Edit the letters here',
          hint: 'Enter',
          ...(may && lettersShown
            ? {
                run: () => {
                  if (held !== null) this.startEditing()
                  else {
                    const spot = this.caretAtX(entry, x)
                    if (spot !== null) this.startEditing({ entry, spot })
                  }
                },
              }
            : {
                disabled: true,
                run: () => {},
                title: !may ? this.whyNotEdit(entry) : 'Zoom in until the letters are drawn to edit them.',
              }),
        }
    const edited = host.editedEntry() === entry
    const applied = edited ? host.applied() : 0
    return [
      begin,
      { label: 'Find in the sequence…', hint: keyLabel(KEYS.findSequence), run: () => this.openFind() },
      {
        label: 'Undo the last edit',
        hint: keyLabel(KEYS.undo),
        ...(edited && host.canUndo() ? { run: () => host.undo() } : { disabled: true, run: () => {} }),
      },
      {
        label: 'Redo',
        hint: keyLabel(KEYS.redo),
        ...(host.canRedo() && (edited || host.editedEntry() === null) ? { run: () => host.redo() } : { disabled: true, run: () => {} }),
      },
      {
        label: 'Revert every edit',
        hint: applied > 0 ? `${fmt.int(applied)} ${applied === 1 ? 'edit' : 'edits'}` : '',
        title: 'The letters as the file has them, every edit kept to be redone',
        ...(applied > 0 ? { run: () => host.revert() } : { disabled: true, run: () => {} }),
      },
      {
        label: 'Save the edited sequence as FASTA…',
        title: applied > 0 ? 'Every sequence of the reference, with the edits in' : 'Nothing is edited yet: the file is its own FASTA',
        ...(applied > 0 ? { run: () => void this.saveEditedFasta() } : { disabled: true, run: () => {} }),
      },
      {
        label: 'Save the list of edits as VCF…',
        title:
          applied > 0
            ? 'Every change against the file it was opened from, for bcftools consensus, a genome browser or this app'
            : 'Nothing is edited yet: there is no change to list',
        ...(applied > 0 ? { run: () => void this.saveEditsVcf() } : { disabled: true, run: () => {} }),
      },
    ]
  }

  /**
   * The edited reference as FASTA, through the save dialog (§8.8): every
   * sequence of it in its order, the edited ones as they now read, named after
   * the reference — `S288C sequence.edited.fa`. Said in a toast, written or
   * not, with what was left out.
   */
  async saveEditedFasta(): Promise<void> {
    const host = this.props.sequenceEdit
    const edited = host?.reference() ?? null
    const entry = edited === null ? undefined : this.props.store.byId(edited.edit.entry)
    if (host == null || edited === null || entry === undefined) {
      messageToast('Nothing is edited yet: the file is its own FASTA.')
      return
    }
    const target = await this.editSaveTarget(entry, `${exportBaseName(entry.label)}.edited.fa`)
    if (target === null) return
    const client = this.props.client
    try {
      const out = await editedFasta(this.genome().contigs, async (contig, start, end) => {
        const got = await client.request<'bases'>({ kind: 'bases', entry: entry.id, regions: [{ contig, start, end }] })
        return got.regions[0]?.bases ?? null
      })
      await target.write(new Blob(out.parts as BlobPart[], { type: 'text/plain' }))
      const steps = edited.edit.cursor
      messageToast(
        `Wrote ${target.name}: ${fmt.int(out.written.length)} ${out.written.length === 1 ? 'sequence' : 'sequences'}, ` +
          `${fmt.bp(out.bases)}, with ${fmt.int(steps)} ${steps === 1 ? 'edit' : 'edits'}` +
          (out.missing.length === 0
            ? '.'
            : `; ${out.missing.slice(0, 3).join(', ')}${out.missing.length > 3 ? ' and others' : ''} not in ${entry.label}, left out.`),
      )
    } catch (err) {
      messageToast(`Could not write ${target.name}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /**
   * The list of edits as a VCF, through the save dialog (§8.8): one record per
   * change against the file the reference was opened from — its bases read as
   * the file has them — named after the reference, `S288C sequence.edits.vcf`.
   * Said in a toast, with what was left out.
   */
  async saveEditsVcf(): Promise<void> {
    const host = this.props.sequenceEdit
    const edited = host?.reference() ?? null
    const entry = edited === null ? undefined : this.props.store.byId(edited.edit.entry)
    if (host == null || edited === null || entry === undefined) {
      messageToast('Nothing is edited yet: there is no change to list.')
      return
    }
    const target = await this.editSaveTarget(entry, `${exportBaseName(entry.label)}.edits.vcf`)
    if (target === null) return
    const client = this.props.client
    const { names, lengths } = edited.edit.original
    const sequences = names.map((name, i) => ({ name, length: lengths[i] ?? 0 }))
    // The file the list is against: its address in the header, its name in the toast.
    const source = entry.source
    const reference = source.kind === 'local' ? source.name : source.kind === 'remote' ? source.url : entry.label
    const fileName = source.kind === 'local' || source.kind === 'remote' ? source.name : entry.label
    const latin1 = new TextDecoder('latin1')
    try {
      const out = await editsVcf(
        sequences,
        (name) => {
          const parts = edited.partsOf(name)
          return parts === null ? [] : changesOf(parts, sequences.find((each) => each.name === name)?.length ?? 0)
        },
        async (contig, start, end) => {
          const got = await client.request<'bases'>({ kind: 'bases', entry: entry.id, regions: [{ contig, start, end }], original: true })
          const region = got.regions[0]
          return region === undefined ? null : latin1.decode(region.bases)
        },
        { reference, source: `chromosomix ${VERSION}`, date: new Date() },
      )
      await target.write(new Blob([out.text], { type: 'text/plain' }))
      const count = out.records.length
      const left = [
        ...out.whole.map((name) => `${name} taken out whole, which no record can say`),
        ...out.missing.map((name) => `${name}, which ${entry.label} could not read`),
      ]
      messageToast(
        `Wrote ${target.name}: ${fmt.int(count)} ${count === 1 ? 'change' : 'changes'} on ` +
          `${fmt.int(out.sequences.length)} ${out.sequences.length === 1 ? 'sequence' : 'sequences'}, against ${fileName}` +
          (left.length === 0 ? '.' : `; left out: ${left.slice(0, 3).join('; ')}${left.length > 3 ? ' and others' : ''}.`),
      )
    } catch (err) {
      messageToast(`Could not write ${target.name}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /**
   * Where a file the edit makes goes, from the save dialog — never the file
   * the letters were read from (§8.8): saved over it, the edit would be in the
   * file, and every read the reference still makes of it by range would land
   * on other bytes. `null` where the reader cancelled, or chose that file.
   */
  private async editSaveTarget(entry: AnnotationEntry, name: string): Promise<SaveTarget | null> {
    const target = await chooseSaveTarget(name, 'text/plain')
    if (target === null) return null
    if (openedNames(entry.source).includes(target.name.toLowerCase())) {
      messageToast(`Nothing written: ${target.name} is the file the sequence was opened from, which an edit never changes. Save it under another name.`)
      return null
    }
    return target
  }

  // -- ⌘F -------------------------------------------------------------------

  /**
   * ⌘F: the find, its box at the right end of its lane under the reference,
   * the letters selected in it where there are some and no more than a find
   * takes. Where there is no sequence to find in, the locus box instead — which
   * finds a place or a gene — so the key is never the page's own find over a
   * canvas it cannot read.
   */
  openFind(): void {
    const held = this.residueSelection
    const seed =
      held !== null && held.row === 'bases'
        ? this.selectedLetters(held.entry, { contig: held.stretch.contig, anchor: held.stretch.start, head: held.stretch.end }, FIND_SEED_MAX)
        : undefined
    if (!this.find.start(seed)) this.focusSearch()
    this.schedule()
  }

  /** Whether the find is open. */
  get findOpen(): boolean {
    return this.find.open
  }

  /** The next hit of the find, or the one before. */
  findStep(by: 1 | -1): void {
    this.find.step(by)
  }

  /**
   * The reference a find searches: the one being edited, else the first
   * sequence row drawn, else the first loaded.
   */
  private findReference(): AnnotationEntry | null {
    const edited = this.editedEntry()
    const rows = this.props.store.entries.filter((entry) => entry.kind === 'sequence' && entry.status === 'ready')
    return rows.find((entry) => entry.id === edited) ?? rows.find((entry) => entry.visible) ?? rows[0] ?? null
  }

  /** The axis a find's hits are on: the edited sequence's, where it searched that. */
  private findAxis(): LocusAxis {
    const edited = this.editedEntry()
    return edited !== null && this.find.reference === edited ? this.axis : this.trackAxis
  }

  /** Where a new search walks from: the letters selected, else the left of the view. */
  private findFrom(): number {
    const held = this.residueSelection
    if (held !== null) {
      const unit = this.residueAxis(held.entry).locusToUnit(held.stretch.contig, held.stretch.start)
      if (unit !== null) return unit
    }
    return this.scale.domain[0]
  }

  /**
   * Go to a hit and select its letters (§8.8): left where it is if it is on
   * screen with its letters legible, else the window moved to it at a zoom
   * where they are, the hit in its middle. Where its reference may be
   * edited, the hit is the edit's selection, so a base typed replaces it.
   */
  private showHit(hit: FoundHit): void {
    const reference = this.find.reference
    if (reference === null) return
    const axis = this.findAxis()
    const a = axis.locusToUnit(hit.contig, hit.start)
    const b = axis.locusToUnit(hit.contig, hit.end)
    if (a === null || b === null) return
    const [d0, d1] = this.scale.domain
    const span = d1 - d0
    const legible = this.scale.pixels / Math.max(1, span) >= FIND_LEGIBLE_PX
    if (!(legible && a >= d0 && b <= d1)) {
      const want = Math.max(b - a + 24, legible ? span : this.scale.pixels / FIND_SHOW_PX)
      const middle = (a + b) / 2
      this.scale.setDomain([middle - want / 2, middle + want / 2])
      this.nudged()
    }
    const stretch = { contig: hit.contig, start: hit.start, end: hit.end, reversed: false }
    this.residueSelection = { entry: reference, row: 'bases', stretch }
    // Selected as letters selected by hand are: being edited, where they may
    // be, so once the box is left a base typed replaces the hit.
    if (this.mayEdit(reference)) {
      this.editing = { entry: reference, spot: { contig: hit.contig, anchor: hit.start, head: hit.end } }
      this.syncEditing()
    } else if (this.editing !== null) {
      this.stopEditing()
    }
    this.schedule()
  }

  // -------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------

  /**
   * What the box says it takes, from the file in front of the reader.
   *
   * Built by `locusPlaceholder` (§26.6) rather than written here, and rebuilt
   * whenever the store changes, because two of the four things it lists are
   * facts about what is loaded: the *example* is the assembly's own first
   * sequence — it used to be a hard-coded `chrI` over a genome whose sequences
   * are called `I…XVI` — and `a gene` is a promise only a loaded feature set can
   * keep (§8.5).
   */
  private syncPlaceholder(): void {
    // Through {@link fitPlaceholder}, because this bar is the narrowest place
    // the offer is made: at 1366 the box is 336 pixels and the sentence wants
    // 458, so the reader saw `I:1,000-20,000, a sequence, a ge` and could not
    // learn from it that `*` opens the whole genome. The fitter puts the whole
    // sentence in the box's tooltip, which has room for it at any width.
    fitPlaceholder(
      this.locusInput,
      locusPlaceholder({
        first: this.props.assembly.contigs[0]?.name,
        accepts: {
          sequence: true,
          gene: this.props.store.entries.some(
            (entry) => entry.payload?.kind === 'features' && searchesByName(entry.kind),
          ),
          band: this.props.store.entries.some(
            (entry) => entry.kind === 'ideogram' && entry.payload?.kind === 'features',
          ),
          whole: true,
        },
      }),
    )
  }

  private goTo(text: string): void {
    const parsed = parseLocus(text, this.genome())
    if (parsed === null) {
      this.locusInput.classList.add('is-bad')
      window.setTimeout(() => this.locusInput.classList.remove('is-bad'), 900)
      return
    }
    // In the ideogram a place is opened in the browser's own picture, as a click
    // on a chromosome opens it: one sequence is read along one axis (§5.11).
    // The whole genome is what the ideogram already shows.
    if (this.karyotype !== null) {
      if (parsed !== 'whole') this.props.onIdeogramChange?.(undefined, formatLocus(parsed))
      return
    }
    if (parsed === 'whole') {
      this.fit()
      return
    }
    this.ensureOnAxis(parsed.contig)
    const units = rangeToUnits(this.view, parsed)
    if (units === null) return
    this.scale.setDomain(units)
    this.afterMove(true)
  }

  private fit(): void {
    this.scale.reset()
    this.afterMove(true)
  }

  /**
   * Share the available height between the tracks, **equally**.
   *
   * The arithmetic is `heightThatFills`'s, in `trackControls.ts`, so the map's
   * Tracks card can ask the same question; what stays here is the *measurement* —
   * how much room this view has, which only this view can answer.
   *
   * Measured by {@link stageRoom}, from the top of the stage down to the foot of
   * the column this view was mounted in. Not against `this.el`, which is sized by
   * its own content: asking that how much room there is compares the tracks
   * against themselves and fits them to the height they already have, which is
   * a button that appears to do nothing.
   */
  fitTracks(): void {
    const lanes = this.lanes
    if (lanes.length === 0) return
    const stage = this.stageRoom()
    if (stage === null) return
    const room =
      stage - this.rulerHeight - LANE_GAP * (lanes.length + 1) - (this.standalone() ? STACK_BAR_ROOM : 0)
    const size = heightThatFills(room, lanes.length)
    if (size !== null) this.setTrackHeight(size)
  }

  /**
   * The other way out of a stretch: every lane down to the shortest of them.
   *
   * No measurement at all, which is what makes it the inverse of the button
   * beside it rather than a second opinion about the window. Stretch asks how
   * much room there is; this asks what the reader has already decided a small
   * lane is, and gives that answer to the rest — see `smallestLaneSize`.
   */
  shrinkTracks(): void {
    const size = smallestLaneSize(this.laneMembers())
    if (size !== null) this.setTrackHeight(size)
  }

  /** Give every lane one height, chosen rather than computed. */
  setTrackHeight(px: number): void {
    setTrackHeight(this.props.store, this.laneMembers(), px)
  }

  /**
   * The bar under the stack (§5.8): every track taller or shorter **together,
   * each in proportion** — a gene model drawn at half the height of the coverage
   * above it is still half as tall when the stack has doubled.
   *
   * The deck cell's height bar in look (`panels/cellHeight.ts`), for a different
   * thing: that one sets a picture's height and this one its lanes', so the
   * stack's foot follows the hand. Escape mid-drag puts every lane back; a
   * double click makes the stack fill the column, still in proportion — where
   * *Stretch the tracks* (`h`) makes them one height; the arrow keys step it.
   */
  private stackBarFor(): HTMLElement {
    const bar = el('div', {
      class: 'cell-resize browser-stack-resize hidden',
      attrs: { role: 'separator', 'aria-orientation': 'horizontal', tabindex: '0', 'aria-label': 'every track’s height' },
      title: 'Drag to make every track taller or shorter, each in proportion · double-click to fill the window',
    })
    bar.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return
      const from = this.stackHeights()
      const total = this.stackTotal()
      if (from.size === 0 || !(total > 0)) return
      event.preventDefault()
      bar.setPointerCapture(event.pointerId)
      bar.classList.add('is-dragging')
      const y0 = event.clientY
      const move = (moved: PointerEvent): void => this.scaleStack(from, (total + moved.clientY - y0) / total)
      const finish = (keep: boolean): void => {
        bar.removeEventListener('pointermove', move)
        bar.removeEventListener('pointerup', up)
        bar.removeEventListener('pointercancel', cancel)
        window.removeEventListener('keydown', abort, true)
        bar.classList.remove('is-dragging')
        if (bar.hasPointerCapture(event.pointerId)) bar.releasePointerCapture(event.pointerId)
        if (!keep) this.scaleStack(from, 1)
      }
      const up = (ended: PointerEvent): void => {
        move(ended)
        finish(true)
      }
      const cancel = (): void => finish(false)
      // Escape is the gesture's while it lasts, as a drag on the map's is.
      const abort = (key: KeyboardEvent): void => {
        if (key.key !== 'Escape') return
        key.preventDefault()
        key.stopPropagation()
        finish(false)
      }
      bar.addEventListener('pointermove', move)
      bar.addEventListener('pointerup', up)
      bar.addEventListener('pointercancel', cancel)
      window.addEventListener('keydown', abort, true)
    })
    bar.addEventListener('dblclick', () => this.fillStack())
    bar.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowUp' ? -STACK_KEY_STEP : event.key === 'ArrowDown' ? STACK_KEY_STEP : 0
      if (step === 0) return
      event.preventDefault()
      const total = this.stackTotal()
      if (total > 0) this.scaleStack(this.stackHeights(), (total + step) / total)
    })
    return bar
  }

  /**
   * Put the stack bar under the last lane, or away: on a stack with no lane in
   * it, and while this view leads a deck, which has no bar here (§5.8). `true`
   * where it is shown, so the canvas keeps the room for it.
   */
  private placeStackBar(content: number): boolean {
    const bar = this.stackBar
    if (bar === null) return false
    // Not under an ideogram, whose lanes stand beside every chromosome rather
    // than in one stack under the ruler.
    const shown = this.karyotype === null && this.lanes.length > 0 && this.standalone()
    bar.classList.toggle('hidden', !shown)
    if (shown) bar.style.top = `${content + 1}px`
    return shown
  }

  /** Each drawn track's height, by id: a lane's overlaid tracks take their host's. */
  private stackHeights(): Map<string, number> {
    const out = new Map<string, number>()
    for (const lane of this.lanes) {
      for (const member of [lane.entry, ...lane.overlaid]) out.set(member.id, lane.entry.style.size)
    }
    return out
  }

  /** The lanes' heights added up, each lane once: what the stack bar scales. */
  private stackTotal(): number {
    return this.lanes.reduce((sum, lane) => sum + lane.entry.style.size, 0)
  }

  /**
   * Every track's height times `factor`, from the heights in `from`: in
   * proportion, each held to what a lane may be (`trackControls.ts`), and
   * announced once for the lot (`AnnotationStore.restyleEach`).
   */
  private scaleStack(from: ReadonlyMap<string, number>, factor: number): void {
    const by = Math.max(0, factor)
    this.props.store.restyleEach([...from.keys()], (style, id) => ({
      size: laneSize((from.get(id) ?? style.size) * by),
    }))
  }

  /**
   * The stack's foot to the foot of the column, every lane in proportion — the
   * stack bar's double click: taller where the stack is short of the column,
   * shorter where it runs past it, so the whole of it is on screen.
   *
   * Against the column's own height, from where the stage stands in the
   * column's *content* rather than on the screen: the bar is pressed with the
   * column scrolled to the stack's foot, and measured on the screen the stage
   * then begins above the window, which counted the scrolled-off stretch as
   * room and filled nothing.
   */
  private fillStack(): void {
    const total = this.stackTotal()
    const stage = this.stageRoom()
    if (!(total > 0) || stage === null) return
    const room = stage - this.rulerHeight - LANE_GAP * (this.lanes.length + 1) - STACK_BAR_ROOM
    if (room > 0) this.scaleStack(this.stackHeights(), room / total)
    // Back to the top of the column, where the stack it was fitted to begins.
    this.scrollHost().scrollTop = 0
  }

  /** Whether this is the 1D browser on its own — not a deck's tracks cell, not a deck's lead. */
  private standalone(): boolean {
    return this.stackBar !== null && this.el.closest('.deck-grid') === null
  }

  /**
   * How tall the stage can be before the column runs out — the room
   * {@link screenHeight}, {@link fitTracks} and the stack bar's double click all
   * fill.
   *
   * **On its own, measured against the column that scrolls**: from where the
   * stage stands in the column's *content* — not on the screen, where a column
   * scrolled down to the stack's foot puts the stage's top above the window and
   * the scrolled-off stretch counted as room — to the column's foot, less what
   * stands under the stage (the deck's `+` edge, the column's padding).
   * {@link roomHost} was asked before, and it is sized by what is in it: the
   * room it reported was the canvas's own height, so a canvas grown under a tall
   * stack never gave the height back when the stack was made shorter, and
   * *Stretch* filled the grown canvas rather than the window.
   *
   * In a deck, against {@link roomHost}, the cell the browser is drawn in.
   */
  private stageRoom(): number | null {
    if (this.standalone()) {
      const column = this.scrollHost()
      const stage = this.stage.getBoundingClientRect()
      const top = stage.top - column.getBoundingClientRect().top - column.clientTop + column.scrollTop
      const frame = (this.el.closest('.deck-frame') ?? this.el).getBoundingClientRect()
      const padding = Number.parseFloat(window.getComputedStyle(column).paddingBottom)
      const below = Math.max(0, frame.bottom - stage.bottom) + (Number.isFinite(padding) ? padding : 0)
      return column.clientHeight - top - below
    }
    const host = this.roomHost()
    if (host === null) return null
    const padding = Number.parseFloat(window.getComputedStyle(host).paddingBottom)
    return (
      host.getBoundingClientRect().bottom -
      (Number.isFinite(padding) ? padding : 0) -
      this.stage.getBoundingClientRect().top
    )
  }

  /** The nearest ancestor that scrolls — the column this view is read in — or the page's own. */
  private scrollHost(): HTMLElement {
    for (let node = this.el.parentElement; node !== null; node = node.parentElement) {
      const overflow = window.getComputedStyle(node).overflowY
      if (overflow === 'auto' || overflow === 'scroll') return node
    }
    return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
  }

  /** The lanes this view is drawing, as the bulk height actions want them. */
  private laneMembers(): Array<{ members: AnnotationEntry[] }> {
    return this.lanes.map((lane) => ({ members: [lane.entry, ...lane.overlaid] }))
  }

  /**
   * Hand every track's value axis back to the data.
   *
   * One press for what is otherwise one press per lane, and the commonest thing
   * a reader wants after typing a bound into the wrong track or dragging three
   * ceilings about. A group needs nothing special done to it: `auto` resolves
   * through `groupRanges`, so the members of a group come back to one shared
   * pair rather than to their own — which is what belonging to a group means.
   */
  autoscaleAll(): void {
    for (const entry of this.props.store.entries) {
      if (!hasAMovableAxis(entry.kind) || entry.style.limits.auto) continue
      this.props.store.restyle(entry.id, { limits: { ...entry.style.limits, auto: true } })
    }
  }

  /**
   * The nearest ancestor that has a box, which is the one with the room.
   *
   * The immediate parent is a session's `display: contents` wrapper — it exists
   * so that a tab's three panels land in the shell's grid rather than inside a
   * box of their own, and the price is that it *has* no box: every rectangle it
   * reports is zero. Walking past it finds the column the view is actually in.
   */
  private roomHost(): HTMLElement | null {
    let node = this.el.parentElement
    while (node !== null) {
      if (node.getBoundingClientRect().height > 0) return node
      node = node.parentElement
    }
    return null
  }

  private zoomBy(factor: number, atPixel?: number): void {
    // The bar's buttons over the ideogram magnify it about the window's middle.
    if (this.karyotype !== null) {
      this.zoomKaryotype(factor)
      return
    }
    this.scale.zoomAt((atPixel ?? this.gutter + this.scale.pixels / 2) - this.gutter, factor)
    this.afterMove(true)
  }

  /**
   * Grey whichever steps have nowhere to go, and say where the others lead.
   *
   * The map's bar has done this since it had four buttons; the browser's pair of
   * magnifiers never did, so the zoom-out stayed live with the whole genome
   * already on screen and a press did nothing (§26.6). {@link zoomChanges} asks
   * the clamp the same question a press would.
   */
  private syncZoom(): void {
    ZOOM_STEPS.forEach((step, at) => {
      const node = this.zooms[at]
      if (node === undefined) return
      // The ideogram's camera (§5.11): magnified about the middle of the
      // window, from every chromosome whole to a base a pixel.
      if (this.karyotype !== null) {
        const layout = this.karyo?.layout
        const zoom = layout?.zoom ?? 1
        const most = layout?.most ?? 1
        node.disabled = step.out ? zoom <= 1 : zoom >= most * 0.999
        node.title = node.disabled
          ? step.out
            ? 'Every chromosome is whole on screen — there is nothing further out to go to'
            : 'The ideogram is magnified to a base a pixel — open a chromosome to go further'
          : `${step.out ? 'Shrink' : 'Magnify'} the ideogram ${step.label} about the middle of the window` +
            (step.factor === 3 || step.factor === 1 / 3 ? ` — or ${step.out ? '−' : '+'} with it focused` : '')
        return
      }
      node.disabled = !this.zoomChanges(1 / step.factor)
      const inner = step.factor === 3 || step.factor === 1 / 3
      node.title = node.disabled
        ? step.out
          ? 'The whole genome is on screen — there is nothing further out to go to'
          : 'This window is as narrow as the browser draws one'
        : `${step.out ? 'Widen' : 'Narrow'} the window ${step.label} about its own centre` +
          // Where the key works, not merely that there is one: `+` and `−` are
          // handlers on the canvas, so they answer once the tracks have been
          // clicked and not before, and a bare `(+)` promised otherwise (§26.4).
          (inner ? ` — or ${step.out ? '−' : '+'} with the tracks focused` : '')
    })
  }

  /**
   * Whether a press of this magnification would move anything.
   *
   * Asked of the window and the clamp rather than of the picture, because the
   * clamp is what decides: {@link clamp} holds the span between a readable floor
   * and the whole axis, so a press that lands outside that is a press that lands
   * where the view already is.
   */
  private zoomChanges(factor: number): boolean {
    const [d0, d1] = this.scale.domain
    const [f0, f1] = this.scale.full
    const span = d1 - d0
    const total = f1 - f0
    if (!(span > 0) || !(total > 0) || !(factor > 0)) return false
    const floor = Math.min(MIN_SPAN, total)
    const wanted = Math.min(Math.max(span / factor, floor), total)
    return Math.abs(wanted - span) > 1e-6
  }

  /** A step of a continuous gesture: repaint now, report once it settles. */
  private nudged(): void {
    this.afterMove(false)
    this.reportSoon()
  }

  private panBy(pixels: number): void {
    this.scale.panByPixels(pixels)
    this.afterMove(false)
    this.reportSoon()
  }

  /**
   * Write the locus to the address bar, but not sixty times a second.
   *
   * A pan reports on every frame and a trackpad wheel fires dozens of events per
   * gesture; `history.replaceState` at that rate is throttled outright by Safari
   * (100 calls in 30 seconds) and is wasted work everywhere else. The last
   * position of a gesture is the only one worth a history entry, so that is the
   * one written.
   */
  private reportSoon(): void {
    if (this.reportTimer !== null) clearTimeout(this.reportTimer)
    this.reportTimer = window.setTimeout(() => {
      this.reportTimer = null
      this.report()
    }, REPORT_DELAY)
  }

  /** Hand the current window to the shell, remembering what was handed over. */
  private report(): void {
    this.reported = this.reportedLocus()
    this.props.onLocusChange(this.reported)
  }

  /**
   * Keep the view inside the genome, and inside a readable span.
   *
   * Both clamps are the ones the heatmap makes for the same reasons: a view
   * scrolled past the last chromosome is a screen of nothing with no way back
   * that a hand would guess, and a span below a few dozen bases is a picture of
   * one base pair blown up across a monitor, which no track has the resolution
   * to fill.
   */
  private clamp(): void {
    const [full0, full1] = this.scale.full
    const total = full1 - full0
    let [d0, d1] = this.scale.domain
    const span = Math.min(Math.max(d1 - d0, Math.min(MIN_SPAN, total)), total)
    const middle = (d0 + d1) / 2
    d0 = middle - span / 2
    d1 = middle + span / 2
    if (d0 < full0) {
      d1 += full0 - d0
      d0 = full0
    }
    if (d1 > full1) {
      d0 -= d1 - full1
      d1 = full1
    }
    this.scale.setDomain([Math.max(full0, d0), Math.min(full1, d1)])
  }

  /** After any movement: clamp, report the new locus, and repaint. */
  private afterMove(report: boolean): void {
    this.clamp()
    const locus = this.reportedLocus()
    // `*` rather than a window, when the window *is* the genome. Writing
    // `X:1-745,751` there would name whichever sequence the midpoint fell in
    // and read as though the view were on it.
    this.locusInput.value = locus ?? '*'
    // On the view itself as well as in the box, since a tracks cell has no box
    // (§25.3): where it is looking is still a fact of the page.
    this.el.dataset.locus = locus ?? '*'
    this.syncZoom()
    if (report) {
      if (this.reportTimer !== null) clearTimeout(this.reportTimer)
      this.reportTimer = null
      this.report()
    }
    this.props.onWindowChange?.()
    this.schedule()
  }

  /**
   * The stretches on screen, per sequence, in the shape the deck hands its
   * cells (§25): what `MatrixPanel.framedRanges` answers for a map, for the
   * browser as a deck's lead. One window per stretch of the axis the domain
   * overlaps, each carrying its segment as a map's does — in the file's
   * coordinates, as a map's are, where the view is drawn through an edit (§27.7).
   */
  framedWindows(): LocusWindow[] {
    const [d0, d1] = this.scale.domain
    const out: LocusWindow[] = []
    for (const segment of this.trackAxis.segments) {
      const lo = Math.max(d0, segment.unitStart)
      const hi = Math.min(d1, segment.unitEnd)
      if (!(hi > lo)) continue
      // Low and high, whichever way the stretch reads (§27.2).
      const a = bpAt(segment, lo)
      const b = bpAt(segment, hi)
      out.push({
        contig: segment.contig,
        start: Math.min(a, b),
        end: Math.max(a, b),
        unitFrom: lo,
        unitTo: hi,
        segment,
      })
    }
    return out
  }

  /** The window, as one sequence and a span in it — what the box shows. */
  private currentRange(): LocusRange | null {
    return unitsToRange(this.view, this.scale.domain as [number, number])
  }

  /**
   * What the hash should carry: the window, or nothing at all.
   *
   * `undefined` for the whole genome, so a browser opened at its default view
   * produces a clean link rather than one pinning the assembly's exact length —
   * a number that would be wrong the moment the same tracks were opened against
   * a sizes file instead of a bigWig.
   */
  private reportedLocus(): string | undefined {
    const [d0, d1] = this.scale.domain
    const [f0, f1] = this.scale.full
    if (d0 <= f0 && d1 >= f1) return undefined
    const range = this.currentRange()
    return range === null ? undefined : formatLocus(range)
  }

  // -------------------------------------------------------------------------
  // Layout
  // -------------------------------------------------------------------------

  /**
   * The lanes to draw, and where each one sits.
   *
   * A group in **overlay** mode collapses to one lane: the first of its members
   * keeps its slot and the rest are drawn into it. That is what makes two
   * strands of an RNA-seq experiment, or a ChIP and its input, one picture
   * rather than two stacked ones you have to hold against each other — and
   * because a group already shares one pair of limits, the two are directly
   * comparable by construction.
   */
  private layout(): Lane[] {
    return this.stack().map((slot) => {
      const frame = this.frameAt(slot.acrossFrom, slot.thickness)
      const room = this.framesRoom(slot.host)
      const translation =
        room > 0 && slot.thickness > room
          ? {
              sequence: laneBand(frame, 0, slot.thickness - room),
              band: laneBand(frame, slot.thickness - room, room),
              row: scaleLength(FRAME_ROW),
              code: translationOf(slot.host.style).code,
              rung: 'none' as FramesRung,
              regions: [],
            }
          : null
      // The edited reference and a find of it are in the edited sequence's own
      // coordinates; every other lane is the file's, drawn through the edit (§8.8).
      const own = this.ownAxisOf(slot.host)
      return {
        entry: slot.host,
        overlaid: slot.overlaid,
        frame,
        ...(own === undefined ? {} : { axis: own }),
        profiles: [],
        residues: [],
        translation,
        reads: [],
        pending: null,
      }
    })
  }

  /**
   * {@link layout}'s slots as the store has them now, before a frame is cut
   * for any of them.
   *
   * Apart for the one reader that cannot wait for a draw: the track-height box
   * is told of a change when the store makes it, a frame before the repaint
   * that brings `this.lanes` up to date, so the lanes the last draw laid out
   * would answer it with the heights from before the change.
   */
  private stack(): Array<StackSlot<AnnotationEntry>> {
    // Both *file* cards, because in one dimension there is no "on the map" to
    // be an overlay of: a BED is boxes and a BEDPE is arcs, and each takes a
    // lane of its own like everything else here.
    // A structure is a row of the list and never a lane: its picture is the
    // deck's structure cell (§25), and a chain of 5 kb beads drawn as boxes
    // along an axis is one solid bar saying nothing.
    return planStack(this.stackEntries(), {
      groupOf: (entry) => entry.style.group,
      modeOf: (group) => this.props.groups.modeOf(group),
      // A sequence with its frames on is that much taller, so the height the
      // reader set stays the height of the residues (§8.8).
      sizeOf: (entry) => entry.style.size + this.framesRoom(entry),
      gap: LANE_GAP,
      from: this.rulerHeight + LANE_GAP,
      minimum: LANE_MIN_SIZE,
    })
  }

  /**
   * Where the names in the column end: clear of the data, of the handle hanging
   * before it, and of the attribute strip between the two (§8.24).
   */
  private get namesEnd(): number {
    return this.gutter - GUTTER_PAD - GRIP_ROOM - (this.strip?.width ?? 0)
  }

  /** The rows this view lays out as lanes, before they are planned into a stack. */
  private stackEntries(): AnnotationEntry[] {
    const held = this.props.map === undefined ? this.props.store.entries : this.props.store.entriesOn(this.props.map)
    // …and a called set is one row whichever surface its display puts it on
    // beside a map (§18.7): here there is no map, so a set drawn on one is a
    // track like a loaded BEDPE is, and the display is the map's business.
    // A tree stands over a map's cells (§8.12), and one dimension has none: it
    // is not a lane here.
    return held.filter(
      (entry) =>
        entry.visible && entry.status === 'ready' && entry.kind !== 'structure' && entry.kind !== 'dendrogram',
    )
  }

  /** The band a sequence lane's reading frames add under it, or nought (§8.8). */
  private framesRoom(entry: AnnotationEntry): number {
    if (entry.kind !== 'sequence' || !translationOf(entry.style).frames) return 0
    return framesThickness(scaleLength(FRAME_ROW))
  }

  private frameAt(acrossFrom: number, thickness: number): LaneFrame {
    // Captured by value: frames are rebuilt every draw, and a frame that read
    // the *current* gutter would move a lane drawn in a previous one.
    const gutter = this.gutter
    return {
      orientation: 'bottom',
      toPixel: (unit) => gutter + this.scale.toPixel(unit),
      toUnit: (pixel) => this.scale.toUnit(pixel - gutter),
      domain: this.scale.domain,
      alongFrom: gutter,
      alongTo: gutter + this.scale.pixels,
      acrossFrom,
      thickness,
    }
  }

  /** A canvas x as a position on the axis, through the name column. */
  private atUnit(x: number): number {
    return this.scale.toUnit(x - this.gutter)
  }

  /**
   * The stretch a drag-to-zoom covered, onto the clipboard.
   *
   * `chr:start-stop`, the form every tool in this field takes and the same one
   * the map's Shift-drag writes — one gesture, one string, whichever surface it
   * was made on (`ui/mapPick.ts`).
   *
   * Only within one sequence. The axis here is a concatenation, so a drag can
   * begin in one chromosome and end in another; that is a perfectly good thing
   * to zoom to and it is not a locus, so the zoom happens and nothing is
   * copied — better than clamping to the near end and handing back coordinates
   * for a region the reader did not select.
   */
  private copyBand(from: number, to: number, axis: LocusAxis = this.axis): void {
    const start = axis.unitToLocus(from)
    const end = axis.unitToLocus(to)
    if (start === null || end === null || start.contig !== end.contig) return
    void copyTextToClipboard(
      locusText({
        contig: start.contig,
        start: Math.round(start.bp),
        end: Math.round(end.bp),
      }),
    ).catch(() => {
      // An insecure context, or a browser that will not have it. Not worth a
      // dialog: the zoom the same gesture asked for has already happened.
    })
  }

  /** Total canvas height: the ruler, every lane, and the gaps between them. */
  private heightOf(lanes: Lane[]): number {
    const last = lanes[lanes.length - 1]
    return last === undefined
      ? this.rulerHeight + LANE_GAP
      : last.frame.acrossFrom + last.frame.thickness + LANE_GAP
  }

  /**
   * How tall the canvas is **on screen**: its content, or the room left in the
   * column under it, whichever is more.
   *
   * The tracks are a picture of an axis, and the axis does not stop where the
   * last one does. A reader pointing below the stack is pointing at a
   * coordinate — the crosshair belongs there and so does the readout — and until
   * the canvas reached that far there was nothing under the pointer to answer
   * with: the empty space was the column's, not the plot's, and the pointer
   * moved over it silently.
   *
   * Measured by {@link stageRoom}, as {@link fitTracks} measures, because it is
   * the same question about the same room. The measurement cannot chase its own
   * tail: what it reads is where the stage *begins* and what stands *under* it,
   * neither of which depends on how tall this canvas turns out to be — so a
   * canvas grown under a tall stack gives the height back when the stack is
   * made shorter.
   *
   * Only on screen. A figure is a picture of the tracks, and blank paper under
   * them is not part of it — so {@link heightOf} is what the export asks for.
   */
  private screenHeight(content: number): number {
    const room = this.stageRoom()
    return room === null ? content : Math.max(content, Math.floor(room))
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  /**
   * The clock the tiles in flight breathe to, or `null` where the frame must
   * be still (§34.4).
   *
   * Reading `performance.now()` here rather than once per frame costs nothing
   * and keeps the two lane surfaces from having to agree on a frame clock;
   * what matters is only that it moves.
   */
  private animating(): number | null {
    if (!this.liveFrame) return null
    this.breathing = true
    return performance.now()
  }

  private schedule(): void {
    if (this.frameHandle !== 0 || this.disposed) return
    this.surface?.wait('paint', true)
    this.frameHandle = requestAnimationFrame(() => {
      this.frameHandle = 0
      this.breathing = false
      this.draw()
      // A tile is still in the model: ask for another frame, so the
      // placeholders over it keep moving (§34.4). Only while there is one — a
      // lane with nothing in flight draws on demand as it always has, and this
      // app measures the processor it is costing on its own status bar.
      if (this.breathing && !this.disposed) this.schedule()
      // A Tab out of a lane's box, now that the boxes are the ones on screen.
      const tabbing = this.tabbing
      if (tabbing !== null) {
        this.tabbing = null
        this.tabOn(tabbing.from, tabbing.step)
      }
      // The draw above asked for whatever its lanes lack, so those reads are
      // counted before the paint is said to have been made (`perf/rendered.ts`).
      this.surface?.wait('lanes', this.waiting())
      this.surface?.wait('paint', false)
    })
  }

  /**
   * Whether a lane here is still on its way: a window, a stretch of residues or
   * a pile being read, or a track still opening, which asks for its own window
   * the frame it lands.
   */
  private waiting(): boolean {
    if (this.cache.busy || this.bases.busy || this.piles.busy) return true
    return this.props.store.entries.some((entry) => entry.visible && entry.status === 'loading')
  }

  /**
   * Put the caret in the next lane box of the kind a Tab left (§26.8): the
   * next track's name down the stack, or the next end of a range — a lane's
   * bottom, its top, then the next lane's. None past the last, where the
   * caret is let go.
   */
  private tabOn(from: EditorAt, step: 1 | -1): void {
    const stops: TabStop[] =
      from.kind === 'name'
        ? this.nameHits.map((target) => ({
            at: { kind: 'name', id: target.entry.id, place: '' },
            open: () => this.editor.openName(target, NO_OFFSET),
          }))
        : this.rangeHits.map((target) => ({
            at: { kind: 'limit', id: target.entries[0]?.id ?? '', part: target.hit.part, place: '' },
            open: () => this.editor.openLimit(target, NO_OFFSET),
          }))
    tabAlong(stops, from, step)
  }

  private draw(): void {
    // The plot options *before* the lanes are filled, not only before they are
    // painted. `fill` reads `this.text`: the name strip is one of an alignment
    // lane's fixed bands, so whether the lane is labelled decides whether a
    // read row fits at all and therefore which rung the lane fetches for. Read
    // after the fill, it would fetch against the previous frame's answer and
    // paint against this one — the two disagreeing for a frame on every toggle.
    const options = getPlotOptions()
    this.text = options.text
    this.fills = options.fills
    this.outline = options.outline
    this.baseline = options.baseline
    this.crosshair = options.crosshair

    const live = new Set(this.props.store.entries.map((entry) => entry.id))
    this.cache.prune(live)
    this.cache.revise(this.props.store.entries)
    this.bases.prune(live)
    // The third cache, and it was missed when it was added. Its `prune` and
    // `destroy` were written, documented and never called — so a BAM removed
    // mid-decode left the worker inflating BGZF blocks for a lane that no
    // longer existed, in front of every other lane's `sample`, and left the
    // largest payload this worker sends alive for the life of the tab.
    this.piles.prune(live)
    this.dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
    // The ideogram is another layout of the same lanes, and lays itself out —
    // with no lane for the find's box or the editing's badge to stand over.
    if (this.karyotype !== null) {
      this.find.bar.style.visibility = 'hidden'
      this.editBadge.classList.add('hidden')
      this.drawKaryotype()
      return
    }
    const width = Math.max(1, this.stage.clientWidth)
    this.canvasWidth = width
    // The name column, before anything is placed against it: it decides where
    // the axis begins, so it has to be settled before the scale knows how many
    // pixels it has. Capped at a third of the window — a column wider than that
    // is a panel, and the tracks are what this view is.
    this.nameColumn =
      options.gutter && options.text
        ? // Up, not to the nearest: the widest name is the column's measure, and
          // half a pixel short of it is a name cut for want of half a pixel.
          clampNameColumn(this.pinnedColumn ?? Math.ceil(this.wantGutter), width)
        : 0
    // …and the handles' own margin before it, which is there whether or not the
    // names have a column: a handle hangs outside its lane, and outside the
    // first lane of this view is off the left of the canvas unless the canvas
    // keeps it a strip. Thirteen pixels, once, for the whole picture — against
    // the alternative, which was every track name shifted along to make room and
    // handles that could only appear on hover.
    //
    // The groups' names have a band of their own before it (§8.8), whenever a
    // track shown here is in a group — whether or not its run is tall enough to
    // hold the word, so that the axis does not move when a track is resized.
    //
    // And the attribute strip (§8.24), after the names' column where there is
    // one and before the handles' room either way: its own switch, not the
    // column's, so the names can stand over the tracks and the strip still
    // before them. It takes room of its own (`stripMargins`) rather than any
    // of the data's.
    const shown = this.stackEntries()
    this.strip = options.strip ? planStrip(this.props.store, this.attributes, shown) : null
    const margin = stripMargins({
      grouped: options.text && shown.some((entry) => entry.style.group !== ''),
      nameColumn: this.nameColumn,
      strip: this.strip?.width ?? 0,
    })
    this.labelBand = margin.band
    this.gutter = margin.gutter
    this.scale.setPixels(Math.max(1, width - this.gutter))
    this.clamp()

    this.lanes = this.layout()
    for (const lane of this.lanes) this.fill(lane)
    // Down to the foot of the column rather than to the foot of the last track:
    // the axis carries on past the stack, and so does what a reader can point
    // at. See {@link screenHeight}. Measured before the canvas is resized, so
    // the read costs nothing the `clientWidth` above has not already paid for.
    const content = this.heightOf(this.lanes)
    const bar = this.placeStackBar(content)
    const height = this.screenHeight(content + (bar ? STACK_BAR_ROOM : 0))

    this.canvas.style.width = `${width}px`
    this.canvas.style.height = `${height}px`
    const wantWidth = Math.max(1, Math.round(width * this.dpr))
    const wantHeight = Math.max(1, Math.round(height * this.dpr))
    if (this.canvas.width !== wantWidth) this.canvas.width = wantWidth
    if (this.canvas.height !== wantHeight) this.canvas.height = wantHeight

    const ctx = this.canvas.getContext('2d')
    if (ctx === null) return
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    this.paint(ctx, width, height)
    // The stage and the canvas share an origin here, so the layer needs no
    // offset — beside a map the same call is given one, because the stacks are
    // grid items and the layer is positioned against the grid.
    this.controls.sync(this.marks, NO_OFFSET)
    this.placeOverLanes()
    this.zoomNote.textContent = this.zoomPhrase()
  }

  /**
   * Everything on the canvas, at whatever scale the context is set to.
   *
   * `chrome` is what separates the screen from a saved figure: the handles are
   * controls, they are on screen because the pointer is over a track, and `S`
   * can be pressed with the pointer exactly there.
   */
  private paint(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    chrome = true,
  ): void {
    // Whether anything on this frame may move. A figure is one still picture,
    // so the placeholders over the tiles a model is working on (§34.4) are
    // drawn at rest in it rather than caught mid-breath — and a PDF, which has
    // no frames at all, would otherwise record whatever phase the clock
    // happened to be at.
    this.liveFrame = chrome
    // Read once for the whole frame: every lane asks the same question, and the
    // export asks it too so that what is saved is what was on screen. `draw`
    // has already done this for its own pass; the export enters here directly,
    // which is why it is read in both places rather than only in `draw`.
    const options = getPlotOptions()
    this.text = options.text
    this.fills = options.fills
    this.outline = options.outline
    this.baseline = options.baseline
    this.crosshair = options.crosshair
    this.chrome = chrome
    if (this.karyotype !== null) {
      const frame = chrome ? this.karyo : this.karyotypeFigure()
      if (frame !== null) this.paintKaryotype(ctx, frame, chrome)
      return
    }
    const palette = readCanvasPalette(this.canvas)
    // The ruler starts where the tracks start. It has to: it is the axis they
    // are drawn against, and a coordinate strip that began at the edge of the
    // canvas while the data began after the name column would put every tick a
    // column's width away from the base pair it names.
    const ruler = {
      x: this.gutter,
      y: 0,
      width: width - this.gutter,
      height: this.rulerHeight,
      toPixel: (unit: number) => this.gutter + this.scale.toPixel(unit),
      axis: this.axis,
      domain: this.scale.domain,
      palette: {
        text: palette.labelColor,
        faint: palette.labelColor,
        line: palette.plotBorderColor,
        divider: palette.plotBorderColor,
        band: palette.bandColor,
        halo: palette.labelHaloColor,
      },
      dpr: this.dpr,
      fonts: { ruler: scaleFont(RULER_FONT), tick: scaleFont(TICK_FONT) },
    }
    this.bands = drawRuler(ctx, ruler)
    // Where the tracks end, which on screen is not where the canvas does: the
    // canvas reaches the foot of the column so that a reader can point below the
    // stack ({@link screenHeight}). What follows the pointer belongs down there
    // and what describes the *picture* does not — a sequence boundary is a mark
    // on the tracks, and a rule carrying it through a screen's worth of blank
    // space is a divider between two things that are not there.
    const foot = this.heightOf(this.lanes)
    drawBoundaries(ctx, ruler, this.rulerHeight, foot)

    this.layouts.clear()
    this.piled.clear()
    this.rangeHits = []
    this.nameHits = []
    this.marks = []
    this.gripRows.clear()
    this.drawnPairs.clear()
    this.measuredGutter = 0
    const groups = this.groupRanges()
    for (const lane of this.lanes) this.paintLane(ctx, lane, groups, palette)
    // The pair each track is drawn against, for its row on the Tracks card —
    // the screen's, and never a saved figure's.
    if (chrome) for (const [id, pair] of this.drawnPairs) noteDrawnLimits(id, pair)
    // What the labels just drawn would have needed. Used by the *next* frame,
    // which is the only order available: the width depends on the text and the
    // text is measured by drawing it.
    this.wantGutter = Math.max(40, this.measuredGutter)
    // …and that next frame asked for, when the names drawn want another
    // column than the one they were drawn in: names changed all at once — by a
    // template (§8.24), a split — would otherwise wait in the old column for
    // whatever moves next.
    if (
      chrome &&
      this.nameColumn > 0 &&
      this.pinnedColumn === null &&
      clampNameColumn(Math.ceil(this.wantGutter), this.canvasWidth) !== this.nameColumn
    ) {
      this.schedule()
    }
    // The bar for each run of grouped lanes, at the left of the strip this view
    // keeps for its handles — the one place a mark about a lane can go without
    // being ink on somebody's data.
    drawGroupBars(
      ctx,
      groupRuns(
        this.lanes.map((lane) => ({
          group: (lane.profiles[0]?.entry ?? lane.entry).style.group,
          colour: (lane.profiles[0]?.entry ?? lane.entry).style.colour,
          acrossFrom: lane.frame.acrossFrom,
          thickness: lane.frame.thickness,
        })),
        LANE_GAP,
      ),
      {
        horizontal: true,
        along: 0,
        labelAlong: GROUP_LABEL_AT,
        text: this.text,
        font: scaleFont(GROUP_FONT),
      },
    )

    // What each track is, after the names and before the handles (§8.24): on
    // the canvas, so a figure has it as the screen does; the buttons over it
    // are the screen's alone.
    const strip = this.strip
    if (strip !== null) {
      const top = Math.min(...this.lanes.map((lane) => lane.frame.acrossFrom))
      const drawn = paintStrip(
        ctx,
        strip,
        this.lanes.map((lane) => ({
          entries: lane.profiles.length > 1 ? lane.profiles.map((profile) => profile.entry) : [lane.entry],
          acrossFrom: lane.frame.acrossFrom,
          thickness: lane.frame.thickness,
        })),
        {
          horizontal: true,
          from: this.gutter - GRIP_ROOM - strip.width,
          // Up from above the first lane, as far as the top edge less a hair:
          // the ruler's height is all the room a name has, and a word cut is
          // worse.
          head: 'before',
          room: Math.max(0, top - 8),
        },
        palette.labelColor,
        // Which name the tracks stand sorted by is the screen's to say; a
        // figure is the order, not how it was reached.
        chrome ? sortedBy(this.props.store) : null,
      )
      if (chrome) this.stripControls.sync(drawn.cells, drawn.heads)
    } else if (chrome) {
      this.stripControls.clear()
    }

    // The reader's own marks, over the tracks and under everything that follows
    // the pointer. To the foot of the picture: on screen that is the bottom of
    // the column, in a saved figure the last track — `height` is whichever the
    // caller is drawing, which is what makes a mark end where the figure does.
    this.paintManual(ctx, height)

    // Under the shared preference, like everything else drawn over the data: a
    // reader who turned the crosshair off beside a map meant it off.
    //
    // And only where the pointer is on the **axis**. The line says "this
    // coordinate", and the strip before the axis — the handles' margin and the
    // name column when it is on — holds no coordinate at all: a line drawn
    // through a column of track names is pointing at a word.
    const hover = this.hover
    const guided = hover !== null && this.crosshair && hover.x >= this.gutter
    if (guided) {
      drawGuide(ctx, hover.x, 0, height, CROSSHAIR_COLOR, this.dpr)
    }
    // Another surface's pointer, at the same coordinate on this axis: a bead
    // under the hand in the structure cell, a cell on a map of the deck (§25.4).
    // The same guide, so a reader learns one mark for "here" everywhere — and
    // under the same preference, as the lanes beside a map draw theirs: a
    // tracks cell under a map went on following the map's pointer with the
    // crosshair turned off, which read as the toggle not reaching the tracks.
    if (chrome && this.crosshair) {
      for (const echo of this.echo) {
        const unit = this.trackAxis.locusToUnit(echo.contig, echo.bp)
        if (unit === null) continue
        const px = this.gutter + this.scale.toPixel(unit)
        if (px >= this.gutter && px <= width) drawGuide(ctx, px, 0, height, CROSSHAIR_COLOR, this.dpr)
      }
    }
    // The resize grip, where the pointer is on a lane's lower border. The
    // cursor is the drawn arrowhead everywhere here — it is what points at a
    // base pair — so an affordance that lives in the cursor would not exist.
    const border = this.lanes.find((lane) => lane.entry.id === this.gripping)
    if (border !== undefined) {
      ctx.save()
      ctx.strokeStyle = CROSSHAIR_COLOR
      ctx.lineWidth = 2
      ctx.beginPath()
      const edge = border.frame.acrossFrom + border.frame.thickness + 1
      ctx.moveTo(0, edge)
      ctx.lineTo(width, edge)
      ctx.stroke()
      ctx.restore()
    }
    // …and the pill that says the border is there before the pointer is on it
    // (`render/lane.ts`, as beside a map): on the lane under the pointer, under
    // the pointer along it — faint while the hand is anywhere on the track, the
    // rule's blue on the rule once it is on the border, and along the border
    // with the hand for as long as it drags it. Not through any other gesture,
    // which is the hand busy with something the pill does not offer.
    if (chrome) {
      const sizing = this.drag?.mode === 'resize' ? this.drag : null
      const free = this.drag === null || this.drag.mode === 'press'
      const hit = sizing === null && free && this.hover !== null ? this.laneAt(this.hover.y) : null
      const lane = sizing === null ? hit?.lane : this.lanes.find((one) => one.entry.id === sizing.entry.id)
      const along = sizing === null ? this.hover?.x : sizing.x
      if (lane !== undefined && along !== undefined) {
        const held = sizing !== null || hit?.onBorder === true
        drawBorderPill(
          ctx,
          lane.frame,
          borderPillAlong(lane.frame, along),
          // From the lane's floor outward, where the rule starts too.
          lane.frame.acrossFrom + lane.frame.thickness + BORDER_PILL_ACROSS / 2,
          held ? CROSSHAIR_COLOR : palette.labelColor,
          held ? 1 : GRIP_IDLE,
        )
      }
    }
    // The column's own edge, on the same terms: drawn where the pointer is on it
    // or while it is being dragged, and never on a figure. A column has no
    // visible boundary at rest — the names' right edge *is* the boundary — so
    // this is the whole of what says the boundary can be moved.
    if (chrome && this.nameColumn > 0 && (this.onColumn || this.drag?.mode === 'column')) {
      ctx.save()
      ctx.strokeStyle = CROSSHAIR_COLOR
      ctx.lineWidth = 2
      ctx.beginPath()
      const edge = snapTo(this.gutter, this.dpr)
      ctx.moveTo(edge, this.rulerHeight)
      // To the foot of the *tracks*, for the reason the boundaries stop there:
      // the column holds names, the names are beside the tracks, and its edge is
      // as long as the thing it is the edge of.
      ctx.lineTo(edge, foot)
      ctx.stroke()
      ctx.restore()
    }
    // A handle for every lane, in the margin the view keeps for them, and never
    // on a figure: a column of grey dots means nothing to a reader of the saved
    // picture. The one under the pointer — or the one being carried — is drawn
    // at full strength, which is the only feedback it needs to give.
    if (chrome) {
      const held = this.drag?.mode === 'reorder' ? this.drag.entry.id : null
      const under = this.hover === null ? null : (this.laneAt(this.hover.y)?.lane.entry.id ?? null)
      const active = held ?? under
      for (const lane of this.lanes) {
        const across = this.gripRow(lane)
        drawGrip(ctx, lane.frame, across, palette.labelColor, lane.entry.id === active ? 1 : GRIP_IDLE)
      }
    }
    if (this.drag?.mode === 'select') {
      const from = Math.min(this.drag.x0, this.drag.x)
      const to = Math.max(this.drag.x0, this.drag.x)
      ctx.save()
      ctx.fillStyle = CROSSHAIR_COLOR
      ctx.globalAlpha = 0.15
      ctx.fillRect(from, 0, Math.max(1, to - from), height)
      ctx.restore()
      this.paintSelectionMarks(ctx, this.drag.x0, this.drag.x, height, palette)
    }
    this.paintResidueSelection(ctx, palette)
  }

  /**
   * The residues, or the row of one reading frame, under a point of a sequence
   * lane drawn at base resolution — where a drag selects rather than pans (§8.8).
   */
  private residuesAt(y: number): { lane: Lane; row: ResidueRow } | null {
    const hit = this.laneAt(y)
    if (hit === null || hit.onBorder || hit.lane.entry.kind !== 'sequence') return null
    const lane = hit.lane
    const translation = lane.translation
    const strip = translation?.sequence ?? lane.frame
    if (lane.residues.length > 0 && y >= strip.acrossFrom && y < strip.acrossFrom + strip.thickness) {
      return { lane, row: 'bases' }
    }
    if (translation === null || !codonsDrawn(translation.rung)) return null
    const band = translation.band
    if (y < band.acrossFrom || y >= band.acrossFrom + band.thickness) return null
    const frame = frameAtAcross(y - band.acrossFrom, translation.row)
    return frame === null ? null : { lane, row: frame }
  }

  /** The strip one row of a sequence lane is drawn in, while it is drawn at all. */
  private residueRowFrame(lane: Lane, row: ResidueRow): LaneFrame | null {
    const translation = lane.translation
    if (row === 'bases') return lane.residues.length > 0 ? (translation?.sequence ?? lane.frame) : null
    if (translation === null || !codonsDrawn(translation.rung)) return null
    return frameRows(translation.band, translation.row)[READING_FRAMES.indexOf(row)] ?? null
  }

  /**
   * A drag's two ends as the stretch it selects: every base it touches, or
   * every codon of the frame — read the way the strand on screen runs, which on
   * a reversed stretch of an edit is the other frame (§27.2).
   */
  private residueStretch(row: ResidueRow, x0: number, x1: number, entry?: string): SequenceStretch | null {
    const axis = this.residueAxis(entry)
    const stretch = stretchBetween(axis, this.atUnit(Math.min(x0, x1)), this.atUnit(Math.max(x0, x1)))
    if (stretch === null || row === 'bases') return stretch
    return codonStretch(stretch, readFrameOf(row, stretch.reversed))
  }

  /**
   * The axis a sequence lane's letters are placed on: the edited reference's
   * own coordinates for the row being edited (§8.8), the file's for any other.
   */
  private residueAxis(entry: string | undefined): LocusAxis {
    if (entry === undefined) return this.trackAxis
    const lane = this.lanes.find((each) => each.entry.id === entry)
    return lane?.axis ?? (entry === this.editedEntry() ? this.axis : this.trackAxis)
  }

  /** Put the selected letters on the clipboard: bases, or the frame's amino acids. */
  private copyResidues(): void {
    const held = this.residueSelection
    // A caret holds no letters to copy.
    if (held === null || held.stretch.end <= held.stretch.start) return
    const lane = this.lanes.find((each) => each.entry.id === held.entry)
    const code = lane?.translation?.code ?? (lane === undefined ? 1 : translationOf(lane.entry.style).code)
    void copyStretch(
      this.props.client,
      held.entry,
      held.stretch,
      held.row === 'bases' ? null : { frame: readFrameOf(held.row, held.stretch.reversed), code },
    )
  }

  /**
   * Show the selection's copy button while the pointer is over the selection —
   * at its far end, just under the row, where the hand already is — and hide it when
   * the pointer leaves for anywhere but the button itself.
   */
  private showResidueCopy(x: number, y: number): void {
    const box = this.residueBox()
    const held = this.residueSelection
    // While the letters are being edited the badge says what the keys do, the
    // copy key among them, and nothing else stands under the row (§8.8).
    const some = this.editing === null && box !== null && held !== null && held.stretch.end > held.stretch.start
    // *edit* beside *copy* where the letters may be edited: the bases row of a
    // reference this browser may edit, once Escape stopped the editing of it.
    const editable = some && held !== null && held.row === 'bases' && this.mayEdit(held.entry)
    const width = editable ? 104 : 56
    // Under the row, at the far end: over it, the chips name the two ends. At
    // the near end where the find's box is over the far one.
    const top = (box?.bottom ?? 0) + 2
    let left = box === null ? 0 : Math.max(0, Math.min(box.right - 24, this.canvasWidth - width))
    if (box !== null && this.underFindBar(left, top, width, 24)) left = Math.max(this.gutter, box.left - width - 4)
    // The chips' own strip under the row counts as over it, so the hand can reach them.
    const over =
      some && box !== null && x >= Math.min(box.left, left) && x <= Math.max(box.right, left + width) &&
      y >= box.top && y <= box.bottom + 24
    this.residueCopy.classList.toggle('hidden', !over)
    this.residueEdit.classList.toggle('hidden', !(over && editable))
    if (!over) return
    this.residueCopy.style.left = `${left}px`
    this.residueCopy.style.top = `${top}px`
    this.residueEdit.style.left = `${left + 48}px`
    this.residueEdit.style.top = `${top}px`
  }

  /** Whether a box laid over the lanes, in canvas pixels, would be under the find's while it is shown. */
  private underFindBar(left: number, top: number, width: number, height: number): boolean {
    const bar = this.find.bar
    return (
      this.find.rowId !== null && bar.style.visibility !== 'hidden' && !bar.classList.contains('hidden') &&
      left < bar.offsetLeft + bar.offsetWidth && left + width > bar.offsetLeft &&
      top < bar.offsetTop + bar.offsetHeight && top + height > bar.offsetTop
    )
  }

  /** Where the held selection is drawn, in canvas pixels, or `null` where it is not on screen. */
  private residueBox(): { left: number; right: number; top: number; bottom: number } | null {
    const held = this.residueSelection
    if (held === null) return null
    const lane = this.lanes.find((each) => each.entry.id === held.entry)
    const strip = lane === undefined ? null : this.residueRowFrame(lane, held.row)
    if (strip === null || lane === undefined) return null
    const axis = lane.axis ?? this.trackAxis
    const a = axis.locusToUnit(held.stretch.contig, held.stretch.start)
    const b = axis.locusToUnit(held.stretch.contig, held.stretch.end)
    if (a === null || b === null) return null
    return {
      left: strip.toPixel(Math.min(a, b)),
      right: strip.toPixel(Math.max(a, b)),
      top: strip.acrossFrom,
      bottom: strip.acrossFrom + strip.thickness,
    }
  }

  /**
   * The selected letters, while they are dragged and after: a wash over the row
   * and the drag-to-zoom's chips — both ends to the base, 1-based as the box
   * takes them, and the length between, in bases or in amino acids (§8.8).
   */
  private paintResidueSelection(ctx: CanvasRenderingContext2D, palette: ReturnType<typeof readCanvasPalette>): void {
    const drag = this.drag?.mode === 'residues' ? this.drag : null
    const stretch = drag !== null ? this.residueStretch(drag.row, drag.x0, drag.x, drag.entry) : (this.residueSelection?.stretch ?? null)
    const row = drag?.row ?? this.residueSelection?.row
    const entry = drag?.entry ?? this.residueSelection?.entry
    if (stretch === null || row === undefined || entry === undefined) return
    const lane = this.lanes.find((each) => each.entry.id === entry)
    const strip = lane === undefined ? null : this.residueRowFrame(lane, row)
    if (strip === null || lane === undefined) return
    const axis = lane.axis ?? this.trackAxis
    const a = axis.locusToUnit(stretch.contig, stretch.start)
    const b = axis.locusToUnit(stretch.contig, stretch.end)
    if (a === null || b === null) return
    const left = strip.toPixel(Math.min(a, b))
    const right = strip.toPixel(Math.max(a, b))
    const top = strip.acrossFrom
    // While the letters are edited, the strip is ringed, and an empty selection
    // is the caret: a bar between two bases, where the next one typed goes (§8.8).
    if (this.editing !== null && this.editing.entry === entry && drag === null && this.chrome) {
      paintEditing(ctx, strip, left, right, this.dpr)
    }
    // A caret is no stretch: nothing to wash, no ends to name.
    if (stretch.end <= stretch.start) return
    ctx.save()
    ctx.fillStyle = CROSSHAIR_COLOR
    ctx.globalAlpha = 0.22
    ctx.fillRect(left, top, Math.max(1, right - left), strip.thickness)
    ctx.restore()
    const backwards = drag !== null && drag.x < drag.x0
    const first = formatPosition(stretch.contig, stretch.start)
    const last = formatPosition(stretch.contig, stretch.end - 1)
    const length = stretch.end - stretch.start
    const chip = scaleLength(SELECTION_CHIP)
    drawSelection(ctx, {
      anchor: backwards ? right : left,
      moving: backwards ? left : right,
      start: backwards ? last : first,
      end: backwards ? first : last,
      span: row === 'bases' ? fmt.bp(length) : `${fmt.int(Math.round(length / 3))} aa`,
      top,
      bottom: top + strip.thickness,
      chipTop: Math.max(this.rulerHeight, top - chip - 3),
      width: this.canvasWidth,
      dpr: this.dpr,
      chipHeight: chip,
      chipPad: scaleLength(SELECTION_PAD),
      font: scaleFont(SELECTION_FONT),
      colour: CROSSHAIR_COLOR,
      halo: palette.labelHaloColor,
    })
  }

  /**
   * The two ends of a selection, to the base, while it is being dragged.
   *
   * A marquee that zooms to itself is only as good as a reader's ability to put
   * its edges where they mean to, and the shaded band alone says nothing about
   * where they are: the ruler above it is at whatever resolution the *view* is,
   * so at 20 kb per pixel it names a tick eighty thousand bases from the edge
   * being dragged. So both ends are written out exactly — the anchor, which does
   * not move, and the edge under the pointer, which does — with the span between
   * them in the middle, which is the other number a reader is watching.
   *
   * Each chip is placed *outside* its own edge where there is room, so the two
   * numbers never sit on top of the region they are measuring.
   *
   * The drawing itself is `render/browser.ts`'s, and shared with the bar over
   * the Chromosomes table: what this method owns is the two things a renderer
   * should not decide — that a coordinate here is **1-based inclusive**, because
   * that is what this view's own box takes, and where on the canvas the marks
   * belong.
   */
  private paintSelectionMarks(
    ctx: CanvasRenderingContext2D,
    anchor: number,
    moving: number,
    height: number,
    palette: ReturnType<typeof readCanvasPalette>,
  ): void {
    const at = (x: number): string | null => {
      const locus = this.axis.unitToLocus(this.atUnit(x))
      return locus === null ? null : formatPosition(locus.contig, Math.round(locus.bp))
    }
    const start = at(anchor)
    const end = at(moving)
    if (start === null || end === null) return

    drawSelection(ctx, {
      anchor,
      moving,
      start,
      end,
      span: fmt.bp(Math.abs(this.atUnit(moving) - this.atUnit(anchor))),
      top: this.rulerHeight,
      bottom: height,
      chipTop: this.rulerHeight + 4,
      width: this.canvasWidth,
      dpr: this.dpr,
      chipHeight: scaleLength(SELECTION_CHIP),
      chipPad: scaleLength(SELECTION_PAD),
      font: scaleFont(SELECTION_FONT),
      colour: CROSSHAIR_COLOR,
      halo: palette.labelHaloColor,
    })
  }

  /**
   * The reader's own marks, as this view would draw them (§8.1).
   *
   * A **two-axis mark seen along one axis**, which is the whole of what this
   * method decides. Beside a map a line is a column or a row, an arrowhead is a
   * cell and a rectangle is rows by columns; here there is one axis, so each of
   * them is one or two places on it:
   *
   * - a **line** is one rule, whatever its `axis` says. Vertical, horizontal and
   *   both are three answers to a question this picture does not ask — there is
   *   no second axis for them to differ on — so all three draw at the same
   *   coordinate. `AnnotationLanes` already draws the lines beside a map this
   *   way, per edge; this is the same rule with only one edge.
   * - a **rectangle** is its extent, washed over the tracks. Both extents where
   *   they differ: an off-diagonal box is genuinely *two* stretches of this axis
   *   — a locus against an arm, two loci a megabase apart — and drawing one of
   *   them would be a picture that says the mark is somewhere it is not.
   * - an **arrowhead** is a triangle at each of its two ends, deduplicated when
   *   they are the same place, exactly as the lanes beside a map do it.
   *
   * A mark on a sequence this axis has never heard of — a mark made against
   * another file, or on a sequence the reader has unticked — resolves to `null`
   * and is simply not drawn. A mark outside the window is dropped for the same
   * reason and by the same test, which is what keeps a whole genome's worth of
   * marks from costing anything at 20 kb of zoom.
   */
  get manualMarks(): readonly BrowserMark[] {
    const store = this.props.manual
    if (store === undefined) return []
    const [low, high] = this.scale.domain
    const out: BrowserMark[] = []
    // Washes first, so the rules and the triangles that name the same coordinate
    // are drawn over their own shading rather than under it.
    for (const rect of store.rects) {
      for (const span of rectSpans(rect)) {
        const from = this.trackAxis.locusToUnit(span.contig, span.from)
        const to = this.trackAxis.locusToUnit(span.contig, span.to)
        if (from === null || to === null || to < low || from > high) continue
        // Clipped to the window rather than dropped at its edge: a domain wider
        // than the screen is the ordinary case, and a box drawn only when both
        // of its ends are in view would vanish exactly when it is zoomed into.
        out.push({
          id: rect.id,
          kind: 'band',
          colour: rect.colour,
          from: Math.max(from, low),
          to: Math.min(to, high),
        })
      }
    }
    for (const line of store.lines) {
      const at = this.trackAxis.locusToUnit(line.at.contig, line.at.bp)
      if (at === null || at < low || at > high) continue
      out.push({ id: line.id, kind: 'line', colour: line.colour, from: at, to: at })
    }
    for (const mark of store.arrowheads) {
      const drawn = new Set<number>()
      for (const end of [mark.a, mark.b]) {
        const at = this.trackAxis.locusToUnit(end.contig, end.bp)
        if (at === null || at < low || at > high || drawn.has(at)) continue
        drawn.add(at)
        out.push({ id: mark.id, kind: 'anchor', colour: mark.colour, from: at, to: at })
      }
    }
    return out
  }

  /**
   * The drawn marks under a point of the canvas, nearest first — what its
   * right-click menu offers to hide (§8.1).
   *
   * From {@link manualMarks}, which is what {@link paintManual} draws, so the
   * answer is the picture's: a rule or an anchor within reach of the pointer
   * along the axis, the one this view has, and a box's wash wherever the
   * pointer is inside it — after the rules, and the narrower of two first,
   * since a wash is an area and a rule is aimed at something.
   */
  private marksAt(x: number): ManualMark[] {
    const store = this.props.manual
    if (store === undefined) return []
    const nearest = new Map<string, { distance: number; width: number }>()
    for (const mark of this.manualMarks) {
      const from = this.gutter + this.scale.toPixel(mark.from)
      const to = this.gutter + this.scale.toPixel(mark.to)
      const edge = Math.min(Math.abs(x - from), Math.abs(x - to))
      const distance = mark.kind === 'band' && x >= from && x <= to ? Math.min(edge, MARK_REACH * 0.9) : edge
      if (distance > MARK_REACH) continue
      const held = nearest.get(mark.id)
      if (held === undefined || distance < held.distance) nearest.set(mark.id, { distance, width: to - from })
    }
    const order = [...nearest.entries()].sort(
      (one, two) => one[1].distance - two[1].distance || one[1].width - two[1].width,
    )
    const shown = new Map(store.shown.map((mark) => [mark.id, mark]))
    return order.flatMap(([id]) => shown.get(id) ?? [])
  }

  /**
   * Put those marks on the canvas.
   *
   * Between the tracks and the crosshair, which is where a mark belongs: over
   * the data, because it is pointing at it, and under the pointer's own line and
   * the tooltip, because those answer *where is my hand* and a reader must never
   * have to work out which of two marks is the one following them.
   *
   * Down to the foot of the picture rather than the foot of the canvas. On
   * screen the canvas runs to the bottom of the column so that a reader can
   * point below the stack ({@link screenHeight}); in a saved figure it stops at
   * the last track. `bottom` is whichever of those the caller is drawing.
   */
  private paintManual(ctx: CanvasRenderingContext2D, bottom: number): void {
    const top = this.rulerHeight
    for (const mark of this.manualMarks) {
      const from = this.gutter + this.scale.toPixel(mark.from)
      if (mark.kind === 'line') {
        drawGuide(ctx, from, top, bottom, mark.colour, this.dpr)
        continue
      }
      if (mark.kind === 'anchor') {
        drawAnchor(ctx, from, top, mark.colour)
        continue
      }
      const to = this.gutter + this.scale.toPixel(mark.to)
      ctx.save()
      // A wash rather than an outline, and the one place this view parts company
      // with the map's rectangles. There a box is drawn open because the reader
      // is judging what is *inside* it and a fill would hide the answer; here
      // what is inside it is a stretch of every track at once, so an outline
      // would be two hairlines a screen apart with nothing tying them together —
      // and the tracks stay readable through a tenth of an ink.
      ctx.globalAlpha = MARK_WASH
      ctx.fillStyle = mark.colour
      ctx.fillRect(from, top, Math.max(1, to - from), Math.max(0, bottom - top))
      ctx.restore()
    }
  }

  /**
   * Draw a pile lane: the name strip, then the reads under it (§8.13).
   *
   * Two bands out of one lane frame, cut by `laneBands`. It used to be four —
   * a depth curve and a consensus above the pile — and both are gone: the depth
   * is the row beside this one, with its own height, its own axis and its own
   * close button, and the consensus was a picture nobody asked for.
   */
  private paintPile(
    ctx: CanvasRenderingContext2D,
    lane: Lane,
    palette: ReturnType<typeof readCanvasPalette>,
  ): { entries: AnnotationEntry[]; detail: LaneLabelSpec['detail']; at: 'near' | 'far' } | null {
    const row = lane.reads[0]
    // The row's own entry, not the lane's. They are the same for a lane of one,
    // and they are not for an overlaid group — where taking the lane's would
    // paint the first member's reads in a second member's colour and file the
    // hit-test band under the wrong id.
    const entry = row.entry
    const style = entry.style
    const reads = readsOf(style)
    // The label's strip first, so the name and the read count are not read
    // through the pile — see `NAME_BAND`. Through `pileBands` because the row
    // budget `fill` sent to the worker and the hit test behind a click both
    // measure the second of these, and three expressions of one split is how
    // they came to disagree (§8.4).
    const [, pile] = pileBands(lane.frame, this.nameBand())
    this.piled.set(entry.id, { frame: pile, window: row.window, placed: row.placed, entry })

    // Coloured by base modification, the reads are a plain grey and the calls
    // on them carry the colour (§8.13) — of the code chosen, or of the one the
    // window holds most modified calls of.
    const mods = reads.colourBy === 'basemod' ? windowMods(row.window, reads.modCode) : null
    if (mods !== null) noteModCodes(entry.id, mods.codes)
    const colours = mods !== null ? [MOD_INK.read] : readColoursFor(row.window, style.colour)
    for (let i = 0; i < row.window.piles.length; i++) {
      const placed = row.placed[i]
      if (placed === undefined) continue
      drawReads(ctx, pile, this.trackAxis, row.window.piles[i], placed, {
        colours,
        rowHeight: READ_ROW,
        rowGap: READ_ROW_GAP,
        layout: reads.layout,
        diffs: row.window.diffs !== 'none',
        opacity: style.opacity,
        font: scaleFont(LANE_FONT),
        guideColour: palette.labelColor,
        ...(mods === null ? {} : { mods: { code: mods.code, threshold: reads.modThreshold } }),
      }, row.rung)
    }

    if (!this.text) return null
    return {
      entries: [entry],
      detail: {
        kind: 'text',
        text: pileDetail(
          row.window,
          row.placed,
          mods === null ? undefined : { label: modName(mods.code), calls: mods.calls },
        ),
      },
      at: 'near',
    }
  }

  private paintLane(
    ctx: CanvasRenderingContext2D,
    lane: Lane,
    groups: Map<string, { min: number; max: number }>,
    palette: ReturnType<typeof readCanvasPalette>,
    /** The track alone, its name and range left off — for {@link laneImage}, and every lane of the ideogram. */
    bare = false,
    /**
     * The one sequence whose pairs a lane of arcs draws, where the picture
     * draws the pairs between two sequences elsewhere — the ideogram's, beside
     * each chromosome (§5.11).
     */
    only?: string,
  ): void {
    const { entry } = lane
    const laneAxis = lane.axis ?? this.trackAxis
    // The strip the track itself is drawn in: the whole lane, or — under a
    // sequence's reading frames — the part above them (§8.8).
    const frame = lane.translation?.sequence ?? lane.frame
    // What to write on the lane, decided by the branch that drew it and written
    // *after* the clip is released: with a name column the label sits outside
    // the lane's own rectangle, and a clip to the data would take it away.
    let label: {
      entries: AnnotationEntry[]
      detail: LaneLabelSpec['detail']
      at: 'near' | 'far'
    } | null = null
    // The bands a stack of heatmaps was divided into, kept for the label: one
    // name per row, in the row it names (§18.11).
    let labelBands: LaneFrame[] | null = lane.translation === null ? null : [frame]
    // A `log2` lane's axis words, written after the label so they can keep
    // clear of it (§18.12).
    let logWords: { ticks: LogTick[]; paint: Parameters<typeof drawLogWords>[3] } | null = null
    clipLane(ctx, lane.frame)
    if (lane.reads.length > 0) {
      label = this.paintPile(ctx, lane, palette)
    } else if (lane.residues.length > 0) {
      for (const { entry: member, regions } of lane.residues) {
        drawSequence(ctx, frame, laneAxis, regions, {
          font: scaleFont(BASE_FONT),
          opacity: member.style.opacity,
          letters: this.text,
        })
      }
      // The name alone. A second line saying how many bases are on screen is
      // what the ruler above it already says, and it would say it *through* the
      // letters — the one thing on this lane that is there to be read.
      if (this.text) {
        label = {
          entries: lane.residues.map((row) => row.entry),
          detail: lane.pending === null ? null : progressDetail(lane.pending),
          at: 'near',
        }
      }
    } else if (lane.profiles.length > 0) {
      // While a ceiling is being dragged this lane is drawn twice: once as it
      // stood, faded and still, and once as the hand is asking for it.
      const dragged = this.scaling?.id === lane.entry.id ? this.scaling.factor : null
      // **Heatmaps stack, they do not overlay** — one rule, in
      // `annotations/types.ts`, so this lane and the one beside the map divide
      // themselves the same way.
      const bands = stacksAsHeatmaps(lane.profiles.map(({ entry: member }) => member))
        ? laneBands(
            frame,
            lane.profiles.map(() => ({ fill: true as const })),
          )
        : null
      labelBands = bands ?? labelBands
      // **Ribbons tile, they do not overlay** — the same rule, from the same
      // module, read here for the same reason the heatmap one is.
      const nested = nestsAsRibbons(lane.profiles.map(({ entry: member }) => member))
      for (const [at, { entry: member, profile, junctions, logo }] of lane.profiles.entries()) {
        const laneFrame = bands?.[at] ?? frame
        const extent = extentFor(member, profile.extent, groups)
        const limits = resolveLimits(member.style.limits, extent, scaleOf(member.style), unitOf(member.style))
        this.drawnPairs.set(member.id, limits)
        const paint = {
          colour: member.style.colour,
          mode: member.style.mode,
          limits,
          guideColour: palette.labelColor,
          haloColour: palette.labelHaloColor,
          font: scaleFont(LANE_FONT),
          fills: this.fills,
          outline: this.outline,
          baseline: this.baseline,
          flip: member.style.flip,
          ...(member.style.centre === undefined ? {} : { centre: member.style.centre }),
          colormap: colormapOf(member.style, limits),
          // Overlaid tracks are translucent by necessity: two opaque areas in
          // one lane means the second hides the first, which is the opposite of
          // what overlaying them was for. Stacked heatmaps do not overlap, so
          // they keep the opacity the reader set.
          opacity:
            lane.profiles.length > 1 && bands === null && !nested
              ? member.style.opacity * OVERLAY_DIM
              : member.style.opacity,
          // The band below this one, for a ribbon: the lane's order is the
          // nesting order, and the first member has only the floor under it.
          ...(nested && at > 0 ? { floor: lane.profiles[at - 1].profile } : {}),
        }
        if (dragged === null || !hasAMovableAxis(member.kind)) {
          drawTrack(ctx, laneFrame, profile, paint)
        }
        else drawTrackScaling(ctx, laneFrame, profile, paint, scaledTo(limits, dragged))
        // An attribution lane is this lane, lettered (§34.13): the bars are the
        // scores and the glyphs over them are the bases those scores are of,
        // each stretched to its own. Only where there is room for a letter —
        // the same threshold the sequence lane steps at, so the two change
        // together — and only where the reader has text on at all.
        if (logo !== undefined && this.text) {
          const { zero, unit } = logoScale(laneFrame.thickness, limits)
          drawLogo(
            ctx,
            laneFrame,
            laneAxis,
            [{ contig: logo.contig, start: logo.start, end: logo.start + logo.bases.length, bases: logo.bases }],
            logo,
            zero,
            unit,
            { font: scaleFont(BASE_FONT), opacity: member.style.opacity },
          )
        }
        // …and, over the blank it leaves, the tiles a model is working on
        // right now (§34.4). After the data, so a tile that has landed is
        // never drawn over by a placeholder for its neighbour.
        if (profile.pending !== undefined) {
          drawPending(ctx, laneFrame, profile.pending, {
            colour: member.style.colour,
            opacity: member.style.opacity,
            flip: member.style.flip,
          }, this.animating())
        }

        // A BAM's depth with its reads' introns over it: the sashimi plot
        // (§8.23), on the same frame and the same flip as the curve.
        const reads = readsOf(member.style)
        if (junctions !== undefined && junctions !== null && reads.sashimi) {
          drawSashimi(
            ctx,
            laneFrame,
            laneAxis,
            junctions,
            {
              guideColour: palette.labelColor,
              haloColour: palette.labelHaloColor,
              font: scaleFont(LANE_FONT),
              opacity: member.style.opacity,
              labels: this.text,
              labelBand: scaleLength(LABEL_BAND),
            },
            { floor: reads.sashimiFloor, flip: member.style.flip },
          )
        }
      }
      const first = lane.profiles[0]
      const resolved = resolveLimits(
        first.entry.style.limits,
        extentFor(first.entry, first.profile.extent, groups),
        scaleOf(first.entry.style),
        unitOf(first.entry.style),
      )
      // Mid-drag the range says where the hand is going, not where it came from:
      // the faded copy behind it is already saying that, and the number a reader
      // is watching is the one they are setting.
      const limits = dragged === null ? resolved : scaledTo(resolved, dragged)
      // A `log2` lane's own axis, as beside a map (§18.12): the rules now, the
      // words once the label is down.
      if (scaleOf(first.entry.style) === 'log2') {
        const axisPaint = {
          limits,
          flip: first.entry.style.flip,
          guideColour: palette.labelColor,
          haloColour: palette.labelHaloColor,
          font: scaleFont(LANE_FONT),
        }
        const ticks = logAxisTicks(limits, unitOf(first.entry.style))
        drawLogRules(ctx, frame, ticks, axisPaint)
        if (this.text) logWords = { ticks, paint: axisPaint }
      }
      if (this.text) {
        label = {
          // A sequence drawn as a value track is drawn as its GC content, and
          // an unlabelled line between 0 and 1 under a genome's name is a line
          // nobody can name. The entry is copied rather than renamed, because
          // the label belongs to this frame's picture and not to the file — and
          // the spelling is `laneLabelOf`'s, so the lane, the hover card and the
          // status line say one thing (§8.8). They said three.
          entries: lane.profiles.map((row) => ({ ...row.entry, label: laneLabelOf(row.entry, row.modCode) })),
          // A note wins the detail line. It is only ever set where the lane
          // drew *nothing* (§8.13) — a window of alignments too deep to read at
          // this width — and a pair of limits under an empty lane would be
          // describing an axis with no data on it, which reads as "there is
          // nothing here" rather than "there is too much here to draw".
          detail:
            lane.pending !== null
              ? progressDetail(lane.pending)
              : (laneNote(lane.profiles) ?? {
                  kind: 'limits',
                  ...limits,
                  scale: scaleOf(first.entry.style),
                  ...(unitOf(first.entry.style) === undefined ? {} : { unit: unitOf(first.entry.style) }),
                }),
          at: labelEndFor(frame, limits, first.entry.style.flip),
        }
      }
    } else if (entry.kind === 'reads') {
      // A pile lane with nothing to pile: too far out for a read to be wider
      // than the ink it would take, or the window is still on its way. Drawn as
      // its name and a sentence rather than as an empty rectangle — a lane that
      // says nothing looks like a lane that is broken, and this one is neither
      // broken nor going to fill in by itself. The depth over the same reads is
      // the row beside it and is drawn at every zoom (§8.13), so the reader is
      // not being asked to zoom in to see *nothing*.
      if (this.text) {
        label = {
          entries: [entry],
          detail: { kind: 'text', text: 'zoom in to see reads' },
          at: 'near',
        }
      }
    } else if (entry.payload?.kind === 'pairs') {
      const drawn = drawArcs(
        ctx,
        frame,
        laneAxis,
        entry.payload.data,
        { colour: entry.style.colour, opacity: entry.style.opacity, flip: entry.style.flip },
        only,
      )
      if (this.text) {
        label = {
          entries: [entry],
          // With its noun. `9 in view` on a loops lane said nine of what —
          // loops, anchors, arcs — beside a features lane saying `230 features
          // in view`; `pairs` rather than `loops` because that is what the card
          // calls the file and because a BEDPE is not always a loop call set.
          detail: { kind: 'text', text: `${fmt.int(drawn)} pairs in view` },
          at: 'near',
        }
      }
    } else if (entry.payload?.kind === 'features') {
      // What the boxes are coloured by, whether the stranded ones point and how
      // the rows are spent (§8.16). Resolved through `featureColouring` on both
      // surfaces and in the settings card's key, so the picture, the legend and
      // the lane's own name cannot disagree about what a colour means.
      const features = featuresOf(entry.style, entry.kind)
      // Every per-kind number in one place, so this surface and the map lanes
      // cannot drift into two pictures of one file (§8.16, §8.17).
      const rules = featureLayoutFor(entry.kind, frame.thickness, scaleLength, features.display)
      const layout = layoutFeatures(
        frame,
        laneAxis,
        entry.payload.data,
        rules.rows,
        rules.least,
        rules.banded,
      )
      this.layouts.set(entry.id, { frame, layout })
      const set = entry.payload.data
      // A value axis the reader fixed by hand, which a barChart lane reads and
      // every other feature kind ignores (§8.17) — moved by the factor of a
      // ceiling drag in progress, exactly as a signal lane's is. Mid-drag an
      // autoscaled chart has to be given a pair to be scaled *from*, and it is
      // the one it is already drawn against: zero to the file's tallest bar.
      const dragged = this.scaling?.id === lane.entry.id ? this.scaling.factor : null
      // …and a junction lane's arcs the same way (§8.23): the only glyphs with
      // an axis, and so the only feature lanes a typed pair reaches.
      const fixed = hasAMovableAxis(entry.kind) ? barLimitsOf(entry.style.limits) : undefined
      const axis = fixed ?? glyphExtentOf(entry.kind, set, layout) ?? undefined
      const axisLimits = dragged === null || axis === undefined ? fixed : scaledTo(axis, dragged)
      if (axis !== undefined) this.drawnPairs.set(entry.id, axis)
      const ink = featureColouring(set, entry.kind, features.colourBy, entry.style.colour, features.nameColours)
      const paint = {
        colour: entry.style.colour,
        guideColour: palette.labelColor,
        haloColour: palette.labelHaloColor,
        font: scaleFont(LANE_FONT),
        opacity: entry.style.opacity,
        // A squished lane is names-free by definition: its rows are too thin
        // to hold one under anything (§8.16).
        labels: this.text && features.display !== 'squished',
        // The rule along the top of the tracks, round the blocks too (§8.16).
        outline: this.outline,
        labelsBelow: true,
        labelBand: scaleLength(LABEL_BAND),
        arrows: features.arrows,
        display: features.display,
        barScale: features.bars,
        ...(axisLimits === undefined ? {} : { axisLimits }),
        colourOf: ink.colourOf,
      }
      drawFeatures(ctx, frame, set, layout, paint, entry.kind)
      const caption = featureCaption(entry.kind, set, layout, features.bars, axisLimits, fmt.int, fmt.num)
      if (this.text) {
        label = {
          // Chipped in a colour that is **in the lane**: §8.12's rule, which a
          // categorical colouring needs here for the reason it needs it there —
          // a green chip over a lane of blue and orange is a legend for a track
          // that is not there. `featureColouring` decides it, and answers with
          // the entry's own colour wherever that colour is still drawn.
          entries: [
            ink.chip === entry.style.colour
              ? entry
              : { ...entry, style: { ...entry.style, colour: ink.chip } },
          ],
          // One function writes this line for both surfaces: the count when
          // the lane has collapsed, what the top of a chart or an arc means,
          // the bands under the window (§8.16, §8.17, §8.22, §8.23).
          detail: caption === null ? null : { kind: 'text', text: caption },
          at: 'near',
        }
      }
    }
    if (lane.translation !== null) this.paintFrames(ctx, lane.translation, entry, palette, laneAxis)
    // Where the reader has edited the bases, on the edited reference's lane at
    // every zoom (§8.8): its letters typed in, and the places bases were taken out.
    const edited = this.drawnEdit
    if (edited !== null && entry.id === edited.edit.entry && lane.axis !== undefined) {
      this.paintEditMarks(ctx, frame, lane.axis, edited, lane.residues.length > 0)
    }
    // The hit the find's arrows stand on, ringed in its lane.
    if (entry.id === this.find.rowId && !bare && this.chrome) this.paintFindHit(ctx, lane, laneAxis)
    ctx.restore()
    const plates =
      label !== null && !bare
        ? this.labelLane(ctx, lane, palette, label.entries, label.detail, label.at, labelBands)
        : []
    if (logWords !== null && !bare) drawLogWords(ctx, frame, logWords.ticks, logWords.paint, plates)
    if (lane.translation !== null && !bare) this.labelFrames(ctx, lane.translation, palette)
  }

  /**
   * The edits of the reference's bases, on its lane (§8.8), in the edits' own
   * ink: a bar under every run of letters typed in — solid where they stand in
   * for the file's, with a tick at each end where they were inserted — and a
   * notch at every place bases were taken out, with a hairline through the
   * letters there. Zoomed out to the GC trace, a tick along the lane's top for
   * each, so an edited sequence is seen to be one at any zoom.
   */
  private paintEditMarks(
    ctx: CanvasRenderingContext2D,
    frame: LaneFrame,
    axis: LocusAxis,
    edited: EditedReference,
    letters: boolean,
  ): void {
    const top = frame.acrossFrom
    const bottom = frame.acrossFrom + frame.thickness
    ctx.save()
    ctx.fillStyle = EDIT_INK
    ctx.strokeStyle = EDIT_INK
    for (const window of axis.windows(frame.domain)) {
      for (const mark of edited.marks(window.contig, window.start, window.end) as EditMark[]) {
        const a = axis.locusToUnit(window.contig, mark.from)
        const b = axis.locusToUnit(window.contig, mark.to)
        if (a === null || b === null) continue
        const x0 = frame.toPixel(a)
        const x1 = frame.toPixel(b)
        if (mark.kind === 'deleted') {
          // A notch over the place, and a rule down through the letters.
          ctx.globalAlpha = 1
          ctx.beginPath()
          ctx.moveTo(x0 - 4.5, top)
          ctx.lineTo(x0 + 4.5, top)
          ctx.lineTo(x0, top + 6)
          ctx.closePath()
          ctx.fill()
          ctx.globalAlpha = 0.8
          ctx.fillRect(x0 - 0.75, top + 5, 1.5, frame.thickness - 5)
          continue
        }
        ctx.globalAlpha = 1
        const width = Math.max(1.5, x1 - x0)
        if (!letters) {
          ctx.fillRect(x0, top, width, 3)
          continue
        }
        // A bar over the run and one under it: the letters between are the
        // reader's, read in the bases' own colours as every other letter is.
        ctx.fillRect(x0, top, width, 2.5)
        ctx.fillRect(x0, bottom - 2.5, width, 2.5)
        if (mark.kind === 'inserted') {
          // …and an inserted run's two ends, since it took no base's place.
          ctx.fillRect(x0, top, 1.5, frame.thickness)
          ctx.fillRect(x0 + width - 1.5, top, 1.5, frame.thickness)
        }
      }
    }
    ctx.restore()
  }

  /**
   * The two controls laid over a lane (§8.8): the find's box and arrows at the
   * right end of its lane, and the badge saying a reference is being edited at
   * the right end of that one's — each hidden while its lane is not drawn.
   */
  private placeOverLanes(): void {
    const findLane = this.find.rowId === null ? undefined : this.lanes.find((lane) => lane.entry.id === this.find.rowId)
    this.find.bar.style.visibility = findLane === undefined ? 'hidden' : ''
    if (findLane !== undefined) this.find.bar.style.top = `${findLane.frame.acrossFrom + 2}px`
    this.find.placed(findLane !== undefined)
    // The badge under the letters being edited, at the caret — the selection's
    // far end — where the hand and the eye are, held inside the picture.
    const editing = this.editing
    const editLane = editing === null ? undefined : this.lanes.find((lane) => lane.entry.id === editing.entry)
    const strip = editLane === undefined ? null : this.residueRowFrame(editLane, 'bases')
    const axis = editLane?.axis ?? this.trackAxis
    const { start, end } = editing === null ? { start: 0, end: 0 } : spotStretch(editing.spot)
    const a = editing === null ? null : axis.locusToUnit(editing.spot.contig, start)
    const b = editing === null ? null : axis.locusToUnit(editing.spot.contig, end)
    const [d0, d1] = this.scale.domain
    const shown = strip !== null && a !== null && b !== null && b >= d0 && a <= d1
    this.editBadge.classList.toggle('hidden', !shown)
    if (!shown || strip === null || a === null || b === null) return
    // After the caret — the selection's end — and before its start where that
    // would run off the picture or under the find's box.
    const width = this.editBadge.offsetWidth || 220
    const height = this.editBadge.offsetHeight || 20
    const top = strip.acrossFrom + strip.thickness + 3
    const clash = (left: number): boolean => this.underFindBar(left, top, width, height)
    let left = strip.toPixel(b) + 6
    if (left + width > this.canvasWidth - 4 || clash(left)) left = strip.toPixel(a) - width - 6
    this.editBadge.style.left = `${Math.max(this.gutter, Math.min(this.canvasWidth - width - 4, left))}px`
    this.editBadge.style.top = `${top}px`
  }

  /** The find's hit the arrows stand on, ringed in the find's lane. */
  private paintFindHit(ctx: CanvasRenderingContext2D, lane: Lane, axis: LocusAxis): void {
    const hit = this.find.currentHit
    if (hit === null) return
    const a = axis.locusToUnit(hit.contig, hit.start)
    const b = axis.locusToUnit(hit.contig, hit.end)
    if (a === null || b === null) return
    const x0 = lane.frame.toPixel(a)
    const x1 = lane.frame.toPixel(b)
    ctx.save()
    ctx.strokeStyle = CROSSHAIR_COLOR
    ctx.lineWidth = 2
    ctx.strokeRect(Math.min(x0, x1) - 2, lane.frame.acrossFrom + 1, Math.max(2, Math.abs(x1 - x0)) + 4, lane.frame.thickness - 2)
    ctx.restore()
  }

  /**
   * A sequence lane's six reading frames, in the band under its residues (§8.8).
   *
   * The codons are `render/frames.ts`'s; what is here is this view's text: the
   * sentence the band says when it is too far out to draw anything, inside the
   * lane's clip, and — by {@link labelFrames}, after it — the frames' names.
   */
  private paintFrames(
    ctx: CanvasRenderingContext2D,
    translation: NonNullable<Lane['translation']>,
    entry: AnnotationEntry,
    palette: ReturnType<typeof readCanvasPalette>,
    axis: LocusAxis = this.trackAxis,
  ): void {
    const { band, row, rung } = translation
    drawFrames(ctx, band, axis, translation.regions, {
      code: translation.code,
      rung,
      row,
      font: scaleFont(FRAME_FONT),
      opacity: entry.style.opacity,
      ink: palette.labelColor,
      inkOnColour: '#ffffff',
    })
    if (!this.text || rung !== 'none') return
    ctx.save()
    ctx.font = scaleFont(LANE_FONT)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = palette.labelColor
    laneText(
      ctx,
      band,
      `reading frames at ${TICKS_MAX_BASES_PER_PIXEL} bp per pixel or closer — zoom in`,
      (band.alongFrom + band.alongTo) / 2,
      band.thickness / 2,
      { halo: palette.labelHaloColor },
    )
    ctx.restore()
  }

  /**
   * The six frames' names: in the name column where there is one, right-aligned
   * against the data as the lane's own name is; over the data where there is
   * not, haloed, at the start of each row, where the reader's eye enters it.
   * Outside the lane's clip, since the column is.
   */
  private labelFrames(
    ctx: CanvasRenderingContext2D,
    translation: NonNullable<Lane['translation']>,
    palette: ReturnType<typeof readCanvasPalette>,
  ): void {
    if (!this.text || translation.rung === 'none') return
    const inColumn = this.nameColumn > 0
    const along = inColumn ? this.namesEnd : translation.band.alongFrom + 3
    const rows = frameRows(translation.band, translation.row)
    ctx.save()
    ctx.font = scaleFont(FRAME_FONT)
    ctx.textAlign = inColumn ? 'right' : 'left'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = palette.labelColor
    for (const [at, frame] of READING_FRAMES.entries()) {
      laneText(ctx, rows[at], frameName(frame), along, rows[at].thickness / 2, {
        halo: palette.labelHaloColor,
      })
    }
    ctx.restore()
  }

  /**
   * One lane as it is drawn here, alone — *copy this* on the lane's
   * right-click menu (§7.2).
   *
   * The lane's own strip of the axis, at the screen's density, by the pass the
   * screen is drawn by with the name and range left off; the ruler, the name
   * column, the hairline, the marks and the hover card are the view's and are
   * drawn round the lanes rather than in them, so none of them is here either.
   * A gene's name under its body is the track's own and stays, as the overlays
   * switch has it on screen. The page's colour goes under the ink.
   *
   * `null` where no lane of that id is on screen.
   */
  laneImage(id: string): HTMLCanvasElement | null {
    const lane = this.lanes.find((each) => each.entry.id === id)
    return lane === undefined ? null : this.laneImageOf(lane)
  }

  /** {@link laneImage}, of a lane in hand — one beside a chromosome of the ideogram's too (§5.11). */
  private laneImageOf(lane: Lane): HTMLCanvasElement | null {
    const { frame } = lane
    const [x, y, width, height] = laneRect(frame, frame.alongFrom, frame.alongTo, 0, frame.thickness)
    const out = document.createElement('canvas')
    out.width = Math.max(1, Math.round(width * this.dpr))
    out.height = Math.max(1, Math.round(height * this.dpr))
    const ctx = out.getContext('2d')
    if (ctx === null) return null
    ctx.setTransform(this.dpr, 0, 0, this.dpr, -x * this.dpr, -y * this.dpr)
    this.paintLane(ctx, lane, this.groupRanges(), readCanvasPalette(this.canvas), true)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = FIGURE_BACKGROUND
    ctx.fillRect(0, 0, out.width, out.height)
    ctx.globalCompositeOperation = 'source-over'
    return out
  }

  /**
   * The lane's name — or names, overlaid — and what its value axis spans.
   *
   * The drawing is `render/laneLabel.ts`'s, and shared with the stacks beside
   * the map; what stays here is this view's own geometry — the name column it
   * has and they do not, and the strip it keeps for its handles — plus the three
   * things the pass hands back. The range's boxes and the autoscale spot become
   * controls; the name's line becomes the handle's row.
   *
   * The range goes **under** the name rather than across the lane at its far
   * right. Two reasons, and the second is the one that matters. A number at the
   * opposite end of a lane from the name it belongs to has to be paired up by
   * eye every time, and with four tracks stacked that is four crossings of the
   * window. And a number that is *under its name* is a number you can put a
   * caret in: the range is the one thing on a lane a reader edits, and it should
   * be edited where it is read.
   */
  private labelLane(
    ctx: CanvasRenderingContext2D,
    lane: Lane,
    palette: ReturnType<typeof readCanvasPalette>,
    entries: AnnotationEntry[],
    detail: LaneLabelSpec['detail'],
    at: 'near' | 'far',
    /**
     * The bands a stacked lane was divided into (§18.11), one per entry.
     *
     * A name per band rather than one block for the lane. Over the data the
     * block is otherwise a line of four names written across whichever row it
     * lands on; in the column it is four lines centred on the lane, which is
     * close but still leaves the reader matching names to rows by counting. Each
     * name goes level with the row it names. The range stays on the first band,
     * once: it is the *lane's* axis and every row shares it.
     */
    bands: LaneFrame[] | null = null,
  ): LabelBox[] {
    // Where a right-aligned label block ends: clear of the data, and clear of
    // the handle hanging in front of it. Without the handle's room the name ran
    // straight into the dots, which is exactly what a label and a control must
    // not do — the eye reads them as one mark.
    const column =
      this.nameColumn > 0
        ? {
            start: GRIP_MARGIN + this.labelBand,
            end: this.namesEnd,
            // The strip's room is the gutter's (`stripMargins`), not the names'.
            pad: GUTTER_PAD + GRIP_ROOM,
            // A second line, and only here: a column is the one place a name has
            // somewhere to continue onto. Over the data the second line would be
            // written across the track it names.
            nameLines: 2,
          }
        : null
    const stacked = bands !== null && bands.length === entries.length
    const frames = stacked && bands !== null ? bands : [lane.frame]
    const runs = stacked ? entries.map((entry) => [entry]) : [entries]
    const blockOf = (index: number): LaneLabelBoxes =>
      drawLaneLabel(ctx, frames[index], {
        names: runs[index].map((entry) => ({
          id: entry.id,
          text: entry.label,
          colour: entry.style.colour,
          ...(madeOf(entry) === undefined ? {} : { made: madeOf(entry) }),
        })),
        // The range is the lane's and is written once, on the first band.
        detail: index === 0 ? detail : null,
        labelAt: at,
        column,
        style: browserLabelStyle(),
        palette: { text: palette.labelColor, halo: palette.labelHaloColor },
      })
    const boxes = blockOf(0)
    // What the block covers over the data — nothing, in the column — for
    // anything else written on the lane to keep out of.
    const plates: LabelBox[] = boxes.plate === null ? [] : [boxes.plate]
    for (let index = 1; index < frames.length; index++) {
      const more = blockOf(index)
      boxes.names.push(...more.names)
      boxes.swatches.push(...more.swatches)
      if (more.plate !== null) plates.push(more.plate)
      this.wanted(more.wanted)
    }
    this.wanted(boxes.wanted)
    // The handle goes on the first name's line, whatever that line turned out to
    // be: in the column it is centred on the lane, over the data it is at the
    // end the signal is not growing from.
    this.gripRows.set(lane.entry.id, boxes.nameAcross)
    this.keepLabel(entries, boxes)
    return plates
  }

  /**
   * What a label block handed back, made pointable: its range's two ends and
   * its names as text boxes, its chips as colour inputs, its autoscale spot as
   * a button. A lane's label and a line of the ideogram's key alike (§5.11).
   */
  private keepLabel(entries: AnnotationEntry[], boxes: LaneLabelBoxes): void {
    for (const hit of boxes.limits) this.rangeHits.push({ entries, hit })
    // One name, one track: an overlaid lane draws a name each, and the id the
    // paint recorded is what keeps a rename on the one that was pointed at.
    for (const hit of boxes.names) {
      const owner = entries.find((entry) => entry.id === hit.id)
      if (owner !== undefined) this.nameHits.push({ entry: owner, hit })
    }
    for (const swatch of boxes.swatches) {
      const owner = entries.find((entry) => entry.id === swatch.id)
      if (owner !== undefined) this.marks.push({ kind: 'swatch', entries: [owner], box: swatch.box })
    }
    if (boxes.auto !== null && entries.some((entry) => hasAMovableAxis(entry.kind))) {
      this.marks.push({ kind: 'auto', entries, at: boxes.auto })
    }
  }

  /**
   * Report how wide a label the name column would have to hold.
   *
   * Collected while the labels are drawn and applied on the next frame — see
   * {@link wantGutter}. Reset per paint by {@link paint}, so a track removed
   * gives its width back instead of the column keeping it for ever.
   */
  private wanted(width: number): void {
    if (width > this.measuredGutter) this.measuredGutter = width
  }

  /** The sequence band under a point on the ruler, if any. */
  private bandAt(x: number): RulerBand | null {
    return this.bands.find((band) => x >= band.from && x <= band.to) ?? null
  }

  /** The sequence *name* under a point, which is the smaller target inside it. */
  private bandNameAt(x: number, y: number): RulerBand | null {
    for (const band of this.bands) {
      const box = band.label
      if (box === null) continue
      if (x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) return band
    }
    return null
  }

  /**
   * The line a lane's handle sits on: the one its name was drawn on.
   *
   * `NAME_TOP` is the fallback, for a lane with no label at all — the text
   * option off, or a kind that writes nothing — which is where the name *would*
   * have gone, so switching the names back on moves no handle.
   */
  private gripRow(lane: Lane): number {
    return gripAcross(lane.frame, this.gripRows.get(lane.entry.id) ?? NAME_TOP)
  }

  /** The lane whose handle is under a point, if any. */
  private gripAt(x: number, y: number): Lane | null {
    return this.lanes.find((lane) => withinGrip(gripBox(lane.frame, this.gripRow(lane)), x, y)) ?? null
  }

  /** The min or max box under a track's name at this point, if any. */
  private rangeAt(x: number, y: number): RangeHit | null {
    for (const hit of this.rangeHits) {
      const [bx, by, width, height] = hit.hit.box
      if (x >= bx - 2 && x <= bx + width + 2 && y >= by && y <= by + height) return hit
    }
    return null
  }

  /** The track name at this point, if any. */
  private nameAt(x: number, y: number): NameHit | null {
    for (const hit of this.nameHits) {
      const [bx, by, width, height] = hit.hit.box
      if (x >= bx - 2 && x <= bx + width + 2 && y >= by && y <= by + height) return hit
    }
    return null
  }

  /** The pair a track's axis is drawn with right now, group included. */
  private shownLimits(id: string): { min: number; max: number } | null {
    const extent = this.extentOf(id)
    // In the ideogram the pair is the track's over every chromosome, which is
    // what its key's range says (§5.11).
    if (this.karyotype !== null) {
      const entry = this.props.store.entries.find((each) => each.id === id)
      return entry === undefined ? null : resolveLimits(entry.style.limits, extent, scaleOf(entry.style), unitOf(entry.style))
    }
    for (const lane of this.lanes) {
      const entry = this.memberOf(lane, id)
      if (entry === null) continue
      return resolveLimits(entry.style.limits, extent, scaleOf(entry.style), unitOf(entry.style))
    }
    return null
  }

  /**
   * The strip a pile lane keeps clear at its top for its own two lines.
   *
   * Measured from the label's own metrics rather than taken as a constant:
   * `nameTop`, `detailDrop` and `nameLine` all move with the reader's text
   * size, and a fixed strip wrote the read count through the top row of reads
   * the moment the type grew. Zero where this surface draws no text at all —
   * an exported figure has no name on it and the whole lane is pile.
   */
  /**
   * A token for the reference sequences currently open, for the two caches
   * whose answers depend on them (§8.13).
   *
   * The ids of the loaded FASTA rows, in the store's own order. It addresses
   * nothing — the worker looks up its own residues — and exists only so that a
   * FASTA dropped *after* a BAM invalidates the windows already in hand.
   * Without it the mismatch marks appear on the reader's next pan and not on
   * the drop, which reads as the file not having worked.
   */
  private referenceKey(): string {
    return this.props.store.entries
      .filter((entry) => entry.kind === 'sequence' && entry.status === 'ready')
      .map((entry) => entry.id)
      .join(',')
  }

  private nameBand(): number {
    return this.text ? scaleLength(NAME_TOP + DETAIL_DROP + NAME_LINE) : 0
  }

  /**
   * One member of a lane by id, whether it is drawing a profile or a pile.
   *
   * A pile lane has no `profiles` row at all, so a lookup written over
   * `profiles` alone would not find one — and the hit test, the readout and the
   * card's own highlight all go through here.
   */
  private memberOf(lane: Lane, id: string): AnnotationEntry | null {
    return (
      lane.profiles.find((row) => row.entry.id === id)?.entry ??
      lane.reads.find((row) => row.entry.id === id)?.entry ??
      null
    )
  }

  /** Resolve every lane's samples and profiles for this frame. */
  private fill(
    lane: Lane,
    /**
     * What the samples are read for: the browser's window, by default; the
     * whole axis at the ideogram's resolution for a lane beside one of its
     * chromosomes (§5.11), under a scope of its own — one read for every
     * chromosome, which each lane then places on its own stretch.
     */
    sampling?: Sampling,
  ): void {
    // The reading frames first, from the same cache and under the same key as
    // the residues: they want the same bases, from further out — up to
    // `TICKS_MAX_BASES_PER_PIXEL` — and a window fetched for the ticks is the
    // window the letters are drawn from once the reader has zoomed in to them.
    const axis = lane.axis ?? this.trackAxis
    const translation = lane.translation
    if (translation !== null) {
      translation.rung = framesRungFor(translation.band, translation.row)
      if (translation.rung !== 'none') {
        translation.regions =
          this.bases.basesFor({
            entry: lane.entry.id,
            scope: 'browser',
            axis,
            domain: lane.frame.domain,
          }) ?? []
        lane.pending = this.bases.pendingOf(lane.entry.id, 'browser') ?? lane.pending
      }
    }
    const members = [lane.entry, ...lane.overlaid]
    for (const member of members) {
      // A FASTA is the one lane whose *picture* changes with the zoom rather
      // than only its resolution, and this is where the switch is thrown: close
      // enough for a base to own a pixel and it asks for residues, otherwise it
      // asks for GC content and is a value track like any other from here on.
      if (member.kind === 'sequence' && sampling === undefined && basesAreDrawable(lane.frame)) {
        const regions = this.bases.basesFor({
          entry: member.id,
          scope: 'browser',
          axis,
          domain: lane.frame.domain,
        })
        lane.residues.push({ entry: member, regions: regions ?? [] })
        lane.pending = this.bases.pendingOf(member.id, 'browser') ?? lane.pending
        continue
      }
      // A pile lane draws reads or it draws nothing (§8.13) — the depth is the
      // row beside it, not a rung of this one — so it never falls through to
      // the sampled road below.
      if (member.kind === 'reads') {
        // `this.text` because the name strip is a fixed band, so whether the
        // lane is labelled changes whether a read row fits at all.
        const rung = readRungFor(lane.frame, 'browser', 1, this.nameBand())
        if (rung === 'none') continue
        const window = this.piles.readsFor({
          entry: member.id,
          scope: 'browser',
          axis,
          domain: lane.frame.domain,
          rows: rowsFor(lane.frame, this.nameBand()),
          // The browser's axis is one unit per base (§5.8), so the domain
          // span over the pixel span *is* bases per pixel.
          basesPerPixel:
            (this.scale.domain[1] - this.scale.domain[0]) / Math.max(1, this.scale.pixels),
          style: readsOf(member.style),
          reference: this.referenceKey(),
        })
        // Nothing in hand yet — the lane stays empty for this frame and the
        // reads land in the next, which is the contract every other cache here
        // keeps.
        if (window === null) continue
        // The band the pile will be drawn into, so the packing knows how many
        // rows will actually be shown — the same split the paint uses.
        const band = pileBands(lane.frame, this.nameBand())[1]
        lane.reads.push({
          entry: member,
          window,
          rung,
          placed: packPile(
            window.piles,
            axis,
            lane.frame,
            lane.frame.domain[0],
            lane.frame.domain[1],
            readsOf(member.style).layout,
            rowsAcross(band.thickness, READ_ROW, READ_ROW_GAP),
          ),
        })
        continue
      }
      if (!drawnFromSamples(member.kind)) continue
      const samples =
        this.cache.samplesFor({
          entry: member.id,
          scope: sampling?.scope ?? 'browser',
          axis,
          domain: sampling?.domain ?? lane.frame.domain,
          // The lead's width where a cell was given one — see
          // {@link BrowserViewProps.sampleWidth}.
          pixels: sampling?.pixels ?? this.props.sampleWidth?.() ?? this.scale.pixels,
          ...(member.derivedFrom === undefined ? {} : { derived: member.derivedFrom }),
          ...(member.kind === 'alignments'
            ? { reads: readsOf(member.style), reference: this.referenceKey() }
            : {}),
        }) ?? (sampling?.fallback === undefined ? null : this.heldSamples(member, sampling.fallback))
      // The codes a fraction-modified depth met, for the card's picker.
      if (samples?.mods !== undefined) noteModCodes(member.id, samples.mods.codes)
      lane.profiles.push({
        entry: member,
        profile: profileOf(lane.frame, axis, samples, scaleOf(member.style)),
        ...(member.kind === 'alignments' ? { junctions: junctionsOfSamples(samples) } : {}),
        ...(samples?.mods === undefined ? {} : { modCode: samples.mods.code }),
        ...(samples?.logo === undefined ? {} : { logo: samples.logo }),
      })
      lane.pending = this.cache.pendingOf(member.id, sampling?.scope ?? 'browser') ?? lane.pending
    }
  }

  /**
   * What is held for a row under another scope, asking for nothing — a
   * computed row's from what is held of the two it is computed from, as
   * {@link SampleCache.samplesFor} combines them.
   */
  private heldSamples(member: AnnotationEntry, scope: string): TrackSampleSet | null {
    const derived = member.derivedFrom
    if (derived === undefined) return this.cache.peek(member.id, scope)
    return combineSamples(this.cache.peek(derived.a, scope), this.cache.peek(derived.b, scope), derived.op)
  }

  /**
   * The range each autoscale group resolves to, over every member on screen.
   *
   * A group is a claim that these tracks are comparable, so it is resolved over
   * all of them at once — the same two-pass rule the lanes beside a heatmap
   * follow, and the reason an overlay group is directly readable rather than two
   * lines at two scales drawn on top of each other.
   */
  private groupRanges(): Map<string, { min: number; max: number }> {
    return resolveGroupExtents(
      this.lanes.flatMap((lane) => [
        ...lane.profiles.map(({ entry, profile }) => ({
          group: entry.style.group,
          extent: profile.extent,
        })),
      ]),
      (group) => this.props.groups.scalingOf(group),
    )
  }

  private zoomPhrase(): string {
    if (this.karyotype !== null) return this.karyotypePhrase()
    const range = this.currentRange()
    const span = this.scale.domain[1] - this.scale.domain[0]
    const perPixel = span / Math.max(1, this.scale.pixels)
    // "4 of 16 sequences" while a selection is in force, because the difference
    // between a four-chromosome assembly and four ticked chromosomes is not
    // otherwise visible anywhere on screen — and it is the difference between
    // "this genome has four" and "you cannot currently pan to the other twelve".
    const shown = this.view.contigs.length
    const all = this.props.assembly.contigs.length
    const counted = shown === all ? `${fmt.int(all)} sequences` : `${shown} of ${fmt.int(all)} sequences`
    const where =
      range === null || span >= this.scale.full[1] - this.scale.full[0]
        ? `${counted} · ${fmt.bp(span)}`
        : `${range.contig} · ${fmt.bp(span)}`
    // Turned upside down below one base per pixel, where "0 bp per pixel" is
    // what rounding a fraction of a base to a readable unit produces — and where
    // the number a reader wants is the other one anyway, because it says whether
    // the sequence lane is about to show them letters.
    const resolution =
      perPixel >= 1
        ? `${fmt.bp(perPixel)} per pixel`
        : `${fmt.int(Math.round(1 / perPixel))} px per base`
    return `${where} · ${resolution}`
  }

  // -------------------------------------------------------------------------
  // The inline editors
  // -------------------------------------------------------------------------

  /**
   * One of the two shared overlay preferences, as a pressed-in icon.
   *
   * It *writes* to the shared store and *reads* from the subscription, so the
   * same toggle flipped from the command palette or from the heatmap's own panel
   * lights this one up: the button never holds the state itself. Both live here
   * rather than beside the map because both are about the tracks, and the tracks
   * are the whole picture in this view.
   *
   * The mark comes from `PLOT_OPTION_ICONS` rather than from the caller, so a
   * preference is the same glyph in both Tracks cards — a toggle drawn one way
   * beside a map and another beside a browser is two controls as far as a reader
   * is concerned, and the list it is offered from is what decides which exist.
   */
  private optionToggle(key: PlotOptionKey): HTMLButtonElement {
    const { label, hint } = PLOT_OPTION_LABELS[key]
    const node = iconButton(
      PLOT_OPTION_ICONS[key],
      withKey(`${label} — ${hint}`, PLOT_OPTION_KEYS[key]),
      () => setPlotOption(key, !getPlotOptions()[key]),
      { class: 'btn btn-icon btn-toggle', size: 15 },
    )
    const sync = (): void => {
      node.setAttribute('aria-pressed', String(getPlotOptions()[key]))
    }
    sync()
    this.unsubscribes.push(subscribePlotOptions(sync))
    return node
  }

  /**
   * The Export card: resolution, format, save, copy.
   *
   * Its own card and the first one in the column, matching the map's. Every
   * other control here changes the picture; this one takes the picture away, and
   * a reader arrives at it having finished with the rest — so it had no business
   * being a row at the foot of the card that holds the rest.
   */
  private exportCard(): HTMLElement {
    const row = exportRow({
      dpi: {
        choices: EXPORT_DPI_CHOICES,
        value: this.exportDpi,
        onChange: (dpi) => {
          this.exportDpi = dpi
          syncDpi()
        },
      },
      formats: EXPORT_FORMATS,
      format: this.exportFormat,
      onFormat: (format) => {
        this.exportFormat = format as ExportFormat
        syncDpi()
      },
      onSave: () => void this.savePlot(),
      onCopy: () => void this.copyPlot(),
      saveTitle: withKey('Save the figure, in the format chosen beside this', KEYS.savePlot),
      copyTitle: withKey('Copy the figure as a PNG, ready to paste', KEYS.copyPlot),
      class: 'export-row-flex',
    })
    row.note.replaceWith(this.exportStatus)
    // On the line of the two buttons it qualifies: whether the saved figure
    // says what it is.
    row.parts.acts.append(captionField())
    // A vector PDF has no resolution, so the resolution *goes* rather than
    // sitting there greyed out — which also gives the format the width it needs
    // to say "vector" on one line, the only line the row has.
    //
    // **And then the copy button says which resolution it will use**, because it
    // takes a PNG whatever the format beside it says: with PDF chosen, the
    // reader was pasting a raster rasterised at a number they could no longer
    // see or change (§7.2).
    const syncDpi = (): void => {
      if (row.parts.dpi !== null) row.parts.dpi.hidden = this.exportFormat === 'pdf'
      if (row.parts.copy !== null) {
        row.parts.copy.title = withKey(
          this.exportFormat === 'pdf'
            ? `Copy the figure as a PNG at ${this.exportDpi} dpi, ready to paste`
            : 'Copy the figure as a PNG, ready to paste',
          KEYS.copyPlot,
        )
      }
    }
    syncDpi()

    return el(
      'div',
      { class: 'controls-card' },
      cardTitle('Export', 'download', 'controls-title'),
      row.body,
    )
  }

  /**
   * The Tracks card: how the stack is sized, scaled and drawn — and, where the
   * ideogram is offered, which picture the tracks are drawn as (§5.11): its
   * switch and its flip in a `picture` row at the top, as the Map card's own
   * pictures are, and its rows under them while it is drawn. The controls
   * about the browser's one axis — the whole genome fitted across it, the name
   * column before it — step aside while the ideogram is drawn, which has
   * neither.
   */
  private tracksCard(): HTMLElement {
    const gutter = this.optionToggle('gutter')
    gutter.classList.add('axis-only')
    // The strip's switch beside the column's, and stepping aside with it: the
    // ideogram has no strip, as it has no column.
    const strip = this.optionToggle('strip')
    strip.classList.add('axis-only')
    const ideogram = this.ideogramToggle === null ? null : this.ideogramRows()
    const picture =
      ideogram === null || this.ideogramToggle === null
        ? []
        : [pictureRow(this.ideogramToggle, ideogram.flip), ...ideogram.rows]
    return el(
      'div',
      { class: 'controls-card' },
      // "Tracks", not "Plot": the same card beside a contact map is one of two,
      // and the other is called Map. One name for one thing in both views.
      cardTitle('Tracks', 'palette', 'controls-title'),
      el(
        'div',
        { class: 'panel-controls' },
        ...picture,
        // Marks rather than sentences. Each of these is a thing a reader does
        // repeatedly while reading — refit across, refit down, hand the value
        // axes back to the data, take the words off — and a column of full-width
        // buttons spelling them out is seven lines of prose in place of two rows
        // of controls. The words survive in every tooltip.
        // **In the map's own order**, which is autoscale, stretch, shrink — and
        // then the one mark the browser has and the map has not. The three
        // shared glyphs were in the opposite order here, so the autoscale mark
        // was the first control beside a map and the fourth beside the tracks,
        // and muscle memory pressed the wrong one (§8.8). Labelled `all tracks`,
        // as the map's card labels the same row: every one of these acts on the
        // whole stack, and a row of marks with no label beside a column of
        // labelled fields reads as controls whose subject has to be worked out.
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
              () => this.autoscaleAll(),
              { class: 'btn btn-icon', size: 15 },
            ),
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
            // The key printed here is `w`, which is the browser session's own
            // command and works wherever the caret is; `0` is a canvas handler
            // and fires only once the tracks have been clicked, so naming it and
            // not `w` told the reader about the narrower of the two (§26.4). The
            // gestures are in the shortcuts dialog's browser table.
            iconButton(
              'unfold-horizontal',
              withKey('Fit the whole genome across', KEYS.whole),
              () => this.fit(),
              { class: 'btn btn-icon axis-only', size: 15 },
            ),
            // The name column's switch, here rather than at the end of the
            // overlays row below. It is about where the names stand rather than
            // how the tracks are inked — this picture's own gutter here, the
            // map's corners beside a map, whose Tracks card has the same switch
            // at the end of the same row (§8.8) — so it never belonged in the
            // overlays list, and appended to that list it was the seventh toggle
            // in a row that fits six: it wrapped to a line of its own at the
            // default column width, where one glyph alone reads as a different
            // kind of control.
            gutter,
            // …and the attribute strip's after it (§8.24): the other thing that
            // stands before the tracks, with a switch of its own, since the
            // strip is drawn whether the names have a column or not.
            strip,
          ),
        ),
        // Told what the lanes are, as the box beside a map is. Built without
        // them it showed the last number it had applied, which stretch,
        // shrink, a group's levelling and a dragged border all leave behind —
        // `90` here over a stack the same box beside the map called 46.
        trackHeightField((px) => this.setTrackHeight(px), {
          lanes: () => this.stack().map((slot) => ({ members: [slot.host, ...slot.overlaid] })),
          subscribe: (onChange) => this.props.store.subscribe(onChange),
        }),
        el(
          'div',
          { class: 'field field-block' },
          el('span', { class: 'field-label', text: 'overlays' }),
          // The shared list, in the shared order, exactly as the map's own
          // Tracks card offers it — and nothing else, so the two cards' rows are
          // the same row. Spelled out by hand, this row was one toggle short of
          // that list: `tooltip` was missing, so the card that follows the
          // pointer could be turned off beside a map and only with the `p` key
          // here, which is a control that exists in one of the two places the
          // same preference is honoured. Driven from `TRACK_OPTIONS`, an option
          // added to the set arrives in both cards or in neither.
          el(
            'div',
            { class: 'plot-icon-row' },
            ...TRACK_OPTIONS.map((key) => this.optionToggle(key)),
          ),
        ),
        // The two legibility numbers on one line, under the overlays rather than
        // beside the export: both are properties of how readable the picture is,
        // and `track text` above them is the toggle that decides whether there
        // is any writing on it at all.
        fieldPair(textScaleField(), everyTrackOpacityField(this.props.store)),
      ),
    )
  }

  /**
   * The view as a figure: a vector PDF, or a raster PNG at a chosen resolution.
   *
   * Both are re-*drawn* rather than screen-grabbed, which is the trade the
   * heatmap's export makes too. Where the two part company is what a page ends
   * up holding. A contact map is a raster honestly — twelve thousand bins are
   * pixels and nothing else — but nothing in this view is: every mark here is a
   * rectangle, a polyline or a word. So the PDF is written as those, through
   * {@link VectorPage}, and a figure dropped into a manuscript can be restyled,
   * recoloured and scaled by whoever receives it. PNG stays a raster because
   * that is what a PNG is.
   */
  private async save(): Promise<void> {
    // With a deck up, the figure is the deck; `false` is a deck with nothing
    // drawn beside these tracks, which is this view's own figure.
    if (this.deckExport !== null && (await this.deckExport.save(this.exportFormat, this.exportDpi))) {
      this.exportStatus.textContent = 'saved the deck'
      return
    }
    // The whole canvas, name column included: the column is part of the figure —
    // it is where the track names are — and a page cut to the data would lose
    // every label on the left of it.
    const { width, height } = this.figureSize()
    const now = new Date()
    const caption = `${this.props.assembly.name} · ${this.zoomPhrase()} · ${captionStamp(now)}`
    const ink = readCanvasPalette(this.canvas).labelColor
    const base = `${exportBaseName(this.props.assembly.name)}-${fileStamp(now)}`
    // Where it goes first, while the press is still the reader's (`ui/export.ts`).
    const target = await chooseSaveTarget(
      `${base}.${this.exportFormat}`,
      this.exportFormat === 'pdf' ? 'application/pdf' : 'image/png',
    )
    if (target === null) return

    let blob: Blob
    try {
      blob =
        this.exportFormat === 'pdf'
          ? await this.vectorFigure(width, height, caption, ink)
          : await this.rasterFigure(width, height, caption, ink)
    } catch (err) {
      this.exportStatus.textContent = err instanceof Error ? err.message : String(err)
      return
    }
    if (blob.size === 0) return
    try {
      await target.write(blob)
      this.exportStatus.textContent = ''
    } catch (err) {
      this.exportStatus.textContent = err instanceof Error ? err.message : String(err)
    }
  }

  /**
   * The key a saved figure gains under its picture while the strip is drawn
   * (§8.24): on paper there is no tooltip to say what a colour means.
   */
  private figureKey(width: number): StripKey | null {
    if (this.strip === null) return null
    const ctx = document.createElement('canvas').getContext('2d')
    if (ctx === null) return null
    const key = layoutKey(ctx, this.strip, width)
    return key.height > 0 ? key : null
  }

  /**
   * Room under the figure for the caption, at the size it is written in — and
   * none where the Export card's *caption* is off, which is the whole of what
   * turning it off does here: the line is written into room that is not there.
   */
  private get captionHeight(): number {
    return getExportPrefs().caption ? scaleLength(CAPTION_HEIGHT) : 0
  }

  /** The figure as paths and text, at no resolution at all. */
  private async vectorFigure(
    width: number,
    height: number,
    caption: string,
    ink: string,
  ): Promise<Blob> {
    const key = this.figureKey(width)
    const keyHeight = key?.height ?? 0
    const page = new VectorPage(width, height + keyHeight + this.captionHeight)
    const ctx = page.ctx
    this.paintPage(ctx, width, height, height + keyHeight + this.captionHeight)
    if (key !== null) paintKey(ctx, key, height, ink)
    if (this.captionHeight > 0) {
      ctx.font = scaleFont(CAPTION_FONT_PDF)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'alphabetic'
      ctx.fillStyle = ink
      ctx.globalAlpha = 1
      ctx.fillText(caption, 2, height + keyHeight + this.captionHeight - 5)
    }
    return page.toBlob({ title: this.props.assembly.name })
  }

  /**
   * The plot onto a vector page, from the context's origin: the paper under
   * it, then the drawing — the PDF's, and the deck's cell of it. `paper` is
   * how tall the paper is, which a caption under the plot makes taller.
   *
   * The paper goes first: the raster path composites it underneath at the
   * end, and a PDF is drawn in order and has no `destination-over`.
   */
  private paintPage(ctx: CanvasRenderingContext2D, width: number, height: number, paper = height): void {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, paper)
    this.paint(ctx, width, height, false)
  }

  /** The same figure as pixels, redrawn at the requested resolution. */
  private async rasterFigure(
    width: number,
    height: number,
    caption: string,
    ink: string,
  ): Promise<Blob> {
    const scale = scaleForDpi(this.exportDpi)
    const key = this.figureKey(width)
    const keyHeight = key?.height ?? 0
    const fits = largestDpiThatFits(width, height + keyHeight + this.captionHeight)
    if (fits !== null && fits < this.exportDpi) {
      this.exportStatus.textContent = `${fits} dpi is the largest that fits this figure.`
      return new Blob([])
    }
    const out = document.createElement('canvas')
    out.width = Math.max(1, Math.round(width * scale))
    out.height = Math.max(1, Math.round((height + keyHeight + this.captionHeight) * scale))
    const ctx = out.getContext('2d')
    if (ctx === null) throw new Error('Could not open a canvas to draw the figure on.')
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    this.paint(ctx, width, height, false)
    if (key !== null) {
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      paintKey(ctx, key, height, ink)
    }

    if (this.captionHeight > 0) {
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.font = scaleFont(CAPTION_FONT)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'alphabetic'
      ctx.fillStyle = ink
      ctx.fillText(caption, 2, height + keyHeight + this.captionHeight - 5)
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, out.width, out.height)
    ctx.globalCompositeOperation = 'source-over'
    return canvasToPng(out)
  }

  // -------------------------------------------------------------------------
  // Gestures
  // -------------------------------------------------------------------------

  /** The lane an entry is the host of, so a group moves as one. */
  private laneOf(entry: AnnotationEntry): Lane | undefined {
    return this.lanes.find((lane) => lane.entry.id === entry.id)
  }

  /**
   * Whether a point is on the name column's own right edge, which resizes it.
   *
   * Below the ruler only: the band above is a range selection, and a reader
   * dragging out a window should not have the first few pixels of it taken by a
   * column they were not aiming at.
   */
  private onColumnEdge(x: number, y: number): boolean {
    return this.nameColumn > 0 && y >= this.rulerHeight && Math.abs(x - this.gutter) <= COLUMN_GRIP
  }

  private laneAt(y: number): { lane: Lane; onBorder: boolean } | null {
    for (const lane of this.lanes) {
      const offset = y - lane.frame.acrossFrom
      if (offset < -LANE_GRIP || offset > lane.frame.thickness + LANE_GRIP) continue
      return { lane, onBorder: offset > lane.frame.thickness - LANE_GRIP }
    }
    return null
  }

  private watchPointer(): void {
    const canvas = this.canvas
    const at = (event: MouseEvent): { x: number; y: number } => {
      const rect = canvas.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }

    const onDown = (event: PointerEvent): void => {
      if (event.button !== 0) return
      const { x, y } = at(event)
      // A limit under a track's name is a text box that happens to be painted.
      // Checked before the pointer is captured, so the press never becomes the
      // start of a pan the reader did not ask for.
      const limit = this.rangeAt(x, y)
      if (limit !== null) {
        event.preventDefault()
        this.editor.openLimit(limit, NO_OFFSET)
        return
      }
      // The handle, before anything reads a direction out of the press: it is
      // inside the lane, so the lane's own three-way drag would take it, and the
      // whole point of a handle is that it needs no direction at all.
      const held = this.gripAt(x, y)
      if (held !== null) {
        canvas.setPointerCapture(event.pointerId)
        canvas.classList.add('grabbing')
        this.tooltip.classList.add('hidden')
        // In a tracks cell of the deck the lane can also *leave*, as a lane
        // beside a map can (§16.9): every map shows the rectangles round it and
        // the deck its cells, and letting go on one moves the lane there. The
        // whole lane, an overlay group with it, off this cell's one edge.
        const carry: LaneCarry | null =
          this.props.map === undefined
            ? null
            : {
                ids: [held.entry.id, ...held.overlaid.map((entry) => entry.id)],
                from: this.props.map,
                edge: 'bottom',
              }
        this.drag = { mode: 'reorder', entry: held.entry, over: this.lanes.indexOf(held), carry, landing: null }
        if (carry !== null) startCarry(carry)
        event.preventDefault()
        return
      }
      // The column's edge, after the handles and before the names: a lane's
      // handle hangs in the last few pixels of the column and is the smaller
      // target, and a drag that widened the column when a reorder was meant is
      // the worse miss. A double click gives the column back to the names.
      if (this.onColumnEdge(x, y)) {
        event.preventDefault()
        if (event.detail === 2) {
          this.pinnedColumn = null
          writeNameColumn(null)
          this.schedule()
          return
        }
        canvas.setPointerCapture(event.pointerId)
        this.tooltip.classList.add('hidden')
        this.drag = { mode: 'column', x0: x, from: this.nameColumn }
        return
      }
      // …and the name last of the three, for the reason the limit is first: it is
      // text on a canvas that a reader changes. *After* the handle, because the
      // two come within a few pixels of each other at the end of the name column
      // and the handle is the smaller target — a caret opening where a reorder
      // was meant is the worse miss of the two.
      const named = this.nameAt(x, y)
      if (named !== null) {
        event.preventDefault()
        this.editor.openName(named, NO_OFFSET)
        return
      }
      // The ideogram's own gestures, once the key's two editors have had their
      // say: a press on a chromosome opens it, a drag along one opens a stretch.
      if (this.karyotype !== null) {
        this.karyotypeDown(event, x, y)
        return
      }
      canvas.setPointerCapture(event.pointerId)
      canvas.focus({ preventScroll: true })
      // The readout is about where the pointer *was*: `describe` only runs when
      // no gesture is in progress, so left up it sits over a selection being
      // dragged naming a position two hundred pixels away — and contradicting
      // the coordinates written at the selection's own edges.
      this.tooltip.classList.add('hidden')
      // A picking mode owns the gesture outright, wherever on the canvas it
      // began: the reader armed it from the sidebar and every press until they
      // disarm it is one of the marks they armed it to place. Which gesture it
      // is comes from the form, exactly as it does on the map — a form waiting
      // for an extent takes the marquee this view already draws for a zoom, and
      // one waiting for a place takes a press that becomes a point on release.
      //
      // The three editors above are still checked first. A limit, a handle and a
      // name are controls that happen to be painted, and a mode over the data
      // must not swallow the caret in a text box.
      if (this.picking !== null) {
        this.drag =
          this.picking.box !== undefined
            ? { mode: 'select', x0: x, x }
            : { mode: 'press', x0: x, y0: y, lane: null, onBorder: false }
        return
      }
      // A press on the *ruler* is a range selection, with no modifier. The
      // coordinate strip is where a reader points to say "this much", and
      // asking them to hold a key to say it there — while a drag on the tracks
      // below it means pan, which is the other thing a hand wants — is a
      // keystroke spent on the one gesture that is unambiguous from its
      // position alone.
      if (y < this.rulerHeight) {
        this.drag = { mode: 'select', x0: x, x }
        return
      }
      // Across a sequence lane's letters, or one of its reading frames: a
      // stretch to copy, with no key held (§8.8). The view still pans from every
      // other lane, the ruler, the wheel and the arrows; on the letters a drag
      // is the selection every text a reader has ever copied answers to.
      const residues = event.altKey || event.shiftKey ? null : this.residuesAt(y)
      if (residues !== null) {
        this.drag = { mode: 'residues', entry: residues.lane.entry.id, row: residues.row, x0: x, x }
        return
      }
      const hit = this.laneAt(y)
      // What is left once the handle has been ruled out: a lane's lower border
      // resizes it, and everything else is a pan (or a selection, with the key).
      this.drag = { mode: 'press', x0: x, y0: y, lane: hit?.lane ?? null, onBorder: hit?.onBorder ?? false }
    }

    const onMove = (event: PointerEvent): void => {
      const { x, y } = at(event)
      if (this.karyotype !== null) {
        this.karyotypeMove(event, x, y)
        return
      }
      const drag = this.drag
      if (drag === null) {
        this.hover = { x, y }
        this.describe(x, y, event.clientX, event.clientY)
        this.publishHover(x)
        // Drawn rather than shown as a cursor: the pointer is the arrowhead
        // everywhere on this canvas, so the affordance has to be in the picture.
        const grip = this.laneAt(y)
        this.gripping = grip?.onBorder === true ? grip.lane.entry.id : null
        // …with the exceptions the arrowhead cannot make. Over a limit the
        // pointer *is* the affordance, because "this text is a text box" is a
        // claim only a caret makes; over the ruler it says which of the two
        // things a press there will do — a name is a link to that sequence, and
        // the rest of the band is a range waiting to be dragged out.
        const onRuler = y < this.rulerHeight
        const onName = onRuler && this.bandNameAt(x, y) !== null
        // …and over a handle, where the open hand is the one shape that says
        // "take hold of this". The arrowhead points *at* a base pair, which is
        // the one thing the handle is not.
        // In this order, because the press is tested in this order: a limit, a
        // handle and a name can all come within a couple of pixels of each other
        // on a lane whose name column is narrower than its range, and a cursor
        // promising one while the press does another is worse than either.
        const onRange = !onRuler && this.rangeAt(x, y) !== null
        const onGrip = !onRuler && !onRange && this.gripAt(x, y) !== null
        const onEdge = !onRuler && !onRange && !onGrip && this.onColumnEdge(x, y)
        const onLabel = !onRuler && !onRange && !onGrip && !onEdge && this.nameAt(x, y) !== null
        canvas.classList.toggle('is-grab', onGrip)
        // …and over letters a drag would select: the caret every text shows.
        const onResidues = !onRuler && !onRange && !onGrip && !onEdge && !onLabel && this.residuesAt(y) !== null
        canvas.classList.toggle('is-text', onRange || onLabel || onResidues)
        this.showResidueCopy(x, y)
        // …and over the floor a lane is resized by, the double arrow every
        // application uses for exactly that, which is also what the map's own
        // box handles show. The drawn rule stays: it is what says *which* lane
        // the border belongs to, and the cursor is what says it can be dragged.
        canvas.classList.toggle(
          'is-resize-across',
          !onRuler && !onRange && !onGrip && !onEdge && this.gripping !== null,
        )
        // The one place this canvas shows a *system* cursor: the divider is a
        // hairline, and `col-resize` is the shape every application uses to say
        // a vertical rule can be dragged sideways.
        canvas.classList.toggle('is-col', onEdge)
        if (onEdge !== this.onColumn) this.onColumn = onEdge
        canvas.classList.toggle('is-link', onName)
        canvas.classList.toggle('is-span', onRuler && !onName)
        this.schedule()
        return
      }
      if (drag.mode === 'press') {
        const dx = x - drag.x0
        const dy = y - drag.y0
        if (Math.abs(dx) + Math.abs(dy) < DRAG_SLACK) return
        if (drag.onBorder && drag.lane !== null) {
          this.drag = { mode: 'resize', entry: drag.lane.entry, y0: drag.y0, size: drag.lane.entry.style.size, x }
        } else if (event.altKey || event.shiftKey) {
          // Either modifier, and Shift is the one that matters: it is what the
          // map takes for the same gesture, so a reader who learned "hold Shift
          // and drag across the bit you want" on one surface finds it on the
          // other. Option stays because it is what this view has always taken.
          this.drag = { mode: 'select', x0: drag.x0, x }
        } else if (Math.abs(dy) > Math.abs(dx) && scalableLane(drag.lane) !== null) {
          // Across the lane rather than along it, which is the one direction a
          // drag on a track had no meaning in: a pan reads the axis and a
          // vertical drag moved the view by nothing at all. The direction is read
          // once, at the slack, so a pan that wanders a few pixels off the
          // horizontal stays the pan it started as.
          const lane = drag.lane as Lane
          this.drag = {
            mode: 'scale',
            lane,
            members: scalableLane(lane) ?? [],
            from: drag.y0 - lane.frame.acrossFrom,
          }
          this.scaling = { id: lane.entry.id, factor: 1 }
        } else {
          this.drag = { mode: 'pan', x: drag.x0, from: this.scale.domain[0] }
        }
        return
      }
      if (drag.mode === 'scale') {
        this.scaling = {
          id: drag.lane.entry.id,
          factor: ceilingFactor(
            drag.lane.frame,
            drag.from,
            y - drag.lane.frame.acrossFrom,
            drag.members[0]?.style.flip === true,
          ),
        }
        this.schedule()
        return
      }
      if (drag.mode === 'column') {
        // Held in the field and written once on release, as the ceiling drag is:
        // a store write per frame of a drag is a hundred writes for one decision.
        this.pinnedColumn = clampNameColumn(drag.from + (x - drag.x0), this.canvasWidth)
        this.schedule()
        return
      }
      if (drag.mode === 'pan') {
        this.panBy(x - drag.x)
        drag.x = x
        return
      }
      if (drag.mode === 'select' || drag.mode === 'residues') {
        drag.x = x
        this.schedule()
        return
      }
      if (drag.mode === 'resize') {
        drag.x = x
        this.props.store.restyle(drag.entry.id, {
          size: Math.max(LANE_MIN_SIZE, Math.round(drag.size + (y - drag.y0))),
        })
        // A move along the border changes no height, and the pill still follows it.
        this.schedule()
        return
      }
      // Off this cell, over a place another surface offers — a map's edge, a
      // `+`, another cell: lit there, and not a reorder here. The source cell
      // is no answer, so over it the lane goes on moving up and down the stack.
      if (drag.carry !== null) {
        const away = landingAt(event.clientX, event.clientY, drag.carry)
        if (away !== drag.landing) {
          drag.landing?.light(false)
          away?.light(true)
          drag.landing = away
        }
        if (away !== null) return
      }
      // Reordering: the lane follows the pointer through the stack, one slot at
      // a time, so the list is always in the order it looks like it is in.
      //
      // Acted on once per lane *crossed*, not once per pointer move. Without
      // that an overlay group thrashes: moving its host past its own members
      // only re-elects a host, the two orders draw identically, and the move
      // fires again on every event — each one a `sessionStorage` write and a
      // rebuild of the Groups card.
      const index = this.lanes.findIndex(
        (lane) => y < lane.frame.acrossFrom + lane.frame.thickness,
      )
      if (index < 0 || index === drag.over) return
      drag.over = index
      const over = this.lanes[index]
      if (over.entry.id === drag.entry.id) return
      // The whole list, because the lanes are drawn from the whole list: in this
      // view a pair is an arc in a lane of its own, so the two store cards are
      // one stack on screen and one order underneath it.
      const to = this.props.store.entries.findIndex((row) => row.id === over.entry.id)
      if (to < 0) return
      // The whole lane moves, which for a group drawn in overlay mode is every
      // member of it: they share one slot on screen and splitting them would
      // put half a group somewhere else.
      const members = [drag.entry, ...(this.laneOf(drag.entry)?.overlaid ?? [])]
      members.forEach((member, offset) => this.props.store.moveTo(member.id, to + offset))
    }

    const onUp = (event: PointerEvent): void => {
      if (this.karyotype !== null) {
        this.karyotypeUp(event)
        return
      }
      const drag = this.drag
      this.drag = null
      canvas.classList.remove('grabbing')
      if (drag === null) return
      // Let go over a place another surface offered: the lane goes there and
      // leaves this cell (§16.9).
      if (drag.mode === 'reorder' && drag.carry !== null) {
        drag.landing?.light(false)
        drag.landing?.take(drag.carry)
        endCarry()
      }
      const { x, y } = at(event)
      if (drag.mode === 'residues') {
        const travelled = Math.abs(x - drag.x0) > 2
        // On a reference's letters that may be edited, a drag is the stretch
        // from where it began and a click the caret between the two bases
        // nearest it — and either is editing them from that moment, so a base
        // typed there is a base, never the shortcut its key is elsewhere
        // (§8.8). Esc stops; a stretch stays selected, a caret goes.
        if (drag.row === 'bases' && this.mayEdit(drag.entry)) {
          const spot = travelled ? this.spotBetween(drag.entry, drag.x0, x) : this.caretAtX(drag.entry, x)
          if (spot !== null) {
            if (this.clickTimer !== null) clearTimeout(this.clickTimer)
            this.clickTimer = null
            this.editing = { entry: drag.entry, spot }
            this.syncEditing()
            this.showResidueCopy(x, y)
            this.schedule()
            return
          }
        }
        if (this.editing !== null) this.stopEditing()
        // A press that did not travel puts the selection away, and is a click.
        const stretch = travelled ? this.residueStretch(drag.row, drag.x0, x, drag.entry) : null
        this.residueSelection = stretch === null ? null : { entry: drag.entry, row: drag.row, stretch }
        if (stretch === null) this.clickAt(x, y)
        this.showResidueCopy(x, y)
        this.schedule()
        return
      }
      if (drag.mode === 'press') {
        // A click anywhere else on the tracks puts a selection of letters away,
        // and the editing of them with it.
        if (this.editing !== null) this.stopEditing()
        if (this.residueSelection !== null) {
          this.residueSelection = null
          this.residueCopy.classList.add('hidden')
          this.schedule()
        }
        // A press that did not travel, while a mode is on, is the mark it was
        // armed to place — reported now rather than through {@link clickAt},
        // which waits a quarter of a second for a second click that here would
        // only mean a second mark. The mode stays on afterwards: marking up a
        // figure is several marks, and it ends when the card or Escape says so.
        if (this.picking !== null) {
          this.pickPlace(x)
          return
        }
        this.clickAt(x, y)
        return
      }
      if (drag.mode === 'scale') {
        this.commitScaling(drag.members)
        return
      }
      if (drag.mode === 'column') {
        writeNameColumn(this.pinnedColumn)
        this.schedule()
        return
      }
      if (drag.mode === 'select') {
        const from = this.atUnit(Math.min(drag.x0, x))
        const to = this.atUnit(Math.max(drag.x0, x))
        // A marquee drawn while a form is waiting for an extent is that extent,
        // and never a zoom: taking the picture out from under a reader who was
        // drawing a box on it is the one thing this mode must not do. A drag
        // that did not travel places nothing — it is a drag the reader gave up
        // on — and, like the map's, it does not fall back to navigating either.
        if (this.picking?.box !== undefined) {
          if (to - from > 1 && Math.abs(x - drag.x0) > DRAG_SLACK) this.pickSpan(from, to, this.atUnit(drag.x0))
          this.schedule()
          return
        }
        if (to - from > 1 && Math.abs(x - drag.x0) > DRAG_SLACK) {
          this.copyBand(from, to)
          this.scale.setDomain([from, to])
          this.afterMove(true)
          return
        }
        // A selection nobody dragged is a click, and on the ruler a click on a
        // sequence's name goes to that sequence. Without this it went nowhere:
        // a press on the ruler becomes a `select` immediately — that is what
        // makes drag-to-zoom need no modifier — and this branch used to end the
        // gesture silently, so the band-click navigation the ruler was built
        // with had no way of being reached.
        this.clickAt(x, y)
        return
      }
      // The end of a gesture is the position worth a history entry.
      if (drag.mode === 'pan') this.afterMove(true)
      this.schedule()
    }

    const forget = (): void => {
      this.hover = null
      this.khover = null
      this.kpointer = null
      this.publishHover(null)
      this.gripping = null
      this.onColumn = false
      canvas.classList.remove(
        'is-text',
        'is-link',
        'is-span',
        'is-grab',
        'is-col',
        'is-resize-across',
      )
      this.tooltip.classList.add('hidden')
      setReadout('')
      this.schedule()
    }

    /**
     * Leaving the canvas — unless it is for the lane's own controls.
     *
     * Those controls are shown, and clickable, only while the lane they belong
     * to is the one being pointed at, and the pointer being on them is *how* it
     * is being pointed at. Counting that as having left the view starts an
     * oscillation rather than merely hiding a row: the row goes transparent to
     * the pointer, which puts the pointer back on the canvas, which reveals the
     * row again, sixty times a second, and the control under the hand is never
     * there long enough to be clicked.
     */
    const onLeave = (event: PointerEvent): void => {
      const to = event.relatedTarget
      if (to instanceof Node && this.overlays.contains(to)) return
      forget()
    }

    /** …and leaving those controls for anywhere but the canvas ends it. */
    const onOverlayLeave = (event: PointerEvent): void => {
      const to = event.relatedTarget
      if (to instanceof Node && (this.canvas.contains(to) || this.overlays.contains(to))) return
      forget()
    }

    const onWheel = (event: WheelEvent): void => {
      const { x, y } = at(event)
      // The ideogram's own camera: up and down magnify it, sideways moves it.
      if (this.karyotype !== null) {
        this.karyotypeWheel(event, x, y)
        return
      }
      // ⌘-scroll over a lane is this view's own gesture: it raises or lowers
      // *that track's* ceiling, which in a genome browser is the adjustment a
      // reader makes constantly and which no map has an analogue for.
      //
      // ⌘ on a Mac and Alt elsewhere, and **never** Ctrl. A trackpad pinch is
      // delivered as a `wheel` event with `ctrlKey` set, on every platform, so
      // taking Ctrl here would swallow every pinch and silently run away with a
      // track's ceiling instead of zooming — and on Windows and Linux it would
      // shadow the browser's own zoom as well. Left alone, a pinch falls through
      // to the zoom below, which is what a pinch should do.
      if (CEILING_MODIFIER(event)) {
        const hit = this.laneAt(y)
        if (hit === null) return
        event.preventDefault()
        this.nudgeCeiling(hit.lane, event.deltaY < 0 ? 1 / CEILING_STEP : CEILING_STEP)
        return
      }
      // A sideways scroll pans, which is what a trackpad's two fingers mean in
      // every genome browser there is.
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        event.preventDefault()
        this.panBy(-event.deltaX)
        return
      }
      event.preventDefault()
      // Exponential in the delta, so a trackpad's many small events and a
      // wheel's few large ones compose to the same total zoom — the same rule
      // the heatmap uses, so the two feel like one application.
      this.scale.zoomAt(x - this.gutter, Math.exp(-event.deltaY * 0.002))
      this.nudged()
    }

    const onDouble = (event: MouseEvent): void => {
      event.preventDefault()
      if (this.karyotype !== null) return
      if (this.clickTimer !== null) {
        clearTimeout(this.clickTimer)
        this.clickTimer = null
      }
      const { x } = at(event)
      if (event.altKey) this.zoomBy(1 / 2.5, x)
      else this.fit()
    }

    const onMenu = (event: MouseEvent): void => {
      const { x, y } = at(event)
      if (this.karyotype !== null) {
        this.karyotypeMenu(event, x, y)
        return
      }
      // The reader's marks run down every track and the room under them, so
      // their group is on every menu this canvas opens (§8.1) — and off the
      // lanes, on the ruler or under the last track, it is the menu, where
      // there are marks at all. With none, that right click stays the page's.
      const marks = marksMenu(this.props.manual, this.marksAt(x))
      const hit = this.laneAt(y)
      if (hit === null) {
        if (marks.length === 0) return
        event.preventDefault()
        openMenu(event.clientX, event.clientY, marks)
        return
      }
      event.preventDefault()
      // The feature under the pointer, if there is one, with what this surface
      // can do with it: open its card, and frame it on the one axis it has.
      const found = this.featureAtPoint(x, y)
      const feature =
        found === null
          ? null
          : laneMenuFeature(found.set, found.index, {
              open: () => this.openFeatureCard(found),
              zoom: () => this.frameFeature(found.set, found.index),
            })
      // No edge: this surface has no map for a lane to be beside, so there is
      // no location to offer and every lane reads the way a horizontal track
      // under a ruler does.
      const id = hit.lane.entry.id
      openLaneMenu(
        event.clientX,
        event.clientY,
        hit.lane.entry,
        this.props.store,
        null,
        undefined,
        feature,
        () => copyPicture('track', this.laneImage(id)),
        marks,
        // The bases in view, on a sequence lane at any zoom (§8.8): a GC trace
        // stands for them as much as the letters do.
        hit.lane.entry.kind === 'sequence'
          ? {
              stretch: stretchBetween(hit.lane.axis ?? this.trackAxis, hit.lane.frame.domain[0], hit.lane.frame.domain[1]),
              run: (stretch) => void copyStretch(this.props.client, id, stretch),
            }
          : null,
        false,
        hit.lane.entry.kind === 'sequence' ? this.editItems(hit.lane, x) : [],
      )
    }

    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointermove', onMove)
    // A cancel means the gesture was taken *away*, not that it finished:
    // treating it as a release fires the pending click — a navigation nobody
    // asked for — or commits a half-drawn zoom selection.
    const onCancel = (): void => {
      // A lane in the air goes nowhere: the places it lit go out.
      if (this.drag?.mode === 'reorder' && this.drag.carry !== null) {
        this.drag.landing?.light(false)
        endCarry()
      }
      this.drag = null
      this.kdrag = null
      this.kpan = null
      this.scaling = null
      canvas.classList.remove('grabbing')
      this.schedule()
    }

    /**
     * Escape abandons the gesture in progress, leaving the view where it was.
     *
     * The way out of a drag that has gone wrong, and the same key doing the same
     * thing on the contact map. A span is committed on release and a release
     * cannot be taken back, so without this the only way to undo a marquee drawn
     * in the wrong place was to let it zoom somewhere and navigate back.
     *
     * A pan is *rewound* rather than merely stopped: a pan that ends where the
     * reader changed their mind is the pan happening anyway. The other modes —
     * resizing a lane, dragging one up the stack, dragging the name column's
     * edge — write on release, so dropping the drag is already the whole of
     * undoing them.
     *
     * On the window and capturing, because a drag is very often begun without
     * the canvas ever taking the focus, and the key would otherwise be read by
     * whatever the reader last clicked on.
     */
    const onAbort = (event: KeyboardEvent): void => {
      // A reference being edited takes the keys first: a base typed there is a
      // base, never a shortcut (§8.8).
      if (this.editing !== null && this.drag === null && this.editKey(event)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      // Enter on letters selected — from the tracks, not a box or a button —
      // begins editing them again once Esc stopped it, where they may be edited.
      const fromTracks = event.target === canvas || event.target === document.body
      const held = this.residueSelection
      if (
        event.key === 'Enter' && fromTracks && this.editing === null && held !== null && held.row === 'bases' &&
        !event.metaKey && !event.ctrlKey && !event.altKey && this.mayEdit(held.entry)
      ) {
        event.preventDefault()
        event.stopPropagation()
        this.startEditing()
        return
      }
      // Letters selected that may not be edited here — beside a map, or a
      // second reference while another holds edits — still keep the bases'
      // keys from the shortcuts A, C, G and T are elsewhere: the key says why
      // nothing was typed (§8.8). Esc puts the selection away, and the keys
      // with it.
      if (
        this.editing === null && held !== null && held.row === 'bases' && fromTracks && isBaseKey(event.key) &&
        !event.metaKey && !event.ctrlKey && !event.altKey && !this.mayEdit(held.entry) && this.lettersDrawn(held.entry)
      ) {
        event.preventDefault()
        event.stopPropagation()
        messageToast(`${this.whyNotEdit(held.entry)} Esc puts the selection away.`)
        return
      }
      // The copy key copies the letters selected, where there are any and the
      // key is not meant for a text field — ahead of the window's own binding,
      // which would otherwise copy the figure (§8.8).
      if (this.residueSelection !== null && matchesKeys(event, KEYS.copyPlot) && !wantsTextCopy(event.target)) {
        event.preventDefault()
        event.stopPropagation()
        this.copyResidues()
        return
      }
      if (event.key !== 'Escape') return
      // A box's Escape is the box's: the find's leaves the hit it found
      // selected, to be copied or typed over (§8.8).
      if (this.residueSelection !== null && this.drag === null && !isTypingTarget(event.target)) {
        event.preventDefault()
        this.residueSelection = null
        this.residueCopy.classList.add('hidden')
        this.schedule()
        return
      }
      // The way out of the *mode*, before the way out of the gesture inside it.
      // On the window rather than the canvas, and for the reason the whole
      // listener is: the mode is armed from a button in a side panel, so the
      // focus at the moment the reader changes their mind is very often not on
      // the plot — and a way out that only works if you first click the thing
      // you were trying not to click is not a way out. The press is not stopped
      // here: Escape closes menus and cancels drags elsewhere in this app, and
      // one press putting away everything it can is what a reader expects.
      if (this.picking !== null) {
        event.preventDefault()
        this.cancelPicking()
      }
      if (this.kdrag !== null) {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
        return
      }
      // A move of the ideogram is rewound, as a pan of the browser is.
      if (this.kpan !== null) {
        event.preventDefault()
        event.stopPropagation()
        if (this.kpan.moved) this.kcam = cameraOf(this.kpan.from)
        onCancel()
        return
      }
      const drag = this.drag
      if (drag === null) return
      event.preventDefault()
      event.stopPropagation()
      if (drag.mode === 'pan') {
        this.scale.setDomain([drag.from, drag.from + this.scale.span])
      }
      onCancel()
    }
    window.addEventListener('keydown', onAbort, true)
    // ⌘V while a reference is edited: the bases on the clipboard go in (§8.8).
    // The paste event rather than the key, since only the event carries the text.
    const onPaste = (event: ClipboardEvent): void => {
      if (this.editing === null || isTypingTarget(event.target)) return
      const text = event.clipboardData?.getData('text/plain') ?? ''
      event.preventDefault()
      this.pasteLetters(text)
    }
    window.addEventListener('paste', onPaste, true)
    this.unsubscribes.push(() => window.removeEventListener('paste', onPaste, true))
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('pointercancel', onCancel)
    canvas.addEventListener('pointerleave', onLeave)
    this.overlays.addEventListener('pointerleave', onOverlayLeave)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('dblclick', onDouble)
    canvas.addEventListener('contextmenu', onMenu)
    this.unsubscribes.push(() => {
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onAbort, true)
      canvas.removeEventListener('pointerleave', onLeave)
      this.overlays.removeEventListener('pointerleave', onOverlayLeave)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('dblclick', onDouble)
      canvas.removeEventListener('contextmenu', onMenu)
    })
  }

  /**
   * Move one track's ceiling by a factor.
   *
   * From whatever it is *resolved to* rather than from what is stored, so the
   * first ⌘-scroll on an auto-scaled track starts from the range on screen
   * instead of jumping to a stored `[0, 1]` nobody chose.
   */
  /**
   * The end of a scaling drag: one store write for the whole gesture.
   *
   * From the range that was resolved when the drag began, which is the one the
   * faded copy has been standing at all along — so the axis a reader let go on
   * is the axis they get. Every track in the lane, because they share it.
   */
  private commitScaling(members: readonly AnnotationEntry[]): void {
    const held = this.scaling
    this.scaling = null
    this.schedule()
    if (held === null || held.factor === 1) return
    for (const member of members) {
      if (!hasAMovableAxis(member.kind)) continue
      const next = nudgedLimits(member.style.limits, this.extentOf(member.id), held.factor)
      if (next !== null) this.props.store.restyle(member.id, { limits: next })
    }
  }

  /** The extent one track's data covers on screen, its group included. */
  private extentOf(id: string): { min: number; max: number } | null {
    const karyo = this.karyo
    if (this.karyotype !== null && karyo !== null) {
      const entry = this.props.store.entries.find((each) => each.id === id)
      if (entry === undefined) return null
      return extentFor(entry, karyo.extents.get(id) ?? null, this.karyotypeGroups(karyo))
    }
    const groups = this.groupRanges()
    for (const lane of this.lanes) {
      const row = lane.profiles.find((profile) => profile.entry.id === id)
      if (row !== undefined) return extentFor(row.entry, row.profile.extent, groups)
    }
    // A barChart has no profile row to take an extent from and is not in any
    // group — its axis starts at the file's own tallest bar, which is what the
    // lane was drawn against before anybody touched it (§8.17). A junction
    // lane's starts at its largest count, for the same reason (§8.23).
    const entry = this.props.store.entries.find((each) => each.id === id)
    return entry === undefined ? null : glyphExtentOfRow(entry, this.layouts.get(id)?.layout)
  }

  private nudgeCeiling(lane: Lane, factor: number): void {
    const groups = this.groupRanges()
    const row = lane.profiles.find((entry) => entry.entry.id === lane.entry.id) ?? lane.profiles[0]
    const target = row?.entry ?? lane.entry
    if (!hasAMovableAxis(target.kind)) return
    // Through the group, as the drag does. Nudging from the lane's *own* peak
    // while its axis is showing the group's is one notch moving the ceiling by
    // a factor of the wrong number — a lane peaking at 5 in a group drawn to
    // 100 jumps to 6.25 instead of 125.
    // A barChart has no profile row, so its own axis stands in for one — the
    // same pair the drag resolves, so a notch and a drag on one lane cannot
    // start from two different numbers.
    const extent =
      row === undefined
        ? glyphExtentOfRow(target, this.layouts.get(target.id)?.layout)
        : extentFor(target, row.profile.extent, groups)
    const next = nudgedLimits(target.style.limits, extent, factor)
    if (next !== null) this.props.store.restyle(target.id, { limits: next })
  }

  /**
   * A click that did not travel: a feature, a sequence name, or nothing.
   *
   * Deferred behind the double-click window, because the second click of "put it
   * back" must not land after the first has zoomed somewhere.
   */
  private clickAt(x: number, y: number): void {
    if (this.clickTimer !== null) clearTimeout(this.clickTimer)
    this.clickTimer = window.setTimeout(() => {
      this.clickTimer = null
      if (y < this.rulerHeight) {
        // The *name*, not the band. A band is as wide as its sequence is on
        // screen, so at whole-genome zoom clicking anywhere in the top sixty
        // pixels would zoom somewhere — including the click that ended a drag
        // a few pixels short of being one. The name is what looks clickable and
        // is the only thing that is.
        const band = this.bandNameAt(x, y) ?? (this.bands.length === 1 ? this.bandAt(x) : null)
        if (band !== null) this.goTo(band.contig)
        return
      }
      // Reads first. A pile fills the lane it is in, so every click inside one
      // would otherwise fall through to "reveal this track" — which is the
      // right answer for the gaps between reads and the wrong one for the reads
      // themselves.
      const read = this.readAtPoint(x, y)
      if (read !== null) {
        this.featureDialog?.close()
        const span = paddedSpan(read.pile.refStart[read.index], read.pile.refEnd[read.index])
        const contig = read.pile.contig
        this.featureDialog = openReadDialog({
          pile: read.pile,
          index: read.index,
          source: read.source,
          onGoTo: () => this.goTo(`${contig}:${Math.max(1, span.start + 1)}-${span.end}`),
          onClose: () => {
            this.featureDialog = null
          },
        })
        return
      }
      const hit = this.featureAtPoint(x, y)
      if (hit === null) {
        // Nothing under the pointer but the lane itself, and a press on a lane
        // is the most direct way a reader has of saying *this track*. It opens
        // that track's settings in the card that holds them — the alternative
        // being to match a name against a list in a column that may be scrolled
        // somewhere else entirely.
        const lane = this.laneAt(y)
        if (lane !== null && !lane.onBorder) revealTrack(lane.lane.entry.id)
        return
      }
      // The card, not the zoom. A gene that has been clicked is already on
      // screen, so "go there" answers a question the reader did not have; what
      // they want is the systematic name, the biotype and the exons, in
      // something that stays open long enough to be read and copied out of.
      // Zooming is still one press away, inside it.
      this.openFeatureCard(hit)
    }, DOUBLE_CLICK_MS)
  }

  /** A feature's card: what a click on it opens, and the lane menu's *About it*. */
  private openFeatureCard(hit: {
    set: FeatureSet
    index: number
    source: string
    kind?: AnnotationKind
  }): void {
    const { set, index, source, kind } = hit
    this.featureDialog?.close()
    this.featureDialog = openFeatureDialog({
      set,
      index,
      source,
      ...(kind === undefined ? {} : { kind }),
      onGoTo: () => this.frameFeature(set, index),
      onClose: () => {
        this.featureDialog = null
      },
    })
  }

  /**
   * Frame a feature — the card's *zoom to it*, and the lane menu's.
   *
   * The same margin a search hit gets, from the same function: finding a gene
   * by name and framing the gene you clicked are two gestures for one
   * intention, and the picture must not shift between them.
   */
  private frameFeature(set: FeatureSet, index: number): void {
    const contig = set.contigs[set.contig[index]]
    const span = paddedSpan(set.start[index], set.end[index])
    this.goTo(`${contig}:${Math.max(1, span.start + 1)}-${span.end}`)
  }

  /**
   * The read under a canvas point, or `null`.
   *
   * {@link featureAtPoint}'s twin, over the bands the last paint recorded. It
   * asks `readAt` — the drawing module's own inverse — rather than reimplementing
   * the row arithmetic here, which is what keeps the click and the rectangle
   * agreeing (§8.4).
   */
  private readAtPoint(
    x: number,
    y: number,
  ): { pile: ReadPile; index: number; source: string; entry: AnnotationEntry } | null {
    for (const lane of this.lanes) {
      const band = this.piled.get(lane.entry.id)
      if (band === undefined) continue
      // Backwards, so a lane drawn over another answers first — the same
      // last-drawn-wins rule `featureAt` follows within one lane.
      for (let i = band.window.piles.length - 1; i >= 0; i--) {
        const pile = band.window.piles[i]
        const placed = band.placed[i]
        if (placed === undefined) continue
        const at = readAt(band.frame, this.trackAxis, pile, placed, READ_ROW, READ_ROW_GAP, x, y)
        if (at !== null) return { pile, index: at, source: lane.entry.label, entry: band.entry }
      }
    }
    return null
  }

  private featureAtPoint(
    x: number,
    y: number,
  ): { set: FeatureSet; index: number; source: string; kind: AnnotationKind } | null {
    for (const lane of this.lanes) {
      const cached = this.layouts.get(lane.entry.id)
      const set = lane.entry.payload?.kind === 'features' ? lane.entry.payload.data : null
      if (cached === undefined || set === null) continue
      const hit = featureAt(cached.frame, cached.layout, x, y)
      // The lane's own label comes back with the hit: the card names the track
      // the feature was read from, and asking the store for it afterwards would
      // mean matching an id against a list this loop is already standing in.
      if (hit !== null) return { set, index: hit.index, source: lane.entry.label, kind: lane.entry.kind }
    }
    return null
  }

  private watchKeys(): void {
    const zoomKeys = this.props.zoomKeys !== false
    const onKey = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (this.karyotype !== null) {
        this.karyotypeKey(event, zoomKeys)
        return
      }
      const step = (this.scale.domain[1] - this.scale.domain[0]) * 0.2
      switch (event.key) {
        case 'ArrowLeft':
          this.scale.panByUnits(-step)
          break
        case 'ArrowRight':
          this.scale.panByUnits(step)
          break
        // Three, which is the factor the `3×` buttons on the bar take: the keys
        // and the buttons are one control asked for two ways, and they used to
        // differ (1.8 against 3) so a reader could not undo a press with a key
        // or a key with a press (§26.6).
        case '+':
        case '=':
          if (!zoomKeys) return
          this.scale.zoomAt(this.scale.pixels / 2, 3)
          break
        case '-':
        case '_':
          if (!zoomKeys) return
          this.scale.zoomAt(this.scale.pixels / 2, 1 / 3)
          break
        case '0':
          this.scale.reset()
          break
        default:
          return
      }
      event.preventDefault()
      // Held arrow keys repeat; one history entry for the whole hold.
      this.nudged()
    }
    this.canvas.addEventListener('keydown', onKey)
    this.unsubscribes.push(() => this.canvas.removeEventListener('keydown', onKey))
  }

  /**
   * The browser's keys over the ideogram, on its camera (§5.11): the arrows
   * move the picture a fifth of the window, `+` and `−` magnify it three times
   * about the middle and back, and `0` is every chromosome whole again.
   */
  private karyotypeKey(event: KeyboardEvent, zoomKeys: boolean): void {
    const frame = this.karyo
    if (frame === null) return
    const step = { x: frame.options.width / 5, y: frame.options.height / 5 }
    switch (event.key) {
      case 'ArrowLeft':
        this.kcam = panBy(frame.layout, step.x, 0)
        break
      case 'ArrowRight':
        this.kcam = panBy(frame.layout, -step.x, 0)
        break
      case 'ArrowUp':
        this.kcam = panBy(frame.layout, 0, step.y)
        break
      case 'ArrowDown':
        this.kcam = panBy(frame.layout, 0, -step.y)
        break
      case '+':
      case '=':
        if (!zoomKeys) return
        this.zoomKaryotype(KARYOTYPE_STEP)
        break
      case '-':
      case '_':
        if (!zoomKeys) return
        this.zoomKaryotype(1 / KARYOTYPE_STEP)
        break
      case '0':
        this.kcam = { ...REST_CAMERA }
        break
      default:
        return
    }
    event.preventDefault()
    this.schedule()
  }

  // -------------------------------------------------------------------------
  // The ideogram (§5.11)
  // -------------------------------------------------------------------------

  /**
   * Draw this browser as an ideogram, or as itself — what the view state says.
   *
   * Only where the switch is offered: the session's own browser, with the dev
   * feature on (§29). A link naming an ideogram while the switch is off opens
   * the browser as it would without one, the key kept and not applied (§29.4).
   * The browser's own window is left where it was, and is where it comes back
   * to when the ideogram is put away.
   */
  applyIdeogram(orientation: KaryotypeOrientation | undefined): void {
    const next = this.ideogramToggle !== null && orientation !== undefined ? orientation : null
    if (next === this.karyotype) return
    this.karyotype = next
    this.karyo = null
    this.kdrag = null
    this.kpan = null
    this.khover = null
    // Every chromosome whole, as the ideogram opens: a camera kept from the
    // last time it was drawn would be over a picture laid out another way.
    this.kcam = { ...REST_CAMERA }
    this.kdrawn = ''
    this.kpointer = null
    // Letters chosen on a sequence lane are the browser's lanes' (§8.8), which
    // the other picture does not draw: held across it, they would take the copy
    // key and Escape from a picture that shows none of them.
    this.residueSelection = null
    this.residueCopy.classList.add('hidden')
    if (next === null) delete this.el.dataset.karyotype
    this.editor.close()
    this.tooltip.classList.add('hidden')
    this.canvas.classList.remove('is-link', 'is-span', 'is-text', 'is-grab', 'grabbing')
    if (next === null) delete this.el.dataset.karyotypeZoom
    this.syncIdeogram()
    this.schedule()
  }

  /** Whether this browser is drawing the ideogram. */
  get ideogramShown(): boolean {
    return this.karyotype !== null
  }

  /**
   * The Tracks card's switch: the ideogram as it opens, standing — or, put
   * away, the picture it replaced (`Session.setIdeogram`).
   */
  private toggleIdeogram(): void {
    this.props.onIdeogramChange?.(this.karyotype === null ? 'vertical' : undefined)
  }

  /** The Tracks card's flip: the chromosomes from standing in a row to lying in a column, and back. */
  private flipIdeogram(): void {
    if (this.karyotype === null) return
    this.props.onIdeogramChange?.(this.karyotype === 'vertical' ? 'horizontal' : 'vertical')
  }

  /** Every control that says which picture is drawn, said again. */
  private syncIdeogram(): void {
    const on = this.karyotype !== null
    if (this.ideogramToggle !== null) setPressed(this.ideogramToggle, on)
    if (this.flipToggle !== null) setPressed(this.flipToggle, this.karyotype === 'horizontal')
    this.tracksEl.classList.toggle('is-ideogram', on)
    this.el.classList.toggle('is-ideogram', on)
    this.syncZoom()
  }

  /**
   * The sequences the ideogram draws, in the axis's order.
   *
   * **The Sequences card's**: the ticked ones — the browser's own axis — and
   * the whole genome where none is ticked, as the browser draws it. No more
   * than the longest {@link KARYOTYPE_MAX} of them; and, on the whole genome
   * only, none under a {@link KARYOTYPE_FLOOR}th of the longest, which is a dot
   * at any size this view draws — a mitochondrion beside a human chromosome, a
   * draft's scaffolds beside its chromosomes. A sequence a reader ticked is
   * drawn, dot or not: it was asked for by name. `floored` says whether any
   * went for being too short, for the line that says what was left out.
   */
  private karyotypeAssembly(): { assembly: Assembly; of: number; floored: boolean } {
    const chosen = this.view
    const whole = chosen.contigs.length >= this.props.assembly.contigs.length
    const longest = chosen.contigs.reduce((most, contig) => Math.max(most, contig.length), 0)
    const drawable = whole
      ? chosen.contigs.filter((contig) => contig.length * KARYOTYPE_FLOOR >= longest)
      : chosen.contigs
    const kept = new Set(
      [...drawable]
        .sort((a, b) => b.length - a.length)
        .slice(0, KARYOTYPE_MAX)
        .map((contig) => contig.name),
    )
    const contigs = drawable.filter((contig) => kept.has(contig.name))
    const floored = drawable.length < chosen.contigs.length
    if (contigs.length === chosen.contigs.length) return { assembly: chosen, of: chosen.contigs.length, floored }
    return {
      assembly: { ...chosen, contigs, total: contigs.reduce((sum, contig) => sum + contig.length, 0) },
      of: chosen.contigs.length,
      floored,
    }
  }

  /**
   * The browser's stack, as the ideogram draws it beside every chromosome.
   *
   * Every slot the browser has, in its order and with its overlay groups, but
   * two kinds: a karyotype, which is the chromosomes themselves rather than a
   * lane beside them, and a pile of reads, which no chromosome drawn whole is
   * ever close enough to show (§8.13).
   */
  private karyotypeSlots(): Array<StackSlot<AnnotationEntry>> {
    return this.stack().filter((slot) => slot.host.kind !== 'ideogram' && slot.host.kind !== 'reads')
  }

  /** Lay the ideogram out, fill it, and paint it. */
  private drawKaryotype(): void {
    const width = Math.max(1, this.stage.clientWidth)
    this.canvasWidth = width
    // None of the browser's own lanes, which are cut along its ruler: every
    // hit test that reads them stands down while the chromosomes are drawn.
    this.lanes = []
    this.nameColumn = 0
    this.placeStackBar(0)
    const ctx = this.canvas.getContext('2d')
    if (ctx === null) return
    // The window, down to the foot of the column: the picture is looked at
    // through it, the wheel magnifying and a drag moving it, rather than the
    // page scrolling a picture taller than the window.
    const room = Math.max(160, Math.floor(this.stageRoom() ?? 600))
    const frame = this.layoutIdeogram(ctx, width, room, this.kcam)
    this.karyo = frame
    // The point in the middle as the picture held it, so a drag that ran into
    // its edge starts back from the edge and not from where the hand went on to.
    if (this.kcam.centre !== null) this.kcam = cameraOf(frame.layout)
    // One chromosome lies whichever way the flip says, as the browser reads
    // one: greyed, with the reason, rather than a switch that does nothing.
    if (this.flipToggle !== null) {
      const alone = frame.shown <= 1
      this.flipToggle.disabled = alone
      this.flipToggle.title = alone ? FLIP_ALONE_HINT : FLIP_HINT
    }
    // Where each chromosome went, on the view itself — a canvas has nothing to
    // query, and a test or a gallery aiming a pointer at chromosome IV has to
    // ask the picture where IV is, as `data-locus` says where the browser is.
    // In the window's pixels, and how far it is magnified beside them.
    const vertical = frame.layout.orientation === 'vertical'
    this.el.dataset.karyotype = JSON.stringify(
      frame.layout.places.map((place) => ({
        contig: place.contig,
        along0: place.along0,
        along1: place.along1,
        vertical,
        body: place.body.acrossFrom + (vertical ? 1 : -1) * (place.body.thickness / 2),
        visible: place.visible,
      })),
    )
    this.el.dataset.karyotypeZoom = String(Math.round(frame.layout.zoom * 1000) / 1000)
    this.canvas.style.width = `${width}px`
    this.canvas.style.height = `${room}px`
    const wantWidth = Math.max(1, Math.round(width * this.dpr))
    const wantHeight = Math.max(1, Math.round(room * this.dpr))
    if (this.canvas.width !== wantWidth) this.canvas.width = wantWidth
    if (this.canvas.height !== wantHeight) this.canvas.height = wantHeight
    // Under a pointer that stayed where it was while the wheel moved the
    // picture: what is under it now, before the frame is painted.
    if (this.kreread) {
      this.kreread = false
      if (this.kdrag === null && this.kpan === null) this.karyotypeHover(frame)
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, width, room)
    this.paintKaryotype(ctx, frame, true)
    this.controls.sync(this.marks, NO_OFFSET)
    this.zoomNote.textContent = this.zoomPhrase()
    this.syncZoom()
  }

  /**
   * The ideogram as a figure: the window as the reader framed it, magnified;
   * at rest the whole picture, past the window where it does not fit in one,
   * laid out again without a camera.
   */
  private karyotypeFigure(): KaryotypeFrame | null {
    const frame = this.karyo
    if (frame === null || frame.layout.zoom > 1) return frame
    const ctx = this.canvas.getContext('2d')
    return ctx === null ? frame : this.layoutIdeogram(ctx, frame.options.width, frame.options.height, null)
  }

  /**
   * Place every chromosome, cut a lane of each slot beside it, and read every
   * lane — through {@link fill}, the browser's own, at the ideogram's
   * resolution: one read for the whole axis, each chromosome's lanes placing it
   * on their own stretch; magnified, a read of each chromosome's stretch in
   * view, and nothing at all for one out of it.
   *
   * Through `camera` on screen — the window's pixels, every lane cut to what is
   * in view — and without one for a figure of the whole picture.
   */
  private layoutIdeogram(
    ctx: CanvasRenderingContext2D,
    width: number,
    room: number,
    camera: KaryotypeCamera | null,
  ): KaryotypeFrame {
    const look = this.props.look?.get() ?? DEFAULT_IDEOGRAM_LOOK
    const { assembly, of, floored } = this.karyotypeAssembly()
    const axis = assemblyAxis(assembly)
    const trackAxis = axisThroughEdit(axis, this.props.edited?.() ?? null) ?? axis
    const sequences: KaryotypeSequence[] = axis.segments.map((segment) => ({
      contig: segment.contig,
      unitStart: segment.unitStart,
      unitEnd: segment.unitEnd,
    }))
    // One chromosome is read along its length, as the browser reads it: lying.
    const orientation: KaryotypeOrientation = sequences.length <= 1 ? 'horizontal' : (this.karyotype ?? 'vertical')
    // Other chromosomes, or the same ones turned, are another picture: the
    // camera's point in it would be somewhere else, and it opens at rest.
    const drawnKey = `${orientation}\n${sequences.map((sequence) => sequence.contig).join('\n')}`
    if (camera !== null && drawnKey !== this.kdrawn) {
      this.kdrawn = drawnKey
      this.kcam = { ...REST_CAMERA }
      camera = this.kcam
    }
    const slots = this.karyotypeSlots()
    const bands = this.karyotypeBands(look)
    const fill = this.karyotypeFill(look, bands)
    const key = this.layoutKey(ctx, slots, width, sequences.length < of, fill.kind === 'track' ? fill.entry : null)
    ctx.save()
    ctx.font = scaleFont(CHROMOSOME_FONT)
    const widest = sequences.reduce((most, sequence) => Math.max(most, ctx.measureText(sequence.contig).width), 0)
    ctx.restore()
    const options: KaryotypeOptions = {
      orientation,
      width,
      height: room,
      top: key.height,
      names: orientation === 'vertical' ? scaleLength(NAMES_ROW) : Math.ceil(Math.min(width / 4, widest + 16)),
      body: look.width,
      gap: look.gap,
      laneGap: KARYOTYPE_LANE_GAP,
      lanes: slots.map((slot) => (betweenOnly(slot) ? 0 : slot.thickness)),
      fit: look.tracks === 'fit',
      length: look.length,
    }
    const layout = layoutKaryotype(sequences, camera === null ? options : { ...options, camera })
    // As many pixels as the chromosomes are long together at rest, so a lane
    // is read at the resolution it is drawn at, as the browser's are — and the
    // same read at every magnification short of a finer one.
    const pixels =
      layout.places.reduce((sum, place) => sum + Math.max(1, place.along1 - place.along0), 0) / layout.zoom
    const whole = { scope: KARYOTYPE_SCOPE, domain: [0, Math.max(1, assembly.total)] as const, pixels }
    // Magnified, each chromosome in view is read for its own stretch at the
    // resolution it is now drawn at — the body's stretch, which holds its
    // lanes' — and drawn from the whole axis's read until that lands.
    const windowed = layout.zoom >= KARYOTYPE_WINDOWED
    const samplingOf = (place: ChromosomePlace): Sampling =>
      windowed
        ? {
            scope: karyotypeScope(place.contig),
            domain: place.body.domain,
            pixels: Math.max(1, place.body.alongTo - place.body.alongFrom),
            fallback: KARYOTYPE_SCOPE,
          }
        : whole
    // A chromosome out of the window is neither read nor drawn.
    const chromosomes = layout.places.filter((place) => place.visible).map((place) => {
      const sampling = samplingOf(place)
      const lanes: Lane[] = slots.map((slot, at) => ({
        entry: slot.host,
        overlaid: slot.overlaid,
        frame: place.lanes[at],
        axis: trackAxis,
        profiles: [],
        residues: [],
        translation: null,
        reads: [],
        pending: null,
      }))
      for (const lane of lanes) this.fill(lane, sampling)
      const bandLayout = bands === null ? null : layoutFeatures(place.body, trackAxis, bands.set, 1, 0, false)
      let body: PixelProfile | FeatureLayout | null = null
      if (fill.kind === 'track') {
        // Read as a lane of the chromosome's own thickness is, by the same fill.
        const probe: Lane = {
          entry: fill.entry,
          overlaid: [],
          frame: place.body,
          axis: trackAxis,
          profiles: [],
          residues: [],
          translation: null,
          reads: [],
          pending: null,
        }
        this.fill(probe, sampling)
        body = probe.profiles[0]?.profile ?? null
      } else if (fill.kind === 'features') {
        body = layoutFeatures(place.body, trackAxis, fill.set, 1, 0, false)
      }
      return { place, lanes, bands: bandLayout, body }
    })
    // One axis per track over every chromosome, and then every profile drawn
    // against it: the extent each lane gathered is its own chromosome's.
    const extents = new Map<string, { min: number; max: number }>()
    const gather = (id: string, extent: { min: number; max: number } | null): void => {
      if (extent === null) return
      const held = extents.get(id)
      extents.set(
        id,
        held === undefined
          ? { ...extent }
          : { min: Math.min(held.min, extent.min), max: Math.max(held.max, extent.max) },
      )
    }
    for (const chromosome of chromosomes) {
      for (const lane of chromosome.lanes) for (const row of lane.profiles) gather(row.entry.id, row.profile.extent)
      if (fill.kind === 'track' && chromosome.body !== null && 'mean' in chromosome.body) {
        gather(fill.entry.id, chromosome.body.extent)
      }
    }
    for (const chromosome of chromosomes) {
      for (const lane of chromosome.lanes) {
        for (const row of lane.profiles) row.profile.extent = extents.get(row.entry.id) ?? null
      }
      if (fill.kind === 'track' && chromosome.body !== null && 'mean' in chromosome.body) {
        chromosome.body.extent = extents.get(fill.entry.id) ?? null
      }
    }
    return {
      assembly,
      axis,
      trackAxis,
      layout,
      sequences,
      options,
      slots,
      chromosomes,
      extents,
      bands,
      fill,
      key,
      shown: sequences.length,
      of,
      floored,
    }
  }

  /**
   * The cytoBand the chromosomes are drawn from (§8.22): the first one open and
   * shown, or — where the card asked for bands by name — the first one open.
   */
  private karyotypeBands(look: IdeogramLook): { entry: AnnotationEntry; set: FeatureSet } | null {
    const ready = this.props.store.entries.filter(
      (entry) => entry.kind === 'ideogram' && entry.status === 'ready' && entry.payload?.kind === 'features',
    )
    const named = ready.find((entry) => entry.id === look.colourBy)
    const entry = named ?? ready.find((entry) => entry.visible) ?? (look.colourBy === 'bands' ? ready[0] : undefined)
    return entry?.payload?.kind === 'features' ? { entry, set: entry.payload.data } : null
  }

  /**
   * What fills the chromosomes, from the card's *colour by*: the bands where a
   * cytoBand is open and nothing else was asked for, one colour where none is,
   * or a track or a feature set by name — a row that has gone falls back to the
   * first of those, as a stored colour-by whose column has gone does (§8.16).
   */
  private karyotypeFill(
    look: IdeogramLook,
    bands: { entry: AnnotationEntry; set: FeatureSet } | null,
  ): KaryotypeFrame['fill'] {
    if (look.colourBy === 'one') return { kind: 'plain' }
    const chosen = this.props.store.entries.find((entry) => entry.id === look.colourBy && entry.status === 'ready')
    if (chosen !== undefined && chosen.kind !== 'ideogram') {
      if (drawnFromSamples(chosen.kind)) return { kind: 'track', entry: chosen }
      if (chosen.payload?.kind === 'features') return { kind: 'features', entry: chosen, set: chosen.payload.data }
    }
    return { kind: bands === null ? 'plain' : 'bands' }
  }

  /**
   * The key over the chromosomes: a line for each slot of the stack, in its
   * order — the slot nearest the chromosome first — written by the lane label
   * the browser writes beside a lane, so the name and the range in it are the
   * browser's and are typed into the same way (§5.8), and the chip in front of
   * each opens the same colour picker. Left to right, onto a second row where
   * the first is full.
   *
   * Where a track fills the chromosomes, the top-right corner is kept for its
   * colour scale — the map's own key (`drawKey`), its title the track's name
   * and its ramp the colours the chromosomes are drawn in — so a figure says
   * what a colour on a chromosome means, as one of a map does.
   */
  private layoutKey(
    ctx: CanvasRenderingContext2D,
    slots: Array<StackSlot<AnnotationEntry>>,
    width: number,
    capped: boolean,
    colouring: AnnotationEntry | null,
  ): KaryotypeFrame['key'] {
    const style = browserLabelStyle()
    const row = scaleLength(KEY_ROW)
    const items: KaryotypeFrame['key']['items'] = []
    let x = KARYOTYPE_PAD
    let y = scaleLength(4)
    // At the text size the key is written at, as the lane labels beside it are.
    const zoom = getTextScale()
    const measured =
      colouring === null
        ? null
        : measureKey(
            ctx,
            { title: laneLabelOf(colouring), loLabel: SCALE_PLACEHOLDER, hiLabel: SCALE_PLACEHOLDER },
            SCALE_FONT,
          )
    const scaleBox = measured === null ? null : { width: measured.width * zoom, height: measured.height * zoom }
    const right = width - KARYOTYPE_PAD - (scaleBox === null ? 0 : scaleBox.width + scaleLength(KEY_GAP))
    ctx.save()
    ctx.font = style.rangeFont
    // Room for a range, before it is known: the widest a pair of limits is
    // written at in a lane.
    const range = ctx.measureText('−00.00 – 0000.0').width + style.autoSlot
    for (const slot of slots) {
      const members = [slot.host, ...slot.overlaid]
      ctx.font = style.nameFont
      const names = members.reduce(
        (sum, entry) => sum + style.swatch + 6 + ctx.measureText(laneLabelOf(entry)).width + 8,
        0,
      )
      const along = Math.ceil(Math.max(names, drawnFromSamples(slot.host.kind) ? range : 0) + 2 * style.inset + 6)
      if (x > KARYOTYPE_PAD && x + along > right) {
        x = KARYOTYPE_PAD
        y += row
      }
      items.push({
        slot,
        frame: {
          orientation: 'bottom',
          toPixel: (unit) => unit,
          toUnit: (pixel) => pixel,
          domain: [x, x + along],
          alongFrom: x,
          alongTo: x + along,
          acrossFrom: y,
          thickness: row,
        },
      })
      x += along + scaleLength(KEY_GAP)
    }
    ctx.restore()
    // A line for the note on what is not drawn, where the key has one.
    const lines = Math.max(items.length === 0 ? 0 : y + row, scaleBox === null ? 0 : scaleLength(4) + scaleBox.height)
    return {
      items,
      scale: scaleBox === null ? null : { right: width - KARYOTYPE_PAD, top: scaleLength(4) },
      height: Math.max(scaleLength(6), lines) + (capped ? scaleLength(14) : 0),
    }
  }

  /** One pair of limits per group, over every chromosome's lanes. */
  private karyotypeGroups(frame: KaryotypeFrame): Map<string, { min: number; max: number }> {
    return resolveGroupExtents(
      frame.slots
        .flatMap((slot) => [slot.host, ...slot.overlaid])
        .map((entry) => ({ group: entry.style.group, extent: frame.extents.get(entry.id) ?? null })),
      (group) => this.props.groups.scalingOf(group),
    )
  }

  /**
   * Everything the ideogram puts on the canvas, from a layout {@link
   * layoutIdeogram} made: the key, the names, every chromosome and the lanes
   * beside it, the curves between two, the reader's marks, and — on screen
   * only (`chrome`) — the hand's hairline, another surface's, and a stretch
   * being dragged out.
   *
   * Through a camera the key stays where it is, the names are held at the
   * window's edge under it, and the chromosomes move under both, cut to the
   * window past them.
   */
  private paintKaryotype(ctx: CanvasRenderingContext2D, frame: KaryotypeFrame, chrome: boolean): void {
    const palette = readCanvasPalette(this.canvas)
    const look = this.props.look?.get() ?? DEFAULT_IDEOGRAM_LOOK
    const { layout } = frame
    this.layouts.clear()
    this.piled.clear()
    this.rangeHits = []
    this.nameHits = []
    this.marks = []
    this.gripRows.clear()
    const groups = this.karyotypeGroups(frame)
    if (this.text) this.paintKey(ctx, frame, groups, palette)

    // What fills a chromosome, resolved once for all of them.
    const fill = frame.fill
    const trackPaint =
      fill.kind === 'track'
        ? (() => {
            const style = fill.entry.style
            const limits = resolveLimits(
              style.limits,
              extentFor(fill.entry, frame.extents.get(fill.entry.id) ?? null, groups),
              scaleOf(style),
              unitOf(style),
            )
            return {
              colour: style.colour,
              mode: 'heatmap' as const,
              colormap: colormapOf(style, limits),
              // In the colours its lane is drawn in: a heatmap lane's colormap,
              // and any other lane's colour from white — a stain, read as a
              // band's is, where a dark colormap's low end would draw most of a
              // chromosome nearly black.
              ...(style.mode === 'heatmap'
                ? {}
                : { ramp: (t: number) => rampCss(TRACK_TINT_RAMP, t, style.colour) }),
              limits,
              guideColour: palette.labelColor,
              haloColour: palette.labelHaloColor,
              font: scaleFont(LANE_FONT),
              opacity: 1,
              fills: true,
              outline: false,
              baseline: false,
              flip: style.flip,
            }
          })()
        : null
    if (this.text && fill.kind === 'track' && trackPaint !== null && frame.key.scale !== null) {
      this.paintColourScale(ctx, frame.key.scale, fill.entry, trackPaint, palette)
    }
    const inks =
      fill.kind === 'features'
        ? (() => {
            const features = featuresOf(fill.entry.style, fill.entry.kind)
            return featureColouring(fill.set, fill.entry.kind, features.colourBy, fill.entry.style.colour, features.nameColours)
          })()
        : null
    // As thick as the chromosomes are drawn, which the camera thickens.
    const thickness = layout.places[0]?.body.thickness ?? look.width
    const bandPaint = {
      colour: look.colour,
      guideColour: palette.labelColor,
      haloColour: palette.labelHaloColor,
      font: scaleFont(LANE_FONT),
      opacity: 1,
      // A band's name inside it only where the chromosome is drawn wide enough
      // to hold a line of it: at the twelve pixels it opens at, a name turned
      // along a standing chromosome is a smear over the stains it names.
      labels: this.text && thickness >= scaleLength(BAND_NAMES_WIDTH),
      outline: true,
    }

    ctx.save()
    // Through a camera, the key stays put and everything else is cut to the
    // window under it: the names, held at its edge…
    const view = layout.view
    if (view !== null) {
      const { top, width, height } = frame.options
      ctx.beginPath()
      ctx.rect(0, top, width, Math.max(0, height - top))
      ctx.clip()
    }
    drawChromosomeNames(
      ctx,
      layout,
      scaleFont(CHROMOSOME_FONT),
      palette.labelColor,
      chrome ? (this.khover?.place.contig ?? this.kdrag?.place.contig ?? this.kpan?.place?.contig ?? null) : null,
      CROSSHAIR_COLOR,
    )
    // …and the chromosomes, moving under them, to the window past them.
    if (view !== null) {
      ctx.beginPath()
      ctx.rect(view.x, view.y, view.width, view.height)
      ctx.clip()
    }
    // The pairs between two chromosomes first, under every body and lane they
    // cross: a curve is the faintest thing on the page, and drawn last it
    // greys the tracks it passes over.
    for (const slot of frame.slots) {
      for (const member of [slot.host, ...slot.overlaid]) {
        if (member.payload?.kind !== 'pairs') continue
        drawTransArcs(ctx, layout, frame.trackAxis, member.payload.data, {
          colour: member.style.colour,
          opacity: member.style.opacity,
        })
      }
    }
    for (const chromosome of frame.chromosomes) {
      const bands =
        frame.bands === null || chromosome.bands === null
          ? null
          : { set: frame.bands.set, layout: chromosome.bands, paint: bandPaint }
      const body = chromosome.body
      const paint: ChromosomePaint = {
        fill:
          fill.kind === 'track' && trackPaint !== null && body !== null && 'mean' in body
            ? { kind: 'track', profile: body, paint: trackPaint }
            : fill.kind === 'features' && body !== null && 'placements' in body
              ? {
                  kind: 'features',
                  set: fill.set,
                  layout: body,
                  colour: fill.entry.style.colour,
                  ...(inks?.colourOf === undefined ? {} : { colourOf: inks.colourOf }),
                }
              : { kind: fill.kind === 'bands' ? 'bands' : 'plain' },
        bands,
        colour: look.colour,
        paper: palette.bandColor,
        ink: palette.labelColor,
        opacity: 1,
      }
      drawChromosome(ctx, chromosome.place, paint)
      // The browser's own lane painter, on the chromosome's frames: the name
      // and range are the key's, so each lane is drawn bare.
      for (const lane of chromosome.lanes) this.paintLane(ctx, lane, groups, palette, true, chromosome.place.contig)
    }
    this.paintKaryotypeMarks(ctx, frame)
    if (chrome) this.paintKaryotypeChrome(ctx, frame, palette)
    ctx.restore()
  }

  /** What the ideogram shows on screen only: the hand's hairline, another surface's, and a stretch being dragged out. */
  private paintKaryotypeChrome(
    ctx: CanvasRenderingContext2D,
    frame: KaryotypeFrame,
    palette: ReturnType<typeof readCanvasPalette>,
  ): void {
    const { layout } = frame
    if (this.crosshair && this.khover !== null && this.kdrag === null && this.kpan?.moved !== true) {
      drawRuleAcross(ctx, layout, this.khover.place, this.khover.along, CROSSHAIR_COLOR, this.dpr)
    }
    // Another surface's pointer — a bead, a cell of a map — on its chromosome,
    // the same rule as the hand's.
    if (this.crosshair) {
      for (const echo of this.echo) {
        const unit = frame.trackAxis.locusToUnit(echo.contig, echo.bp)
        const place = layout.places.find((each) => each.contig === echo.contig)
        if (unit === null || place === undefined) continue
        drawRuleAcross(ctx, layout, place, place.body.toPixel(unit), CROSSHAIR_COLOR, this.dpr)
      }
    }
    const drag = this.kdrag
    if (drag !== null && drag.moved) {
      const at = (along: number): string => {
        const locus = frame.axis.unitToLocus(drag.place.body.toUnit(along))
        return locus === null ? '' : formatPosition(locus.contig, Math.round(locus.bp))
      }
      drawKaryotypeSelection(ctx, layout, {
        place: drag.place,
        anchor: drag.from,
        moving: drag.to,
        start: at(drag.from),
        end: at(drag.to),
        span: fmt.bp(Math.abs(drag.to - drag.from) / layout.perUnit),
        colour: CROSSHAIR_COLOR,
        halo: palette.labelHaloColor,
        font: scaleFont(SELECTION_FONT),
        chipHeight: scaleLength(SELECTION_CHIP),
        chipPad: scaleLength(SELECTION_PAD),
        dpr: this.dpr,
      })
    }
    // Where the window is over a picture larger than it, as a scrollbar would
    // say: there is more of it, and a drag or a sideways scroll goes there.
    drawWindowPlace(ctx, layout, frame.options, palette.labelColor)
  }

  /**
   * The colour scale of a track the chromosomes are filled by, in the key's
   * top-right corner: the map's key (`drawKey`) at the pictures' text size,
   * the track's name over its limits — written as its lane writes them — and
   * between them the ramp the chromosomes are drawn on, turned where the track
   * is flipped.
   */
  private paintColourScale(
    ctx: CanvasRenderingContext2D,
    at: { right: number; top: number },
    entry: AnnotationEntry,
    paint: { ramp?: (t: number) => string; colormap: string; limits: { min: number; max: number } },
    palette: ReturnType<typeof readCanvasPalette>,
  ): void {
    const { limits } = paint
    const write = (value: number): string => formatScaledLimit(value, scaleOf(entry.style), unitOf(entry.style))
    const ramp = paint.ramp ?? ((t: number) => colormapCss(paint.colormap, t))
    const colour = (u: number): string => ramp(entry.style.flip ? 1 - u : u)
    const zoom = getTextScale()
    ctx.save()
    // Moved and scaled in one multiply: the PDF page (`ui/vector.ts`) takes a
    // `transform` and has no `scale`.
    ctx.transform(zoom, 0, 0, zoom, at.right, at.top)
    drawKey(
      ctx,
      0,
      0,
      {
        title: laneLabelOf(entry),
        lo: limits.min,
        hi: limits.max,
        loLabel: write(limits.min),
        hiLabel: write(limits.max),
        loColor: colour(0),
        hiColor: colour(1),
        ramp: Array.from({ length: KEY_METRICS.ramp }, (_, i) => colour(i / (KEY_METRICS.ramp - 1))),
      },
      // No box: on paper beside the chromosomes rather than over a picture,
      // the scale is a title, a ramp and its two numbers, as the lane labels
      // left of it are words with no frame round them.
      {
        font: SCALE_FONT,
        textColor: palette.labelColor,
        background: FIGURE_BACKGROUND,
        borderColor: palette.labelColor,
        box: false,
      },
    )
    ctx.restore()
  }

  /**
   * The key's lines, each written by the browser's lane label against a strip
   * of its own, and made pointable as a lane's is ({@link keepLabel}).
   */
  private paintKey(
    ctx: CanvasRenderingContext2D,
    frame: KaryotypeFrame,
    groups: Map<string, { min: number; max: number }>,
    palette: ReturnType<typeof readCanvasPalette>,
  ): void {
    for (const { slot, frame: strip } of frame.key.items) {
      const entries = [slot.host, ...slot.overlaid]
      const first = slot.host
      const extent = extentFor(first, frame.extents.get(first.id) ?? null, groups)
      const detail: LaneLabelSpec['detail'] =
        drawnFromSamples(first.kind) && extent !== null
          ? {
              kind: 'limits',
              ...resolveLimits(first.style.limits, extent, scaleOf(first.style), unitOf(first.style)),
              scale: scaleOf(first.style),
              ...(unitOf(first.style) === undefined ? {} : { unit: unitOf(first.style) }),
            }
          : null
      const boxes = drawLaneLabel(ctx, strip, {
        names: entries.map((entry) => ({
          id: entry.id,
          text: laneLabelOf(entry),
          colour: entry.style.colour,
          ...(madeOf(entry) === undefined ? {} : { made: madeOf(entry) }),
        })),
        detail,
        labelAt: 'near',
        column: null,
        style: browserLabelStyle(),
        palette: { text: palette.labelColor, halo: palette.labelHaloColor },
      })
      this.keepLabel(entries, boxes)
    }
    if (frame.shown < frame.of) {
      ctx.save()
      ctx.font = scaleFont(LANE_FONT)
      ctx.fillStyle = palette.labelColor
      ctx.textBaseline = 'alphabetic'
      ctx.fillText(
        `${fmt.int(frame.shown)} of ${fmt.int(frame.of)} sequences — the longest` +
          (frame.floored ? ', and none too short to draw' : ''),
        KARYOTYPE_PAD,
        frame.key.height - scaleLength(4),
      )
      ctx.restore()
    }
  }

  /**
   * The reader's marks on the chromosomes (§8.1), in the browser's own three
   * shapes: a line is a rule across its chromosome and the lanes beside it, a
   * box a wash over its stretch of them, and an arrowhead's two ends each a
   * triangle in the strip on the chromosome's far side, pointing into it — the
   * anchor that hangs from the browser's ruler, turned to point at a
   * chromosome.
   */
  private paintKaryotypeMarks(ctx: CanvasRenderingContext2D, frame: KaryotypeFrame): void {
    const layout = frame.layout
    for (const mark of this.karyotypeMarks(frame)) {
      if (mark.kind === 'line') drawRuleAcross(ctx, layout, mark.place, mark.from, mark.colour, this.dpr, 1)
      else if (mark.kind === 'band') drawWashAcross(ctx, layout, mark.place, mark.from, mark.to, mark.colour, MARK_WASH)
      else drawBodyAnchor(ctx, mark.place.body, mark.from, mark.colour)
    }
  }

  /**
   * The shown marks, each on the chromosome it names and in pixels along it —
   * washes first, so a rule or a triangle at the same place is drawn over its
   * own shading, as {@link manualMarks} orders them for the browser.
   */
  private karyotypeMarks(frame: KaryotypeFrame): KaryotypeMark[] {
    const store = this.props.manual
    if (store === undefined) return []
    const byContig = new Map(frame.layout.places.map((place) => [place.contig, place]))
    const along = (contig: string, bp: number): { place: ChromosomePlace; at: number } | null => {
      const place = byContig.get(contig)
      const unit = frame.trackAxis.locusToUnit(contig, bp)
      return place === undefined || unit === null ? null : { place, at: place.body.toPixel(unit) }
    }
    const out: KaryotypeMark[] = []
    for (const rect of store.rects) {
      for (const span of rectSpans(rect)) {
        const from = along(span.contig, span.from)
        const to = along(span.contig, span.to)
        if (from === null || to === null) continue
        out.push({ id: rect.id, kind: 'band', colour: rect.colour, place: from.place, from: from.at, to: to.at })
      }
    }
    for (const line of store.lines) {
      const at = along(line.at.contig, line.at.bp)
      if (at !== null) out.push({ id: line.id, kind: 'line', colour: line.colour, place: at.place, from: at.at, to: at.at })
    }
    for (const mark of store.arrowheads) {
      const ends = mark.a.contig === mark.b.contig && mark.a.bp === mark.b.bp ? [mark.a] : [mark.a, mark.b]
      for (const end of ends) {
        const at = along(end.contig, end.bp)
        if (at !== null) out.push({ id: mark.id, kind: 'anchor', colour: mark.colour, place: at.place, from: at.at, to: at.at })
      }
    }
    return out
  }

  /** The drawn marks within reach of a point on a chromosome, nearest first — its menu's (§8.1). */
  private karyotypeMarksAt(place: ChromosomePlace, along: number): ManualMark[] {
    const store = this.props.manual
    const frame = this.karyo
    if (store === undefined || frame === null) return []
    const nearest = new Map<string, { distance: number; width: number }>()
    for (const mark of this.karyotypeMarks(frame)) {
      if (mark.place.contig !== place.contig) continue
      const low = Math.min(mark.from, mark.to)
      const high = Math.max(mark.from, mark.to)
      const edge = Math.min(Math.abs(along - low), Math.abs(along - high))
      const distance = mark.kind === 'band' && along >= low && along <= high ? Math.min(edge, MARK_REACH * 0.9) : edge
      if (distance > MARK_REACH) continue
      const held = nearest.get(mark.id)
      if (held === undefined || distance < held.distance) nearest.set(mark.id, { distance, width: high - low })
    }
    const order = [...nearest.entries()].sort((one, two) => one[1].distance - two[1].distance || one[1].width - two[1].width)
    const shown = new Map(store.shown.map((mark) => [mark.id, mark]))
    return order.flatMap(([id]) => shown.get(id) ?? [])
  }

  /** The summary line over the ideogram: how much of the genome it draws. */
  private karyotypePhrase(): string {
    const frame = this.karyo
    const shown = frame?.shown ?? this.props.assembly.contigs.length
    const all = this.props.assembly.contigs.length
    const counted = shown === all ? `${fmt.int(all)} sequences` : `${fmt.int(shown)} of ${fmt.int(all)} sequences`
    const perPixel = frame === null || !(frame.layout.perUnit > 0) ? null : 1 / frame.layout.perUnit
    const total = frame?.assembly.total ?? this.props.assembly.total
    const fill = frame?.fill
    const by = fill?.kind === 'track' || fill?.kind === 'features' ? ` · coloured by ${laneLabelOf(fill.entry)}` : ''
    // How far the wheel has magnified it, once it has: the per-pixel figure
    // alone does not say the picture is no longer every chromosome whole.
    const zoom = frame?.layout.zoom ?? 1
    const magnified = zoom > 1 ? ` · magnified ${fmt.num(zoom < 10 ? Math.round(zoom * 10) / 10 : Math.round(zoom))}×` : ''
    return `ideogram · ${counted} · ${fmt.bp(total)}${perPixel === null ? '' : ` · ${fmt.bp(perPixel)} per pixel`}${magnified}${by}`
  }

  /**
   * Where on a chromosome a canvas point is, and the base pair there — `null`
   * off every chromosome, and off the end of a short one, which is paper.
   */
  private karyotypeAt(
    x: number,
    y: number,
  ): { place: ChromosomePlace; along: number; contig: string; bp: number } | null {
    const frame = this.karyo
    if (frame === null) return null
    const place = placeAt(frame.layout, x, y)
    if (place === null) return null
    const along = alongOf(frame.layout, x, y)
    // Not under the names, where a chromosome moved past them is hidden.
    if (!onSequence(place, along) || this.inNames(frame.layout, place, x, y)) return null
    const locus = frame.trackAxis.unitToLocus(place.body.toUnit(along))
    return locus === null ? null : { place, along, contig: locus.contig, bp: locus.bp }
  }

  /**
   * Whether a point in a chromosome's column is on its name: before where the
   * chromosome starts — where the window starts showing chromosomes, through
   * a camera, the names being held at its edge.
   */
  private inNames(layout: KaryotypeLayout, place: ChromosomePlace, x: number, y: number): boolean {
    const vertical = layout.orientation === 'vertical'
    const start = layout.view === null ? place.along0 : vertical ? layout.view.y : layout.view.x
    return alongOf(layout, x, y) < start
  }

  /**
   * A press over the ideogram. On a chromosome at rest — or magnified, with
   * Shift or Option held, as a stretch is chosen in the browser, or while a
   * mark is being placed — the start of a click or of a drag along it.
   * Anywhere else the picture can be moved — magnified, everywhere; at rest,
   * on the paper of a picture larger than the window — the start of a move,
   * which on a chromosome is a click when it never travels.
   */
  private karyotypeDown(event: PointerEvent, x: number, y: number): void {
    const frame = this.karyo
    if (frame === null) return
    const { layout } = frame
    const column = placeAt(layout, x, y)
    // The paper past a short chromosome's end is nobody's: its column is the
    // chromosome, its name and its lanes, not the room the longest one needs.
    const place = column !== null && alongOf(layout, x, y) <= column.along1 + 2 ? column : null
    const choosing = layout.zoom <= 1 || event.shiftKey || event.altKey || this.picking !== null
    if (place !== null && choosing) {
      this.canvas.setPointerCapture(event.pointerId)
      this.canvas.focus({ preventScroll: true })
      this.tooltip.classList.add('hidden')
      const along = Math.max(place.along0, Math.min(place.along1, alongOf(layout, x, y)))
      this.kdrag = { place, from: along, to: along, x0: x, y0: y, moved: false }
      return
    }
    // The paper moves the picture, under the key: the key itself does not move.
    if (place === null && (y < frame.options.top || !this.karyotypeMovable(frame))) return
    this.canvas.setPointerCapture(event.pointerId)
    this.canvas.focus({ preventScroll: true })
    this.kpan = { x0: x, y0: y, from: layout, place, moved: false }
  }

  /** Whether the ideogram can be moved under the window: magnified, or larger than it at rest. */
  private karyotypeMovable(frame: KaryotypeFrame): boolean {
    const { layout, options } = frame
    return layout.zoom > 1 || layout.width > options.width + 0.5 || layout.height > options.height + 0.5
  }

  /**
   * The pointer over the ideogram: a stretch being dragged out along the
   * chromosome the press began on — held to its two ends, whichever chromosome
   * the hand has wandered over — or, with nothing pressed, the readout and the
   * hairline.
   */
  private karyotypeMove(event: PointerEvent, x: number, y: number): void {
    const frame = this.karyo
    if (frame === null) return
    const { layout } = frame
    const pan = this.kpan
    if (pan !== null) {
      if (!pan.moved && Math.abs(x - pan.x0) + Math.abs(y - pan.y0) < DRAG_SLACK) return
      if (!pan.moved) {
        pan.moved = true
        this.khover = null
        this.tooltip.classList.add('hidden')
        this.canvas.classList.remove('is-grab', 'is-span', 'is-link', 'is-text')
        this.canvas.classList.add('grabbing')
      }
      // The picture follows the hand from where it was when the press began.
      this.kcam = panBy(pan.from, x - pan.x0, y - pan.y0)
      this.schedule()
      return
    }
    const drag = this.kdrag
    if (drag !== null) {
      const along = Math.max(drag.place.along0, Math.min(drag.place.along1, alongOf(layout, x, y)))
      if (!drag.moved && Math.abs(x - drag.x0) + Math.abs(y - drag.y0) < DRAG_SLACK) return
      drag.moved = true
      drag.to = along
      this.schedule()
      return
    }
    this.kpointer = { x, y, clientX: event.clientX, clientY: event.clientY, choosing: event.shiftKey || event.altKey }
    this.karyotypeHover(frame)
    this.schedule()
  }

  /**
   * The pointer resting over the ideogram — where it last moved to, which a
   * magnification or a scroll moves the picture under — read again: the
   * hairline, the card and the readout, and what a press there would do.
   */
  private karyotypeHover(frame: KaryotypeFrame): void {
    const pointer = this.kpointer
    if (pointer === null) return
    const { layout } = frame
    const { x, y } = pointer
    const hit = this.karyotypeAt(x, y)
    this.khover = hit === null ? null : { place: hit.place, along: hit.along }
    const named = this.nameAt(x, y) !== null || this.rangeAt(x, y) !== null
    // A chromosome is a link to itself and a stretch to drag out, as the
    // browser's ruler is: the I-beam over it, the pointing hand over its name.
    // Magnified, a drag moves the picture, and the open hand says so — over
    // the chromosomes too, unless Shift or Option says the drag is a stretch.
    const column = placeAt(layout, x, y)
    const onName = hit === null && !named && column !== null && this.inNames(layout, column, x, y)
    const choosing = layout.zoom <= 1 || pointer.choosing
    const below = y >= frame.options.top
    this.canvas.classList.toggle('is-text', named)
    this.canvas.classList.toggle('is-span', hit !== null && !named && choosing)
    this.canvas.classList.toggle('is-link', onName)
    this.canvas.classList.toggle(
      'is-grab',
      below && !named && !onName && (hit === null || !choosing) && this.karyotypeMovable(frame),
    )
    this.describeKaryotype(hit, x, y, pointer.clientX, pointer.clientY)
    if (hit === null) {
      if (this.published) setHoverPlace(null)
      this.published = false
    } else {
      this.published = true
      setHoverPlace({ loci: [{ contig: hit.contig, bp: hit.bp }], source: this.props.hoverSource ?? 'browser' })
    }
  }

  /**
   * A release over the ideogram: a press that did not travel opens its
   * chromosome whole, a drag opens the stretch it chose — each in the browser's
   * own picture, one sequence along one axis (§5.11). While a mark is being
   * placed (§8.1), the press is the place and the drag the box, as they are in
   * the browser.
   */
  private karyotypeUp(event: PointerEvent): void {
    const drag = this.kdrag
    const pan = this.kpan
    const frame = this.karyo
    this.kdrag = null
    this.kpan = null
    this.canvas.classList.remove('grabbing')
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId)
    // A move that never travelled, begun on a chromosome, is a click on it.
    if (pan !== null) {
      if (!pan.moved && pan.place !== null) this.openChromosome(pan.place.contig)
      else this.schedule()
      return
    }
    if (drag === null || frame === null) return
    const toUnit = (along: number): number => drag.place.body.toUnit(along)
    if (!drag.moved) {
      if (this.picking !== null) {
        const locus = frame.trackAxis.unitToLocus(toUnit(drag.from))
        const handler = this.picking.point
        if (locus !== null && handler !== undefined) {
          const at = { contig: locus.contig, bp: Math.round(locus.bp) }
          handler({ rows: at, cols: at, oneAxis: true })
        }
        this.schedule()
        return
      }
      this.openChromosome(drag.place.contig)
      return
    }
    const from = toUnit(Math.min(drag.from, drag.to))
    const to = toUnit(Math.max(drag.from, drag.to))
    if (!(to - from > 1)) {
      this.schedule()
      return
    }
    if (this.picking?.box !== undefined) {
      this.pickSpan(from, to, toUnit(drag.from), frame.axis)
      this.schedule()
      return
    }
    const range = unitsToRange(frame.assembly, [from, to])
    if (range === null) {
      this.schedule()
      return
    }
    this.copyBand(from, to, frame.axis)
    this.props.onIdeogramChange?.(undefined, formatLocus(range))
  }

  /** Put the ideogram away for one chromosome, whole, in the browser's own picture (§5.11). */
  private openChromosome(contig: string): void {
    const whole = this.genome().contigs.find((each) => each.name === contig)
    if (whole === undefined) return
    this.props.onIdeogramChange?.(undefined, formatLocus({ contig: whole.name, start: 0, end: whole.length }))
  }

  /**
   * The wheel over the ideogram (§5.11). Up and down magnify it about the
   * pointer — the chromosome under it longer and wider, its neighbours leaving
   * the window on either side — and down again to every chromosome whole.
   * Sideways, or with Shift, it moves the chromosomes left and right.
   */
  private karyotypeWheel(event: WheelEvent, x: number, y: number): void {
    const frame = this.karyo
    if (frame === null) return
    event.preventDefault()
    const lines = event.deltaMode === 1
    const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY)
    if (sideways || event.shiftKey) {
      // A line is a line of text's height, which is what the page would scroll.
      const delta = (sideways ? event.deltaX : event.deltaY) * (lines ? 16 : 1)
      this.kcam = panBy(frame.layout, -delta, 0)
      this.kreread = true
      this.schedule()
      return
    }
    // Exponential in the delta, so a trackpad's many small events and a
    // wheel's few large ones compose to the same total, as in the browser.
    this.zoomKaryotype(Math.exp(-event.deltaY * (lines ? KARYOTYPE_WHEEL_LINE : KARYOTYPE_WHEEL)), x, y)
  }

  /** Magnify the ideogram by a factor about a point of the window — its middle, from a button or a key. */
  private zoomKaryotype(factor: number, x?: number, y?: number): void {
    const frame = this.karyo
    if (frame === null) return
    const middle = middleOf(frame.layout)
    this.kcam = zoomAbout(frame.layout, x ?? middle.x, y ?? middle.y, frame.layout.zoom * factor, (zoom) =>
      layoutKaryotype(frame.sequences, { ...frame.options, camera: { zoom, centre: null } }),
    )
    this.kreread = true
    this.schedule()
  }

  /**
   * The ideogram as it opens — every chromosome whole in the window — from
   * wherever the camera was: `W` and `0`, as the browser's whole genome is.
   */
  fitIdeogram(): void {
    if (this.karyotype === null) return
    this.kcam = { ...REST_CAMERA }
    this.schedule()
  }

  /**
   * A right click over the ideogram: the lane under the pointer's own menu,
   * and the marks within reach of it — the browser's two, on a chromosome.
   */
  private karyotypeMenu(event: MouseEvent, x: number, y: number): void {
    const frame = this.karyo
    if (frame === null) return
    const place = placeAt(frame.layout, x, y)
    if (place === null) return
    const along = alongOf(frame.layout, x, y)
    const marks = marksMenu(this.props.manual, this.karyotypeMarksAt(place, along))
    const index = laneIndexAt(frame.layout, place, x, y)
    const chromosome = frame.chromosomes.find((each) => each.place === place)
    const lane = index === null || index < 0 ? undefined : chromosome?.lanes[index]
    if (lane === undefined) {
      if (marks.length === 0) return
      event.preventDefault()
      openMenu(event.clientX, event.clientY, marks)
      return
    }
    event.preventDefault()
    openLaneMenu(
      event.clientX,
      event.clientY,
      lane.entry,
      this.props.store,
      null,
      undefined,
      null,
      () => copyPicture('track', this.laneImageOf(lane)),
      marks,
    )
  }

  /**
   * The readout over the ideogram: where the hand is, to the precision the
   * picture resolves, with the band there where a cytoBand is open — and then
   * every lane beside that chromosome at that base pair, the browser's rows,
   * the lane under the pointer set in its name's weight.
   */
  private describeKaryotype(
    hit: { place: ChromosomePlace; along: number; contig: string; bp: number } | null,
    x: number,
    y: number,
    clientX: number,
    clientY: number,
  ): void {
    const frame = this.karyo
    if (hit === null || frame === null) {
      this.tooltip.classList.add('hidden')
      setReadout('')
      return
    }
    const where = positionLabel(hit.contig, hit.bp, 1 / frame.layout.perUnit)
    const band = this.bandAtLocus(frame, hit.contig, hit.bp)
    const head = band === null ? where : `${where} · ${band}`
    const chromosome = frame.chromosomes.find((each) => each.place === hit.place)
    const index = laneIndexAt(frame.layout, hit.place, x, y)
    const inside = index === null || index < 0 ? undefined : chromosome?.lanes[index]
    const rows: HTMLElement[] = []
    const parts: string[] = []
    for (const lane of chromosome?.lanes ?? []) {
      for (const { entry, profile, modCode } of lane.profiles) {
        const slot = Math.round(hit.along) - profile.from
        const value = slot >= 0 && slot < profile.mean.length ? profile.mean[slot] : Number.NaN
        const text = Number.isNaN(value) ? '—' : fmt.num(value)
        const here = inside !== undefined && (inside.entry.id === entry.id || inside.overlaid.some((member) => member.id === entry.id))
        rows.push(
          el(
            'div',
            { class: `cell-tip-row${here ? ' is-here' : ''}` },
            el('span', { class: 'cell-tip-chip', style: { background: entry.style.colour } }),
            el('span', { class: 'cell-tip-key', text: `${laneLabelOf(entry, modCode)}:`, style: { color: entry.style.colour } }),
            el('span', { class: 'cell-tip-val', text }),
          ),
        )
        parts.push(`${laneLabelOf(entry, modCode)} ${text}`)
      }
    }
    // The feature under the pointer, in the lane it is drawn in.
    if (inside !== undefined && inside.entry.payload?.kind === 'features') {
      const set = inside.entry.payload.data
      const features = featuresOf(inside.entry.style, inside.entry.kind)
      const rules = featureLayoutFor(inside.entry.kind, inside.frame.thickness, scaleLength, features.display)
      const laid = layoutFeatures(inside.frame, frame.trackAxis, set, rules.rows, rules.least, rules.banded)
      const found = laid.dense ? null : featureAt(inside.frame, laid, x, y)
      if (found !== null) {
        const label = featureLabel(set, found.index)
        const strand = set.strand[found.index] === 1 ? ' (+)' : set.strand[found.index] === -1 ? ' (−)' : ''
        rows.push(
          el('div', { class: 'cell-tip-row' }, el('span', {
            class: 'cell-tip-key',
            text: `${label === '' ? '' : `${label} `}${formatLocus({
              contig: set.contigs[set.contig[found.index]],
              start: set.start[found.index],
              end: set.end[found.index],
            })}${strand}`,
          })),
        )
      }
    }
    // What a press does here, which a magnification changes: a drag moves the
    // picture, and a stretch is chosen with Shift held, as in the browser.
    rows.push(
      el('div', { class: 'cell-tip-row' }, el('span', {
        class: 'hint',
        text:
          frame.layout.zoom > 1
            ? `click to open this chromosome · drag to move · ${shiftKey()} + drag along it for a stretch`
            : 'click to open this chromosome · drag along it for a stretch · scroll to zoom in',
      })),
    )
    setReadout(`${head}${parts.length === 0 ? '' : `   ${parts.join('   ·   ')}`}`)
    if (!getPlotOptions().tooltip) {
      this.tooltip.classList.add('hidden')
      return
    }
    this.tooltip.replaceChildren(
      el('div', { class: 'cell-tip-block' }, el('div', { class: 'cell-tip-pos', text: head }), ...rows),
    )
    this.tooltip.classList.remove('hidden')
    this.placeTip(clientX, clientY)
  }

  /** The band a base pair is in, in ISCN (`5q31.1`), where the chromosomes are drawn from a cytoBand. */
  private bandAtLocus(frame: KaryotypeFrame, contig: string, bp: number): string | null {
    const bands = frame.bands
    if (bands === null) return null
    const set = bands.set
    const at = contigIndexOf(set.contigs, contig)
    if (at < 0) return null
    const [from, to] = featureRange(set, at, bp, bp + 1)
    for (let i = from; i < to; i++) {
      if (set.start[i] <= bp && bp < set.end[i]) return iscnName(set.contigs[at], set.name[i])
    }
    return null
  }

  /**
   * The Tracks card's rows for the ideogram (§5.11), shown while it is drawn:
   * what fills the chromosomes and in what colour, how thick and how long they
   * are and how far apart, and whether the lanes beside them are fitted to the
   * window — and the flip, which goes in the card's `picture` row beside the
   * switch. One card for the tracks in either picture, each picture's rows
   * shown while it is drawn: every row writes the file's look
   * (`state/ideogramLook.ts`), which the picture is subscribed to.
   */
  private ideogramRows(): { flip: HTMLButtonElement; rows: HTMLElement[] } {
    const look = this.props.look
    const get = (): IdeogramLook => look?.get() ?? DEFAULT_IDEOGRAM_LOOK
    const set = (patch: Partial<IdeogramLook>): void => look?.set(patch)
    const flip = iconButton(
      'align-start-vertical',
      FLIP_HINT,
      () => this.flipIdeogram(),
      { class: 'btn btn-icon btn-toggle ideogram-only', size: 15, pressed: false },
    )
    this.flipToggle = flip
    const colourBy = el('select', { class: 'select', title: 'What a chromosome is filled with' })
    const colour = el('input', {
      class: 'ann-colour',
      type: 'color',
      value: get().colour,
      title: 'A chromosome’s colour, where it is one colour — and the ground under a feature set’s colours',
    })
    colour.addEventListener('input', () => set({ colour: colour.value }))
    colourBy.addEventListener('change', () => set({ colourBy: colourBy.value }))
    const tracks = el('select', { class: 'select', title: 'How wide the tracks beside each chromosome are' })
    tracks.append(
      el('option', { value: 'fit', text: 'fitted to the window' }),
      el('option', { value: 'full', text: 'as tall as in the browser' }),
    )
    tracks.addEventListener('change', () => set({ tracks: tracks.value === 'full' ? 'full' : 'fit' }))

    /**
     * The *colour by* list, from what is open, shown or not: the bands where
     * a cytoBand is, one colour, then every value track and every feature set
     * by name — a track filling a chromosome in its lane's colours, a feature
     * set in its own.
     */
    const fillChoices = (): void => {
      const held = get().colourBy
      const options: HTMLOptionElement[] = []
      const bands = this.props.store.entries.some((entry) => entry.kind === 'ideogram' && entry.status === 'ready')
      if (bands) options.push(el('option', { value: 'bands', text: 'bands' }))
      options.push(el('option', { value: 'one', text: 'one colour' }))
      for (const entry of this.props.store.entries) {
        if (entry.status !== 'ready' || entry.kind === 'ideogram' || entry.kind === 'structure' || entry.kind === 'reads') continue
        if (!drawnFromSamples(entry.kind) && entry.payload?.kind !== 'features') continue
        options.push(el('option', { value: entry.id, text: laneLabelOf(entry) }))
      }
      colourBy.replaceChildren(...options)
      const present = options.some((option) => option.value === held)
      colourBy.value = present ? held : bands ? 'bands' : 'one'
    }
    fillChoices()
    this.unsubscribes.push(this.props.store.subscribe(fillChoices))

    const number = (
      label: string,
      title: string,
      bounds: { min: number; max: number },
      read: () => number | null,
      apply: (value: number) => void,
    ): HTMLElement =>
      stepperField({
        label,
        title,
        unit: 'px',
        step: 1,
        min: bounds.min,
        max: bounds.max,
        read,
        apply,
        subscribe: look === undefined ? undefined : (onChange) => look.subscribe(onChange),
      })
    const lengthField = number(
      'height',
      'How long the longest chromosome is drawn — blank fills the window',
      IDEOGRAM_LENGTH,
      () => get().length,
      (value) => set({ length: value }),
    )
    lengthField.querySelector('.plot-icon-row')?.append(
      iconButton('maximize', 'Fit the longest chromosome to the window', () => set({ length: null }), {
        class: 'btn btn-icon',
        size: 15,
      }),
    )
    const rows = [
      el('label', { class: 'field ann-field' }, el('span', { class: 'field-label', text: 'colour by' }), colourBy),
      el('label', { class: 'field ann-field' }, el('span', { class: 'field-label', text: 'colour' }), colour),
      fieldPair(
        number('width', 'How thick a chromosome is drawn', IDEOGRAM_WIDTH, () => get().width, (value) => set({ width: value })),
        number('gap', 'The room between two chromosomes', IDEOGRAM_GAP, () => get().gap, (value) => set({ gap: value })),
      ),
      // Blank is the room's: the longest chromosome as long as the window
      // allows, which is how the ideogram opens, and the mark beside the box
      // puts it back there.
      lengthField,
      el('label', { class: 'field ann-field' }, el('span', { class: 'field-label', text: 'tracks' }), tracks),
    ]
    for (const row of rows) row.classList.add('ideogram-only')
    const sync = (): void => {
      const now = get()
      if (colour.value !== now.colour) colour.value = now.colour
      tracks.value = now.tracks
      fillChoices()
    }
    sync()
    if (look !== undefined) this.unsubscribes.push(look.subscribe(sync))
    return { flip, rows }
  }

  // -------------------------------------------------------------------------
  // The readout
  // -------------------------------------------------------------------------

  /**
   * Where the pointer is, and what every track says there.
   *
   * Every track, not the one under the pointer: the question a stack of tracks
   * exists to answer is "what do all of these do here", and answering it one
   * lane at a time means moving the pointer between lanes and remembering the
   * numbers. The same reasoning, and the same layout, as beside the map.
   */
  /**
   * Where the pointer is, at the precision the view can actually resolve.
   *
   * `positionLabel`'s rule, which is also the lane stacks' beside the map (§8.8)
   * — and the threshold it holds is a kilobase per pixel, where this view used
   * ten. Ten bases to the pixel is a seven-kilobase window on a wide screen, so
   * in practice the readout was never exact anywhere a reader works: at 47 bases
   * per pixel the status line said `IV:1.27 Mb`, which is `fmt.bp`'s two
   * decimals of a megabase and therefore a ten-kilobase neighbourhood, and the
   * string did not change across a fifth of the screen. The map answers the same
   * hover with the base. One rule, one answer.
   */
  private describePosition(locus: { contig: string; bp: number }): string {
    const perPixel = (this.scale.domain[1] - this.scale.domain[0]) / Math.max(1, this.scale.pixels)
    return positionLabel(locus.contig, locus.bp, perPixel * this.axisBpPerUnit(locus.contig))
  }

  /**
   * How many bases one axis unit is, in the sequence the pointer is in.
   *
   * The browser's axis is the whole genome laid end to end and its units are
   * that axis's, so a `Scale` domain is in units rather than in base pairs;
   * every sequence carries its own conversion. `1` where the name is not on the
   * axis, which is the identity and is what the segments carry for a browser
   * built from an assembly.
   */
  private axisBpPerUnit(contig: string): number {
    const segment = this.axis.segmentOf(contig)
    return segment === null || !(segment.bpPerUnit > 0) ? 1 : segment.bpPerUnit
  }

  private describe(x: number, y: number, clientX: number, clientY: number): void {
    // Nothing before the axis begins. The strip there is the handles' margin and
    // the name column, and neither is a position: a readout naming a base pair
    // while the pointer is on a track's *name* would be answering a question
    // nobody asked, at a coordinate the arrowhead is not on.
    const locus = x < this.gutter ? null : this.axis.unitToLocus(this.atUnit(x))
    if (locus === null) {
      this.tooltip.classList.add('hidden')
      setReadout('')
      return
    }
    const where = this.describePosition(locus)
    // The same place in the file, which is where the letters are held: a turned
    // stretch reads them backwards and from the other strand (§27.7).
    const unit = this.atUnit(x)
    const held = this.trackAxis.unitToLocus(unit)
    const piece = this.trackAxis.segmentAt(unit)
    const inFile = held === null ? null : { ...held, reversed: piece !== null && strandOf(piece) === -1 }
    const rows: HTMLElement[] = []
    const parts: string[] = []
    // Which lane the pointer is actually inside. Every track is read at this
    // position, because "what do all of these do here" is the question a stack
    // is there to answer — but the one being pointed at is set in its own name's
    // weight, so the answer to "and this one?" does not have to be counted out.
    const inside = this.lanes.find(
      (lane) => y >= lane.frame.acrossFrom && y <= lane.frame.acrossFrom + lane.frame.thickness,
    )
    for (const lane of this.lanes) {
      for (const { entry, profile, modCode } of lane.profiles) {
        const slot = Math.round(x) - profile.from
        const value = slot >= 0 && slot < profile.mean.length ? profile.mean[slot] : Number.NaN
        const text = Number.isNaN(value) ? '—' : fmt.num(value)
        const here = inside !== undefined && (inside.entry.id === entry.id ||
          inside.overlaid.some((member) => member.id === entry.id))
        rows.push(
          el(
            'div',
            { class: `cell-tip-row${here ? ' is-here' : ''}` },
            el('span', { class: 'cell-tip-chip', style: { background: entry.style.colour } }),
            // The name in the track's own colour, which is the legend the
            // picture already uses: the line is that colour and so is this.
            el('span', {
              class: 'cell-tip-key',
              // The lane's own name, ` · GC` and all: the card used to write the
              // bare `sequence: 0.412`, which is a value between nought and one
              // under a word that does not say what was measured — the exact
              // argument the lane label's suffix was added for (§8.8).
              text: `${laneLabelOf(entry, modCode)}:`,
              style: { color: entry.style.colour },
            }),
            el('span', { class: 'cell-tip-val', text }),
          ),
        )
        parts.push(`${laneLabelOf(entry, modCode)} ${text}`)
      }
      // …and the base under the pointer, where a lane is showing them. The one
      // readout in this view that is a letter rather than a number, and the
      // question a reader zoomed in this far is asking.
      // On the edited reference's own axis for its lane, whose letters are the
      // edited sequence's (§8.8); the file's for any other.
      const atLane = lane.axis === undefined ? inFile : placeOnAxis(lane.axis, unit)
      for (const { entry, regions } of lane.residues) {
        const base = (atLane === null ? null : baseAt(regions, atLane.contig, atLane.bp, atLane.reversed)) ?? '—'
        // …saying what the edit made of it, where it made anything.
        const edited = this.drawnEdit
        const place = edited !== null && entry.id === edited.edit.entry && atLane !== null ? edited.placeOf(atLane.contig, Math.floor(atLane.bp)) : null
        // Short, since it shares the card's column with every track's number:
        // the place it was in the file only where the edit moved it.
        const moved = place !== null && place.kind !== 'inserted' && place.bp !== Math.floor(atLane?.bp ?? 0)
        const letter =
          place === null || base === '—'
            ? base
            : place.kind === 'inserted'
              ? `${base} · inserted`
              : place.kind === 'typed'
                ? `${base} · typed${moved ? `, file ${fmt.int(place.bp + 1)}` : ''}`
                : moved
                  ? `${base} · file ${fmt.int(place.bp + 1)}`
                  : base
        const here =
          inside !== undefined &&
          (inside.entry.id === entry.id ||
            inside.overlaid.some((member) => member.id === entry.id))
        rows.push(
          el(
            'div',
            { class: `cell-tip-row${here ? ' is-here' : ''}` },
            el('span', { class: 'cell-tip-chip', style: { background: entry.style.colour } }),
            el('span', {
              class: 'cell-tip-key',
              text: `${entry.label}:`,
              style: { color: entry.style.colour },
            }),
            el('span', { class: 'cell-tip-val', text: letter }),
          ),
        )
        parts.push(`${entry.label} ${letter}`)
      }
      // …and, over a row of the reading frames, the codon under the pointer
      // and what it reads as in the lane's code (§8.8). Only for the row the
      // pointer is on: six codons at once is a table, not a readout.
      const translation = lane.translation
      if (translation !== null && translation.rung !== 'none' && inside === lane && atLane !== null) {
        const shown = frameAtAcross(y - translation.band.acrossFrom, translation.row)
        const read = shown === null ? null : atLane.reversed ? (-shown as typeof shown) : shown
        const codon =
          shown === null || read === null
            ? null
            : codonAt(translation.regions, atLane.contig, atLane.bp, read, translation.code)
        if (shown !== null && codon !== null) {
          const text = `${codon.codon} → ${codon.aa === '*' ? 'stop' : codon.aa}`
          rows.push(
            el(
              'div',
              { class: 'cell-tip-row is-here' },
              el('span', { class: 'cell-tip-chip', style: { background: lane.entry.style.colour } }),
              el('span', {
                class: 'cell-tip-key',
                text: `frame ${frameName(shown)}:`,
                style: { color: lane.entry.style.colour },
              }),
              el('span', { class: 'cell-tip-val', text }),
            ),
          )
          parts.push(`frame ${frameName(shown)} ${text}`)
        }
      }
    }
    const read = this.readAtPoint(x, y)
    if (read !== null) {
      const { pile, index } = read
      const name = pile.names[index] ?? ''
      const strand = (pile.flags[index] & FLAG.REVERSE) !== 0 ? '−' : '+'
      rows.push(
        el('div', { class: 'cell-tip-row' }, el('span', {
          class: 'cell-tip-key',
          text: `${name === '' ? 'read' : name}   ${formatLocus({ contig: pile.contig, start: pile.refStart[index], end: pile.refEnd[index] })} (${strand})`,
        })),
      )
      // The modification call under the pointer, where the pile is coloured
      // by them (§8.13): its code, how sure the caller was and where — within
      // a few pixels, since a call is one base wide.
      const band = this.piled.get(read.entry.id)
      const reads = band === undefined ? null : readsOf(band.entry.style)
      if (reads !== null && reads.colourBy === 'basemod' && inFile !== null && band !== undefined) {
        const perPixel = (this.scale.domain[1] - this.scale.domain[0]) / Math.max(1, this.scale.pixels)
        const chosen = windowMods(band.window, reads.modCode)
        const calls =
          chosen === null
            ? []
            : modsNear(pile, index, inFile.bp, Math.max(0.5, 3 * perPixel * this.axisBpPerUnit(pile.contig)), chosen.code)
        for (const call of calls) {
          const state = modStateOf(call.byte, reads.modThreshold)
          const verdict = state === 1 ? 'modified' : state === 0 ? 'unmodified' : 'below the threshold'
          const drawn = chosen !== null && call.code === chosen.code
          rows.push(
            el('div', { class: `cell-tip-row${drawn ? ' is-here' : ''}` },
              el('span', {
                class: 'cell-tip-chip',
                style: { background: state === 1 ? MOD_INK.modified : state === 0 ? MOD_INK.unmodified : MOD_INK.read },
              }),
              el('span', {
                class: 'cell-tip-key',
                // One base, 1-based, as every position a reader reads is.
                text: `${modLabel(call.code)}  p = ${call.prob.toFixed(3)}  ${pile.contig}:${fmt.int(call.pos + 1)} · ${verdict}`,
              }),
            ),
          )
          parts.push(`${modName(call.code)} p=${call.prob.toFixed(3)}`)
        }
      }
      rows.push(
        el('div', { class: 'cell-tip-row' }, el('span', {
          class: 'hint',
          text: `MAPQ ${pile.mapq[index]} · click for the whole record`,
        })),
      )
    }
    const feature = this.featureAtPoint(x, y)
    if (feature !== null) {
      const { set, index } = feature
      const strand = set.strand[index] === 1 ? ' (+)' : set.strand[index] === -1 ? ' (−)' : ''
      const label = featureLabel(set, index)
      const name = label === '' ? '' : `${label} `
      rows.push(
        el('div', { class: 'cell-tip-row' }, el('span', {
          class: 'cell-tip-key',
          // Through `formatLocus`, which is where every coordinate a reader
          // reads is written (§26.1). This row printed the FeatureSet's own
          // 0-based half-open start, so the hover card, the header line above it
          // and the feature card a click opens disagreed by one base about a
          // gene's first base — which is the one number a biologist checks
          // against their annotation.
          text: `${name}${formatLocus({
            contig: set.contigs[set.contig[index]],
            start: set.start[index],
            end: set.end[index],
          })}${strand}`,
        })),
      )
      if (set.detail[index] !== '') {
        rows.push(el('div', { class: 'cell-tip-row' }, el('span', { class: 'hint', text: set.detail[index] })))
      }
    }

    setReadout(`${where}${parts.length === 0 ? '' : `   ${parts.join('   ·   ')}`}`)
    if (rows.length === 0) {
      this.tooltip.classList.add('hidden')
      return
    }
    // The same gate the map's card has, over the same store: a reader who put
    // the card away beside a matrix means it away, and finding it back in the
    // browser would be the app disagreeing with itself. `setReadout` above has
    // already run, so the status line keeps saying what the pointer is on.
    if (!getPlotOptions().tooltip) {
      this.tooltip.classList.add('hidden')
      return
    }
    this.tooltip.replaceChildren(
      el('div', { class: 'cell-tip-block' }, el('div', { class: 'cell-tip-pos', text: where }), ...rows),
    )
    this.tooltip.classList.remove('hidden')
    this.placeTip(clientX, clientY)
  }

  /**
   * Put the tooltip beside the pointer, and inside the window.
   *
   * The size is measured once per frame rather than on every move: reading
   * `offsetHeight` straight after writing the card's contents forces a
   * synchronous layout of the whole document, at whatever rate the device
   * reports pointer moves. So the box is placed immediately from the last known
   * size and corrected on the next frame if it changed — which for a tooltip
   * whose shape is the same three rows almost every time is almost never.
   */
  private placeTip(clientX: number, clientY: number): void {
    this.tipAt = { x: clientX, y: clientY }
    this.positionTip()
    if (this.tipFrame !== 0) return
    this.tipFrame = requestAnimationFrame(() => {
      this.tipFrame = 0
      const width = this.tooltip.offsetWidth
      const height = this.tooltip.offsetHeight
      if (width === this.tipSize.width && height === this.tipSize.height) return
      this.tipSize = { width, height }
      this.positionTip()
    })
  }

  /**
   * Flip and clamp against the **window**, not against the stage.
   *
   * This is the whole fix. The stage is as tall as the stack of tracks, which on
   * a session with a dozen of them is several screens — so a box clamped to the
   * stage is inside a box that mostly is not on screen, and a value read near
   * the foot of the window went under the edge of it every time. The bounds are
   * the intersection of the two, and the offset flips to the other side of the
   * pointer when the box will not fit on the near side.
   *
   * The stage rectangle has to be re-read here rather than cached: the page
   * scrolls, and the whole point of this arithmetic is where the stage is
   * relative to the viewport *now*.
   */
  private positionTip(): void {
    const at = this.tipAt
    if (at === null) return
    const pad = 14
    const gap = 4
    const { width, height } = this.tipSize
    const rect = this.stage.getBoundingClientRect()
    const minX = Math.max(rect.left, 0) + gap
    const maxX = Math.min(rect.right, window.innerWidth) - gap
    const minY = Math.max(rect.top, 0) + gap
    const maxY = Math.min(rect.bottom, window.innerHeight) - gap

    let x = at.x + pad
    if (x + width > maxX) x = at.x - pad - width
    let y = at.y + pad
    if (y + height > maxY) y = at.y - pad - height
    // `Math.max(minX, …)` on the upper bound as well, so a box wider than the
    // room left for it is pinned to the near edge rather than to a negative one.
    x = Math.min(Math.max(x, minX), Math.max(minX, maxX - width))
    y = Math.min(Math.max(y, minY), Math.max(minY, maxY - height))

    // Through the stage's own scroll, which an ideogram wider than the window
    // has (§5.11): the card is positioned in the stage's content, not its box.
    this.tooltip.style.left = `${x - rect.left + this.stage.scrollLeft}px`
    this.tooltip.style.top = `${y - rect.top + this.stage.scrollTop}px`
  }

  // -------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------

  /**
   * Go where the box says, whichever of the two things it says.
   *
   * Coordinates win when the text is coordinates: `chrIV:1,000-2,000` is
   * unambiguous, and a gene that happened to match it would be a surprise. A
   * name the parser cannot read falls to the list under the box — the first hit,
   * which is the one the reader is looking at. Only when neither can make
   * anything of it does the box flash.
   */
  private submit(): void {
    const text = this.locusInput.value.trim()
    if (text === '') return
    if (parseLocus(text, this.genome()) === null) {
      const first = this.searchList.querySelector<HTMLElement>('.browser-hit:not(.is-empty)')
      if (first !== null) {
        first.click()
        return
      }
    }
    this.goTo(text)
    this.closeSearch()
  }

  /**
   * Find a feature by name across every loaded feature set.
   *
   * A linear scan over the `name` arrays, capped at the first handful of hits.
   * An index would be the right answer for a million-feature set and is the
   * wrong answer here: the arrays are already in memory, the scan stops at ten
   * matches, and building an index on load would cost every reader who never
   * types in this box.
   */
  private search(): void {
    const raw = this.locusInput.value.trim()
    const query = raw.toLowerCase()
    // A colon means coordinates, and coordinates have no names to suggest. The
    // list would be a "no match" hanging under a perfectly good locus.
    if (query.length < 2 || raw.includes(':')) {
      this.closeSearch()
      return
    }
    const hits: Array<{ label: string; locus: string }> = []
    // A sequence name is a search hit too: typing `chrIV` should go there
    // whether or not a gene happens to be called that.
    const contig = findContig(this.genome(), query)
    if (contig !== null) hits.push({ label: `${contig.name} · whole sequence`, locus: contig.name })

    // The scan is `annotations/search.ts`'s, and shared with the box beside a
    // map. What stays here is the *base*: a `FeatureHit` carries the 0-based
    // half-open coordinates the file was parsed into, and both the row a reader
    // reads and the locus this box goes to are the 1-based inclusive display
    // form (§26.1). They used to differ — the row printed `IV:449,655` and the
    // box then filled with `IV:449,656`, so a reader who noted the number off
    // the list could not find it again in the box they had just used.
    for (const hit of findFeatures(this.props.store, raw)) {
      hits.push({
        // The gene's own span, not the padded window this row opens: the two
        // differ by a quarter of the gene's length, and the number in a hit is
        // the one a reader copies (§26.1). The *value* is the window, written by
        // the one writer of a display locus.
        label: `${hitLabel(hit)} · ${hitLocus(hit)} · ${hit.source}`,
        locus: formatLocus({ contig: hit.contig, start: hit.start, end: hit.end }),
      })
    }

    if (hits.length === 0) {
      this.searchList.replaceChildren(el('div', { class: 'browser-hit is-empty', text: 'no match' }))
      this.searchList.classList.remove('hidden')
      return
    }
    this.searchList.replaceChildren(
      ...hits.map((hit) =>
        button(hit.label, () => {
          this.goTo(hit.locus)
          this.closeSearch()
          // The box keeps the locus it went to, as it does for a typed one: it
          // is a locus bar as well as a search box, and a bar that empties
          // itself after every jump tells the reader nothing about where they
          // are.
          this.locusInput.value = hit.locus
        }, { class: 'browser-hit' }),
      ),
    )
    this.searchList.classList.remove('hidden')
  }

  /**
   * Put the hit list away, and *empty* it.
   *
   * Hiding alone left the buttons live, and Enter reaches the first of them
   * through a `querySelector` that does not care whether the list is on screen:
   * Escape then looked like a cancel and behaved like a deferred jump to a hit
   * nobody could see.
   */
  private closeSearch(): void {
    this.searchList.classList.add('hidden')
    this.searchList.replaceChildren()
  }
}

/** Where the track name sits inside its lane, from the lane's top edge. */
const NAME_TOP = 9
/** From that line's centre to the detail line's, and one line's room under it. */
const NAME_LINE = 13
const DETAIL_DROP = 14

/**
 * The sizes this view writes its small print at.
 *
 * Bigger than beside a map, in every field, and that is the difference between
 * the two surfaces rather than an accident: a lane here is ninety pixels and its
 * name is what identifies the row, while a lane beside a map can be sixteen and
 * its text has to fit in one. The block itself is drawn by
 * `render/laneLabel.ts`, which takes these rather than choosing them.
 */
function browserLabelStyle(): LaneLabelStyle {
  return {
    nameFont: scaleFont(NAME_FONT),
    rangeFont: scaleFont(RANGE_FONT),
    progressWidth: scaleLength(PROGRESS_WIDTH),
    progressThickness: scaleLength(PROGRESS_THICKNESS),
    // Everything but the grip is in the same units as the text it spaces: the
    // two line heights keep the name and the range apart, the hit height is the
    // click box a caret opens from, and the autoscale slot is a mark placed
    // against measured text. Leaving them fixed while the type grows is what
    // makes a scaled block overlap itself and the limit boxes miss their
    // glyphs. The grip is a pointer tolerance against a border and does not
    // move — the border does not get easier to hit because the writing is
    // larger.
    swatch: scaleLength(9),
    nameTop: scaleLength(NAME_TOP),
    nameLine: scaleLength(NAME_LINE),
    detailDrop: scaleLength(DETAIL_DROP),
    inset: scaleLength(5),
    hitHeight: scaleLength(15),
    autoSlot: scaleLength(16),
    grip: LANE_GRIP,
  }
}

/** The layer and the canvas share an origin here, so nothing is offset. */
const NO_OFFSET = { left: 0, top: 0 }

/**
 * The value tracks in a lane, or `null` where there is no axis to drag.
 *
 * A gene model and a peak set have no ceiling, so a drag across one has nothing
 * to mean and falls through to the pan it has always been. A sequence lane is
 * excluded for a reason of its own: GC content is a fraction, and an axis that
 * is not `[0, 1]` is not a fraction any more.
 */
function scalableLane(lane: Lane | null): AnnotationEntry[] | null {
  if (lane === null) return null
  // `profiles` **where the lane has them**, and the lane's own entries where it
  // has none. That second half is the barChart, and it is not a special case so
  // much as the consequence of §8.17: a chart is a feature set, so it draws no
  // profile row at all, and it has had a value axis since the day it was given
  // limits to be drawn against. A pile lane still answers `null` — it has no
  // value axis of any kind, and the depth a reader drags the ceiling of is the
  // row beside it (§8.13).
  const rows = lane.profiles.map((row) => row.entry)
  const tracks = (rows.length > 0 ? rows : [lane.entry, ...lane.overlaid]).filter((entry) =>
    hasAMovableAxis(entry.kind),
  )
  return tracks.length === 0 ? null : tracks
}


/**
 * The strip this view keeps at its left for the lane handles.
 *
 * The group bar, then the handle hanging just before the data starts. Every
 * lane in this view begins at the same place, so this is also what makes the
 * handles a *column* — one line of them down the side, at a constant x, which
 * is what a stack of rows with grips looks like everywhere else.
 *
 * Faint, permanent and outside every lane: the alternative was a slot cut out
 * of each track's label, which moved every name along and could only show the
 * handle on hover — because a permanent one would have been sitting on the
 * signal.
 *
 * Exported because it is where the axis *begins*, and a test that puts a click
 * on this canvas has to know that: a gesture aimed at the left edge lands in the
 * margin, where there is no coordinate at all and nothing is meant to happen.
 */
export const GRIP_MARGIN = GROUP_BAR + 2 + GRIP_ROOM

/** Where a group's name is written: just past its bar, before the handles' room (§8.8). */
export const GROUP_LABEL_AT = GROUP_BAR + 2

/**
 * The room a group's name is given across, at a text scale of 1: its nine
 * pixels and a little air, so that a descender does not touch the next thing.
 */
const GROUP_LABEL_BAND = 12

/**
 * How the strip before the axis is divided, left to right (§8.8): the groups'
 * bars, the band their names are written in, the handles' room, then the
 * names' column.
 *
 * `band` is how wide the groups' names are given, 0 when nothing shown is in a
 * group; `names` is where the column begins; `gutter` is where the axis does.
 * Exported for the test that holds a group's name clear of the track names —
 * the one thing the band is for.
 */
export function stripMargins(options: { grouped: boolean; nameColumn: number; strip?: number }): {
  band: number
  names: number
  gutter: number
} {
  const band = options.grouped ? scaleLength(GROUP_LABEL_BAND) : 0
  const names = GRIP_MARGIN + band
  // The attribute strip (§8.24) is in the column, after the names: it widens
  // the strip before the axis rather than taking room from the names.
  return { band, names, gutter: names + Math.max(0, options.nameColumn) + Math.max(0, options.strip ?? 0) }
}

/**
 * How strongly a handle nobody is pointing at is drawn.
 *
 * Eight handles at full strength is a column of furniture down the side of the
 * picture. Faint enough to read as controls waiting to be used, solid enough to
 * be seen without hunting.
 */
const GRIP_IDLE = 0.45



/** Clear space between the end of a name and the start of the data. */
const GUTTER_PAD = 8

/**
 * One end of a lane's value axis, the box it was drawn in, and whose it is.
 *
 * The tracks are every track the range belongs to — which for an overlay group
 * is all of them, not the one whose limits happened to be written down. A lane
 * draws one range under however many names it holds, and that single pair is a
 * claim about the *lane*: the whole point of overlaying two tracks is that they
 * are drawn against one axis.
 */
interface RangeHit {
  entries: AnnotationEntry[]
  hit: LimitBox
}

/**
 * One track's name, the box it was drawn in, and whose it is.
 *
 * One entry rather than the lane's list, which is the whole difference from
 * {@link RangeHit}: a lane's range is a claim about the lane, and its names are
 * claims about the tracks in it.
 */
interface NameHit {
  entry: AnnotationEntry
  hit: NameBox
}

/** Room under the figure for the one-line caption the export adds. */
const CAPTION_HEIGHT = 16
/**
 * The caption's type: the provenance line of the map's figure, in the same size
 * and grey (`MatrixPanel`'s `CAPTION_DETAIL_FONT`), since the two are one kind of
 * line on two kinds of figure. Helvetica in the PDF, one of the fourteen fonts
 * every reader has.
 */
const CAPTION_FONT = '10px system-ui, sans-serif'
const CAPTION_FONT_PDF = '10px Helvetica, sans-serif'

/** How long a continuous gesture must rest before the locus reaches the URL. */
const REPORT_DELAY = 220

/**
 * The base-modification code a window's pile is drawn for, and the codes in it.
 *
 * `asked` where the reader chose one; otherwise the code with the most modified calls
 * across every pile of the window — each pile numbers its own codes, so they
 * are summed by name. `null` for a window fetched under another colouring,
 * which carries no calls at all.
 */
function windowMods(
  window: ReadWindow,
  asked: string,
): { code: string; codes: string[]; calls: number } | null {
  const totals = new Map<string, number>()
  let carried = false
  for (const pile of window.piles) {
    const mods = pile.mods
    if (mods === undefined) continue
    carried = true
    mods.codes.forEach((code, at) => totals.set(code, (totals.get(code) ?? 0) + mods.counts[at]))
  }
  if (!carried) return null
  const codes = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([code]) => code)
  const code = asked !== '' ? asked : (codes[0] ?? '')
  return { code, codes, calls: totals.get(code) ?? 0 }
}

/** A sequence lane's row a drag can select along: its residues, or one reading frame as drawn. */
type ResidueRow = 'bases' | ReadingFrame

/** Whether a frames band is drawing codons a drag can select — boxes or letters, not ticks. */
function codonsDrawn(rung: FramesRung): boolean {
  return rung === 'letters' || rung === 'codons'
}

/** The frame a row reads in the file: the one shown, or its opposite on a reversed stretch (§27.2). */
function readFrameOf(shown: ReadingFrame, reversed: boolean): ReadingFrame {
  return (reversed ? -shown : shown) as ReadingFrame
}

/**
 * A sequence being edited (§8.8): its letters ringed in the selection's blue,
 * and — where nothing is selected — the caret, a bar between the two bases the
 * next one typed goes between, with a serif at each end so it reads over any
 * letter's colour.
 */
function paintEditing(ctx: CanvasRenderingContext2D, strip: LaneFrame, left: number, right: number, dpr: number): void {
  const top = strip.acrossFrom
  const height = strip.thickness
  ctx.save()
  ctx.strokeStyle = CROSSHAIR_COLOR
  ctx.lineWidth = 1.5
  ctx.strokeRect(strip.alongFrom + 0.75, top + 0.75, strip.alongTo - strip.alongFrom - 1.5, height - 1.5)
  if (right - left < 0.5) {
    const x = Math.round(left * dpr) / dpr
    ctx.fillStyle = CROSSHAIR_COLOR
    ctx.fillRect(x - 1, top - 2, 2, height + 4)
    ctx.fillRect(x - 3.5, top - 2, 7, 1.5)
    ctx.fillRect(x - 3.5, top + height + 0.5, 7, 1.5)
  }
  ctx.restore()
}

/** A place on an axis, and whether the stretch it is in is drawn backwards (§27.2). */
function placeOnAxis(axis: LocusAxis, unit: number): { contig: string; bp: number; reversed: boolean } | null {
  const held = axis.unitToLocus(unit)
  if (held === null) return null
  const piece = axis.segmentAt(unit)
  return { ...held, reversed: piece !== null && strandOf(piece) === -1 }
}
