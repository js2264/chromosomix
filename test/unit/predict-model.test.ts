// @dev-feature predict
/**
 * Reading a model and a catalogue (§34.1, §34.2).
 *
 * The protobuf walk and the description are held against a **real exported
 * model**'s bytes, written here by the same arithmetic `gcp-export` uses, and
 * against the refusals each malformed shape should get: a viewer that runs a
 * model it cannot describe is a viewer drawing numbers it cannot name.
 */

import { describe, expect, it } from 'vitest'

import { catalogueIndex, parseCatalogue } from '../../src/predict/catalogue'
import { describeModel, toUnits } from '../../src/predict/model'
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
    expect(described.input).toEqual({ name: 'onehot', length: 16000, maxNFraction: 0.05 })
    expect(described.output).toEqual({ length: 2000, offset: 7000, space: 'arcsinh' })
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
