// @dev-feature predict
/**
 * Predicting without a browser (§34.9): the blend the command line performs,
 * and the refusal a machine with no runtime gets instead of a stack trace.
 *
 * {@link predictSequence} is the one place the tiling arithmetic is written a
 * second time — the lanes blend windows in a worker, this blends them on one
 * stack — so what is held here is that the second implementation agrees with
 * the first *by construction*. The stub below predicts **the coordinate of
 * each base**, which it reads off a ruler written into the sequence itself, so
 * any blend of windows whose weights sum to one must hand the coordinate back,
 * whatever the weights are and whichever windows a batch happened to carry: a
 * shifted track, a dropped fade or a mis-ordered batch all show up as a number
 * that is not its own position. A stub rather than the model, because the
 * faults this guards against are in the weights and the batching, which a
 * model would only obscure — the real 29-track checkpoint was checked against
 * single-window runs of onnxruntime by hand, in the interior and across a
 * fade, and agreed to the sixth digit a TSV carries.
 */

import { describe, expect, it } from 'vitest'

import { gridOf } from '../../src/predict/grid'
import type { PredictModel } from '../../src/predict/model'
import { NO_RUNTIME, openNodeSession, predictSequence, type NodeSession } from '../../src/predict/node'

/** A two-track model with the 29-track one's geometry, in CPM so no units are undone. */
const MODEL: PredictModel = {
  name: 'stub',
  experiment: {},
  tracks: ['A', 'B'],
  descriptions: {},
  groups: { coverage: ['A', 'B'] },
  groupOf: ['coverage', 'coverage'],
  input: { name: 'onehot', length: 16000, layout: 'channels-first', maxNFraction: 0.05 },
  output: { kind: 'coverage', length: 2000, offset: 7000, space: 'cpm', bin: 1, cells: 2000 },
  outputs: { coverage: ['A', 'B'] },
  scale: Float32Array.from([1, 1]),
  params: 0,
}
const grid = gridOf({ input: 16000, output: 2000, offset: 7000 })
/** Where a tile's first base sits in the window that owns it. */
const RULER = grid.fade + grid.offset
/** Base-4 digits of the ruler: 16 is more than any window index here needs. */
const DIGITS = 16

/**
 * A sequence that says where you are: `A` everywhere, except the sixteen bases
 * at each tile's start, which spell that tile's number in base four. The stub
 * reads them out of its own input, so it never has to be told which window it
 * was handed — which is the whole point, since the caller skips the windows it
 * cannot read and a stub that counted its calls would drift.
 */
function ruledSequence(length: number): Uint8Array {
  const letters = [65, 67, 71, 84] // A C G T
  const all = new Uint8Array(length).fill(65)
  for (let k = 0; k * grid.tile < length; k++) {
    for (let i = 0; i < DIGITS; i++) {
      const at = k * grid.tile + i
      if (at >= length) break
      all[at] = letters[(k >> (2 * (DIGITS - 1 - i))) & 3]
    }
  }
  return all
}

const reader = (all: Uint8Array): ((start: number, end: number) => Promise<Uint8Array | undefined>) =>
  async (start, end) =>
    all.subarray(Math.max(0, start), Math.min(all.length, end))

/**
 * A session that answers each base's own coordinate on track 0 and its negation
 * on track 1, having read which window it is from the ruler in its input.
 *
 * The coordinate is taken round `length`, because that is what a base's own
 * coordinate *is* on a circle: a window whose output runs past the end is
 * predicting the first bases, and a stub that answered `length + 3` there
 * would be asserting the wrap rather than testing it.
 */
function coordinateSession(length: number): NodeSession & { batches: number[] } {
  const batches: number[] = []
  return {
    runtime: 'onnxruntime-web',
    threads: 1,
    batches,
    async run(input, count) {
      batches.push(count)
      const out = new Float32Array(count * MODEL.tracks.length * grid.output)
      for (let row = 0; row < count; row++) {
        const base = row * 4 * grid.input
        let k = 0
        for (let i = 0; i < DIGITS; i++) {
          let digit = -1
          for (let channel = 0; channel < 4; channel++) {
            if (input[base + channel * grid.input + RULER + i] === 1) digit = channel
          }
          expect(digit).toBeGreaterThanOrEqual(0)
          k = k * 4 + digit
        }
        const start = k * grid.tile - grid.fade
        for (let j = 0; j < grid.output; j++) {
          const at = (((start + j) % length) + length) % length
          out[(row * 2 + 0) * grid.output + j] = at
          out[(row * 2 + 1) * grid.output + j] = -at
        }
      }
      return [out]
    },
    async close() {},
  }
}

describe('predicting a sequence on the command line', () => {
  it('hands back every base a window covered, through the fades', async () => {
    const length = 20 * grid.tile
    const all = ruledSequence(length)
    const out = await predictSequence(coordinateSession(length), MODEL, [0, 1], 'I', length, false, reader(all), 'cpm')
    expect(out.windows + out.gaps).toBe(Math.ceil(length / grid.tile))
    let checked = 0
    for (let at = 0; at < length; at++) {
      if (Number.isNaN(out.values[at])) continue
      expect(out.values[at]).toBeCloseTo(at, 3)
      expect(out.values[length + at]).toBeCloseTo(-at, 3)
      checked++
    }
    // The interior, which is everything but a window's reach of either end.
    expect(checked).toBeGreaterThan(length - 2 * grid.input)
  })

  it('runs the windows in batches rather than one at a time', async () => {
    const length = 20 * grid.tile
    const session = coordinateSession(length)
    await predictSequence(session, MODEL, [0], 'I', length, false, reader(ruledSequence(length)), 'cpm')
    expect(session.batches.every((count) => count <= 4)).toBe(true)
    expect(session.batches.some((count) => count > 1)).toBe(true)
  })

  it('leaves the ends of a linear sequence as gaps, and nothing else', async () => {
    const length = 40 * grid.tile
    const out = await predictSequence(
      coordinateSession(length),
      MODEL,
      [0],
      'I',
      length,
      false,
      reader(ruledSequence(length)),
      'cpm',
    )
    expect(out.gaps).toBeGreaterThan(0)
    const known = (at: number): boolean => !Number.isNaN(out.values[at])
    expect(known(0)).toBe(false)
    expect(known(length - 1)).toBe(false)
    for (let at = grid.input; at < length - grid.input; at++) expect(known(at)).toBe(true)
  })

  it('wraps a circle, so a plasmid has no ends to lose and no seam at its origin', async () => {
    for (const length of [20 * grid.tile, 20 * grid.tile - 1000]) {
      const out = await predictSequence(
        coordinateSession(length),
        MODEL,
        [0],
        'p',
        length,
        true,
        reader(ruledSequence(length)),
        'cpm',
      )
      expect(out.gaps).toBe(0)
      // Every base answered, the origin included — and answered with itself,
      // which only holds if the weights across the origin still sum to one.
      for (let at = 0; at < length; at++) {
        expect(Number.isNaN(out.values[at])).toBe(false)
        if (at < grid.fade || at >= length - grid.fade) expect(out.values[at]).toBeCloseTo(at, 3)
      }
    }
  })

  it('undoes the model’s transform where it asks for CPM, and leaves it where it does not', async () => {
    const length = 20 * grid.tile
    const all = ruledSequence(length)
    const arcsinh: PredictModel = {
      ...MODEL,
      output: { ...MODEL.output, space: 'arcsinh' },
      scale: Float32Array.from([2, 2]),
    }
    const one = await predictSequence(coordinateSession(length), arcsinh, [0], 'I', length, false, reader(all), 'arcsinh')
    const two = await predictSequence(coordinateSession(length), arcsinh, [0], 'I', length, false, reader(all), 'cpm')
    const at = 18_000
    expect(one.values[at]).toBeCloseTo(at, 3)
    expect(two.values[at]).toBeCloseTo(Math.sinh(at) * 2, 3)
  })

  it('refuses a runtime that is not installed, by name and with the install', async () => {
    await expect(openNodeSession(new Uint8Array(8), { prefer: 'onnxruntime-node' })).rejects.toThrow(
      /onnxruntime-node/,
    )
    await expect(openNodeSession(new Uint8Array(8), { prefer: 'onnxruntime-node' })).rejects.toThrow(
      NO_RUNTIME.slice(0, 40),
    )
  })
})
