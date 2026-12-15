/**
 * Choosing the grid a `.pairs` file is binned onto.
 *
 * ## Why this dialog exists at all
 *
 * It is the only one of its kind in the application, and that is a fact about
 * the format rather than about the design. Every other container *states* its
 * resolutions: a cooler has one, an `.mcool` and an `.mmetacool` list theirs, a
 * `.hic` carries a ladder. A `.pairs` is a list of contacts and has none — the
 * grid is a choice, and there is no map to show until somebody makes it.
 *
 * So the shape is: refuse the open, ask, open again. That is the same two-step
 * an `.mcool` addressed at its root already takes (§9) — the difference is
 * only that a collection's answer is in the file and this one is not.
 *
 * ## What the dialog is responsible for
 *
 * Making the choice a *decision* rather than a guess. Three things do that:
 *
 * - the **suggested base** is computed from the file's own numbers, so the box
 *   opens on a defensible value (`pairs/import.ts`);
 * - the **cost** of the current choice is shown and updates as it is typed —
 *   bin count, an upper bound on stored pixels, and what that would occupy.
 *   The bound is honest: `nnz` cannot be known without binning, and what *is*
 *   knowable is that it is at most the record count and at most the cells in
 *   the upper triangle;
 * - the **ladder** is previewed as the actual bin sizes, because "5 rungs" is
 *   not a thing anybody has an intuition about and `1, 2, 5, 10, 20 kb` is.
 *
 * ## The sample switch
 *
 * Off by default: a `.pairs` is binned whole unless the reader asks otherwise.
 * Ticked, the import keeps a random share of the records — the ones `pairtools
 * sample FRACTION --seed SEED` keeps (`pairs/sample.ts`) — and reads nothing
 * else, so every rung, the Pairs statistics and the `.mcool` are of those
 * records (§3.7). Asked here rather than of the map afterwards because it is a
 * question about records, and the records are gone once the pass is over: the
 * map can still be drawn to a total (§6.5), but that is a draw of the binned
 * contacts at one grid, not a sample of the library. One box takes the share
 * as a percentage (`10%`, handed on as the fraction its decimal says, so the
 * command line the console writes keeps the same records) or about a number of
 * records (`2M`, `1,000,000`), which is the share that number is of the file's
 * records: worked out here where the index counted them, and by the import,
 * which counts them first, where it did not. The cost line and the warning
 * price the records the sample is expected to keep, since that is what will be
 * binned.
 *
 * ## The download switch
 *
 * On by default, and the reason is that the import is the expensive step: the
 * file has been read, the ladder is in memory, and writing it out is seconds
 * against minutes. A reader who has just waited for a big import and *then*
 * discovers the `.mcool` was an extra button is a reader who waits twice. It is
 * still a switch, because a reader looking at somebody else's file may not want
 * a copy of it in their downloads folder.
 */

import { el, fmt } from './dom'
import { Modal } from './Modal'
import { formatBp, roundToSeries } from '../pairs/import'
import { ladderSizes, MAX_LADDER_RUNGS } from '../pairs/ladder'
import {
  DEFAULT_SAMPLE_SEED,
  pairtoolsSampleCommand,
  parseSample,
  percentText,
  resolveSample,
  type PairsSample,
  type SampleRequest,
} from '../pairs/sample'
import type { PairsBinning, PairsProbeResult } from '../worker/protocol'

/** The share a ticked sample opens on. */
const DEFAULT_SAMPLE_SHARE = '10%'

/**
 * A sample as the boxes hold it: what was asked, and the draw it is — `null`
 * where it keeps every record, `whole` where that is because about a number of
 * records was asked of a file holding no more — or, `counted` false, a number
 * of records the index did not count, which the import counts first.
 */
interface Asked {
  request: SampleRequest
  drawn: PairsSample | null
  whole: boolean
  counted: boolean
}

/** Bytes a stored pixel occupies in the imported table. */
const BYTES_PER_PIXEL = 12

export interface PairsDialogProps {
  probe: PairsProbeResult
  fileLabel: string
  /** Chosen and confirmed. The dialog has already closed. */
  onConfirm(binning: PairsBinning): void
  /** Dismissed without choosing, so the open is abandoned. */
  onCancel(): void
}

export function openPairsDialog(props: PairsDialogProps): Modal {
  let confirmed = false
  const modal = new Modal({
    title: `Bin ${props.fileLabel}`,
    // The file's name is in the heading and nowhere else in this dialog, so the
    // heading is the one place it must be spelled the way the file spells it.
    titleIsName: true,
    body: (close) =>
      dialogBody(props, (binning) => {
        confirmed = true
        close()
        props.onConfirm(binning)
      }),
    onClose: () => {
      // Dismissal is a real answer — there is no map behind this dialog, so
      // closing it has to unwind the open rather than reveal something.
      if (!confirmed) props.onCancel()
    },
  })
  return modal
}

function dialogBody(props: PairsDialogProps, done: (binning: PairsBinning) => void): HTMLElement {
  const { probe } = props

  const baseInput = el('input', {
    class: 'pairs-base',
    type: 'number',
    value: String(probe.suggestedBase),
    attrs: { min: '1', step: '1', 'aria-label': 'Base resolution in base pairs' },
  })
  const rungsInput = el('input', {
    class: 'pairs-rungs',
    type: 'number',
    value: String(Math.min(5, MAX_LADDER_RUNGS)),
    attrs: { min: '1', max: String(MAX_LADDER_RUNGS), step: '1', 'aria-label': 'Ladder rungs' },
  })
  const downloadInput = el('input', { type: 'checkbox', attrs: { checked: '' } })
  // The sample: off, and its two boxes waiting with the values a tick takes.
  const sampleToggle = el('input', {
    type: 'checkbox',
    class: 'pairs-sample-toggle',
    attrs: { 'aria-label': 'Bin a random share of the records' },
  })
  // Text, not a number box: `10%` and `2M` are both answers to it.
  const shareInput = el('input', {
    class: 'pairs-sample-share',
    type: 'text',
    value: DEFAULT_SAMPLE_SHARE,
    placeholder: '10% or 2M',
    attrs: {
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-label': 'Share of the records to keep, or about how many of them',
    },
  })
  const seedInput = el('input', {
    class: 'pairs-sample-seed',
    type: 'number',
    value: String(DEFAULT_SAMPLE_SEED),
    attrs: { min: '0', step: '1', 'aria-label': 'Seed of the draw' },
  })

  const ladderNote = el('p', { class: 'hint pairs-ladder' })
  const sampleNote = el('p', { class: 'hint pairs-sample-note' })
  const costNote = el('p', { class: 'hint pairs-cost' })
  const warning = el('p', { class: 'hint pairs-warning' })

  const start = el('button', { class: 'btn btn-primary', text: 'build the map' })

  const currentBase = (): number => {
    const typed = Number(baseInput.value)
    return Number.isFinite(typed) && typed >= 1 ? Math.floor(typed) : probe.suggestedBase
  }
  const currentRungs = (): number => {
    const typed = Number(rungsInput.value)
    if (!Number.isFinite(typed)) return 1
    return Math.max(1, Math.min(MAX_LADDER_RUNGS, Math.floor(typed)))
  }
  /**
   * The sample as typed: `null` while unticked; a sentence where a box holds no
   * share, no number and no seed, and the build waits on it.
   */
  const currentSample = (): Asked | null | { refused: string } => {
    if (!sampleToggle.checked) return null
    const asked = parseSample(shareInput.value)
    if (asked === null) return { refused: 'Type the share of the records to keep, 10%, or about how many, 2M.' }
    if ('refused' in asked) return asked
    const seed = Number(seedInput.value)
    if (seedInput.value.trim() === '' || !Number.isSafeInteger(seed) || seed < 0) {
      return { refused: 'The seed is a whole number, 0 or more.' }
    }
    const request: SampleRequest = { ...asked, seed }
    // A share is a draw as typed, and so is a number of records the index
    // counted; one it did not is sent as asked, to be counted first.
    if ('records' in asked && probe.records === null) return { request, drawn: null, whole: false, counted: false }
    const { sample, whole } = resolveSample(request, probe.records)
    return { request, drawn: sample, whole, counted: true }
  }

  const refresh = (): void => {
    const base = currentBase()
    const sizes = ladderSizes(base, currentRungs())
    ladderNote.textContent = `Ladder: ${sizes.map(formatBp).join(', ')}.`

    const sample = currentSample()
    const refused = sample !== null && 'refused' in sample
    const asked = sample === null || 'refused' in sample ? null : sample
    shareInput.disabled = !sampleToggle.checked
    seedInput.disabled = !sampleToggle.checked
    sampleNote.classList.toggle('is-refused', refused)
    if (asked?.drawn != null) {
      sampleNote.replaceChildren(...sampleSentence(asked.drawn, probe.records))
    } else {
      sampleNote.textContent = refused
        ? sample.refused
        : asked === null
          ? ''
          : asked.whole
            ? `This file holds ${(probe.records ?? 0).toLocaleString()} records, no more than the ` +
              `${(asked.request.records ?? 0).toLocaleString()} asked: every one is kept, and the file is binned whole.`
            : asked.counted
              ? 'At 100% every record is kept, and the file is binned whole.'
              : `With no .px2 index the records are counted first, in a read of their own, and about ` +
                `${(asked.request.records ?? 0).toLocaleString()} of them are kept as pairtools sample keeps them.`
    }
    sampleNote.style.display = sampleNote.textContent === '' ? 'none' : ''

    const nBins = binCount(probe, base)
    // What will be binned: the file's records, or what a sample is expected to
    // keep of them — an expectation, since a sample keeps each record on its
    // own draw, and said as one; about the number asked where the file's own
    // count is not known yet.
    const sampled = asked !== null && (asked.drawn !== null || !asked.counted)
    const records =
      asked?.drawn != null
        ? probe.records === null
          ? null
          : Math.round(probe.records * asked.drawn.fraction)
        : asked !== null && !asked.counted
          ? (asked.request.records ?? null)
          : probe.records
    const about = sampled ? 'about ' : ''
    const cells = (nBins * (nBins + 1)) / 2
    const maxPixels = Math.min(records ?? cells, cells)
    costNote.textContent =
      `${nBins.toLocaleString()} bins at ${formatBp(base)}` +
      `${records === null ? '' : `, over ${about}${records.toLocaleString()} ${sampled ? 'sampled ' : ''}records`}` +
      ` — at most ${records !== null && maxPixels === records ? about : ''}${maxPixels.toLocaleString()} stored pixels ` +
      `(${fmt.bytes(maxPixels * BYTES_PER_PIXEL)}).`

    // The one thing worth warning about before a long read: a grid so fine
    // that most pixels hold a single contact is a scatter plot of the file
    // rather than a contact map, and it is also the way to run out of memory.
    // Of the records a sample keeps, where one is drawn: a tenth of a library
    // reaches that point at a coarser grid than the whole of it.
    const singleton = records !== null && records > 0 && cells > records * 4
    warning.textContent = singleton
      ? 'At this resolution most bins would hold at most one contact. A coarser base gives a map rather than a scatter of the reads.'
      : ''
    warning.style.display = singleton ? '' : 'none'
    start.disabled = base < 1 || refused
  }

  baseInput.addEventListener('input', refresh)
  rungsInput.addEventListener('input', refresh)
  sampleToggle.addEventListener('change', refresh)
  shareInput.addEventListener('input', refresh)
  seedInput.addEventListener('input', refresh)
  // Typing a bin size and pressing Enter is the whole interaction; making that
  // work is the difference between a dialog and a form.
  for (const input of [baseInput, rungsInput, shareInput, seedInput]) {
    input.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === 'Enter') {
        event.preventDefault()
        submit()
      }
    })
  }
  // Snap to the 1-2-5 series when the box loses focus: a reader who types
  // `1500` meant a round number, and the ladder above is built on round ones.
  baseInput.addEventListener('blur', () => {
    const snapped = roundToSeries(currentBase())
    if (snapped !== currentBase()) baseInput.value = String(snapped)
    refresh()
  })

  function submit(): void {
    const sample = currentSample()
    // A share or a seed that is not one waits for the reader, as the button
    // does: Enter must not build a map the line under the boxes refuses.
    if (sample !== null && 'refused' in sample) return
    // The draw where it is known — the share, with the number it came from —
    // and the number asked where the import has to count the records first.
    const handed = sample === null ? null : (sample.drawn ?? (sample.counted ? null : sample.request))
    done({
      base: currentBase(),
      rungs: currentRungs(),
      oneBased: true,
      download: downloadInput.checked,
      ...(handed === null ? {} : { sample: handed }),
    })
  }
  start.addEventListener('click', submit)

  refresh()

  return el(
    'div',
    { class: 'modal-body pairs-body' },
    el('p', {
      class: 'hint',
      text:
        'A .pairs file lists individual contacts and has no resolution of its own, so a grid ' +
        'has to be chosen. The file is read once; every rung of the ladder is built from that ' +
        'one pass and served from memory afterwards.',
    }),
    summaryLine(probe),
    el(
      'div',
      { class: 'pairs-fields' },
      el(
        'label',
        { class: 'field field-block' },
        el('span', { class: 'field-label', text: 'Base resolution (bp)' }),
        baseInput,
      ),
      el(
        'label',
        { class: 'field field-block' },
        el('span', { class: 'field-label', text: 'Ladder rungs' }),
        rungsInput,
      ),
    ),
    ladderNote,
    el(
      'div',
      { class: 'pairs-sample' },
      el(
        'label',
        { class: 'checkbox pairs-sample-label' },
        sampleToggle,
        el('span', { text: 'Bin a random' }),
      ),
      shareInput,
      el('span', { class: 'pairs-sample-unit', text: 'of the records, seed' }),
      seedInput,
    ),
    sampleNote,
    costNote,
    warning,
    el(
      'label',
      { class: 'checkbox pairs-download' },
      downloadInput,
      el('span', { text: 'Download the .mcool when it is ready' }),
    ),
    el('div', { class: 'pairs-actions' }, start),
  )
}

/**
 * What a sample keeps, under its boxes, in one sentence (§26.4): the command
 * that keeps the same records — as code, which a reader copies into a terminal
 * as it stands, where a hint carries no backticks — how many it is expected to
 * keep, of the index's count where there is one, and that everything the import
 * makes is of them.
 */
function sampleSentence(sample: PairsSample, records: number | null): Array<string | HTMLElement> {
  const expected =
    records === null
      ? `about ${percentText(sample.fraction)} of them`
      : `about ${Math.round(records * sample.fraction).toLocaleString()} of the ${records.toLocaleString()}`
  return [
    'The records ',
    el('code', { text: pairtoolsSampleCommand(sample) }),
    ` keeps — ${expected} — make every rung, the Pairs statistics and the .mcool.`,
  ]
}

/** One line about the file, so the numbers below have something to refer to. */
function summaryLine(probe: PairsProbeResult): HTMLElement {
  const parts = [
    `${probe.contigs.length.toLocaleString()} ${probe.contigs.length === 1 ? 'sequence' : 'sequences'}`,
    `${formatBp(probe.genomeLength)} total`,
  ]
  if (probe.assembly !== null) parts.push(probe.assembly)
  parts.push(
    probe.indexed
      ? `indexed — ${(probe.records ?? 0).toLocaleString()} records`
      : 'no .px2 index, so the whole file is read',
  )
  return el('p', { class: 'hint pairs-summary', text: `${parts.join(' · ')}.` })
}

/** Bins the declared contigs occupy at `binSize`. */
function binCount(probe: PairsProbeResult, binSize: number): number {
  let total = 0
  for (const contig of probe.contigs) total += Math.ceil(contig.length / binSize)
  return total
}
