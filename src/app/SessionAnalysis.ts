/**
 * The session as the Analysis column sees it (§18): the host the workspace
 * reads it through, the context a task is priced and run against, and when
 * the workspace is built, refreshed and put down.
 *
 * `analysis/workspace.ts` is the workspace — a runner, a worker, the panel and
 * the drawer — loaded in a chunk of its own the first time a file is open, and
 * every question it asks is answered from facts the session holds: which file
 * is open and which map is starred, the framing and the block on screen, the
 * circles and origins declared on the file, the maps beside it that a task can
 * be run against or compared with. This is where those answers are put in the
 * workspace's terms, and they are read fresh each time they are asked.
 *
 * Separate from `Session` because it is the one part of it that speaks the
 * analysis module's language — framings, run targets, contexts — and the
 * session's other sections never do. It holds nothing but the workspace and
 * whether its chunk is in flight.
 */

import { buildAnalysisContext } from '../analysis/context'
import { SessionPredict } from './SessionPredict'
import type { PredictSession } from '../predict/session'
import type { PredictSpace } from '../predict/model'
import { defaultParams } from '../analysis/types'
import { recallParams } from '../analysis/memory'
import type { RunTarget } from '../analysis/runner'
import {
  readsMap,
  type AnalysisContext,
  type AnalysisFraming,
  type AnalysisTask,
  type PredictContext,
} from '../analysis/types'
import type { AnalysisWorkspace, AnalysisWorkspaceHost, TaskResolutions } from '../analysis/workspace'
import type { BlockInput } from '../analysis/worker/protocol'
import { LEAD_MAP } from '../annotations/placement'
import { browsingBinsize } from '../genome/assembly'
import type { AnalysisFacts, MapPanel } from '../panels/MapPanel'
import { analysisGridOf, offsetsOf, type AnalysisGrid, type Rung } from '../metacooler/coarsen'
import { entryLabel, fileBaseLabel, fileLabel, splitUri } from '../ui/labels'
import { pickOnLadder, rungsOf } from '../ui/refine'
import { resolutionLabel } from '../units'
import type { MatrixPanel } from '../ui/MatrixPanel'
import { DEFAULT_WEIGHT_COLUMN } from '../metacooler/matrix'
import type { OpenResult, OrientationSummary, PairsBinning } from '../worker/protocol'
import type { PairStats } from '../pairs/stats'
import type { Session } from './Session'

/**
 * What the Analysis column says while a deck has no map starred and only one
 * map to run on (§18.1): one sentence, above every greyed row and in Run's
 * refusal. The 1D tasks read no map, so they are the ones left to run, and the
 * sentence says so rather than leaving a reader to wonder why one card is not
 * greyed. A deck of one map beside a model or a stack of tracks is the only
 * deck that reaches it: with two maps or more, the batch runs ({@link
 * NO_STAR_BATCH}).
 */
const NO_STAR_TASKS =
  'No map is starred, so only the 1D tasks can run: every other task reads one map, and the star ' +
  'is how it is named. Star a map in its heading to run them.'

/**
 * What the Analysis column says while a deck of two maps or more has none
 * starred (§18.1): a task that reads a map runs on every map at once, and the
 * plain Run, which would run on one, is refused with this sentence. A batch is
 * set up from one map — its window, its score, the form's numbers and the
 * price — and with none starred that map is the first, as the *Map* card is
 * the first map's while it sets every map (§16.5); said here, once, rather
 * than left for a reader to find in a result's provenance.
 */
const NO_STAR_BATCH =
  'No map is starred, so a task that reads a map runs on every map at once, with the first ' +
  'map’s window, score and settings. Star a map in its heading to run one on that map alone.'

/**
 * A framing with the reader's circular declarations attached.
 *
 * A free function rather than a method, and applied at the *session* level
 * rather than in the panel, because the declaration is about the **file** while
 * a panel knows about the one sequence it is showing. A task run from a
 * whole-genome view on a file with three circular plasmids has to measure all
 * three of them the short way round, and a framing carrying only what happened
 * to be on screen would give one answer from one view and another from another
 * (SPECS §8.15).
 *
 * `null` in, `null` out: a session with no block on screen has no framing, and
 * a declaration does not make one.
 */
function withCircularNames(
  framing: AnalysisFraming | null,
  names: readonly string[],
  origins: Readonly<Record<string, number>> = {},
): AnalysisFraming | null {
  if (framing === null) return framing
  const hasOrigins = Object.keys(origins).length > 0
  if (names.length === 0 && !hasOrigins) return framing
  return {
    ...framing,
    ...(names.length === 0 ? {} : { circular: names }),
    // The declared origins travel beside the circles they are on, for the same
    // reason: facts about the molecule that change what an arm-reading task
    // computes, so they belong in its provenance (§8.15).
    ...(hasOrigins ? { origins: { ...origins } } : {}),
  }
}

/**
 * The cell set of a map, for the analysis worker's own mount of it.
 *
 * Spread rather than returned, so a file with no cells contributes no key at
 * all: `cells: undefined` on the request would be a field the protocol has to
 * mean something by, and *absent* already means the only thing it could —
 * every cell, which is what an scool with nothing ticked draws.
 */
function cellsOfMap(info: OpenResult): { cells?: readonly string[] } {
  return info.cells.length === 0 ? {} : { cells: info.activeCells }
}

/**
 * The weight column a map is balanced by, for the analysis worker's own mount
 * of it, where the reader chose one by name (§6.4) — spread as
 * {@link cellsOfMap} is, so the file's own `weight` contributes no key at all.
 */
function weightOfMap(info: OpenResult): { weight?: string } {
  const column = info.weightColumn
  return column === null || column === undefined || column === DEFAULT_WEIGHT_COLUMN ? {} : { weight: column }
}

/** A map a comparing task is offered beside the one it is about: its name, its address, its bin size. */
export interface PeerFacts {
  label: string
  uri: string
  binsize: number
}

/**
 * The maps a comparing task sets beside the one it is about (§18.8): the lead
 * where the task is about a companion, and every companion whose file has
 * opened but the one it is about.
 *
 * **Which cell, never which address.** `self` is the companion the task is
 * about, or `null` for the lead, and a cell is left out by being that cell: the
 * runner leaves out the job's own target by its map, so a deck holding one file
 * twice runs every cell, and this is what prices the run and counts its maps.
 * Left out by address, the copy of the lead's file was left out of the price
 * and compared all the same, and a star on that copy found neither it nor the
 * lead.
 */
export function comparedWith<P>(
  self: P | null,
  lead: PeerFacts | null,
  companions: ReadonlyArray<{ panel: P; peer: PeerFacts | null }>,
): PeerFacts[] {
  const out: PeerFacts[] = []
  if (lead !== null && self !== null) out.push(lead)
  for (const { panel, peer } of companions) {
    if (peer !== null && panel !== self) out.push(peer)
  }
  return out
}

/**
 * Where a map beside the first is read for a task at `binsize`, on its own
 * ladder (§16.2) — the rule its picture follows ({@link pickOnLadder}): the
 * stored rung of that size; else the coarsest stored rung that divides it,
 * summed to it (`factor`); else the stored rung nearest it, read at its own
 * size. `null` where that is the rung it is open at, and for a map binned here
 * from a `.pairs`, whose one grid is the one it was binned at (§3.7).
 */
export function onLadder(
  uri: string,
  info: OpenResult,
  binsize: number | undefined,
): { uri: string; binsize: number; rung: Rung; factor: number } | null {
  const open = info.binsize ?? 0
  if (binsize === undefined || !(binsize > 0) || !(open > 0) || binsize === open) return null
  if (info.pairs !== undefined) return null
  const rungs = rungsOf(info.entries)
  const found = pickOnLadder(binsize, rungs.length > 0 ? rungs : [{ name: String(open), binsize: open }], true)
  if (found === null) return null
  const { rung, factor } = found.pick
  if (rung.binsize === open && factor === 1) return null
  let at = uri
  if (rung.binsize !== open) {
    // Another rung is another entry of the ladder, which a task opens for itself.
    if (info.entryGroup !== 'resolutions') return null
    at = `${splitUri(uri).path}::${info.entryGroup}/${rung.name}`
  }
  return { uri: at, binsize: rung.binsize * factor, rung, factor }
}

/**
 * How this map was binned, where it was imported from a `.pairs` (§3.7).
 *
 * The second half of what a second mount needs, beside the cells. A contact list
 * has no resolution of its own, so the analysis worker opening the same file is
 * refused with the question the reader already answered in a dialog before the
 * map existed — and every §18 task on an imported map failed there. The answer
 * travels with the target instead.
 */
function binningOfMap(info: OpenResult): {
  binning?: PairsBinning
  orientation?: OrientationSummary
  pairsStats?: PairStats
} {
  if (info.pairs === undefined) return {}
  return {
    binning: info.pairs.binning,
    ...(info.pairs.orientation === null ? {} : { orientation: info.pairs.orientation }),
    // And what `pairtools stats` counted in the same pass, which Pairs QC draws
    // as it draws the curves: from the import, with nothing read again.
    ...(info.pairs.stats === null ? {} : { pairsStats: info.pairs.stats }),
  }
}

export class SessionAnalysis {
  /**
   * The Analysis panel, the drawer and the synthetic tracks card (§18).
   *
   * One object for all three, because they share a runner and a worker and are
   * created and destroyed together with the file — see `analysis/workspace.ts`
   * for why the wiring lives there rather than adding three hundred lines here.
   * `null` until a file is open, and dropped with it.
   */
  workspace: AnalysisWorkspace | null = null
  /** Set while the workspace's chunk is in flight, so it is fetched once. */
  private loading = false
  /**
   * The session's models, built on the first task of the **predict** venue
   * (§34.7) and never where the switch is off — the task is not offered then,
   * so nothing reaches this.
   */
  private predictor: SessionPredict | null = null

  constructor(private readonly session: Session) {}

  /** The session's models, made on first use. */
  private predicting(): SessionPredict {
    if (this.predictor === null) {
      this.predictor = new SessionPredict({
        store: () => this.session.annotations?.store ?? null,
        annotations: () => this.session.annotations?.client ?? null,
        sequence: () => {
          const entries = this.session.annotations?.store.entries ?? []
          const sequences = entries.filter((entry) => entry.kind === 'sequence' && entry.status === 'ready')
          const starred = sequences.find((entry) => entry.primary === true)
          const chosen = starred ?? sequences[0]
          return chosen === undefined ? null : { id: chosen.id, label: chosen.label }
        },
        context: () => this.context(),
        circular: () => this.session.circularStore()?.list() ?? [],
        window: () => this.session.predictWindow(),
        // The card draws itself again on every store change (`AnnotationCard`),
        // so what is left to refresh is the drawer: its estimate reads the rate
        // this machine measured, and its form the model's tracks.
        changed: () => this.workspace?.refresh(),
        // §34.19: a predicted square lands in a cell of the deck like any
        // other map, rather than only under a switch of its own.
        showComputedMap: (uri) => this.session.showComputedMap(uri),
        // The `.onnx` a reader dropped on *Custom weights* (§34.21). The
        // runner holds the `File` beside the form — a parameter set is posted,
        // stored and printed, and a `File` survives only the first of those —
        // so this is where it is fetched from rather than from the params.
        heldWeights: (taskId) => {
          const held = this.workspace?.heldFile(taskId, 'weights')
          if (held === undefined) return null
          if (held.source.kind === 'local') return { file: held.source.file }
          return { address: held.source.url }
        },
      })
    }
    return this.predictor
  }

  /**
   * What the predict task's form shows, and the reading that fills it.
   *
   * Only for that task: every other one would carry a field it never reads,
   * and the catalogue would be fetched by a session that never opens the
   * drawer. The reading is started here, as the context is asked for, which is
   * what makes the lists fill in while the form is open.
   */
  private predictContext(task: AnalysisTask | undefined, uri: string, memoryKey?: string): { predict?: PredictContext } {
    if (task?.venue !== 'predict') return {}
    const predictor = this.predicting()
    // The form's own answers: the drawer writes them to this session's memory on
    // every edit (`AnalysisDrawer.onParams`), which is what makes the catalogue
    // follow the address as it is typed.
    const params = { ...defaultParams(task.params), ...(recallParams(memoryKey ?? uri, task.id) ?? {}) }
    // The task's id as well as its answers: a per-model task names its own
    // checkpoint, so the catalogue is read for *that* model rather than for
    // whatever a dropdown last held (§34.21).
    predictor.follow(params, task.id)
    return { predict: predictor.context(params, task.id) }
  }

  /** The Predicted card's lines, one per open model, for the column. */
  predictedNotes(): string[] {
    return this.predictor?.notes() ?? []
  }

  /** The open contact model, for the map's lower triangle (§34.14). */
  contactModel(): { set: string; title: string; space: PredictSpace; symmetric: boolean } | null {
    return this.predictor?.contactModel() ?? null
  }

  /** The reference a contact model was opened over (§34.15). */
  predictReference(set: string): Array<{ name: string; length: number }> | null {
    return this.predictor?.referenceOf(set) ?? null
  }

  /** A contact model's bin, which is its map's resolution (§34.15). */
  predictBin(set: string): number | null {
    return this.predictor?.binOf(set) ?? null
  }

  /** The predict session itself, for the square that draws a predicted map. */
  predictSession(): PredictSession | null {
    return this.predictor?.session() ?? null
  }

  /** Let the model and its worker go with the session. */
  async closePredictions(): Promise<void> {
    const predictor = this.predictor
    this.predictor = null
    await predictor?.destroy()
  }

  /**
   * Build, refresh or drop the analysis surfaces to match what is open.
   *
   * Called after every view mount, because two of the four things a task needs
   * are properties of the picture rather than of the file: the framing it will
   * be a record of, and whether there is a block in memory cheap enough to hand
   * over instead of re-reading (§18.3, §18.4). A table view has neither, and the
   * panel has to be able to say so.
   *
   * The workspace itself outlives a navigation — it holds a worker and possibly
   * a running job, and §18.3 is explicit that a job survives clicking a
   * chromosome — so it is built once per file and only *refreshed* here.
   */
  sync(): void {
    // Keyed on the *context* rather than on a file, because a 1D browser session
    // has no file and still has three tasks it can run (§5.8). What decides the
    // column is whether there is anything at all to analyse.
    if (this.context() === null) {
      this.workspace?.destroy()
      this.workspace = null
      this.session.setAnalysis([])
      this.session.drawerHost.replaceChildren()
      return
    }
    if (this.workspace === null) {
      void this.load()
      return
    }
    this.paint(this.workspace)
  }

  /**
   * Fetch the analysis surfaces, the first time a file is open.
   *
   * A dynamic import, in the idiom `ui/FilePicker.ts` already uses for the S3
   * buckets card, and for a reason §18.3 states about the *worker* and which is
   * no less true of the *bundle*: a reader who never opens the panel should pay
   * nothing for it. Statically imported, the drawer, the plot renderers, the
   * form and the two writers were 75 kB of the main chunk — a quarter of it —
   * carried by every session including the ones that only ever look at a map.
   *
   * The cost is that the column appears a frame or two after the view. That is
   * the right trade here: the panel is not what a reader is looking at when a
   * file opens, and nothing else waits on it.
   */
  private async load(): Promise<void> {
    if (this.loading) return
    this.loading = true
    try {
      const { AnalysisWorkspace } = await import('../analysis/workspace')
      // Everything below is re-checked because an await is a gap: the tab may
      // have been closed, or the file replaced, while the chunk was in flight.
      if (this.session.destroyed || this.context() === null || this.workspace !== null) return
      this.workspace = new AnalysisWorkspace(this.workspaceHost())
      // The workspace brings its own carried rows back through the same `begin`
      // an import goes through, so they arrive on the lead like everything else
      // — and a computed row's map is exactly the fact a batch existed to
      // record. The snapshot is still here, so it is applied again over what the
      // workspace has just added ({@link Session.adoptCarriedLanes}).
      this.session.adoptCarriedLanes()
      this.paint(this.workspace)
    } catch {
      // A chunk that will not load is a viewer with no Analysis column, which
      // is a state the shell already handles — every other panel can be absent
      // too. Not worth an error screen over a feature nothing else depends on.
    } finally {
      this.loading = false
    }
  }

  private paint(analysis: AnalysisWorkspace): void {
    analysis.refresh()
    // The column carries the list; the drawer floats over the body and is the
    // shell's to place, which is why the two are separate hosts.
    this.session.setAnalysis(analysis.hasTasks ? [analysis.panelEl] : [])
    this.session.drawerHost.replaceChildren(analysis.drawerEl)
  }

  /** The callbacks `AnalysisWorkspace` reads the session through. */
  private workspaceHost(): AnalysisWorkspaceHost {
    return {
      memoryKey: (uri) => this.session.memoryKey(uri),
      source: (task) => {
        const starred = this.starredFacts(task)
        if (starred !== null) {
          // At the deck's resolution on its own ladder, as it is drawn (§16.2).
          const at = this.starredAt(starred, task?.id)
          return {
            uri: at?.uri ?? starred.uri,
            source: starred.source,
            ...cellsOfMap(starred.info),
            ...binningOfMap(starred.info),
            ...(this.session.deck.grid?.starredPanel?.resampleTarget() ?? {}),
            ...(this.session.deck.grid?.starredPanel?.weightTarget() ?? {}),
            // What a plain Run names the map it measured (§16.10), as a batch
            // names each of its maps (`readyTargets`).
            label: this.session.mapLabel(starred.uri),
          }
        }
        const file = this.session.file
        if (file !== null) {
          // The ticked cells, so a task measures the map that is drawn rather
          // than the pseudo-bulk of every cell in the file (§3.8). The analysis
          // worker mounts the file for itself and would otherwise have no way to
          // know a selection exists.
          // At the resolution the task reads (§18.4), which may be another
          // entry of the ladder than the one open.
          const at = this.at(task?.id)
          return {
            uri: at?.uri ?? file.uri,
            source: file.source,
            ...cellsOfMap(file.info),
            ...weightOfMap(file.info),
            ...binningOfMap(file.info),
            ...this.session.resampleOf(this.session.reader),
            ...(this.session.lens === null ? {} : { edit: this.session.lens.edit }),
            // …and through the curation of its binning (§33.4).
            ...(this.session.curationDrawn === null ? {} : { curation: this.session.curationDrawn }),
            label: this.leadLabel(file.uri, at?.uri),
          }
        }
        // **The genome, where there is no map.** Three tasks run entirely on
        // loaded tracks and a 1D browser session is exactly where a reader has
        // the tracks and not the matrix (§18.3) — `context` says so and
        // builds them a context, and the runner answers a missing framing with
        // one over the tracks. This was the last line still assuming a matrix:
        // with none, every one of the three failed as *nothing is open*, in the
        // session shape they were written for.
        //
        // Nothing mounts this. A track-only chain never opens a file in the
        // analysis worker (`AnalysisRunner.mount`), so what the pair is for is
        // the record: a result names the file it is a measurement of, and here
        // that is the genome the tracks were loaded against.
        const assembly = this.session.assembly
        const source = this.session.assemblySource
        return assembly === null || source === null
          ? null
          : { uri: assembly.uri, source }
      },
      context: (task) => this.context(task),
      // Read fresh on every call rather than cached: `Run` takes the framing at
      // the instant it is pressed, and a cached one would be a record of
      // wherever the reader happened to be when the drawer opened.
      framing: () => {
        const starred = this.session.deck.grid?.starredPanel ?? null
        if (starred !== null) {
          const facts = starred.analysisFacts()
          // On the grid a run of the task open in the drawer reads it at (§16.2).
          const at = facts === null ? null : this.starredAt(facts, this.workspace?.openTask ?? undefined)
          const framed =
            facts === null ? null : (starred.map?.analysisFraming(at?.uri ?? facts.uri, at?.grid ?? null) ?? null)
          return this.session.withEditOf(
            withCircularNames(
              framed,
              this.session.circularStore()?.list() ?? [],
              this.session.originStore()?.record() ?? {},
            ),
          )
        }
        const file = this.session.file
        const panel = this.session.current?.panel
        return file === undefined || file === null || panel === undefined
          ? null
          : this.session.withEditOf(
              withCircularNames(
                // At the resolution the task open in the drawer reads (§18.4):
                // the framing a run of it is a record of.
                this.leadFraming(panel, file.uri, this.workspace?.openTask ?? undefined),
                this.session.circularStore()?.list() ?? [],
                this.session.originStore()?.record() ?? {},
              ),
            )
      },
      block: () => {
        const starred = this.session.deck.grid?.starredPanel ?? null
        if (starred !== null) return starred.map?.analysisBlock() ?? null
        return this.leadBlock(this.session.current?.panel, this.at(this.workspace?.openTask ?? undefined))
      },
      resolutions: (task) => this.resolutions(task),
      chooseResolution: (task, binsize) => this.chooseResolution(task, binsize),
      store: () => this.session.annotations?.store ?? null,
      // The same object both surfaces draw groups from, so a suggestion a task
      // makes about its own set (§18.11) means the same thing beside the map and
      // in the 1D browser.
      groups: () => this.session.annotations?.groups ?? null,
      // The one result that goes to a table rather than to the drawer (§3.8).
      cellMeasurements: (uri, table) => this.session.adoptCellMeasurements(uri, table),
      // The origins an Origin and terminus run placed, into the declarations.
      originsFound: (uri, origins) => this.session.adoptOrigins(uri, origins),
      // The star, so a measurement lands on the picture it was measured from.
      targetMap: () => this.session.deck.grid?.starredMap ?? LEAD_MAP,
      // A deck the reader has left with no map starred names no one map for a
      // task that reads one, and none is guessed for them (§18.1): every map is
      // run on at once instead, which needs two of them. With one, there is no
      // batch to offer, and nothing that reads a map runs. The 1D tasks read
      // only the tracks, and the column and drawer let them by either way.
      blocked: () => (this.unstarredMaps() === 1 ? NO_STAR_TASKS : null),
      batchOnly: () => (this.unstarredMaps() > 1 ? NO_STAR_BATCH : null),
      /**
       * Every map on screen that can be run against **right now**, lead first.
       *
       * A companion appears once it has read the two tables an analysis needs,
       * and the read is kicked off here. That makes this the *synchronous*
       * answer — what the drawer can price, order results by and find the star
       * in — and it is deliberately not what a batch runs on: see
       * {@link allTargetsReady}, which waits.
       */
      allTargets: () => this.readyTargets({ start: true }),
      /**
       * The same list, once every map still opening has answered.
       *
       * This is what **Run on all maps** goes through, and it exists because the
       * synchronous answer above quietly ran on fewer maps than the button said.
       * A companion is a file and a worker: it opens to draw a picture, and the
       * two tables an analysis needs are a further pair of reads only a starred
       * or batched panel ever makes (`panels/MapPanel.ts`). So on a freshly
       * opened deck the first press found three of four ready, ran three, and
       * left the fourth reading — with nothing on screen saying so, since the
       * result that never came looks exactly like the result of a task that had
       * nothing to say. Pressing again worked, which made it look like the file.
       *
       * Awaited rather than polled, and every panel at once rather than in turn:
       * these are two small reads per file against workers that already exist.
       * A panel that *cannot* answer — a refusal, a file that will not open —
       * settles without facts and is simply not in the list, which is the same
       * answer it gave before and the one its own note already explains.
       */
      allTargetsReady: async () => {
        await Promise.all(
          (this.session.deck.grid?.analysable() ?? [])
            .filter(({ panel }) => panel.analysisFacts() === null)
            .map(({ panel }) => panel.prepareAnalysis(() => this.workspace?.refresh())),
        )
        if (this.session.destroyed) return []
        return this.readyTargets({ start: false })
      },
      /**
       * How many maps a batch will *end up* covering, ready or not.
       *
       * What the button counts, and not `allTargets().length`: a deck of four
       * with one still opening offered "run on all 3 maps" and then ran four,
       * which is the button lying about the smaller number rather than the
       * larger. Every map in the grid is going to be run on — {@link
       * allTargetsReady} waits for them — so every map in the grid is counted.
       */
      targetCount: () =>
        (this.session.file === null ? 0 : 1) + (this.session.deck.grid?.analysable().length ?? 0),
      annotations: () => this.session.annotations?.client ?? null,
      // A task of the predict venue runs here on the page (§34.7): the model
      // worker's session, the window cache and the annotation store are the
      // page's, and the runner holds this exactly as it holds the two clients.
      predict: (task, params, onProgress, cancelled, framing) =>
        this.predicting().run(task, params, onProgress, cancelled, framing),
      cancelPrediction: () => this.predictor?.cancel(),
      // One predicted row's numbers, out of the cache rather than the lane
      // (§34.6). `predictor` and not `predicting()`: an export of a row whose
      // model is not open has nothing to read, and opening one to find that
      // out would fetch sixty megabytes to answer *nothing yet*.
      exportPredicted: async (rowId, onProgress) =>
        (await this.predictor?.exportRow(rowId, onProgress)) ?? null,
      // Taken rather than read: the rows belong to the first workspace built
      // after the switch, and a second one — a later navigation, a reload of the
      // chunk — must not be handed the same numbers again under ids the store
      // already holds.
      carried: () => {
        const rows = this.session.carriedAnalysis ?? []
        this.session.carriedAnalysis = null
        return rows
      },
      contigs: (task) =>
        (this.context(task)?.contigs ?? []).map((contig) => ({
          name: contig.name,
          startBin: contig.startBin,
          bins: contig.bins,
          length: contig.length,
        })),
      changed: () => {
        this.session.setAnalysis(this.workspace?.hasTasks === true ? [this.workspace.panelEl] : [])
      },
    }
  }

  /**
   * How many maps a deck with **no map starred** has, or `0` — no deck, or a
   * star on one of its maps (§18.1). Counted as the batch button counts them
   * ({@link targetCount}): every map in the grid, ready or still opening.
   */
  private unstarredMaps(): number {
    const deck = this.session.deck.grid
    if (deck === null || deck.starredMap !== null) return 0
    return (this.session.file === null ? 0 : 1) + deck.analysable().length
  }

  /**
   * The starred companion's facts, or `null` when the star is on the lead.
   *
   * The star (§18.2) says which picture an analysis reads, and it is a second
   * idea from the lead on purpose: the lead is what the *session* is of — the
   * breadcrumb, the tables, the tracks — and it does not move. What a deck is
   * often for is the other question, four replicates on screen and *this* one to
   * measure, and answering that by changing the session's subject would rewrite
   * half the furniture to run a P(s).
   *
   * `null` while a freshly starred panel is still fetching its tables, which the
   * Analysis column reads as "no context" for the frame or two it takes — the
   * honest answer, since the alternative is pricing a task against the lead
   * under a star that says otherwise.
   *
   * And `null` for a task that reads no map, whichever map is starred (§18.1).
   * A 1D task reads the session's tracks, and is framed, priced and laid out on
   * the session's own map: with the star's, moving the star changed the
   * sequences it offered and the grid its lanes were cut on — two answers to
   * one question, under a Run that says the star is nothing to it.
   */
  private starredFacts(task?: AnalysisTask): AnalysisFacts | null {
    if (task !== undefined && !readsMap(task)) return null
    return this.session.deck.grid?.starredPanel?.analysisFacts() ?? null
  }

  /**
   * Every map on screen **except the one a context is about** — the star — for a
   * task that compares two files (§18.1); a map cannot be a peer of itself.
   *
   * A map counts **once its file has opened**: its name, its address and its
   * bin size are all a peer is asked for, and a companion has them as soon as it
   * has drawn. The two tables a run also reads are asked for here as well, once
   * per panel and as `readyTargets` asks, since a companion reads them only when
   * asked and nothing asked until a batch or a star did — so a deck of two
   * offered Reproducibility as *waiting for a second map*. A run waits for them
   * (`AnalysisRunner`'s inputs, through `allTargetsReady`), so the first one in a
   * fresh deck finds every map rather than none.
   *
   * The lead is one of them whenever the star is on a companion: it is a map on
   * screen like the others, and the runner already compares it. Each is named
   * what the reader calls it (§16.10).
   *
   * **The map the context is about is left out by which cell it is, not by its
   * address** — `self` is the starred companion, or `null` for the lead — as
   * the runner leaves out the job's own target by its map. By address, a deck
   * holding one file twice priced a run of one map fewer than it ran, and a
   * star on the copy of the lead's file found neither of them (§18.8).
   */
  private peersOf(self: MapPanel | null, taskId?: string): PeerFacts[] {
    const file = this.session.file
    // At the resolution the task reads, as a task on the lead itself reads it.
    const at = this.at(taskId)
    const lead =
      file === null
        ? null
        : {
            label: this.session.mapLabel(file.uri),
            uri: at?.uri ?? file.uri,
            binsize: at?.grid.binsize ?? file.info.binsize ?? 0,
          }
    // Every other map at the deck's resolution, on its own ladder (§16.2).
    const binsize = this.deckBinsize(taskId)
    const companions = (this.session.deck.grid?.analysable() ?? []).map(({ panel }) => {
      if (panel.analysisFacts() === null) void panel.prepareAnalysis(() => this.workspace?.refresh())
      const info = panel.openInfo ?? panel.analysisFacts()?.info ?? null
      if (info === null) return { panel, peer: null }
      const on = onLadder(panel.uri, info, binsize)
      return {
        panel,
        peer: {
          label: this.session.mapLabel(panel.uri),
          uri: on?.uri ?? panel.uri,
          binsize: on?.binsize ?? info.binsize ?? 0,
        },
      }
    })
    return comparedWith(self, lead, companions)
  }

  /**
   * The bin size a task reads **every map of the deck** at (§16.2, §18.4): the
   * first map's — its *Resolution* row's, else the one picked, else the rung it
   * is open at. A map beside it is read there on its own ladder ({@link
   * onLadder}), as it is drawn there: it was the rung each companion happened
   * to open at, so a batch run after a pick read the first map at the pick and
   * the others where they had opened, and Reproducibility refused the pair.
   */
  private deckBinsize(taskId: string | undefined): number | undefined {
    const file = this.session.file
    if (file === null) return undefined
    return this.at(taskId)?.grid.binsize ?? file.info.binsize ?? undefined
  }

  /**
   * The grid a task on the **starred companion** reads (§16.2, §18.4): the
   * deck's resolution on its ladder, laid out from its sequences as the first
   * map's is ({@link Session.analysisAt}); `null` at the rung it is open at.
   */
  private starredAt(
    facts: AnalysisFacts,
    taskId: string | undefined,
  ): { uri: string; nBins: number; grid: AnalysisGrid } | null {
    const at = onLadder(facts.uri, facts.info, this.deckBinsize(taskId))
    if (at === null) return null
    const lengths = facts.contigs.table.data['length']
    if (lengths === undefined || Array.isArray(lengths)) return null
    const sizes = lengths as ArrayLike<number>
    const open = facts.info.binsize ?? 0
    const own = offsetsOf(sizes, open)
    if (own[own.length - 1] !== facts.info.nBins) return null
    return { uri: at.uri, ...analysisGridOf(sizes, at.rung, at.factor) }
  }

  /**
   * The resolution each task was given on its *Resolution* row (§18.4), by task
   * id, for the file `held` names: another file's rungs are another ladder, so
   * a choice is put down with the file it was made on.
   */
  private readonly chosen = new Map<string, number>()
  private chosenOn = ''

  /** The resolution task `taskId` was given, where it was given one. */
  private chosenFor(taskId: string | undefined): number | undefined {
    const uri = this.session.file?.uri ?? ''
    if (uri !== this.chosenOn) {
      this.chosen.clear()
      this.chosenOn = uri
    }
    return taskId === undefined ? undefined : this.chosen.get(taskId)
  }

  /**
   * The grid a task on the lead reads ({@link Session.analysisAt}): the one its
   * *Resolution* row was given, else the one picked in the crumb row, else —
   * `null` — the open map's own bins.
   */
  private at(taskId: string | undefined): ReturnType<Session['analysisAt']> {
    return this.session.analysisAt(this.chosenFor(taskId))
  }

  /**
   * What a run on the lead is called: the name the reader gave the map, else
   * the file and the rung the run reads — `sample.mcool · 25 kb`, not the rung
   * the file happens to be open at. Said in words: a rung is no part of a
   * file's name any more (`fileLabel`), and `::25000` was the address's way of
   * saying it.
   */
  private leadLabel(open: string, read: string | undefined): string {
    const named = this.session.mapLabel(open)
    if (named !== fileLabel(open)) return named
    const uri = read ?? open
    const rung = entryLabel(uri)
    return rung !== undefined && /^\d+$/.test(rung)
      ? `${fileLabel(uri)} · ${resolutionLabel(Number(rung))}`
      : fileLabel(uri)
  }

  /** The lead's framing, on the grid task `taskId` reads ({@link at}). */
  private leadFraming(panel: MatrixPanel, open: string, taskId: string | undefined): AnalysisFraming | null {
    const at = this.at(taskId)
    return panel.analysisFraming(at?.uri ?? open, at?.grid ?? null)
  }

  /**
   * The block on screen, lent to a task on the lead where it is on the grid
   * the task reads: from that rung, and never at a resolution the reader added
   * — the runner reads the map summed (§3.4), and the block drawn is another
   * sum of it.
   */
  private leadBlock(panel: MatrixPanel | null | undefined, at: ReturnType<Session['analysisAt']>): BlockInput | null {
    if (panel === undefined || panel === null) return null
    if (at !== null && at.grid.derived !== null) return null
    return at === null ? panel.analysisBlock() : panel.analysisBlock(at.grid.rung)
  }

  /**
   * A task's *Resolution* row (§18.4): every rung of the lead's ladder a task
   * can be framed at, and the one it reads now. Only on the lead — a deck's
   * other maps are read at their own rung — and only where there is a choice.
   */
  private resolutions(task: AnalysisTask): TaskResolutions | null {
    if (!readsMap(task)) return null
    if ((this.session.deck.grid?.starredPanel ?? null) !== null) return null
    const file = this.session.file
    const open = file?.info.binsize ?? 0
    if (file === null || file.info.pairs !== undefined || !(open > 0)) return null
    const options = this.session
      .analysisLadder()
      .filter((rung) => rung.binsize === open || this.session.analysisAt(rung.binsize) !== null)
      .map((rung) => ({
        binsize: rung.binsize,
        label: resolutionLabel(rung.binsize) + (rung.derived === undefined ? '' : '*'),
        title:
          rung.derived === undefined
            ? `${rung.binsize.toLocaleString('en-US')} bp per bin`
            : `${rung.binsize.toLocaleString('en-US')} bp per bin — ${rung.derived.factor} of the ` +
              `${rung.derived.from.binsize.toLocaleString('en-US')} bp bins added up`,
      }))
    if (options.length < 2) return null
    const value = this.chosenFor(task.id) ?? this.session.pickedResolution()?.binsize ?? open
    return { options, value: options.some((option) => option.binsize === value) ? value : open }
  }

  /**
   * The reader chose `binsize` on a task's *Resolution* row: that task is read
   * at it from now on, on this file; the one it would have read anyway is no
   * choice, and is forgotten so the task follows the crumb row again.
   */
  private chooseResolution(task: AnalysisTask, binsize: number): void {
    this.chosenFor(task.id)
    const standing = this.session.pickedResolution()?.binsize ?? this.session.file?.info.binsize
    if (binsize === standing) this.chosen.delete(task.id)
    else this.chosen.set(task.id, binsize)
    this.workspace?.refresh()
  }

  /**
   * The maps a task can run against, as the runner's targets.
   *
   * One list built two ways, which is the point of the parameter: the
   * synchronous caller wants whatever is ready *and* wants the rest to start
   * reading, and the awaiting one has already waited and must not kick off a
   * second round of the same reads. Both give the maps in the grid's order,
   * which is the order a reader looking at the grid expects a batch to follow.
   */
  private readyTargets(options: { start: boolean }): RunTarget[] {
    const out: RunTarget[] = []
    const file = this.session.file
    let lead: RunTarget | null = null
    if (file !== null) {
      // At the resolution the task in the drawer reads (§18.4).
      const at = this.at(this.workspace?.openTask ?? undefined)
      lead = {
        map: LEAD_MAP,
        uri: at?.uri ?? file.uri,
        source: file.source,
        ...cellsOfMap(file.info),
        ...weightOfMap(file.info),
        ...binningOfMap(file.info),
        ...this.session.resampleOf(this.session.reader),
        ...(this.session.lens === null ? {} : { edit: this.session.lens.edit }),
        ...(this.session.curationDrawn === null ? {} : { curation: this.session.curationDrawn }),
        // What the reader calls it (§16.10), which is what every tab, legend,
        // lane and table a task makes of it is named by — not the file's name,
        // which is only the default a map starts with.
        label: this.leadLabel(file.uri, at?.uri),
      }
    }
    // Every other map at the deck's resolution, on its own ladder (§16.2): summed
    // to it where its file stores a rung that divides it and not the rung itself.
    const binsize = this.deckBinsize(this.workspace?.openTask ?? undefined)
    for (const { map, panel } of this.session.deck.grid?.analysable() ?? []) {
      const facts = panel.analysisFacts()
      if (facts === null) {
        if (options.start) void panel.prepareAnalysis(() => this.workspace?.refresh())
        continue
      }
      const at = onLadder(facts.uri, facts.info, binsize)
      out.push({
        map,
        uri: at?.uri ?? facts.uri,
        ...(at === null || at.factor === 1 ? {} : { coarsen: at.binsize }),
        source: facts.source,
        ...cellsOfMap(facts.info),
        ...binningOfMap(facts.info),
        ...panel.resampleTarget(),
        ...panel.weightTarget(),
        label: this.session.mapLabel(facts.uri),
      })
    }
    // **In the grid's order**, the first map among the others where its cell
    // stands: a batch works through the maps as a reader reads the grid, and
    // the drawer's tabs and the all-maps figures and tables follow this list —
    // so a map moved on the Contact maps card moves there too (§16.9). The
    // companions still reading are left out, and the place is counted among the
    // maps that are in.
    if (lead !== null) {
      const before = this.session.deck.grid?.leadMapIndex ?? 0
      const ahead = (this.session.deck.grid?.analysable() ?? [])
        .slice(0, before)
        .filter(({ map }) => out.some((target) => target.map === map)).length
      out.splice(ahead, 0, lead)
    }
    return out
  }

  /** The file's circular declarations and origins, as a context carries them. */
  private declarations(): { circular: readonly string[]; origins: Record<string, number> } {
    return {
      circular: this.session.circularStore()?.list() ?? [],
      origins: this.session.originStore()?.record() ?? {},
    }
  }

  /**
   * What the panel prices and the form fills its dropdowns from.
   *
   * Rebuilt per call rather than held, and cheaply: it is a walk over the contig
   * table, and the alternative is a cached object that is wrong every time a
   * track is loaded or the map is panned. `analysis/context.ts` does the work.
   *
   * The starred map's, or — for a `task` that reads no map — the session's own
   * ({@link starredFacts}).
   */
  private context(task?: AnalysisTask): AnalysisContext | null {
    const file = this.session.file
    // **A session with no contact map still has a panel.** Three tasks run
    // entirely on loaded tracks — metaplot, track correlation, interval overlap
    // — and a 1D browser session (§5.8) is exactly where a reader has the tracks
    // and not the matrix. Returning `null` here took the whole column away from
    // them, which taught a reader who came in through a bigWig that this app
    // does not compare two of them.
    //
    // The map tasks are not hidden either: they are `waiting`, with a line
    // saying to open a contact map. `hasMap` is what tells them apart, and it
    // stays false here because `nBins` is zero however real the bin size is.
    //
    // The **bin size is not zero**, and it used to be. The zero was safe for as
    // long as the assumption under it held — that nothing producing a per-bin
    // result could be run without a matrix, so no runner would ever see it — and
    // the motif search broke that assumption by answering from the *sequence*,
    // which is present with or without a map. A zero bin size gives every contig
    // zero bins, and a profile registered against that grid is a lane that is
    // permanently empty rather than one that is visibly wrong, which is the
    // failure nothing reports. So a mapless session is given a browsing grid
    // chosen from the assembly's own length ({@link browsingBinsize}); it is a
    // resolution to *draw* at and never a claim that anything was measured at
    // it, which is exactly what `hasMap` remains false to say.
    if (file === null) {
      const assembly = this.session.assembly
      if (assembly === null) return null
      return buildAnalysisContext({
        uri: assembly.uri,
        memoryKey: this.session.memoryKey(assembly.uri),
        layout: 'cool',
        binsize: browsingBinsize(assembly.total),
        nBins: 0,
        hasGenomes: false,
        hasWeights: false,
        scoreColumns: [],
        // The assembly's own sequences, in its own shape, so a region control
        // in a browser session lists what is actually open.
        contigs: {
          length: assembly.contigs.length,
          columns: ['name', 'length'],
          data: {
            name: assembly.contigs.map((contig) => contig.name),
            length: Float64Array.from(assembly.contigs.map((contig) => contig.length)),
          },
        },
        genomes: null,
        displayGenomes: null,
        entries: this.session.annotations?.store.entries ?? [],
        framing: null,
        ...this.predictContext(task, assembly.uri, this.session.memoryKey(assembly.uri)),
        blockLoaded: false,
        blockBytes: 0,
        ...this.declarations(),
      })
    }
    // Every coordinate a *map* analysis produces is arithmetic on a fixed bin
    // grid (§3.3), so a file without one has nothing those tasks can be computed
    // over. A variable-bin file is refused at open long before this, and this is
    // the type being honest about a case the reader has already excluded — the
    // track tasks still apply, so it is a mapless context rather than none.
    // The star, where one has moved: an analysis is priced, framed and run
    // against the picture it points at, and the lead only answers when it is
    // itself the starred map. `entries` stays the session's, because the tracks
    // are the session's however many maps are on screen.
    const starred = this.starredFacts(task)
    const starredPanel = this.session.deck.grid?.starredPanel ?? null
    const info = starred?.info ?? file.info
    const uri = starred?.uri ?? file.uri
    const panel = starred === null ? this.session.current?.panel : (starredPanel?.map ?? undefined)
    // **At the resolution the task reads** (§3.4, §18.4) — its *Resolution*
    // row's, else the one picked — so it is priced, and its bins counted, at
    // that resolution rather than at the rung underneath. Only with the map on
    // screen — a link's `resolution=` carried into the browser draws no map at
    // it, and the tracks there are binned as before.
    // The starred companion's at the deck's resolution on its own ladder (§16.2).
    const at =
      starred !== null
        ? this.starredAt(starred, task?.id)
        : panel !== undefined && panel !== null
          ? this.at(task?.id)
          : null
    const derived = at?.grid.derived ?? null
    const binsize = at?.grid.binsize ?? info.binsize
    if (binsize === null || binsize <= 0) return null
    const declared = this.declarations()
    // The framing a task is **run** on, and so the one that has to carry the
    // declarations: the drawer's header was given them and the run was not, so
    // a circle ticked on the table was still measured as a line (§8.15).
    const framing = this.session.withEditOf(
      withCircularNames(
        panel === undefined || panel === null ? null : panel.analysisFraming(at?.uri ?? uri, at?.grid ?? null),
        declared.circular,
        declared.origins,
      ),
    )
    const block = starred === null ? this.leadBlock(panel, at) : (panel?.analysisBlock() ?? null)
    return buildAnalysisContext({
      uri: at?.uri ?? uri,
      memoryKey: this.session.memoryKey(uri),
      layout: info.layout.kind,
      binsize,
      nBins: at?.nBins ?? info.nBins,
      hasGenomes: info.hasGenomes,
      hasWeights: info.hasWeights,
      scoreColumns: info.scoreColumns,
      contigs: starred === null ? (file.contigs?.table ?? null) : starred.contigs.table,
      genomes: starred === null ? file.genomes.table : (starred.genomes?.table ?? null),
      displayGenomes: starred === null ? file.genomes.display : (starred.genomes?.display ?? null),
      entries: this.session.annotations?.store.entries ?? [],
      framing,
      ...this.predictContext(task, info.uri, this.session.memoryKey(info.uri)),
      blockLoaded: block !== null,
      blockBytes: block === null ? 0 : block.values.byteLength,
      ...declared,
      // The cells of the map the star is on, not of the session's first file: a
      // deck can hold an `.scool` beside a `.cool`, and the per-cell task is
      // offered for whichever one an analysis would be measured against.
      cells: info.cells.length,
      activeCells: info.activeCells.length,
      // By name where a subset is ticked, so the command line the console and
      // the drawer write can say which cells the map was summed from.
      ...(info.cells.length > 0 && info.activeCells.length < info.cells.length
        ? { selectedCells: info.activeCells }
        : {}),
      resolutions: rungsOf(info.entries).map((rung) => rung.binsize),
      // Each at the resolution a run reads it at: on the lead at a resolution the
      // reader added, every map whose bins divide it is summed to it too (§3.4).
      peers: this.peersOf(starred === null ? null : starredPanel, task?.id).map((peer) =>
        derived !== null && peer.binsize > 0 && derived.rung.binsize % peer.binsize === 0
          ? { ...peer, binsize: derived.rung.binsize }
          : peer,
      ),
      // The starred map's import, where it was binned from a `.pairs`: Pairs QC
      // then has its counts already, and asks for no file (§18.8).
      ...(info.pairs === undefined
        ? {}
        : {
            binnedFrom: {
              name: fileBaseLabel(uri),
              orientation: info.pairs.orientation !== null,
            },
          }),
    })
  }

  /**
   * Put the workspace down — its worker, its drawer and any job it was
   * running — for a file, or a tab, that is going.
   */
  drop(): void {
    this.workspace?.destroy()
    this.workspace = null
  }
}
