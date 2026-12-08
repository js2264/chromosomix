// @vitest-environment jsdom
/**
 * What is done with an attribute, from one menu (§8.24) — on its name in the
 * strip, on its chevron on the Attributes card, on its column in the table.
 *
 * Held to what the menu offers and when: the attribute's name over the verbs
 * for the tracks — sort, colour and group the tracks by it, name them from
 * attributes, draw it beside the names, ticked when drawn — and, where it has
 * twelve values or fewer, a switch per value over whether its tracks are shown
 * and a row per value that ticks them; a part for the maps where maps hold it;
 * then the column's own verbs, the table among them except inside the table.
 * A verb that cannot act is offered greyed rather than left out.
 *
 * And to what each verb writes. Sorting puts the tracks holding the attribute
 * in the legend's order in the places they hold, the rest staying where they
 * are; grouping makes a group per value and one run of lanes of each; sorting
 * the maps reorders the deck; renaming and removing reach every track and map;
 * and every one that changes the picture leaves a line on the card whose
 * *undo* puts back exactly what it replaced.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { attributeOf } from '@/annotations/attributes'
import type { AttributeSettings } from '@/annotations/attributeSettings'
import type { AnnotationStore } from '@/annotations/store'
import { attributeMenuItems, openAttributeMenu } from '@/ui/attributeMenu'
import { attributeHolders } from '@/ui/AttributeStrip'
import type { MenuItem } from '@/ui/Menu'
import { all, setUpDom, type DomTeardown } from '../support/dom'
import {
  closeEverything,
  described,
  menuRows,
  valueOn,
  type Described,
  type MapSpec,
  type TrackSpec,
} from '../support/attributes'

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

/** Three signals of a time course, and a gene track among them that is nothing of the kind. */
const TRACKS: TrackSpec[] = [
  { label: 'A', attributes: { biosample: 'K562', stage: '30m' } },
  { label: 'genes', file: 'genes.gtf', kind: 'gtf' },
  { label: 'B', attributes: { biosample: 'HepG2', stage: '5m' } },
  { label: 'C', attributes: { biosample: 'K562', stage: '10m' } },
]

/** Three maps of the same course; the last says nothing of itself. */
const MAPS: MapSpec[] = [
  { uri: 'https://example.org/data/late.mcool', label: 'late', attributes: { stage: '30m', assay: 'Hi-C' } },
  { uri: 'https://example.org/data/early.mcool', label: 'early', attributes: { stage: '5m', assay: 'Micro-C' } },
  { uri: 'https://example.org/data/none.mcool', label: 'none' },
]

function items(made: Described, name: string, inTable = false): MenuItem[] {
  return attributeMenuItems({ store: made.store, settings: made.settings, name, ...(inTable ? { inTable } : {}) })
}

/** The rows as a reader reads them: `# heading`, `label`, `✓ label` when ticked. */
function labels(list: readonly MenuItem[]): string[] {
  return list.map((item) =>
    item.run === undefined ? `# ${item.label}` : `${item.checked === true ? '✓ ' : ''}${item.label}`,
  )
}

/** The row labelled `label`, the first after the heading `under` when one is named. */
function item(list: readonly MenuItem[], label: string, under?: string): MenuItem {
  const from = under === undefined ? 0 : list.findIndex((each) => each.run === undefined && each.label === under)
  const found = list.slice(Math.max(0, from)).find((each) => each.run !== undefined && each.label === label)
  if (found === undefined) throw new Error(`no row “${label}”`)
  return found
}

function run(list: readonly MenuItem[], label: string, under?: string): void {
  const found = item(list, label, under)
  expect(found.disabled === true).toBe(false)
  found.run?.()
}

function order(store: AnnotationStore): string[] {
  return store.entries.map((entry) => entry.id)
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

/** The dialog on top, by its title. */
function dialogTitle(): string | null {
  const titles = all<HTMLElement>(document.body, '.modal-backdrop .modal-title')
  return titles.length === 0 ? null : (titles[titles.length - 1].textContent ?? null)
}

describe('what the menu offers', () => {
  it('names the attribute, then what is done to the tracks, each value, and the column', () => {
    expect(labels(items(described(TRACKS), 'biosample'))).toEqual([
      '# biosample',
      'Sort the tracks by it',
      'Colour the tracks by it',
      'Group the tracks by it',
      'Name the tracks from attributes…',
      '✓ Draw it beside the names',
      '# Show the tracks of',
      '✓ HepG2 · 1',
      '✓ K562 · 2',
      '# Tick the tracks of',
      'HepG2 · 1',
      'K562 · 2',
      '# Column',
      'Edit the table…',
      'Rename…',
      'Remove',
    ])
  })

  it('leaves Draw it beside the names unticked for an attribute not drawn', () => {
    const made = described(TRACKS)
    made.settings.setDrawn(['stage'])
    expect(labels(items(made, 'biosample'))).toContain('Draw it beside the names')
    expect(labels(items(made, 'stage'))).toContain('✓ Draw it beside the names')
  })

  it('lists the values one by one up to twelve, and leaves more to the card', () => {
    const twelve = described(Array.from({ length: 12 }, (_, at) => ({ label: `t${at}`, attributes: { clone: `c${at}` } })))
    expect(labels(items(twelve, 'clone'))).toEqual(expect.arrayContaining(['# Show the tracks of', '# Tick the tracks of']))
    const thirteen = described(Array.from({ length: 13 }, (_, at) => ({ label: `t${at}`, attributes: { clone: `c${at}` } })))
    const rows = labels(items(thirteen, 'clone'))
    expect(rows).not.toContain('# Show the tracks of')
    expect(rows).not.toContain('# Tick the tracks of')
    expect(rows).toContain('Colour the tracks by it')
  })

  it('greys Sort when fewer than two tracks hold the attribute', () => {
    const made = described([...TRACKS, { label: 'D', attributes: { lab: 'Snyder' } }])
    expect(item(items(made, 'lab'), 'Sort the tracks by it').disabled).toBe(true)
    expect(item(items(made, 'stage'), 'Sort the tracks by it').disabled).toBe(false)
  })

  it('greys Group when no track holding the attribute has an axis to share', () => {
    const made = described([
      { label: 'peaks1', file: 'peaks1.bed', kind: 'segments', attributes: { caller: 'MACS2' } },
      { label: 'peaks2', file: 'peaks2.bed', kind: 'segments', attributes: { caller: 'SEACR' } },
    ])
    expect(item(items(made, 'caller'), 'Group the tracks by it').disabled).toBe(true)
  })

  it('adds the maps’ part where maps hold the attribute', () => {
    const rows = labels(items(described(TRACKS, MAPS), 'stage'))
    const maps = rows.indexOf('# Maps')
    expect(maps).toBeGreaterThan(rows.indexOf('# Tick the tracks of'))
    expect(rows.slice(maps, maps + 3)).toEqual(['# Maps', 'Sort the maps by it', 'Name the maps from attributes…'])
    expect(rows.indexOf('# Column')).toBeGreaterThan(maps)
  })

  it('offers the maps’ verbs and the column’s alone for an attribute only maps hold', () => {
    expect(labels(items(described(TRACKS, MAPS), 'assay'))).toEqual([
      '# assay',
      '# Maps',
      'Sort the maps by it',
      'Name the maps from attributes…',
      '# Column',
      'Edit the table…',
      'Rename…',
      'Remove',
    ])
  })

  it('greys Sort the maps where the session cannot move its maps, or fewer than two hold it', () => {
    expect(item(items(described(TRACKS, MAPS, { reorder: false }), 'stage'), 'Sort the maps by it').disabled).toBe(true)
    const one = described(TRACKS, [MAPS[0], MAPS[2]])
    expect(item(items(one, 'stage'), 'Sort the maps by it').disabled).toBe(true)
  })

  it('leaves out the table inside the table', () => {
    expect(labels(items(described(TRACKS), 'biosample', true))).not.toContain('Edit the table…')
  })

  it('is shown at the point asked, as these rows, with the first that acts holding the focus', () => {
    const made = described(TRACKS)
    openAttributeMenu({ store: made.store, settings: made.settings, name: 'biosample', x: 40, y: 60 })
    expect(menuRows()).toEqual(labels(items(made, 'biosample')))
    expect(document.activeElement?.textContent).toBe('Sort the tracks by it')
  })
})

describe('sorting, colouring and grouping the tracks', () => {
  it('sorts the tracks holding it in the legend’s order, in the places they hold, the rest staying put', () => {
    const made = described(TRACKS)
    run(items(made, 'stage'), 'Sort the tracks by it')
    // 5m, 10m, 30m — and the gene track where it was.
    expect(order(made.store)).toEqual(['B', 'genes', 'C', 'A'])
    expect(lastLine(made.settings)).toBe('sorted 3 tracks by stage')
    undoLast(made.settings)
    expect(order(made.store)).toEqual(['A', 'genes', 'B', 'C'])
  })

  it('keeps the order the tracks had between two of one value', () => {
    const made = described(TRACKS)
    run(items(made, 'biosample'), 'Sort the tracks by it')
    expect(order(made.store)).toEqual(['B', 'genes', 'A', 'C'])
  })

  it('offers next what a press on the name in the strip does next: the other way, then back', () => {
    const made = described(TRACKS)
    run(items(made, 'stage'), 'Sort the tracks by it')
    // Another attribute is not what they are sorted by: its first sort.
    expect(labels(items(made, 'biosample'))).toContain('Sort the tracks by it')
    run(items(made, 'stage'), 'Sort the tracks by it, descending')
    expect(order(made.store)).toEqual(['A', 'genes', 'C', 'B'])
    expect(lastLine(made.settings)).toBe('sorted 3 tracks by stage, descending')
    run(items(made, 'stage'), 'Put the tracks back in their order')
    expect(order(made.store)).toEqual(['A', 'genes', 'B', 'C'])
    expect(lastLine(made.settings)).toBe('put 3 tracks back in their order')
    expect(labels(items(made, 'stage'))).toContain('Sort the tracks by it')
  })

  it('colours the tracks holding it, each in its value’s colour, with a line to undo', () => {
    const made = described(TRACKS)
    const before = made.store.entries.map((entry) => entry.style.colour)
    run(items(made, 'biosample'), 'Colour the tracks by it')
    const colour = (id: string): string | undefined => made.store.byId(id)?.style.colour
    expect(colour('A')).toBe(colour('C'))
    expect(colour('A')).not.toBe(colour('B'))
    expect(colour('genes')).toBe(before[1])
    expect(lastLine(made.settings)).toBe('coloured 3 tracks by biosample')
    undoLast(made.settings)
    expect(made.store.entries.map((entry) => entry.style.colour)).toEqual(before)
  })

  it('groups the tracks by it, a group per value named by the value, each one run of lanes', () => {
    const made = described(TRACKS)
    run(items(made, 'biosample'), 'Group the tracks by it')
    const group = (id: string): string | undefined => made.store.byId(id)?.style.group
    expect([group('A'), group('B'), group('C'), group('genes')]).toEqual(['K562', 'HepG2', 'K562', ''])
    const lanes = order(made.store).filter((id) => id !== 'genes')
    expect(lanes).toEqual(['B', 'A', 'C'])
    expect(lastLine(made.settings)).toBe('grouped 3 tracks by biosample')
    undoLast(made.settings)
    expect([group('A'), group('B'), group('C')]).toEqual(['', '', ''])
    expect(order(made.store)).toEqual(['A', 'genes', 'B', 'C'])
  })
})

describe('showing, ticking and drawing by a value', () => {
  it('hides the tracks of a value, and shows them again, its switch saying which', () => {
    const made = described(TRACKS)
    run(items(made, 'biosample'), 'K562 · 2', 'Show the tracks of')
    expect(made.store.entries.map((entry) => [entry.id, entry.visible])).toEqual([
      ['A', false],
      ['genes', true],
      ['B', true],
      ['C', false],
    ])
    expect(item(items(made, 'biosample'), 'K562 · 2', 'Show the tracks of').checked).toBe(false)
    run(items(made, 'biosample'), 'K562 · 2', 'Show the tracks of')
    expect(made.store.entries.every((entry) => entry.visible)).toBe(true)
  })

  it('ticks the tracks of a value, instead of what was ticked', () => {
    const made = described(TRACKS)
    made.store.tick(['B'])
    run(items(made, 'biosample'), 'K562 · 2', 'Tick the tracks of')
    expect([...made.store.ticked].sort()).toEqual(['A', 'C'])
  })

  it('draws the attribute beside the names, or stops drawing it', () => {
    const made = described(TRACKS)
    const drawn = (): string[] => made.settings.drawnFor(attributeHolders(made.store, made.settings))
    expect(drawn()).toEqual(['biosample', 'stage'])
    run(items(made, 'biosample'), 'Draw it beside the names')
    expect(drawn()).toEqual(['stage'])
    run(items(made, 'biosample'), 'Draw it beside the names')
    expect(drawn()).toEqual(['stage', 'biosample'])
  })
})

describe('naming from attributes', () => {
  it('opens the template over the tracks, starting from the attributes drawn', () => {
    const made = described(TRACKS)
    run(items(made, 'biosample'), 'Name the tracks from attributes…')
    expect(dialogTitle()).toBe('Name the tracks from attributes')
    expect(document.querySelector<HTMLInputElement>('input.attribute-template')?.value).toBe('{biosample} · {stage}')
  })

  it('opens the template over the maps, starting from this attribute', () => {
    const made = described(TRACKS, MAPS)
    run(items(made, 'stage'), 'Name the maps from attributes…')
    expect(dialogTitle()).toBe('Name the maps from attributes')
    expect(document.querySelector<HTMLInputElement>('input.attribute-template')?.value).toBe('{stage}')
  })
})

describe('sorting the maps', () => {
  it('reorders the deck in the legend’s order, the maps without it after, with a line to undo', () => {
    const made = described(TRACKS, MAPS)
    run(items(made, 'stage'), 'Sort the maps by it')
    expect(made.deck.maps.map((map) => map.label)).toEqual(['early', 'late', 'none'])
    expect(lastLine(made.settings)).toBe('sorted 2 maps by stage')
    undoLast(made.settings)
    expect(made.deck.maps.map((map) => map.label)).toEqual(['late', 'early', 'none'])
  })
})

describe('the column’s verbs', () => {
  it('opens the table on the attribute’s column', () => {
    const made = described(TRACKS)
    run(items(made, 'stage'), 'Edit the table…')
    const cell = document.querySelector<HTMLElement>('.attribute-table-modal td.attribute-cell.is-active')
    expect(cell?.dataset['col']).toBe('1')
    expect(document.activeElement).toBe(cell)
  })

  it('renames the attribute on every track and map from a dialog where Enter applies', () => {
    const made = described(TRACKS, [{ uri: 'https://example.org/data/m.mcool', attributes: { biosample: 'K562' } }])
    run(items(made, 'biosample'), 'Rename…')
    expect(dialogTitle()).toBe('Rename biosample')
    const field = document.querySelector<HTMLInputElement>('.attribute-dialog input.input') as HTMLInputElement
    expect(field.value).toBe('biosample')
    expect(document.activeElement).toBe(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'biosample'.length])
    field.value = 'cell line'
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    field.dispatchEvent(enter)
    // Kept from whatever the focus goes back to, which would take it as a press.
    expect(enter.defaultPrevented).toBe(true)
    expect(dialogTitle()).toBeNull()
    expect(['A', 'B', 'C'].map((id) => valueOn(made.store, id, 'cell line'))).toEqual(['K562', 'HepG2', 'K562'])
    expect(made.store.entries.some((entry) => attributeOf(entry.attributes, 'biosample') !== undefined)).toBe(false)
    expect(made.settings.mapAttributesOf('https://example.org/data/m.mcool')).toEqual({ 'cell line': 'K562' })
    expect(lastLine(made.settings)).toBe('renamed biosample to cell line')
    undoLast(made.settings)
    expect(['A', 'B', 'C'].map((id) => valueOn(made.store, id, 'biosample'))).toEqual(['K562', 'HepG2', 'K562'])
    expect(made.settings.mapAttributesOf('https://example.org/data/m.mcool')).toEqual({ biosample: 'K562' })
  })

  it('keeps a renamed column where it was in the table', () => {
    const made = described(TRACKS)
    run(items(made, 'biosample'), 'Rename…')
    const field = document.querySelector<HTMLInputElement>('.attribute-dialog input.input') as HTMLInputElement
    field.value = 'cell line'
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    run(items(made, 'stage'), 'Edit the table…')
    const heads = all<HTMLElement>(document.body, '.attribute-column-name').map((node) => node.textContent)
    expect(heads).toEqual(['cell line', 'stage'])
  })

  it('renames nothing when the dialog is cancelled', () => {
    const made = described(TRACKS)
    run(items(made, 'biosample'), 'Rename…')
    const field = document.querySelector<HTMLInputElement>('.attribute-dialog input.input') as HTMLInputElement
    field.value = 'cell line'
    all<HTMLButtonElement>(document.body, '.attribute-dialog .modal-actions button')
      .find((button) => button.textContent === 'cancel')
      ?.click()
    expect(dialogTitle()).toBeNull()
    expect(valueOn(made.store, 'A', 'biosample')).toBe('K562')
    expect(lastLine(made.settings)).toBeNull()
  })

  it('removes the attribute from every track and map, with a line to undo', () => {
    const made = described(TRACKS, [{ uri: 'https://example.org/data/m.mcool', attributes: { biosample: 'K562', stage: '5m' } }])
    run(items(made, 'biosample'), 'Remove')
    expect(made.store.entries.some((entry) => attributeOf(entry.attributes, 'biosample') !== undefined)).toBe(false)
    expect(made.settings.mapAttributesOf('https://example.org/data/m.mcool')).toEqual({ stage: '5m' })
    expect(lastLine(made.settings)).toBe('removed biosample from 4 tracks and maps')
    undoLast(made.settings)
    expect(['A', 'B', 'C'].map((id) => valueOn(made.store, id, 'biosample'))).toEqual(['K562', 'HepG2', 'K562'])
    expect(made.settings.mapAttributesOf('https://example.org/data/m.mcool')).toEqual({ biosample: 'K562', stage: '5m' })
  })
})
