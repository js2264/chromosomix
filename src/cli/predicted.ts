/**
 * *Predicted coverage*, on the command line (SPECS §34.9).
 *
 * The third surface of §18.1, and the same work as the app's: a model turns
 * windows of the reference into coverage, blended on the grid of §34.3. What
 * differs is only what a shell has instead of a browser — a runtime it chooses
 * (`predict/node.ts`), a file path or an address instead of a catalogue entry,
 * and one bigWig per track written out instead of rows on a card.
 *
 * ```sh
 * chromosomix predicted --sequences genome.fa \\
 *     --checkpoint https://…/checkpoints/gcp-29-tracks-2026-09-07/model.onnx \\
 *     --tracks ATAC,MNASE --out predicted/
 * ```
 */

import { readFile } from 'node:fs/promises'

import { chosenTracks } from '../analysis/tasks/predicted'
import type { AnalysisTask, ProfileOutput, TaskOutput } from '../analysis/types'
import type { JobContext, TrackJobContext } from '../analysis/job'
import { gridAt } from '../analysis/context'
import { catalogueIndex, parseCatalogue, type Checkpoint } from '../predict/catalogue'
import { describeModel, METADATA_KEY, modelLine, type PredictModel, type PredictUnits } from '../predict/model'
import { openNodeSession, predictSequence } from '../predict/node'
import { metadataByRange, readModel } from '../predict/onnx'

/** What the CLI hands this: the loaded references, and the answers from the form. */
export interface PredictedCliOptions {
  sequences: Map<string, { bases(contig: string): Uint8Array | undefined; contigs: ReadonlyArray<{ name: string }> }>
  circular: readonly string[]
  quiet: boolean
  threads?: number
}

/** A model's bytes, from a path or an address. */
async function modelBytes(where: string): Promise<Uint8Array> {
  if (/^https?:\/\//i.test(where)) {
    const response = await fetch(where)
    if (!response.ok) throw new Error(`the model at ${where} answered HTTP ${response.status}`)
    return new Uint8Array(await response.arrayBuffer())
  }
  return new Uint8Array(await readFile(where))
}

/** The checkpoint a `--checkpoint` names: an address, a path, or an id in a catalogue. */
async function resolveCheckpoint(named: string, catalogue: string): Promise<string> {
  if (/^https?:\/\//i.test(named) || named.endsWith('.onnx')) return named
  const index = catalogueIndex(catalogue)
  const response = await fetch(index)
  if (!response.ok) throw new Error(`the catalogue at ${index} answered HTTP ${response.status}`)
  const read = parseCatalogue(await response.json(), index)
  if (typeof read === 'string') throw new Error(read)
  const found = read.find((entry: Checkpoint) => entry.id === named)
  if (found === undefined) {
    throw new Error(
      `the catalogue at ${index} does not list ${named}. It lists: ${read.map((entry) => entry.id).join(', ')}`,
    )
  }
  return found.model
}

/** The model's own description, from the bytes in hand. */
function describe(bytes: Uint8Array): PredictModel {
  const described = describeModel(readModel(bytes).metadata.get(METADATA_KEY))
  if (typeof described === 'string') throw new Error(described)
  return described
}

/** Read a model's description without its graph, for `--checkpoint` listings. */
export async function describeAt(where: string): Promise<PredictModel> {
  if (!/^https?:\/\//i.test(where)) return describe(new Uint8Array(await readFile(where)))
  const head = await fetch(where, { method: 'HEAD' })
  const size = Number(head.headers.get('content-length') ?? 0)
  if (!(size > 0)) return describe(await modelBytes(where))
  const metadata = await metadataByRange(async (start, end) => {
    const response = await fetch(where, { headers: { range: `bytes=${start}-${end - 1}` } })
    return new Uint8Array(await response.arrayBuffer())
  }, size)
  const described = describeModel(metadata.get(METADATA_KEY))
  if (typeof described === 'string') throw new Error(described)
  return described
}

/**
 * Run the task: one profile per track asked for, at base resolution, over the
 * sequences ticked.
 */
export async function runPredicted(
  task: AnalysisTask,
  job: TrackJobContext | JobContext,
  options: PredictedCliOptions,
  lengths: Record<string, number>,
  note: (text: string) => void,
): Promise<TaskOutput[]> {
  const params = job.params
  const named = typeof params.checkpoint === 'string' ? params.checkpoint.trim() : ''
  if (named === '') {
    throw new Error(
      'Name the model to predict with: --checkpoint <file.onnx>, an address, or an id listed by --catalogue.',
    )
  }
  const catalogue = typeof params.catalogue === 'string' && params.catalogue !== '' ? params.catalogue : ''
  const where = await resolveCheckpoint(named, catalogue)
  const bytes = await modelBytes(where)
  const model = describe(bytes)
  const tracks = chosenTracks(params, model.tracks)
  if (tracks.length === 0) throw new Error('Name at least one of the model’s tracks: --tracks ATAC,MNASE')
  const indices = tracks.map((track) => model.tracks.indexOf(track))

  const session = await openNodeSession(bytes, { threads: options.threads ?? 4, layout: model.input.layout })
  note(
    `Predicted with ${session.runtime}` +
      (session.threads > 0 ? ` on ${session.threads} threads` : '') +
      `, from the model ${model.name} — ${modelLine(model)}.`,
  )
  const units: PredictUnits = params.units === 'arcsinh' ? 'arcsinh' : 'cpm'
  const circular = new Set(options.circular)
  // Which sequences: those ticked, else every one the reference has.
  const wanted = Array.isArray(params.sequences)
    ? new Set(params.sequences.filter((item): item is string => typeof item === 'string'))
    : null
  const names = Object.keys(lengths).filter((name) => wanted === null || wanted.has(name))
  if (names.length === 0) throw new Error('No sequence was named to predict over.')

  // The reference: whichever loaded one has these sequences.
  const store = [...options.sequences.values()][0]
  if (store === undefined) throw new Error('Name a reference to predict from: --sequence genome.fa')

  const grid = gridAt(
    names.map((name) => ({ name, length: lengths[name] })),
    1,
  )
  const total = grid.reduce((sum, contig) => sum + contig.bins, 0)
  const values = tracks.map(() => new Float32Array(total))
  let gaps = 0
  let windows = 0
  try {
    for (const contig of grid) {
      const bases = store.bases(contig.name)
      const read = async (start: number, end: number): Promise<Uint8Array | undefined> =>
        bases === undefined ? undefined : bases.subarray(Math.max(0, start), Math.min(bases.length, end))
      const predicted = await predictSequence(
        session,
        model,
        indices,
        contig.name,
        contig.length,
        circular.has(contig.name),
        read,
        units,
        (done, count) => job.progress(done, count, contig.name),
      )
      windows += predicted.windows
      gaps += predicted.gaps
      for (let t = 0; t < tracks.length; t++) {
        values[t].set(predicted.values.subarray(t * contig.length, (t + 1) * contig.length), contig.startBin)
      }
    }
  } finally {
    await session.close()
  }
  note(
    `${windows.toLocaleString()} windows over ${names.length} ${names.length === 1 ? 'sequence' : 'sequences'}` +
      (gaps > 0 ? `, ${gaps.toLocaleString()} left as gaps — too much unreadable sequence for the model` : '') +
      '.',
  )
  void task
  return tracks.map(
    (track, at) =>
      ({
        kind: 'profile',
        id: `predicted-${track.toLowerCase()}`,
        label: `${track} · predicted`,
        values: values[at],
        extent: [0, total],
        binsize: 1,
        unit: units === 'cpm' ? 'CPM' : '',
      }) satisfies ProfileOutput,
  )
}
