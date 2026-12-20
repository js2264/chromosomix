/**
 * Predicting on the command line (SPECS §34.9).
 *
 * The third surface every task has (§18.1), and the one place this feature's
 * runtime is chosen rather than given: in a browser there is one answer,
 * onnxruntime-web on the GPU where there is one; in Node there are two, and
 * they differ by an order of magnitude.
 *
 * - **`onnxruntime-node`**, if it is installed beside the command: the native
 *   runtime, which was 165 ms a window on four cores of a modest machine and
 *   uses a CUDA GPU where the machine has one. An **optional peer**, never a
 *   dependency: it unpacks to ~300 MB with every provider's shared libraries,
 *   and `npm install -g chromosomix` must not drag that onto a machine that
 *   only ever opens a cooler.
 * - **`onnxruntime-web`**, which the package already carries for the viewer:
 *   its WebAssembly runs in Node with no headers to ask for, so it can use
 *   several threads — 678 ms a window on four, against 2.2 s on one.
 *
 * So: the native one where it is there, the WebAssembly one otherwise, and a
 * refusal that names the install where neither is (`npm i -g onnxruntime-node`).
 * Which one ran is written into every run's notes, because a number that took
 * ten times as long for the same answer is a fact about the machine the reader
 * should not have to guess at.
 */

import { coverageSpace } from './model'
import type { PredictModel } from './model'
import { gridOf, oneHot, unknownFraction, windowResidues, type BaseLayout, type Grid, cellAt } from './grid'
import { toUnits, type PredictUnits } from './model'

/** Which runtime answered, for the run's notes. */
export type NodeRuntime = 'onnxruntime-node' | 'onnxruntime-web'

/** What a session can do, whichever runtime is behind it. */
export interface NodeSession {
  runtime: NodeRuntime
  /** Threads the runtime was given, where it has a choice. */
  threads: number
  run(input: Float32Array, count: number, length: number): Promise<Float32Array[]>
  close(): Promise<void>
}

/** The sentence a machine with neither runtime gets. */
export const NO_RUNTIME =
  'Predicting needs a model runtime, and neither onnxruntime-node nor onnxruntime-web is installed ' +
  'beside this command. Install the native one for speed — npm i -g onnxruntime-node — or the ' +
  'WebAssembly one, npm i -g onnxruntime-web.'

/**
 * Open a model in Node: the native runtime where it is installed, else the
 * WebAssembly one.
 *
 * `threads` is how many the WebAssembly runtime may use; the native one picks
 * its own. `prefer` forces one, for the tests and for a reader comparing them.
 */
export async function openNodeSession(
  bytes: Uint8Array,
  options: { threads?: number; prefer?: NodeRuntime; layout?: BaseLayout } = {},
): Promise<NodeSession> {
  const threads = Math.max(1, options.threads ?? 4)
  const order: NodeRuntime[] =
    options.prefer === undefined
      ? ['onnxruntime-node', 'onnxruntime-web']
      : [options.prefer]
  const failures: string[] = []
  for (const runtime of order) {
    try {
      // A bare specifier through a variable, so a bundler leaves it alone and
      // resolves nothing: both runtimes are optional here, and a build that
      // compiled either in would carry what this file exists to avoid.
      const module = (await import(/* @vite-ignore */ runtime)) as typeof import('onnxruntime-common')
      if (runtime === 'onnxruntime-web') {
        const env = (module as unknown as { env: { wasm: { numThreads: number }; logLevel: string } }).env
        env.wasm.numThreads = threads
        env.logLevel = 'error'
      }
      const session = await module.InferenceSession.create(bytes, {
        executionProviders: runtime === 'onnxruntime-node' ? ['cpu'] : ['wasm'],
        graphOptimizationLevel: 'all',
      })
      const inputName = session.inputNames[0] ?? 'onehot'
      const outputNames = [...session.outputNames]
      return {
        runtime,
        threads: runtime === 'onnxruntime-node' ? 0 : threads,
        async run(input, count, length) {
          const tensor = new module.Tensor(
            'float32',
            input,
            options.layout === 'channels-last' ? [count, length, 4] : [count, 4, length],
          )
          const out = await session.run({ [inputName]: tensor })
          return outputNames.map((name) => {
            const data = out[name]?.data
            if (!(data instanceof Float32Array)) throw new Error(`the model returned no ${name}`)
            return data
          })
        },
        async close() {
          await session.release()
        },
      }
    } catch (error) {
      failures.push(`${runtime}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  throw new Error(`${NO_RUNTIME}\n  ${failures.join('\n  ')}`)
}

/** One sequence's predictions, per base, per track asked for. */
export interface PredictedSequence {
  contig: string
  /** `tracks × length` values, track-major, in the units asked for. */
  values: Float32Array
  windows: number
  gaps: number
}

/**
 * Predict one sequence, window by window, blending the overlaps exactly as the
 * lanes do (`annotations/worker/predicted.ts`).
 *
 * `read` answers residues; `report` is told how many windows are done.
 */
export async function predictSequence(
  session: NodeSession,
  model: PredictModel,
  tracks: readonly number[],
  contig: string,
  length: number,
  circular: boolean,
  read: (start: number, end: number) => Promise<Uint8Array | undefined>,
  units: PredictUnits,
  report?: (done: number, total: number) => void,
  batchSize = 4,
): Promise<PredictedSequence> {
  const grid = gridOf({
    input: model.input.length,
    output: model.output.length,
    offset: model.output.offset,
    bin: model.output.bin,
    kind: model.output.kind,
  })
  const count = Math.max(0, Math.ceil(length / grid.tile))
  const total = new Float64Array(tracks.length * length)
  const weight = new Float64Array(length)
  let gaps = 0
  let done = 0
  for (let from = 0; from < count; from += batchSize) {
    const batch: number[] = []
    const input = new Float32Array(Math.min(batchSize, count - from) * 4 * grid.input)
    for (let k = from; k < Math.min(count, from + batchSize); k++) {
      const residues = await windowResidues(grid, k, length, circular, read)
      if (residues === undefined || unknownFraction(residues) > model.input.maxNFraction) {
        gaps++
        continue
      }
      oneHot(residues, input, batch.length * 4 * grid.input, model.input.layout)
      batch.push(k)
    }
    if (batch.length > 0) {
      const outputs = await session.run(input.subarray(0, batch.length * 4 * grid.input), batch.length, grid.input)
      addBatch(outputs, batch, batch.length, grid, tracks, length, circular, total, weight)
    }
    done += Math.min(batchSize, count - from)
    report?.(done, count)
  }
  const values = new Float32Array(tracks.length * length)
  for (let t = 0; t < tracks.length; t++) {
    for (let at = 0; at < length; at++) {
      const w = weight[at]
      values[t * length + at] =
        w > 0 ? toUnits(total[t * length + at] / w, model.scale[tracks[t]], coverageSpace(model), units) : Number.NaN
    }
  }
  return { contig, values, windows: count - gaps, gaps }
}

/** One batch's outputs, weighted into the running sums. */
function addBatch(
  outputs: Float32Array[],
  windows: readonly number[],
  count: number,
  grid: Grid,
  tracks: readonly number[],
  length: number,
  circular: boolean,
  total: Float64Array,
  weight: Float64Array,
): void {
  // The model's outputs, laid out as one window's tracks in output order.
  const perWindow = outputs.reduce((sum, values) => sum + values.length / count, 0)
  const flat = new Float32Array(perWindow)
  for (let row = 0; row < count; row++) {
    let at = 0
    for (const tensor of outputs) {
      const width = tensor.length / count
      flat.set(tensor.subarray(row * width, (row + 1) * width), at)
      at += width
    }
    const start = windows[row] * grid.tile - grid.fade
    for (let j = 0; j < grid.output; j++) {
      const at = start + j
      // A circle has no ends to fall off: what runs past one is the other's
      // (§8.15), and it is the window that cross-fades the origin.
      const position = circular ? ((at % length) + length) % length : at
      if (position < 0 || position >= length) continue
      const w = weightOf(grid, j)
      if (w <= 0) continue
      weight[position] += w
      for (let t = 0; t < tracks.length; t++) {
        total[t * length + position] += w * flat[tracks[t] * grid.cells + cellAt(grid, j)]
      }
    }
  }
}

/** `weightAt`, inlined to keep this module's hot loop free of a call per base. */
function weightOf(grid: Grid, j: number): number {
  const ramp = 2 * grid.fade
  if (ramp === 0) return 1
  return Math.max(0, Math.min(1, (j + 0.5) / ramp, (grid.output - j - 0.5) / ramp))
}
