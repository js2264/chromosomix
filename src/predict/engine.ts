/**
 * The page's half of prediction: residues in, windows out (SPECS §34.5).
 *
 * One of these per open model. It owns the model worker, the window cache and
 * the queue, and it is the only thing that knows how a window is made:
 *
 *   residues (annotations worker) → one-hot → the cache, else the model worker
 *     → packed halves → the annotations worker, where the lanes read them.
 *
 * **Two callers, one path.** The task asks for an extent and watches the
 * progress; a lane asks for what a view needs, through the annotations worker's
 * `wants` message. Both arrive here, both are deduplicated against what is
 * already being computed, and both end as windows the lanes can draw — which is
 * what makes a run and a browse one feature rather than two (§34.3).
 *
 * **The cache is read before the model and written after it** (`cache.ts`), so
 * a reader who comes back to a gene pays nothing, and a reload after a run has
 * its windows without running anything.
 */

import type { AnnotationClient } from '../annotations/worker/client'
import type { PredictedWindow } from '../annotations/worker/predicted'
import { planAttribution, type Attribution } from './attribution'
import { blendTrack, type PredictedSpan } from './blend'
import { unpackHalf } from './f16'
import { WindowCache, listWindows, referenceKey } from './cache'
import { oneHot, unknownFraction, windowCount, windowResidues, type Grid } from './grid'
import { coverageSpace } from './model'
import type { PredictModel, PredictUnits } from './model'
import type { AttributeResult, OpenResult, PredictRequest, PredictResponse, RunResult, ShapesResult } from './protocol'
import { digest, fetchModel, type Provider } from './runtime'
import { rememberVerdict, verdictFor } from './verdicts'
import { spawnPredictWorker } from '../worker/spawn'

/**
 * Mutants per forward pass in an attribution run.
 *
 * The same 4 the window loop uses, and for the same reason: a batch's
 * activations scale with it, and a laptop's integrated GPU is the machine this
 * has to work on. Measured on the processor, 4 is already most of what
 * batching buys — 5.2 ms a window alone against 2.6 ms in a batch on BPNet,
 * with the larger models showing no gain at all because one window of them
 * already saturates the arithmetic.
 */
const MUTANTS_PER_PASS = 4

/** What the engine was opened against. */
export interface EngineSpec {
  /** The set id the annotations worker knows these windows by. */
  set: string
  model: PredictModel
  grid: Grid
  /** The entry id of the reference, in the annotations worker. */
  sequence: string
  contigs: Array<{ name: string; length: number }>
  /** Sequences declared circular (§8.15): their windows wrap rather than run off. */
  circular: readonly string[]
  /** The model file's SHA-256, which the cache is keyed on. */
  digest: string
}

/**
 * `Omit` over a union, member by member.
 *
 * A plain `Omit<PredictRequest, 'id'>` collapses the four request shapes into
 * their common fields, so every payload below would be refused for carrying
 * its own. Distributing keeps them four shapes.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** What a run of windows reported. */
export interface RunReport {
  computed: number
  cached: number
  gaps: number
  msPerWindow: number
}

/** One window, waiting. */
interface Pending {
  contig: string
  k: number
}

export class PredictEngine {
  private worker: Worker | null = null
  private nextId = 1
  private readonly pending = new Map<
    number,
    {
      resolve(value: unknown): void
      reject(reason: unknown): void
      onProgress?: (done: number, total: number, note?: string) => void
    }
  >()
  private readonly cache: WindowCache
  /**
   * Windows being made right now, by the promise that is making them.
   *
   * A window is computed once however many ask for it — the task's run and the
   * lanes that are drawing it ask at the same moment, since the rows are on the
   * card before the run starts — and the others **wait** on that promise rather
   * than skipping it. Skipping was the first shape and it was wrong twice over:
   * the run finished while its windows were still being made, and it reported
   * nothing as having been made.
   */
  private readonly inFlight = new Map<string, Promise<void>>()
  private opening: Promise<OpenResult> | null = null
  private info: OpenResult | null = null
  /** The rate the last batch ran at, for the estimate: measured, never assumed. */
  private rateMs = 0
  /**
   * Everything this engine has made, ever: computed, read from the cache, and
   * left as a gap.
   *
   * Counted here rather than returned by one call, because the lanes and the
   * task ask at the same moment — the rows are on the card before the run
   * starts, so a window a reader is looking at is often made by the lane's ask
   * and waited for by the run's. A report over a run is then the difference
   * between two readings of this, which says what happened rather than who
   * asked for it.
   */
  private readonly tally = { computed: 0, cached: 0, gaps: 0 }
  private running: number | null = null

  constructor(
    readonly spec: EngineSpec,
    private readonly annotations: AnnotationClient,
    private readonly modelUrl: string,
    private readonly sha256: string | undefined,
    private readonly reference: string,
  ) {
    this.cache = new WindowCache(spec.digest, reference)
  }

  /**
   * Everything this model has predicted for this reference, one track of it,
   * as the stretches a file is written from (§34.6).
   *
   * **Out of the cache, not out of the annotations worker.** The set there
   * lets full-resolution windows go as it reaches its memory budget, keeping
   * their summaries, so after a run over a whole genome it holds a fraction of
   * what was computed — right for a lane, which only ever draws a screenful,
   * and wrong for an export, where *this track* means the track. The cache is
   * the complete record, and a window read back from it is the window that was
   * computed, bit for bit.
   *
   * A sequence at a time, so the largest thing alive is one chromosome's
   * values rather than a genome's, and `onProgress` after each: a yeast genome
   * is sixteen reads of a few hundred windows and a human one would not be.
   */
  async exportTrack(
    track: number,
    units: PredictUnits,
    onProgress?: (done: number, total: number, contig: string) => void,
  ): Promise<PredictedSpan[]> {
    const { grid, model, contigs } = this.spec
    const circular = new Set(this.spec.circular)
    const held = await listWindows(this.spec.digest, this.reference)
    const out: PredictedSpan[] = []
    const names = contigs.filter((contig) => (held.get(contig.name)?.length ?? 0) > 0)
    for (const [at, contig] of names.entries()) {
      onProgress?.(at, names.length, contig.name)
      const wanted = held.get(contig.name) ?? []
      const read = await this.cache.read(contig.name, wanted)
      out.push(
        ...blendTrack({
          contig: contig.name,
          length: contig.length,
          grid,
          circular: circular.has(contig.name),
          tracks: model.tracks.length,
          track,
          scale: model.scale[track] ?? 1,
          space: coverageSpace(model),
          units,
          windows: [...read].map(([k, values]) => ({ k, values })),
        }),
      )
    }
    onProgress?.(names.length, names.length, '')
    return out
  }

  /**
   * Score every base of a region by mutating it (§34.13).
   *
   * One window, chosen by {@link planAttribution} so that the region sits
   * wholly inside its output and every mutant is read in the same context. The
   * window's residues cross to the model worker once; the mutants are built and
   * run there, because a region of 150 bases is 450 encoded windows and posting
   * those would be the expensive part of the whole exercise.
   *
   * Returns `null` where the window cannot be read at all — the ends of a
   * linear chromosome, where there is more `N` than the model was trained on —
   * which is the same refusal a predicted window makes there, for the same
   * reason: a score computed against padding is a score of the padding.
   */
  async attribute(
    region: { contig: string; start: number; end: number },
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ attribution: Attribution; reference: Float32Array } | string> {
    const { grid, model } = this.spec
    const length = this.spec.contigs.find((contig) => contig.name === region.contig)?.length ?? 0
    const plan = planAttribution(grid, length, region)
    if (typeof plan === 'string') return plan
    const circular = new Set(this.spec.circular)
    const residues = await windowResidues(grid, plan.k, length, circular.has(region.contig), async (start, end) => {
      const answer = await this.annotations.request<'residues'>({
        kind: 'residues',
        entry: this.spec.sequence,
        regions: [{ contig: region.contig, start, end }],
      })
      return answer[0] ?? undefined
    })
    if (residues === undefined || unknownFraction(residues) > model.input.maxNFraction) {
      return 'The model cannot read this window — too much of it is unknown — so there is nothing here to attribute.'
    }
    const bases = plan.end - plan.start
    const buffer = residues.slice().buffer
    const { id, promise } = this.request<AttributeResult>(
      {
        kind: 'attribute',
        residues: buffer,
        at: plan.at + grid.offset,
        from: plan.at,
        bases,
        tracks: model.tracks.length,
        cells: grid.cells,
        bin: grid.bin,
        space: coverageSpace(model),
        scale: [...model.scale],
        batch: MUTANTS_PER_PASS,
      },
      [buffer],
      onProgress,
    )
    this.running = id
    try {
      const result = await promise
      this.rateMs = result.msPerWindow
      return {
        attribution: {
          contig: region.contig,
          start: plan.start,
          scores: result.scores,
          tracks: model.tracks.length,
          length: bases,
          bases: result.bases,
        },
        reference: result.reference,
      }
    } finally {
      this.running = null
    }
  }

  /**
   * The predicted squares covering a stretch, made if they are not held (§34.14).
   *
   * The same path a lane's windows take — the same cache, the same batching,
   * the same Stop — and then read back as floats, because what draws them is
   * the square on the page rather than a lane in the annotations worker.
   *
   * A window the model could not read is simply absent from the answer, as a
   * gap is absent from a lane: the square draws nothing there, which is the
   * truth, and `fillContacts` reports how much of the view that was.
   */
  async contacts(
    contig: string,
    windows: readonly number[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<Map<number, Float32Array>> {
    if (windows.length === 0) return new Map()
    await this.ensureWindows(contig, windows, onProgress)
    const held = await this.cache.read(contig, windows)
    const out = new Map<number, Float32Array>()
    for (const [k, packed] of held) {
      if (packed === null) continue
      const values = new Float32Array(packed.length)
      unpackHalf(packed, values)
      out.set(k, values)
    }
    return out
  }

  /** The reference's key, for a cache shared across sessions on one assembly. */
  static async referenceKeyOf(contigs: ReadonlyArray<{ name: string; length: number }>): Promise<string> {
    return referenceKey(contigs)
  }

  /** How the model is running, once it is open. */
  get session(): OpenResult | null {
    return this.info
  }

  /** Milliseconds a window took last, or 0 before anything has run. */
  get measuredRate(): number {
    return this.rateMs
  }

  /** What this engine has made so far; a run reports the difference (see {@link tally}). */
  counts(): { computed: number; cached: number; gaps: number } {
    return { ...this.tally }
  }

  private ensure(): Worker {
    if (this.worker !== null) return this.worker
    const worker = spawnPredictWorker()
    worker.onmessage = (event: MessageEvent<PredictResponse>) => {
      const response = event.data
      const entry = this.pending.get(response.id)
      if (entry === undefined) return
      if (response.type === 'progress') {
        entry.onProgress?.(response.done, response.total, response.note)
        return
      }
      this.pending.delete(response.id)
      if (response.type === 'error') {
        const error = new Error(response.message)
        if (response.cancelled === true) error.name = 'AbortError'
        entry.reject(error)
      } else entry.resolve(response.payload)
    }
    worker.onerror = (event) => {
      for (const entry of this.pending.values()) entry.reject(new Error(`the model worker failed: ${event.message}`))
      this.pending.clear()
    }
    this.worker = worker
    return worker
  }

  private request<T>(
    payload: DistributiveOmit<PredictRequest, 'id'>,
    transfer: Transferable[] = [],
    onProgress?: (done: number, total: number, note?: string) => void,
  ): { id: number; promise: Promise<T> } {
    const worker = this.ensure()
    const id = this.nextId++
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        ...(onProgress === undefined ? {} : { onProgress }),
      })
      worker.postMessage({ ...payload, id }, transfer)
    })
    return { id, promise }
  }

  /**
   * Fetch and open the model, once per engine.
   *
   * **Four waits, not one** (§34.18). The download has a percentage and had
   * always reported itself; the three after it had none and said nothing, and
   * on a large model they are the longer half — hashing what was fetched where
   * the catalogue gave no digest, reading the graph, and checking an
   * accelerator against WebAssembly, which opens the model a second time. So
   * `onProgress` is handed a *note* as well as a count, and every one of them
   * is named as it starts.
   */
  async open(onProgress?: (done: number, total: number, note?: string) => void): Promise<OpenResult> {
    if (this.opening === null) {
      this.opening = (async () => {
        const bytes = await fetchModel(this.modelUrl, this.sha256, onProgress)
        if (this.spec.digest === '') {
          // A model listed without a digest is still cached under one: its own.
          // A gigabyte of weights takes a second or so to hash, which is worth
          // a word rather than a pause with the bar full.
          onProgress?.(0, 0, 'checking what was fetched')
          ;(this.spec as { digest: string }).digest = await digest(bytes)
        }
        const buffer = bytes.slice().buffer
        // **Checked once per model, not once per open** (§34.18). The check is
        // the longer half of the wait on any sizeable model — it reads the
        // graph a second time on the other runtime and runs a window through
        // each — and its answer cannot change under a live page: the same
        // weights, the same runtime, the same GPU. A model that was dropped to
        // the processor is reopened *on* the processor rather than dropped
        // again, so skipping the check never promotes one back.
        const known = verdictFor(this.spec.digest)
        const { promise } = this.request<OpenResult>(
          {
            kind: 'open',
            bytes: buffer,
            ...(known?.provider === undefined ? {} : { provider: known.provider }),
            verify: known === null,
            inputLength: this.spec.grid.input,
            layout: this.spec.model.input.layout,
          },
          [buffer],
          onProgress,
        )
        const info = await promise
        if (known === null) {
          rememberVerdict(this.spec.digest, {
            ...(info.info.provider === 'wasm' ? { provider: 'wasm' as const } : {}),
            ...(info.disagreement === undefined ? {} : { disagreement: info.disagreement }),
            ...(info.note === undefined ? {} : { note: info.note }),
          })
        }
        // The sentence the check produced is said every time, because it is
        // about this run as much as about the first one.
        const answer: OpenResult =
          known === null
            ? info
            : {
                ...info,
                ...(known.disagreement === undefined ? {} : { disagreement: known.disagreement }),
                ...(known.note === undefined ? {} : { note: known.note }),
              }
        this.info = answer
        return answer
      })()
    }
    return this.opening
  }

  /**
   * The tensor shapes a graph declares (§34.22), for an `.onnx` that carries
   * no description of its own.
   *
   * Static, because it is asked *before* there is a model to make an engine
   * about: the whole point is to find out what the file is. One worker, one
   * open on the processor, closed again.
   */
  static async shapesOf(bytes: Uint8Array): Promise<ShapesResult> {
    const worker = spawnPredictWorker()
    try {
      return await new Promise<ShapesResult>((resolve, reject) => {
        worker.onmessage = (event: MessageEvent<PredictResponse>) => {
          const response = event.data
          if (response.type === 'progress') return
          if (response.type === 'error') reject(new Error(response.message))
          else resolve(response.payload as ShapesResult)
        }
        worker.onerror = (event) => reject(new Error(`the model worker failed: ${event.message}`))
        const buffer = bytes.slice().buffer
        worker.postMessage({ id: 1, kind: 'shapes', bytes: buffer }, [buffer])
      })
    } finally {
      worker.terminate()
    }
  }

  /** Force a provider: for a reader who asks, and for the tests. */
  async reopen(provider: Provider): Promise<OpenResult> {
    const bytes = await fetchModel(this.modelUrl, this.sha256)
    const buffer = bytes.slice().buffer
    const { promise } = this.request<OpenResult>(
      {
        kind: 'open',
        bytes: buffer,
        provider,
        verify: false,
        inputLength: this.spec.grid.input,
        layout: this.spec.model.input.layout,
      },
      [buffer],
    )
    const info = await promise
    this.info = info
    return info
  }

  /** Every window of a sequence, in order. */
  windowsOf(contig: string): number[] {
    const held = this.spec.contigs.find((entry) => entry.name === contig)
    if (held === undefined) return []
    const count = windowCount(this.spec.grid, held.length)
    return Array.from({ length: count }, (_, k) => k)
  }

  /**
   * Make these windows exist: from the cache where it has them, from the model
   * otherwise, and tell the annotations worker about every one either way.
   *
   * Returns what it cost. Windows already in flight are waited for rather than
   * computed twice.
   */
  async ensureWindows(
    contig: string,
    windows: readonly number[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<RunReport> {
    // What somebody else is already making, and what is left for this call.
    const waiting = windows
      .map((k) => this.inFlight.get(`${contig}:${k}`))
      .filter((promise): promise is Promise<void> => promise !== undefined)
    const wanted = windows.filter((k) => !this.inFlight.has(`${contig}:${k}`))
    if (wanted.length === 0) {
      await Promise.all(waiting)
      return { computed: 0, cached: 0, gaps: 0, msPerWindow: this.rateMs }
    }
    let settle = (): void => {}
    const mine = new Promise<void>((resolve) => {
      settle = resolve
    })
    for (const k of wanted) this.inFlight.set(`${contig}:${k}`, mine)
    try {
      const report: RunReport = { computed: 0, cached: 0, gaps: 0, msPerWindow: this.rateMs }
      const held = await this.cache.read(contig, wanted)
      const ready: PredictedWindow[] = []
      const todo: Pending[] = []
      for (const k of wanted) {
        if (held.has(k)) {
          const values = held.get(k) ?? null
          ready.push({ contig, k, values })
          if (values === null) {
            report.gaps++
            this.tally.gaps++
          } else {
            report.cached++
            this.tally.cached++
          }
        } else todo.push({ contig, k })
      }
      if (ready.length > 0) await this.deliver(ready)
      let done = ready.length
      onProgress?.(done, wanted.length)
      // In chunks, so a long run reports and the worker's own batches stay small.
      const CHUNK = 8
      for (let at = 0; at < todo.length; at += CHUNK) {
        const chunk = todo.slice(at, at + CHUNK)
        const made = await this.compute(chunk)
        const computed = made.filter((window) => window.values !== null).length
        report.computed += computed
        report.gaps += made.length - computed
        this.tally.computed += computed
        this.tally.gaps += made.length - computed
        await this.deliver(made)
        void this.cache.write(contig, made.map((window) => ({ k: window.k, values: window.values })))
        done += chunk.length
        onProgress?.(done, wanted.length)
      }
      // Everything this call asked for exists now, including what another was
      // already making: a run that returns before its own windows are drawable
      // is a run whose report is about nothing.
      await Promise.all(waiting)
      report.msPerWindow = this.rateMs
      return report
    } finally {
      for (const k of wanted) this.inFlight.delete(`${contig}:${k}`)
      settle()
    }
  }

  /** Read these windows' residues and run the model over them. */
  private async compute(windows: readonly Pending[]): Promise<PredictedWindow[]> {
    const { grid, model } = this.spec
    const lengths = new Map(this.spec.contigs.map((contig) => [contig.name, contig.length]))
    const circular = new Set(this.spec.circular)
    const usable: Pending[] = []
    const input = new Float32Array(windows.length * 4 * grid.input)
    const out: PredictedWindow[] = []
    for (const window of windows) {
      const length = lengths.get(window.contig) ?? 0
      const residues = await windowResidues(grid, window.k, length, circular.has(window.contig), async (start, end) => {
        const answer = await this.annotations.request<'residues'>({
          kind: 'residues',
          entry: this.spec.sequence,
          regions: [{ contig: window.contig, start, end }],
        })
        return answer[0] ?? undefined
      })
      // A window the model was not trained to read — more `N` than its training
      // allowed, which is how the ends of a linear chromosome come out — is a
      // gap, never a zero (§18.5).
      if (residues === undefined || unknownFraction(residues) > model.input.maxNFraction) {
        out.push({ contig: window.contig, k: window.k, values: null })
        continue
      }
      oneHot(residues, input, usable.length * 4 * grid.input, model.input.layout)
      usable.push(window)
    }
    if (usable.length === 0) return out
    const batch = input.slice(0, usable.length * 4 * grid.input)
    const buffer = batch.buffer
    const { id, promise } = this.request<RunResult>(
      {
        kind: 'run',
        input: buffer,
        count: usable.length,
        length: grid.input,
        windows: usable.map((window) => ({ contig: window.contig, k: window.k })),
      },
      [buffer],
    )
    this.running = id
    try {
      const result = await promise
      this.rateMs = result.msPerWindow
      for (const window of result.windows) out.push(window)
      return out
    } finally {
      this.running = null
    }
  }

  /** Hand windows to the annotations worker, where the lanes read them. */
  private async deliver(windows: readonly PredictedWindow[]): Promise<void> {
    if (windows.length === 0) return
    // A contact model's windows are squares, not tracks: no lane reads them and
    // the annotations worker holds no set for them (§34.14). They are made,
    // cached and read back here, by the square that draws them.
    if (this.spec.model.output.kind === 'matrix') return
    await this.annotations.request<'predict-windows'>({
      kind: 'predict-windows',
      set: this.spec.set,
      windows: windows.map((window) => ({ ...window })),
    })
  }

  /** Stop a run in flight; the windows already made are kept. */
  cancel(): void {
    if (this.running === null) return
    const { promise } = this.request<null>({ kind: 'cancel', target: this.running })
    void promise.catch(() => {})
  }

  /** Let the model, the GPU memory and the worker go. */
  async close(): Promise<void> {
    if (this.worker === null) return
    try {
      await this.request<null>({ kind: 'close' }).promise
    } catch {
      // Closing a worker that has already failed is not an error worth raising.
    }
    this.worker.terminate()
    this.worker = null
    this.pending.clear()
  }
}
