/**
 * A model described from the shapes its graph declares (SPECS §34.22).
 *
 * Every checkpoint this repository publishes carries its own description —
 * the tracks, the window, the bins and their units — under the `gcp` key of
 * the ONNX's `metadata_props`, and `predict/onnx.ts` reads that block from the
 * file's tail without downloading the weights. An `.onnx` from somewhere else
 * carries no such block, and §34.21 refused one by name: a lane called
 * `track 3` in units nobody chose is a picture that cannot be read.
 *
 * That refusal was right about the labels and wrong to stop there. **A graph
 * declares its tensor shapes**, and the shapes say most of the geometry: which
 * axis the four bases go on, how long a window the model reads, how many
 * values it answers with and how many tracks they are spread over. What they
 * cannot say is what the tracks *are* and what units they are in — so this
 * works out the first half and asks for the second, with every question
 * optional and a stated guess behind each.
 *
 * **The one assumption, named.** The output is taken to be **centred** on the
 * input: `offset = (input − cells × bin) / 2`. That is true of every model
 * here — BPNet reads 2,114 bases and answers for the central 1,000, SpliceAI
 * 20,000 for the central 10,000, Orca a megabase for all of it — and it is the
 * only convention under which a reader who knows nothing but the two lengths
 * can place the answer on the genome at all. A model whose output is *not*
 * centred will be drawn shifted; the note says the offset it assumed, so the
 * reader can see that it is wrong rather than wonder why a peak moved.
 */

import type { BaseLayout } from './grid'
import type { PredictModel, PredictOutputKind, PredictSpace } from './model'

/** One tensor as the runtime declares it: a dimension is a number, or a name where it is free. */
export interface DeclaredTensor {
  name: string
  dims: ReadonlyArray<number | string>
}

/** What a session says about the graph it opened. */
export interface DeclaredShapes {
  inputs: readonly DeclaredTensor[]
  outputs: readonly DeclaredTensor[]
}

/** What a reader may fill in, all of it optional (§34.22). */
export interface InferOverrides {
  /** Bases a value covers. The one number the shapes cannot imply. */
  bin?: number
  /** Track names, in output order; short lists are padded and long ones cut. */
  tracks?: readonly string[]
  /** What the values are in. */
  space?: PredictSpace
  /** `coverage` or `matrix`, where the rank is ambiguous. */
  kind?: PredictOutputKind
  /** What to call it, on the card and in a run's notes. */
  name?: string
}

/** A described model, and the sentences saying which parts were guessed. */
export interface Inferred {
  model: PredictModel
  /** One line per thing taken from the shapes rather than from the file. */
  notes: string[]
}

/** A declared dimension as a number, or `null` where the graph left it free. */
function fixed(dim: number | string | undefined): number | null {
  return typeof dim === 'number' && Number.isFinite(dim) && dim > 0 ? Math.round(dim) : null
}

/**
 * The input's length and layout, from a rank-3 tensor one of whose axes is 4.
 *
 * The alphabet is four letters, and no model here has four of anything else on
 * an input axis — so the axis of length 4 is the alphabet and the other is the
 * sequence. A batch axis is free or 1 and is neither.
 */
export function readInput(tensor: DeclaredTensor | undefined): { length: number; layout: BaseLayout } | string {
  if (tensor === undefined) return 'This graph declares no input.'
  const dims = tensor.dims
  if (dims.length !== 3) {
    return `This graph's input is ${dims.length}-dimensional; a sequence model's is three — batch, bases and the alphabet.`
  }
  const channels = fixed(dims[1])
  const length = fixed(dims[2])
  if (channels === 4 && length !== null) return { length, layout: 'channels-first' }
  const lastChannels = fixed(dims[2])
  const firstLength = fixed(dims[1])
  if (lastChannels === 4 && firstLength !== null) return { length: firstLength, layout: 'channels-last' }
  return (
    'Neither of this input’s two axes is the four-letter alphabet with a fixed length beside it, so ' +
    'the window it reads cannot be worked out from the graph.'
  )
}

/** Whether a declared output is a square: the same fixed length on its last two axes. */
function squareOf(dims: ReadonlyArray<number | string>): number | null {
  const last = fixed(dims[dims.length - 1])
  const before = fixed(dims[dims.length - 2])
  return last !== null && last === before && last > 1 ? last : null
}

/**
 * The output's cells and tracks, from its declared shape.
 *
 * A **square** — the same fixed length twice at the end — is a contact map,
 * whatever its rank: `[1, N, N]` and `[1, 1, N, N]` are both one map of `N × N`.
 * Anything else is coverage, and of its two non-batch axes the **smaller is
 * the tracks**: a model with more tracks than values per track would be
 * answering less than once per track, which no coverage model does.
 */
export function readOutput(
  tensor: DeclaredTensor | undefined,
  kind?: PredictOutputKind,
): { kind: PredictOutputKind; cells: number; tracks: number } | string {
  if (tensor === undefined) return 'This graph declares no output.'
  const dims = tensor.dims
  const square = squareOf(dims)
  if (kind !== 'coverage' && square !== null) return { kind: 'matrix', cells: square, tracks: 1 }
  const axes = dims.slice(1).map(fixed)
  const known = axes.filter((axis): axis is number => axis !== null)
  if (known.length === 0) {
    return 'Every axis of this graph’s output is free, so the values it answers with cannot be counted.'
  }
  if (known.length === 1) return { kind: 'coverage', cells: known[0], tracks: 1 }
  const cells = Math.max(...known)
  const tracks = Math.min(...known)
  return { kind: 'coverage', cells, tracks }
}

/** `track 1`…`track n`, or the reader's own names padded or cut to length. */
export function namesFor(count: number, given?: readonly string[]): string[] {
  const asked = (given ?? []).map((name) => name.trim()).filter((name) => name !== '')
  return Array.from({ length: count }, (_, at) => asked[at] ?? `track ${at + 1}`)
}

/**
 * A model from what the graph declares, plus whatever the reader filled in.
 *
 * Returns the sentences as well as the model: a description that was *guessed*
 * has to say so where the reader can see it, because a lane drawn from a guess
 * looks exactly like a lane drawn from a file.
 */
export function inferModel(shapes: DeclaredShapes, overrides: InferOverrides = {}): Inferred | string {
  const input = readInput(shapes.inputs[0])
  if (typeof input === 'string') return input
  const output = readOutput(shapes.outputs[0], overrides.kind)
  if (typeof output === 'string') return output

  const notes: string[] = []
  const wantedBin = overrides.bin !== undefined && overrides.bin > 0 ? Math.round(overrides.bin) : null
  // **The bin is the one number the shapes cannot imply.** A thousand values
  // over a window of 2,114 bases is a thousand *bases* for BPNet and would be
  // a thousand *bins* for something else, and nothing in the graph tells the
  // two apart. One is the honest default — it is what a model answering per
  // base does — and it is said rather than assumed quietly.
  const bin = wantedBin ?? 1
  const span = output.cells * bin
  if (wantedBin === null) notes.push('Bins of one base, which is the default: set the bin if this model answers per bin.')

  // Centred, which is the only convention a reader who knows two lengths can
  // place an answer under (see this file's head).
  const offset = Math.max(0, Math.floor((input.length - span) / 2))
  if (span > input.length) {
    return (
      `This model answers with ${output.cells.toLocaleString()} values of ${bin.toLocaleString()} bases — ` +
      `${span.toLocaleString()} in all — from a window of ${input.length.toLocaleString()}. A model cannot ` +
      'answer for more than it reads: check the bin.'
    )
  }

  const tracks = namesFor(output.kind === 'matrix' ? 1 : output.tracks, overrides.tracks)
  const space: PredictSpace = overrides.space ?? (output.kind === 'matrix' ? 'log-over-expected' : 'cpm')
  const name = overrides.name !== undefined && overrides.name.trim() !== '' ? overrides.name.trim() : 'Custom weights'

  notes.push(
    `Read from the graph: ${input.length.toLocaleString()} bases in, laid out ${input.layout === 'channels-first' ? '[batch, 4, length]' : '[batch, length, 4]'}; ` +
      `${output.cells.toLocaleString()} ${output.kind === 'matrix' ? `× ${output.cells.toLocaleString()} cells` : `values × ${tracks.length} track${tracks.length === 1 ? '' : 's'}`} out.`,
  )
  notes.push(
    `Taken as centred on the window: the answer covers ${span.toLocaleString()} bases from ${offset.toLocaleString()} in. ` +
      'A model whose output is not centred will be drawn shifted by the difference.',
  )
  if (overrides.tracks === undefined && output.kind !== 'matrix') {
    notes.push('The tracks are numbered, because the file does not name them. Give names to label the lanes.')
  }
  if (overrides.space === undefined) {
    notes.push(`Values taken as ${space}, which is a guess: nothing in a graph says what its numbers mean.`)
  }

  return {
    notes,
    model: {
      name,
      experiment: { source: 'the graph’s own declared shapes' },
      tracks,
      descriptions: {},
      groups: { [name]: tracks },
      groupOf: tracks.map(() => name),
      input: { name: shapes.inputs[0]?.name ?? 'sequence', length: input.length, layout: input.layout, maxNFraction: 1 },
      output: {
        kind: output.kind,
        length: span,
        offset,
        space,
        bin,
        cells: output.cells,
        ...(output.kind === 'matrix' ? { symmetric: true } : {}),
      },
      outputs: { [shapes.outputs[0]?.name ?? 'output']: tracks },
      scale: new Float32Array(tracks.length).fill(1),
      params: 0,
    },
  }
}
