// @dev-feature predict
/**
 * The model itself, kept between opens (§34.6).
 *
 * The *windows* were cached from the beginning; the model was not, and the
 * task's own form had been promising otherwise all along — *each one file that
 * is downloaded once and kept*. Nothing consulted a cache, and a browser will
 * not hold a 439 MB cross-origin response in its HTTP one, so a reader who
 * went back and forward paid for the whole download again.
 *
 * What is pinned here: a second open reads rather than fetches; the digest is
 * checked coming *out* of the cache as well as going in, so stored bytes that
 * no longer match what the catalogue says are dropped rather than run; a model
 * with no digest is never kept, because there would be no key to keep it
 * under; and a browser with no cache at all still works, every time.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { cacheUsage, cachedModel, forgetModel, keepModel } from '@/predict/cache'
import { fetchModel } from '@/predict/runtime'

/** The smallest Cache Storage that behaves like one. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Uint8Array>>()
  return {
    stores,
    api: {
      async open(name: string) {
        const held = stores.get(name) ?? new Map<string, Uint8Array>()
        stores.set(name, held)
        return {
          // Cache Storage matches a Request as readily as a URL, and
          // `cacheUsage` hands back what `keys()` gave it.
          async match(key: string | { url: string }) {
            const bytes = held.get(typeof key === 'string' ? key : key.url)
            if (bytes === undefined) return undefined
            return new Response(bytes.slice().buffer as ArrayBuffer, {
              headers: { 'content-length': String(bytes.length) },
            })
          },
          async put(key: string, response: Response) {
            held.set(key, new Uint8Array(await response.arrayBuffer()))
          },
          async delete(key: string | { url: string }) {
            return held.delete(typeof key === 'string' ? key : key.url)
          },
          async keys() {
            return [...held.keys()].map((url) => ({ url }))
          },
        }
      },
      async delete(name: string) {
        return stores.delete(name)
      },
    },
  }
}

const MODEL = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])

async function sha256(bytes: Uint8Array): Promise<string> {
  const buffer = await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer)
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

let fake: ReturnType<typeof fakeCaches>
let fetches: number

beforeEach(() => {
  fake = fakeCaches()
  ;(globalThis as { caches?: unknown }).caches = fake.api
  fetches = 0
  vi.stubGlobal('fetch', async () => {
    fetches++
    return new Response(MODEL.slice().buffer as ArrayBuffer, {
      headers: { 'content-length': String(MODEL.length) },
    })
  })
})

afterEach(() => {
  delete (globalThis as { caches?: unknown }).caches
  vi.unstubAllGlobals()
})

describe('a model is downloaded once and kept', () => {
  it('fetches the first time and reads the second', async () => {
    const digest = await sha256(MODEL)
    const first = await fetchModel('https://example.org/model.onnx', digest)
    expect([...first]).toEqual([...MODEL])
    expect(fetches).toBe(1)

    const second = await fetchModel('https://example.org/model.onnx', digest)
    expect([...second]).toEqual([...MODEL])
    expect(fetches).toBe(1) // …and not 2
  })

  it('keeps it under its digest, not its address', async () => {
    const digest = await sha256(MODEL)
    await fetchModel('https://one.example/model.onnx', digest)
    // A second catalogue, listing the same file somewhere else entirely.
    await fetchModel('https://another.example/elsewhere.onnx', digest)
    expect(fetches).toBe(1)
    expect(await cachedModel(digest)).not.toBeNull()
  })

  it('reports progress on a cache hit, so nothing looks stuck', async () => {
    const digest = await sha256(MODEL)
    await fetchModel('https://example.org/model.onnx', digest)
    const seen: Array<[number, number]> = []
    await fetchModel('https://example.org/model.onnx', digest, (done, total) => seen.push([done, total]))
    expect(seen.at(-1)).toEqual([MODEL.length, MODEL.length])
  })

  it('drops stored bytes that no longer match their digest, and fetches again', async () => {
    const digest = await sha256(MODEL)
    // Something else, filed under the real model's digest.
    await keepModel(digest, new Uint8Array([9, 9, 9]))
    const got = await fetchModel('https://example.org/model.onnx', digest)
    expect([...got]).toEqual([...MODEL])
    expect(fetches).toBe(1)
    // And what was wrong is gone, rather than left to be found again.
    const kept = await cachedModel(digest)
    expect(kept === null ? [] : [...kept]).toEqual([...MODEL])
  })

  it('still refuses a download whose digest is wrong', async () => {
    await expect(fetchModel('https://example.org/model.onnx', 'not-the-digest')).rejects.toThrow(
      /do not match the digest/,
    )
    expect(await cachedModel('not-the-digest')).toBeNull()
  })

  it('keeps nothing for a model the catalogue gave no digest for', async () => {
    await fetchModel('https://example.org/model.onnx', undefined)
    await fetchModel('https://example.org/model.onnx', undefined)
    expect(fetches).toBe(2)
    expect(await cacheUsage()).toMatchObject({ models: 0 })
  })

  it('counts a model apart from the windows', async () => {
    const digest = await sha256(MODEL)
    await fetchModel('https://example.org/model.onnx', digest)
    const usage = await cacheUsage()
    expect(usage.models).toBe(1)
    expect(usage.modelBytes).toBe(MODEL.length)
    expect(usage.windows).toBe(0)
  })

  it('forgets one when asked', async () => {
    const digest = await sha256(MODEL)
    await keepModel(digest, MODEL)
    expect(await cachedModel(digest)).not.toBeNull()
    await forgetModel(digest)
    expect(await cachedModel(digest)).toBeNull()
  })
})

describe('a browser with no cache at all', () => {
  it('fetches every time, and never fails for want of storage', async () => {
    delete (globalThis as { caches?: unknown }).caches
    const digest = await sha256(MODEL)
    await fetchModel('https://example.org/model.onnx', digest)
    await fetchModel('https://example.org/model.onnx', digest)
    expect(fetches).toBe(2)
    expect(await cachedModel(digest)).toBeNull()
    await expect(keepModel(digest, MODEL)).resolves.toBeUndefined()
    expect(await cacheUsage()).toMatchObject({ models: 0, windows: 0 })
  })
})
