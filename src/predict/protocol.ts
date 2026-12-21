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

/**
 * Score every base of a region by mutating it (§34.13).
 *
 * The whole loop runs in the worker, not on the page. A region of 150 bases is
 * 450 mutant windows, and the yeast model's window is 16,000 bases — posting
 * those as encoded tensors would move 115 MB through the structured clone for
 * one logo, to save a few lines here. What crosses instead is the window's
 * residues once, and `tracks × bases` floats back.
 */
export interface AttributeRequest {
  id: number
  kind: 'attribute'
  /** The window's input as residues: what to encode, and what each base is. */
  residues: ArrayBuffer
  /** Where the region starts in that input. */
  at: number
  /** Where it starts in the window's output, where the objective is summed. */
  from: number
  /** Bases to score. */
  bases: number
  /** The model's geometry, for summing a track over the region. */
  tracks: number
  cells: number
  bin: number
  /** The space the outputs are in, and each track's arcsinh scale, to total in CPM. */
  space: 'arcsinh' | 'cpm'
  scale: number[]
  /** Mutants per forward pass; the worker clamps it to what it can allocate. */
  batch: number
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

/**
 * What shapes a graph declares, without running it (§34.22).
 *
 * For an `.onnx` that carries no description of its own: the session is opened
 * on the processor, its declared input and output tensors are read, and it is
 * closed again. One load of the weights to find out what they are — the price
 * of a file that does not say — and the run opens it properly afterwards.
 */
export interface ShapesRequest {
  id: number
  kind: 'shapes'
  bytes: ArrayBuffer
}

/** What `shapes` answers: the graph's own declared tensors. */
export interface ShapesResult {
  inputs: Array<{ name: string; dims: Array<number | string> }>
  outputs: Array<{ name: string; dims: Array<number | string> }>
}

export type PredictRequest =
  | OpenRequest
  | RunRequest
  | AttributeRequest
  | CloseRequest
  | CancelRequest
  | ShapesRequest

/** What `open` answers: how the model will run, and what it disagreed by. */
export interface OpenResult {
  info: SessionInfo
  /** Largest relative disagreement with WebAssembly, where it was checked. */
  disagreement?: number
  /** Said when a provider was dropped for disagreeing. */
  note?: string
  /** Output tensor names, in order. */
  outputs: string[]
  /**
   * Seconds each phase of the open took, in the order they happened (§34.18).
   *
   * Reported because on a gigabyte of weights they are *minutes*, and because
   * which of them is the minute differs by model and by machine: a reader who
   * waited deserves to be told where the wait went, and the one who has to
   * decide whether to turn the check off needs the number to decide on.
   */
  timings?: Array<{ phase: string; seconds: number }>
}

/** What `run` answers: the windows, packed as halves, track-major. */
export interface RunResult {
  windows: Array<{ contig: string; k: number; values: Uint16Array | null }>
  /** Milliseconds a window took in this batch, for the estimate's rate. */
  msPerWindow: number
}

/** What `attribute` answers: one score per base per track, and the reference it is a drop from. */
export interface AttributeResult {
  /** `tracks × bases` scores, track-major, in CPM. */
  scores: Float32Array
  /** The reference total per track over the region, in CPM. */
  reference: Float32Array
  /** The residues scored, for the logo's letters. */
  bases: Uint8Array
  /** Milliseconds a mutant window took, for the estimate's rate. */
  msPerWindow: number
}

export type PredictResponse =
  | { type: 'result'; id: number; payload: OpenResult | RunResult | AttributeResult | ShapesResult | null }
  | { type: 'error'; id: number; message: string; cancelled?: boolean }
  | {
      type: 'progress'
      id: number
      done: number
      total: number
      /**
       * What is happening, where a count would say nothing (§34.18).
       *
       * A `run`'s progress is windows out of windows and needs no words. An
       * `open`'s is a sequence of named waits with no numerator — reading the
       * graph, checking the accelerator — and the longest of them, on a
       * gigabyte of weights, is minutes. Said rather than left blank.
       */
      note?: string
    }
