// @dev-feature predict
/**
 * A model described from the shapes its graph declares (SPECS §34.22).
 *
 * §34.21 refused a bare `.onnx` by name, on the grounds that a lane called
 * `track 3` in units nobody chose is a picture that cannot be read. That was
 * right about the labels and wrong to stop there: a graph declares its tensor
 * shapes, and the shapes say most of the geometry. This holds the inference to
 * the real checkpoints — their published shapes are the cases — and to the one
 * assumption it makes, which is that an output is centred on its input.
 */

import { describe, expect, it } from 'vitest'

import { inferModel, namesFor, readInput, readOutput } from '@/predict/infer'
import { TASKS } from '@/analysis/registry'

describe('the window a graph reads', () => {
  it('finds the alphabet on the middle axis', () => {
    // The yeast model and Orca: `[batch, 4, length]`.
    expect(readInput({ name: 'sequence', dims: [1, 4, 16000] })).toEqual({
      length: 16000,
      layout: 'channels-first',
    })
  })

  it('finds it on the last axis, which is what a Keras graph gives', () => {
    // Borzoi, Enformer, SpliceAI, BPNet: `[batch, length, 4]` (§34.2).
    expect(readInput({ name: 'sequence', dims: [1, 524288, 4] })).toEqual({
      length: 524288,
      layout: 'channels-last',
    })
  })

  it('reads a free batch axis without trouble', () => {
    expect(readInput({ name: 'x', dims: ['batch', 2114, 4] })).toEqual({
      length: 2114,
      layout: 'channels-last',
    })
  })

  it('refuses a rank that is not three, by name', () => {
    const said = readInput({ name: 'x', dims: [1, 4] })
    expect(said).toContain('two-dimensional'.replace('two', '2'))
  })

  it('refuses an input with no four-letter axis', () => {
    const said = readInput({ name: 'x', dims: [1, 8, 1000] })
    expect(typeof said).toBe('string')
    expect(said).toContain('four-letter alphabet')
  })
})

describe('what a graph answers with', () => {
  it('counts values and tracks, the smaller axis being the tracks', () => {
    // Borzoi's sliced head: 6,144 bins × 6 tracks.
    expect(readOutput({ name: 'y', dims: [1, 6144, 6] })).toEqual({ kind: 'coverage', cells: 6144, tracks: 6 })
    // …whichever way round they are declared.
    expect(readOutput({ name: 'y', dims: [1, 29, 2000] })).toEqual({ kind: 'coverage', cells: 2000, tracks: 29 })
  })

  it('reads a square as a contact map, at either rank', () => {
    // Orca: 250 × 250. Attention comes back with a leading 1.
    expect(readOutput({ name: 'y', dims: [1, 250, 250] })).toEqual({ kind: 'matrix', cells: 250, tracks: 1 })
    expect(readOutput({ name: 'y', dims: [1, 1, 512, 512] })).toEqual({ kind: 'matrix', cells: 512, tracks: 1 })
  })

  it('lets the reader insist a square is coverage', () => {
    // A model answering 250 values for 250 tracks is improbable but possible,
    // and the reader is the one who knows.
    expect(readOutput({ name: 'y', dims: [1, 250, 250] }, 'coverage')).toEqual({
      kind: 'coverage',
      cells: 250,
      tracks: 250,
    })
  })

  it('takes one track where the output has one axis', () => {
    expect(readOutput({ name: 'y', dims: [1, 1000] })).toEqual({ kind: 'coverage', cells: 1000, tracks: 1 })
  })
})

describe('the names', () => {
  it('numbers them where the file says nothing', () => {
    expect(namesFor(3)).toEqual(['track 1', 'track 2', 'track 3'])
  })

  it('takes the reader’s, padding a short list and cutting a long one', () => {
    expect(namesFor(3, ['ATAC', 'MNase'])).toEqual(['ATAC', 'MNase', 'track 3'])
    expect(namesFor(2, ['a', 'b', 'c'])).toEqual(['a', 'b'])
    expect(namesFor(2, ['  ', 'b'])).toEqual(['b', 'track 2'])
  })
})

describe('a model inferred whole', () => {
  it('places a single-base output centred on its window, as BPNet is', () => {
    // BPNet reads 2,114 bases and answers for the central 1,000 — offset 557,
    // which is exactly what its published description says.
    const out = inferModel({
      inputs: [{ name: 'sequence', dims: [1, 2114, 4] }],
      outputs: [{ name: 'profile', dims: [1, 1000, 2] }],
    })
    if (typeof out === 'string') throw new Error(out)
    expect(out.model.input.length).toBe(2114)
    expect(out.model.input.layout).toBe('channels-last')
    expect(out.model.output.bin).toBe(1)
    expect(out.model.output.length).toBe(1000)
    expect(out.model.output.offset).toBe(557)
    expect(out.model.tracks).toEqual(['track 1', 'track 2'])
  })

  it('agrees with SpliceAI’s published geometry', () => {
    const out = inferModel({
      inputs: [{ name: 'sequence', dims: [1, 20000, 4] }],
      outputs: [{ name: 'y', dims: [1, 10000, 2] }],
    })
    if (typeof out === 'string') throw new Error(out)
    expect(out.model.output.offset).toBe(5000)
    expect(out.model.output.length).toBe(10000)
  })

  it('agrees with Borzoi’s once the bin is given', () => {
    // 524,288 bases in, 6,144 bins of 32 out — 196,608 bases, centred.
    const out = inferModel(
      { inputs: [{ name: 'sequence', dims: [1, 524288, 4] }], outputs: [{ name: 'y', dims: [1, 6144, 6] }] },
      { bin: 32, tracks: ['DNASE', 'CAGE+', 'CAGE-', 'RNA+', 'RNA-', 'DNASE2'] },
    )
    if (typeof out === 'string') throw new Error(out)
    expect(out.model.output.bin).toBe(32)
    expect(out.model.output.length).toBe(196608)
    expect(out.model.output.offset).toBe(163840)
    expect(out.model.tracks[0]).toBe('DNASE')
  })

  it('gives a square the space a square is read in', () => {
    const out = inferModel({
      inputs: [{ name: 'sequence', dims: [1, 4, 1000000] }],
      outputs: [{ name: 'y', dims: [1, 250, 250] }],
    })
    if (typeof out === 'string') throw new Error(out)
    expect(out.model.output.kind).toBe('matrix')
    expect(out.model.output.space).toBe('log-over-expected')
    expect(out.model.output.symmetric).toBe(true)
  })

  it('refuses an answer wider than the window it was read from', () => {
    // The one arithmetic a wrong bin produces, and it is caught rather than
    // drawn with a negative offset.
    const said = inferModel(
      { inputs: [{ name: 'x', dims: [1, 1000, 4] }], outputs: [{ name: 'y', dims: [1, 1000, 2] }] },
      { bin: 32 },
    )
    expect(typeof said).toBe('string')
    expect(said).toContain('cannot answer for more than it reads')
  })

  it('says which parts it guessed, every time', () => {
    const out = inferModel({
      inputs: [{ name: 'sequence', dims: [1, 2114, 4] }],
      outputs: [{ name: 'y', dims: [1, 1000, 2] }],
    })
    if (typeof out === 'string') throw new Error(out)
    const said = out.notes.join(' ')
    expect(said).toContain('Bins of one base')
    expect(said).toContain('centred')
    expect(said).toContain('numbered')
    expect(said).toContain('guess')
  })

  it('stops saying so for each thing the reader filled in', () => {
    const out = inferModel(
      { inputs: [{ name: 'sequence', dims: [1, 2114, 4] }], outputs: [{ name: 'y', dims: [1, 1000, 2] }] },
      { bin: 1, tracks: ['plus', 'minus'], space: 'arcsinh', name: 'my model' },
    )
    if (typeof out === 'string') throw new Error(out)
    const said = out.notes.join(' ')
    expect(said).not.toContain('Bins of one base')
    expect(said).not.toContain('numbered')
    expect(said).not.toContain('guess')
    expect(out.model.name).toBe('my model')
    expect(out.model.output.space).toBe('arcsinh')
  })
})

describe('a real checkpoint with its description taken out', () => {
  // Not invented shapes: these are what `onnx.load` reports for the published
  // BPNet after its `metadata_props` are deleted — the bare-ONNX case exactly.
  const bare = {
    inputs: [{ name: 'serving_default_sequence:0', dims: ['batch', 2114, 4] }],
    outputs: [{ name: 'coverage', dims: ['batch', 2, 1000] }],
  }

  it('recovers the geometry the deleted block held', () => {
    const out = inferModel(bare)
    if (typeof out === 'string') throw new Error(out)
    // BPNet's published description: 2,114 in, 1,000 out at offset 557, two
    // tracks, channels-last. Every number here came from the graph alone.
    expect(out.model.input.length).toBe(2114)
    expect(out.model.input.layout).toBe('channels-last')
    expect(out.model.output.length).toBe(1000)
    expect(out.model.output.offset).toBe(557)
    expect(out.model.output.bin).toBe(1)
    expect(out.model.tracks).toHaveLength(2)
  })

  it('takes the names the reader gives it, which the graph cannot', () => {
    const out = inferModel(bare, { tracks: ['JUN_PLUS', 'JUN_MINUS'] })
    if (typeof out === 'string') throw new Error(out)
    expect(out.model.tracks).toEqual(['JUN_PLUS', 'JUN_MINUS'])
  })
})

describe('the Custom weights form', () => {
  // §34.22: every question optional, each saying what it will be if left alone.
  const task = TASKS.find((held) => held.id === 'predict-custom')
  const keys = (task?.params ?? []).map((param) => param.key)

  it('asks for the four things a graph cannot say, and nothing else', () => {
    expect(keys).toContain('bin')
    expect(keys).toContain('tracknames')
    expect(keys).toContain('space')
    expect(keys).toContain('modelname')
  })

  it('puts them under a heading that says they are optional', () => {
    const asked = (task?.params ?? []).filter((param) =>
      ['bin', 'tracknames', 'space', 'modelname'].includes(param.key),
    )
    expect(asked).toHaveLength(4)
    for (const param of asked) expect(param.section).toBe('If the file does not say')
  })

  it('leaves the bin empty by default, which means one base', () => {
    const bin = (task?.params ?? []).find((param) => param.key === 'bin')
    expect(bin?.kind).toBe('number')
    expect(bin !== undefined && 'default' in bin ? bin.default : null).toBe(0)
  })

  it('still takes the file, and still no catalogue', () => {
    expect(keys).toContain('weights')
    expect(keys).not.toContain('catalogue')
    expect(keys).not.toContain('checkpoint')
  })
})
