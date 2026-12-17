/**
 * Coverage predicted from the sequence, as a descriptor (SPECS §34.7).
 *
 * The one task that reads neither a map nor a loaded track: its input is the
 * **reference**, and a model turns 16 kb of it into coverage over the central
 * 2 kb of every track it was trained on (§34.3). What comes back is a set of
 * predicted rows — a Predicted card of its own, beside the Tracks card (§34.8)
 * — which go on filling in as the reader browses past the extent that was run.
 *
 * **Four questions, and no more.** Which checkpoint; which of its tracks; over
 * what; and in which units. The tiling is not a setting — the grid is the
 * model's output length and this app's fade (§34.3) — and neither is averaging
 * a window with its reverse complement, which doubles the cost for a hundredth
 * of a correlation point (measured in yeastNN's `tiling_study.py`). A task whose
 * form offers a knob that should never be turned is a task that invites a worse
 * answer.
 */

import { DEFAULT_CATALOGUE } from '../../predict/catalogue'
import type { AnalysisContext, AnalysisTask, CostEstimate, Params, ParamSpec } from '../types'
import { READY, waitingFor } from '../types'

/** What the task reads from the form, as the page-side runner wants it. */
export interface PredictedParams {
  catalogue: string
  checkpoint: string
  tracks: string[]
  sequences: string[] | null
  scope: 'window' | 'sequences'
  units: 'cpm' | 'arcsinh'
}

/** Windows per second to price a run with before a machine has run one. */
const GUESS_MS_PER_WINDOW = 400

/** Bases a window predicts, before a checkpoint is open to say otherwise. */
const GUESS_TILE = 1800

const PARAMS: readonly ParamSpec[] = [
  {
    kind: 'text',
    key: 'catalogue',
    label: 'checkpoints',
    hint: 'The folder of published models to choose from — the lab’s, or your own, or an s3:// address.',
    default: DEFAULT_CATALOGUE,
    placeholder: DEFAULT_CATALOGUE,
  },
  {
    kind: 'choice',
    key: 'checkpoint',
    label: 'model',
    hint: 'Which published checkpoint to predict with, each one file that is downloaded once and kept.',
    default: '',
    options: [],
    from: (context) => context.predict?.checkpoints ?? [],
  },
  {
    kind: 'checklist',
    key: 'tracks',
    label: 'tracks',
    hint: 'Which of the model’s tracks to draw; one window predicts them all, so every one costs the same.',
    from: (context) => context.predict?.tracks ?? [],
    empty: 'Choose a model to see its tracks.',
  },
  {
    kind: 'choice',
    key: 'scope',
    label: 'over',
    default: 'window',
    options: [
      { value: 'window', label: 'the window on screen' },
      { value: 'sequences', label: 'the sequences ticked below' },
    ],
    hint: 'What to predict now; wherever you browse afterwards fills in by itself, a window at a time.',
  },
  {
    kind: 'sequences',
    key: 'sequences',
    label: 'sequences',
    when: (params) => params.scope === 'sequences',
  },
  {
    kind: 'choice',
    key: 'units',
    label: 'units',
    default: 'cpm',
    options: [
      { value: 'cpm', label: 'coverage (CPM)', hint: 'What the model’s tracks were trained on, undoing its arcsinh.' },
      { value: 'arcsinh', label: 'the model’s own scale', hint: 'arcsinh of coverage: what the model computes in.' },
    ],
    section: 'Display',
  },
]

/** The tracks a run will make rows for: those ticked, else every one the model has. */
export function chosenTracks(params: Params, available: readonly string[]): string[] {
  const held = params.tracks
  if (!Array.isArray(held)) return [...available]
  const ticked = held.filter((item): item is string => typeof item === 'string')
  return ticked.length === 0 ? [] : available.filter((track) => ticked.includes(track))
}

function estimate(context: Parameters<AnalysisTask['estimate']>[0], params: Params): CostEstimate {
  const free = { class: 'free' as const, requests: 0, bytes: 0, note: 'Nothing to read.' }
  const sequence = context.entries.find((entry) => entry.kind === 'sequence')
  if (sequence === undefined) {
    return { ...free, refusal: 'Load a reference — a FASTA or a .2bit — for the model to read.' }
  }
  if (typeof params.checkpoint !== 'string' || params.checkpoint === '') {
    return { ...free, refusal: 'Choose a model to predict with.' }
  }
  if (Array.isArray(params.tracks) && params.tracks.length === 0) {
    return { ...free, refusal: 'Tick at least one track to make.' }
  }
  // The rate this machine measured on its last run, where it has one: the
  // estimate is a price, and a price nobody measured is a guess with a decimal
  // point on it.
  const rate = Number(params.rateMs) > 0 ? Number(params.rateMs) : GUESS_MS_PER_WINDOW
  const tile = Number(params.tile) > 0 ? Number(params.tile) : GUESS_TILE
  const names = Array.isArray(params.sequences)
    ? new Set(params.sequences.filter((item): item is string => typeof item === 'string'))
    : null
  let bases = 0
  if (params.scope === 'sequences') {
    for (const contig of context.contigs) {
      if (names === null || names.has(contig.name)) bases += contig.length
    }
  } else {
    const framing = context.framing
    // The window on screen, in bases: the framing counts bins of the map's grid,
    // and a 1D browser's grid is one base a bin (§5.8).
    const span = framing === null ? 0 : (framing.cols[1] - framing.cols[0]) * Math.max(1, framing.binsize)
    bases = span > 0 ? span : context.contigs.reduce((total, contig) => total + contig.length, 0)
  }
  const windows = Math.max(1, Math.ceil(bases / tile))
  const seconds = (windows * rate) / 1000
  const time = seconds < 90 ? `${Math.max(1, Math.round(seconds))} s` : `${(seconds / 60).toFixed(seconds < 600 ? 1 : 0)} min`
  const measured = Number(params.rateMs) > 0 ? 'this machine’s own rate' : 'a rate this machine has not measured yet'
  return {
    class: windows > 64 ? 'scan' : 'bounded',
    requests: 0,
    bytes: 0,
    note:
      `${windows.toLocaleString()} windows of sequence through the model, about ${time} at ` +
      `${measured}. The model itself is downloaded once and kept.`,
  }
}

export const PREDICTED_TASK: AnalysisTask = {
  id: 'predicted',
  title: 'Predicted coverage',
  blurb: 'Coverage a sequence model predicts from the reference, as tracks.',
  keywords: ['predict', 'model', 'neural', 'ATAC', 'MNase', 'ChIP', 'deep learning'],
  group: '1d',
  // Neither venue: the model runs in a worker of its own, which the page owns
  // because it owns the GPU session and the window cache (§34.5).
  venue: 'predict',
  dev: 'predict',
  version: 1,
  availability: (context: AnalysisContext) =>
    context.entries.some((entry) => entry.kind === 'sequence')
      ? READY
      : waitingFor('Load a FASTA or a .2bit for the model to read.'),
  params: PARAMS,
  outputs: ['profile'],
  estimate,
}
