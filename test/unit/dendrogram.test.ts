// @dev-feature dendrogram
/**
 * A metagenome's dendrograms (§8.12): the trees as the file stores them,
 * checked against its tables; their leaves placed on a block's cells at every
 * level, with and without the reader's order; the brackets a lane draws; and
 * Newick, held to what metacooler writes.
 *
 * One small file throughout, its trees written out by hand: three genomes, the
 * third with a name Newick has to quote, and seven contigs, two or three to a
 * genome. The Newick it should give is metacooler's own
 * (`Dendrogram.to_newick`, run over the same four trees), so the export is held
 * to the reference rather than to itself.
 */

import { describe, expect, it } from 'vitest'

import {
  dendrogramEntry,
  dendrogramId,
  dendrogramsFrom,
  formatG,
  inOrder,
  isTreeSource,
  leafAt,
  namesInOrder,
  newickNumber,
  newickOf,
  placeTrees,
  treeCellsSummary,
  treeLinks,
  treeSummary,
  type Dendrograms,
  type TreeTables,
} from '../../src/annotations/dendrogram'
import { MetadataIndex } from '../../src/annotations/metaIndex'
import type { MetaAxisRun, MetaBlock } from '../../src/annotations/metadata'
import { readDendrograms, type DendrogramsPayload } from '../../src/metacooler/dendrograms'
import type { Hdf5Handle } from '../../src/h5/api'
import type { Table } from '../../src/types'

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

const GENOMES = ['MAG_1', 'MAG_2', 'bin 3']
const CONTIGS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']
const GENOME_OF = [0, 0, 0, 1, 1, 2, 2]
/** Four kilobases each, at 1 kb bins: contig `i` is bins `4i … 4i + 3`. */
const BINSIZE = 1000

/**
 * The tree of the genomes — `bin 3` joining the other two at 2 — and a tree of
 * each genome's contigs, every one with its leaves in the order it draws them.
 */
function payload(overrides: Partial<DendrogramsPayload> = {}): DendrogramsPayload {
  return {
    parameters: JSON.stringify({ method: 'average', distance: '-log10 normalized contact' }),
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

const TABLES: TreeTables = {
  genomes: GENOMES.length,
  contigs: CONTIGS.length,
  genomeOfContig: (row) => GENOME_OF[row] ?? -1,
}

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

/** The open file's index, its trees read. */
function index(trees: DendrogramsPayload | null = payload()): MetadataIndex {
  const made = new MetadataIndex({
    genomes: table({ name: GENOMES, length: Float64Array.from([12000, 8000, 8000]) }),
    contigs: table({
      name: CONTIGS,
      length: Float64Array.from(CONTIGS.map(() => 4000)),
      genome_id: Float64Array.from(GENOME_OF),
    }),
    binsize: BINSIZE,
    binColumns: [],
    onChange: () => {},
  })
  made.setDendrograms(trees)
  return made
}

const read = (): Dendrograms => dendrogramsFrom(payload(), TABLES)

/** A genome-level axis of whole genomes, in the order given. */
function genomeAxis(names: string[]): MetaBlock {
  return {
    level: 'genome',
    runs: names.map((label, at) => ({ label, start: at, end: at + 1 })),
    cells: names.length,
    blockStart: 0,
    binsPerCell: 1,
  }
}

/** A bin-level axis of whole contigs, in the order given, `per` bins a cell. */
function binAxis(contigs: number[], per = 1): MetaBlock {
  const runs: MetaAxisRun[] = []
  let at = 0
  for (const contig of contigs) {
    const cells = Math.ceil(4 / per)
    runs.push({ label: CONTIGS[contig], start: at, end: at + cells, unitBin: contig * 4, unitStart: contig * 4 })
    at += cells
  }
  return { level: 'bin', runs, cells: at, blockStart: 0, binsPerCell: per }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

describe('the trees, read and checked against the tables', () => {
  it('reads the tree of the genomes and one tree of each genome’s contigs', () => {
    const trees = read()
    expect(trees.refused).toBe(0)
    expect(trees.method).toBe('average')
    expect(Array.from(trees.genomes!.units)).toEqual([2, 0, 1])
    expect(trees.contigs.map((tree) => tree.genome)).toEqual([0, 1, 2])
    // A genome's leaf and a contig's tree and leaf, by row.
    expect(Array.from(trees.genomeLeaf)).toEqual([1, 2, 0])
    expect(Array.from(trees.contigTree)).toEqual([0, 0, 0, 1, 1, 2, 2])
    expect(Array.from(trees.contigLeaf)).toEqual([1, 0, 2, 0, 1, 1, 0])
  })

  it('knows each tree’s root, its order, and where each leaf first joins', () => {
    const genomes = read().genomes!
    expect(genomes.top).toBe(2)
    expect(Array.from(genomes.order)).toEqual([0, 1, 2])
    expect(Array.from(genomes.place)).toEqual([0, 1, 2])
    // bin 3 joins at the root; MAG_1 and MAG_2 join each other at 1.
    expect(Array.from(genomes.joins)).toEqual([2, 1, 1])
  })

  it('draws the leaves in the order the merges put them, whatever their ids', () => {
    // The same tree of the genomes with its two merges' sides swapped: the
    // root's left side is now the pair, so bin 3 is drawn last.
    const swapped = dendrogramsFrom(
      payload({ left: Int32Array.from([2, 3, 0, 3, 0, 0]), right: Int32Array.from([1, 0, 1, 2, 1, 1]) }),
      TABLES,
    ).genomes!
    expect(Array.from(swapped.order)).toEqual([2, 1, 0])
    expect(Array.from(swapped.place)).toEqual([2, 1, 0])
  })

  it('leaves out, and counts, a tree that does not hold together', () => {
    const cases: Array<[string, Partial<DendrogramsPayload>]> = [
      // MAG_1's tree holding c4, a contig of MAG_2.
      ['a contig of another genome', { unit: Int32Array.from([2, 0, 1, 1, 0, 3, 3, 4, 6, 5]) }],
      ['a row past its table', { unit: Int32Array.from([2, 0, 9, 1, 0, 2, 3, 4, 6, 5]) }],
      ['a leaf twice', { unit: Int32Array.from([2, 0, 0, 1, 0, 2, 3, 4, 6, 5]) }],
      ['a node merged twice', { right: Int32Array.from([2, 1, 1, 2, 1, 1]) }],
      ['a merge of a later merge', { left: Int32Array.from([1, 0, 4, 3, 0, 0]) }],
      ['a height that is no number', { height: Float64Array.from([1, Number.NaN, 0.5, 1.5, 0.7, 3.3e-5]) }],
      ['a genome past the table', { genome: Int32Array.from([-1, 0, 1, 7]) }],
    ]
    for (const [why, override] of cases) {
      const trees = dendrogramsFrom(payload(override), TABLES)
      expect(trees.refused, why).toBe(1)
      expect((trees.genomes === null ? 0 : 1) + trees.contigs.length, why).toBe(3)
    }
  })

  it('reads one tree of a genome’s contigs, and leaves out a second', () => {
    const twice = dendrogramsFrom(payload({ genome: Int32Array.from([-1, 0, 0, 2]) }), TABLES)
    expect(twice.refused).toBe(1)
    expect(twice.contigs.map((tree) => tree.genome)).toEqual([0, 2])
  })

  it('reads nothing from offsets that do not cut the columns', () => {
    const trees = dendrogramsFrom(payload({ leafOffset: Float64Array.from([0, 3, 6, 8, 11]) }), TABLES)
    expect(trees.refused).toBe(4)
    expect(trees.genomes).toBeNull()
    expect(trees.contigs).toEqual([])
  })

  it('names no method when the parameters do not', () => {
    expect(dendrogramsFrom(payload({ parameters: '{}' }), TABLES).method).toBeNull()
    expect(dendrogramsFrom(payload({ parameters: 'not JSON' }), TABLES).method).toBeNull()
  })
})

describe('the reader of /dendrograms', () => {
  /** A handle onto a file holding exactly these columns. */
  function handle(columns: Record<string, number[]>, attrs: Record<string, unknown> = {}): Hdf5Handle {
    const has = (path: string): boolean => path === 'dendrograms' || path in columns
    return {
      has,
      attrsAt: () => attrs,
      readNumeric: (path: string) => Float64Array.from(columns[path]),
    } as unknown as Hdf5Handle
  }
  const COLUMNS = {
    'dendrograms/table/genome': [-1],
    'dendrograms/indexes/leaf_offset': [0, 2],
    'dendrograms/indexes/merge_offset': [0, 1],
    'dendrograms/leaves/unit': [1, 0],
    'dendrograms/merges/left': [0],
    'dendrograms/merges/right': [1],
    'dendrograms/merges/height': [0.25],
  }

  it('reads every column, typed, with the parameters', () => {
    const read = readDendrograms(handle(COLUMNS, { parameters: '{"method": "single"}' }))!
    expect(read.parameters).toBe('{"method": "single"}')
    expect(read.genome).toBeInstanceOf(Int32Array)
    expect(Array.from(read.unit)).toEqual([1, 0])
    expect(Array.from(read.height)).toEqual([0.25])
  })

  it('reads nothing from a group that is not there, or is missing a column', () => {
    expect(readDendrograms({ has: () => false } as unknown as Hdf5Handle)).toBeNull()
    const { ['dendrograms/merges/height']: _, ...cut } = COLUMNS
    expect(readDendrograms(handle(cut))).toBeNull()
  })

  it('reads the parameters as none where the attribute is not text', () => {
    expect(readDendrograms(handle(COLUMNS))!.parameters).toBe('{}')
  })
})

// ---------------------------------------------------------------------------
// On the block
// ---------------------------------------------------------------------------

describe('the tree of the genomes on a block', () => {
  it('stands each leaf over its genome, and says the map is in another order', () => {
    const cells = placeTrees(read(), 'genomes', genomeAxis(['MAG_1', 'MAG_2', 'bin 3']), index())
    expect(Array.from(cells.cellLeaf)).toEqual([1, 2, 0])
    expect(cells.crossed).toBe(1)
    expect(treeCellsSummary(cells)).toBe('3 genomes · not in the map’s order')
    // MAG_1 and MAG_2 at half the root, then bin 3 with the pair at the root —
    // the bracket from bin 3 at the right back to the pair's middle, crossing.
    expect(cells.links).toEqual([
      { left: 0.5, right: 1.5, height: 0.5, leftBase: 0, rightBase: 0 },
      { left: 2.5, right: 1, height: 1, leftBase: 0, rightBase: 0.5 },
    ])
  })

  it('crosses nothing on a map in the tree’s order', () => {
    const cells = placeTrees(read(), 'genomes', genomeAxis(['bin 3', 'MAG_1', 'MAG_2']), index())
    expect(cells.crossed).toBe(0)
    expect(inOrder(cells.trees[0])).toBe(true)
    expect(treeCellsSummary(cells)).toBe('3 genomes')
    expect(cells.links[1]).toEqual({ left: 0.5, right: 2, height: 1, leftBase: 0, rightBase: 0.5 })
  })

  it('draws the tree of the genomes on the screen, at the heights of the whole', () => {
    // MAG_2 off the picture: its merge with MAG_1 is MAG_1, which joins bin 3
    // at the root from the ground.
    const cells = placeTrees(read(), 'genomes', genomeAxis(['bin 3', 'MAG_1']), index())
    expect(cells.links).toEqual([{ left: 0.5, right: 1.5, height: 1, leftBase: 0, rightBase: 0 }])
    expect(treeCellsSummary(cells)).toBe('2 of 3 genomes')
  })

  it('stands a genome over every cell of its contigs on a finer block', () => {
    // MAG_2's contigs, then MAG_1's: eight cells and twelve.
    const cells = placeTrees(read(), 'genomes', binAxis([3, 4, 0, 1, 2]), index())
    expect(cells.trees[0].from[2]).toBe(0)
    expect(cells.trees[0].to[2]).toBe(8)
    expect(cells.trees[0].from[1]).toBe(8)
    expect(cells.trees[0].to[1]).toBe(20)
    expect(cells.links).toEqual([{ left: 14, right: 4, height: 0.5, leftBase: 0, rightBase: 0 }])
  })

  it('finds the leaf a cell is, and none off the trees', () => {
    const cells = placeTrees(read(), 'genomes', genomeAxis(['bin 3', 'MAG_1', 'MAG_2']), index())
    expect(leafAt(cells, 1)).toEqual({ tree: read().genomes, leaf: 1 })
    expect(leafAt(cells, 3)).toBeNull()
    expect(leafAt(cells, -1)).toBeNull()
  })
})

describe('the trees of the contigs on a block', () => {
  it('stands each leaf over its contig’s cells, a tree to a genome', () => {
    const cells = placeTrees(read(), 'contigs', binAxis([0, 1, 2, 3, 4]), index())
    expect(cells.trees.map((placed) => placed.tree.genome)).toEqual([0, 1])
    // c1, c2 and c3 in the file's order; MAG_1's tree draws c2 first.
    expect(cells.crossed).toBe(1)
    expect(treeCellsSummary(cells)).toBe('5 contigs · 2 genomes · 1 not in the map’s order')
    expect(cells.links).toContainEqual({ left: 14, right: 18, height: 1, leftBase: 0, rightBase: 0 })
  })

  it('crosses nothing once the contigs are in their trees’ order', () => {
    const cells = placeTrees(read(), 'contigs', binAxis([1, 0, 2, 3, 4]), index())
    expect(cells.crossed).toBe(0)
    expect(treeCellsSummary(cells)).toBe('5 contigs · 2 genomes')
  })

  it('stands a cell several contigs share for the one the tree draws first', () => {
    // c1 and c2 pooled into one cell, labelled c1 as the file has it first; the
    // reader's order put the cell where it ranks c2, which MAG_1's tree draws
    // first — so the cell is c2's leaf, and c3 after it crosses nothing.
    const runs: MetaAxisRun[] = [
      { label: 'c1', start: 0, end: 1, unitBin: 0, merged: [{ label: 'c1' }, { label: 'c2' }] },
      { label: 'c3', start: 1, end: 2, unitBin: 8 },
    ]
    const block: MetaBlock = { level: 'bin', runs, cells: 2, blockStart: 0, binsPerCell: 8 }
    const cells = placeTrees(read(), 'contigs', block, index())
    expect(Array.from(cells.cellLeaf)).toEqual([0, 2])
    expect(cells.crossed).toBe(0)
    expect(treeCellsSummary(cells)).toBe('2 of 3 contigs · 1 genome')
  })

  it('takes the first of a shared cell’s contigs where none other is in its tree', () => {
    const runs: MetaAxisRun[] = [{ label: 'c3', start: 0, end: 1, unitBin: 8, merged: [{ label: 'c3' }, { label: 'c4' }] }]
    const block: MetaBlock = { level: 'bin', runs, cells: 1, blockStart: 0, binsPerCell: 8 }
    expect(Array.from(placeTrees(read(), 'contigs', block, index()).cellLeaf)).toEqual([2])
  })

  it('says when the block holds no tree', () => {
    const block: MetaBlock = { level: 'bin', runs: [], cells: 0, blockStart: 0, binsPerCell: 1 }
    expect(treeCellsSummary(placeTrees(read(), 'contigs', block, index()))).toBe('no tree of contigs here')
    expect(treeCellsSummary(placeTrees(read(), 'genomes', block, index()))).toBe('no genome of the tree here')
  })
})

describe('the brackets of one tree', () => {
  it('stands each side on its own height and scales the root to one', () => {
    const cells = placeTrees(read(), 'contigs', binAxis([1, 0, 2]), index())
    expect(treeLinks(cells.trees[0])).toEqual([
      { left: 2, right: 6, height: 1 / 3, leftBase: 0, rightBase: 0 },
      { left: 4, right: 10, height: 1, leftBase: 1 / 3, rightBase: 0 },
    ])
  })

  it('draws a tree whose merges are all at nothing at the top of the lane', () => {
    const flat = dendrogramsFrom(payload({ height: Float64Array.from([1, 2, 0, 0, 0.7, 3.3e-5]) }), TABLES)
    const cells = placeTrees(flat, 'contigs', binAxis([1, 0, 2]), index())
    expect(treeLinks(cells.trees[0]).map((link) => link.height)).toEqual([1, 1])
  })
})

// ---------------------------------------------------------------------------
// Out of the lane
// ---------------------------------------------------------------------------

describe('Newick', () => {
  /** metacooler's `Dendrogram.to_newick` over the same four trees. */
  const METACOOLER = [
    "('bin 3':2,(MAG_1:1,MAG_2:1):1)genomes;",
    '((c2:0.5,c1:0.5):1,c3:1.5)MAG_1;',
    '(c4:0.7,c5:0.7)MAG_2;',
    "(c7:3.3e-05,c6:3.3e-05)'bin 3';",
  ]

  it('writes each tree as metacooler does, quoting a name that needs it', () => {
    const trees = read()
    expect(newickOf(trees.genomes!, (row) => GENOMES[row], 'genomes')).toBe(METACOOLER[0])
    trees.contigs.forEach((tree, at) => {
      expect(newickOf(tree, (row) => CONTIGS[row], GENOMES[tree.genome])).toBe(METACOOLER[at + 1])
    })
  })

  it('writes a table’s trees from the index, one a line', () => {
    const made = index()
    expect(made.newick('genomes')).toBe(`${METACOOLER[0]}\n`)
    expect(made.newick('contigs')).toBe(`${METACOOLER.slice(1).join('\n')}\n`)
    expect(index(null).newick('genomes')).toBeNull()
  })

  it('quotes a name holding a quote by doubling it', () => {
    const tree = read().contigs[1]
    expect(newickOf(tree, (row) => (row === 3 ? "it's" : CONTIGS[row]), 'MAG_2')).toBe("('it''s':0.7,c5:0.7)MAG_2;")
  })

  it('spells a branch length as Python’s .10g does', () => {
    // Each against `format(value, '.10g')`.
    const python: Array<[number, string]> = [
      [5.018473513e-5, '5.018473513e-05'],
      [0.0001, '0.0001'],
      [1e16, '1e+16'],
      [123456789012, '1.23456789e+11'],
      [2 ** -15, '3.051757812e-05'],
      [0.1 + 0.2, '0.3'],
      [1e-7, '1e-07'],
      [9999999999.5, '1e+10'],
      [0, '0'],
      [-0, '-0'],
      [1.5, '1.5'],
    ]
    for (const [value, spelt] of python) expect(formatG(value, 10), String(value)).toBe(spelt)
    // A height a hair above its parent's, from rounding, is a branch of none.
    expect(newickNumber(-1e-17)).toBe('0')
  })

  it('lists a tree’s names left to right', () => {
    expect(namesInOrder(read().genomes!, (row) => GENOMES[row])).toEqual(['bin 3', 'MAG_1', 'MAG_2'])
  })
})

describe('the index’s trees', () => {
  it('puts the map in a tree’s order: the genomes, or each genome’s contigs', () => {
    const made = index()
    expect(made.treeOrder('genomes')).toEqual({ genomes: ['bin 3', 'MAG_1', 'MAG_2'] })
    expect(made.treeOrder('contigs')).toEqual({
      contigs: { MAG_1: ['c2', 'c1', 'c3'], MAG_2: ['c4', 'c5'], 'bin 3': ['c7', 'c6'] },
    })
    expect(index(null).treeOrder('contigs')).toBeNull()
  })

  it('offers a table only where it has a tree', () => {
    expect(index().treeTables()).toEqual(['genomes', 'contigs'])
    expect(index(payload({ genome: Int32Array.from([7, 0, 1, 2]) })).treeTables()).toEqual(['contigs'])
    expect(index(null).treeTables()).toEqual([])
  })

  it('draws a tree row only at a level its table reaches', () => {
    const made = index()
    const genomes = { ...dendrogramEntry('genomes', '#123456'), status: 'ready' as const }
    const contigs = { ...dendrogramEntry('contigs', '#123456'), status: 'ready' as const }
    const overview = genomeAxis(['bin 3', 'MAG_1', 'MAG_2'])
    expect(made.treesFor(genomes, overview)).not.toBeNull()
    expect(made.treesFor(contigs, overview)).toBeNull()
    expect(made.treesFor(contigs, binAxis([1, 0, 2]))).not.toBeNull()
    // A tree is never a column's cells.
    expect(made.cellsFor(genomes, overview)).toBeNull()
  })
})

describe('the rows on the card', () => {
  it('is one row per table, recognisably a tree', () => {
    const entry = dendrogramEntry('contigs', '#123456')
    expect(entry.id).toBe(dendrogramId('contigs'))
    expect(entry.kind).toBe('dendrogram')
    expect(entry.label).toBe('contig trees')
    expect(isTreeSource(entry.source)).toBe(true)
    expect(isTreeSource({ kind: 'metadata', name: 'genomes/length', table: 'genomes', column: 'length' })).toBe(false)
  })

  it('says what the file holds, and nothing for a table it has none of', () => {
    expect(treeSummary(read(), 'genomes')).toBe('3 genomes · average linkage')
    expect(treeSummary(read(), 'contigs')).toBe('7 contigs · 3 genomes · average linkage')
    const none = dendrogramsFrom(payload({ genome: Int32Array.from([7, 0, 1, 2]) }), TABLES)
    expect(treeSummary(none, 'genomes')).toBeNull()
  })
})
