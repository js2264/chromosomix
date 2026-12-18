/**
 * The session's open model, its rows, and what keeps them filling in (§34.4).
 *
 * One of these per session, built on the first run of *Predicted coverage* and
 * closed with the session. It holds the engine (`engine.ts`), the rows it made
 * on the Predicted card, and the subscription that hears a lane ask for a
 * window it has not got — which is what makes browsing past a run keep working
 * rather than stopping at the extent somebody chose.
 *
 * **One model at a time.** A second run with another checkpoint replaces the
 * first: a second model is a second 60 MB download, a second GPU session and a
 * second set of windows, and a reader comparing two models is better served by
 * running one, exporting its tracks, and running the other. A second run with
 * the *same* checkpoint keeps the engine, adds the rows that are new and
 * computes the windows the extent asks for — which is what makes a second Run
 * over another chromosome cheap.
 */

import type { AnnotationClient } from '../annotations/worker/client'
import type { AnnotationStore } from '../annotations/store'
import { defaultStyle } from '../annotations/types'
import { PredictEngine } from './engine'
import { gridOf } from './grid'
import type { Checkpoint } from './catalogue'
import type { PredictModel, PredictUnits } from './model'
import type { PredictedSpan } from './blend'
import { drain, WindowQueue } from './queue'
import { predictedNote, rowIdOf, setIdOf } from './run'

/** A run's progress, as the drawer shows it. */
export type PredictProgress = (done: number, total: number, note?: string) => void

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
}

export class PredictSession {
  private open: Open | null = null
  private unsubscribe: (() => void) | null = null
  /** Whether the drain loop below is running, so two wants do not start two. */
  private filling = false
  /** Windows a lane has asked for and this session has not made yet (`queue.ts`). */
  private readonly queue = new WindowQueue()

  constructor(
    private readonly annotations: () => AnnotationClient | null,
    private readonly store: () => AnnotationStore | null,
  ) {}

  /** What the Predicted card says above its rows. */
  note(): string | null {
    return predictedNote(
      this.open === null
        ? null
        : {
            checkpoint: this.open.checkpoint,
            model: this.open.model,
            engine: this.open.engine,
            set: this.open.set,
            rows: this.open.rows,
            units: this.open.units,
          },
    )
  }

  /** The model that is open, for the form's estimate and the card. */
  get current(): { model: PredictModel; checkpoint: Checkpoint; rateMs: number; tile: number } | null {
    if (this.open === null) return null
    const grid = gridOf({
      input: this.open.model.input.length,
      output: this.open.model.output.length,
      offset: this.open.model.output.offset,
    })
    return {
      model: this.open.model,
      checkpoint: this.open.checkpoint,
      rateMs: this.open.engine.measuredRate,
      tile: grid.tile,
    }
  }

  /**
   * Open a model against a reference, or keep the one that is open.
   *
   * Returns what the session will say about it: the provider it runs on, and
   * the sentence where a provider was dropped for disagreeing (§34.5).
   */
  async start(
    checkpoint: Checkpoint,
    model: PredictModel,
    sequence: { id: string; label: string },
    contigs: Array<{ name: string; length: number }>,
    circular: readonly string[],
    units: PredictUnits,
    onProgress?: PredictProgress,
  ): Promise<{ notes: string[] }> {
    const client = this.annotations()
    if (client === null) throw new Error('This session has no annotations worker, so it cannot hold predicted tracks.')
    const set = setIdOf(checkpoint.id, sequence.id)
    const notes: string[] = []
    if (this.open !== null && this.open.set === set) {
      // The same model on the same reference: keep it, and let the units follow
      // the form, since redrawing in CPM is not a reason to run anything again.
      this.open.units = units
      await this.applyUnits()
      return { notes }
    }
    await this.close()
    const grid = gridOf({ input: model.input.length, output: model.output.length, offset: model.output.offset })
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
    const info = await engine.open((done, total) => {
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
    await client.request<'predict-set'>({
      kind: 'predict-set',
      spec: {
        set,
        tracks: model.tracks.length,
        geometry: { input: model.input.length, output: model.output.length, offset: model.output.offset },
        contigs,
        circular: [...circular],
        space: model.output.space,
        scale: [...model.scale],
      },
    })
    this.open = { checkpoint, model, engine, set, sequence: sequence.id, units, rows: new Map() }
    this.unsubscribe = client.onWants((wantedSet, contig, windows) => {
      if (wantedSet !== set) return
      void this.fill(contig, windows)
    })
    return { notes }
  }

  /** Make a row for each track asked for, on the Predicted card. */
  async addRows(tracks: readonly string[], colourOf: (track: string) => string): Promise<void> {
    const open = this.open
    const store = this.store()
    const client = this.annotations()
    if (open === null || store === null || client === null) return
    // Rows for tracks nobody asked for this time go, so a second run with
    // fewer ticked leaves the card showing what was asked for.
    for (const [id, track] of [...open.rows]) {
      if (tracks.includes(track)) continue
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
    }
  }

  /** Make the windows of an extent exist, with progress and a Stop. */
  async predict(
    extent: ReadonlyArray<{ contig: string; windows: number[] }>,
    onProgress: PredictProgress,
  ): Promise<{ computed: number; cached: number; gaps: number }> {
    const open = this.open
    if (open === null) throw new Error('No model is open.')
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
    this.bump()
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
    const open = this.open
    if (open === null) return null
    const track = open.rows.get(rowId)
    if (track === undefined) return null
    const at = open.model.tracks.indexOf(track)
    if (at < 0) return null
    const spans = await open.engine.exportTrack(at, open.units, onProgress)
    return { spans, track, units: open.units, model: open.model, checkpoint: open.checkpoint }
  }

  /** Stop a run; the windows already made stay. */
  cancel(): void {
    this.open?.engine.cancel()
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
  private async fill(contig: string, windows: number[]): Promise<void> {
    if (this.open === null || windows.length === 0) return
    this.queue.add(contig, windows)
    if (this.filling) return
    this.filling = true
    try {
      await drain(
        this.queue,
        async (next) => {
          await this.open?.engine.ensureWindows(next.contig, next.windows)
        },
        // Re-read each turn: a close between batches must stop the drain.
        { open: () => this.open !== null, after: () => this.bump() },
      )
    } finally {
      this.filling = false
    }
  }

  /** Tell every row of the open set that its values have changed (§18.5). */
  private bump(): void {
    const store = this.store()
    const open = this.open
    if (store === null || open === null) return
    for (const id of open.rows.keys()) {
      const row = store.byId(id)
      if (row === undefined) continue
      store.update(id, { revision: (row.revision ?? 0) + 1 })
    }
  }

  /** Redraw the rows in the units the form now asks for. */
  private async applyUnits(): Promise<void> {
    const open = this.open
    const client = this.annotations()
    if (open === null || client === null) return
    for (const [id, track] of open.rows) {
      const index = open.model.tracks.indexOf(track)
      if (index < 0) continue
      await client.request<'predict-row'>({
        kind: 'predict-row',
        entry: id,
        row: { set: open.set, track: index, units: open.units },
      })
    }
    this.bump()
  }

  /** Let the model, its worker and its rows go. */
  async close(): Promise<void> {
    this.unsubscribe?.()
    this.unsubscribe = null
    // Nothing queued survives the model that was going to make it: the drain
    // loop re-reads `open` and stops, and a window left here would be asked of
    // whichever model opened next (`queue.ts`).
    this.queue.clear()
    const open = this.open
    if (open === null) return
    const store = this.store()
    for (const id of open.rows.keys()) store?.remove(id)
    const client = this.annotations()
    if (client !== null) {
      await client.request<'predict-drop'>({ kind: 'predict-drop', set: open.set }).catch(() => {})
    }
    await open.engine.close()
    this.open = null
  }
}
