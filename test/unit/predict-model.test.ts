// @dev-feature predict
/**
 * Reading a model and a catalogue (§34.1, §34.2).
 *
 * The protobuf walk and the description are held against a **real exported
 * model**'s bytes, written here by the same arithmetic `gcp-export` uses, and
 * against the refusals each malformed shape should get: a viewer that runs a
 * model it cannot describe is a viewer drawing numbers it cannot name.
 */

import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { catalogueIndex, parseCatalogue } from '../../src/predict/catalogue'
import { FADE, VIEW_CAP, gridOf, oneHot } from '../../src/predict/grid'
import { coverageSpace, describeModel, toUnits } from '../../src/predict/model'
import { geluClipHazard, graphNodes, metadataByRange, readModel } from '../../src/predict/onnx'

// ---------------------------------------------------------------------------
// A ModelProto, by hand: enough of one to be walked
// ---------------------------------------------------------------------------

function varint(value: number): number[] {
  const out: number[] = []
  let left = value
  while (left > 127) {
    out.push((left % 128) + 128)
    left = Math.floor(left / 128)
  }
  out.push(left)
  return out
}

function field(number: number, payload: number[]): number[] {
  return [...varint(number * 8 + 2), ...varint(payload.length), ...payload]
}

function text(value: string): number[] {
  return [...new TextEncoder().encode(value)]
}

/** A `NodeProto`: its inputs, outputs and op type. */
function node(op: string, inputs: string[], outputs: string[]): number[] {
  return [
    ...inputs.flatMap((name) => field(1, text(name))),
    ...outputs.flatMap((name) => field(2, text(name))),
    ...field(4, text(op)),
  ]
}

/** A model: a graph of these nodes, then the `gcp` metadata — the order the exporter writes. */
function model(nodes: number[][], metadata: string | null, padding = 0): Uint8Array {
  const graph = nodes.flatMap((bytes) => field(1, bytes))
  return Uint8Array.from([
    ...varint(1 * 8 + 0),
    ...varint(9), // ir_version, a varint field before the graph
    ...field(2, text('x'.repeat(padding))), // producer_name, to push the graph along
    ...field(7, graph),
    ...(metadata === null ? [] : field(14, [...field(1, text('gcp')), ...field(2, text(metadata))])),
  ])
}

const DESCRIPTION = JSON.stringify({
  format: 'gcp-onnx/1',
  experiment: { name: '29-tracks', epoch: 10, best_metric_value: 0.6259 },
  input: { name: 'onehot', length: 16000, alphabet: 'ACGT', unknown: 'zeros', max_n_fraction: 0.05 },
  output: { length: 2000, offset: 7000, space: 'arcsinh', names: { coverage: ['ATAC', 'MNASE'] } },
  tracks: ['ATAC', 'MNASE'],
  descriptions: { ATAC: 'ATAC signal' },
  groups: { accessibility: ['ATAC', 'MNASE'] },
  norm_params: {
    ATAC: { transform: 'arcsinh', scale_factor: 9.84 },
    MNASE: { transform: 'arcsinh', scale_factor: 2.5 },
  },
  params: 29_646_349,
})

describe('reading a model', () => {
  it('finds the description after the graph, by range, without reading the graph', () => {
    const bytes = model([node('Conv', ['onehot'], ['y'])], DESCRIPTION, 4096)
    const read = async (start: number, end: number): Promise<Uint8Array> => bytes.subarray(start, end)
    return metadataByRange(read, bytes.length).then((metadata) => {
      expect(metadata.get('gcp')).toBe(DESCRIPTION)
    })
  })

  it('reads the description of a model held whole', () => {
    const bytes = model([node('Conv', ['onehot'], ['y'])], DESCRIPTION)
    expect(readModel(bytes).metadata.get('gcp')).toBe(DESCRIPTION)
  })

  it('refuses something that is not a model, rather than guessing', () => {
    expect(() => readModel(new TextEncoder().encode('this is a text file'))).toThrow(/not an ONNX model/i)
  })

  it('describes a model’s tracks, groups, geometry and scales', () => {
    const described = describeModel(DESCRIPTION)
    expect(typeof described).not.toBe('string')
    if (typeof described === 'string') return
    expect(described.name).toBe('29-tracks')
    expect(described.tracks).toEqual(['ATAC', 'MNASE'])
    expect(described.groups).toEqual({ accessibility: ['ATAC', 'MNASE'] })
    expect(described.groupOf).toEqual(['accessibility', 'accessibility'])
    expect(described.input).toEqual({
      name: 'onehot',
      length: 16000,
      layout: 'channels-first',
      maxNFraction: 0.05,
    })
    expect(described.output).toEqual({ kind: 'coverage', length: 2000, offset: 7000, space: 'arcsinh', bin: 1, cells: 2000 })
    // A Float32Array, so the scales are the float32 of what the file said.
    expect(described.scale[0]).toBeCloseTo(9.84, 5)
    expect(described.scale[1]).toBe(2.5)
    expect(described.descriptions.ATAC).toBe('ATAC signal')
  })

  it('refuses a model it cannot name the outputs of', () => {
    expect(describeModel(undefined)).toMatch(/does not describe its tracks/i)
    expect(describeModel('{')).toMatch(/not valid JSON/i)
    expect(describeModel(JSON.stringify({ format: 'something/2' }))).toMatch(/format/i)
    expect(describeModel(JSON.stringify({ format: 'gcp-onnx/1', tracks: [] }))).toMatch(/names no tracks/i)
  })

  it('refuses a geometry whose output does not fit in its input', () => {
    const broken = JSON.parse(DESCRIPTION) as Record<string, unknown>
    broken.output = { length: 2000, offset: 15_000, space: 'arcsinh', names: { coverage: ['ATAC', 'MNASE'] } }
    expect(describeModel(JSON.stringify(broken))).toMatch(/does not fit inside/i)
  })

  it('refuses arcsinh outputs with no scale to undo them', () => {
    const broken = JSON.parse(DESCRIPTION) as Record<string, unknown>
    delete broken.norm_params
    expect(describeModel(JSON.stringify(broken))).toMatch(/no scales to undo/i)
  })

  it('turns a value into the units a lane draws', () => {
    expect(toUnits(1.5, 2, 'arcsinh', 'arcsinh')).toBe(1.5)
    expect(toUnits(1.5, 2, 'arcsinh', 'cpm')).toBeCloseTo(Math.sinh(1.5) * 2, 10)
    expect(toUnits(4, 2, 'cpm', 'cpm')).toBe(4)
    expect(toUnits(4, 2, 'cpm', 'arcsinh')).toBeCloseTo(Math.asinh(2), 10)
  })
})

describe('the GELU-and-clamp hazard', () => {
  // onnxruntime-web 1.31's WebGPU provider drops the GELU of Conv → GELU → Clip
  // at optimisation level `extended` and above (§34.5). A graph that has one is
  // run at `basic` there; the models `gcp-export` writes have none.
  const erfGelu = (from: string, to: string): number[][] => [
    node('Div', [from, 'sqrt2'], [`${to}/d`]),
    node('Erf', [`${to}/d`], [`${to}/e`]),
    node('Add', [`${to}/e`, 'one'], [`${to}/a`]),
    node('Mul', [from, `${to}/a`], [`${to}/m`]),
    node('Mul', [`${to}/m`, 'half'], [to]),
  ]
  const nodesOf = (bytes: Uint8Array): ReturnType<typeof graphNodes> => {
    const header = readModel(bytes)
    expect(header.graph).not.toBeNull()
    return graphNodes(bytes, header.graph!)
  }

  it('sees the decomposed GELU torch writes below opset 20, followed by a clamp', () => {
    const bytes = model(
      [node('Conv', ['onehot'], ['c']), ...erfGelu('c', 'g'), node('Clip', ['g', 'lo', 'hi'], ['y'])],
      DESCRIPTION,
    )
    expect(geluClipHazard(nodesOf(bytes))).toBe(true)
  })

  it('sees a one-node Gelu followed by a clamp', () => {
    const bytes = model(
      [node('Conv', ['onehot'], ['c']), node('Gelu', ['c'], ['g']), node('Clip', ['g', 'lo', 'hi'], ['y'])],
      DESCRIPTION,
    )
    expect(geluClipHazard(nodesOf(bytes))).toBe(true)
  })

  it('leaves alone the graph the exporter writes: a GELU with no clamp after it', () => {
    const bytes = model([node('Conv', ['onehot'], ['c']), ...erfGelu('c', 'y')], DESCRIPTION)
    expect(geluClipHazard(nodesOf(bytes))).toBe(false)
  })

  it('leaves alone a clamp that is not fed by a GELU', () => {
    const bytes = model(
      [node('Conv', ['onehot'], ['c']), node('Relu', ['c'], ['r']), node('Clip', ['r', 'lo', 'hi'], ['y'])],
      DESCRIPTION,
    )
    expect(geluClipHazard(nodesOf(bytes))).toBe(false)
  })
})

describe('a catalogue of checkpoints', () => {
  const index = 'https://example.org/checkpoints/index.json'
  const catalogue = {
    format: 'chromosomix-checkpoints/1',
    checkpoints: [
      {
        id: 'gcp-29-tracks-2026-09-07',
        title: 'Yeast, 29 tracks (2026-09-07)',
        model: 'gcp-29-tracks-2026-09-07/model.onnx',
        bytes: 59_649_216,
        sha256: 'e87e7f395d0958dacf0b224674c7f63643c959e45bbd0c4c76037981ff10a4ba',
        tracks: 29,
        metric: { name: 'mean_val_pearson', value: 0.6259 },
      },
    ],
  }

  it('finds the index of a folder, a file or an s3 address', () => {
    expect(catalogueIndex('https://example.org/checkpoints/')).toBe(index)
    expect(catalogueIndex('https://example.org/checkpoints')).toBe(index)
    expect(catalogueIndex(index)).toBe(index)
    expect(catalogueIndex('s3://bucket/checkpoints/')).toBe('https://bucket.s3.amazonaws.com/checkpoints/index.json')
  })

  it('resolves each model against the catalogue it was listed in', () => {
    const read = parseCatalogue(catalogue, index)
    expect(Array.isArray(read)).toBe(true)
    if (!Array.isArray(read)) return
    expect(read[0].model).toBe('https://example.org/checkpoints/gcp-29-tracks-2026-09-07/model.onnx')
    expect(read[0].sha256).toBe('e87e7f395d0958dacf0b224674c7f63643c959e45bbd0c4c76037981ff10a4ba')
    expect(read[0].catalogue).toBe(index)
  })

  it('refuses a catalogue in a format it does not read', () => {
    expect(parseCatalogue({ format: 'other/1', checkpoints: [] }, index)).toMatch(/format/i)
    expect(parseCatalogue('not an object', index)).toMatch(/not a JSON object/i)
  })

  it('drops an entry with no id or no model, and keeps the rest', () => {
    const mixed = {
      format: 'chromosomix-checkpoints/1',
      checkpoints: [{ id: '', model: 'a.onnx' }, { id: 'b' }, catalogue.checkpoints[0]],
    }
    const read = parseCatalogue(mixed, index)
    expect(Array.isArray(read) && read).toHaveLength(1)
  })
})

describe('the layout a model asks for', () => {
  const base = {
    format: 'gcp-onnx/1',
    tracks: ['ATAC'],
    input: { length: 2114 },
    output: { length: 1000, offset: 557, space: 'cpm' },
  }
  const read = (input: Record<string, unknown>) =>
    describeModel(JSON.stringify({ ...base, input: { ...base.input, ...input } }))

  it('is channels-first where the metadata leaves it out', () => {
    const model = read({})
    expect(typeof model).not.toBe('string')
    expect(typeof model === 'object' ? model.input.layout : '').toBe('channels-first')
  })

  it('reads the spelling yeastNN’s exporter writes', () => {
    const model = read({ layout: 'batch,4,length' })
    expect(typeof model === 'object' ? model.input.layout : '').toBe('channels-first')
  })

  it('reads the one a Keras graph wants', () => {
    for (const said of ['batch,length,4', 'batch, length, 4', 'NLC', 'channels-last']) {
      const model = read({ layout: said })
      expect(typeof model === 'object' ? model.input.layout : said).toBe('channels-last')
    }
  })

  it('refuses a layout it cannot write, by name', () => {
    const refused = read({ layout: 'length,batch,4' })
    expect(typeof refused).toBe('string')
    expect(String(refused)).toMatch(/length,batch,4/)
    expect(String(refused)).toMatch(/batch,4,length or batch,length,4/)
  })
})

// ---------------------------------------------------------------------------
// A model written by other hands
// ---------------------------------------------------------------------------

/**
 * The metadata of a **published ENCODE BPNet**, byte for byte as it is on the
 * bucket (§34.12). The rest of this file builds its models here, which proves
 * the reader against what this repository believes a model looks like; this
 * one proves it against a model converted from TensorFlow by a different
 * pipeline, with a different geometry, a different input layout, two tracks
 * instead of 29 and a head this viewer has never seen. The fixture is the
 * published file: if a change to the reader would stop opening it, that is a
 * published checkpoint this build can no longer read.
 */
describe('a BPNet, as published', () => {
  // The file's own bytes, as `metadata_props` carries them: a string, which is
  // what the reader is given at runtime.
  const bpnet = readFileSync(new URL('../golden/predict/bpnet-jun-a549.model.json', import.meta.url), 'utf8')

  it('is read whole, without the weights', () => {
    const model = describeModel(bpnet)
    expect(typeof model).not.toBe('string')
    if (typeof model === 'string') return
    expect(model.tracks).toEqual(['JUN_PLUS', 'JUN_MINUS'])
    expect(model.input.length).toBe(2114)
    expect(model.output.length).toBe(1000)
    expect(model.output.offset).toBe(557)
    expect(model.output.space).toBe('cpm')
    // Keras wrote this one, so nothing may transpose it.
    expect(model.input.layout).toBe('channels-last')
    expect(model.descriptions.JUN_PLUS).toMatch(/plus strand/)
  })

  it('gives a grid of its own, centred in its input', () => {
    const model = describeModel(bpnet)
    if (typeof model === 'string') throw new Error(model)
    const grid = gridOf({
      input: model.input.length,
      output: model.output.length,
      offset: model.output.offset,
    })
    // 1000 of output less a 100-base fade at each end.
    expect(grid.tile).toBe(800)
    // The output sits centrally: the same context each side, 557 bases of it.
    expect(model.output.offset).toBe(model.input.length - model.output.offset - model.output.length)
  })

  it('one-hots into the shape it asks for', () => {
    const model = describeModel(bpnet)
    if (typeof model === 'string') throw new Error(model)
    const residues = new TextEncoder().encode('ACGTTGCA')
    const into = new Float32Array(4 * residues.length)
    oneHot(residues, into, 0, model.input.layout)
    // Channels-last: a base's four values are adjacent, one row per position.
    expect([...into.slice(0, 8)]).toEqual([1, 0, 0, 0, 0, 1, 0, 0])
    const first = new Float32Array(4 * residues.length)
    oneHot(residues, first, 0, 'channels-first')
    expect([...first.slice(0, 8)]).toEqual([1, 0, 0, 0, 0, 0, 0, 1])
  })
})

/**
 * And a **ChromBPNet**, which differs from the BPNet above in every way the
 * reader has to cope with and none that it was written for: one track instead
 * of two, 33 M parameters instead of 0.11 M, and five folds in one graph. The
 * fixture is the published file (§34.12).
 */
describe('a ChromBPNet, as published', () => {
  const cbp = readFileSync(new URL('../golden/predict/chrombpnet-atac-k562.model.json', import.meta.url), 'utf8')

  it('is one unstranded track on the same geometry', () => {
    const model = describeModel(cbp)
    expect(typeof model).not.toBe('string')
    if (typeof model === 'string') return
    expect(model.tracks).toEqual(['ATAC'])
    expect(model.input.length).toBe(2114)
    expect(model.input.layout).toBe('channels-last')
    expect(model.output.length).toBe(1000)
    expect(model.output.offset).toBe(557)
    expect(model.descriptions.ATAC).toMatch(/five folds averaged/)
  })

  it('shares its grid with the BPNet, being the same geometry', () => {
    const bpnet = describeModel(
      readFileSync(new URL('../golden/predict/bpnet-jun-a549.model.json', import.meta.url), 'utf8'),
    )
    const model = describeModel(cbp)
    if (typeof model === 'string' || typeof bpnet === 'string') throw new Error('both should read')
    const gridOfModel = (m: typeof model) =>
      gridOf({ input: m.input.length, output: m.output.length, offset: m.output.offset })
    expect(gridOfModel(model)).toEqual(gridOfModel(bpnet))
    // Two tracks against one: the lane count is the file's, not the reader's.
    expect(model.tracks.length).toBe(1)
    expect(bpnet.tracks.length).toBe(2)
  })
})

/**
 * `output.bin`: how many bases one predicted value stands for (§34.2). Absent
 * is one, which is what every model written before this field was read meant
 * by leaving it out.
 */
describe('the bin a model answers in', () => {
  const described = (output: Record<string, unknown>) =>
    describeModel(
      JSON.stringify({
        format: 'gcp-onnx/1',
        tracks: ['A'],
        input: { length: 8192, alphabet: 'ACGT' },
        output: { length: 4096, offset: 2048, space: 'cpm', ...output },
      }),
    )

  it('is one where the metadata leaves it out', () => {
    const model = described({})
    expect(typeof model).not.toBe('string')
    expect(typeof model === 'object' ? model.output.bin : 0).toBe(1)
  })

  it('is read where the model names it', () => {
    const model = described({ bin: 32 })
    expect(typeof model === 'object' ? model.output.bin : 0).toBe(32)
  })

  it('refuses a bin that does not divide the output', () => {
    const refused = described({ bin: 30 })
    expect(typeof refused).toBe('string')
    expect(String(refused)).toMatch(/4096 bases in bins of 30/)
  })

  it('refuses a bin that is not a whole number of bases', () => {
    for (const bad of [0, -32, 1.5, 'wide']) {
      const refused = described({ bin: bad })
      expect(typeof refused).toBe('string')
      expect(String(refused)).toMatch(/whole number of bases/)
    }
  })
})

/**
 * The binned model the viewer's binned path was driven with: GC fraction in
 * 32 bp bins, in Borzoi's output geometry. Its metadata is committed because
 * it is the only published description in this repository with a bin in it,
 * and because what it pins — bins of 32, channels-last, a window centred in
 * its input — is what a real binned model will bring (§34.2, §34.10b).
 */
describe('a model that answers in bins, as published', () => {
  const gc = readFileSync(new URL('../golden/predict/gc-bins-32.model.json', import.meta.url), 'utf8')

  it('reads its bin and lays a grid of whole bins', () => {
    const model = describeModel(gc)
    expect(typeof model).not.toBe('string')
    if (typeof model === 'string') return
    expect(model.output.bin).toBe(32)
    expect(model.input.layout).toBe('channels-last')
    const grid = gridOf({
      input: model.input.length,
      output: model.output.length,
      offset: model.output.offset,
      bin: model.output.bin,
    })
    expect(grid.cells).toBe(model.output.length / 32)
    expect(grid.fade % 32).toBe(0)
    expect(grid.tile % 32).toBe(0)
    // Its output sits centrally, as a window's should.
    expect(model.output.offset).toBe(model.input.length - model.output.offset - model.output.length)
  })
})

/**
 * Borzoi, as published: the first binned model here that is a real one
 * (§34.10b). Six tracks of a head that has 7,611, 32 bp bins, 524 kb of input
 * — and a grid whose tile is 196 kb rather than the 1.8 kb everything else in
 * this file assumes. The fixture is the published description.
 */
describe('Borzoi, as published', () => {
  const borzoi = readFileSync(new URL('../golden/predict/borzoi-k562.model.json', import.meta.url), 'utf8')

  it('is read whole, bins and all', () => {
    const model = describeModel(borzoi)
    expect(typeof model).not.toBe('string')
    if (typeof model === 'string') return
    expect(model.input.length).toBe(524_288)
    expect(model.input.layout).toBe('channels-last')
    expect(model.output.length).toBe(196_608)
    expect(model.output.bin).toBe(32)
    expect(model.tracks).toHaveLength(6)
    expect(model.tracks).toContain('DNASE_K562')
    // Its output is centred in its input, as a window's is.
    expect(model.output.offset).toBe(model.input.length - model.output.offset - model.output.length)
  })

  it('tiles in bins, a hundred times wider than a per-base model', () => {
    const model = describeModel(borzoi)
    if (typeof model === 'string') throw new Error(model)
    const grid = gridOf({
      input: model.input.length,
      output: model.output.length,
      offset: model.output.offset,
      bin: model.output.bin,
    })
    expect(grid.cells).toBe(6_144)
    expect(grid.fade).toBe(96)
    expect(grid.tile).toBe(196_608 - 192)
    expect(grid.tile % grid.bin).toBe(0)
    // One pass covers more than a screen, where the yeast model's covers 1.8 kb.
    const yeast = gridOf({ input: 16_000, output: 2_000, offset: 7_000 })
    expect(grid.tile / yeast.tile).toBeGreaterThan(100)
  })
})

/**
 * SpliceAI, as published: the first model here whose window is *chosen* rather
 * than inherited. It is fully convolutional with a 5,000-base crop at each
 * end, so it takes any length and returns it less 10,000 — the context it
 * needs. 20,000 in and 10,000 out is this catalogue's choice, and the geometry
 * has to hold together whatever the choice was (§34.2).
 */
describe('SpliceAI, as published', () => {
  const spliceai = readFileSync(new URL('../golden/predict/spliceai-10k.model.json', import.meta.url), 'utf8')

  it('is two per-base tracks on a window of its own choosing', () => {
    const model = describeModel(spliceai)
    expect(typeof model).not.toBe('string')
    if (typeof model === 'string') return
    expect(model.tracks).toEqual(['SPLICE_ACCEPTOR', 'SPLICE_DONOR'])
    expect(model.output.bin).toBe(1)
    expect(model.input.layout).toBe('channels-last')
    // The context is 10 kb, half on each side, so the output sits centrally.
    expect(model.input.length - model.output.length).toBe(10_000)
    expect(model.output.offset).toBe(5_000)
    expect(model.output.offset).toBe(model.input.length - model.output.offset - model.output.length)
  })

  it('tiles between the per-base and the binned models', () => {
    const model = describeModel(spliceai)
    if (typeof model === 'string') throw new Error(model)
    const grid = gridOf({
      input: model.input.length,
      output: model.output.length,
      offset: model.output.offset,
      bin: model.output.bin,
    })
    expect(grid.cells).toBe(10_000)
    expect(grid.fade).toBe(FADE)
    expect(grid.tile).toBe(10_000 - 2 * FADE)
    const yeast = gridOf({ input: 16_000, output: 2_000, offset: 7_000 })
    const borzoi = gridOf({ input: 524_288, output: 196_608, offset: 163_840, bin: 32 })
    expect(grid.tile).toBeGreaterThan(yeast.tile)
    expect(grid.tile).toBeLessThan(borzoi.tile)
  })
})

/**
 * Yorzoi, as published: Borzoi's architecture retrained for yeast, and the
 * first channels-last model here that was never near Keras (§34.10d). The
 * layout is not an artefact of a converter — the PyTorch forward method's
 * first act is `x.permute(0, 2, 1)`, so `(N, L, 4)` is what it wants, and the
 * docstring saying `(N, 4, L)` describes the tensor after that permute.
 * Reading `input.layout` rather than assuming is what makes it openable.
 */
describe('Yorzoi, as published', () => {
  const yorzoi = readFileSync(new URL('../golden/predict/yorzoi-yeast-rna.model.json', import.meta.url), 'utf8')

  it('is six strand-specific tracks in 10 bp bins', () => {
    const model = describeModel(yorzoi)
    expect(typeof model).not.toBe('string')
    if (typeof model === 'string') return
    expect(model.input.length).toBe(4_992)
    expect(model.input.layout).toBe('channels-last')
    expect(model.output.length).toBe(3_000)
    expect(model.output.bin).toBe(10)
    // Three experiments, each on both strands, in the order the head slices them.
    expect(model.tracks).toEqual([
      'RNA_SRR21628668_PLUS',
      'RNA_SRR21628668_MINUS',
      'RNA_JS274_PLUS',
      'RNA_JS274_MINUS',
      'RNA_JS571_PLUS',
      'RNA_JS571_MINUS',
    ])
    // 4,992 rather than 5,000: a U-net that halves five times only survives
    // lengths that halve five times, and the output is 300 bins either way.
    expect(model.input.length % 32).toBe(0)
    expect(model.output.offset).toBe(model.input.length - model.output.offset - model.output.length)
  })

  it('tiles in bins on a window small enough for a yeast chromosome', () => {
    const model = describeModel(yorzoi)
    if (typeof model === 'string') throw new Error(model)
    const grid = gridOf({
      input: model.input.length,
      output: model.output.length,
      offset: model.output.offset,
      bin: model.output.bin,
    })
    expect(grid.cells).toBe(300)
    expect(grid.fade).toBe(FADE)
    expect(grid.tile).toBe(3_000 - 2 * FADE)
    expect(grid.tile % grid.bin).toBe(0)
    // The whole point of the yeast retraining: chrI is 230,218 bases, and the
    // human Borzoi's input alone is more than twice that.
    const borzoi = gridOf({ input: 524_288, output: 196_608, offset: 163_840, bin: 32 })
    expect(grid.input).toBeLessThan(230_218)
    expect(borzoi.input).toBeGreaterThan(230_218)
  })
})

/**
 * Enformer, as published: the widest window in the catalogue, and the first
 * whose bin is *coarser* than the fade the module asks for (§34.10d). 128 bp
 * bins against a 100-base fade — so the fade is a bin, not a hundred bases,
 * and what decides that is rounding.
 */
describe('Enformer, as published', () => {
  const enformer = readFileSync(new URL('../golden/predict/enformer-k562.model.json', import.meta.url), 'utf8')

  it('reads 196 kb and answers for the central 115 kb', () => {
    const model = describeModel(enformer)
    expect(typeof model).not.toBe('string')
    if (typeof model === 'string') return
    expect(model.input.length).toBe(196_608)
    expect(model.input.layout).toBe('channels-last')
    expect(model.output.length).toBe(114_688)
    expect(model.output.bin).toBe(128)
    expect(model.tracks).toEqual(['DNASE_K562', 'CAGE_K562', 'H3K4ME3_K562', 'CTCF_K562', 'POLR2A_K562'])
    expect(model.output.offset).toBe(model.input.length - model.output.offset - model.output.length)
  })

  it('fades by one bin, because the bin is wider than the fade', () => {
    const model = describeModel(enformer)
    if (typeof model === 'string') throw new Error(model)
    const grid = gridOf({
      input: model.input.length,
      output: model.output.length,
      offset: model.output.offset,
      bin: model.output.bin,
    })
    expect(grid.cells).toBe(896)
    // A hundred bases is less than a bin, so the fade is the one bin that
    // rounding leaves — more bases than FADE, not fewer.
    expect(grid.fade).toBe(128)
    expect(grid.fade).toBeGreaterThan(FADE)
    expect(grid.fade / grid.bin).toBe(1)
    expect(grid.tile).toBe(114_688 - 256)
    expect(grid.tile % grid.bin).toBe(0)
  })

  it('covers a gene and its enhancers in one window', () => {
    const model = describeModel(enformer)
    if (typeof model === 'string') throw new Error(model)
    const grid = gridOf({
      input: model.input.length,
      output: model.output.length,
      offset: model.output.offset,
      bin: model.output.bin,
    })
    const borzoi = gridOf({ input: 524_288, output: 196_608, offset: 163_840, bin: 32 })
    const yeast = gridOf({ input: 16_000, output: 2_000, offset: 7_000 })
    // Borzoi reads more and answers for more; Enformer's output is still the
    // second widest here by a long way, and both dwarf a per-base model's.
    expect(grid.tile).toBeLessThan(borzoi.tile)
    expect(grid.tile / yeast.tile).toBeGreaterThan(60)
    // Whole windows of a view: VIEW_CAP tiles is megabases, not kilobases.
    expect(grid.tile * VIEW_CAP).toBeGreaterThan(5_000_000)
  })
})

/**
 * Orca, as published: the first model here whose answer is not a track at all
 * (§34.14). A 250 × 250 contact map for one window of a megabase — which no
 * lane can draw, and which the square's lower triangle can.
 */
describe('Orca, as published', () => {
  const orca = readFileSync(new URL('../golden/predict/orca-h1esc-1m.model.json', import.meta.url), 'utf8')

  it('says it answers with a matrix, and in the space an O/E reading computes', () => {
    const model = describeModel(orca)
    expect(typeof model).not.toBe('string')
    if (typeof model === 'string') return
    expect(model.output.kind).toBe('matrix')
    expect(model.output.space).toBe('log-over-expected')
    expect(model.input.length).toBe(1_000_000)
    expect(model.output.length).toBe(1_000_000)
    expect(model.output.bin).toBe(4_000)
    expect(model.output.cells).toBe(250)
    expect(model.output.symmetric).toBe(true)
    // A map answers for the whole window it reads: there is no centre to crop to.
    expect(model.output.offset).toBe(0)
    // One plane, one name.
    expect(model.tracks).toEqual(['CONTACT_H1ESC'])
  })

  it('cannot be drawn as coverage, and says so rather than being drawn wrongly', () => {
    const model = describeModel(orca)
    if (typeof model === 'string') throw new Error(model)
    expect(() => coverageSpace(model)).toThrow(/contact map/)
  })

  it('tiles on its own grid: half-megabase steps, a quarter-window fade', () => {
    const model = describeModel(orca)
    if (typeof model === 'string') throw new Error(model)
    const grid = gridOf({
      input: model.input.length,
      output: model.output.length,
      offset: model.output.offset,
      bin: model.output.bin,
      kind: model.output.kind,
    })
    expect(grid.cells).toBe(250)
    expect(grid.tile).toBe(504_000)
    // And emphatically not the coverage rule, which would fade by one bin.
    const asCoverage = gridOf({ input: 1_000_000, output: 1_000_000, offset: 0, bin: 4_000 })
    expect(asCoverage.tile).toBeGreaterThan(grid.tile)
    expect(grid.fade).toBeGreaterThan(asCoverage.fade * 10)
  })

  it('is refused where its description claims a second track', () => {
    const two = JSON.parse(orca) as Record<string, unknown>
    two.tracks = ['CONTACT_H1ESC', 'SOMETHING_ELSE']
    const answer = describeModel(JSON.stringify(two))
    expect(typeof answer).toBe('string')
    if (typeof answer === 'string') expect(answer).toMatch(/a map is one plane/)
  })

  it('is refused where its map claims a coverage space', () => {
    const wrong = JSON.parse(orca) as { output: Record<string, unknown> }
    wrong.output.space = 'cpm'
    const answer = describeModel(JSON.stringify(wrong))
    expect(typeof answer).toBe('string')
    if (typeof answer === 'string') expect(answer).toMatch(/log fold over the distance-expected/)
  })
})

/**
 * Attention, as published: a map that is not a contact map (§34.16).
 *
 * The same `matrix` kind and the same square, but a different quantity — a
 * transformer's own routing weights, where a *row* sums to one and a cell
 * means nothing on its own. What has to hold is that the format lets it
 * through, and that nothing downstream mistakes it for a contact.
 */
describe('attention, as published', () => {
  const attention = readFileSync(new URL('../golden/predict/yorzoi-attention.model.json', import.meta.url), 'utf8')

  it('is a matrix in its own space', () => {
    const model = describeModel(attention)
    expect(typeof model).not.toBe('string')
    if (typeof model === 'string') return
    expect(model.output.kind).toBe('matrix')
    expect(model.output.space).toBe('attention')
    expect(model.tracks).toEqual(['ATTENTION'])
    // Yorzoi's window, at the resolution its transformer runs on.
    expect(model.input.length).toBe(4_992)
    expect(model.output.bin).toBe(32)
    expect(model.output.cells).toBe(156)
  })

  it('is not symmetric, and says so', () => {
    const model = describeModel(attention)
    if (typeof model === 'string') throw new Error(model)
    // What i gives j is not what j gives i, so a viewer must not mirror it.
    expect(model.output.symmetric).toBeUndefined()
  })

  it('still has no lane to be drawn in', () => {
    const model = describeModel(attention)
    if (typeof model === 'string') throw new Error(model)
    expect(() => coverageSpace(model)).toThrow(/contact map/)
  })

  it('tiles on the contact grid, as any matrix model does', () => {
    const model = describeModel(attention)
    if (typeof model === 'string') throw new Error(model)
    const grid = gridOf({
      input: model.input.length,
      output: model.output.length,
      offset: model.output.offset,
      bin: model.output.bin,
      kind: model.output.kind,
    })
    expect(grid.cells).toBe(156)
    expect(grid.tile).toBe(4_992 - 2 * 39 * 32)
  })
})
