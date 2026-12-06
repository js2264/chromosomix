// @dev-feature scaffolds
/**
 * A metagenome's scaffolds (§8.12): the order metaTOR's `scaffold_rank` puts
 * each genome's contigs in, which *map by scaffolds* makes the reader's order
 * (§7.6), and what it says of the contigs it does not turn.
 */

import { describe, expect, it } from 'vitest'

import { MetadataIndex } from '@/annotations/metaIndex'
import { isScaffoldColumn, scaffoldOrder, scaffoldOrderTitle } from '@/annotations/scaffolds'
import type { Table } from '@/types'

const GENOMES = ['__unbinned__', 'MAG_1', 'MAG_2', 'element_1']

function genomeName(row: number): string | undefined {
  return GENOMES[row]
}

describe('the order of the scaffolds', () => {
  it('puts each scaffolded genome’s contigs in the order of their ranks', () => {
    const order = scaffoldOrder(
      {
        // Genome then length, as metacooler stores them.
        names: ['u1', 'a1', 'a2', 'a3', 'b1', 'b2', 'e1'],
        genomeIds: [0, 1, 1, 1, 2, 2, 3],
        ranks: [NaN, 3, 1, 2, 2, 1, NaN],
        orientations: [NaN, 1, -1, 1, -1, -1, NaN],
      },
      genomeName,
    )
    expect(order).toEqual({ contigs: { MAG_1: ['a2', 'a3', 'a1'], MAG_2: ['b2', 'b1'] }, placed: 5, turned: 3 })
  })

  it('leaves out a genome none of whose contigs has a rank, so its order stays the reader’s', () => {
    const order = scaffoldOrder({ names: ['a1', 'a2', 'e1', 'e2'], genomeIds: [1, 1, 3, 3], ranks: [2, 1, NaN, NaN] }, genomeName)
    expect(Object.keys(order?.contigs ?? {})).toEqual(['MAG_1'])
  })

  it('puts a genome’s contigs without a rank after its ranked ones, in the table’s order, and a tie in it too', () => {
    const order = scaffoldOrder(
      { names: ['a1', 'a2', 'a3', 'a4', 'a5'], genomeIds: [1, 1, 1, 1, 1], ranks: [NaN, 2, NaN, 1, 1] },
      genomeName,
    )
    expect(order?.contigs).toEqual({ MAG_1: ['a4', 'a5', 'a2', 'a1', 'a3'] })
    expect(order?.placed).toBe(3)
  })

  it('places no contig of no genome, and counts no turn without orientations', () => {
    const order = scaffoldOrder(
      { names: ['x', 'a1', 'a2'], genomeIds: [NaN, 1, 1], ranks: [1, 2, 1] },
      genomeName,
    )
    expect(order).toEqual({ contigs: { MAG_1: ['a2', 'a1'] }, placed: 2, turned: 0 })
  })

  it('is nothing where no contig has a rank', () => {
    expect(scaffoldOrder({ names: ['a1', 'a2'], genomeIds: [1, 1], ranks: [NaN, NaN] }, genomeName)).toBeNull()
    expect(scaffoldOrder({ names: [], genomeIds: [], ranks: [] }, genomeName)).toBeNull()
  })
})

describe('the columns that offer it', () => {
  it('are the three contigs columns metaTOR writes, and no genomes column', () => {
    expect(['scaffold', 'scaffold_rank', 'scaffold_orientation'].map((column) => isScaffoldColumn('contigs', column))).toEqual([
      true,
      true,
      true,
    ])
    // The genomes table's count of scaffolds is a column like any other.
    expect(isScaffoldColumn('genomes', 'scaffolds')).toBe(false)
    expect(isScaffoldColumn('genomes', 'scaffold')).toBe(false)
    expect(isScaffoldColumn('contigs', 'GC_content')).toBe(false)
  })
})

describe('what the button says', () => {
  it('says the contigs it does not turn, where the scaffolds turn any', () => {
    const lead =
      'Put each genome’s contigs in the order of its scaffolds, on every map of this file: each scaffold’s contigs side by side, in its order.'
    expect(scaffoldOrderTitle(null)).toBe(lead)
    expect(scaffoldOrderTitle({ turned: 0 })).toBe(lead)
    expect(scaffoldOrderTitle({ turned: 1 })).toBe(
      `${lead} Each contig is drawn as the file stores it: the one contig the scaffolds reverse-complement is not turned.`,
    )
    expect(scaffoldOrderTitle({ turned: 3279 })).toBe(
      `${lead} Each contig is drawn as the file stores it: the 3,279 contigs the scaffolds reverse-complement are not turned.`,
    )
  })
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

function index(contigs: Record<string, string[] | Float64Array>): MetadataIndex {
  return new MetadataIndex({
    genomes: table({ name: GENOMES }),
    contigs: table(contigs),
    binsize: 1000,
    binColumns: [],
    onChange: () => {},
  })
}

describe('the order of a map’s own contigs table', () => {
  it('is read from scaffold_rank, as metacooler annotate stores it: a float, missing as NaN', () => {
    const held = index({
      name: ['u1', 'a1', 'a2', 'b1', 'b2'],
      length: Float64Array.from([1000, 9000, 4000, 7000, 2000]),
      genome_id: Float64Array.from([0, 1, 1, 2, 2]),
      scaffold: ['', 'MAG_1_scaffold_1', 'MAG_1_scaffold_1', 'MAG_2_scaffold_2', 'MAG_2_scaffold_1'],
      scaffold_rank: Float64Array.from([NaN, 2, 1, 2, 1]),
      scaffold_orientation: Float64Array.from([NaN, 1, -1, 1, 1]),
    })
    const order = held.scaffoldOrder()
    expect(order).toEqual({ contigs: { MAG_1: ['a2', 'a1'], MAG_2: ['b2', 'b1'] }, placed: 4, turned: 1 })
    // Read once: the tables are the index's for its life.
    expect(held.scaffoldOrder()).toBe(order)
  })

  it('is nothing for a map metaTOR did not scaffold', () => {
    const held = index({ name: ['a1'], length: Float64Array.from([1000]), genome_id: Float64Array.from([1]) })
    expect(held.scaffoldOrder()).toBeNull()
  })
})
