/**
 * Where each build's copy of the model runtime's WebAssembly comes from
 * (SPECS §34.5).
 *
 * onnxruntime-web's bundle inlines its JavaScript glue — a hundred kilobytes,
 * in a chunk nothing loads until a model is opened — and fetches its
 * WebAssembly beside itself: `new URL('ort-wasm-simd-threaded.asyncify.wasm',
 * import.meta.url)`. Vite sees that and emits the file into the build, which is
 * right for the targets that carry their own copy and wrong for the three that
 * are size-capped:
 *
 * - **the site**, whose every push is archived at `/v/<commit>/` for ever and
 *   whose releases are kept for ever beside them (docs/deploy.md): 28.7 MB a
 *   build would spend the 1 GB GitHub Pages budget a release at a time;
 * - **the archived builds** themselves, held to 12 MB by `pinned-shape.mjs`;
 * - **the npm package**, held to 12 MB by `package-shape.mjs`, since a `npm
 *   install -g chromosomix` should not drag thirty megabytes of runtime onto a
 *   machine that may only ever use the command line.
 *
 * Those three read one immutable copy on the lab's public bucket, by version,
 * checked against its digest before it is compiled (`predict/runtime.ts`); the
 * desktop build emits its own copy beside the app, and the single file inlines
 * it, because neither can rely on a network.
 *
 * This plugin is how the first three say so: it rewrites that one `new URL`
 * into the bucket's address, which leaves Vite with no asset to emit. The
 * runtime's own `wasmPaths` would override the address at run time anyway, so
 * what the rewrite removes is a copy nothing fetches.
 */

/** The published runtime: kept in step with `src/predict/runtime.ts`. */
export const RUNTIME_VERSION = '1.31.1'

/** Where the published copy lives, as a prefix the runtime reads both files from. */
export function runtimeBaseUrl(version = RUNTIME_VERSION) {
  return `https://rsglab-data.s3.eu-west-3.amazonaws.com/runtime/onnxruntime-web/${version}/`
}

/**
 * The resolution condition that gives a build the runtime's **extern-wasm**
 * entry point.
 *
 * onnxruntime-web publishes two shapes of the same runtime under one specifier.
 * The default (`ort.webgpu.bundle.min.mjs`) inlines the JavaScript glue and
 * names its WebAssembly with `new URL(…, import.meta.url)`, which a bundler
 * resolves and emits — right where a build carries its own copy, wrong where it
 * must not. Under this condition the package resolves to the other
 * (`ort.webgpu.min.mjs`), which names neither file in its source and reads both
 * from `env.wasm.wasmPaths` at run time: nothing is emitted, and the address is
 * the bucket's.
 *
 * The package's own condition name, so this is the dependency's supported way
 * of asking rather than a path into its `dist/` — which an upgrade could move
 * without the build noticing.
 */
export const EXTERN_WASM_CONDITION = 'onnxruntime-web-use-extern-wasm'
