// @vitest-environment jsdom
/**
 * A reference's letters edited in the 1D browser — from the moment they are
 * selected or a caret is put in them — and ⌘F's find, through the view itself
 * (§8.8).
 *
 * jsdom draws nothing, so what is asked of the view is what it *does*: the
 * steps a key makes on the edit, the keys it keeps from the app's shortcuts
 * while editing and gives back after, the axis the edit leaves it on, and the
 * find's request to the worker and the hit it selects from the answer. The
 * worker is a stand-in that records what it is asked and answers a find.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { AnnotationClient } from '@/annotations/worker/client'
import type { AnnotationRequest, FindResult } from '@/annotations/worker/protocol'
import { AnnotationStore } from '@/annotations/store'
import { FeatureBuilder } from '@/annotations/featureset'
import { GroupSettings } from '@/annotations/groups'
import { assemblyOf, type Assembly } from '@/genome/assembly'
import { SequenceSelection } from '@/genome/selection'
import type { LocusAxis } from '@/render/locus'
import { SequenceEditStore } from '@/state/sequenceEdit'
import { BrowserView } from '@/ui/BrowserView'
import { caretAt } from '@/ui/sequenceEditing'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
const built: BrowserView[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  window.sessionStorage.clear()
})

afterEach(() => {
  for (const view of built.splice(0, built.length)) view.destroy()
  teardown()
  window.sessionStorage.clear()
})

const ASSEMBLY: Assembly = assemblyOf({
  uri: 'ref.fa',
  name: 'ref.fa',
  contigs: [
    { name: 'I', length: 1_000 },
    { name: 'II', length: 500 },
  ],
  origin: 'fasta',
})

interface Mounted {
  view: BrowserView
  store: AnnotationStore
  edits: SequenceEditStore
  reference: string
  asked: AnnotationRequest[]
  answer(id: number, payload: unknown): void
  canvas: HTMLCanvasElement
}

/**
 * A browser over a two-sequence reference, its FASTA a row, a worker that
 * records what it is asked — and, `editable: false`, no edit to make, as in a
 * session with a map open or a cell of the deck.
 */
function mount({ editable = true }: { editable?: boolean } = {}): Mounted {
  const key = `edit-${Math.random()}`
  const store = new AnnotationStore(key, { persist: false })
  const row = store.begin({ card: 'linear', kind: 'sequence', source: { kind: 'local', name: 'ref.fa' } as never, label: 'reference' })
  store.update(row.id, { status: 'ready' })
  const asked: AnnotationRequest[] = []
  let worker: { onmessage: ((event: { data: unknown }) => void) | null } | null = null
  const client = new AnnotationClient(() => {
    const fake = {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      onerror: null,
      postMessage: (message: AnnotationRequest) => asked.push(message),
      terminate: () => {},
    }
    worker = fake
    return fake as unknown as Worker
  })
  const edits = new SequenceEditStore(key, () => ASSEMBLY.contigs, () => 1, (id) => store.byId(id)?.kind === 'sequence')
  const view = new BrowserView({
    assembly: ASSEMBLY,
    store,
    client,
    sequenceEdit: editable ? edits : null,
    selection: new SequenceSelection(),
    groups: new GroupSettings(key),
    onLocusChange: () => {},
  })
  built.push(view)
  document.body.appendChild(view.el)
  const canvas = view.el.querySelector('canvas.browser-canvas') as HTMLCanvasElement
  return {
    view,
    store,
    edits,
    reference: row.id,
    asked,
    answer: (id, payload) => worker?.onmessage?.({ data: { type: 'result', id, payload } }),
    canvas,
  }
}

/**
 * One frame of the view, a thousand pixels wide, over a window where a base
 * has pixels to itself — so the reference's lane draws its letters, which is
 * where they are edited. jsdom lays nothing out and draws nothing, so the width
 * is given and the frame asked for by hand.
 */
function frame(view: BrowserView, locus = 'I:1-200'): void {
  const stage = view.el.querySelector('.browser-stage') as HTMLElement
  Object.defineProperty(stage, 'clientWidth', { configurable: true, value: 1_000 })
  view.showLocus(locus)
  ;(view as unknown as { draw(): void }).draw()
}

/** A key pressed on the tracks: whether the app would still see it as its own. */
function press(canvas: HTMLCanvasElement, key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  canvas.dispatchEvent(event)
  return !event.defaultPrevented
}

const axisOf = (view: BrowserView): LocusAxis => (view as unknown as { axis: LocusAxis }).axis

interface Strip {
  acrossFrom: number
  thickness: number
}

/** The middle of a reference's row of letters, in the canvas's pixels, as the last frame laid it out. */
function lettersY(view: BrowserView, entry: string): number {
  const lanes = (view as unknown as { lanes: Array<{ entry: { id: string }; frame: Strip; translation: { sequence: Strip } | null }> }).lanes
  const lane = lanes.find((each) => each.entry.id === entry)
  if (lane === undefined) throw new Error('no lane for the reference')
  const strip = lane.translation?.sequence ?? lane.frame
  return strip.acrossFrom + strip.thickness / 2
}

/**
 * A press on the canvas at `from`, moved to `to` and let go there — a click
 * where they are one. jsdom has no pointer capture, and puts the canvas at the
 * page's corner, so a client coordinate is a canvas one.
 */
function gesture(canvas: HTMLCanvasElement, y: number, from: number, to = from): void {
  canvas.setPointerCapture = () => {}
  canvas.releasePointerCapture = () => {}
  canvas.hasPointerCapture = () => false
  const at = (type: string, x: number): MouseEvent =>
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })
  canvas.dispatchEvent(at('pointerdown', from))
  if (to !== from) canvas.dispatchEvent(at('pointermove', to))
  canvas.dispatchEvent(at('pointerup', to))
}

type Held = { entry: string; stretch: { contig: string; start: number; end: number } } | null
const heldOf = (view: BrowserView): Held => (view as unknown as { residueSelection: Held }).residueSelection

/** The note the app last put up, if any. */
const toastText = (): string => Array.from(document.querySelectorAll('.toast')).map((node) => node.textContent ?? '').join(' ')

describe('editing the letters', () => {
  it('types a base in at the caret, and a second after it', () => {
    const { view, edits, reference, canvas } = mount()
    frame(view)
    view.startEditing({ entry: reference, spot: caretAt('I', 10) })
    expect(view.isEditing).toBe(true)
    expect(press(canvas, 'g')).toBe(false)
    expect(press(canvas, 'A')).toBe(false)
    expect(edits.edit()?.history.map((entry) => entry.step)).toEqual([
      { op: 'replace', contig: 'I', start: 10, end: 10, bases: 'G' },
      { op: 'replace', contig: 'I', start: 11, end: 11, bases: 'A' },
    ])
    // The axis is the edited sequence: two bases longer.
    expect(axisOf(view).unitEnd).toBe(1_502)
  })

  it('replaces a selection, deletes with ⌫, and moves with the arrows', () => {
    const { view, edits, reference, canvas } = mount()
    frame(view, 'II:1-200')
    view.startEditing({ entry: reference, spot: { contig: 'II', anchor: 100, head: 104 } })
    press(canvas, 'T')
    // The caret after the T: ⌫ takes it back out, → moves on, ⌫ takes the base before.
    press(canvas, 'Backspace')
    press(canvas, 'ArrowRight')
    press(canvas, 'Backspace')
    expect(edits.edit()?.history.map((entry) => entry.step)).toEqual([
      { op: 'replace', contig: 'II', start: 100, end: 104, bases: 'T' },
      { op: 'replace', contig: 'II', start: 100, end: 101, bases: '' },
      { op: 'replace', contig: 'II', start: 100, end: 101, bases: '' },
    ])
    expect(edits.reference()?.lengthOf('II')).toBe(495)
  })

  it('keeps every letter from the app while editing, and gives them back once stopped', () => {
    const { view, edits, reference, canvas } = mount()
    frame(view)
    view.startEditing({ entry: reference, spot: caretAt('I', 0) })
    // `x` is the crosshair's key and no base: swallowed, and nothing made.
    expect(press(canvas, 'x')).toBe(false)
    expect(edits.applied()).toBe(0)
    expect(press(canvas, 'Escape')).toBe(false)
    expect(view.isEditing).toBe(false)
    // Stopped: `a` is the marks' key again, and makes no base.
    expect(press(canvas, 'a')).toBe(true)
    expect(edits.applied()).toBe(0)
  })

  it('stops where the letters are no longer drawn, and lets the key through', () => {
    const { view, edits, reference, canvas } = mount()
    frame(view)
    view.startEditing({ entry: reference, spot: caretAt('I', 0) })
    // The whole genome: half a pixel a base, and no letters.
    frame(view, '*')
    expect(press(canvas, 'a')).toBe(true)
    expect(view.isEditing).toBe(false)
    expect(edits.applied()).toBe(0)
  })

  it('undoes and redoes with the system’s chords while editing', () => {
    const { view, edits, reference, canvas } = mount()
    frame(view)
    view.startEditing({ entry: reference, spot: caretAt('I', 5) })
    press(canvas, 'C')
    press(canvas, 'z', { ctrlKey: true })
    expect(edits.applied()).toBe(0)
    expect(axisOf(view).unitEnd).toBe(1_500)
    press(canvas, 'z', { ctrlKey: true, shiftKey: true })
    expect(edits.applied()).toBe(1)
  })

  it('hands the worker nothing itself: the session does, and the view asks for letters in the edited coordinates', () => {
    const { view, reference, canvas, asked } = mount()
    frame(view)
    view.startEditing({ entry: reference, spot: caretAt('I', 0) })
    press(canvas, 'N')
    expect(asked.some((message) => message.kind === 'edit')).toBe(false)
  })
})

describe('selecting the letters is editing them', () => {
  it('a drag across them selects a stretch, and a base typed replaces it rather than run its shortcut', () => {
    const { view, edits, reference, canvas } = mount()
    frame(view)
    gesture(canvas, lettersY(view, reference), 400, 600)
    expect(view.isEditing).toBe(true)
    const held = heldOf(view)
    expect(held?.entry).toBe(reference)
    expect((held?.stretch.end ?? 0) - (held?.stretch.start ?? 0)).toBeGreaterThan(10)
    // `c` is the contigs' key elsewhere: here a C, over the stretch.
    expect(press(canvas, 'c')).toBe(false)
    expect(edits.edit()?.history.map((entry) => entry.step)).toEqual([
      expect.objectContaining({ op: 'replace', contig: 'I', start: held?.stretch.start, end: held?.stretch.end, bases: 'C' }),
    ])
  })

  it('a click between two of them puts the caret there, and a base goes in at it', () => {
    const { view, edits, reference, canvas } = mount()
    frame(view)
    gesture(canvas, lettersY(view, reference), 500)
    expect(view.isEditing).toBe(true)
    const held = heldOf(view)
    expect(held?.stretch.start).toBe(held?.stretch.end)
    // `g` and `t` are the genomes' and the theme's keys elsewhere.
    expect(press(canvas, 'g')).toBe(false)
    expect(press(canvas, 't')).toBe(false)
    const at = held?.stretch.start ?? -1
    expect(edits.edit()?.history.map((entry) => entry.step)).toEqual([
      { op: 'replace', contig: 'I', start: at, end: at, bases: 'G' },
      { op: 'replace', contig: 'I', start: at + 1, end: at + 1, bases: 'T' },
    ])
  })

  it('Esc stops: the stretch stays selected, the keys are the app’s again, and Enter edits it again', () => {
    const { view, edits, reference, canvas } = mount()
    frame(view)
    gesture(canvas, lettersY(view, reference), 400, 600)
    expect(press(canvas, 'Escape')).toBe(false)
    expect(view.isEditing).toBe(false)
    expect(heldOf(view)).not.toBeNull()
    // `a` is the marks' key again, and makes no base.
    expect(press(canvas, 'a')).toBe(true)
    expect(edits.applied()).toBe(0)
    expect(press(canvas, 'Enter')).toBe(false)
    expect(view.isEditing).toBe(true)
    // A second Esc stops, a third puts the selection away.
    press(canvas, 'Escape')
    press(canvas, 'Escape')
    expect(heldOf(view)).toBeNull()
  })

  it('a key that is no base types nothing, and says how to have the keys back', () => {
    const { view, edits, reference, canvas } = mount()
    frame(view)
    gesture(canvas, lettersY(view, reference), 500)
    // `e` is the expected-contacts key elsewhere, and no base.
    expect(press(canvas, 'e')).toBe(false)
    // `w`, the whole genome's key, is IUPAC's W: pasted, never typed — a
    // reader pressing it out of habit meant the command.
    expect(press(canvas, 'w')).toBe(false)
    expect(edits.applied()).toBe(0)
    expect(view.isEditing).toBe(true)
    expect(toastText()).toContain('Esc stops editing')
  })

  it('where the letters may not be edited, a drag only selects, and a base key says why rather than act', () => {
    const { view, edits, reference, canvas } = mount({ editable: false })
    frame(view)
    gesture(canvas, lettersY(view, reference), 400, 600)
    expect(view.isEditing).toBe(false)
    expect(heldOf(view)).not.toBeNull()
    expect(press(canvas, 'g')).toBe(false)
    expect(toastText()).toContain('with no map open')
    expect(edits.applied()).toBe(0)
    // A key that is no base is the app's, as ever; Esc puts the selection away, and `g` is the app's again.
    expect(press(canvas, 'e')).toBe(true)
    press(canvas, 'Escape')
    expect(heldOf(view)).toBeNull()
    expect(press(canvas, 'g')).toBe(true)
  })
})

describe('saving the edited sequence', () => {
  it('never writes over the file the sequence was opened from', async () => {
    const { view, edits, reference, canvas } = mount()
    frame(view)
    view.startEditing({ entry: reference, spot: caretAt('I', 0) })
    press(canvas, 'A')
    expect(edits.applied()).toBe(1)
    let opened = false
    const picker = async (): Promise<unknown> => ({
      name: 'REF.fa',
      createWritable: async () => {
        opened = true
        throw new Error('written')
      },
    })
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: picker })
    try {
      await view.saveEditedFasta()
    } finally {
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
    }
    expect(opened).toBe(false)
    expect(toastText()).toContain('REF.fa is the file the sequence was opened from')
  })
})

describe('saving the list of edits', () => {
  /** The reference's own bases: ACGT over and over, so file position `i` reads `ACGT[i % 4]`. */
  const fileBase = (i: number): string => 'ACGT'[i % 4]

  it('writes a VCF against the file, reading its bases as the file has them', async () => {
    const { view, reference, canvas, asked, answer } = mount()
    frame(view)
    view.startEditing({ entry: reference, spot: caretAt('I', 10) })
    press(canvas, 'G')
    let written = ''
    const picker = async (): Promise<unknown> => ({
      name: 'reference.edits.vcf',
      createWritable: async () => ({
        write: async (blob: Blob) => {
          written = await blob.text()
        },
        close: async () => {},
      }),
    })
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: picker })
    try {
      const saving = view.saveEditsVcf()
      // The stand-in worker answers every read of the file's own bases as it is asked.
      let settled = false
      void saving.then(() => {
        settled = true
      })
      const answered = new Set<number>()
      for (let turn = 0; turn < 200 && !settled; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        for (const message of asked) {
          // The file's own bases, which the list is written against — not the
          // edited letters the lane itself asks for, which are left unanswered.
          if (message.kind !== 'bases' || message.original !== true || answered.has(message.id)) continue
          answered.add(message.id)
          const region = message.regions[0]
          const bases = Uint8Array.from({ length: region.end - region.start }, (_, i) => fileBase(region.start + i).charCodeAt(0))
          answer(message.id, { regions: [{ contig: region.contig, start: region.start, end: region.end, bases }] })
        }
      }
      await saving
      expect(answered.size).toBeGreaterThan(0)
    } finally {
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
    }
    const lines = written.split('\n')
    expect(lines[0]).toBe('##fileformat=VCFv4.2')
    expect(lines).toContain('##reference=ref.fa')
    expect(lines).toContain('##contig=<ID=I,length=1000>')
    // A G after the file's tenth base, a C: padded with it.
    expect(lines).toContain('I\t10\t.\tC\tCG\t.\t.\tEDIT=insertion;EPOS=10')
    expect(toastText()).toContain('1 change on 1 sequence')
  })
})

describe('⌘F', () => {
  it('opens a find row under the reference, searches as typed, and selects the hit it goes to', async () => {
    const { view, store, reference, asked, answer } = mount()
    view.openFind()
    const rows = store.entries.map((entry) => entry.label)
    expect(rows).toEqual(['reference', 'find'])
    expect(view.findOpen).toBe(true)
    const input = view.el.querySelector('input.find-input') as HTMLInputElement
    input.value = 'gat tac'
    input.dispatchEvent(new Event('input'))
    // Enter goes as soon as the typing is searched.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    const find = asked.find((message) => message.kind === 'find') as Extract<AnnotationRequest, { kind: 'find' }> | undefined
    expect(find).toMatchObject({ entry: reference, query: 'gat tac', bothStrands: true, contigs: ['I', 'II'] })
    const build = new FeatureBuilder()
    build.add('I', 400, 406, { strand: 1, name: 'GATTAC +' })
    build.add('II', 20, 26, { strand: -1, name: 'GATTAC −' })
    const result: FindResult = { query: 'GATTAC', hits: build.finish(), total: 2, truncated: false, searched: ['I', 'II'] }
    answer(find?.id ?? -1, result)
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The first hit at or after the view's left edge, selected on the reference.
    const held = (view as unknown as { residueSelection: { entry: string; stretch: { contig: string; start: number; end: number } } | null })
      .residueSelection
    expect(held?.entry).toBe(reference)
    expect(held?.stretch).toMatchObject({ contig: 'I', start: 400, end: 406 })
    // …and being edited, as letters selected by hand are.
    expect(view.isEditing).toBe(true)
    expect(view.el.querySelector('.find-count')?.textContent).toBe('1 of 2')
    expect(store.entries.find((entry) => entry.label.startsWith('find'))?.label).toBe('find GATTAC')
    view.findStep(1)
    expect(view.el.querySelector('.find-count')?.textContent).toBe('2 of 2')
  })

  it('puts the caret in the locus box where there is no sequence to find in', () => {
    const { view, store, reference } = mount()
    store.remove(reference)
    view.openFind()
    expect(view.findOpen).toBe(false)
    expect(document.activeElement?.tagName).toBe('INPUT')
  })
})
