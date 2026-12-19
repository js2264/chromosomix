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

import { packHalf } from './f16'
import type { PredictRequest, PredictResponse, RunResult } from './protocol'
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

async function open(request: Extract<PredictRequest, { kind: 'open' }>): Promise<void> {
  await session?.close()
  modelBytes = new Uint8Array(request.bytes)
  const layout = request.layout ?? 'channels-first'
  let opened = await ModelSession.open(modelBytes, request.provider, layout)
  let disagreement: number | undefined
  let note: string | undefined
  if (request.verify && opened.info.provider !== 'wasm') {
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
      await opened.close()
      opened = await ModelSession.open(modelBytes, 'wasm', layout)
    }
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
    },
  })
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
    // One window's values, track after track, in the order the model's outputs
    // were declared — which is the order its metadata lists them in.
    const perWindow = outputs.reduce((total, values) => total + values.length / count, 0)
    for (let row = 0; row < count; row++) {
      const values = new Float32Array(perWindow)
      let at = 0
      for (const tensor of outputs) {
        const width = tensor.length / count
        values.set(tensor.subarray(row * width, (row + 1) * width), at)
        at += width
      }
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

self.onmessage = async (event: MessageEvent<PredictRequest>) => {
  const request = event.data
  try {
    switch (request.kind) {
      case 'open':
        await open(request)
        break
      case 'run':
        await run(request)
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
    if (request.kind === 'run') cancelled.delete(request.id)
  }
}
