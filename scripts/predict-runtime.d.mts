/**
 * Types for `predict-runtime.mjs`, which is plain JavaScript for the reason
 * `csp.mjs` is: three Vite configs import it, and a build input that needed
 * compiling before the build could run would be a bootstrapping problem.
 */

/** The published runtime's version, kept in step with `src/predict/runtime.ts`. */
export declare const RUNTIME_VERSION: string

/** Where the published runtime of that version lives, as a prefix. */
export declare function runtimeBaseUrl(version?: string): string

/** The resolution condition for the runtime build that carries no WebAssembly of its own (§34.5). */
export declare const EXTERN_WASM_CONDITION: string
