/**
 * The model worker: the one thread that holds a GPU (SPECS §34.5).
 *
 * A forward pass is a tenth of a second on a laptop's GPU and two seconds on
 * its CPU, so it gets a worker of its own — never the annotations worker, which
 * answers every lane's `sample` and would stall every bigWig behind a pass
 * (§18.3). It holds one session, runs batches of windows, and reports progress
 * between them so a whole-genome run can be watched and stopped.
 *
 * Cancellation is cooperative, as everywhere else here: the loop checks between
 * batches, so a Stop lands within one batch rather than killing a pass
 * mid-flight.
 */

import { ALTERNATIVES, scoresFrom, totalOver, writeMutants } from './attribution'
import { packHalf } from './f16'
import { gridOf, oneHot } from './grid'
import { toUnits } from './model'
import type { AttributeResult, PredictRequest, PredictResponse, RunResult } from './protocol'
import { ModelSession, ReferenceUnavailable, agreementVerdict } from './runtime'

/** Windows per `run` call, between which a cancel is seen and progress is sent. */
const BATCH = 4

let session: ModelSession | null = null
/** Kept so a provider that disagrees can be reopened on WebAssembly. */
let modelBytes: Uint8Array | null = null
const cancelled = new Set<number>()

function post(response: PredictResponse, transfer: Transferable[] = []): void {
  ;(self as unknown as Worker).postMessage(response, transfer)
}

/** A one-hot window of all `N`: every value zero — what the agreement check reads. */
function blankWindow(length: number): Float32Array {
  return new Float32Array(4 * length)
}

/**
 * Opening a model, phase by phase, each of them said out loud (§34.18).
 *
 * The download has a percentage and reports itself. What follows it had none
 * and said nothing, and on a gigabyte of weights it is the *longer* half:
 * onnxruntime parses the graph, deserialises every weight, plans the memory
 * and — on an accelerator — compiles shaders and uploads the lot. Then the
 * agreement check opens the model a **second** time on WebAssembly and runs a
 * window through each provider, because a GPU that miscompiles an activation
 * would otherwise draw plausible, wrong tracks with nothing to say so (§34.5).
 * For Enformer, 989 MB of fp32, that is two gigabyte-scale graph loads and two
 * forward passes between the progress bar reaching 100 % and the first tile
 * appearing.
 *
 * None of it can be given a percentage: onnxruntime reports nothing from
 * inside a session create. What it can be given is a name and, afterwards, a
 * number — so the phases are announced as they start and timed as they end,
 * and the run's own note says where the wait went.
 */
async function open(request: Extract<PredictRequest, { kind: 'open' }>): Promise<void> {
  await session?.close()
  modelBytes = new Uint8Array(request.bytes)
  const layout = request.layout ?? 'channels-first'
  const timings: Array<{ phase: string; seconds: number }> = []
  let at = performance.now()
  /** Close off the phase that was running and announce the next one. */
  const phase = (done: string, next?: string): void => {
    timings.push({ phase: done, seconds: (performance.now() - at) / 1000 })
    at = performance.now()
    if (next !== undefined) post({ type: 'progress', id: request.id, done: 0, total: 0, note: next })
  }

  post({ type: 'progress', id: request.id, done: 0, total: 0, note: 'reading the graph' })
  let opened = await ModelSession.open(modelBytes, request.provider, layout)
  let disagreement: number | undefined
  let note: string | undefined
  if (request.verify && opened.info.provider !== 'wasm') {
    phase('reading the graph', 'checking this machine’s GPU against its processor')
    // One window through both providers. A GPU that disagrees is dropped: it
    // would otherwise draw plausible, wrong tracks with nothing to say so.
    const probe = blankWindow(request.inputLength)
    let unavailable: string | null = null
    try {
      disagreement = await ModelSession.disagreement(modelBytes, opened, probe, request.inputLength)
    } catch (error) {
      // Only the reference failing is survivable; anything else — including
      // the accelerator's own run — is this model not working here, and is
      // reported as such rather than hidden behind a note about a check.
      if (!(error instanceof ReferenceUnavailable)) throw error
      unavailable = error.reason
    }
    const verdict = agreementVerdict(disagreement ?? null, unavailable)
    note = verdict.note
    if (!verdict.keepAccelerator) {
      phase('checking the GPU against the processor', 'reading the graph again, for the processor')
      await opened.close()
      opened = await ModelSession.open(modelBytes, 'wasm', layout)
      phase('reading the graph again')
    } else {
      phase('checking the GPU against the processor')
    }
  } else {
    phase('reading the graph')
  }
  session = opened
  post({
    type: 'result',
    id: request.id,
    payload: {
      info: opened.info,
      ...(disagreement === undefined ? {} : { disagreement }),
      ...(note === undefined ? {} : { note }),
      outputs: opened.outputNames,
      timings,
    },
  })
}

/**
 * What a graph declares, for a file that describes itself no other way (§34.22).
 *
 * Opened and closed again, leaving whatever session was already here alone: a
 * reader describing a dropped `.onnx` may have another model running, and the
 * cost of finding out what their file is should not be the loss of what they
 * were doing.
 */
async function shapes(request: Extract<PredictRequest, { kind: 'shapes' }>): Promise<void> {
  const payload = await ModelSession.shapesOf(new Uint8Array(request.bytes))
  post({ type: 'result', id: request.id, payload })
}

async function run(request: Extract<PredictRequest, { kind: 'run' }>): Promise<void> {
  const held = session
  if (held === null) throw new Error('No model is open in this session.')
  const input = new Float32Array(request.input)
  const windowFloats = 4 * request.length
  const out: RunResult['windows'] = []
  const started = performance.now()
  for (let from = 0; from < request.count; from += BATCH) {
    if (cancelled.has(request.id)) {
      const error: PredictResponse = { type: 'error', id: request.id, message: 'cancelled', cancelled: true }
      post(error)
      return
    }
    const count = Math.min(BATCH, request.count - from)
    const slice = input.subarray(from * windowFloats, (from + count) * windowFloats)
    const outputs = await held.run(slice, count, request.length)
    for (let row = 0; row < count; row++) {
      const values = windowValues(outputs, count, row)
      const window = request.windows[from + row]
      out.push({ contig: window.contig, k: window.k, values: packHalf(values) })
    }
    post({ type: 'progress', id: request.id, done: Math.min(from + count, request.count), total: request.count })
  }
  const payload: RunResult = {
    windows: out,
    msPerWindow: (performance.now() - started) / Math.max(1, request.count),
  }
  post(
    { type: 'result', id: request.id, payload },
    out.map((window) => window.values).filter((values): values is Uint16Array => values !== null).map((values) => values.buffer),
  )
}

/**
 * One window's values out of however many tensors the model returned, track
 * after track, in the order the outputs were declared — which is the order its
 * metadata lists them in.
 */
function windowValues(outputs: ReadonlyArray<Float32Array>, count: number, row: number): Float32Array {
  const width = outputs.reduce((total, values) => total + values.length / count, 0)
  const values = new Float32Array(width)
  let at = 0
  for (const tensor of outputs) {
    const each = tensor.length / count
    values.set(tensor.subarray(row * each, (row + 1) * each), at)
    at += each
  }
  return values
}

/**
 * Score a region's bases by mutating each of them (§34.13).
 *
 * The reference window is encoded once and every mutant is a copy of it with
 * four floats rewritten, so what this costs is forward passes and nothing else.
 * The mutants go through in batches, between which a cancel is seen — a run of
 * 450 passes is a minute on the yeast model and has to be stoppable — and the
 * objective is totalled in CPM, per track, over the same fixed region for every
 * one of them.
 */
async function attribute(request: Extract<PredictRequest, { kind: 'attribute' }>): Promise<void> {
  const held = session
  if (held === null) throw new Error('No model is open in this session.')
  const residues = new Uint8Array(request.residues)
  const inputLength = residues.length
  const grid = gridOf({ input: inputLength, output: request.cells * request.bin, offset: 0, bin: request.bin })
  const plan = { at: request.at, bases: request.bases }

  const reference = new Float32Array(4 * inputLength)
  oneHot(residues, reference, 0, held.layout)

  // The totals the drops are measured from: the sequence as it is.
  const refOut = await held.run(reference, 1, inputLength)
  const refValues = windowValues(refOut, 1, 0)
  const refTotals: number[] = []
  for (let track = 0; track < request.tracks; track++) {
    refTotals.push(totalCpm(refValues, grid, track, request, request.from))
  }

  const all = request.bases * ALTERNATIVES
  const batch = Math.max(1, Math.min(request.batch, all))
  const scratch = new Float32Array(4 * inputLength * batch)
  const totals: number[][] = Array.from({ length: request.tracks }, () => [])
  const of: Array<{ base: number }> = []
  const started = performance.now()
  let passes = 0
  let next = 0
  for (;;) {
    if (cancelled.has(request.id)) {
      post({ type: 'error', id: request.id, message: 'cancelled', cancelled: true })
      return
    }
    const made = writeMutants(reference, scratch, plan, residues, held.layout, next, batch, inputLength)
    if (made.filled === 0) break
    next = made.next
    const outputs = await held.run(scratch.subarray(0, made.filled * 4 * inputLength), made.filled, inputLength)
    for (let row = 0; row < made.filled; row++) {
      const values = windowValues(outputs, made.filled, row)
      for (let track = 0; track < request.tracks; track++) {
        totals[track].push(totalCpm(values, grid, track, request, request.from))
      }
    }
    of.push(...made.of)
    passes += made.filled
    post({ type: 'progress', id: request.id, done: passes, total: all })
  }

  const payload: AttributeResult = {
    scores: scoresFrom(refTotals, totals, of, request.bases),
    reference: Float32Array.from(refTotals),
    bases: residues.slice(request.at, request.at + request.bases),
    msPerWindow: (performance.now() - started) / Math.max(1, passes),
  }
  post({ type: 'result', id: request.id, payload }, [
    payload.scores.buffer,
    payload.reference.buffer,
    payload.bases.buffer,
  ])
}

/**
 * One track's total over the region, in CPM.
 *
 * Converted value by value before being summed, because the model's arcsinh is
 * not linear: the sinh of a sum is not the sum of the sinhs, and totalling in
 * the model's own space and converting once would be a different number
 * altogether — larger, by more the louder the region.
 */
function totalCpm(
  values: Float32Array,
  grid: ReturnType<typeof gridOf>,
  track: number,
  request: Extract<PredictRequest, { kind: 'attribute' }>,
  from: number,
): number {
  if (request.space === 'cpm') return totalOver(values, grid, track, from, request.bases)
  const scale = request.scale[track] ?? 1
  let sum = 0
  for (let j = from; j < from + request.bases; j++) {
    const cell = grid.bin === 1 ? j : Math.floor(j / grid.bin)
    sum += toUnits(values[track * grid.cells + cell] ?? 0, scale, 'arcsinh', 'cpm')
  }
  return sum
}

self.onmessage = async (event: MessageEvent<PredictRequest>) => {
  const request = event.data
  try {
    switch (request.kind) {
      case 'open':
        await open(request)
        break
      case 'shapes':
        await shapes(request)
        break
      case 'run':
        await run(request)
        break
      case 'attribute':
        await attribute(request)
        break
      case 'close':
        await session?.close()
        session = null
        modelBytes = null
        post({ type: 'result', id: request.id, payload: null })
        break
      case 'cancel':
        cancelled.add(request.target)
        post({ type: 'result', id: request.id, payload: null })
        break
    }
  } catch (error) {
    post({
      type: 'error',
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    })
  } finally {
    if (request.kind === 'run' || request.kind === 'attribute') cancelled.delete(request.id)
  }
}
