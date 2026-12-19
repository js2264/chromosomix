/**
 * Predicted windows, kept between visits (SPECS §34.6).
 *
 * A window costs a tenth of a second on a laptop's GPU and two seconds on its
 * CPU, so a reader who comes back to a gene should not pay for it twice — and
 * §18.5's rule that a computed vector's *recipe* is persisted and its values
 * are not is about a vector that costs a read to rebuild, not minutes of
 * arithmetic. The values go in the browser's **Cache Storage**, which is bytes
 * on disk, evicted by the browser under pressure like any other cache, and
 * nothing here depends on their being there.
 *
 * **The key is the model and the sequence, never the view.** A window is
 * `/predict/<model digest>/<reference>/<contig>/<k>`: the model by the SHA-256
 * of its file, so two catalogues listing one model share one cache and a
 * retrained model never reads an old one's windows; the reference by the digest
 * of its own name and lengths, so predictions over one assembly are not read
 * over another; the contig and the window index from the grid, which is fixed
 * by the model (`grid.ts`). That is the whole key, because those are the whole
 * of what a window's values depend on.
 *
 * Values are stored exactly as the worker holds them — `tracks × output` halves
 * in the model's own space — so reading one is a fetch and a `Uint16Array`, and
 * a gap is stored as an empty body, which is a fact worth keeping: a window the
 * model cannot read is one not to try again.
 */

/** Where the windows live; bumped if the layout changes. */
const CACHE_NAME = 'chromosomix-predict-1'

/** The scheme of the keys. A real request is never made to it. */
const KEY_ORIGIN = 'https://predict.chromosomix.invalid'

/** A reference, as a cache key: its sequences and their lengths. */
export async function referenceKey(contigs: ReadonlyArray<{ name: string; length: number }>): Promise<string> {
  const text = contigs.map((contig) => `${contig.name}:${contig.length}`).join(',')
  const bytes = new TextEncoder().encode(text)
  const buffer = await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer)
  return [...new Uint8Array(buffer)]
    .slice(0, 8)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function keyFor(model: string, reference: string, contig: string, k: number): string {
  return `${KEY_ORIGIN}/predict/${model}/${reference}/${encodeURIComponent(contig)}/${k}`
}

/**
 * A model's own bytes, kept under its digest (§34.6).
 *
 * The *windows* were cached from the start and the model was not, which the
 * task's own form had been promising all along — *each one file that is
 * downloaded once and kept*. It was downloaded every time: nothing consulted
 * a cache, and a browser will not hold a 439 MB cross-origin response in its
 * HTTP cache, so going back and forward meant fetching it again.
 *
 * Keyed by the digest rather than the address, so two catalogues listing one
 * file share one copy — which is the same thing the windows' keys do, and the
 * reason a model's cached windows survive it being published somewhere else.
 */
function modelKey(digest: string): string {
  return `${KEY_ORIGIN}/model/${digest}`
}

/** The model of this digest, if this browser still has it. */
export async function cachedModel(digest: string): Promise<Uint8Array | null> {
  if (digest === '') return null
  try {
    const store = globalThis.caches
    if (store === undefined) return null
    const cache = await store.open(CACHE_NAME)
    const hit = await cache.match(modelKey(digest))
    if (hit === undefined) return null
    return new Uint8Array(await hit.arrayBuffer())
  } catch {
    return null
  }
}

/** Drop a kept model — for bytes that no longer match the digest they are under. */
export async function forgetModel(digest: string): Promise<void> {
  try {
    const store = globalThis.caches
    if (store === undefined) return
    const cache = await store.open(CACHE_NAME)
    await cache.delete(modelKey(digest))
  } catch {
    // Nothing kept, or nothing to delete.
  }
}

/** Keep a model's bytes under its digest; over quota, keep nothing. */
export async function keepModel(digest: string, bytes: Uint8Array): Promise<void> {
  if (digest === '') return
  try {
    const store = globalThis.caches
    if (store === undefined) return
    const cache = await store.open(CACHE_NAME)
    await cache.put(
      modelKey(digest),
      new Response(bytes.slice().buffer as ArrayBuffer, {
        headers: { 'content-type': 'application/octet-stream' },
      }),
    )
  } catch {
    // Over quota, or no storage: the model is simply fetched again.
  }
}

/**
 * The windows' cache, where the browser has one.
 *
 * Absent in a worker without `caches` — a `file://` page has none, and neither
 * has a test — and then every read misses and every write is dropped, which is
 * exactly how a cache should fail.
 */
export class WindowCache {
  private cache: Cache | null = null
  private opening: Promise<Cache | null> | null = null

  constructor(
    private readonly model: string,
    private readonly reference: string,
  ) {}

  private async open(): Promise<Cache | null> {
    if (this.cache !== null) return this.cache
    if (this.opening === null) {
      this.opening = (async () => {
        try {
          const store = globalThis.caches
          if (store === undefined) return null
          this.cache = await store.open(CACHE_NAME)
          return this.cache
        } catch {
          return null
        }
      })()
    }
    return this.opening
  }

  /**
   * The windows this cache holds, of those asked for.
   *
   * A hit is the window's values, or `null` for a window stored as a gap; a
   * miss is simply absent from the map.
   */
  async read(contig: string, windows: readonly number[]): Promise<Map<number, Uint16Array | null>> {
    const out = new Map<number, Uint16Array | null>()
    const cache = await this.open()
    if (cache === null) return out
    await Promise.all(
      windows.map(async (k) => {
        try {
          const hit = await cache.match(keyFor(this.model, this.reference, contig, k))
          if (hit === undefined) return
          const buffer = await hit.arrayBuffer()
          out.set(k, buffer.byteLength === 0 ? null : new Uint16Array(buffer))
        } catch {
          // A cache that cannot answer is a cache that missed.
        }
      }),
    )
    return out
  }

  /** Keep windows, and gaps as gaps. Failures are silent: this is a cache. */
  async write(contig: string, windows: ReadonlyArray<{ k: number; values: Uint16Array | null }>): Promise<void> {
    const cache = await this.open()
    if (cache === null) return
    await Promise.all(
      windows.map(async ({ k, values }) => {
        try {
          const body = values === null ? new ArrayBuffer(0) : values.slice().buffer
          await cache.put(
            keyFor(this.model, this.reference, contig, k),
            new Response(body as ArrayBuffer, {
              headers: { 'content-type': 'application/octet-stream' },
            }),
          )
        } catch {
          // Over quota, or no storage: the window is simply computed again.
        }
      }),
    )
  }
}

/**
 * Every window this cache holds for its model and reference, by sequence.
 *
 * The cache is the **complete** record of what a model has predicted and the
 * set in the annotations worker is not: that set lets full-resolution windows
 * go as it reaches its memory budget, keeping their summaries, so after a run
 * over a whole genome it holds a fifth of what was computed. A lane is right
 * to work that way — it only ever draws a screenful — and an export is not,
 * because *export this track* means the track and not the part of it that
 * happens to still be in memory (§34.6).
 *
 * In ascending `k` per sequence, which is the order a blend wants and the
 * order a file is written in. A browser with no cache answers with nothing,
 * exactly as every read does.
 */
export async function listWindows(model: string, reference: string): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>()
  try {
    const store = globalThis.caches
    if (store === undefined) return out
    const cache = await store.open(CACHE_NAME)
    const prefix = `${KEY_ORIGIN}/predict/${model}/${reference}/`
    for (const request of await cache.keys()) {
      if (!request.url.startsWith(prefix)) continue
      const rest = request.url.slice(prefix.length)
      const slash = rest.lastIndexOf('/')
      if (slash < 0) continue
      const k = Number(rest.slice(slash + 1))
      if (!Number.isInteger(k) || k < 0) continue
      // The name was encoded on the way in, and a sequence may be called
      // anything a FASTA header allows.
      const contig = decodeURIComponent(rest.slice(0, slash))
      const held = out.get(contig)
      if (held === undefined) out.set(contig, [k])
      else held.push(k)
    }
  } catch {
    return out
  }
  for (const windows of out.values()) windows.sort((a, b) => a - b)
  return out
}

/**
 * What the cache holds, for *What this browser is remembering*.
 *
 * Models are counted apart from windows: one of them is the size of thousands,
 * so a single checkpoint folded into the window count would read as a browser
 * remembering far more work than it has.
 */
export async function cacheUsage(): Promise<{
  windows: number
  bytes: number
  models: number
  modelBytes: number
}> {
  const empty = { windows: 0, bytes: 0, models: 0, modelBytes: 0 }
  try {
    const store = globalThis.caches
    if (store === undefined) return empty
    const cache = await store.open(CACHE_NAME)
    const prefix = `${KEY_ORIGIN}/model/`
    const usage = { ...empty }
    for (const key of await cache.keys()) {
      const hit = await cache.match(key)
      const size = Number(hit?.headers.get('content-length') ?? 0)
      if (key.url.startsWith(prefix)) {
        usage.models++
        usage.modelBytes += size
      } else {
        usage.windows++
        usage.bytes += size
      }
    }
    return usage
  } catch {
    return empty
  }
}

/** Forget every predicted window this browser is keeping. */
export async function clearWindowCache(): Promise<void> {
  try {
    await globalThis.caches?.delete(CACHE_NAME)
  } catch {
    // Nothing kept, or nothing to delete.
  }
}
