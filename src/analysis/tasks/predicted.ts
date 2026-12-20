/**
 * Coverage predicted from the sequence, as a descriptor (SPECS §34.7).
 *
 * The one task that reads neither a map nor a loaded track: its input is the
 * **reference**, and a model turns 16 kb of it into coverage over the central
 * 2 kb of every track it was trained on (§34.3). What comes back is a set of
 * predicted rows — a Predicted card of its own, beside the Tracks card (§34.8)
 * — which go on filling in as the reader browses past the extent that was run.
 *
 * **Five questions, and no more.** Which checkpoint; which of its tracks; over
 * what; whether to say *why*; and in which units. The tiling is not a setting —
 * the grid is the model's output length and this app's fade (§34.3) — and
 * neither is averaging a window with its reverse complement, which doubles the
 * cost for a hundredth of a correlation point (measured in yeastNN's
 * `tiling_study.py`). A task whose form offers a knob that should never be
 * turned is a task that invites a worse answer.
 *
 * The fifth arrived later than the other four and earns its place by not being
 * a knob on them: **attribution** (§34.13) asks the model a different question —
 * not *how much signal is here* but *which bases is it reading* — and answers it
 * with a second kind of row, a sequence logo under each lane. It is off by
 * default because it costs three forward passes a base where coverage costs one
 * a window, and it is a tickbox rather than a choice of method because there is
 * only one method a forward pass can implement.
 */

import { ALTERNATIVES, ATTRIBUTION_CAP } from '../../predict/attribution'
import { DEFAULT_CATALOGUE } from '../../predict/catalogue'
import { VIEW_CAP } from '../../predict/grid'
import { fmt } from '../../units'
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
  /** Score each base by mutating it, and draw a logo under each lane (§34.13). */
  attribution: boolean
}

/** Windows per second to price a run with before a machine has run one. */
const GUESS_MS_PER_WINDOW = 400

/** Bases a window predicts, before a checkpoint is open to say otherwise. */
const GUESS_TILE = 1800

/**
 * The widest window a `window`-scoped run will take, in tiles.
 *
 * The same number a view may fill in as it is browsed (`predicted.ts`'s
 * `VIEW_CAP`), and deliberately the same: below it the rows fill in by
 * themselves, so a run is a way of asking for it *now*; above it, browsing
 * declines and so does this, rather than starting a long job from a gesture
 * that was really about where to look. A run over more is *whole sequences*,
 * which is a scope the reader chose rather than a zoom level they happened to
 * be at.
 */
const WINDOW_CAP = VIEW_CAP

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
    kind: 'toggle',
    key: 'attribution',
    label: 'attribution',
    default: false,
    hint: 'Also score every base of the view by changing it and re-reading, and draw a sequence logo under each lane. Three passes a base, so it needs a view zoomed in to the letters.',
    when: (params) => params.scope === 'window',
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
  // The form's own value, else the chosen model's, else a guess. The middle
  // term is the one that matters: a checkpoint is described before it is run,
  // so its window is knowable on the first press rather than only on the
  // second (§34.14).
  const tile =
    Number(params.tile) > 0
      ? Number(params.tile)
      : Number(context.predict?.tile) > 0
        ? Number(context.predict?.tile)
        : GUESS_TILE
  const names = Array.isArray(params.sequences)
    ? new Set(params.sequences.filter((item): item is string => typeof item === 'string'))
    : null
  let bases = 0
  if (params.scope === 'sequences') {
    for (const contig of context.contigs) {
      if (names === null || names.has(contig.name)) bases += contig.length
    }
  } else {
    // The window the run will actually predict, resolved once and read here
    // (§34.7). Not the framing, which counts bins of a grid and cannot say how
    // many sequences it crosses: asked that way, a whole-genome view answered
    // with the sequence under its midpoint and a run predicted all of it.
    const window = context.predict?.window ?? null
    // **Neither of these refuses the run.** A run with nothing to predict now
    // is still worth making: it opens the model, checks its provider and puts
    // the rows on the Predicted card, and the rows then fill in wherever the
    // reader browses (§34.4). Greying the button out instead left a reader at
    // a whole sequence with no way to make the tracks at all — the one scope
    // where they would most like to see them — and the sentence that did it
    // read as a fault rather than as a choice.
    if (window === null) {
      return {
        ...free,
        note:
          'The view crosses more than one sequence, so there is no window to predict now. ' +
          'The rows are made and fill in as you browse; to predict a stretch at once, ' +
          'zoom to it or choose whole sequences.',
      }
    }
    bases = Math.max(0, window.end - window.start)
    // A contact model has no lanes, so nothing fills in as the reader browses
    // and there is no *now* for this cap to be about (§34.14). Applying it
    // refused the one view a predicted map is ever asked for.
    if (context.predict?.kind !== 'matrix' && bases > WINDOW_CAP * tile) {
      return {
        ...free,
        note:
          `The window on screen is ${fmt.bp(bases)}, more than the ${fmt.bp(WINDOW_CAP * tile)} a view ` +
          'fills in by itself, so nothing is predicted now. The rows are made and fill in as ' +
          'you browse; to predict it all at once, choose whole sequences.',
      }
    }
  }
  const windows = Math.max(1, Math.ceil(bases / tile))
  // Attribution's own passes, which dwarf the coverage run's: three a base,
  // against one a window. It is priced on the same measured rate, and refused
  // where the view is wider than it can score rather than quietly scoring part
  // of it (§34.13).
  let mutants = 0
  if (params.attribution === true && params.scope === 'window') {
    if (bases > ATTRIBUTION_CAP) {
      return {
        ...free,
        refusal:
          `Attribution scores every base three times over, so it takes at most ${ATTRIBUTION_CAP} bases — ` +
          `this view is ${fmt.bp(bases)}. Zoom in until the sequence's letters are legible, which is the ` +
          'only width a logo can be read at, or untick attribution.',
      }
    }
    mutants = bases * ALTERNATIVES
  }
  const seconds = ((windows + mutants) * rate) / 1000
  const time = seconds < 90 ? `${Math.max(1, Math.round(seconds))} s` : `${(seconds / 60).toFixed(seconds < 600 ? 1 : 0)} min`
  const measured = Number(params.rateMs) > 0 ? 'this machine’s own rate' : 'a rate this machine has not measured yet'
  const logo =
    mutants === 0
      ? ''
      : ` Attribution adds ${mutants.toLocaleString()} more — three substitutions at each of ${bases.toLocaleString()} bases — ` +
        'and scores every ticked track at once, so it costs the same however many are ticked.'
  return {
    class: windows + mutants > 64 ? 'scan' : 'bounded',
    requests: 0,
    bytes: 0,
    note:
      `${windows.toLocaleString()} windows of sequence through the model, about ${time} at ` +
      `${measured}. The model itself is downloaded once and kept.${logo}`,
  }
}

/**
 * The models a task will offer, by what they answer with (§34.20).
 *
 * A catalogue that says keeps each task to the models it can use. One that
 * does not — every index published before the Predictions card existed — lists
 * every model under both, and the run refuses a mismatch by name once the
 * model has described itself. Hiding a model a reader can see in the
 * catalogue, on a guess, would be worse than listing it and saying no.
 */
function checkpointsOf(kind: 'coverage' | 'matrix') {
  return (context: AnalysisContext) =>
    (context.predict?.checkpoints ?? []).filter((entry) => entry.kind === undefined || entry.kind === kind)
}

/** The parameters of one of the two tasks: the shared list, narrowed to its kind. */
function paramsFor(kind: 'coverage' | 'matrix'): readonly ParamSpec[] {
  return PARAMS.flatMap((param) => {
    if (param.key === 'checkpoint' && param.kind === 'choice') {
      return [{ ...param, from: checkpointsOf(kind) }]
    }
    // A contact model has one output and no choice of tracks, and nothing to
    // attribute: a square has no lane to put a logo under. Both controls are
    // left out rather than shown with one answer in them.
    if (kind === 'matrix' && (param.key === 'tracks' || param.key === 'attribution' || param.key === 'units')) {
      return []
    }
    return [param]
  })
}

const SEQUENCE_NEEDED = 'Load a FASTA or a .2bit for the model to read.'

const availability = (context: AnalysisContext) =>
  context.entries.some((entry) => entry.kind === 'sequence') ? READY : waitingFor(SEQUENCE_NEEDED)

/**
 * **Two tasks, not one that branches** (§34.20).
 *
 * There was one task, *Predicted coverage*, and what it produced depended on
 * which checkpoint you picked: tracks from a coverage model, a square from a
 * contact model. A reader therefore discovered the shape of the answer *after*
 * choosing, from a form that offered them a tracks list a contact model has no
 * use for and a units control that means nothing to a log fold. Splitting it
 * puts the choice first, where it belongs, and lets each form ask only what
 * its own answer needs.
 *
 * The id of the coverage task is unchanged. Stored results, provenance and
 * saved workspaces key on it (§18.4), and a rename that silently orphaned a
 * reader's runs would be a worse bargain than a title that no longer matches
 * its id.
 */
export const PREDICTED_TASK: AnalysisTask = {
  id: 'predicted',
  title: 'Predicted tracks',
  blurb: 'Coverage a sequence model predicts from the reference, as tracks.',
  keywords: ['predict', 'model', 'neural', 'ATAC', 'MNase', 'ChIP', 'deep learning', 'coverage'],
  group: 'predict',
  // Neither venue: the model runs in a worker of its own, which the page owns
  // because it owns the GPU session and the window cache (§34.5).
  venue: 'predict',
  dev: 'predict',
  version: 1,
  availability,
  params: paramsFor('coverage'),
  outputs: ['profile'],
  estimate,
}

/** The same machinery, asked for a square (§34.14, §34.20). */
export const PREDICTED_MAP_TASK: AnalysisTask = {
  id: 'predictedmap',
  title: 'Predicted contact map',
  blurb: 'A contact map a sequence model predicts from the reference, with no Hi-C behind it.',
  keywords: ['predict', 'model', 'neural', 'Orca', 'contact map', 'deep learning', 'attention'],
  group: 'predict',
  venue: 'predict',
  dev: 'predict',
  version: 1,
  availability,
  params: paramsFor('matrix'),
  outputs: ['matrix'],
  estimate,
}
