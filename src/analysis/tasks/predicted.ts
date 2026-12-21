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
  // **Described, not chosen** (§34.21, §34.22). This used to refuse while
  // `params.checkpoint` was empty, which was the right gate for one task with
  // a dropdown and the wrong one for nine that each name their own model —
  // under those, nothing ever writes that answer and every form would have
  // been greyed for ever. What the run actually needs is a model that has
  // *described itself*, which is exactly what having tracks means: a published
  // checkpoint describes itself from its catalogue, a dropped `.onnx` from the
  // shapes its graph declares, and until either has landed the form says what
  // it is waiting for in its own words.
  if ((context.predict?.tracks.length ?? 0) === 0) {
    return { ...free, refusal: context.predict?.note ?? 'Choose a model to predict with.' }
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
 * **One task per model** (§34.21).
 *
 * §34.20 split *Predicted coverage* in two, by the shape of the answer. That
 * was the right cut and the wrong depth: a reader does not come to this card
 * wanting *a square*, they come wanting **Orca**, or **SpliceAI**, or the
 * lab's own yeast model — and a dropdown of thirteen checkpoints under two
 * generic rows made them look up what each one was before they could choose.
 * A task per architecture says it in the list: the title names the model, the
 * blurb says what it predicts and for which organism, and the form asks only
 * what is left to decide.
 *
 * Per **architecture**, not per checkpoint. ChromBPNet publishes three
 * readings of one model and BPNet two factors; those are a choice *within* the
 * model, not three models. Borzoi and Yorzoi each publish a coverage
 * checkpoint and an attention one, which is a choice of what to read *out* of
 * the same network — so it is a control on the task, not a task of its own.
 *
 * The catalogue address stays on every form. A task names the checkpoint ids
 * it is about; where they are, and whether a reader keeps their own copies, is
 * theirs to say.
 */
interface ModelSpec {
  id: string
  title: string
  blurb: string
  keywords: readonly string[]
  /**
   * The catalogue ids this model is published under, in the order the form
   * offers them. One is the common case and shows no control at all.
   */
  checkpoints: readonly string[]
  /** What those answer with. */
  kind: 'coverage' | 'matrix'
  /**
   * The same network read as attention instead (§34.16), where it publishes
   * one. A choice on the form rather than a task of its own: it is the same
   * weights answering a different question.
   */
  attention?: string
}

/** The entries of a loaded catalogue this model is about, in the order it names them. */
function checkpointsFor(ids: readonly string[]) {
  return (context: AnalysisContext) => {
    const held = context.predict?.checkpoints ?? []
    return ids.flatMap((id) => held.filter((entry) => entry.value === id))
  }
}

const SEQUENCE_NEEDED = 'Load a FASTA or a .2bit for the model to read.'

const availability = (context: AnalysisContext) =>
  context.entries.some((entry) => entry.kind === 'sequence') ? READY : waitingFor(SEQUENCE_NEEDED)

/** Whether this form is asking for attention, which is a square whatever the model usually gives. */
export function readsAttention(params: Params): boolean {
  return params.reads === 'attention'
}

/** The checkpoint id a per-model form names, or `''` where the form has not said. */
export function checkpointOf(params: Params, spec: { checkpoints: readonly string[]; attention?: string }): string {
  if (readsAttention(params) && spec.attention !== undefined) return spec.attention
  const chosen = typeof params.checkpoint === 'string' ? params.checkpoint : ''
  if (chosen !== '' && spec.checkpoints.includes(chosen)) return chosen
  return spec.checkpoints[0] ?? ''
}

/** The parameters of one model's task: the shared list, narrowed to what it can decide. */
function paramsFor(spec: ModelSpec): readonly ParamSpec[] {
  const square = (params: Params): boolean => spec.kind === 'matrix' || readsAttention(params)
  const out: ParamSpec[] = []
  for (const param of PARAMS) {
    if (param.key === 'checkpoint') {
      // No control where the model is published once: a select with one option
      // is a question whose answer was never in doubt. The default still
      // carries the id, which is what the run reads.
      if (spec.checkpoints.length < 2) continue
      if (param.kind !== 'choice') continue
      out.push({
        ...param,
        label: 'published as',
        hint: 'Which published reading of this model to predict with.',
        default: spec.checkpoints[0],
        from: checkpointsFor(spec.checkpoints),
        when: (params: Params) => !readsAttention(params),
      })
      continue
    }
    // Attention is a square: the tracks list, the units and the attribution
    // mean nothing for it, so they go while it is chosen rather than sitting
    // there doing nothing (§34.16).
    if (param.key === 'tracks' || param.key === 'units' || param.key === 'attribution') {
      if (spec.kind === 'matrix') continue
      const held = param.when
      out.push({
        ...param,
        when: (params: Params) => !square(params) && (held === undefined || held(params)),
      } as ParamSpec)
      continue
    }
    out.push(param)
    // …and the attention switch sits right after the model it reads from.
    if (param.key === 'catalogue' && spec.attention !== undefined) {
      out.push({
        kind: 'choice',
        key: 'reads',
        label: 'reads',
        default: 'coverage',
        options: [
          { value: 'coverage', label: 'what it predicts', hint: 'The tracks this model was trained to give.' },
          {
            value: 'attention',
            label: 'where it looks',
            hint: 'Its transformer’s attention, as a square — routing rather than prediction (§34.16).',
          },
        ],
        hint: 'The same weights answer two questions; this picks which one.',
      })
    }
  }
  return out
}

/** One model's task. */
function modelTask(spec: ModelSpec): AnalysisTask {
  return {
    id: spec.id,
    title: spec.title,
    blurb: spec.blurb,
    keywords: ['predict', 'model', 'neural', 'deep learning', ...spec.keywords],
    group: 'predict',
    // Neither venue: the model runs in a worker of its own, which the page owns
    // because it owns the GPU session and the window cache (§34.5).
    venue: 'predict',
    dev: 'predict',
    version: 1,
    availability,
    params: paramsFor(spec),
    outputs: spec.kind === 'matrix' || spec.attention !== undefined
      ? spec.kind === 'matrix'
        ? ['matrix']
        : ['profile', 'matrix']
      : ['profile'],
    estimate,
  }
}

/** Which checkpoints each task is about, read by the runner as well as the form. */
export const PREDICT_MODELS: readonly ModelSpec[] = [
  {
    id: 'predict-gcp',
    title: 'Yeast chromatin, 29 tracks',
    blurb: 'The lab’s U-net: 29 chromatin tracks of S. cerevisiae, at single-base resolution.',
    keywords: ['yeast', 'ATAC', 'MNase', 'ChIP', 'histone', 'GCP'],
    checkpoints: ['gcp-29-tracks-2026-09-07'],
    kind: 'coverage',
  },
  {
    id: 'predict-bpnet',
    title: 'BPNet · one factor',
    blurb: 'Base-resolution ChIP-seq of one transcription factor, predicted on both strands.',
    keywords: ['BPNet', 'ChIP', 'JUN', 'ZNF561', 'transcription factor', 'ENCODE'],
    checkpoints: ['bpnet-jun-a549-ENCSR604CKQ', 'bpnet-znf561-hek293-ENCSR125ULS'],
    kind: 'coverage',
  },
  {
    id: 'predict-chrombpnet',
    title: 'ChromBPNet · accessibility',
    blurb: 'Base-resolution ATAC-seq in K562, with or without the Tn5 bias taken out.',
    keywords: ['ChromBPNet', 'ATAC', 'accessibility', 'K562', 'Tn5', 'ENCODE'],
    checkpoints: [
      'chrombpnet-atac-k562-ENCSR868FGK',
      'chrombpnet-atac-k562-ENCSR868FGK-corrected',
      'chrombpnet-atac-k562-ENCSR868FGK-fold0',
    ],
    kind: 'coverage',
  },
  {
    id: 'predict-borzoi',
    title: 'Borzoi · K562',
    blurb: 'Half a megabase of context into DNase, CAGE and RNA, in 32 bp bins.',
    keywords: ['Borzoi', 'DNase', 'CAGE', 'RNA', 'K562', 'attention', 'Calico'],
    checkpoints: ['borzoi-k562-f0'],
    kind: 'coverage',
    attention: 'borzoi-attention',
  },
  {
    id: 'predict-enformer',
    title: 'Enformer · K562',
    blurb: 'DNase, CAGE, H3K4me3, CTCF and Pol II in 128 bp bins, from 197 kb of context.',
    keywords: ['Enformer', 'DNase', 'CAGE', 'CTCF', 'POLR2A', 'K562', 'DeepMind'],
    checkpoints: ['enformer-k562'],
    kind: 'coverage',
  },
  {
    id: 'predict-spliceai',
    title: 'SpliceAI · splice sites',
    blurb: 'The chance each base is a splice acceptor or a donor, from 10 kb of context.',
    keywords: ['SpliceAI', 'splice', 'acceptor', 'donor', 'exon', 'Illumina'],
    checkpoints: ['spliceai-10k'],
    kind: 'coverage',
  },
  {
    id: 'predict-yorzoi',
    title: 'Yorzoi · yeast RNA',
    blurb: 'Borzoi retrained for S. cerevisiae: RNA-seq of three experiments, in 10 bp bins.',
    keywords: ['Yorzoi', 'RNA', 'yeast', 'SCRAMBLE', 'Nanopore', 'attention'],
    checkpoints: ['yorzoi-yeast-rna'],
    kind: 'coverage',
    attention: 'yorzoi-attention',
  },
  {
    id: 'predict-orca',
    title: 'Orca · contact map',
    blurb: 'A megabase of sequence into a Micro-C contact map of H1-ESC, with no Hi-C behind it.',
    keywords: ['Orca', 'contact map', 'Hi-C', 'Micro-C', 'H1-ESC', '3D'],
    checkpoints: ['orca-h1esc-1m'],
    kind: 'matrix',
  },
]

export const PREDICT_MODEL_TASKS: readonly AnalysisTask[] = PREDICT_MODELS.map(modelTask)

/**
 * **Anything else, from a file** (§34.21).
 *
 * The eight tasks above name models this repository has converted and
 * published. This one names none: it takes an `.onnx` — dropped, or at an
 * address — and predicts with whatever is in it.
 *
 * **What it can work out, and what it cannot.** A checkpoint written by any of
 * the published recipes carries its description in the model's own
 * `metadata_props`, under the key `gcp`: the input length, the output length
 * and offset, the bin, the layout, the space, and the name of every track.
 * `predict/onnx.ts` reads that block out of the file's **tail by range
 * request**, so a gigabyte of weights costs a few kilobytes to describe and
 * nothing at all until the reader presses run.
 *
 * A bare `.onnx` from somewhere else carries no such block. Its graph declares
 * tensor shapes, so the geometry can be guessed — but not what the channels
 * *are*, nor what space they are in, and a lane labelled `track 3` in units
 * nobody chose is a picture that cannot be read. So such a file is refused by
 * name, saying which block is missing and that `gcp-export` writes it, rather
 * than drawn under invented labels.
 */
/** The id of {@link PREDICT_CUSTOM_TASK}, read by the runner as well (§34.21). */
export const CUSTOM_TASK_ID = 'predict-custom'

export const PREDICT_CUSTOM_TASK: AnalysisTask = {
  id: CUSTOM_TASK_ID,
  title: 'Custom weights',
  blurb: 'Predict with your own .onnx — dropped here, or at an address — rather than a published one.',
  keywords: ['predict', 'model', 'neural', 'deep learning', 'onnx', 'custom', 'weights', 'own'],
  group: 'predict',
  venue: 'predict',
  dev: 'predict',
  version: 1,
  availability,
  params: [
    {
      kind: 'file',
      key: 'weights',
      label: 'weights',
      accept: ['.onnx'],
      prompt: 'Drop an .onnx here, or click to choose',
      placeholder: 'https://example.org/model.onnx',
      hint:
        'Any ONNX: one of this repository’s recipes writes its own description into the file, and ' +
        'anything else is read for the shapes its graph declares.',
    },
    ...PARAMS.filter((param) => param.key !== 'catalogue' && param.key !== 'checkpoint'),
    // **What a graph cannot say, asked for — and every one of it optional**
    // (§34.22). A file that carries its own description ignores all of these.
    // A bare one is read for its tensor shapes, which give the window, the
    // layout, the number of values and the number of tracks; what is left is
    // what no shape implies, and each of these says what it will be if left
    // alone.
    {
      kind: 'number',
      key: 'bin',
      label: 'bases a value covers',
      section: 'If the file does not say',
      hint: 'The one number a graph cannot imply — a thousand values over two thousand bases is a thousand bases for one model and a thousand bins for another — and empty means one base.',
      default: 0,
      min: 0,
      max: 1_000_000,
      integer: true,
    },
    {
      kind: 'text',
      key: 'tracknames',
      label: 'track names',
      section: 'If the file does not say',
      hint: 'Comma-separated, in output order, and empty numbers them — a lane has to be called something.',
    },
    {
      kind: 'choice',
      key: 'space',
      label: 'values are',
      section: 'If the file does not say',
      default: 'cpm',
      options: [
        { value: 'cpm', label: 'coverage (CPM)', hint: 'What most published models answer in.' },
        { value: 'arcsinh', label: 'arcsinh of coverage', hint: 'The scale a model trained on arcsinh computes in.' },
        { value: 'log-over-expected', label: 'log fold over expected', hint: 'A contact map’s space (§34.14).' },
      ],
      hint: 'Nothing in a graph says what its numbers mean; this does.',
    },
    {
      kind: 'text',
      key: 'modelname',
      label: 'call it',
      section: 'If the file does not say',
      hint: 'What the Predicted card calls this model, which is “Custom weights” where this is empty.',
    },
  ],
  // Either shape: what the file says it is decides, and this is the one task
  // that cannot know before it is given one.
  outputs: ['profile', 'matrix'],
  estimate,
}
