/**
 * What the page asks the model worker, and what comes back (SPECS §34.5).
 *
 * The fourth worker kind, and the only one that holds a GPU. One request opens
 * a model, one runs windows, one closes it; progress comes back on the running
 * one, which is the request a whole-genome run spends minutes in and which a
 * Stop has to reach.
 */

import type { BaseLayout } from './grid'
import type { Provider, SessionInfo } from './runtime'

/** Open a model and tell the page what it can do. */
export interface OpenRequest {
  id: number
  kind: 'open'
  /** The model's bytes, transferred to the worker. */
  bytes: ArrayBuffer
  /** Which provider to force; absent means the best this machine has. */
  provider?: Provider
  /** Check the provider against WebAssembly on the first window (§34.5). */
  verify: boolean
  /** The input length, for the verification window. */
  inputLength: number
  /**
   * How the bases are laid out in the tensor (§34.2).
   *
   * On `open` rather than on each `run`, because it is a property of the graph
   * and not of a batch — and because the verification window the session
   * builds for itself has to be shaped the same way the real ones are.
   */
  layout?: BaseLayout
}

/** Run windows: one-hot input, planar, `count × 4 × length` floats. */
export interface RunRequest {
  id: number
  kind: 'run'
  input: ArrayBuffer
  count: number
  length: number
  /** Which window each row of the batch is, echoed back with its values. */
  windows: Array<{ contig: string; k: number }>
}

export interface CloseRequest {
  id: number
  kind: 'close'
}

export interface CancelRequest {
  id: number
  kind: 'cancel'
  target: number
}

export type PredictRequest = OpenRequest | RunRequest | CloseRequest | CancelRequest

/** What `open` answers: how the model will run, and what it disagreed by. */
export interface OpenResult {
  info: SessionInfo
  /** Largest relative disagreement with WebAssembly, where it was checked. */
  disagreement?: number
  /** Said when a provider was dropped for disagreeing. */
  note?: string
  /** Output tensor names, in order. */
  outputs: string[]
}

/** What `run` answers: the windows, packed as halves, track-major. */
export interface RunResult {
  windows: Array<{ contig: string; k: number; values: Uint16Array | null }>
  /** Milliseconds a window took in this batch, for the estimate's rate. */
  msPerWindow: number
}

export type PredictResponse =
  | { type: 'result'; id: number; payload: OpenResult | RunResult | null }
  | { type: 'error'; id: number; message: string; cancelled?: boolean }
  | { type: 'progress'; id: number; done: number; total: number }
