/**
 * The session's open models, their rows, and what keeps them filling in
 * (§34.4).
 *
 * One of these per session, built on the first run of *Predicted coverage* and
 * closed with the session. It holds an engine per model (`engine.ts`), the rows
 * each made on the Predicted card, and the subscription that hears a lane ask
 * for a window it has not got — which is what makes browsing past a run keep
 * working rather than stopping at the extent somebody chose.
 *
 * **Several models at once, up to {@link MODEL_CAP}.** This used to keep one
 * and close it the moment another checkpoint was run, taking its rows with it,
 * on the argument that a reader comparing two models could run one, export it
 * and run the other. That argument was wrong about what comparing *is*: two
 * tracks are compared by being drawn one above the other, over the same bases,
 * on the same axis — which is what this app does with every other pair of
 * tracks, and what it would not do with the only pair whose difference is the
 * whole question. The ids were already per model (`setIdOf`), the cache is
 * keyed by the model's own digest, and the annotations worker already held a
 * map of sets; only this class insisted on one.
 *
 * The cap is real and not a formality: each open model is its own download,
 * its own worker and its own GPU session. Past it, the **least recently run**
 * goes, with its rows — the reader is told, because a row leaving the card
 * without a word is the kind of silence §8.5 forbids.
 *
 * A second run with a checkpoint already open keeps its engine, adds the rows
 * that are new and computes the windows the extent asks for, which is what
 * makes a second Run over another chromosome cheap.
 */

import type { AnnotationClient } from '../annotations/worker/client'
import type { AnnotationStore } from '../annotations/store'
import { defaultStyle } from '../annotations/types'
import { PredictEngine } from './engine'
import { gridOf } from './grid'
import type { Checkpoint } from './catalogue'
import { coverageSpace } from './model'
import type { PredictSpace } from './model'
import type { PredictModel, PredictUnits } from './model'
import type { PredictedSpan } from './blend'
import { drain, WindowQueue } from './queue'
import { windowsForSquare } from './contacts'
import type { Grid } from './grid'
import { logoIdOf, predictedNote, rowIdOf, setIdOf } from './run'

/** A run's progress, as the drawer shows it. */
export type PredictProgress = (done: number, total: number, note?: string) => void

/** A phase worth naming in the note: anything that took this long or more. */
const WORTH_SAYING = 1.5

/**
 * What opening the model cost, phase by phase, or `null` where it was quick.
 *
 * Quiet about a small model — a second and a half is the floor, and the 19 MB
 * Orca checkpoint never reaches it — and plain about a large one, because the
 * reader who has just waited two minutes at a full progress bar is owed the
 * breakdown rather than a reassurance.
 */
export function openingWords(timings: ReadonlyArray<{ phase: string; seconds: number }> | undefined): string | null {
  if (timings === undefined) return null
  const total = timings.reduce((sum, held) => sum + held.seconds, 0)
  if (!(total >= WORTH_SAYING)) return null
  const said = timings
    .filter((held) => held.seconds >= WORTH_SAYING)
    .map((held) => `${Math.round(held.seconds)} s ${held.phase}`)
  const spent = `Opened in ${Math.round(total)} s`
  return said.length === 0 ? `${spent}.` : `${spent}: ${said.join(', ')}.`
}

/**
 * How many models may be open at once.
 *
 * Four: enough to put a model's answer beside two or three others, which is
 * what a reader asking *which of these is right* needs, and few enough that
 * the cost is legible — four downloads, four workers, four GPU sessions, and
 * four sets of windows against one memory budget.
 */
export const MODEL_CAP = 4

/** What one open model is. */
interface Open {
  checkpoint: Checkpoint
  model: PredictModel
  engine: PredictEngine
  set: string
  sequence: string
  units: PredictUnits
  /** Row id → track name, for every row this set has made. */
  rows: Map<string, string>
  /** Windows a lane has asked of **this** model and it has not made yet. */
  queue: WindowQueue
  /** Whether this model's drain loop is running, so two wants do not start two. */
  filling: boolean
  /** When it was last run or browsed into, so the cap knows which to let go. */
  used: number
  /** The model's own tiling, built once where the model is opened. */
  grid: Grid
  /** Sequence lengths, for the windows a square needs. */
  lengths: Map<string, number>
}

export class PredictSession {
  /**
   * The models that are open, oldest first.
   *
   * A `Map` keyed by set id, which is `predict:<checkpoint>:<reference>`: the
   * same key the annotations worker files its sets under and the same one the
   * rows are named from, so nothing here has to invent an identity.
   */
  private readonly models = new Map<string, Open>()
  private unsubscribe: (() => void) | null = null
  private clock = 0

  constructor(
    private readonly annotations: () => AnnotationClient | null,
    private readonly store: () => AnnotationStore | null,
  ) {}

  /** How many models are open, for the card and the cap. */
  get openCount(): number {
    return this.models.size
  }

  /**
   * What the Predicted card says above its rows: **one line per model**.
   *
   * A line each rather than a sentence listing them, because each names a
   * checkpoint, a track count, a parameter count and the provider it is
   * running on, and four of those read as a paragraph nobody finishes. The
   * rows below say which model each came from in their own summary, so this is
   * the legend and not the only answer.
   */
  notes(): string[] {
    const out: string[] = []
    for (const open of this.models.values()) {
      const said = predictedNote({
        checkpoint: open.checkpoint,
        model: open.model,
        engine: open.engine,
        set: open.set,
        rows: open.rows,
        units: open.units,
      })
      if (said !== null) out.push(said)
    }
    return out
  }

  /** One open model by its checkpoint, for the form's estimate. */
  currentFor(
    checkpointId: string,
  ): { model: PredictModel; checkpoint: Checkpoint; rateMs: number; tile: number } | null {
    for (const open of this.models.values()) {
      if (open.checkpoint.id !== checkpointId) continue
      const grid = gridOf({
        input: open.model.input.length,
        output: open.model.output.length,
        offset: open.model.output.offset,
        bin: open.model.output.bin,
        kind: open.model.output.kind,
      })
      return {
        model: open.model,
        checkpoint: open.checkpoint,
        rateMs: open.engine.measuredRate,
        tile: grid.tile,
      }
    }
    return null
  }

  /**
   * The rate any open model has measured, for an estimate about one that is
   * not open yet.
   *
   * A machine's speed is a fact about the machine more than about the
   * checkpoint, so the newest measured rate beats this app's built-in guess
   * for a model it has never run.
   */
  get measuredRate(): number {
    let rate = 0
    for (const open of this.models.values()) {
      if (open.engine.measuredRate > 0) rate = open.engine.measuredRate
    }
    return rate
  }

  /** The model a row belongs to, or `null` for a row this session did not make. */
  private ownerOf(rowId: string): Open | null {
    for (const open of this.models.values()) {
      if (open.rows.has(rowId)) return open
    }
    return null
  }

  /**
   * Open a model against a reference, or keep the one that is open.
   *
   * Returns the set it opened — which the caller names when it adds rows or
   * runs an extent, now that several may be open — and what the session will
   * say about it: the provider it runs on, and the sentence where a provider
   * was dropped for disagreeing (§34.5).
   */
  async start(
    checkpoint: Checkpoint,
    model: PredictModel,
    sequence: { id: string; label: string },
    contigs: Array<{ name: string; length: number }>,
    circular: readonly string[],
    units: PredictUnits,
    onProgress?: PredictProgress,
  ): Promise<{ set: string; notes: string[] }> {
    const client = this.annotations()
    if (client === null) throw new Error('This session has no annotations worker, so it cannot hold predicted tracks.')
    const set = setIdOf(checkpoint.id, sequence.id)
    const notes: string[] = []
    const already = this.models.get(set)
    if (already !== undefined) {
      // The same model on the same reference: keep it, and let the units follow
      // the form, since redrawing in CPM is not a reason to run anything again.
      already.units = units
      already.used = ++this.clock
      await this.applyUnits(already)
      return { set, notes }
    }
    // Room for it, by letting the least recently run go — and saying so,
    // because its rows leave the card with it (§34.4).
    while (this.models.size >= MODEL_CAP) {
      let oldest: Open | null = null
      for (const open of this.models.values()) {
        if (oldest === null || open.used < oldest.used) oldest = open
      }
      if (oldest === null) break
      notes.push(
        `${oldest.checkpoint.title} was closed to make room — ${MODEL_CAP} models are as many as ` +
          'one session holds at once. Its rows have gone; run it again to bring them back.',
      )
      await this.closeModel(oldest.set)
    }
    const grid = gridOf({
    input: model.input.length,
    output: model.output.length,
    offset: model.output.offset,
    bin: model.output.bin,
    kind: model.output.kind,
  })
    const reference = await PredictEngine.referenceKeyOf(contigs)
    const engine = new PredictEngine(
      {
        set,
        model,
        grid,
        sequence: sequence.id,
        contigs,
        circular,
        digest: checkpoint.sha256 ?? '',
      },
      client,
      checkpoint.model,
      checkpoint.sha256,
      reference,
    )
    onProgress?.(0, 1, 'fetching the model')
    // **Every wait, named** (§34.18). The download has a percentage; the three
    // that follow it have none, and on a gigabyte of weights they are the
    // longer half, so the worker and the engine send a word instead.
    const info = await engine.open((done, total, note) => {
      if (note !== undefined) {
        onProgress?.(0, 1, note)
        return
      }
      onProgress?.(0, 1, total > 0 ? `fetching the model — ${Math.round((100 * done) / total)} %` : 'fetching the model')
    })
    if (info.note !== undefined) notes.push(info.note)
    notes.push(
      `Predicted on ${info.info.provider === 'webgpu' ? `this machine’s GPU (${info.info.adapter ?? 'WebGPU'})` : 'the processor'}` +
        (info.info.optimisation === 'basic'
          ? ', with the graph optimisation this runtime miscompiles turned off'
          : '') +
        '.',
    )
    // Where the wait went, after the fact. Which phase was the minute differs
    // by model and by machine — Enformer's 989 MB spends it reading the graph,
    // twice over where the GPU is checked — and the reader who waited for it
    // is the one who should be told, not least because the check is the part
    // they could decide to live without.
    const spent = openingWords(info.timings)
    if (spent !== null) notes.push(spent)
    // A contact model makes no set in the annotations worker: its windows are
    // squares that no lane reads, and the page holds them for the map (§34.14).
    if (model.output.kind !== 'matrix') {
      await client.request<'predict-set'>({
      kind: 'predict-set',
      spec: {
        set,
        tracks: model.tracks.length,
        geometry: {
          input: model.input.length,
          output: model.output.length,
          offset: model.output.offset,
          bin: model.output.bin,
        },
        contigs,
        circular: [...circular],
        space: coverageSpace(model),
        scale: [...model.scale],
      },
      })
    }
    this.models.set(set, {
      grid: gridOf({
        input: model.input.length,
        output: model.output.length,
        offset: model.output.offset,
        bin: model.output.bin,
        kind: model.output.kind,
      }),
      lengths: new Map(contigs.map((contig) => [contig.name, contig.length])),
      checkpoint,
      model,
      engine,
      set,
      sequence: sequence.id,
      units,
      rows: new Map(),
      queue: new WindowQueue(),
      filling: false,
      used: ++this.clock,
    })
    // One subscription for every model: the message names the set it is about,
    // and a listener per model would mean a listener left behind by every
    // model that closed.
    this.unsubscribe ??= client.onWants((wantedSet, contig, windows) => {
      const open = this.models.get(wantedSet)
      if (open === undefined) return
      void this.fill(open, contig, windows)
    })
    return { set, notes }
  }

  /** Make a row for each track asked for, on the Predicted card. */
  async addRows(
    set: string,
    tracks: readonly string[],
    colourOf: (track: string) => string,
    logos = false,
  ): Promise<void> {
    const open = this.models.get(set) ?? null
    const store = this.store()
    const client = this.annotations()
    if (open === null || store === null || client === null) return
    // Rows for tracks nobody asked for this time go, so a second run with
    // fewer ticked leaves the card showing what was asked for.
    for (const [id, track] of [...open.rows]) {
      if (tracks.includes(track) && (logos || !id.endsWith(':logo'))) continue
      store.remove(id)
      open.rows.delete(id)
    }
    for (const track of tracks) {
      const index = open.model.tracks.indexOf(track)
      if (index < 0) continue
      const id = rowIdOf(open.set, track)
      open.rows.set(id, track)
      if (store.byId(id) === undefined) {
        const colour = colourOf(track)
        store.begin({
          card: 'predicted',
          kind: 'track',
          id,
          label: track,
          source: {
            kind: 'computed',
            name: track,
            task: 'predicted',
            recipe: { checkpoint: open.checkpoint.id, catalogue: open.checkpoint.catalogue, track },
            framing: open.checkpoint.title,
          },
          style: { ...defaultStyle('track', colour), mode: 'area' },
        })
      }
      await client.request<'predict-row'>({
        kind: 'predict-row',
        entry: id,
        row: { set: open.set, track: index, units: open.units },
      })
      const description = open.model.descriptions[track]
      store.update(id, {
        status: 'ready',
        summary:
          `${open.checkpoint.title}${description === undefined ? '' : ` · ${description}`}`,
        revision: (store.byId(id)?.revision ?? 0) + 1,
      })

      // The logo under it, where attribution was asked for (§34.13). Drawn as
      // bars from zero rather than filled to the axis, because a score is
      // signed: a base can hold the signal down as well as up, and an area
      // chart of a signed quantity reads as though the negatives were absences.
      if (!logos) continue
      const logoId = logoIdOf(open.set, track)
      open.rows.set(logoId, track)
      if (store.byId(logoId) === undefined) {
        store.begin({
          card: 'predicted',
          kind: 'track',
          id: logoId,
          label: `${track} · attribution`,
          source: {
            kind: 'computed',
            name: `${track} · attribution`,
            task: 'predicted',
            recipe: {
              checkpoint: open.checkpoint.id,
              catalogue: open.checkpoint.catalogue,
              track,
              attribution: true,
            },
            framing: open.checkpoint.title,
          },
          style: { ...defaultStyle('track', colourOf(track)), mode: 'bar' },
        })
      }
      await client.request<'predict-row'>({
        kind: 'predict-row',
        entry: logoId,
        row: { set: open.set, track: index, units: open.units, attribution: true },
      })
      store.update(logoId, {
        status: 'ready',
        summary: `how much each base of the scored region holds ${track} up — mutagenesis, in CPM`,
        revision: (store.byId(logoId)?.revision ?? 0) + 1,
      })
    }
  }

  /**
   * Score a region's bases for every track of a model (§34.13).
   *
   * One run, every track: the mutants go through the model once and it answers
   * for all of them, so this takes no track argument. The scores go to the
   * annotations worker, where the logo rows read them, and the extent comes
   * back so the caller can say what was scored.
   */
  async attribute(
    set: string,
    region: { contig: string; start: number; end: number },
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ contig: string; start: number; end: number; peak: number } | string> {
    const open = this.models.get(set)
    if (open === undefined) return 'No model is open.'
    const client = this.annotations()
    if (client === null) return 'The annotations worker is not running.'
    open.used = ++this.clock
    const answer = await open.engine.attribute(region, onProgress)
    if (typeof answer === 'string') return answer
    await client.request<'predict-attribution'>({
      kind: 'predict-attribution',
      set: open.set,
      attribution: answer.attribution,
    })
    // **Then tell the rows their data changed.** A logo row is made before the
    // scores exist — the run makes the rows, predicts, and only then scores —
    // so a lane that drew it in between has cached the empty answer and will
    // not ask again by itself. The revision is the store's own way of saying a
    // row's values are not what they were, and it is what makes the second and
    // later logos fill in rather than sit at *fetching* for good.
    const store = this.store()
    if (store !== null) {
      for (const id of open.rows.keys()) {
        if (!id.endsWith(':logo')) continue
        store.update(id, { revision: (store.byId(id)?.revision ?? 0) + 1 })
      }
    }
    this.bump(open)
    let peak = 0
    for (const score of answer.attribution.scores) {
      const size = Math.abs(score)
      if (size > peak) peak = size
    }
    return {
      contig: answer.attribution.contig,
      start: answer.attribution.start,
      end: answer.attribution.start + answer.attribution.length,
      peak,
    }
  }

  /** Make the windows of an extent exist, with progress and a Stop. */
  async predict(
    set: string,
    extent: ReadonlyArray<{ contig: string; windows: number[] }>,
    onProgress: PredictProgress,
  ): Promise<{ computed: number; cached: number; gaps: number }> {
    const open = this.models.get(set)
    if (open === undefined) throw new Error('No model is open.')
    open.used = ++this.clock
    const total = extent.reduce((count, piece) => count + piece.windows.length, 0)
    let done = 0
    // Read before and after: a window of the extent the reader is looking at is
    // often made by the lane's own ask and waited for by this one, and a report
    // that counted only what *this* call made would say nothing happened
    // (`PredictEngine.tally`).
    const before = open.engine.counts()
    for (const piece of extent) {
      await open.engine.ensureWindows(piece.contig, piece.windows, (made) => {
        onProgress(done + made, total, piece.contig)
      })
      done += piece.windows.length
      onProgress(done, total, piece.contig)
    }
    const after = open.engine.counts()
    this.bump(open)
    return {
      computed: after.computed - before.computed,
      cached: after.cached - before.cached,
      gaps: after.gaps - before.gaps,
    }
  }

  /**
   * One predicted row as the stretches a file is written from (§34.6).
   *
   * `null` where the row is not one of this session's — a set closed, a
   * workspace restored against another model — which is the moment between a
   * row going and its card noticing.
   */
  async exportRow(
    rowId: string,
    onProgress?: (done: number, total: number, contig: string) => void,
  ): Promise<{ spans: PredictedSpan[]; track: string; units: PredictUnits; model: PredictModel; checkpoint: Checkpoint } | null> {
    const open = this.ownerOf(rowId)
    if (open === null) return null
    const track = open.rows.get(rowId)
    if (track === undefined) return null
    const at = open.model.tracks.indexOf(track)
    if (at < 0) return null
    const spans = await open.engine.exportTrack(at, open.units, onProgress)
    return { spans, track, units: open.units, model: open.model, checkpoint: open.checkpoint }
  }

  /**
   * The predicted squares covering a stretch, for the map to draw (§34.14).
   *
   * Returns the grid they are on with them, because a square is read against
   * that grid: which windows exist, how far one reaches, and where each cell
   * of a view falls inside them. `null` where this set is not a contact
   * model's, which is every other model in the catalogue.
   */
  async contacts(
    set: string,
    contig: string,
    start: number,
    end: number,
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ grid: Grid; held: Map<number, Float32Array> } | null> {
    const open = this.models.get(set)
    if (open === undefined || open.model.output.kind !== 'matrix') return null
    open.used = ++this.clock
    const length = open.lengths.get(contig) ?? 0
    if (length <= 0) return null
    const windows = windowsForSquare(open.grid, length, start, end)
    const held = await open.engine.contacts(contig, windows, onProgress)
    this.bump(open)
    return { grid: open.grid, held }
  }

  /**
   * The most recently used contact model, where one is open (§34.14).
   *
   * The most recent rather than the first, by the same clock the cap evicts
   * on: a reader who opens a second contact model means the second one, and
   * there is one lower triangle to put it in.
   */
  contactModel(): { set: string; title: string; space: PredictSpace; symmetric: boolean } | null {
    let best: { set: string; title: string; space: PredictSpace; symmetric: boolean; used: number } | null = null
    for (const open of this.models.values()) {
      if (open.model.output.kind !== 'matrix') continue
      if (best === null || open.used > best.used) {
        best = {
          set: open.set,
          title: open.checkpoint.title,
          space: open.model.output.space,
          symmetric: open.model.output.symmetric === true,
          used: open.used,
        }
      }
    }
    if (best === null) return null
    const { used: _used, ...rest } = best
    return rest
  }

  /**
   * The reference a set was opened over, as a predicted map's bin table (§34.15).
   *
   * In the order the model was given them, which is the order the map's bins
   * run in: a bin index is only a position if the table it indexes is the one
   * the picture was drawn from.
   */
  referenceOf(set: string): Array<{ name: string; length: number }> | null {
    const open = this.models.get(set)
    if (open === undefined) return null
    return [...open.lengths].map(([name, length]) => ({ name, length }))
  }

  /** The bases one of a set's output values covers: a predicted map's resolution. */
  binOf(set: string): number | null {
    return this.models.get(set)?.model.output.bin ?? null
  }

  /** Whether this set's model answers with a contact map rather than tracks. */
  isContactModel(set: string): boolean {
    return this.models.get(set)?.model.output.kind === 'matrix'
  }

  /** Stop every run; the windows already made stay. */
  cancel(): void {
    for (const open of this.models.values()) open.engine.cancel()
  }

  /**
   * A lane asked for windows the set has not got: make them, then redraw.
   *
   * **Queued, never dropped.** This used to return while another fill was in
   * flight, on the argument that the next frame would ask again. It does not:
   * the worker records a window the moment it posts it (`predicted.ts`'s
   * `asked`) and will not post it again for a few seconds, so a batch
   * refused here was a batch nobody asked for twice. Scrolling raises wants
   * faster than a fill completes, so every refusal left a stretch of lane
   * permanently blank between two that had filled — the gaps in a dragged
   * view. Now the windows go into a queue and the drain runs until it is
   * empty, which is also what lets the worker's record stay true: everything
   * posted arrives, as values or as a gap, and clears itself.
   *
   * The queue is bounded (`queue.ts`), and it is the **oldest** that go when it
   * is full: those are the windows furthest behind a moving view, and the
   * worker asks again for any of them still on screen.
   */
  private async fill(open: Open, contig: string, windows: number[]): Promise<void> {
    if (windows.length === 0) return
    open.queue.add(contig, windows)
    open.used = ++this.clock
    if (open.filling) return
    open.filling = true
    try {
      await drain(
        open.queue,
        async (next) => {
          await open.engine.ensureWindows(next.contig, next.windows)
        },
        // Re-read each turn: a close between batches must stop this model's
        // drain, and closing one model must not stop another's.
        { open: () => this.models.get(open.set) === open, after: () => this.bump(open) },
      )
    } finally {
      open.filling = false
    }
  }

  /** Tell every row of one set that its values have changed (§18.5). */
  private bump(open: Open): void {
    const store = this.store()
    if (store === null) return
    for (const id of open.rows.keys()) {
      const row = store.byId(id)
      if (row === undefined) continue
      store.update(id, { revision: (row.revision ?? 0) + 1 })
    }
  }

  /** Redraw one model's rows in the units the form now asks for. */
  private async applyUnits(open: Open): Promise<void> {
    const client = this.annotations()
    if (client === null) return
    for (const [id, track] of open.rows) {
      const index = open.model.tracks.indexOf(track)
      if (index < 0) continue
      await client.request<'predict-row'>({
        kind: 'predict-row',
        entry: id,
        row: { set: open.set, track: index, units: open.units },
      })
    }
    this.bump(open)
  }

  /** Let one model, its worker and its rows go. */
  async closeModel(set: string): Promise<void> {
    const open = this.models.get(set)
    if (open === undefined) return
    // Off the map first, so the drain loop's own check stops it at the next
    // batch and nothing asks this engine for anything more.
    this.models.delete(set)
    // Nothing queued survives the model that was going to make it (`queue.ts`).
    open.queue.clear()
    const store = this.store()
    for (const id of open.rows.keys()) store?.remove(id)
    const client = this.annotations()
    if (client !== null) {
      await client.request<'predict-drop'>({ kind: 'predict-drop', set }).catch(() => {})
    }
    await open.engine.close()
  }

  /** Let every model, its worker and its rows go. */
  async close(): Promise<void> {
    this.unsubscribe?.()
    this.unsubscribe = null
    for (const set of [...this.models.keys()]) await this.closeModel(set)
  }
}
