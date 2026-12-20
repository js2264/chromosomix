/**
 * What a sequence model says about itself, as the app needs it (SPECS §34.2).
 *
 * A model is opened only if it describes itself: the JSON yeastNN's
 * `gcp-export` stores under the key `gcp` of the model's `metadata_props`
 * (format `gcp-onnx/1`). It names the input (one-hot DNA, its length, how an
 * `N` is written, the largest share of `N` the model was trained on), the
 * output (its length, its offset in the input, whether its values are in the
 * model's arcsinh space or already in CPM, and the output tensors), the tracks
 * in output order with their groups and descriptions, and each track's
 * normalisation. An ONNX file without it is refused by name rather than run
 * blind: the app could not say what the numbers it got back are.
 */

/** The only metadata format this build reads. */
export const MODEL_FORMAT = 'gcp-onnx/1'
/** The key of `metadata_props` the description is stored under. */
import type { BaseLayout } from './grid'

export const METADATA_KEY = 'gcp'

/** A model, as described by its own metadata. */
export interface PredictModel {
  /** `experiment.name`: `29-tracks`. */
  name: string
  /** The run, as recorded: date, epoch, the metric it was chosen on. */
  experiment: Record<string, string | number>
  /** Track names in output order. */
  tracks: string[]
  /** One line per track, where the exporter had one. */
  descriptions: Record<string, string>
  /** Group name → its tracks, in output order. */
  groups: Record<string, string[]>
  /** The group of each track, by index. */
  groupOf: string[]
  /**
   * Input name, length in bases, and how the bases go into the tensor.
   *
   * The layout is the model's own and is read rather than assumed (§34.2): a
   * Keras graph through `tf2onnx` wants `[batch, length, 4]`, and handing it
   * the planar `[batch, 4, length]` this app used to write unconditionally
   * would have been a sequence it could not read — and *silently*, because the
   * two shapes hold the same number of floats.
   */
  input: { name: string; length: number; layout: BaseLayout; maxNFraction: number }
  /**
   * Output length and its offset within the input, in bases.
   *
   * `kind` is what the answer *is* (§34.14). `coverage` is a value per base or
   * per bin, per track — every model written before this field, which is why
   * absent means `coverage`. `matrix` is a value per **pair** of bins: a
   * contact map, `cells × cells` of them, which no lane can draw and which goes
   * to the lower triangle of a square instead. The two share this geometry
   * because they share the window that produced it; what differs is the shape
   * of what comes back, and every reader of this format branches on this field
   * rather than guessing from the tensor's rank.
   */
  output: {
    kind: PredictOutputKind
    length: number
    offset: number
    space: PredictSpace
    bin: number
    /** Values per track across the output: `length / bin`. */
    cells: number
    /** A `matrix` model whose answer is symmetric; absent for coverage. */
    symmetric?: boolean
  }
  /** Output tensor name → the tracks it holds, in order. */
  outputs: Record<string, string[]>
  /**
   * Each track's arcsinh scale, by index: `cpm = sinh(y) * scale`. `1` where
   * the model gave none, which only happens with outputs already in CPM.
   */
  scale: Float32Array
  /** Parameters, for the card's line. */
  params: number
}

/**
 * A coverage model's space, refusing a model that has none.
 *
 * The lane, the blend, the export and the command line all take `arcsinh` or
 * `cpm` and have no reading of anything else; `log-over-expected` is a contact
 * map's space and belongs to a square (§34.14). The compiler finds every such
 * site, and this turns what it finds into a sentence rather than a cast — a
 * matrix model handed to a lane is a bug, and a bug that says so is cheaper
 * than one that draws a map's numbers as a track.
 */
export function coverageSpace(model: PredictModel): 'arcsinh' | 'cpm' {
  const { kind, space } = model.output
  if (kind !== 'coverage' || space === 'log-over-expected' || space === 'attention') {
    throw new Error(
      `${model.name} answers with a contact map, not with coverage, so there is no lane to draw it in. ` +
        'Open it on a map instead.',
    )
  }
  return space
}

/** What a model's tracks are drawn in. */
export type PredictUnits = 'cpm' | 'arcsinh'

/**
 * What kind of answer a model gives.
 *
 * Not a detail of the format but the thing that decides where the answer can
 * go: `coverage` becomes rows of the Predicted card, `matrix` becomes the lower
 * triangle of a square (§34.14). A reader that cannot draw one of them says so
 * by name rather than drawing it wrongly.
 */
export type PredictOutputKind = 'coverage' | 'matrix'

/**
 * The space a model's values are in.
 *
 * `arcsinh` and `cpm` are coverage's two; `log-over-expected` is a contact
 * map's, the log ratio of a contact to what the distance alone would predict,
 * which is what the viewer's own O/E reading of an observed map computes
 * (§5.10). That they are the same quantity is the whole reason a prediction and
 * a measurement can share a square.
 *
 * `attention` is the fourth and the odd one: a transformer's own routing
 * weights (§34.16), where a *row* sums to one rather than a cell meaning
 * anything on its own. It is a map, and it goes in a square, but it is not a
 * contact and must not be put opposite one as though it were.
 */
export type PredictSpace = 'arcsinh' | 'cpm' | 'log-over-expected' | 'attention'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : null
}

/**
 * Describe a model from the text of its `gcp` metadata, or say why it cannot be.
 *
 * The answer is a {@link PredictModel} or a sentence for the reader: a refusal
 * names what is missing, in the doctrine of §10.
 */
export function describeModel(json: string | undefined): PredictModel | string {
  if (json === undefined) {
    return 'This ONNX model does not describe its tracks (no `gcp` metadata), so its outputs cannot be named. Export it with yeastNN’s `gcp-export`.'
  }
  let meta: unknown
  try {
    meta = JSON.parse(json)
  } catch {
    return 'This model’s description is not valid JSON.'
  }
  if (!isRecord(meta)) return 'This model’s description is not a JSON object.'
  if (meta.format !== MODEL_FORMAT) {
    return `This model is described in format ${JSON.stringify(meta.format)}, and this viewer reads ${MODEL_FORMAT}.`
  }
  const tracks = stringList(meta.tracks)
  if (tracks === null || tracks.length === 0) return 'This model names no tracks.'
  const input = isRecord(meta.input) ? meta.input : null
  const output = isRecord(meta.output) ? meta.output : null
  if (input === null || output === null) return 'This model does not describe its input and output.'
  // What the answer is, before anything that depends on it. Absent is
  // `coverage`: every model written before this field gave a value per base,
  // which is what leaving it out meant (§34.14).
  const kind: PredictOutputKind =
    output.kind === undefined || output.kind === 'coverage'
      ? 'coverage'
      : output.kind === 'matrix'
        ? 'matrix'
        : 'unknown' as PredictOutputKind
  if (kind !== 'coverage' && kind !== 'matrix') {
    return `This model's output is of kind ${JSON.stringify(output.kind)}, and this viewer draws coverage and contact maps.`
  }
  const inputLength = Number(input.length)
  const outputLength = Number(output.length)
  const offset = Number(output.offset)
  if (!(inputLength > 0 && outputLength > 0 && offset >= 0 && offset + outputLength <= inputLength)) {
    return 'This model’s window geometry is inconsistent: its output does not fit inside its input.'
  }
  // How many bases one predicted value stands for. Absent is 1 — every model
  // written before this field was read answers per base, which is what leaving
  // it out meant. A binned model emits `length / bin` values a track and the
  // lane draws each across its own bases (§34.2).
  const bin = output.bin === undefined ? 1 : Number(output.bin)
  if (!(Number.isInteger(bin) && bin >= 1)) {
    return `This model’s output bin is ${JSON.stringify(output.bin)}, and a bin is a whole number of bases.`
  }
  if (outputLength % bin !== 0) {
    return (
      `This model predicts ${outputLength} bases in bins of ${bin}, which does not divide: a window’s ` +
      'bins must cover its output exactly.'
    )
  }
  if (input.alphabet !== undefined && input.alphabet !== 'ACGT') {
    return `This model reads the alphabet ${JSON.stringify(input.alphabet)}, and this viewer encodes A, C, G and T.`
  }
  const layout = layoutOf(input.layout)
  if (layout === null) {
    return (
      `This model wants its bases laid out as ${JSON.stringify(input.layout)}, and this viewer ` +
      'writes batch,4,length or batch,length,4.'
    )
  }
  // Every member of the union, as a value: widening the type alone leaves
  // this list behind, and the only sign of it is a model refused by name.
  const spaces: PredictSpace[] = ['cpm', 'arcsinh', 'log-over-expected', 'attention']
  const space = spaces.find((known) => known === output.space) ?? null
  if (space === null) return `This model’s outputs are in an unknown space, ${JSON.stringify(output.space)}.`

  const cells = outputLength / bin
  if (kind === 'matrix') {
    // A map answers for pairs of its own bins, so one track is one plane of
    // `cells × cells`: there is no sense in which a second track could share
    // the square, and a file claiming otherwise is a file this viewer would
    // draw as one map with the wrong numbers in it.
    if (tracks.length !== 1) {
      return `This model gives a contact map and names ${tracks.length} tracks; a map is one plane, so it must name one.`
    }
    if (space !== 'log-over-expected' && space !== 'attention') {
      return (
        `This model gives a map in ${JSON.stringify(space)}, and this viewer draws a predicted map either as ` +
        'log fold over the distance-expected background — what its own O/E reading computes — or as attention.'
      )
    }
    if (offset !== 0) {
      return 'This model gives a contact map whose output is offset inside its input; a map answers for the whole window it reads.'
    }
  }

  const names = isRecord(output.names) ? output.names : { coverage: tracks }
  const outputs: Record<string, string[]> = {}
  const covered = new Set<string>()
  for (const [tensor, list] of Object.entries(names)) {
    const held = stringList(list)
    if (held === null) return `This model’s output ${tensor} does not list its tracks.`
    outputs[tensor] = held
    for (const track of held) covered.add(track)
  }
  if (tracks.some((track) => !covered.has(track))) {
    return 'This model names tracks that none of its outputs holds.'
  }

  const groups: Record<string, string[]> = {}
  const groupOf = tracks.map(() => '')
  if (isRecord(meta.groups)) {
    for (const [group, list] of Object.entries(meta.groups)) {
      const held = stringList(list)
      if (held === null) continue
      groups[group] = held
      for (const track of held) {
        const at = tracks.indexOf(track)
        if (at >= 0) groupOf[at] = group
      }
    }
  }
  const ungrouped = tracks.filter((_, at) => groupOf[at] === '')
  if (ungrouped.length > 0) {
    groups[''] = ungrouped
  }

  const scale = new Float32Array(tracks.length).fill(1)
  if (space === 'arcsinh') {
    const norm = isRecord(meta.norm_params) ? meta.norm_params : null
    if (norm === null) return 'This model’s outputs are in arcsinh space and it gives no scales to undo it.'
    for (let at = 0; at < tracks.length; at++) {
      const params = norm[tracks[at]]
      if (!isRecord(params) || params.transform !== 'arcsinh' || !(Number(params.scale_factor) > 0)) {
        return `This model gives no arcsinh scale for ${tracks[at]}.`
      }
      scale[at] = Number(params.scale_factor)
    }
  }

  const descriptions: Record<string, string> = {}
  if (isRecord(meta.descriptions)) {
    for (const [track, text] of Object.entries(meta.descriptions)) {
      if (typeof text === 'string' && text !== '') descriptions[track] = text
    }
  }
  const experiment: Record<string, string | number> = {}
  if (isRecord(meta.experiment)) {
    for (const [key, value] of Object.entries(meta.experiment)) {
      if (typeof value === 'string' || typeof value === 'number') experiment[key] = value
    }
  }
  const maxN = Number(input.max_n_fraction)
  return {
    name: typeof experiment.name === 'string' && experiment.name !== '' ? experiment.name : 'model',
    experiment,
    tracks,
    descriptions,
    groups,
    groupOf,
    input: {
      name: typeof input.name === 'string' ? input.name : 'onehot',
      length: inputLength,
      layout,
      maxNFraction: Number.isFinite(maxN) && maxN >= 0 ? maxN : 0.05,
    },
    output: {
      kind,
      length: outputLength,
      offset,
      space,
      bin,
      cells,
      ...(output.symmetric === true ? { symmetric: true } : {}),
    },
    outputs,
    scale,
    params: Number(meta.params) > 0 ? Number(meta.params) : 0,
  }
}

/**
 * The layout a model's metadata names, or `null` for one this app cannot
 * write.
 *
 * Absent is `channels-first`, which is what every model written before the
 * field was read meant by leaving it out, and what yeastNN's exporter writes.
 * The spellings are the ones the metadata already uses.
 */
function layoutOf(value: unknown): BaseLayout | null {
  if (value === undefined || value === null) return 'channels-first'
  if (typeof value !== 'string') return null
  const said = value.toLowerCase().replace(/[\s_]+/g, '')
  if (said === 'batch,4,length' || said === 'ncl' || said === 'channels-first' || said === 'channelsfirst') {
    return 'channels-first'
  }
  if (said === 'batch,length,4' || said === 'nlc' || said === 'channels-last' || said === 'channelslast') {
    return 'channels-last'
  }
  return null
}

/**
 * A model output in the units a lane draws.
 *
 * The model computes in arcsinh space; CPM is `sinh(y) * scale`, which is
 * `gcp-predict`'s own inverse (yeastNN's `inverse_normalization`). A model
 * exported already in CPM has nothing to undo, and drawing it in arcsinh means
 * applying the transform.
 */
export function toUnits(value: number, scale: number, space: 'arcsinh' | 'cpm', units: PredictUnits): number {
  if (space === 'arcsinh') return units === 'cpm' ? Math.sinh(value) * scale : value
  return units === 'cpm' ? value : Math.asinh(value / scale)
}

/** A short, human description of a model: `29 tracks · 29.6 M parameters`. */
export function modelLine(model: PredictModel): string {
  const params = model.params > 0 ? ` · ${(model.params / 1e6).toFixed(1)} M parameters` : ''
  return `${model.tracks.length} tracks${params}`
}
