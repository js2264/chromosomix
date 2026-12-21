/**
 * The session's side of predicted tracks (SPECS §34.7).
 *
 * What the Analysis panel's host hands to the runner for a task of the
 * **predict** venue, and what the form reads to list checkpoints and their
 * tracks. The work itself is `predict/session.ts`'s; this is the part that
 * knows about *this* session — which reference is loaded, what is on screen,
 * which store the rows go in — and that caches the two fetches the form makes
 * so that opening the drawer does not re-read a catalogue on every keystroke.
 *
 * Built lazily by `SessionAnalysis` and torn down with the session. With the
 * `predict` dev feature off nothing here is ever constructed: the task is not
 * in the registry's offered list (§29.2), so nothing asks.
 */

import { gridOf } from '../predict/grid'
import type { PredictSpace } from '../predict/model'
import type {
  AnalysisContext,
  AnalysisFraming,
  AnalysisTask,
  Params,
  PredictContext,
  TaskResult,
} from '../analysis/types'
import { COMMIT, VERSION } from '../version'
import type { AnnotationClient } from '../annotations/worker/client'
import type { AnnotationStore } from '../annotations/store'
import type { Checkpoint } from '../predict/catalogue'
import { DEFAULT_CATALOGUE, checkpointLine } from '../predict/catalogue'
import type { PredictModel } from '../predict/model'
import { PredictSession } from '../predict/session'
import { describeFrom, extentWindows, readCatalogue, readModelDescription, tracksFor } from '../predict/run'
import { PREDICTED_SCHEME } from '../predict/mapReader'
import { CUSTOM_TASK_ID, PREDICT_MODELS, checkpointOf } from '../analysis/tasks/predicted'
import { isAddress } from '../analysis/types'
import { PredictEngine } from '../predict/engine'
import { inferModel, type InferOverrides } from '../predict/infer'

/** What this needs of the session, named so nothing imports `Session`. */
export interface PredictSessionHost {
  store(): AnnotationStore | null
  annotations(): AnnotationClient | null
  /** The reference the model reads: the starred sequence row, else the first. */
  sequence(): { id: string; label: string } | null
  context(): AnalysisContext | null
  circular(): readonly string[]
  /** The window on screen, in bases. */
  window(): { contig: string; start: number; end: number } | null
  /** Redraw the column, for the Predicted card's note and its rows. */
  changed(): void
  /**
   * Put a computed map in a cell of the deck (§34.19), answering whether there
   * was a deck to put it in. Absent where the host has none.
   */
  showComputedMap?(uri: string): boolean
  /**
   * The `.onnx` a reader dropped on *Custom weights* (§34.21), where the
   * runner is holding one — a `File`, or the address they typed.
   */
  heldWeights?(taskId: string): { file?: File; address?: string } | null
}

/** A catalogue read, kept for as long as the session is. */
interface CatalogueState {
  checkpoints: Checkpoint[]
  note?: string
}

export class SessionPredict {
  private readonly predict: PredictSession
  private readonly catalogues = new Map<string, CatalogueState>()
  private readonly models = new Map<string, PredictModel | string>()
  /** Fetches in flight, so a form rebuilt on every keystroke asks once. */
  private readonly reading = new Set<string>()

  constructor(private readonly host: PredictSessionHost) {
    this.predict = new PredictSession(
      () => host.annotations(),
      () => host.store(),
    )
  }

  /** The Predicted card's lines: one per model its rows came from (§34.4). */
  notes(): string[] {
    return this.predict.notes()
  }

  /** One predicted row as the stretches a file is written from (§34.6). */
  async exportRow(
    rowId: string,
    onProgress?: (done: number, total: number, contig: string) => void,
  ): ReturnType<PredictSession['exportRow']> {
    return this.predict.exportRow(rowId, onProgress)
  }

  /**
   * What the task's form shows, from what has been read so far.
   *
   * Pure: it never fetches. The fetching is {@link follow}, which the panel
   * calls as the answers change, and which asks the session to redraw when a
   * list arrives — so a form that opened before the catalogue did fills in
   * rather than staying empty.
   */
  context(params: Params, taskId?: string): PredictContext {
    const address = typeof params.catalogue === 'string' && params.catalogue.trim() !== ''
      ? params.catalogue.trim()
      : DEFAULT_CATALOGUE
    // **The custom task's context comes from the file, not a catalogue** (§34.22).
    if (taskId === CUSTOM_TASK_ID) return this.customContext(params)
    const held = this.catalogues.get(address)
    const checkpoints = (held?.checkpoints ?? []).map((checkpoint) => ({
      value: checkpoint.id,
      label: checkpointLine(checkpoint),
      ...(checkpoint.description === undefined ? {} : { hint: checkpoint.description }),
      // Carried so each task can list only the models it can use (§34.20);
      // absent from an older catalogue, and then both tasks list it and the
      // run refuses a mismatch by name.
      ...(checkpoint.kind === undefined ? {} : { kind: checkpoint.kind }),
    }))
    const chosen = this.wanted(params, taskId)
    const model = this.models.get(`${address}\u0000${chosen}`)
    // The estimate is about the checkpoint the form has chosen, which may be
    // open already or may not be open at all (§34.7).
    const open = this.predict.currentFor(chosen)
    const tracks =
      typeof model === 'object'
        ? model.tracks.map((track) => ({
            value: track,
            label: track,
            group: groupOf(model, track),
            ...(model.descriptions[track] === undefined ? {} : { hint: model.descriptions[track] }),
          }))
        : []
    const note =
      held === undefined
        ? 'Reading the catalogue…'
        : (held.note ??
          (typeof model === 'string'
            ? model
            : chosen !== '' && model === undefined
              ? 'Reading the model’s description…'
              : undefined))
    return {
      catalogue: address,
      checkpoints,
      tracks,
      window: this.host.window(),
      ...(note === undefined ? {} : { note }),
      ...(open === null ? {} : { rateMs: open.rateMs }),
      // **The chosen model's tile, open or not.** It used to come only from an
      // open model, so the first run of any checkpoint was priced on a guess of
      // 1.8 kb — right for the yeast model and wrong by two orders of magnitude
      // for Borzoi or Orca, whose windows are 196 kb and 504 kb. The form has
      // already described the model by this point (it is listing its tracks
      // from that description), so the geometry is there to be read.
      ...(typeof model === 'object' && model !== null
        ? {
            tile: gridOf({
              input: model.input.length,
              output: model.output.length,
              offset: model.output.offset,
              bin: model.output.bin,
              kind: model.output.kind,
            }).tile,
            kind: model.output.kind,
          }
        : open === null
          ? {}
          : { tile: open.tile }),
    }
  }

  /**
   * Read whatever the current answers need and have not been read.
   *
   * Called by the panel when the form's values change. Each address and each
   * checkpoint is read once; a refusal is kept too, so a catalogue that is not
   * there is reported rather than asked for again on every keystroke.
   */
  /**
   * What the *Custom weights* form knows about the file it was given (§34.22).
   *
   * The same shape every other form gets — a tracks list, a note, the tile and
   * the window — read from the description worked out of the file rather than
   * from a catalogue. The note is what carries the refusal where there is one,
   * and the inference's own sentences where there is not.
   */
  private customContext(params: Params): PredictContext {
    const answer = this.custom(params, CUSTOM_TASK_ID)
    const base = { catalogue: '', checkpoints: [], window: this.host.window() }
    if (typeof answer === 'string') return { ...base, tracks: [], note: answer }
    const { model } = answer
    return {
      ...base,
      tracks: model.tracks.map((track) => ({ value: track, label: track })),
      ...(answer.notes !== undefined && answer.notes.length > 0 ? { note: answer.notes[0] } : {}),
      tile: gridOf({
        input: model.input.length,
        output: model.output.length,
        offset: model.output.offset,
        bin: model.output.bin,
        kind: model.output.kind,
      }).tile,
      kind: model.output.kind,
    }
  }

  /** Which checkpoint a form is about: the task's own, or what the form chose (§34.21). */
  private wanted(params: Params, taskId?: string): string {
    const spec = PREDICT_MODELS.find((held) => held.id === taskId)
    if (spec !== undefined) return checkpointOf(params, spec)
    return typeof params.checkpoint === 'string' ? params.checkpoint : ''
  }

  follow(params: Params, taskId?: string): void {
    // **Custom weights has no catalogue to read** (§34.22): what it has is a
    // file, and asking `custom` starts the read that describes it. The answer
    // is thrown away here — the form picks it up from `context` once it lands.
    if (taskId === CUSTOM_TASK_ID) {
      this.custom(params, CUSTOM_TASK_ID)
      return
    }
    const address = typeof params.catalogue === 'string' && params.catalogue.trim() !== ''
      ? params.catalogue.trim()
      : DEFAULT_CATALOGUE
    if (!this.catalogues.has(address) && !this.reading.has(address)) {
      this.reading.add(address)
      void readCatalogue(address)
        .then((answer) => {
          this.catalogues.set(
            address,
            typeof answer === 'string'
              ? { checkpoints: [], note: answer }
              : {
                  checkpoints: answer,
                  ...(answer.length === 0
                    ? { note: 'This catalogue lists no checkpoints.' }
                    : {}),
                },
          )
        })
        .finally(() => {
          this.reading.delete(address)
          this.host.changed()
        })
      return
    }
    const chosen = this.wanted(params, taskId)
    if (chosen === '') return
    const key = `${address}\u0000${chosen}`
    if (this.models.has(key) || this.reading.has(key)) return
    const checkpoint = this.catalogues.get(address)?.checkpoints.find((entry) => entry.id === chosen)
    if (checkpoint === undefined) return
    this.reading.add(key)
    void readModelDescription(checkpoint)
      .then((answer) => {
        this.models.set(key, answer)
      })
      .finally(() => {
        this.reading.delete(key)
        this.host.changed()
      })
  }

  /**
   * The weights a reader gave *Custom weights*, described (§34.21).
   *
   * A local file becomes an object URL, which `fetchModel` reads whole and the
   * description reads the tail of — the same two reads an address gets, over
   * bytes that never left the machine. Kept per file so a second run of the
   * same drop does not describe it again.
   */
  private custom(
    params: Params,
    taskId: string,
  ): { checkpoint: Checkpoint; model: PredictModel; notes?: string[] } | string {
    const given = this.host.heldWeights?.(taskId) ?? null
    const typed = typeof params.weights === 'string' ? params.weights.trim() : ''
    const address = given?.address ?? (isAddress(typed) ? typed : '')
    const file = given?.file
    if (address === '' && file === undefined) {
      return 'Drop an .onnx on the weights box, or give its address, for this to predict with.'
    }
    // **The answers are part of the key.** A reader who gives the bin after
    // seeing the first guess has changed what the model *is*, and a cache that
    // kept the first reading would show them their own correction ignored.
    const asked = JSON.stringify(this.overridesOf(params))
    const key = (file !== undefined ? `file:${file.name}:${file.size}` : `url:${address}`) + `:${asked}`
    const held = this.customModels.get(key)
    if (held === undefined) {
      if (!this.reading.has(key)) {
        this.reading.add(key)
        void this.describeCustom(key, file, address, this.overridesOf(params)).finally(() => {
          this.reading.delete(key)
          this.host.changed()
        })
      }
      return 'Reading the weights’ description…'
    }
    if (typeof held.model === 'string') return held.model
    return { checkpoint: held.checkpoint, model: held.model, notes: held.notes }
  }

  /** Read a custom file or address far enough to describe it. */
  private async describeCustom(
    key: string,
    file: File | undefined,
    address: string,
    overrides: InferOverrides,
  ): Promise<void> {
    const url = file !== undefined ? URL.createObjectURL(file) : address
    const size =
      file !== undefined
        ? file.size
        : await fetch(address, { method: 'HEAD' })
            .then((head) => (head.ok ? Number(head.headers.get('content-length') ?? 0) : 0))
            .catch(() => 0)
    const read =
      file !== undefined
        ? async (start: number, end: number): Promise<Uint8Array> =>
            new Uint8Array(await file.slice(start, end).arrayBuffer())
        : async (start: number, end: number): Promise<Uint8Array> => {
            const response = await fetch(address, { headers: { range: `bytes=${start}-${end - 1}` } })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            return new Uint8Array(await response.arrayBuffer())
          }
    let model = await describeFrom(read, size)
    let notes: string[] = []
    // **A file that says nothing is read for its shapes** (§34.22). The
    // description is only missing, not unknowable: a graph declares its
    // tensors, and those give the window, the layout, how many values come
    // back and over how many tracks. What they cannot give is what the tracks
    // *are* — so the form's own answers finish the job, and the run says which
    // parts were worked out rather than read.
    if (typeof model === 'string' && model.startsWith('This .onnx carries no description')) {
      const bytes =
        file !== undefined
          ? new Uint8Array(await file.arrayBuffer())
          : await fetch(address).then(async (r) => new Uint8Array(await r.arrayBuffer()))
      try {
        const shapes = await PredictEngine.shapesOf(bytes)
        const inferred = inferModel(shapes, overrides)
        if (typeof inferred === 'string') model = inferred
        else {
          model = inferred.model
          notes = inferred.notes
        }
      } catch (error) {
        model = `The weights could not be opened: ${error instanceof Error ? error.message : String(error)}`
      }
    }
    const name = file !== undefined ? file.name : (address.split('/').pop() ?? address)
    this.customModels.set(key, {
      notes,
      model,
      checkpoint: {
        id: key,
        title: name === '' ? 'Custom weights' : name,
        model: url,
        catalogue: '',
        ...(size > 0 ? { bytes: size } : {}),
      },
    })
  }

  /** Custom weights described in this session, by the file or address they came from. */
  private readonly customModels = new Map<
    string,
    { checkpoint: Checkpoint; model: PredictModel | string; notes: string[] }
  >()

  /** What the *Custom weights* form filled in, for a file that says nothing (§34.22). */
  private overridesOf(params: Params): InferOverrides {
    const names = typeof params.tracknames === 'string' ? params.tracknames : ''
    const asked = names.split(',').map((name) => name.trim()).filter((name) => name !== '')
    const bin = Number(params.bin)
    const space = params.space
    const name = typeof params.modelname === 'string' ? params.modelname.trim() : ''
    return {
      ...(Number.isFinite(bin) && bin > 0 ? { bin } : {}),
      ...(asked.length > 0 ? { tracks: asked } : {}),
      ...(space === 'arcsinh' || space === 'cpm' || space === 'log-over-expected' ? { space } : {}),
      ...(name === '' ? {} : { name }),
    }
  }

  /** The checkpoint and model the form's answers name, or why they cannot be used. */
  private chosen(
    params: Params,
    taskId?: string,
  ): { checkpoint: Checkpoint; model: PredictModel; notes?: string[] } | string {
    const address = typeof params.catalogue === 'string' && params.catalogue.trim() !== ''
      ? params.catalogue.trim()
      : DEFAULT_CATALOGUE
    // **The task names the model** (§34.21). A per-model task knows which
    // checkpoints it is about, so the form only asks where one is published
    // more than once — and a form that asks nothing still runs the right
    // weights, which is the whole point of a task per model.
    if (taskId === CUSTOM_TASK_ID) return this.custom(params, CUSTOM_TASK_ID)
    const spec = PREDICT_MODELS.find((held) => held.id === taskId)
    const id = spec !== undefined ? checkpointOf(params, spec) : typeof params.checkpoint === 'string' ? params.checkpoint : ''
    if (id === '') return 'Choose a model to predict with.'
    const checkpoint = this.catalogues.get(address)?.checkpoints.find((entry) => entry.id === id)
    if (checkpoint === undefined) return `The catalogue at ${address} does not list ${id}.`
    const model = this.models.get(`${address}\u0000${id}`)
    if (model === undefined) return 'The model’s description has not been read yet. Try again in a moment.'
    if (typeof model === 'string') return model
    return { checkpoint, model }
  }

  /**
   * Run the task: open the model, make the rows, predict the extent.
   *
   * The result carries notes and no outputs — the rows are the output, and they
   * are on the card before the first window lands (§34.7).
   */
  async run(
    task: AnalysisTask,
    params: Params,
    onProgress: (done: number, total: number, note?: string) => void,
    cancelled: () => boolean,
    framing: AnalysisFraming,
  ): Promise<TaskResult> {
    const started = performance.now()
    const chosen = this.chosen(params, task.id)
    if (typeof chosen === 'string') throw new Error(chosen)
    const sequence = this.host.sequence()
    if (sequence === null) throw new Error('Load a reference — a FASTA or a .2bit — for the model to read.')
    const context = this.host.context()
    const contigs = (context?.contigs ?? []).map((contig) => ({ name: contig.name, length: contig.length }))
    if (contigs.length === 0) throw new Error('This session has no sequences to predict over.')
    const units = params.units === 'arcsinh' ? 'arcsinh' : 'cpm'
    // **The task says which shape it wants** (§34.20). A catalogue that
    // declares `kind` keeps the wrong models out of the form; an older one
    // does not, so the refusal is here, by name, naming the task that *can*
    // run it — rather than running the wrong half of a branch and handing
    // back lanes a square has none of.
    // **What was worked out rather than read, said in the run** (§34.22). A
    // lane drawn from a guessed description looks exactly like one drawn from
    // a file; these are the sentences that tell the two apart.
    const notes: string[] = [...(chosen.notes ?? [])]
    const opened = await this.predict.start(
      chosen.checkpoint,
      chosen.model,
      sequence,
      contigs,
      this.host.circular(),
      units,
      onProgress,
    )
    notes.push(...opened.notes)
    // A contact model makes a square, not rows (§34.14): it is predicted over
    // the window on screen and drawn in the map's lower triangle, so the
    // run ends here rather than going on to lanes it has no values for.
    if (chosen.model.output.kind === 'matrix') {
      notes.push(...(await this.square(opened.set, onProgress, cancelled)))
      // **And it lands as a map of its own** (§34.19). A square the model
      // predicts is a map, so it goes where every other map goes: a cell of
      // the deck, with the grip that drags it anywhere — beside the measured
      // one, or into its lower corner. The lower triangle is one place a map
      // can be put, not a mode the prediction has to be in.
      if (this.host.showComputedMap?.(`${PREDICTED_SCHEME}${opened.set}`) === true) {
        notes.push(
          'Opened as a map of its own, in a cell beside this one. Drag its row on the Contact maps ' +
            'card to put it anywhere, including the lower triangle.',
        )
      }
      this.host.changed()
      return this.result(task, params, framing, notes, started)
    }
    const tracks = tracksFor(params, chosen.model)
    if (tracks.length === 0) throw new Error('Tick at least one of the model’s tracks to make.')
    const store = this.host.store()
    const wantsLogo = params.attribution === true && params.scope === 'window'
    await this.predict.addRows(opened.set, tracks, () => store?.nextColour() ?? '#d55e00', wantsLogo)
    this.host.changed()

    const extent = extentWindows(
      {
        store: () => this.host.store(),
        annotations: () => this.host.annotations(),
        sequenceEntry: () => this.host.sequence(),
        context: () => this.host.context(),
        circular: () => this.host.circular(),
        window: () => this.host.window(),
      },
      params,
      chosen.model,
    )
    const total = extent.reduce((count, piece) => count + piece.windows.length, 0)
    if (total === 0) {
      notes.push(
        'The rows are made and nothing is predicted yet — the view is wider than a lane fills ' +
          'in by itself, or crosses more than one sequence. Browse to a stretch and it fills in, ' +
          'or run this again over whole sequences.',
      )
      return this.result(task, params, framing, notes, started)
    }
    const tally = await this.predict.predict(opened.set, extent, (done, count, where) => {
      if (cancelled()) this.predict.cancel()
      onProgress(done, count, where)
    })
    notes.push(
      `${tally.computed.toLocaleString()} windows predicted` +
        (tally.cached > 0 ? `, ${tally.cached.toLocaleString()} read from this browser’s cache` : '') +
        (tally.gaps > 0
          ? `, ${tally.gaps.toLocaleString()} left as gaps — too much unreadable sequence for the model`
          : '') +
        '.',
    )
    notes.push('Browsing past this fills in by itself, a window at a time.')
    if (wantsLogo) notes.push(...(await this.attribute(opened.set, onProgress, cancelled)))
    this.host.changed()
    return this.result(task, params, framing, notes, started)
  }

  /**
   * The open contact model, where there is one (§34.14).
   *
   * What the Map card's ◣ tab needs to decide whether to offer a predicted
   * triangle at all: its set, to ask for squares, and its title, to say whose
   * prediction a reader is looking at. `null` is the ordinary session, which
   * has run no such model.
   */
  contactModel(): { set: string; title: string; space: PredictSpace; symmetric: boolean } | null {
    return this.predict.contactModel()
  }

  /** The reference a contact model was opened over, for its map's bins (§34.15). */
  referenceOf(set: string): Array<{ name: string; length: number }> | null {
    return this.predict.referenceOf(set)
  }

  /** A contact model's bin, which is its map's resolution (§34.15). */
  binOf(set: string): number | null {
    return this.predict.binOf(set)
  }

  /** The session itself, for the square that reads its predicted windows. */
  session(): PredictSession {
    return this.predict
  }

  /**
   * Predict the contact map over the window on screen (§34.14).
   *
   * The windows are made and cached here, with progress and a Stop, exactly as
   * a lane's are; what draws them is the map's lower triangle, which reads them
   * back from the same cache whenever it is asked for a block. So this reports
   * what exists rather than what is on screen — the reader may be looking
   * anywhere by the time it finishes.
   */
  private async square(
    set: string,
    onProgress: (done: number, total: number, note?: string) => void,
    cancelled: () => boolean,
  ): Promise<string[]> {
    const window = this.host.window()
    if (window === null) {
      return [
        'No one sequence is on screen, so there is no square to predict. ' +
          'A contact map is read within one sequence; zoom to a region of one.',
      ]
    }
    const answer = await this.predict.contacts(set, window.contig, window.start, window.end, (done, total) => {
      if (cancelled()) this.predict.cancel()
      onProgress(done, total, 'predicting the square')
    })
    if (answer === null) return ['This model is no longer open; run the task again.']
    if (answer.held.size === 0) {
      return [
        'No window of this stretch could be read — too much of it is unknown for the model, ' +
          'or it is shorter than the megabase one window needs.',
      ]
    }
    const kb = Math.round(answer.grid.tile / 1000).toLocaleString()
    return [
      `${answer.held.size.toLocaleString()} ${answer.held.size === 1 ? 'square' : 'squares'} of ` +
        `${(answer.grid.output / 1e6).toFixed(0)} Mb predicted. Show them under the diagonal from the ` +
        'map’s ◣ lower tab; the prediction reaches ' + kb + ' kb either side of it, which is as far ' +
        'as one window sees.',
    ]
  }

  /**
   * Score the view's bases, after its coverage is predicted (§34.13).
   *
   * After, and not instead: the logo is read against the lane it explains, so
   * the lane has to be there. The region is the window on screen at the moment
   * the run reaches here, and it is fixed from then on — the scores are a sum
   * over it, so a logo that followed the view would be a different measurement
   * every frame.
   *
   * A refusal is a note, not a thrown error. The coverage run has already
   * succeeded by this point and its rows are on the card; failing the whole
   * task because a logo would not fit would throw away work the reader can use.
   */
  private async attribute(
    set: string,
    onProgress: (done: number, total: number, note?: string) => void,
    cancelled: () => boolean,
  ): Promise<string[]> {
    const window = this.host.window()
    if (window === null) {
      return ['No one window is on screen, so there was nothing to attribute.']
    }
    const answer = await this.predict.attribute(set, window, (done, total) => {
      if (cancelled()) this.predict.cancel()
      onProgress(done, total, 'scoring each base')
    })
    if (typeof answer === 'string') return [answer]
    const bases = answer.end - answer.start
    // The *largest effect*, not the largest contribution: a score is signed,
    // and the base that moves the prediction most can be one the model would
    // rather not have. Saying "worth" of a number that is often negative is
    // the kind of wording a reader only catches after drawing the wrong
    // conclusion from it.
    return [
      `${bases.toLocaleString()} bases scored by mutagenesis over ${answer.contig}:` +
        `${(answer.start + 1).toLocaleString()}–${answer.end.toLocaleString()}; ` +
        `the largest effect, up or down, is ${answer.peak.toPrecision(3)} CPM of the region's total. ` +
        'The logos are drawn where they were computed and nowhere else.',
    ]
  }

  /**
   * The run's record: notes and no outputs.
   *
   * The rows are what the run produced and they are already on the card, where
   * they go on filling in — so there is nothing here for the workspace to adopt
   * (§34.7). The provenance is the ordinary one, and names the model it ran, so
   * the console's line and the drawer's record say which checkpoint these
   * tracks are of.
   */
  private result(
    task: AnalysisTask,
    params: Params,
    framing: AnalysisFraming,
    notes: string[],
    started: number,
  ): TaskResult {
    return {
      outputs: [],
      provenance: {
        task: task.id,
        taskVersion: task.version,
        params,
        framing,
        app: [VERSION, COMMIT].filter((part) => part !== '').join(' '),
        createdAt: new Date().toISOString(),
      },
      notes,
      ms: performance.now() - started,
    }
  }

  /** Stop a run in flight. */
  cancel(): void {
    this.predict.cancel()
  }

  /** Whether anything is open, for the column's card. */
  get open(): boolean {
    return this.predict.openCount > 0
  }

  async destroy(): Promise<void> {
    await this.predict.close()
  }
}

/** Which of the model's groups a track belongs to, as a heading. */
function groupOf(model: PredictModel, track: string): string {
  for (const [group, tracks] of Object.entries(model.groups)) {
    if (tracks.includes(track)) return group === '' ? '' : group.replace(/_/g, ' ')
  }
  return ''
}
