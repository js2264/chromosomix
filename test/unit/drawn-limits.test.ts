/**
 * The pair each lane was last drawn against (§8.8, `ui/drawnLimits.ts`).
 *
 * The lanes report it as they draw and the Tracks card's limits row listens.
 * What is pinned here is the contract between the two: a pair is kept per
 * entry and replaced by the next one drawn, the rows are told once per batch
 * and only of what moved — a pan redraws every lane sixty times a second, and
 * a row rewritten for a pair it already shows is DOM work for nothing — and a
 * pair no axis could be drawn between is not a pair.
 */

import { afterEach, describe, expect, it } from 'vitest'

import { drawnLimitsOf, noteDrawnLimits, onDrawnLimits, resetDrawnLimits } from '@/ui/drawnLimits'

afterEach(() => resetDrawnLimits())

/** Every batch the listener was handed, as sorted lists of ids. */
function listen(): { batches: string[][]; stop: () => void } {
  const batches: string[][] = []
  const stop = onDrawnLimits((ids) => batches.push([...ids].sort()))
  return { batches, stop }
}

/** Let the queued batch go out. */
async function flushed(): Promise<void> {
  await Promise.resolve()
}

describe('the pair a lane was drawn against', () => {
  it('is kept per entry, and the latest one drawn replaces the last', () => {
    noteDrawnLimits('a1', { min: 0, max: 86.5 })
    noteDrawnLimits('a2', { min: -3, max: 3 })
    expect(drawnLimitsOf('a1')).toEqual({ min: 0, max: 86.5 })
    noteDrawnLimits('a1', { min: 0, max: 21.6 })
    expect(drawnLimitsOf('a1')).toEqual({ min: 0, max: 21.6 })
    expect(drawnLimitsOf('a2')).toEqual({ min: -3, max: 3 })
    expect(drawnLimitsOf('a3')).toBeUndefined()
  })

  it('is a copy, so a painter reusing its object cannot move it afterwards', () => {
    const pair = { min: 0, max: 10 }
    noteDrawnLimits('a1', pair)
    pair.max = 99
    expect(drawnLimitsOf('a1')).toEqual({ min: 0, max: 10 })
  })

  it('tells the rows once per batch, after the paint rather than inside it', async () => {
    const { batches, stop } = listen()
    noteDrawnLimits('a1', { min: 0, max: 1 })
    noteDrawnLimits('a2', { min: 0, max: 2 })
    noteDrawnLimits('a1', { min: 0, max: 3 })
    // Nothing yet: the lanes are still drawing.
    expect(batches).toEqual([])
    await flushed()
    expect(batches).toEqual([['a1', 'a2']])
    stop()
  })

  it('says nothing for a frame that drew every lane against the pair it already had', async () => {
    noteDrawnLimits('a1', { min: 0, max: 86.5 })
    await flushed()
    const { batches, stop } = listen()
    noteDrawnLimits('a1', { min: 0, max: 86.5 })
    await flushed()
    expect(batches).toEqual([])
    noteDrawnLimits('a1', { min: 0, max: 40 })
    await flushed()
    expect(batches).toEqual([['a1']])
    stop()
  })

  it('takes no pair with an end that is not a number', async () => {
    const { batches, stop } = listen()
    noteDrawnLimits('a1', { min: 0, max: Number.NaN })
    noteDrawnLimits('a1', { min: Number.NEGATIVE_INFINITY, max: 1 })
    await flushed()
    expect(drawnLimitsOf('a1')).toBeUndefined()
    expect(batches).toEqual([])
    stop()
  })

  it('stops telling a row that has unsubscribed', async () => {
    const { batches, stop } = listen()
    stop()
    noteDrawnLimits('a1', { min: 0, max: 1 })
    await flushed()
    expect(batches).toEqual([])
  })
})
