/**
 * What a store's row says its file is (§8.24, §24.1): `state/store.ts`'s
 * `storeAttributes`, and the `attributes` a row may carry.
 *
 * A catalogue already says what each of its files is, in its columns, and a
 * row opened as a track or a map brings that with it: each non-empty field
 * under its column's label, in the store's order of columns, then every pair
 * of the row's own `attributes` — the key a row carries for what is worth
 * knowing about a file and not worth a facet — that no column has said. A
 * store is a file a stranger writes (a generator, a hand), so the row's own
 * pairs are read as every attribute is, through the same cleaning; what a hub
 * brings is `hub-attributes.test.ts`'s.
 */

import { describe, expect, it } from 'vitest'

import { isRefusal } from '@/state/SessionConfig'
import {
  STORE_KIND,
  STORE_VERSION,
  parseStore,
  storeAttributes,
  type StoreColumn,
  type StoreEntry,
  type StoreFile,
} from '@/state/store'

const COLUMNS: StoreColumn[] = [
  { key: 'biosample', label: 'Biosample' },
  { key: 'target', label: 'Target' },
  { key: 'assay', label: 'Assay' },
  { key: 'lab', label: 'Lab' },
]

/** A row of an ENCODE-like catalogue. */
function row(extra: Partial<StoreEntry> = {}): StoreEntry {
  return { label: 'CTCF in K562', uri: 'ENCFF979PWH.bigWig', kind: 'map', ...extra }
}

/** A store's text with these entries, read, or the test fails on the refusal. */
function parsed(entries: unknown[]): StoreFile {
  const read = parseStore(JSON.stringify({ kind: STORE_KIND, version: STORE_VERSION, name: 'ENCODE', entries }))
  if (isRefusal(read)) throw new Error(`refused: ${read.reason}`)
  return read
}

describe('what a store’s row says its file is', () => {
  it('is each non-empty field under its column’s label, in the order of the columns', () => {
    const attributes = storeAttributes(
      row({ fields: { lab: 'Snyder', target: 'CTCF', biosample: 'K562', assay: '' } }),
      COLUMNS,
    )
    expect(attributes).toEqual({ Biosample: 'K562', Target: 'CTCF', Lab: 'Snyder' })
    expect(Object.keys(attributes ?? {})).toEqual(['Biosample', 'Target', 'Lab'])
  })

  it('names a field by its column’s key where the label says nothing', () => {
    expect(storeAttributes(row({ fields: { lab: 'Snyder' } }), [{ key: 'lab', label: '  ' }])).toEqual({
      lab: 'Snyder',
    })
  })

  it('leaves out a field no column declares, as the table shows none', () => {
    expect(storeAttributes(row({ fields: { biosample: 'K562', md5: '0f3a' } }), COLUMNS)).toEqual({
      Biosample: 'K562',
    })
  })

  it('then adds the row’s own attributes, leaving out a name a column has already said', () => {
    const attributes = storeAttributes(
      row({
        fields: { biosample: 'K562', target: 'CTCF' },
        attributes: { replicate: '2', BIOSAMPLE: 'HepG2', donor: 'A' },
      }),
      COLUMNS,
    )
    expect(attributes).toEqual({ Biosample: 'K562', Target: 'CTCF', replicate: '2', donor: 'A' })
    expect(Object.keys(attributes ?? {})).toEqual(['Biosample', 'Target', 'replicate', 'donor'])
  })

  it('is the row’s own attributes alone when there are no fields', () => {
    expect(storeAttributes(row({ attributes: { replicate: '2' } }), COLUMNS)).toEqual({ replicate: '2' })
  })

  it('cleans a field as any value is cleaned', () => {
    expect(storeAttributes(row({ fields: { biosample: ' K562\tcells ' } }), COLUMNS)).toEqual({
      Biosample: 'K562 cells',
    })
  })

  it('is nothing for a row that says nothing', () => {
    expect(storeAttributes(row(), COLUMNS)).toBeUndefined()
    expect(storeAttributes(row({ fields: { assay: '' } }), COLUMNS)).toBeUndefined()
  })
})

describe('a row’s own attributes, read from the store’s file', () => {
  it('are kept, cleaned as any are: text, numbers and yes-or-no as text, nothing empty', () => {
    const store = parsed([
      {
        label: 'CTCF in K562',
        uri: 'ENCFF979PWH.bigWig',
        attributes: { replicate: 2, ' lab ': ' Snyder ', paired: true, empty: '', nested: { a: 1 } },
      },
    ])
    expect(store.entries[0].attributes).toEqual({ replicate: '2', lab: 'Snyder', paired: 'true' })
  })

  it('add no field to a row whose attributes hold nothing, or are not a record', () => {
    const store = parsed([
      { label: 'one', uri: 'one.bigWig', attributes: { lab: '' } },
      { label: 'two', uri: 'two.bigWig', attributes: 'replicate=2' },
      { label: 'three', uri: 'three.bigWig', attributes: ['K562'] },
      { label: 'four', uri: 'four.bigWig' },
    ])
    expect(store.entries).toHaveLength(4)
    for (const entry of store.entries) expect(entry).not.toHaveProperty('attributes')
  })
})
