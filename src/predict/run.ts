/**
 * Running *Predicted coverage*, on the page (SPECS §34.7).
 *
 * The third venue (`analysis/types.ts`): neither worker runs this task, because
 * what it needs is the model worker's GPU session, the window cache and the
 * annotation store, and all three belong to the page. What the runner does is
 * the same shape as any other task's — read the parameters, do the work,
 * report progress, answer with a result and its provenance — and the difference
 * is that its *outputs* are rows that go on filling in afterwards rather than
 * vectors handed over once (§34.4).
 *
 * One run:
 *
 *  1. the catalogue and the checkpoint are already read (the form listed them);
 *  2. the model is fetched, checked against its digest and opened, on the GPU
 *     where there is one and against WebAssembly to be sure of it (§34.5);
 *  3. the set is declared to the annotations worker, and a row is made for each
 *     track the reader ticked — on the **Predicted** card (§34.8);
 *  4. every window of the extent is made, from the cache where it is cached and
 *     from the model where it is not, with progress and a Stop;
 *  5. the rows' revisions are bumped, and the lanes draw.
 *
 * Afterwards the set stays open: a lane asking for a window the set has not got
 * reaches {@link PredictSession.fill} through the annotations worker's `wants`,
 * which is the whole of how browsing past a run keeps working (§34.4).
 */

import type { AnnotationClient } from '../annotations/worker/client'
import type { AnnotationStore } from '../annotations/store'
import type { AnalysisContext, Params, TaskResult } from '../analysis/types'
import { chosenTracks } from '../analysis/tasks/predicted'
import { catalogueIndex, parseCatalogue, type Checkpoint } from './catalogue'
import { PredictEngine } from './engine'
import { VIEW_CAP, gridOf, windowCount, windowsOver } from './grid'
import { describeModel, modelLine, METADATA_KEY, type PredictModel, type PredictUnits } from './model'
import { metadataByRange } from './onnx'
import { fmt } from '../units'

/** What the session must give the runner to do its work. */
export interface PredictHost {
  store(): AnnotationStore | null
  annotations(): AnnotationClient | null
  /** The reference the model reads: the starred sequence entry, else the first. */
  sequenceEntry(): { id: string; label: string } | null
  context(): AnalysisContext | null
  /** Sequences declared circular (§8.15). */
  circular(): readonly string[]
  /** The window on screen, for the *this window* scope. */
  window(): { contig: string; start: number; end: number } | null
}

/** One open model, its rows, and the windows they read. */
export interface OpenPrediction {
  checkpoint: Checkpoint
  model: PredictModel
  engine: PredictEngine
  set: string
  /** Row id → the track it draws. */
  rows: Map<string, string>
  units: PredictUnits
}

/** A catalogue's checkpoints, read and cached by address. */
export async function readCatalogue(address: string): Promise<Checkpoint[] | string> {
  const index = catalogueIndex(address)
  let response: Response
  try {
    response = await fetch(index)
  } catch {
    return `The catalogue at ${index} could not be reached.`
  }
  if (response.status === 404) return `No catalogue of checkpoints is published at ${index}.`
  if (!response.ok) return `The catalogue at ${index} answered HTTP ${response.status}.`
  let json: unknown
  try {
    json = await response.json()
  } catch {
    return `The catalogue at ${index} is not JSON.`
  }
  return parseCatalogue(json, index)
}

/**
 * A model's description, by range: kilobytes rather than the tens of megabytes
 * its graph weighs (§34.2). This is what fills the task's track list, so it
 * happens when a checkpoint is picked and not when a run starts.
 */
export async function readModelDescription(checkpoint: Checkpoint): Promise<PredictModel | string> {
  const read = async (start: number, end: number): Promise<Uint8Array> => {
    const response = await fetch(checkpoint.model, { headers: { range: `bytes=${start}-${end - 1}` } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return new Uint8Array(await response.arrayBuffer())
  }
  let size = checkpoint.bytes
  try {
    if (size === undefined) {
      const head = await fetch(checkpoint.model, { method: 'HEAD' })
      if (!head.ok) return `The model could not be read (HTTP ${head.status}).`
      size = Number(head.headers.get('content-length') ?? 0)
    }
  } catch (error) {
    return `The model could not be read: ${error instanceof Error ? error.message : String(error)}`
  }
  return describeFrom(read, size ?? 0)
}

/**
 * A model's description from whatever can read its bytes (§34.21).
 *
 * Split out of {@link readModelDescription} for the one case that has no URL:
 * an `.onnx` a reader **dropped**, whose tail is read from the `File` itself.
 * The arithmetic is the same either way — the description lives in the
 * metadata block at the end of the file, so a gigabyte of weights costs a few
 * kilobytes to describe (`predict/onnx.ts`).
 */
export async function describeFrom(
  read: (start: number, end: number) => Promise<Uint8Array>,
  size: number,
): Promise<PredictModel | string> {
  if (!(size > 0)) return 'The model’s size is not known, so its description cannot be found.'
  try {
    const metadata = await metadataByRange(read, size)
    const block = metadata.get(METADATA_KEY)
    if (block === undefined) {
      // **Named rather than guessed at.** A bare ONNX declares tensor shapes,
      // so the geometry could be inferred — but not what the channels *are*,
      // nor the space they are in, and a lane called `track 3` in units nobody
      // chose is a picture that cannot be read (§34.21).
      return (
        'This .onnx carries no description. A model needs one — the tracks it answers with, the ' +
        'window it reads, the bins it answers in and their units — stored under the `gcp` key of ' +
        'its metadata, which this repository’s export recipes write. Without it there is nothing ' +
        'to label a lane with.'
      )
    }
    return describeModel(block)
  } catch (error) {
    return `The model could not be read: ${error instanceof Error ? error.message : String(error)}`
  }
}

/** Every window a scope covers, by sequence. */
export function extentWindows(
  host: PredictHost,
  params: Params,
  model: PredictModel,
): Array<{ contig: string; windows: number[] }> {
  const grid = gridOf({
    input: model.input.length,
    output: model.output.length,
    offset: model.output.offset,
    bin: model.output.bin,
    kind: model.output.kind,
  })
  const context = host.context()
  const contigs = context?.contigs ?? []
  if (params.scope === 'window') {
    const window = host.window()
    if (window === null) return []
    const held = contigs.find((contig) => contig.name === window.contig)
    if (held === undefined) return []
    const round = host.circular().includes(window.contig)
    const windows = windowsOver(grid, held.length, window.start, window.end, round)
    // Past what a view fills in by itself, the run makes the rows and predicts
    // nothing (§34.7). The estimate says so rather than refusing: a reader at a
    // whole chromosome wants the tracks there, filling in as they browse, and
    // a button that will not press is not an answer to that.
    return windows.length > VIEW_CAP ? [] : [{ contig: window.contig, windows }]
  }
  const names = Array.isArray(params.sequences)
    ? new Set(params.sequences.filter((item): item is string => typeof item === 'string'))
    : null
  const out: Array<{ contig: string; windows: number[] }> = []
  for (const contig of contigs) {
    if (names !== null && !names.has(contig.name)) continue
    const count = windowCount(grid, contig.length)
    if (count > 0) out.push({ contig: contig.name, windows: Array.from({ length: count }, (_, k) => k) })
  }
  return out
}

/** The id a set is known by: one per model and reference. */
export function setIdOf(checkpointId: string, sequenceEntry: string): string {
  return `predict:${checkpointId}:${sequenceEntry}`
}

/** The id of one predicted row. */
export function rowIdOf(set: string, track: string): string {
  return `${set}:${track}`
}

/**
 * The id of a track's **attribution** row (§34.13).
 *
 * A suffix on the coverage row's own id rather than an id of its own, so the
 * two sort next to each other in the Predicted card without the card having to
 * know what attribution is: a logo belongs under the lane it explains.
 */
export function logoIdOf(set: string, track: string): string {
  return `${rowIdOf(set, track)}:logo`
}

/** A line for the Predicted card, naming the model its rows came from. */
export function predictedNote(open: OpenPrediction | null): string | null {
  if (open === null) return null
  const info = open.engine.session
  const where =
    info === null ? '' : ` · ${info.info.provider === 'webgpu' ? (info.info.adapter ?? 'GPU') : 'processor'}`
  // …and what the rows do on their own, which is the question a reader asks
  // first on seeing one half drawn (§34.4). Here rather than on the lane
  // because this is a paragraph in a card and wraps; the lane's gutter is one
  // line that gets cut in the middle, so it carries the count and no advice.
  const span = fmt.bp(VIEW_CAP * open.engine.spec.grid.tile)
  return (
    `${open.checkpoint.title} · ${modelLine(open.model)}${where}. ` +
    `Rows fill in as you browse, up to ${span} at a time; for a wider stretch, run the task over it.`
  )
}

/** The tracks a run will make rows for, from the form's answer. */
export function tracksFor(params: Params, model: PredictModel): string[] {
  return chosenTracks(params, model.tracks)
}

/** A result with nothing but notes: what this task answers with (§34.7). */
export function predictionResult(notes: string[]): Pick<TaskResult, 'notes' | 'outputs'> {
  return { notes, outputs: [] }
}
