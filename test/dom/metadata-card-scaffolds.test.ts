// @vitest-environment jsdom
// @dev-feature scaffolds
/**
 * The Metadata card's *map by scaffolds* (§8.12): on the row of each of
 * metaTOR's scaffold columns of a map whose contigs have a rank, saying what it
 * does and the contigs it does not turn — and nowhere else.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { MetadataIndex } from '@/annotations/metaIndex'
import { metadataId } from '@/annotations/metadata'
import { AnnotationStore } from '@/annotations/store'
import { resetDevFeatures } from '@/state/devFeatures'
import type { Table } from '@/types'
import { MetadataCard } from '@/ui/MetadataCard'
import { buttonNamed, setUpDom, type DomTeardown } from '../support/dom'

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

/** Three genomes, the pool first; MAG_1's three contigs and MAG_2's two in scaffolds, two of them turned. */
const SCAFFOLDED = {
  name: ['u1', 'a1', 'a2', 'a3', 'b1', 'b2'],
  length: Float64Array.from([1000, 9000, 5000, 4000, 7000, 2000]),
  genome_id: Float64Array.from([0, 1, 1, 1, 2, 2]),
  GC_content: Float64Array.from([0.4, 0.5, 0.5, 0.5, 0.6, 0.6]),
  scaffold: ['', 'MAG_1_scaffold_1', 'MAG_1_scaffold_1', 'MAG_1_scaffold_2', 'MAG_2_scaffold_1', 'MAG_2_scaffold_1'],
  scaffold_rank: Float64Array.from([NaN, 2, 1, 3, 2, 1]),
  scaffold_orientation: Float64Array.from([NaN, -1, 1, 1, -1, 1]),
}

interface Made {
  card: MetadataCard
  orders: number
}

function make(contigs: Record<string, string[] | Float64Array> = SCAFFOLDED, offered = true, turn?: boolean): Made {
  const store = new AnnotationStore(`scaffolds-${Math.random()}.metacool`, { persist: false })
  const index = new MetadataIndex({
    genomes: table({ name: ['__unbinned__', 'MAG_1', 'MAG_2'] }),
    contigs: table(contigs),
    binsize: 1000,
    binColumns: [],
    onChange: () => {},
  })
  const made: Made = { card: null as unknown as MetadataCard, orders: 0 }
  made.card = new MetadataCard({
    store,
    index: () => index,
    level: () => 'contig',
    onExport: () => {},
    ...(offered ? { orderByScaffolds: () => made.orders++ } : {}),
    ...(turn === undefined ? {} : { scaffoldsTurn: () => turn }),
  })
  built.push(made.card)
  document.body.append(made.card.el)
  return made
}

function add(made: Made, value: string): HTMLElement {
  const select = made.card.el.querySelector('select') as HTMLSelectElement
  select.value = value
  buttonNamed(made.card.el, 'add')?.click()
  const [table, column] = value.split('/')
  const id = metadataId(table as 'contigs', column)
  const row = made.card.el.querySelector<HTMLElement>(`.ann-row[data-id="${CSS.escape(id)}"]`)
  if (row === null) throw new Error(`no row ${id}`)
  return row
}

describe('map by scaffolds', () => {
  it('is on the row of each scaffold column, and puts the map in the scaffolds’ order', () => {
    const made = make()
    for (const column of ['scaffold', 'scaffold_rank', 'scaffold_orientation']) {
      const row = add(made, `contigs/${column}`)
      const button = buttonNamed(row, 'map by scaffolds')
      expect(button, column).not.toBeNull()
      button?.click()
    }
    expect(made.orders).toBe(3)
  })

  it('says it does not turn the contigs the scaffolds reverse-complement', () => {
    const made = make()
    const row = add(made, 'contigs/scaffold')
    expect(buttonNamed(row, 'map by scaffolds')?.title).toBe(
      'Put each genome’s contigs in the order of its scaffolds, on every map of this file: each scaffold’s contigs side by side, in its order. Each contig is drawn as the file stores it: the 2 contigs the scaffolds reverse-complement are not turned.',
    )
    // Under the label the tree row's *map by tree* is under.
    expect(buttonNamed(row, 'map by scaffolds')?.parentElement?.textContent).toBe('ordermap by scaffolds')
  })

  // Where the session draws a genome laid out by its edit (§33.4), the press lays
  // each genome out as its scaffolds, and the contigs they turn are turned.
  it('says it turns the contigs the scaffolds reverse-complement, where the session lays the genomes out', () => {
    const made = make(SCAFFOLDED, true, true)
    const row = add(made, 'contigs/scaffold')
    expect(buttonNamed(row, 'map by scaffolds')?.title).toBe(
      'Lay each genome’s contigs out in the order of its scaffolds, on every map of this file: each scaffold’s contigs side by side, in its order, and the 2 contigs the scaffolds reverse-complement turned. A genome edited on its own stage is left as it is; the Map card’s file order puts the others back.',
    )
    buttonNamed(row, 'map by scaffolds')?.click()
    expect(made.orders).toBe(1)
    // A session that does not lay them out keeps the order’s words.
    expect(buttonNamed(add(make(SCAFFOLDED, true, false), 'contigs/scaffold'), 'map by scaffolds')?.title).toContain('are not turned')
  })

  it('is on no other column’s row', () => {
    const made = make()
    const row = add(made, 'contigs/GC_content')
    expect(buttonNamed(row, 'map by scaffolds')).toBeNull()
  })

  it('is on no row where the session keeps no such order', () => {
    const made = make(SCAFFOLDED, false)
    const row = add(made, 'contigs/scaffold_rank')
    expect(buttonNamed(row, 'map by scaffolds')).toBeNull()
  })

  it('is on no row where no contig has a rank', () => {
    const made = make({ ...SCAFFOLDED, scaffold_rank: Float64Array.from([NaN, NaN, NaN, NaN, NaN, NaN]) })
    const row = add(made, 'contigs/scaffold')
    expect(buttonNamed(row, 'map by scaffolds')).toBeNull()
  })
})
