/**
 * What this machine's graphics hardware is, and what it will let a page do
 * with it (SPECS §26.9).
 *
 * The status bar reports what the tab is spending — bytes held, cores busy —
 * and until now said nothing about the third resource, which on this app is no
 * longer idle: a sequence model runs on the GPU where there is one and is forty
 * times slower where there is not (§34.5). "Why is this taking an hour on my
 * machine and a minute on yours" is then a question about a piece of hardware
 * the reader has no way to see, and the honest answer — *your browser gave this
 * page no adapter* — is one line.
 *
 * **Asked once.** An adapter does not appear or change under a live page, and
 * `requestAdapter` is a permission-shaped call: asking it per frame, or per
 * hover, would be both pointless and rude.
 *
 * **Nothing is created.** This requests an adapter and reads what it says about
 * itself; it never asks for a device, compiles a shader or touches WebGL's
 * debug-renderer extension, which is a fingerprinting surface browsers are
 * right to withhold and which would tell a reader nothing they cannot read
 * here.
 */

/** As much of WebGPU as this module reads; see `predict/runtime.ts` for why it is written out. */
interface MinimalGpu {
  requestAdapter(options?: { powerPreference?: string }): Promise<{
    info?: { vendor?: string; architecture?: string; device?: string; description?: string }
    limits?: Record<string, number>
    features?: Iterable<string>
  } | null>
}

export interface GraphicsReport {
  /**
   * `adapter` — a GPU this page may compute on; `refused` — the browser has
   * WebGPU and would not give one, which is what a blocklisted driver, a
   * headless container or a power-saving setting looks like; `absent` — no
   * WebGPU in this browser at all.
   */
  state: 'adapter' | 'refused' | 'absent'
  /** The shortest true name for the bar: `metal-3`, `nvidia`, `GPU`, or null. */
  short: string | null
  vendor?: string
  architecture?: string
  device?: string
  description?: string
  /** Largest single buffer the adapter will allocate, in bytes. */
  maxBufferBytes?: number
  /** Largest buffer a shader may bind at once, in bytes — the real working limit. */
  maxStorageBytes?: number
  /** Whether the adapter offers half-precision shaders, which halve a model's memory. */
  halfPrecision?: boolean
}

let asked: Promise<GraphicsReport> | null = null

/** What the graphics hardware is, asked once per page. */
export function graphics(): Promise<GraphicsReport> {
  asked ??= probe()
  return asked
}

/** @internal For the tests, which need each case fresh. */
export function resetGraphics(): void {
  asked = null
}

async function probe(): Promise<GraphicsReport> {
  const gpu = (globalThis.navigator as (Navigator & { gpu?: MinimalGpu }) | undefined)?.gpu
  if (gpu === undefined) return { state: 'absent', short: null }
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (adapter === null || adapter === undefined) return { state: 'refused', short: null }
    const info = adapter.info ?? {}
    const limits = adapter.limits ?? {}
    const features = new Set<string>(adapter.features === undefined ? [] : [...adapter.features])
    const word = (value: unknown): string | undefined =>
      typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
    const number = (value: unknown): number | undefined =>
      typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
    const vendor = word(info.vendor)
    const architecture = word(info.architecture)
    const device = word(info.device)
    const description = word(info.description)
    return {
      state: 'adapter',
      // The architecture alone where there is one — `metal-3` says more about
      // what a shader will do than `apple` does — and the vendor behind it only
      // where it adds something, so the bar does not read `apple apple`.
      short: shortName(vendor, architecture) ?? 'GPU',
      ...(vendor === undefined ? {} : { vendor }),
      ...(architecture === undefined ? {} : { architecture }),
      ...(device === undefined ? {} : { device }),
      ...(description === undefined ? {} : { description }),
      ...(number(limits.maxBufferSize) === undefined ? {} : { maxBufferBytes: limits.maxBufferSize }),
      ...(number(limits.maxStorageBufferBindingSize) === undefined
        ? {}
        : { maxStorageBytes: limits.maxStorageBufferBindingSize }),
      halfPrecision: features.has('shader-f16'),
    }
  } catch {
    // A browser that throws rather than answering is one that has WebGPU and
    // will not use it here, which is what `refused` means.
    return { state: 'refused', short: null }
  }
}

/** The shortest true name, for a bar that has one line (§26.9). */
export function shortName(vendor: string | undefined, architecture: string | undefined): string | null {
  if (architecture !== undefined && architecture !== '') return architecture
  if (vendor !== undefined && vendor !== '') return vendor
  return null
}
