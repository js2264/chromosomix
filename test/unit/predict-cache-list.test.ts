// @dev-feature predict
/**
 * Which windows a model has cached for a reference (§34.6).
 *
 * The question an export asks, and it has to go to the cache rather than to
 * the lane: the set in the annotations worker lets full-resolution windows go
 * as it reaches its memory budget, keeping only their summaries, so after a
 * run over a whole genome it holds a fraction of what was computed. Reading
 * *that* would have given a file covering whichever stretches happened to
 * still be in memory, silently.
 *
 * The keys are a model, a reference, a sequence and a number, and a sequence
 * may be called anything a FASTA header allows — so what is pinned here is
 * that one model's windows are not read as another's, and that a name with a
 * slash or a space in it comes back as itself.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'

import { listWindows } from '../../src/predict/cache'

const ORIGIN = 'https://predict.chromosomix.invalid'

/** A Cache Storage holding exactly these keys. */
function cachesOf(urls: readonly string[]): void {
  vi.stubGlobal('caches', {
    open: async () => ({
      keys: async () => urls.map((url) => ({ url })),
    }),
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the windows a cache holds', () => {
  it('lists them by sequence, in ascending order', async () => {
    cachesOf([
      `${ORIGIN}/predict/abc/ref1/I/7`,
      `${ORIGIN}/predict/abc/ref1/I/2`,
      `${ORIGIN}/predict/abc/ref1/II/5`,
      `${ORIGIN}/predict/abc/ref1/I/4`,
    ])
    const held = await listWindows('abc', 'ref1')
    expect([...held.keys()].sort()).toEqual(['I', 'II'])
    // Ascending: the order a blend wants and a file is written in.
    expect(held.get('I')).toEqual([2, 4, 7])
    expect(held.get('II')).toEqual([5])
  })

  it('reads one model’s windows and not another’s', async () => {
    cachesOf([
      `${ORIGIN}/predict/abc/ref1/I/1`,
      `${ORIGIN}/predict/xyz/ref1/I/2`,
      `${ORIGIN}/predict/abc/ref2/I/3`,
    ])
    expect((await listWindows('abc', 'ref1')).get('I')).toEqual([1])
    expect((await listWindows('xyz', 'ref1')).get('I')).toEqual([2])
    expect((await listWindows('abc', 'ref2')).get('I')).toEqual([3])
  })

  it('gives a sequence back under its own name, however it is spelt', async () => {
    const odd = 'chr 1|scaffold/2'
    cachesOf([`${ORIGIN}/predict/abc/ref1/${encodeURIComponent(odd)}/9`])
    expect((await listWindows('abc', 'ref1')).get(odd)).toEqual([9])
  })

  it('ignores a key that is not a window of this cache', async () => {
    cachesOf([
      `${ORIGIN}/predict/abc/ref1/I/0`,
      `${ORIGIN}/predict/abc/ref1/I/not-a-number`,
      `${ORIGIN}/predict/abc/ref1/I`,
      'https://example.invalid/something/else',
    ])
    const held = await listWindows('abc', 'ref1')
    expect(held.get('I')).toEqual([0])
  })

  it('answers with nothing where the browser keeps no caches', async () => {
    vi.stubGlobal('caches', undefined)
    expect((await listWindows('abc', 'ref1')).size).toBe(0)
  })

  it('answers with nothing rather than throwing when the cache refuses', async () => {
    vi.stubGlobal('caches', {
      open: async () => {
        throw new Error('storage is disabled')
      },
    })
    expect((await listWindows('abc', 'ref1')).size).toBe(0)
  })
})
