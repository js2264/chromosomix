/**
 * The model runtime, as the single-file build has it: not at all (SPECS §34.5).
 *
 * `vite.standalone.config.ts` resolves `onnxruntime-web/webgpu` to this module,
 * so the runtime never enters that bundle. Two measurements decided it, and
 * both are worth keeping written down:
 *
 * - **Size.** Every asset of that target becomes a data URI, so the runtime's
 *   28.7 MB of WebAssembly arrives as ~38 MB of base64 — and, inlined again
 *   into the worker that holds it, took one 14 MB file to **93 MB**.
 * - **It would not work anyway.** A `file://` page has an opaque origin and the
 *   build's own policy is `connect-src data:` (§19), so it can fetch nothing:
 *   not the runtime, and not the 60 MB model, which has to come from somewhere.
 *
 * So the feature is absent there rather than present and broken, which is the
 * same answer §29.2 gives for a dev feature that is switched off. The rest of
 * the single file is unchanged — every map, every track, every analysis that
 * reads what is already in the page.
 */

/** What any use of the runtime answers with in this build. */
function absent(): never {
  throw new Error(
    'This single-file build cannot predict tracks: it has no model runtime, and a page opened ' +
      'from a disk can fetch neither one nor a model. Use the web app, the desktop app or the ' +
      'command line for that.',
  )
}

export const env = {
  wasm: { wasmPaths: '', numThreads: 1 },
  logLevel: 'error',
}

export const InferenceSession = {
  create: absent,
}

export class Tensor {
  constructor() {
    absent()
  }
}
