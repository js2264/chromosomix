/**
 * Running a sequence model: onnxruntime-web, on the GPU where there is one
 * (SPECS §34.5).
 *
 * Loaded on the first model opened and never before: a session that opens no
 * model pays nothing. The runtime is a dynamic import, so it is a chunk of its
 * own, and its WebAssembly — 28.7 MB, 7 MB over the wire — comes from where
 * this build keeps it ({@link runtimeBase}).
 *
 * **WebGPU, else WebAssembly.** The measured difference on a workstation GPU is
 * 25–30 ms a window against 2.2 s on one WebAssembly thread, so the GPU is
 * where this feature lives and the CPU is the fallback that keeps it working
 * at all. Each is checked rather than trusted: the first window of a session
 * also runs on WebAssembly, and a GPU that disagrees is dropped with a line in
 * the console ({@link ModelSession.verify}). The page sends no COOP/COEP
 * headers (§21), so a WebAssembly session gets one thread; windows are
 * independent, so the pool that matters is a pool of *workers*, which the
 * caller owns.
 *
 * **One execution provider bug worked around.** onnxruntime-web 1.31's WebGPU
 * provider drops the GELU of a `Conv → GELU → Clip` chain at graph optimisation
 * level `extended` and above and returns the convolution's output — garbage,
 * with no error. Models from `gcp-export` have no such chain; one that does is
 * run at level `basic` on WebGPU, which is right and a little slower
 * (`onnx.ts`'s {@link geluClipHazard}).
 */

import type { BaseLayout } from './grid'
import type { InferenceSession, Tensor } from 'onnxruntime-web'

import { cachedModel, forgetModel, keepModel } from './cache'
import { geluClipHazard, graphNodes, readModel } from './onnx'
import { TARGET } from '../version'

/** The runtime this build was written against; its wasm is fetched by version. */
export const RUNTIME_VERSION = '1.31.1'

/**
 * SHA-256 of `ort-wasm-simd-threaded.asyncify.wasm` of {@link RUNTIME_VERSION},
 * as published. Checked before the bytes are compiled when they come from a
 * bucket: the file is served to a page that will execute it, so a mirror that
 * answers with something else is refused rather than run.
 */
export const RUNTIME_SHA256 = 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec'

/**
 * Where this build's runtime wasm lives.
 *
 * The desktop, the npm package and the single file carry their own copy, which
 * the bundler emits beside the code (`new URL(…, import.meta.url)`) or inlines.
 * The site and its archived builds do not: 28.7 MB in every archived commit
 * would spend the GitHub Pages budget a release at a time (docs/deploy.md), so
 * they read one immutable copy on the lab's public bucket — content-addressed by
 * version, cached for a year, and checked against {@link RUNTIME_SHA256}.
 */
export function runtimeBase(): { url: string; verify: boolean } {
  if (TARGET === 'web') {
    return {
      url: `https://rsglab-data.s3.eu-west-3.amazonaws.com/runtime/onnxruntime-web/${RUNTIME_VERSION}/`,
      verify: true,
    }
  }
  return { url: '', verify: false }
}

/** Which provider a session ran on. */
export type Provider = 'webgpu' | 'wasm'

/** What a loaded model can do, and how fast it did it. */
export interface SessionInfo {
  provider: Provider
  /** The adapter, where the provider is the GPU. */
  adapter?: string
  /** Graph optimisation level in force; `basic` where the GELU hazard forced it. */
  optimisation: 'all' | 'basic'
  /** Milliseconds the first window took, which is compilation plus one pass. */
  firstWindowMs: number
}

let runtime: typeof import('onnxruntime-web') | null = null

/** Load onnxruntime-web once, pointed at this build's wasm. */
async function load(): Promise<typeof import('onnxruntime-web')> {
  if (runtime !== null) return runtime
  const ort = await import('onnxruntime-web/webgpu')
  const base = runtimeBase()
  if (base.url !== '') ort.env.wasm.wasmPaths = base.url
  // One thread: a page without COOP/COEP has no `SharedArrayBuffer`, and
  // onnxruntime says so loudly and falls back. Saying it here keeps the console
  // clean and makes the decision visible.
  ort.env.wasm.numThreads = 1
  ort.env.logLevel = 'error'
  runtime = ort
  return ort
}

/**
 * As much of WebGPU as this module reads.
 *
 * Declared here rather than taken from `@webgpu/types`: two optional fields of
 * one object is not worth a dependency on a package that tracks a moving
 * specification, and `navigator.gpu` is absent on most of the browsers this app
 * supports, which is the case the code is written around anyway.
 */
interface MinimalGpu {
  requestAdapter(options?: { powerPreference?: string }): Promise<{
    info?: { vendor?: string; architecture?: string }
  } | null>
}

/** Whether this page could use a GPU at all, and what it is called. */
export async function gpuAdapter(): Promise<string | null> {
  const gpu = (globalThis.navigator as Navigator & { gpu?: MinimalGpu } | undefined)?.gpu
  if (gpu === undefined) return null
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (adapter === null) return null
    const words = [adapter.info?.vendor, adapter.info?.architecture].filter(
      (word): word is string => typeof word === 'string' && word !== '',
    )
    return words.length > 0 ? words.join(' ') : 'GPU'
  } catch {
    return null
  }
}

/**
 * Fetch a model, checking its digest where the catalogue gave one — and keep
 * it under that digest, so the next open is a read and not a download (§34.6).
 *
 * The digest is checked on the way *out of* the cache as well as into it. It
 * costs about a second against the tens a 439 MB fetch costs, and it keeps one
 * rule rather than two: nothing is opened that has not been held against what
 * its catalogue says it is. Bytes that fail are dropped and fetched again.
 */
export async function fetchModel(
  url: string,
  sha256: string | undefined,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  if (sha256 !== undefined) {
    const held = await cachedModel(sha256)
    if (held !== null) {
      if ((await digest(held)) === sha256) {
        onProgress?.(held.length, held.length)
        return held
      }
      await forgetModel(sha256)
    }
  }
  const response = await fetch(url)
  if (!response.ok) throw new Error(`The model could not be read (HTTP ${response.status}).`)
  const total = Number(response.headers.get('content-length') ?? 0)
  const body = response.body
  let bytes: Uint8Array
  if (body === null || onProgress === undefined) {
    bytes = new Uint8Array(await response.arrayBuffer())
  } else {
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let done = 0
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      chunks.push(chunk.value)
      done += chunk.value.length
      onProgress(done, total)
    }
    bytes = new Uint8Array(done)
    let at = 0
    for (const chunk of chunks) {
      bytes.set(chunk, at)
      at += chunk.length
    }
  }
  if (sha256 !== undefined) {
    const got = await digest(bytes)
    if (got !== sha256) {
      throw new Error(
        'This model’s contents do not match the digest its catalogue gives, so it was not loaded.',
      )
    }
    // Awaited, though the model is already in hand: left running, the write
    // races the next open — a reader who re-runs at once would download it
    // again, which is the thing this is for — and a page navigated away from
    // mid-write keeps nothing. It costs one write against the download that
    // has just finished.
    await keepModel(sha256, bytes)
  }
  return bytes
}

/** The SHA-256 of some bytes, as hex, through the platform's own implementation. */
export async function digest(bytes: Uint8Array): Promise<string> {
  const buffer = await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer)
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** One loaded model, on one execution provider. */
export class ModelSession {
  private constructor(
    private readonly session: InferenceSession,
    private readonly ort: typeof import('onnxruntime-web'),
    readonly info: SessionInfo,
    readonly inputName: string,
    readonly outputNames: string[],
    /** How this graph wants its bases in the tensor (§34.2). */
    readonly layout: BaseLayout = 'channels-first',
  ) {}

  /**
   * Open a model on the best provider this machine has.
   *
   * `wanted` forces one, for the agreement check and for a reader who asks.
   */
  static async open(
    bytes: Uint8Array,
    wanted?: Provider,
    layout: BaseLayout = 'channels-first',
  ): Promise<ModelSession> {
    const ort = await load()
    const header = readModel(bytes)
    const hazard = header.graph !== null && geluClipHazard(graphNodes(bytes, header.graph))
    const adapter = wanted === 'wasm' ? null : await gpuAdapter()
    const provider: Provider = wanted ?? (adapter === null ? 'wasm' : 'webgpu')
    // The hazard is the WebGPU provider's; WebAssembly is right at every level.
    const optimisation = hazard && provider === 'webgpu' ? 'basic' : 'all'
    const started = performance.now()
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: [provider],
      graphOptimizationLevel: optimisation,
      ...(provider === 'webgpu' ? { preferredOutputLocation: 'cpu' as const } : {}),
    })
    return new ModelSession(
      session,
      ort,
      {
        provider,
        ...(provider === 'webgpu' && adapter !== null ? { adapter } : {}),
        optimisation,
        firstWindowMs: performance.now() - started,
      },
      session.inputNames[0] ?? 'onehot',
      [...session.outputNames],
      layout,
    )
  }

  /**
   * Run `count` windows, each `4 × length` floats of one-hot DNA.
   *
   * Laid out as the model asks — planar `[count, 4, length]` for a PyTorch
   * graph, interleaved `[count, length, 4]` for a Keras one (§34.2). The
   * caller has already encoded it that way (`oneHot`); this only has to agree
   * about the shape, and the two hold the same number of floats, so a
   * disagreement would be read as sequence rather than refused.
   *
   * Back comes one float array per output, in `outputNames` order, each
   * `count × tracks × output` values.
   */
  async run(input: Float32Array, count: number, length: number): Promise<Float32Array[]> {
    const dims = this.layout === 'channels-last' ? [count, length, 4] : [count, 4, length]
    const tensor = new this.ort.Tensor('float32', input, dims) as Tensor
    const out = await this.session.run({ [this.inputName]: tensor })
    return this.outputNames.map((name) => {
      const data = out[name]?.data
      if (!(data instanceof Float32Array)) {
        throw new Error(`The model returned no ${name}.`)
      }
      return data
    })
  }

  /** Let the GPU memory and the session go. */
  async close(): Promise<void> {
    await this.session.release()
  }

  /**
   * Whether this session agrees with WebAssembly on one window.
   *
   * The accelerator is checked, not trusted: a provider that returns something
   * else for a graph this one accepted — the GELU bug is one way, a driver is
   * another — would draw plausible, wrong tracks with nothing on screen to say
   * so. The answer is the largest difference relative to the WebAssembly
   * output's own range, so a caller can refuse a provider by one number.
   */
  /**
   * The tensor shapes a graph declares, from a session opened and closed again
   * (§34.22).
   *
   * On the processor whatever the machine has: the point is to read a header,
   * not to run anything, and a GPU session costs shader compilation and an
   * upload of every weight for an answer that is in the graph either way.
   *
   * A free dimension comes back as the name the graph gave it — `batch`,
   * `sequence_length` — which is a fact worth keeping: a reader whose model
   * declares nothing fixed should be told that, not shown a zero.
   */
  static async shapesOf(bytes: Uint8Array): Promise<{
    inputs: Array<{ name: string; dims: Array<number | string> }>
    outputs: Array<{ name: string; dims: Array<number | string> }>
  }> {
    const opened = await ModelSession.open(bytes, 'wasm')
    try {
      const read = (
        held: ReadonlyArray<{ name: string; isTensor: boolean; shape?: ReadonlyArray<number | string> }>,
      ): Array<{ name: string; dims: Array<number | string> }> =>
        held
          .filter((value) => value.isTensor)
          .map((value) => ({ name: value.name, dims: [...(value.shape ?? [])] }))
      const session = opened.session
      return {
        inputs: read(session.inputMetadata as never),
        outputs: read(session.outputMetadata as never),
      }
    } finally {
      await opened.close()
    }
  }

  static async disagreement(
    bytes: Uint8Array,
    session: ModelSession,
    input: Float32Array,
    length: number,
  ): Promise<number> {
    // The same layout as the session being checked, or the two would be
    // handed different sequences and would disagree for that reason alone.
    const reference = await ModelSession.open(bytes, 'wasm', session.layout)
    try {
      let want: ReadonlyArray<Float32Array>
      try {
        want = await reference.run(input, 1, length)
      } catch (error) {
        // Told apart from every other failure on purpose. The processor's
        // runtime holds the model and its working tensors in one 32-bit heap,
        // so a model that fits an accelerator's memory can still be beyond it
        // — and then this check cannot be made, which is a different thing
        // from the accelerator being wrong (§34.5).
        throw new ReferenceUnavailable(String(error))
      }
      const got = await session.run(input, 1, length)
      let worst = 0
      let scale = 0
      for (let at = 0; at < want.length; at++) {
        const a = want[at]
        const b = got[at]
        for (let i = 0; i < a.length && i < b.length; i++) {
          const size = Math.abs(a[i])
          if (size > scale) scale = size
          const difference = Math.abs(a[i] - b[i])
          if (difference > worst) worst = difference
        }
      }
      return scale > 0 ? worst / scale : worst
    } finally {
      await reference.close()
    }
  }
}

/** How far a provider may differ from WebAssembly before it is dropped. */
export const AGREEMENT_TOLERANCE = 0.01

/**
 * The processor could not run the model, so the accelerator cannot be checked
 * against it.
 *
 * Not a failure of the model or of the accelerator: WebAssembly's heap is
 * 32-bit and holds the weights and every working tensor at once, which a large
 * model exceeds while the same model is comfortable on a GPU whose memory is
 * counted in gigabytes.
 */
export class ReferenceUnavailable extends Error {
  constructor(readonly reason: string) {
    super(`the processor could not run this model as a reference: ${reason}`)
    this.name = 'ReferenceUnavailable'
  }
}

/**
 * What to do with an accelerator, given how the check went (§34.5).
 *
 * Three outcomes, and the middle one is why this exists at all: an accelerator
 * that **disagrees** is dropped, because it would otherwise draw plausible and
 * wrong tracks with nothing to say so. One that **could not be checked** is
 * kept, and says it was not checked — refusing it instead would mean a model
 * too large for the reference runtime cannot be opened at all, which is the
 * opposite of what the check is for: it would deny the reader the one runtime
 * that can run their model, to protect them from a fault neither runtime has
 * been shown to have.
 */
export function agreementVerdict(
  worst: number | null,
  unavailable: string | null,
): { keepAccelerator: boolean; note?: string } {
  if (unavailable !== null) {
    return {
      keepAccelerator: true,
      note:
        'This model is too large to run on the processor, so the usual check that this machine’s ' +
        'GPU agrees with it could not be made. The tracks are the GPU’s alone; compare them with ' +
        'measured data before trusting a detail.',
    }
  }
  if (worst !== null && !(worst <= AGREEMENT_TOLERANCE)) {
    return {
      keepAccelerator: false,
      note:
        'This machine’s GPU returned different values from the processor for the same window ' +
        `(by ${(worst * 100).toFixed(1)} % of the range), so the tracks are predicted on the processor instead.`,
    }
  }
  return { keepAccelerator: true }
}
