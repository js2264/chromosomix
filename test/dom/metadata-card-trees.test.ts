// @vitest-environment jsdom
// @dev-feature dendrogram
/**
 * The Metadata card's trees (§8.12): what its drop-down offers of a file's
 * `/dendrograms`, at which level, and the row a tree gets — what it says, the
 * map put in its order, its Newick, and where its lane goes.
 *
 * The file of `test/unit/dendrogram.test.ts`: three genomes, seven contigs, the
 * tree of the genomes and one tree of each genome's contigs.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { dendrogramEntry, dendrogramId, type TreeTable } from '@/annotations/dendrogram'
import { MetadataIndex } from '@/annotations/metaIndex'
import type { MetaLevel } from '@/annotations/metadata'
import { AnnotationStore } from '@/annotations/store'
import type { AnnotationEntry } from '@/annotations/types'
import type { DendrogramsPayload } from '@/metacooler/dendrograms'
import { resetDevFeatures } from '@/state/devFeatures'
import type { Table } from '@/types'
import { MetadataCard } from '@/ui/MetadataCard'
import { all, buttonNamed, setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
const built: MetadataCard[] = []

beforeEach(() => {
  teardown = setUpDom()
  sessionStorage.clear()
  resetDevFeatures(true)
})

afterEach(() => {
  for (const card of built.splice(0, built.length)) card.destroy()
  teardown()
  sessionStorage.clear()
  resetDevFeatures(null)
})

function table(columns: Record<string, string[] | Float64Array>): Table {
  const names = Object.keys(columns)
  const length = names.length === 0 ? 0 : (columns[names[0]] as ArrayLike<unknown>).length
  return {
    length,
    columns: names,
    data: columns as Table['data'],
    get: (column, row) => (columns[column] as ArrayLike<string | number>)?.[row],
    strings: (column) => columns[column] as string[],
    numbers: (column) => Array.from(columns[column] as ArrayLike<number>, Number),
  }
}

function payload(overrides: Partial<DendrogramsPayload> = {}): DendrogramsPayload {
  return {
    parameters: '{"method": "average"}',
    genome: Int32Array.from([-1, 0, 1, 2]),
    leafOffset: Float64Array.from([0, 3, 6, 8, 10]),
    mergeOffset: Float64Array.from([0, 2, 4, 5, 6]),
    unit: Int32Array.from([2, 0, 1, 1, 0, 2, 3, 4, 6, 5]),
    left: Int32Array.from([1, 0, 0, 3, 0, 0]),
    right: Int32Array.from([2, 3, 1, 2, 1, 1]),
    height: Float64Array.from([1, 2, 0.5, 1.5, 0.7, 3.3e-5]),
    ...overrides,
  }
}

interface Made {
  store: AnnotationStore
  card: MetadataCard
  index: MetadataIndex
  ordered: TreeTable[]
  exported: AnnotationEntry[]
}

/**
 * A card over the file at one level. `trees` is what the reader sent: a
 * payload, `null` for a file with none, or `'unread'` for before it answered.
 */
function make(level: MetaLevel | null, trees: DendrogramsPayload | null | 'unread' = payload()): Made {
  const store = new AnnotationStore(`trees-${Math.random()}.metacool`, { persist: false })
  const index = new MetadataIndex({
    genomes: table({ name: ['MAG_1', 'MAG_2', 'bin 3'], completeness: Float64Array.from([98.1, 74.2, 51]) }),
    contigs: table({
      name: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'],
      length: Float64Array.from([4000, 4000, 4000, 4000, 4000, 4000, 4000]),
      genome_id: Float64Array.from([0, 0, 0, 1, 1, 2, 2]),
    }),
    binsize: 1000,
    binColumns: [],
    onChange: () => {},
  })
  if (trees !== 'unread') index.setDendrograms(trees)
  const ordered: TreeTable[] = []
  const exported: AnnotationEntry[] = []
  const card = new MetadataCard({
    store,
    index: () => index,
    level: () => level,
    onExport: (entry) => exported.push(entry),
    orderByTree: (table) => ordered.push(table),
  })
  built.push(card)
  document.body.append(card.el)
  return { store, card, index, ordered, exported }
}

function options(card: MetadataCard): Array<{ value: string; label: string; enabled: boolean }> {
  return all<HTMLOptionElement>(card.el, 'option').map((option) => ({
    value: option.value,
    label: (option.textContent ?? '').trim(),
    enabled: !option.disabled,
  }))
}

function add(made: Made, value: string): void {
  const select = made.card.el.querySelector('select') as HTMLSelectElement
  select.value = value
  buttonNamed(made.card.el, 'add')?.click()
}

/** The row of one entry, by its id. */
function rowOf(made: Made, id: string): HTMLElement {
  const row = made.card.el.querySelector<HTMLElement>(`.ann-row[data-id="${CSS.escape(id)}"]`)
  if (row === null) throw new Error(`no row ${id}`)
  return row
}

describe('what the drop-down offers of the trees', () => {
  it('offers each table the file has a tree of, under its own heading', () => {
    const made = make('bin')
    const trees = options(made.card).filter((option) => option.value.startsWith('dendrograms/'))
    expect(trees).toEqual([
      { value: 'dendrograms/genomes', label: 'genome tree', enabled: true },
      { value: 'dendrograms/contigs', label: 'contig trees', enabled: true },
    ])
    expect(made.card.el.querySelector('optgroup[label="dendrograms"]')).not.toBeNull()
  })

  it('greys the contigs’ trees where a cell is a genome, and says so', () => {
    const made = make('genome')
    const trees = options(made.card).filter((option) => option.value.startsWith('dendrograms/'))
    expect(trees.map((option) => option.enabled)).toEqual([true, false])
    expect(made.card.el.textContent).toContain('the contig trees are out of reach here')
  })

  it('offers no tree of a file that has none', () => {
    const made = make('bin', null)
    expect(options(made.card).some((option) => option.value.startsWith('dendrograms/'))).toBe(false)
    expect(made.card.el.querySelector('optgroup[label="dendrograms"]')).toBeNull()
  })

  it('offers only the tables whose trees hold together', () => {
    // The tree of the genomes names a fourth genome: it is left out, and the
    // trees of the contigs are offered alone.
    const made = make('bin', payload({ unit: Int32Array.from([2, 0, 3, 1, 0, 2, 3, 4, 6, 5]) }))
    const trees = options(made.card).filter((option) => option.value.startsWith('dendrograms/'))
    expect(trees.map((option) => option.value)).toEqual(['dendrograms/contigs'])
  })
})

describe('a tree’s row', () => {
  it('says what the file holds, where it comes from, and greys its option once added', () => {
    const made = make('bin')
    add(made, 'dendrograms/genomes')
    const row = rowOf(made, dendrogramId('genomes'))
    expect((row.querySelector('.ann-name') as HTMLInputElement).value).toBe('genome tree')
    expect(row.textContent).toContain('3 genomes · average linkage')
    expect(row.textContent).toContain('/dendrograms · genomes')
    const option = options(made.card).find((each) => each.value === 'dendrograms/genomes')
    expect(option).toEqual({ value: 'dendrograms/genomes', label: 'genome tree — added', enabled: false })
    expect(made.store.byId(dendrogramId('genomes'))?.status).toBe('ready')
  })

  it('puts the map in the tree’s order, and saves the trees as Newick', () => {
    const made = make('bin')
    add(made, 'dendrograms/contigs')
    const row = rowOf(made, dendrogramId('contigs'))
    buttonNamed(row, 'map by tree')?.click()
    expect(made.ordered).toEqual(['contigs'])
    buttonNamed(row, 'Newick')?.click()
    expect(made.exported.map((entry) => entry.id)).toEqual([dendrogramId('contigs')])
  })

  it('puts the contigs’ trees against the map, under the tree of the genomes', () => {
    const made = make('bin')
    add(made, 'dendrograms/genomes')
    add(made, 'dendrograms/contigs')
    // A lane is nearer the map the earlier it is in the list.
    expect(made.store.entries.map((entry) => entry.id)).toEqual([dendrogramId('contigs'), dendrogramId('genomes')])
    // Added the other way round, the order is the same.
    const other = make('bin')
    add(other, 'dendrograms/contigs')
    add(other, 'dendrograms/genomes')
    expect(other.store.entries.map((entry) => entry.id)).toEqual([dendrogramId('contigs'), dendrogramId('genomes')])
  })

  it('says a tree is not drawn at a level its table does not reach', () => {
    const made = make('genome')
    // A row kept from a finer view: the trees of the contigs, on an overview.
    const entry = dendrogramEntry('contigs', '#0072b2')
    made.store.begin({ ...entry })
    made.card.refresh()
    expect(rowOf(made, entry.id).textContent).toContain('not drawn here — a cell of this view is one genome')
  })

  it('waits for the trees, and says so where the file has none', () => {
    const unread = make('bin', 'unread')
    // A row restored with the tab, seated before the trees are read.
    const entry = dendrogramEntry('genomes', '#0072b2')
    unread.store.begin({ ...entry })
    unread.card.refresh()
    expect(rowOf(unread, entry.id).textContent).toContain('reading the trees…')
    unread.index.setDendrograms(null)
    unread.card.refresh()
    expect(rowOf(unread, entry.id).textContent).toContain('this map has no /dendrograms · genomes')
  })

  it('counts the trees the file holds that do not hold together', () => {
    // MAG_2's tree holding c6, a contig of bin 3.
    const made = make('bin', payload({ unit: Int32Array.from([2, 0, 1, 1, 0, 2, 3, 5, 6, 5]) }))
    add(made, 'dendrograms/contigs')
    expect(rowOf(made, dendrogramId('contigs')).textContent).toContain(
      '1 of the file’s trees do not hold together against its tables, and are not drawn',
    )
  })
})

describe('the row without an order to put the map in', () => {
  it('offers the export alone', () => {
    const store = new AnnotationStore(`trees-${Math.random()}.metacool`, { persist: false })
    const index = make('bin').index
    const card = new MetadataCard({ store, index: () => index, level: () => 'bin', onExport: vi.fn() })
    built.push(card)
    document.body.append(card.el)
    const select = card.el.querySelector('select') as HTMLSelectElement
    select.value = 'dendrograms/genomes'
    buttonNamed(card.el, 'add')?.click()
    const row = card.el.querySelector<HTMLElement>('.ann-row') as HTMLElement
    expect(buttonNamed(row, 'map by tree')).toBeNull()
    expect(buttonNamed(row, 'Newick')).not.toBeNull()
  })
})
