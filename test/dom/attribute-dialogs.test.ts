// @vitest-environment jsdom
/**
 * The two dialogs that write in bulk (§8.24): *name the tracks from
 * attributes…*, also over the maps (§16.10), and *split the names…*. Both are
 * previews first, and nothing is written until the reader says so.
 *
 * Held, for the template, to where it starts — the first two attributes drawn,
 * or held, its text selected so that typing replaces it — and to its preview:
 * a row per track it would name, the ticked ones where any are ticked and
 * every one otherwise, a missing attribute an empty piece taken away with the
 * separator beside it, a track it would leave nameless keeping its name,
 * `{name}` the name it has and `{file}` its file's without its suffix. A chip
 * puts its field where the caret is. *name* — or Enter in the field, kept from
 * the page so the focus handed back does not take the press again — names
 * them, closes, gives the focus back to what had it, and leaves a line whose
 * undo puts every name back. Over the maps it renames them through the deck,
 * and an undo hands a map that had its file's name back to its file.
 *
 * And, for the split, to its switches — the separators most names are written
 * with, and the names or their files — to its columns, each named by the
 * reader with the values it would hold, an identifier's and a constant's
 * starting unticked and naming one ticking it, a name of another number of
 * pieces listed and given nothing; and to *add*, which writes the named
 * columns onto each track over what it held, to the ticked tracks only where
 * some are, with a line to undo, and hands the keyboard back.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AttributeSettings } from '@/annotations/attributeSettings'
import type { AnnotationStore } from '@/annotations/store'
import { openSplitDialog, openTemplateDialog, targetsOf } from '@/ui/AttributeDialogs'
import { el } from '@/ui/dom'
import { all, setUpDom, type DomTeardown } from '../support/dom'
import { closeEverything, described, type Described, type MapSpec, type TrackSpec } from '../support/attributes'

let teardown: DomTeardown

beforeEach(() => {
  teardown = setUpDom()
  sessionStorage.clear()
})

afterEach(() => {
  closeEverything()
  teardown()
  sessionStorage.clear()
})

// -- what both dialogs are made of --------------------------------------------------------------

/** A button that had the focus when the dialog was opened, as a menu's row or the table's head would. */
function opener(): HTMLButtonElement {
  const button = el('button', { type: 'button', text: 'open' })
  document.body.append(button)
  button.focus()
  return button
}

function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.modal-backdrop .attribute-dialog')
}

function within(): HTMLElement {
  const found = panel()
  if (found === null) throw new Error('no dialog is up')
  return found
}

function title(): string | null {
  return panel()?.querySelector('.modal-title')?.textContent ?? null
}

function primary(): HTMLButtonElement {
  return within().querySelector<HTMLButtonElement>('.modal-actions .btn-primary') as HTMLButtonElement
}

function cancel(): HTMLButtonElement {
  return within().querySelector<HTMLButtonElement>('.modal-actions .btn:not(.btn-primary)') as HTMLButtonElement
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function press(target: EventTarget, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

function labels(store: AnnotationStore): string[] {
  return store.entries.map((entry) => entry.label)
}

function lastLine(settings: AttributeSettings): string | null {
  return settings.lastChange?.line ?? null
}

function undoLast(settings: AttributeSettings): void {
  const change = settings.lastChange
  if (change === null) throw new Error('no change to undo')
  settings.noteChange(null)
  change.undo()
}

// -- the template --------------------------------------------------------------------------------

/** Four tracks: two fully described, one without a target, and a gene file that says nothing. */
const TRACKS: TrackSpec[] = [
  { label: 'track 1', file: 'ENCFF001.bigWig', attributes: { target: 'CTCF', biosample: 'K562' } },
  { label: 'track 2', file: 'ENCFF002.bw', attributes: { target: 'RAD21', biosample: 'HepG2' } },
  { label: 'track 3', file: 'ENCFF003.bw', attributes: { biosample: 'K562' } },
  { label: 'track 4', file: 'genes.gtf', kind: 'gtf' },
]

function openTemplate(made: Described, drawn: readonly string[], maps = false): HTMLButtonElement {
  const from = opener()
  openTemplateDialog({ store: made.store, settings: made.settings, drawn, ...(maps ? { maps } : {}) })
  return from
}

function template(): HTMLInputElement {
  return within().querySelector<HTMLInputElement>('input.attribute-template') as HTMLInputElement
}

/** The preview as a reader reads it: `from → to`, and whether the row is one it leaves as it is. */
function preview(): Array<[string, string, boolean]> {
  return all<HTMLLIElement>(within(), '.attribute-preview li').map((row) => [
    row.querySelector('.attribute-preview-from')?.textContent ?? '',
    row.querySelector('.attribute-preview-to')?.textContent ?? '',
    row.classList.contains('is-same'),
  ])
}

function chips(): HTMLButtonElement[] {
  return all<HTMLButtonElement>(within(), '.attribute-chip')
}

function chip(text: string): HTMLButtonElement {
  const found = chips().find((button) => button.textContent === text)
  if (found === undefined) throw new Error(`no chip ${text}`)
  return found
}

/** What the dialog says it will name. */
function scope(): string {
  return within().querySelector('.attribute-dialog-body > p.hint')?.textContent ?? ''
}

describe('naming the tracks from a template', () => {
  it('starts from the first two attributes drawn, its text selected and the caret in it', () => {
    const made = described(TRACKS)
    openTemplate(made, ['target', 'biosample', 'replicate'])
    expect(title()).toBe('Name the tracks from attributes')
    const field = template()
    expect(field.value).toBe('{target} · {biosample}')
    expect(document.activeElement).toBe(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length])
  })

  it('starts from the attributes held where none is drawn, and from the name where none is held', () => {
    openTemplate(described(TRACKS), [])
    expect(template().value).toBe('{target} · {biosample}')
    closeEverything()
    openTemplate(described([{ label: 'genes', file: 'genes.gtf', kind: 'gtf' }]), [])
    expect(template().value).toBe('{name}')
  })

  it('offers the name, the file and every attribute held as fields to put in', () => {
    openTemplate(described(TRACKS), [])
    expect(chips().map((button) => button.textContent)).toEqual(['{name}', '{file}', '{target}', '{biosample}'])
    expect(chip('{file}').title).toMatch(/file.*without its suffix/)
  })

  it('previews the name each track would take beside the one it has', () => {
    const made = described(TRACKS)
    openTemplate(made, ['target', 'biosample'])
    expect(preview()).toEqual([
      ['track 1', 'CTCF · K562', false],
      ['track 2', 'RAD21 · HepG2', false],
      // No target: that piece goes, and the separator beside it with it.
      ['track 3', 'K562', false],
      // Nothing the template asks for: it would be left nameless, so it keeps its name.
      ['track 4', 'track 4', true],
    ])
    expect(primary().textContent).toBe('name 3 tracks')
    expect(primary().disabled).toBe(false)
    // A preview, so far: nothing is named yet.
    expect(labels(made.store)).toEqual(['track 1', 'track 2', 'track 3', 'track 4'])
  })

  it('follows what is typed, the file being its name without its suffix', () => {
    openTemplate(described(TRACKS), ['target', 'biosample'])
    type(template(), '{file}')
    expect(preview().map(([, to]) => to)).toEqual(['ENCFF001', 'ENCFF002', 'ENCFF003', 'genes'])
    type(template(), '{biosample} {name}')
    expect(preview().map(([, to]) => to)).toEqual(['K562 track 1', 'HepG2 track 2', 'K562 track 3', 'track 4'])
  })

  it('greys name while no track would change', () => {
    openTemplate(described(TRACKS), ['target'])
    type(template(), '{name}')
    expect(preview().every(([, , same]) => same)).toBe(true)
    expect(primary().disabled).toBe(true)
    type(template(), '{replicate}')
    expect(primary().disabled).toBe(true)
  })

  it('names the tracks at name, closes, gives the focus back and leaves a line to undo', () => {
    const made = described(TRACKS)
    const from = openTemplate(made, ['target', 'biosample'])
    primary().click()
    expect(labels(made.store)).toEqual(['CTCF · K562', 'RAD21 · HepG2', 'K562', 'track 4'])
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(from)
    expect(lastLine(made.settings)).toBe('named 3 tracks from {target} · {biosample}')
    undoLast(made.settings)
    expect(labels(made.store)).toEqual(['track 1', 'track 2', 'track 3', 'track 4'])
  })

  it('names them at Enter in the field, keeping the press from the page', () => {
    const made = described(TRACKS)
    const from = openTemplate(made, ['target', 'biosample'])
    const clicked = vi.fn()
    from.addEventListener('click', clicked)
    const event = press(template(), 'Enter')
    expect(event.defaultPrevented).toBe(true)
    expect(labels(made.store)).toEqual(['CTCF · K562', 'RAD21 · HepG2', 'K562', 'track 4'])
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(from)
    expect(clicked).not.toHaveBeenCalled()
  })

  it('stays open at Enter while no track would change, naming nothing', () => {
    const made = described(TRACKS)
    openTemplate(made, ['target'])
    type(template(), '{name}')
    press(template(), 'Enter')
    expect(panel()).not.toBeNull()
    expect(labels(made.store)).toEqual(['track 1', 'track 2', 'track 3', 'track 4'])
    expect(lastLine(made.settings)).toBeNull()
  })

  it('names every track when none is ticked, and says so', () => {
    openTemplate(described(TRACKS), ['target'])
    expect(scope()).toMatch(/every track/)
    expect(scope()).toMatch(/A track it would leave nameless keeps its name/)
    expect(preview()).toHaveLength(4)
  })

  it('names the ticked tracks only, where some are ticked, and says so', () => {
    const made = described(TRACKS)
    made.store.tick(['track 1', 'track 3'])
    expect(targetsOf(made.store)).toEqual({ entries: [made.store.byId('track 1'), made.store.byId('track 3')], ticked: true })
    openTemplate(made, ['target', 'biosample'])
    expect(scope()).toMatch(/\b2 ticked tracks\b/)
    expect(preview().map(([from]) => from)).toEqual(['track 1', 'track 3'])
    expect(primary().textContent).toBe('name 2 tracks')
    primary().click()
    expect(labels(made.store)).toEqual(['CTCF · K562', 'track 2', 'K562', 'track 4'])
    expect(lastLine(made.settings)).toBe('named 2 tracks from {target} · {biosample}')
  })

  it('replaces the text selected with a chip’s field, as typing would', () => {
    openTemplate(described(TRACKS), ['target', 'biosample'])
    chip('{file}').click()
    expect(template().value).toBe('{file}')
    expect(preview()[0][1]).toBe('ENCFF001')
    expect(document.activeElement).toBe(template())
  })

  it('puts a chip’s field where the caret stands', () => {
    openTemplate(described(TRACKS), ['target', 'biosample'])
    const field = template()
    // Just after {target}.
    field.setSelectionRange(8, 8)
    chip('{file}').click()
    expect(field.value).toBe('{target}{file} · {biosample}')
    expect(preview()[0][1]).toBe('CTCFENCFF001 · K562')
    expect(document.activeElement).toBe(field)
  })

  it('leaves the caret after the field a chip put in, so that the next goes after it', () => {
    openTemplate(described(TRACKS), ['target', 'biosample'])
    const field = template()
    field.setSelectionRange(8, 8)
    chip('{file}').click()
    expect([field.selectionStart, field.selectionEnd]).toEqual([14, 14])
    chip('{name}').click()
    expect(field.value).toBe('{target}{file}{name} · {biosample}')
  })

  it('names nothing at cancel or Escape', () => {
    const made = described(TRACKS)
    const from = openTemplate(made, ['target', 'biosample'])
    cancel().click()
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(from)
    openTemplate(made, ['target', 'biosample'])
    press(template(), 'Escape')
    expect(panel()).toBeNull()
    expect(labels(made.store)).toEqual(['track 1', 'track 2', 'track 3', 'track 4'])
    expect(lastLine(made.settings)).toBeNull()
  })
})

describe('naming the maps from a template', () => {
  /** Three maps; the second goes by its file's name, the third says nothing of itself. */
  const MAPS: MapSpec[] = [
    { uri: 'https://example.org/data/wt.mcool', label: 'wild type', attributes: { condition: 'WT', stage: '5m' } },
    { uri: 'https://example.org/data/ko.mcool', attributes: { condition: 'KO' } },
    { uri: 'https://example.org/data/input.mcool', label: 'input' },
  ]

  function mapsOf(made: Described): string[] {
    return made.deck.maps.map((map) => map.label)
  }

  it('previews the maps of the session under the template, whatever is ticked, the fields their attributes', () => {
    const made = described([{ label: 'A', attributes: { biosample: 'K562' } }], MAPS)
    made.store.tick(['A'])
    openTemplate(made, ['condition'], true)
    expect(title()).toBe('Name the maps from attributes')
    expect(template().value).toBe('{condition}')
    expect(chips().map((button) => button.textContent)).toEqual(['{name}', '{file}', '{condition}', '{stage}'])
    expect(scope()).toMatch(/every map/)
    type(template(), '{condition} · {stage}')
    expect(preview()).toEqual([
      ['wild type', 'WT · 5m', false],
      ['ko.mcool', 'KO', false],
      ['input', 'input', true],
    ])
    expect(primary().textContent).toBe('name 2 maps')
  })

  it('renames the maps through the deck, and an undo gives a map back its file’s name', () => {
    const made = described([], MAPS)
    openTemplate(made, ['condition'], true)
    type(template(), '{condition} · {stage}')
    primary().click()
    expect(panel()).toBeNull()
    expect(mapsOf(made)).toEqual(['WT · 5m', 'KO', 'input'])
    expect(lastLine(made.settings)).toBe('named 2 maps from {condition} · {stage}')
    made.deck.renames.length = 0
    undoLast(made.settings)
    expect(made.deck.renames).toEqual([
      ['https://example.org/data/wt.mcool', 'wild type'],
      // It went by its file's name: it follows its file again rather than holding a copy of it.
      ['https://example.org/data/ko.mcool', null],
    ])
    expect(mapsOf(made)).toEqual(['wild type', 'ko.mcool', 'input'])
  })

  it('takes a map’s file without its suffix, as the chip says', () => {
    const made = described([], MAPS)
    openTemplate(made, ['condition'], true)
    type(template(), '{file}')
    expect(preview().map(([, to]) => to)).toEqual(['wt', 'ko', 'input'])
  })
})

// -- the split -----------------------------------------------------------------------------------

/**
 * Four names of one scheme — biosample, target, accession, kind — the first
 * track holding an attribute already, the last name a piece short.
 */
const NAMED: TrackSpec[] = [
  { label: 'K562_CTCF_ENCFF001_signal', attributes: { lab: 'Snyder' } },
  { label: 'K562_RAD21_ENCFF002_signal' },
  { label: 'HepG2_CTCF_ENCFF003_signal' },
  { label: 'GM12878_CTCF_signal' },
]

function openSplit(made: Described, onAdded?: () => void): HTMLButtonElement {
  const from = opener()
  openSplitDialog({ store: made.store, settings: made.settings, ...(onAdded === undefined ? {} : { onAdded }) })
  return from
}

function split(): HTMLElement {
  const found = document.querySelector<HTMLElement>('.modal-backdrop .attribute-split')
  if (found === null) throw new Error('the split is not up')
  return found
}

/** The separator switches as the reader sees them: what each cuts at, and whether it is on. */
function separators(): Array<[string, boolean]> {
  const [switches] = all(split(), '.attribute-switches')
  return all(switches, 'label.attribute-switch').map((label) => [
    label.querySelector('code')?.textContent ?? '',
    label.querySelector<HTMLInputElement>('input')?.checked === true,
  ])
}

function flipSeparator(text: string): void {
  const [switches] = all(split(), '.attribute-switches')
  const label = all(switches, 'label.attribute-switch').find((each) => each.querySelector('code')?.textContent === text)
  const box = label?.querySelector<HTMLInputElement>('input')
  if (box === undefined || box === null) throw new Error(`no switch ${text}`)
  box.checked = !box.checked
  box.dispatchEvent(new Event('change', { bubbles: true }))
}

/** The two sources, the names and the file names, and which is chosen. */
function sources(): Array<[string, boolean]> {
  const [, source] = all(split(), '.attribute-switches')
  return all(source, 'label.attribute-switch').map((label) => [
    label.querySelector('span')?.textContent ?? '',
    label.querySelector<HTMLInputElement>('input[type="radio"]')?.checked === true,
  ])
}

function chooseSource(text: string): void {
  const [, source] = all(split(), '.attribute-switches')
  const label = all(source, 'label.attribute-switch').find((each) => each.querySelector('span')?.textContent === text)
  const radio = label?.querySelector<HTMLInputElement>('input[type="radio"]')
  if (radio === undefined || radio === null) throw new Error(`no source ${text}`)
  radio.checked = true
  radio.dispatchEvent(new Event('change', { bubbles: true }))
}

/** The preview's body: each name, then the value of each piece. */
function grid(): string[][] {
  return all<HTMLTableRowElement>(split(), '.attribute-split-table tbody tr').map((row) =>
    [...row.cells].map((cell) => cell.textContent ?? ''),
  )
}

function misfitRows(): string[] {
  return all<HTMLTableRowElement>(split(), '.attribute-split-table tbody tr.is-misfit').map(
    (row) => row.cells[0].textContent ?? '',
  )
}

function boxes(): HTMLInputElement[] {
  return all<HTMLInputElement>(split(), '.attribute-split-head input[type="checkbox"]')
}

function fields(): HTMLInputElement[] {
  return all<HTMLInputElement>(split(), '.attribute-split-head input[type="text"]')
}

function nameColumn(at: number, name: string): void {
  type(fields()[at], name)
}

function flipColumn(at: number): void {
  const box = boxes()[at]
  box.checked = !box.checked
  box.dispatchEvent(new Event('change', { bubbles: true }))
}

function add(): HTMLButtonElement {
  return split().querySelector<HTMLButtonElement>('.modal-actions .btn-primary') as HTMLButtonElement
}

/** The dialog's two lines: what it splits, and the names it gives nothing. */
function hints(): string[] {
  return all(split(), '.attribute-dialog-body > p.hint').map((line) => line.textContent ?? '')
}

function attributesOf(store: AnnotationStore): Array<Record<string, string> | undefined> {
  return store.entries.map((entry) => (entry.attributes === undefined ? undefined : { ...entry.attributes }))
}

describe('splitting the names', () => {
  it('switches on the separators the names are written with, and splits the names rather than the files', () => {
    openSplit(described(NAMED))
    expect(title()).toBe('Split the names')
    expect(separators()).toEqual([
      ['_', true],
      ['-', false],
      ['.', false],
      ['space', false],
    ])
    expect(sources()).toEqual([
      ['the names', true],
      ['the file names', false],
    ])
    expect(hints()[0]).toMatch(/every track/)
    expect(hints()[0]).toMatch(/nothing is written until add/)
  })

  it('previews each piece as a column of the values it would hold, and gives a name of another number of pieces none', () => {
    openSplit(described(NAMED))
    expect(all(split(), '.attribute-split-table thead th')[0].textContent).toBe('name')
    expect(fields().map((field) => field.placeholder)).toEqual(['attribute 1', 'attribute 2', 'attribute 3', 'attribute 4'])
    expect(fields().map((field) => field.getAttribute('aria-label'))).toEqual([
      'Name of piece 1',
      'Name of piece 2',
      'Name of piece 3',
      'Name of piece 4',
    ])
    expect(grid()).toEqual([
      ['K562_CTCF_ENCFF001_signal', 'K562', 'CTCF', 'ENCFF001', 'signal'],
      ['K562_RAD21_ENCFF002_signal', 'K562', 'RAD21', 'ENCFF002', 'signal'],
      ['HepG2_CTCF_ENCFF003_signal', 'HepG2', 'CTCF', 'ENCFF003', 'signal'],
      ['GM12878_CTCF_signal', '', '', '', ''],
    ])
    expect(misfitRows()).toEqual(['GM12878_CTCF_signal'])
    expect(hints()[1]).toMatch(/^1 name falls into another number of pieces .*: GM12878_CTCF_signal$/)
  })

  it('starts unticked a column that names each track and one that says the same everywhere', () => {
    openSplit(described(NAMED))
    expect(boxes().map((box) => box.checked)).toEqual([true, true, false, false])
    expect(boxes()[2].title).toMatch(/Different on every track/)
    expect(boxes()[3].title).toMatch(/The same on every track/)
    expect(fields().map((field) => field.value)).toEqual(['', '', '', ''])
  })

  it('offers add once a ticked column is named, naming one ticking it', () => {
    openSplit(described(NAMED))
    expect([add().textContent, add().disabled]).toEqual(['add', true])
    // Blank is no name, and ticks nothing.
    nameColumn(2, '   ')
    expect(boxes()[2].checked).toBe(false)
    expect(add().disabled).toBe(true)
    nameColumn(2, 'accession')
    expect(boxes()[2].checked).toBe(true)
    expect([add().textContent, add().disabled]).toEqual(['add 1 attribute', false])
    nameColumn(0, 'biosample')
    expect(add().textContent).toBe('add 2 attributes')
    flipColumn(2)
    expect(add().textContent).toBe('add 1 attribute')
    nameColumn(0, '')
    expect([add().textContent, add().disabled]).toEqual(['add', true])
  })

  it('writes the named columns onto each track at add, over what it held, with a line to undo', () => {
    const made = described(NAMED)
    const added = vi.fn(() => {
      // Called once the dialog is gone, so the table can take the keyboard back.
      expect(document.querySelector('.attribute-split')).toBeNull()
    })
    openSplit(made, added)
    nameColumn(0, 'biosample')
    nameColumn(1, 'target')
    add().click()
    expect(attributesOf(made.store)).toEqual([
      { lab: 'Snyder', biosample: 'K562', target: 'CTCF' },
      { biosample: 'K562', target: 'RAD21' },
      { biosample: 'HepG2', target: 'CTCF' },
      // Which of its pieces is the biosample is the guess the split does not make.
      undefined,
    ])
    expect(labels(made.store)).toEqual(NAMED.map((track) => track.label))
    expect(added).toHaveBeenCalledTimes(1)
    expect(lastLine(made.settings)).toBe('split the names of 3 tracks')
    undoLast(made.settings)
    expect(attributesOf(made.store)).toEqual([{ lab: 'Snyder' }, undefined, undefined, undefined])
  })

  it('counts two columns given one name as the one attribute they write', () => {
    openSplit(described(NAMED))
    nameColumn(0, 'biosample')
    nameColumn(1, 'biosample')
    expect(add().textContent).toBe('add 1 attribute')
  })

  it('writes nothing at cancel or Escape', () => {
    const made = described(NAMED)
    const added = vi.fn()
    const from = openSplit(made, added)
    nameColumn(0, 'biosample')
    cancel().click()
    expect(document.querySelector('.attribute-split')).toBeNull()
    expect(document.activeElement).toBe(from)
    openSplit(made, added)
    nameColumn(0, 'biosample')
    press(fields()[0], 'Escape')
    expect(document.querySelector('.attribute-split')).toBeNull()
    expect(attributesOf(made.store)).toEqual([{ lab: 'Snyder' }, undefined, undefined, undefined])
    expect(added).not.toHaveBeenCalled()
    expect(lastLine(made.settings)).toBeNull()
  })

  it('splits again at the separators switched, the names given starting over', () => {
    openSplit(described(NAMED))
    nameColumn(0, 'biosample')
    flipSeparator('_')
    // Cut nowhere, each name is one piece, different on every track.
    expect(grid().map((row) => row.length)).toEqual([2, 2, 2, 2])
    expect(boxes().map((box) => box.checked)).toEqual([false])
    expect(misfitRows()).toEqual([])
    expect(hints()[1]).toBe('')
    expect([add().textContent, add().disabled]).toEqual(['add', true])
    flipSeparator('_')
    expect(boxes().map((box) => box.checked)).toEqual([true, true, false, false])
    expect(fields().map((field) => field.value)).toEqual(['', '', '', ''])
  })

  it('splits the file names when asked, at the separators they are written with', () => {
    const made = described([
      { label: 'A', file: 'K562-CTCF.bw' },
      { label: 'B', file: 'HepG2-CTCF.bigWig' },
      { label: 'C', file: 'K562-RAD21.bw' },
    ])
    openSplit(made)
    // The names themselves have nothing to cut at.
    expect(separators().filter(([, on]) => on)).toEqual([])
    chooseSource('the file names')
    expect(sources()).toEqual([
      ['the names', false],
      ['the file names', true],
    ])
    expect(separators().filter(([, on]) => on)).toEqual([['-', true]])
    expect(all(split(), '.attribute-split-table thead th')[0].textContent).toBe('file name')
    expect(grid()).toEqual([
      ['K562-CTCF', 'K562', 'CTCF'],
      ['HepG2-CTCF', 'HepG2', 'CTCF'],
      ['K562-RAD21', 'K562', 'RAD21'],
    ])
    nameColumn(0, 'biosample')
    nameColumn(1, 'target')
    add().click()
    expect(attributesOf(made.store)).toEqual([
      { biosample: 'K562', target: 'CTCF' },
      { biosample: 'HepG2', target: 'CTCF' },
      { biosample: 'K562', target: 'RAD21' },
    ])
    expect(labels(made.store)).toEqual(['A', 'B', 'C'])
  })

  it('splits the ticked tracks only, where some are ticked, and says so', () => {
    const made = described(NAMED)
    made.store.tick(['K562_CTCF_ENCFF001_signal', 'HepG2_CTCF_ENCFF003_signal'])
    openSplit(made)
    expect(hints()[0]).toMatch(/\b2 ticked tracks\b/)
    expect(grid().map((row) => row[0])).toEqual(['K562_CTCF_ENCFF001_signal', 'HepG2_CTCF_ENCFF003_signal'])
    nameColumn(0, 'biosample')
    add().click()
    expect(attributesOf(made.store)).toEqual([
      { lab: 'Snyder', biosample: 'K562' },
      undefined,
      { biosample: 'HepG2' },
      undefined,
    ])
    expect(lastLine(made.settings)).toBe('split the names of 2 tracks')
  })
})
