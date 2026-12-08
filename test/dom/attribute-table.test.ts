// @vitest-environment jsdom
/**
 * The attributes table (§8.24): one table for every track and map, a row per
 * track in the Tracks card's order, then a row per map under a section of its
 * own, and a column per attribute.
 *
 * Held first to the keyboard, because the table is a spreadsheet to it and a
 * reader describing twelve tracks never takes their hands off it: the arrows
 * move the active cell and stop at the edges, Tab and Shift-Tab walk the rows
 * and carry on onto the next or the previous one, Home and End go to the ends
 * of the row; typing replaces a cell, Enter or F2 edits it in place, where Left
 * and Right move the caret instead; Enter writes and moves down, Tab writes and
 * moves right, the up and down arrows write and move; Escape in a cell being
 * edited puts back what was there and keeps the table open, and out of one
 * closes it; Delete clears a cell. The focus is on the active cell after every
 * one of these, so the next key lands where the reader is looking.
 *
 * Then to what the table writes, as it goes: a cell to the track's attributes
 * or the map's, a block pasted from a spreadsheet down and across from the
 * active cell over the rows and columns there are, a new column named with
 * *+ attribute*, a sample sheet dropped on it — matched by file, then by name,
 * and saying what it matched — and the table written out as a sheet in IGV's
 * layout, keyed by file, with the drawn attributes' colours, which reads back
 * in as the same table.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { attributeOf } from '@/annotations/attributes'
import { parseSampleSheet } from '@/annotations/sampleSheet'
import { AttributesCard } from '@/ui/AttributesCard'
import { attributeHolders, columnOf } from '@/ui/AttributeStrip'
import { keptOrder, openAttributeTable } from '@/ui/AttributeTable'
import { el } from '@/ui/dom'
import { all, setUpDom, type DomTeardown } from '../support/dom'
import {
  closeEverything,
  described,
  menuRows,
  pressMenuRow,
  valueOn,
  type Described,
  type MapSpec,
  type TrackSpec,
} from '../support/attributes'

let teardown: DomTeardown
const cards: AttributesCard[] = []

beforeEach(() => {
  teardown = setUpDom()
  sessionStorage.clear()
})

afterEach(() => {
  closeEverything()
  for (const card of cards.splice(0)) card.destroy()
  delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker
  teardown()
  sessionStorage.clear()
})

/**
 * Three bigWigs from a portal, named by their accessions: the third has no
 * replicate, so the grid is
 *
 * | ENCFF001 | K562  | CTCF     | rep1 |
 * | ENCFF002 | HepG2 | CTCF     | rep2 |
 * | ENCFF003 | K562  | H3K27me3 |      |
 */
const TRACKS: TrackSpec[] = [
  { label: 'ENCFF001', file: 'ENCFF001.bigWig', attributes: { biosample: 'K562', target: 'CTCF', replicate: 'rep1' } },
  { label: 'ENCFF002', file: 'ENCFF002.bigWig', attributes: { biosample: 'HepG2', target: 'CTCF', replicate: 'rep2' } },
  { label: 'ENCFF003', file: 'ENCFF003.bigWig', attributes: { biosample: 'K562', target: 'H3K27me3' } },
]

const MAP_URI = 'https://example.org/data/rep1.mcool::/resolutions/1000'
const MAP: MapSpec = { uri: MAP_URI, label: 'rep1', attributes: { biosample: 'K562' } }

interface Opened {
  panel: HTMLElement
  /** What had the focus when the table opened, and gets it back when it closes. */
  opener: HTMLButtonElement
}

/** Open the table over `made`, from a button that had the focus. */
function open(made: Described, focus?: string): Opened {
  const opener = el('button', { type: 'button', text: 'edit the table…' })
  document.body.append(opener)
  opener.focus()
  openAttributeTable({ store: made.store, settings: made.settings, ...(focus === undefined ? {} : { focus }) })
  return { panel: panel() as HTMLElement, opener }
}

/** The table's dialog, or `null` once it has closed. */
function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.attribute-table-modal')
}

/** Every row's cells as they read, top to bottom. */
function grid(): string[][] {
  const rows: string[][] = []
  for (const cell of all<HTMLElement>(document.body, 'td.attribute-cell')) {
    const row = Number(cell.dataset['row'])
    ;(rows[row] ??= []).push(cell.textContent ?? '')
  }
  return rows
}

/** The one active cell. */
function active(): HTMLElement {
  const cells = all<HTMLElement>(document.body, 'td.attribute-cell.is-active')
  expect(cells).toHaveLength(1)
  return cells[0]
}

/** Where the active cell is, as [row, column]. */
function at(): [number, number] {
  const cell = active()
  return [Number(cell.dataset['row']), Number(cell.dataset['col'])]
}

/** The cell at [row, column]. */
function cell(row: number, col: number): HTMLElement {
  const found = document.querySelector<HTMLElement>(`td.attribute-cell[data-row="${row}"][data-col="${col}"]`)
  if (found === null) throw new Error(`no cell at ${row}, ${col}`)
  return found
}

/** Press a key where the focus is, as a keyboard does. */
function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  ;(document.activeElement ?? document.body).dispatchEvent(event)
  return event
}

/** The field a cell being edited holds, or `null`. */
function editor(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>('input.attribute-cell-input')
}

/** Expect the active cell to be at [row, column] and to have the focus. */
function expectAt(row: number, col: number): void {
  expect(at()).toEqual([row, col])
  expect(document.activeElement).toBe(active())
}

/** Each column's head: its name and how many rows hold it. */
function heads(): Array<[string, string]> {
  return all<HTMLElement>(document.body, '.attribute-column-head').map((head) => [
    head.querySelector('.attribute-column-name')?.textContent ?? '',
    head.querySelector('.hint')?.textContent ?? '',
  ])
}

/** A paste where the focus is, of `text`, as a spreadsheet puts it on the clipboard. */
function paste(text: string): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  // jsdom has neither `ClipboardEvent` nor `DataTransfer`: the event carries
  // the one method the table reads.
  Object.defineProperty(event, 'clipboardData', {
    value: { types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? text : '') },
  })
  ;(document.activeElement ?? document.body).dispatchEvent(event)
  return event
}

/** Let a file's text be read and what follows from it run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** A sample sheet dropped on the grid, as a file of text. */
async function dropSheet(name: string, text: string): Promise<Event> {
  const file = new File([text], name, { type: 'text/tab-separated-values' })
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { files: [file], types: ['Files'] } })
  ;(document.querySelector('.attribute-table') ?? document.querySelector('.attribute-table-body'))?.dispatchEvent(event)
  await settle()
  return event
}

/** The table's status line. */
function status(): string {
  return document.querySelector('.attribute-status')?.textContent ?? ''
}

/** An Attributes card beside the table, for the line it keeps after a change. */
function card(made: Described): AttributesCard {
  const built = new AttributesCard({ store: made.store, settings: made.settings })
  cards.push(built)
  document.body.append(built.el)
  return built
}

/** The card's line after a change, or `null`. */
function changeLine(built: AttributesCard): string | null {
  return built.el.querySelector('.attributes-change-line')?.textContent ?? null
}

describe('moving between cells with the keyboard', () => {
  it('opens with the first cell active and holding the focus, the only one Tab can reach', () => {
    open(described(TRACKS))
    expectAt(0, 0)
    // One stop for the whole grid: the active cell, which the arrows move.
    const reachable = all<HTMLElement>(document.body, 'td.attribute-cell').filter((node) => node.tabIndex >= 0)
    expect(reachable).toEqual([active()])
  })

  it('moves one cell with each arrow, keeps the focus on it, and keeps the page from scrolling', () => {
    open(described(TRACKS))
    expect(press('ArrowRight').defaultPrevented).toBe(true)
    expectAt(0, 1)
    expect(press('ArrowDown').defaultPrevented).toBe(true)
    expectAt(1, 1)
    expect(press('ArrowLeft').defaultPrevented).toBe(true)
    expectAt(1, 0)
    expect(press('ArrowUp').defaultPrevented).toBe(true)
    expectAt(0, 0)
  })

  it('stops at every edge of the grid rather than leaving it', () => {
    open(described(TRACKS))
    press('ArrowLeft')
    expectAt(0, 0)
    press('ArrowUp')
    expectAt(0, 0)
    for (let step = 0; step < 5; step++) press('ArrowRight')
    expectAt(0, 2)
    for (let step = 0; step < 5; step++) press('ArrowDown')
    expectAt(2, 2)
  })

  it('moves only the active cell, and writes nothing', () => {
    const made = described(TRACKS)
    open(made)
    let changes = 0
    made.store.subscribe(() => changes++)
    press('ArrowRight')
    press('ArrowDown')
    expect(all(document.body, 'td.attribute-cell.is-active')).toHaveLength(1)
    expect(changes).toBe(0)
    expect(grid()).toEqual([
      ['K562', 'CTCF', 'rep1'],
      ['HepG2', 'CTCF', 'rep2'],
      ['K562', 'H3K27me3', ''],
    ])
  })

  it('runs on from the last track into the maps, past the row that heads them', () => {
    open(described(TRACKS, [MAP]))
    for (let step = 0; step < 2; step++) press('ArrowDown')
    expectAt(2, 0)
    press('ArrowDown')
    expectAt(3, 0)
    // The active cell is in the map's row, which is under the section's.
    const row = active().closest('tr') as HTMLTableRowElement
    expect(row.querySelector('.attribute-row-name')?.textContent).toBe('rep1')
    expect(row.previousElementSibling?.classList.contains('attribute-section')).toBe(true)
    press('ArrowUp')
    expectAt(2, 0)
  })

  it('walks right with Tab and carries on at the start of the next row', () => {
    open(described(TRACKS))
    const first = press('Tab')
    expect(first.defaultPrevented).toBe(true)
    expectAt(0, 1)
    press('Tab')
    expectAt(0, 2)
    press('Tab')
    expectAt(1, 0)
  })

  it('walks left with Shift-Tab and carries on at the end of the row before', () => {
    open(described(TRACKS))
    press('ArrowDown')
    expect(press('Tab', { shiftKey: true }).defaultPrevented).toBe(true)
    expectAt(0, 2)
    press('Tab', { shiftKey: true })
    expectAt(0, 1)
  })

  it('stops Tab at the last cell and Shift-Tab at the first, keeping the focus in the grid', () => {
    open(described(TRACKS))
    press('Tab', { shiftKey: true })
    expectAt(0, 0)
    press('End')
    for (let step = 0; step < 2; step++) press('ArrowDown')
    expectAt(2, 2)
    press('Tab')
    expectAt(2, 2)
  })

  it('goes to the first and the last cell of the row with Home and End', () => {
    open(described(TRACKS))
    press('ArrowDown')
    press('ArrowRight')
    expect(press('End').defaultPrevented).toBe(true)
    expectAt(1, 2)
    expect(press('Home').defaultPrevented).toBe(true)
    expectAt(1, 0)
  })

  it('leaves a key pressed with Ctrl, ⌘ or Alt to the browser', () => {
    const made = described(TRACKS)
    open(made)
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const event = press('c', init)
      expect(event.defaultPrevented).toBe(false)
      expect(editor()).toBeNull()
    }
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('K562')
  })

  it('opens on the column it is asked for', () => {
    open(described(TRACKS), 'Target')
    expectAt(0, 1)
  })

  it('takes the active cell where the pointer presses, and edits the cell double-clicked', () => {
    open(described(TRACKS))
    cell(2, 1).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expectAt(2, 1)
    cell(2, 1).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(editor()?.value).toBe('H3K27me3')
  })
})

describe('editing a cell', () => {
  it('edits in place on Enter, holding what the cell held, with the caret at its end', () => {
    open(described(TRACKS))
    expect(press('Enter').defaultPrevented).toBe(true)
    const field = editor() as HTMLInputElement
    expect(field).not.toBeNull()
    expect(cell(0, 0).contains(field)).toBe(true)
    expect(cell(0, 0).classList.contains('is-editing')).toBe(true)
    expect(field.value).toBe('K562')
    expect(document.activeElement).toBe(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([4, 4])
  })

  it('edits in place on F2 as on Enter', () => {
    open(described(TRACKS))
    press('ArrowRight')
    expect(press('F2').defaultPrevented).toBe(true)
    expect(editor()?.value).toBe('CTCF')
    expect(document.activeElement).toBe(editor())
  })

  it('takes the cell’s width, and widens with a value typed past it rather than scroll its start away', () => {
    // jsdom lays nothing out, so a field is measured as Chromium measures a
    // text field: a cell is 80 pixels wide, a field as wide as its style says,
    // its client width that less 16 of padding, and its scroll width what it
    // holds, 8 pixels a character, or its client width where that is wider.
    const proto = window.HTMLElement.prototype
    const was = {
      clientWidth: Object.getOwnPropertyDescriptor(proto, 'clientWidth'),
      offsetWidth: Object.getOwnPropertyDescriptor(proto, 'offsetWidth'),
      scrollWidth: Object.getOwnPropertyDescriptor(proto, 'scrollWidth'),
    }
    Object.defineProperty(proto, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this instanceof window.HTMLInputElement ? Number.parseFloat(this.style.width) || 0 : 0
      },
    })
    Object.defineProperty(proto, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this instanceof window.HTMLInputElement) return Math.max(0, this.offsetWidth - 16)
        return this.classList.contains('attribute-cell') ? 80 : 0
      },
    })
    Object.defineProperty(proto, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this instanceof window.HTMLInputElement ? Math.max(this.clientWidth, this.value.length * 8) : 0
      },
    })
    try {
      open(described(TRACKS))
      press('Enter')
      const field = editor() as HTMLInputElement
      expect(field.style.width).toBe('80px')
      const type = (value: string): void => {
        field.value = value
        field.dispatchEvent(new window.Event('input'))
      }
      type('K562 (ENCODE tier 1)')
      expect(field.style.width).toBe(`${20 * 8 + 16 + 2}px`)
      // Back under the cell's width, it is the cell's width again.
      type('K562')
      expect(field.style.width).toBe('80px')
    } finally {
      for (const [name, descriptor] of Object.entries(was)) {
        if (descriptor === undefined) delete (proto as never)[name]
        else Object.defineProperty(proto, name, descriptor)
      }
    }
  })

  it('starts replacing the cell with the character typed, writing nothing yet', () => {
    const made = described(TRACKS)
    open(made)
    const event = press('G')
    // Taken here, so the browser does not type it a second time into the field.
    expect(event.defaultPrevented).toBe(true)
    expect(editor()?.value).toBe('G')
    expect(document.activeElement).toBe(editor())
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('K562')
  })

  it('offers the column’s values as it is typed in, in the legend’s order', () => {
    open(described(TRACKS))
    press('k')
    const field = editor() as HTMLInputElement
    const list = document.getElementById(field.getAttribute('list') ?? '')
    expect(list?.tagName).toBe('DATALIST')
    expect(all<HTMLOptionElement>(list as HTMLElement, 'option').map((option) => option.value)).toEqual(['HepG2', 'K562'])
  })

  it('writes the cell on Enter and moves down', () => {
    const made = described(TRACKS)
    open(made)
    press('G')
    ;(editor() as HTMLInputElement).value = 'GM12878'
    expect(press('Enter').defaultPrevented).toBe(true)
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('GM12878')
    expect(editor()).toBeNull()
    expectAt(1, 0)
    expect(grid()[0][0]).toBe('GM12878')
  })

  it('writes the cell on Shift+Enter and moves up', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowDown')
    press('ArrowDown')
    press('Enter')
    ;(editor() as HTMLInputElement).value = 'HAP-1'
    press('Enter', { shiftKey: true })
    expect(valueOn(made.store, 'ENCFF003', 'biosample')).toBe('HAP-1')
    expectAt(1, 0)
  })

  it('writes the cell on Tab and moves right, carrying on at the start of the next row', () => {
    const made = described(TRACKS)
    open(made)
    press('End')
    press('r')
    ;(editor() as HTMLInputElement).value = 'rep3'
    const event = press('Tab')
    expect(event.defaultPrevented).toBe(true)
    expect(valueOn(made.store, 'ENCFF001', 'replicate')).toBe('rep3')
    expectAt(1, 0)
  })

  it('writes the cell on Shift+Tab and moves left, carrying on at the end of the row before', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowDown')
    press('H')
    ;(editor() as HTMLInputElement).value = 'HeLa'
    press('Tab', { shiftKey: true })
    expect(valueOn(made.store, 'ENCFF002', 'biosample')).toBe('HeLa')
    expectAt(0, 2)
  })

  it('writes the cell on the up and down arrows and moves', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowRight')
    press('R')
    ;(editor() as HTMLInputElement).value = 'RAD21'
    expect(press('ArrowDown').defaultPrevented).toBe(true)
    expect(valueOn(made.store, 'ENCFF001', 'target')).toBe('RAD21')
    expectAt(1, 1)
    press('Enter')
    ;(editor() as HTMLInputElement).value = 'SMC3'
    expect(press('ArrowUp').defaultPrevented).toBe(true)
    expect(valueOn(made.store, 'ENCFF002', 'target')).toBe('SMC3')
    expectAt(0, 1)
  })

  it('moves the caret with Left and Right in a cell edited in place, and goes on editing it', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowRight')
    press('Enter')
    const field = editor() as HTMLInputElement
    field.value = 'CTCFL'
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      const event = press(key)
      // Left for the browser, which moves the caret in the field.
      expect(event.defaultPrevented).toBe(false)
      expect(editor()).toBe(field)
      expect(document.activeElement).toBe(field)
      expect(field.value).toBe('CTCFL')
    }
    expect(at()).toEqual([0, 1])
    expect(valueOn(made.store, 'ENCFF001', 'target')).toBe('CTCF')
  })

  it('writes the cell on Left and Right in a cell being replaced, and moves', () => {
    const made = described(TRACKS)
    open(made)
    press('X')
    expect(press('ArrowRight').defaultPrevented).toBe(true)
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('X')
    expectAt(0, 1)
    press('Y')
    expect(press('ArrowLeft').defaultPrevented).toBe(true)
    expect(valueOn(made.store, 'ENCFF001', 'target')).toBe('Y')
    expectAt(0, 0)
  })

  it('writes the cell when the field is left', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowDown')
    press('A')
    ;(editor() as HTMLInputElement).value = 'A549'
    ;(editor() as HTMLInputElement).blur()
    expect(valueOn(made.store, 'ENCFF002', 'biosample')).toBe('A549')
    expect(editor()).toBeNull()
  })

  it('writes the cell being edited when another cell is pressed, and moves there', () => {
    const made = described(TRACKS)
    open(made)
    press('M')
    ;(editor() as HTMLInputElement).value = 'MCF-7'
    cell(2, 1).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('MCF-7')
    expectAt(2, 1)
  })

  it('writes nothing for a cell left as it was, and still moves', () => {
    const made = described(TRACKS)
    open(made)
    let changes = 0
    made.store.subscribe(() => changes++)
    press('Enter')
    press('Enter')
    expect(changes).toBe(0)
    expectAt(1, 0)
  })

  it('writes to the track the row is, and to no other', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowDown')
    press('End')
    press('Enter')
    ;(editor() as HTMLInputElement).value = 'rep9'
    press('Enter')
    expect(made.store.entries.map((entry) => entry.attributes?.['replicate'])).toEqual(['rep1', 'rep9', undefined])
  })

  it('writes a map’s cell to the map’s attributes, and leaves the tracks alone', () => {
    const made = described(TRACKS, [MAP])
    open(made)
    for (let step = 0; step < 3; step++) press('ArrowDown')
    press('ArrowRight')
    press('C')
    ;(editor() as HTMLInputElement).value = 'Hi-C'
    press('Enter')
    expect(made.settings.mapAttributesOf(MAP_URI)).toEqual({ biosample: 'K562', target: 'Hi-C' })
    expect(made.store.entries.map((entry) => entry.attributes?.['target'])).toEqual(['CTCF', 'CTCF', 'H3K27me3'])
    expect(grid()[3]).toEqual(['K562', 'Hi-C', ''])
  })

  it('takes a value away when its cell is emptied', () => {
    const made = described(TRACKS)
    open(made)
    press('Enter')
    ;(editor() as HTMLInputElement).value = '   '
    press('Enter')
    expect(made.store.byId('ENCFF001')?.attributes).toEqual({ target: 'CTCF', replicate: 'rep1' })
  })

  it('clears the active cell on Delete and on Backspace, and stays on it', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowDown')
    expect(press('Delete').defaultPrevented).toBe(true)
    expect(attributeOf(made.store.byId('ENCFF002')?.attributes, 'biosample')).toBeUndefined()
    expectAt(1, 0)
    press('ArrowRight')
    expect(press('Backspace').defaultPrevented).toBe(true)
    expect(attributeOf(made.store.byId('ENCFF002')?.attributes, 'target')).toBeUndefined()
    expect(grid()[1]).toEqual(['', '', 'rep2'])
    expectAt(1, 1)
  })
})

describe('Escape', () => {
  it('in a cell edited in place, puts back what was there and keeps the table open', () => {
    const made = described(TRACKS)
    open(made)
    press('Enter')
    ;(editor() as HTMLInputElement).value = 'nonsense'
    const event = press('Escape')
    expect(event.defaultPrevented).toBe(true)
    expect(panel()).not.toBeNull()
    expect(editor()).toBeNull()
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('K562')
    expect(grid()[0][0]).toBe('K562')
    expectAt(0, 0)
  })

  it('in a cell being replaced, puts back what was there and keeps the table open', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowRight')
    press('Z')
    press('Escape')
    expect(panel()).not.toBeNull()
    expect(valueOn(made.store, 'ENCFF001', 'target')).toBe('CTCF')
    expect(grid()[0][1]).toBe('CTCF')
    expectAt(0, 1)
  })

  it('out of a cell, closes the table and gives the focus back to what had it', () => {
    const { opener } = open(described(TRACKS))
    press('ArrowDown')
    expect(press('Escape').defaultPrevented).toBe(true)
    expect(panel()).toBeNull()
    expect(document.querySelector('.modal-backdrop')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('a second time, after putting a cell back, closes the table', () => {
    const made = described(TRACKS)
    open(made)
    press('Enter')
    press('Escape')
    expect(panel()).not.toBeNull()
    press('Escape')
    expect(panel()).toBeNull()
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('K562')
  })

  it('leaves what was written before it: the table writes as it goes', () => {
    const made = described(TRACKS)
    open(made)
    press('Q')
    press('Enter')
    press('Escape')
    expect(panel()).toBeNull()
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('Q')
  })

  it('on a column’s menu, closes the menu and leaves the table open', () => {
    open(described(TRACKS))
    const head = all<HTMLButtonElement>(document.body, '.attribute-column-head')[1]
    head.click()
    expect(menuRows()).toContain('Rename…')
    press('Escape')
    expect(document.querySelector('.context-menu')).toBeNull()
    expect(panel()).not.toBeNull()
  })

  it('on the split dialog opened from the table’s head, closes that dialog alone', () => {
    open(described(TRACKS))
    all<HTMLButtonElement>(document.body, '.attribute-table-actions button')
      .find((button) => button.textContent === 'split the names…')
      ?.click()
    expect(document.querySelector('.attribute-split')).not.toBeNull()
    press('Escape')
    expect(document.querySelector('.attribute-split')).toBeNull()
    expect(panel()).not.toBeNull()
  })
})

describe('the rows and the columns', () => {
  it('has a row per track in the Tracks card’s order, then the maps under a section of their own', () => {
    open(described(TRACKS, [MAP]))
    const names = all<HTMLElement>(document.body, 'tbody tr').map((row) =>
      row.classList.contains('attribute-section')
        ? `# ${row.textContent}`
        : (row.querySelector('.attribute-row-name')?.textContent ?? ''),
    )
    expect(names).toEqual(['ENCFF001', 'ENCFF002', 'ENCFF003', '# maps', 'rep1'])
    expect(document.querySelector('.attribute-corner')?.textContent).toBe('track or map')
    // Each row says which file it is, as a sheet would name it.
    const rowHeads = all<HTMLElement>(document.body, '.attribute-row-head')
    expect(rowHeads[0].title).toBe('ENCFF001 — ENCFF001.bigWig')
    expect(rowHeads[3].title).toBe('rep1 — rep1.mcool')
  })

  it('calls the corner a track’s alone where there is no map', () => {
    open(described(TRACKS))
    expect(document.querySelector('.attribute-corner')?.textContent).toBe('track')
    expect(document.querySelector('.attribute-section')).toBeNull()
  })

  it('has a column per attribute, in the order first met, each head naming it and how many hold it', () => {
    open(described(TRACKS, [MAP]))
    expect(heads()).toEqual([
      ['biosample', '4'],
      ['target', '3'],
      ['replicate', '2'],
    ])
  })

  it('keeps every column where it is when the first row’s value is taken away', () => {
    // A spreadsheet's column does not move because one of its cells was
    // emptied: the next key goes into the column the reader is looking at.
    const made = described(TRACKS)
    open(made)
    press('Delete')
    expect(heads().map(([name]) => name)).toEqual(['biosample', 'target', 'replicate'])
    expect(grid()[0]).toEqual(['', 'CTCF', 'rep1'])
    expectAt(0, 0)
    press('ArrowRight')
    press('Delete')
    expect(made.store.byId('ENCFF001')?.attributes).toEqual({ replicate: 'rep1' })
  })

  it('keeps a column renamed from its head where it was while the table is open', () => {
    const made = described(TRACKS)
    open(made)
    all<HTMLButtonElement>(document.body, '.attribute-column-head')[1].click()
    pressMenuRow('Rename…')
    const field = document.querySelector<HTMLInputElement>('.attribute-dialog input.input') as HTMLInputElement
    field.value = 'antibody'
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(heads().map(([name]) => name)).toEqual(['biosample', 'antibody', 'replicate'])
  })

  it('opens a column’s menu from its head, without the table it is already in', () => {
    open(described(TRACKS))
    all<HTMLButtonElement>(document.body, '.attribute-column-head')[0].click()
    const rows = menuRows()
    expect(rows[0]).toBe('# biosample')
    expect(rows).toEqual(expect.arrayContaining(['Rename…', 'Remove']))
    expect(rows).not.toContain('Edit the table…')
  })

  it('shows a change made elsewhere while it is open', () => {
    const made = described(TRACKS)
    open(made)
    made.store.describe(new Map([['ENCFF002', { biosample: 'HeLa', target: 'CTCF', replicate: 'rep2' }]]))
    expect(grid()[1][0]).toBe('HeLa')
  })

  it('does not rebuild under a cell being edited', () => {
    const made = described(TRACKS)
    open(made)
    press('W')
    const field = editor() as HTMLInputElement
    field.value = 'WTC-11'
    made.store.describe(new Map([['ENCFF002', { biosample: 'HeLa' }]]))
    expect(editor()).toBe(field)
    expect(field.value).toBe('WTC-11')
    press('Enter')
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('WTC-11')
    expect(grid()[1][0]).toBe('HeLa')
  })
})

describe('a block pasted from a spreadsheet', () => {
  it('fills down and across from the active cell', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowDown')
    const event = paste('GM12878\tPOLR2A\nIMR-90\tEP300')
    expect(event.defaultPrevented).toBe(true)
    expect(grid()).toEqual([
      ['K562', 'CTCF', 'rep1'],
      ['GM12878', 'POLR2A', 'rep2'],
      ['IMR-90', 'EP300', ''],
    ])
    expect(made.store.byId('ENCFF003')?.attributes).toEqual({ biosample: 'IMR-90', target: 'EP300' })
    expectAt(1, 0)
  })

  it('fills only the rows and columns there are, and counts what it filled', () => {
    const made = described(TRACKS)
    const built = card(made)
    open(made)
    press('ArrowDown')
    press('ArrowDown')
    press('ArrowRight')
    paste('a\tb\tc\nd\te\tf\ng\th\ti')
    expect(grid()).toEqual([
      ['K562', 'CTCF', 'rep1'],
      ['HepG2', 'CTCF', 'rep2'],
      ['K562', 'a', 'b'],
    ])
    expect(changeLine(built)).toBe('pasted 2 cells')
  })

  it('reads the line ends a spreadsheet copies with, the last of them making no row', () => {
    const made = described(TRACKS)
    open(made)
    paste('A\tB\r\nC\tD\r\n')
    expect(grid()).toEqual([
      ['A', 'B', 'rep1'],
      ['C', 'D', 'rep2'],
      ['K562', 'H3K27me3', ''],
    ])
  })

  it('writes one value into the active cell', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowRight')
    paste('YY1\r\n')
    expect(valueOn(made.store, 'ENCFF001', 'target')).toBe('YY1')
    expect(grid()[1][1]).toBe('CTCF')
  })

  it('takes a value away where the block has an empty cell', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowDown')
    paste('HeLa\t\nK562\tCTCF')
    expect(attributeOf(made.store.byId('ENCFF002')?.attributes, 'target')).toBeUndefined()
    expect(grid()[1]).toEqual(['HeLa', '', 'rep2'])
    expect(grid()[2]).toEqual(['K562', 'CTCF', ''])
  })

  it('changes nothing when what is pasted holds no text', () => {
    const made = described(TRACKS)
    const built = card(made)
    open(made)
    paste('')
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('K562')
    expect(changeLine(built)).toBeNull()
  })

  it('fills over the maps as over the tracks', () => {
    const made = described(TRACKS, [MAP])
    open(made)
    press('ArrowDown')
    press('ArrowDown')
    press('ArrowRight')
    paste('ATAC\nHi-C')
    expect(valueOn(made.store, 'ENCFF003', 'target')).toBe('ATAC')
    expect(made.settings.mapAttributesOf(MAP_URI)).toEqual({ biosample: 'K562', target: 'Hi-C' })
  })

  it('says what it did on the Attributes card, with an undo that puts every cell back', () => {
    const made = described(TRACKS, [MAP])
    const built = card(made)
    open(made)
    press('ArrowDown')
    press('ArrowDown')
    paste('A549\tATAC\nHeLa\tHi-C')
    expect(changeLine(built)).toBe('pasted 4 cells')
    built.el.querySelector<HTMLButtonElement>('.attributes-undo')?.click()
    expect(made.store.entries.map((entry) => entry.attributes)).toEqual(TRACKS.map((track) => track.attributes))
    expect(made.settings.mapAttributesOf(MAP_URI)).toEqual({ biosample: 'K562' })
    expect(changeLine(built)).toBeNull()
    expect(grid()[2]).toEqual(['K562', 'H3K27me3', ''])
  })

  it('leaves one value pasted into a cell being edited to the field', () => {
    const made = described(TRACKS)
    open(made)
    press('Enter')
    const event = paste('K562 rep')
    expect(event.defaultPrevented).toBe(false)
    expect(editor()).not.toBeNull()
    expect(valueOn(made.store, 'ENCFF001', 'biosample')).toBe('K562')
  })

  it('writes a block pasted into a cell being edited from that cell', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowDown')
    press('X')
    const event = paste('HeLa\tRAD21')
    expect(event.defaultPrevented).toBe(true)
    expect(editor()).toBeNull()
    expect(grid()[1]).toEqual(['HeLa', 'RAD21', 'rep2'])
  })
})

describe('+ attribute', () => {
  /** Press + attribute and name the column, then press Enter in the name. */
  function addColumn(name: string): KeyboardEvent {
    const button = document.querySelector<HTMLButtonElement>('.attribute-add-button')
    if (button === null) throw new Error('no + attribute')
    button.click()
    const field = document.querySelector<HTMLInputElement>('.attribute-add-input')
    if (field === null) throw new Error('no field for the name')
    expect(document.activeElement).toBe(field)
    field.value = name
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    field.dispatchEvent(event)
    return event
  }

  it('makes an empty column of the name given, and puts the active cell at its top', () => {
    const made = described(TRACKS)
    open(made)
    press('ArrowDown')
    expect(addColumn('stage').defaultPrevented).toBe(true)
    expect(heads().map(([name]) => name)).toEqual(['biosample', 'target', 'replicate', 'stage'])
    expect(heads()[3]).toEqual(['stage', '0'])
    expect(grid().map((row) => row[3])).toEqual(['', '', ''])
    expectAt(0, 3)
    // Nothing is written until a value is.
    expect(made.store.entries.every((entry) => attributeOf(entry.attributes, 'stage') === undefined)).toBe(true)
  })

  it('writes a value typed into the new column under its name', () => {
    const made = described(TRACKS)
    open(made)
    addColumn('stage')
    press('3')
    ;(editor() as HTMLInputElement).value = '30m'
    press('Enter')
    expect(valueOn(made.store, 'ENCFF001', 'stage')).toBe('30m')
    expectAt(1, 3)
  })

  it('adds no second column of a name the table has, whatever its case', () => {
    open(described(TRACKS))
    addColumn('Biosample')
    expect(heads().map(([name]) => name)).toEqual(['biosample', 'target', 'replicate'])
  })

  it('adds the column when the name field is left, too', () => {
    open(described(TRACKS))
    document.querySelector<HTMLButtonElement>('.attribute-add-button')?.click()
    const field = document.querySelector<HTMLInputElement>('.attribute-add-input') as HTMLInputElement
    field.value = 'lab'
    field.blur()
    expect(heads().map(([name]) => name)).toContain('lab')
  })

  it('starts a table from nothing: says where attributes come from, then takes a first column', () => {
    const made = described([{ label: 'ATAC' }, { label: 'MNase' }])
    open(made)
    expect(document.querySelector('.attribute-empty')?.textContent).toContain('No attribute yet')
    expect(document.querySelector('table.attribute-table')).toBeNull()
    addColumn('assay')
    expect(heads()).toEqual([['assay', '0']])
    expectAt(0, 0)
    press('A')
    ;(editor() as HTMLInputElement).value = 'ATAC-seq'
    press('Enter')
    expect(made.store.byId('ATAC')?.attributes).toEqual({ assay: 'ATAC-seq' })
    expectAt(1, 0)
  })
})

describe('a sample sheet dropped on the table', () => {
  const SHEET = [
    'ID\tbiosample\tlab',
    'ENCFF001\tGM12878\tSnyder',
    'ENCFF002.bigWig\tHepG2\tBernstein',
    'encff003\tK562\tSnyder',
    'X\tK562\tNobody',
    '',
  ].join('\n')

  it('describes the tracks it names, by file with or without the suffix, and says what matched', async () => {
    const made = described(TRACKS)
    open(made)
    const event = await dropSheet('samples.tsv', SHEET)
    expect(event.defaultPrevented).toBe(true)
    expect(status()).toBe('3 rows matched 3 tracks · “X” matches nothing here.')
    // A value from the sheet replaces the track's of that name and leaves its others.
    expect(made.store.byId('ENCFF001')?.attributes).toEqual({
      biosample: 'GM12878',
      target: 'CTCF',
      replicate: 'rep1',
      lab: 'Snyder',
    })
    expect(made.store.byId('ENCFF002')?.attributes).toEqual({
      biosample: 'HepG2',
      target: 'CTCF',
      replicate: 'rep2',
      lab: 'Bernstein',
    })
    expect(made.store.byId('ENCFF003')?.attributes).toEqual({ biosample: 'K562', target: 'H3K27me3', lab: 'Snyder' })
    expect(heads().map(([name]) => name)).toEqual(['biosample', 'target', 'replicate', 'lab'])
  })

  it('says it on the Attributes card, with an undo that puts the tracks back', async () => {
    const made = described(TRACKS)
    const built = card(made)
    open(made)
    await dropSheet('samples.tsv', SHEET)
    expect(changeLine(built)).toBe('described 3 tracks from samples.tsv')
    built.el.querySelector<HTMLButtonElement>('.attributes-undo')?.click()
    expect(made.store.entries.map((entry) => entry.attributes)).toEqual(TRACKS.map((track) => track.attributes))
  })

  it('matches a track by the name it is shown under when its file does not match', async () => {
    const made = described([{ label: 'K562 CTCF', file: 'ENCFF777.bigWig' }])
    open(made)
    await dropSheet('names.csv', 'track,target\nk562 ctcf,CTCF\n')
    expect(made.store.byId('K562 CTCF')?.attributes).toEqual({ target: 'CTCF' })
    expect(status()).toBe('1 row matched 1 track.')
  })

  it('describes the maps it names as well as the tracks', async () => {
    const made = described(TRACKS, [MAP])
    open(made)
    await dropSheet('samples.tsv', 'ID\tassay\nENCFF001\tChIP-seq\nrep1.mcool\tHi-C\n')
    expect(made.settings.mapAttributesOf(MAP_URI)).toEqual({ biosample: 'K562', assay: 'Hi-C' })
    expect(valueOn(made.store, 'ENCFF001', 'assay')).toBe('ChIP-seq')
    expect(status()).toBe('2 rows matched 1 track and 1 map.')
  })

  it('gives the values the colours of its #colors section', async () => {
    const made = described(TRACKS)
    const built = card(made)
    open(made)
    await dropSheet('samples.txt', ['#sampleTable', SHEET, '#colors', 'biosample\tK562\t255,0,0', ''].join('\n'))
    const picker = all<HTMLElement>(built.el, '.attribute-value').find(
      (row) => row.querySelector('.attribute-value-name')?.textContent === 'K562',
    )
    expect(picker?.querySelector<HTMLInputElement>('input[type="color"]')?.value).toBe('#ff0000')
  })

  it('refuses a sheet that names nothing here, and writes nothing', async () => {
    const made = described(TRACKS)
    const built = card(made)
    open(made)
    await dropSheet('other.tsv', 'ID\tbiosample\nENCFF999\tK562\nENCFF998\tHepG2\n')
    expect(status()).toContain('other.tsv names nothing here')
    expect(status()).toContain('2 rows')
    expect(made.store.entries.map((entry) => entry.attributes)).toEqual(TRACKS.map((track) => track.attributes))
    expect(changeLine(built)).toBeNull()
  })

  it('refuses a file that is not a sample sheet, by its name, and writes nothing', async () => {
    const made = described(TRACKS)
    open(made)
    await dropSheet('notes.txt', 'just a line of notes\n')
    expect(status()).toContain('`notes.txt`')
    expect(made.store.entries.map((entry) => entry.attributes)).toEqual(TRACKS.map((track) => track.attributes))
  })

  it('shows it can take a file while one is dragged over it, and not for a drag of anything else', () => {
    open(described(TRACKS))
    const body = document.querySelector('.attribute-table-body') as HTMLElement
    const drag = (type: string, types: string[]): Event => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: { types, files: [] } })
      body.dispatchEvent(event)
      return event
    }
    expect(drag('dragover', ['text/plain']).defaultPrevented).toBe(false)
    expect(body.classList.contains('is-dropping')).toBe(false)
    expect(drag('dragover', ['Files']).defaultPrevented).toBe(true)
    expect(body.classList.contains('is-dropping')).toBe(true)
    drag('dragleave', ['Files'])
    expect(body.classList.contains('is-dropping')).toBe(false)
  })

  it('reads one chosen with load a sample sheet…', async () => {
    const made = described(TRACKS)
    open(made)
    const picker = document.querySelector<HTMLInputElement>('.attribute-table-actions input[type="file"]')
    if (picker === null) throw new Error('no file picker')
    const file = new File([SHEET], 'samples.tsv', { type: 'text/tab-separated-values' })
    Object.defineProperty(picker, 'files', { value: [file], configurable: true })
    picker.dispatchEvent(new Event('change'))
    await settle()
    expect(status()).toBe('3 rows matched 3 tracks · “X” matches nothing here.')
    expect(valueOn(made.store, 'ENCFF001', 'lab')).toBe('Snyder')
  })
})

describe('writing the table out', () => {
  /** A save dialog that keeps what it is given. */
  function savePicker(): Array<{ name: string; blob: Blob }> {
    const written: Array<{ name: string; blob: Blob }> = []
    ;(window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = (options: { suggestedName: string }) =>
      Promise.resolve({
        name: options.suggestedName,
        createWritable: () =>
          Promise.resolve({
            write: (blob: Blob) => {
              written.push({ name: options.suggestedName, blob })
              return Promise.resolve()
            },
            close: () => Promise.resolve(),
          }),
      })
    return written
  }

  /** Press the table's download button and read what it wrote. */
  async function exported(): Promise<{ name: string; text: string }> {
    const written = savePicker()
    const button = document.querySelector<HTMLButtonElement>('.attribute-table-actions .btn-icon')
    if (button === null) throw new Error('no download button')
    button.click()
    await settle()
    expect(written).toHaveLength(1)
    return { name: written[0].name, text: await written[0].blob.text() }
  }

  /** `#rrggbb` as IGV writes a colour. */
  function triple(hex: string): string {
    return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(',')
  }

  /** The `#colors` lines the drawn attributes' colours make, as the card and the strip draw them. */
  function drawnColours(made: Described): string[] {
    const holders = attributeHolders(made.store, made.settings)
    return made.settings
      .drawnFor(holders)
      .flatMap((name) =>
        [...columnOf(name, holders, made.settings, made.store).colours].map(
          ([value, colour]) => `${name}\t${value}\t${triple(colour)}`,
        ),
      )
  }

  it('writes a sample sheet in IGV’s layout, keyed by file, with the drawn attributes’ colours', async () => {
    const made = described(TRACKS, [MAP])
    open(made)
    const { name, text } = await exported()
    expect(name).toBe('attributes.tsv')
    const lines = text.split('\n')
    expect(lines.slice(0, 6)).toEqual([
      '#sampleTable',
      'ID\tbiosample\ttarget\treplicate',
      'ENCFF001.bigWig\tK562\tCTCF\trep1',
      'ENCFF002.bigWig\tHepG2\tCTCF\trep2',
      'ENCFF003.bigWig\tK562\tH3K27me3\t',
      'rep1.mcool\tK562\t\t',
    ])
    expect(lines[6]).toBe('#colors')
    expect(lines.slice(7).filter((line) => line !== '')).toEqual(drawnColours(made))
    expect(status()).toBe('Wrote attributes.tsv.')
  })

  it('writes the colours the tracks show for the attribute they are coloured by', async () => {
    // Coloured by hand, one colour a biosample: the card and the strip take
    // these colours for the biosamples, and the sheet says what they say.
    const made = described([
      { ...TRACKS[0], colour: '#112233' },
      { ...TRACKS[1], colour: '#445566' },
      { ...TRACKS[2], colour: '#112233' },
    ])
    open(made)
    const { text } = await exported()
    expect(text).toContain('biosample\tK562\t17,34,51')
    expect(text).toContain('biosample\tHepG2\t68,85,102')
  })

  it('leaves out a column nothing holds yet', async () => {
    open(described(TRACKS))
    document.querySelector<HTMLButtonElement>('.attribute-add-button')?.click()
    const field = document.querySelector<HTMLInputElement>('.attribute-add-input') as HTMLInputElement
    field.value = 'stage'
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    const { text } = await exported()
    expect(text.split('\n')[1]).toBe('ID\tbiosample\ttarget\treplicate')
  })

  it('reads back in as the same table, onto the same files', async () => {
    const made = described(TRACKS, [MAP])
    open(made)
    const { text } = await exported()
    closeEverything()
    const sheet = parseSampleSheet(text, 'attributes.tsv')
    expect('refused' in sheet).toBe(false)

    const bare = described(
      TRACKS.map(({ attributes: _held, ...track }) => track),
      [{ uri: MAP_URI, label: 'rep1' }],
    )
    open(bare)
    await dropSheet('attributes.tsv', text)
    expect(bare.store.entries.map((entry) => entry.attributes)).toEqual(TRACKS.map((track) => track.attributes))
    expect(bare.settings.mapAttributesOf(MAP_URI)).toEqual({ biosample: 'K562' })
  })
})

describe('the order the columns are kept in', () => {
  it('is the order last drawn, whatever order the rows now hold them in', () => {
    expect(keptOrder(['target', 'replicate', 'biosample'], ['biosample', 'target', 'replicate'])).toEqual([
      'biosample',
      'target',
      'replicate',
    ])
  })

  it('puts a column not drawn before after the one it follows, a renamed one where the old name stood', () => {
    expect(keptOrder(['biosample', 'antibody', 'replicate'], ['biosample', 'target', 'replicate'])).toEqual([
      'biosample',
      'antibody',
      'replicate',
    ])
    expect(keptOrder(['cell', 'target'], ['biosample', 'target'])).toEqual(['cell', 'target'])
    // `stage` follows `target` over the rows, and comes in after it; `time` after `stage`.
    expect(keptOrder(['biosample', 'target', 'stage', 'time'], ['target', 'biosample'])).toEqual([
      'target',
      'stage',
      'time',
      'biosample',
    ])
    expect(keptOrder(['stage', 'biosample'], ['biosample'])).toEqual(['stage', 'biosample'])
  })

  it('takes a column held no more away, and follows a change of capitals in place', () => {
    expect(keptOrder(['Biosample', 'replicate'], ['biosample', 'target', 'replicate'])).toEqual(['Biosample', 'replicate'])
  })

  it('is the order given when nothing was drawn yet', () => {
    expect(keptOrder(['a', 'b'], [])).toEqual(['a', 'b'])
  })
})
