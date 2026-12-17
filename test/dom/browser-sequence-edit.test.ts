// @vitest-environment jsdom
/**
 * A reference's letters edited in the 1D browser, and ⌘F's find, through the
 * view itself (§8.8).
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

/** A browser over a two-sequence reference, its FASTA a row, a worker that records what it is asked. */
function mount(): Mounted {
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
    sequenceEdit: edits,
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
