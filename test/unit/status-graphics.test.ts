/**
 * The graphics hardware, as the status bar reports it (§26.9).
 *
 * Three states, and the reason they are three rather than two: a browser with
 * no WebGPU and a browser that has it and will not give this page an adapter
 * are different situations with different things to do about them, and both
 * used to be invisible. The model that runs forty times slower without one
 * (§34.5) made that worth saying on the bar.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'

import { graphics, resetGraphics, shortName } from '../../src/perf/graphics'

const navigatorOf = (gpu: unknown): void => {
  vi.stubGlobal('navigator', gpu === undefined ? {} : { gpu })
  resetGraphics()
}

afterEach(() => {
  vi.unstubAllGlobals()
  resetGraphics()
})

describe('the graphics report', () => {
  it('says what the adapter calls itself', async () => {
    navigatorOf({
      requestAdapter: async () => ({
        info: { vendor: 'apple', architecture: 'metal-3' },
        limits: { maxBufferSize: 4_294_967_296, maxStorageBufferBindingSize: 2_147_483_644 },
        features: ['shader-f16'],
      }),
    })
    const report = await graphics()
    expect(report.state).toBe('adapter')
    // The architecture, which says more about what a shader will do than the
    // vendor does — and no `apple apple` on a bar that has one line.
    expect(report.short).toBe('metal-3')
    expect(report.vendor).toBe('apple')
    expect(report.maxStorageBytes).toBe(2_147_483_644)
    expect(report.halfPrecision).toBe(true)
  })

  it('falls back to the vendor, then to the word GPU', async () => {
    expect(shortName('nvidia', undefined)).toBe('nvidia')
    expect(shortName(undefined, undefined)).toBeNull()
    navigatorOf({ requestAdapter: async () => ({ info: {}, limits: {} }) })
    expect((await graphics()).short).toBe('GPU')
  })

  it('tells a browser that refused an adapter from one that has no WebGPU', async () => {
    navigatorOf({ requestAdapter: async () => null })
    expect((await graphics()).state).toBe('refused')
    navigatorOf(undefined)
    expect((await graphics()).state).toBe('absent')
  })

  it('treats a browser that throws as one that refused', async () => {
    navigatorOf({
      requestAdapter: async () => {
        throw new Error('blocklisted driver')
      },
    })
    const report = await graphics()
    expect(report.state).toBe('refused')
    expect(report.short).toBeNull()
  })

  it('asks the browser once, however often it is read', async () => {
    const requestAdapter = vi.fn(async () => ({ info: { architecture: 'rdna3' }, limits: {} }))
    navigatorOf({ requestAdapter })
    await Promise.all([graphics(), graphics(), graphics()])
    await graphics()
    expect(requestAdapter).toHaveBeenCalledTimes(1)
  })
})
