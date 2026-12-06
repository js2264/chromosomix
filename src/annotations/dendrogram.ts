/**
 * A metagenome's dendrograms, as lanes beside the map (§8.12).
 *
 * metacooler clusters a map's genomes, and each genome's contigs, by their
 * contacts (`metacooler dendrogram`, and metaTOR's pipeline by default) and
 * stores the trees in the map. A tree is a statement about the map's own units
 * — which genomes, which contigs of one genome, are close in contact space —
 * so it is drawn where the other statements about those units are: as a lane
 * of the Metadata card, indexed by the map's cells, under the same level rule
 * (§8.12). The tree of the genomes draws on every view, a genome being exact on
 * its contigs and its bins; the trees of the contigs draw where a cell is a
 * contig or a bin, one over each genome's contigs, and are refused on a
 * genome × genome overview, where a cell is a whole genome.
 *
 * **The leaves stand where the map puts their units.** A leaf is drawn at the
 * middle of the cells its genome or contig covers on the axis, so the tree is
 * registered with the map whatever order the axis is in — and it is the axis
 * that decides, never the tree: in the file's order a tree's branches cross,
 * which is the honest picture of a tree whose leaves are not neighbours on the
 * map, and *order the map by this tree* (the reader's order, §7.6) is what
 * makes them neighbours. A unit with no cell in the block takes no leaf — off
 * the picture, or a contig too small for a cell of its own, pooled with others
 * into one that stands for the one of them the tree draws first — and the tree
 * is drawn over the leaves that are there: a merge with one side missing is
 * the side that is there, so what is drawn is the tree of what is on screen,
 * at the heights of the whole one.
 *
 * **Heights are each tree's own**, from its leaves at the map's edge (height 0)
 * to its root at the lane's far edge: one tree fills its lane, and each
 * genome's tree of contigs fills its own stretch of it. Heights are distances,
 * `-log10` of a normalised contact (metacooler's `DISTANCE`), so they compare
 * inside one tree and not across two — and pairs of units in no contact are put
 * one above the most distant pair in contact, which is a rule about the top of
 * one tree and nothing else.
 *
 * Everything here is free of DOM and of the reader, so the trees can be tested
 * as arithmetic (`test/unit/dendrogram.test.ts`).
 */

import type { DendrogramsPayload } from '../metacooler/dendrograms'
import { defaultStyle, placementOn, type AnnotationEntry, type MetadataSource } from './types'
import { METADATA_EDGE, METADATA_PREFIX, rowsForCells, type MetaBlock, type MetaRowIndex } from './metadata'

/** The two tables a tree's leaves are rows of: one tree of the genomes, one of each genome's contigs. */
export type TreeTable = 'genomes' | 'contigs'

/** Coarsest first, as the card lists them. */
export const TREE_TABLES: readonly TreeTable[] = ['genomes', 'contigs']

/**
 * The column a tree row's source names.
 *
 * Not a column at all, and spelled so that it cannot be one: an HDF5 name
 * cannot hold a `/`, so no table of any file can carry a column of this name,
 * and a row of the Metadata card restored from storage is recognisably a tree.
 */
export const DENDROGRAM_COLUMN = '/dendrograms'

/** One tree, its leaves numbered in the order they are drawn. */
export interface Tree {
  /** The row of `/genomes` whose contigs these are; `-1` for the tree of the genomes. */
  genome: number
  /** Each leaf's row of its table, by leaf id. */
  units: Int32Array
  /**
   * Merge `k` joins `left[k]` and `right[k]` at `height[k]`: an id below the
   * number of leaves is a leaf, and `n + j` is merge `j` (scipy's linkage).
   */
  left: Int32Array
  right: Int32Array
  height: Float64Array
  /** The tallest merge: the root, for every linkage metacooler offers. */
  top: number
  /** Leaf ids left to right, as the tree draws them. */
  order: Int32Array
  /** Each leaf's place in {@link order}, by leaf id. */
  place: Int32Array
  /** Each leaf's first merge's height: where it joins its nearest neighbours. */
  joins: Float64Array
}

/** A map's trees, checked against its tables. */
export interface Dendrograms {
  /** The tree of the genomes, or `null` where the file has none. */
  genomes: Tree | null
  /** One per genome that has one, in the order of `/genomes`. */
  contigs: readonly Tree[]
  /** The linkage metacooler used (`average`, …), from the group's parameters. */
  method: string | null
  /**
   * Trees in the file that do not hold together against the tables — a leaf
   * past the end of its table, a contig of another genome, a merge of a node
   * twice — and are not drawn. Said on the card, never drawn as something.
   */
  refused: number
  /** The leaf of each genome row in the tree of the genomes; `-1` where none. */
  genomeLeaf: Int32Array
  /** The tree (index into {@link contigs}) and the leaf of each contig row; `-1` where none. */
  contigTree: Int32Array
  contigLeaf: Int32Array
}

/** What the trees are checked against: the open file's two tables. */
export interface TreeTables {
  genomes: number
  contigs: number
  /** The genome row a contig row belongs to, or `-1`. */
  genomeOfContig(row: number): number
}

/**
 * A map's trees, read from the payload the reader sends and checked.
 *
 * Each tree is held to the file's own tables and to itself — its leaves rows of
 * the table it is of, a tree of contigs only of its genome's, one merge fewer
 * than leaves, every node merged once and only into a later merge — and one
 * that fails is left out and counted rather than drawn: a tree is read as a
 * whole or not at all, because a tree with a branch missing is not a smaller
 * tree. A second tree of the genomes, or of one genome's contigs, is left out
 * the same way, the file holding one of each.
 */
export function dendrogramsFrom(payload: DendrogramsPayload, tables: TreeTables): Dendrograms {
  const { genome, leafOffset, mergeOffset, unit, left, right, height } = payload
  const out: Dendrograms = {
    genomes: null,
    contigs: [],
    method: methodOf(payload.parameters),
    refused: 0,
    genomeLeaf: new Int32Array(Math.max(0, tables.genomes)).fill(-1),
    contigTree: new Int32Array(Math.max(0, tables.contigs)).fill(-1),
    contigLeaf: new Int32Array(Math.max(0, tables.contigs)).fill(-1),
  }
  const n = genome.length
  const cut =
    leafOffset.length === n + 1 &&
    mergeOffset.length === n + 1 &&
    leafOffset[n] === unit.length &&
    mergeOffset[n] === left.length &&
    left.length === right.length &&
    left.length === height.length
  if (!cut) {
    out.refused = n
    return out
  }
  const contigs: Tree[] = []
  const seen = new Set<number>()
  for (let t = 0; t < n; t++) {
    const tree = treeAt(payload, t, tables)
    if (tree === null || seen.has(tree.genome)) {
      out.refused++
      continue
    }
    seen.add(tree.genome)
    if (tree.genome < 0) {
      out.genomes = tree
      for (let leaf = 0; leaf < tree.units.length; leaf++) out.genomeLeaf[tree.units[leaf]] = leaf
    } else {
      for (let leaf = 0; leaf < tree.units.length; leaf++) {
        out.contigTree[tree.units[leaf]] = contigs.length
        out.contigLeaf[tree.units[leaf]] = leaf
      }
      contigs.push(tree)
    }
  }
  out.contigs = contigs
  return out
}

/** One tree of the payload, checked; `null` for one that does not hold together. */
function treeAt(payload: DendrogramsPayload, t: number, tables: TreeTables): Tree | null {
  const lo = payload.leafOffset[t]
  const hi = payload.leafOffset[t + 1]
  const mlo = payload.mergeOffset[t]
  const mhi = payload.mergeOffset[t + 1]
  if (![lo, hi, mlo, mhi].every(Number.isInteger) || lo < 0 || mlo < 0 || hi > payload.unit.length) {
    return null
  }
  const n = hi - lo
  if (n < 2 || mhi - mlo !== n - 1 || mhi > payload.left.length) return null
  const genome = payload.genome[t]
  if (genome < -1 || genome >= tables.genomes) return null
  const size = genome < 0 ? tables.genomes : tables.contigs
  const units = payload.unit.slice(lo, hi)
  const placed = new Set<number>()
  for (const row of units) {
    if (row < 0 || row >= size || placed.has(row)) return null
    if (genome >= 0 && tables.genomeOfContig(row) !== genome) return null
    placed.add(row)
  }
  const left = payload.left.slice(mlo, mhi)
  const right = payload.right.slice(mlo, mhi)
  const height = payload.height.slice(mlo, mhi)
  const used = new Uint8Array(2 * n - 1)
  let top = 0
  for (let k = 0; k < n - 1; k++) {
    const a = left[k]
    const b = right[k]
    if (a < 0 || b < 0 || a >= n + k || b >= n + k || a === b || used[a] === 1 || used[b] === 1) return null
    if (!Number.isFinite(height[k])) return null
    used[a] = 1
    used[b] = 1
    if (height[k] > top) top = height[k]
  }
  const joins = new Float64Array(n).fill(Number.NaN)
  for (let k = 0; k < n - 1; k++) {
    if (left[k] < n) joins[left[k]] = height[k]
    if (right[k] < n) joins[right[k]] = height[k]
  }
  const order = leafOrder(left, right, n)
  const place = new Int32Array(n)
  order.forEach((leaf, at) => {
    place[leaf] = at
  })
  return { genome, units, left, right, height, top, order, place, joins }
}

/** The leaves left to right: the root's left side first, all the way down. */
function leafOrder(left: Int32Array, right: Int32Array, n: number): Int32Array {
  const out = new Int32Array(n)
  let at = 0
  // A stack rather than recursion: a genome of five thousand contigs can be a
  // chain five thousand merges deep.
  const stack = [2 * n - 2]
  while (stack.length > 0) {
    const node = stack.pop() as number
    if (node < n) {
      out[at++] = node
      continue
    }
    stack.push(right[node - n], left[node - n])
  }
  return out
}

/** The linkage the parameters name, or `null` where they name none. */
function methodOf(parameters: string): string | null {
  try {
    const parsed: unknown = JSON.parse(parameters)
    if (parsed === null || typeof parsed !== 'object') return null
    const method = (parsed as Record<string, unknown>)['method']
    return typeof method === 'string' && method !== '' ? method : null
  } catch {
    return null
  }
}

/** The trees one table's lane draws: the tree of the genomes, or every tree of contigs. */
export function treesOf(trees: Dendrograms, table: TreeTable): readonly Tree[] {
  return table === 'genomes' ? (trees.genomes === null ? [] : [trees.genomes]) : trees.contigs
}

// ---------------------------------------------------------------------------
// On the block
// ---------------------------------------------------------------------------

/** One tree's leaves on one axis of one block. */
export interface PlacedTree {
  tree: Tree
  /** Per leaf id, the first cell of its unit, or `-1` where it has none here. */
  from: Int32Array
  /** Per leaf id, one past its unit's last cell. */
  to: Int32Array
}

/** Every tree one lane draws on one axis, and which leaf each cell is. */
export interface TreeCells {
  table: TreeTable
  /** The trees with a leaf in the block, in the order they are held. */
  trees: readonly PlacedTree[]
  /** Per cell, the tree (an index into {@link trees}) whose leaf it is, or `-1`. */
  cellTree: Int32Array
  /** Per cell, that tree's leaf id, or `-1`. */
  cellLeaf: Int32Array
  /** Every tree's links, in cells; see {@link treeLinks}. */
  links: readonly Link[]
  /**
   * How many of {@link trees} the block holds in another order than the
   * tree's own: whose leaves, left to right, are not on cells that go the same
   * way. Their brackets cross, which is the map's order and not the tree's
   * shape — the one thing about a tree lane a reader cannot tell from it.
   */
  crossed: number
}

/**
 * Where each leaf of one table's trees falls on one axis of one block.
 *
 * Through the same cell → row resolution every other metadata lane uses
 * (`rowsForCells`), so a leaf stands over exactly the cells the metadata lanes
 * would colour for its unit: a genome over all its contigs' cells, a contig
 * over its bins, at every level and pooling. A unit spread over cells that are
 * not neighbours — which the reader's own order never makes — stands over the
 * span from its first to its last.
 */
export function placeTrees(
  trees: Dendrograms,
  table: TreeTable,
  block: MetaBlock,
  index: MetaRowIndex,
): TreeCells {
  const rows = rowsForCells(block, table, index)
  if (table === 'contigs') leadOfSharedCells(trees, block, index, rows)
  const held = treesOf(trees, table)
  const cellTree = new Int32Array(rows.length).fill(-1)
  const cellLeaf = new Int32Array(rows.length).fill(-1)
  const placed: PlacedTree[] = []
  /** A held tree's place in `placed`, once it has a leaf here. */
  const slot = new Map<number, number>()
  for (let cell = 0; cell < rows.length; cell++) {
    const found = leafOfRow(trees, table, rows[cell])
    if (found === null) continue
    let at = slot.get(found.tree)
    if (at === undefined) {
      const n = held[found.tree].units.length
      at = placed.length
      slot.set(found.tree, at)
      placed.push({ tree: held[found.tree], from: new Int32Array(n).fill(-1), to: new Int32Array(n).fill(-1) })
    }
    const tree = placed[at]
    if (tree.from[found.leaf] < 0) tree.from[found.leaf] = cell
    tree.to[found.leaf] = cell + 1
    cellTree[cell] = at
    cellLeaf[cell] = found.leaf
  }
  let crossed = 0
  for (const tree of placed) if (!inOrder(tree)) crossed++
  return { table, trees: placed, cellTree, cellLeaf, links: placed.flatMap(treeLinks), crossed }
}

/**
 * Whether a placed tree's leaves stand on the block in the tree's own order —
 * each leaf the block holds after the one the tree draws before it — which is
 * the order its brackets do not cross in.
 */
export function inOrder(placed: PlacedTree): boolean {
  let last = -1
  for (const leaf of placed.tree.order) {
    const at = placed.from[leaf]
    if (at < 0) continue
    if (at < last) return false
    last = placed.to[leaf]
  }
  return true
}

/**
 * Which contig a cell several contigs share stands for in their tree: the one
 * the tree draws first.
 *
 * Contigs too small to fill a cell share one, and every lane reads such a cell
 * as the first of them in the file (`rowsForCells`). The reader's order moves
 * the cell to the place of the one it ranks first (`render/blockOrder.ts`), so
 * on a map in a tree's order that is the leaf the cell stands at — and read as
 * the first in the file, the leaf of a contig the tree draws further along
 * would cross every bracket in between. Rewritten in place, and only where the
 * members are in the tree the cell is already read in: the others stay hidden,
 * as they are in every lane.
 */
function leadOfSharedCells(trees: Dendrograms, block: MetaBlock, index: MetaRowIndex, rows: Int32Array): void {
  for (const run of block.runs) {
    if (run.merged === undefined || run.merged.length < 2) continue
    const from = Math.max(0, Math.trunc(run.start))
    const to = Math.min(rows.length, Math.trunc(run.end))
    if (to <= from) continue
    const first = leafOfRow(trees, 'contigs', rows[from])
    if (first === null) continue
    const tree = trees.contigs[first.tree]
    let lead = rows[from]
    let place = tree.place[first.leaf]
    for (const member of run.merged) {
      const row = index.contigRow(member.label)
      const found = leafOfRow(trees, 'contigs', row)
      if (found !== null && found.tree === first.tree && tree.place[found.leaf] < place) {
        lead = row
        place = tree.place[found.leaf]
      }
    }
    const was = rows[from]
    for (let cell = from; cell < to; cell++) if (rows[cell] === was) rows[cell] = lead
  }
}

/** The held tree and the leaf a row of the table is, or `null` where it is in none. */
function leafOfRow(trees: Dendrograms, table: TreeTable, row: number): { tree: number; leaf: number } | null {
  if (row < 0) return null
  if (table === 'genomes') {
    const leaf = row < trees.genomeLeaf.length ? trees.genomeLeaf[row] : -1
    return leaf < 0 ? null : { tree: 0, leaf }
  }
  const tree = row < trees.contigTree.length ? trees.contigTree[row] : -1
  return tree < 0 ? null : { tree, leaf: trees.contigLeaf[row] }
}

/**
 * One merge as it is drawn: a bracket from one side to the other.
 *
 * In cells along the axis and in heights across, normalised so that the
 * tree's root is `1` and its leaves `0`. Each side starts at its own height —
 * a leaf's at `0`, a merge's at the height it was made — which is the classic
 * picture: a stem from each side up to the merge, and the bar across.
 */
export interface Link {
  /** Where the left side stands, and the right, in cells. */
  left: number
  right: number
  /** The merge's height. */
  height: number
  /** Where each side's stem starts. */
  leftBase: number
  rightBase: number
}

/**
 * The brackets one placed tree draws.
 *
 * A side with no leaf in the block is not there, and a merge with one side
 * missing *is* the side that is there — the same node, at the same place and
 * the same height — so a reader zoomed into four contigs of a genome of forty
 * sees the tree of those four, joined at the heights the whole tree joins them,
 * and not forty stems leaving the picture.
 */
export function treeLinks(placed: PlacedTree): Link[] {
  const { tree, from, to } = placed
  const n = tree.units.length
  const along = new Float64Array(2 * n - 1).fill(Number.NaN)
  const base = new Float64Array(2 * n - 1)
  for (let leaf = 0; leaf < n; leaf++) {
    if (from[leaf] >= 0) along[leaf] = (from[leaf] + to[leaf]) / 2
  }
  const out: Link[] = []
  for (let k = 0; k < n - 1; k++) {
    const a = tree.left[k]
    const b = tree.right[k]
    const node = n + k
    const height = tree.top > 0 ? Math.max(0, tree.height[k] / tree.top) : 1
    const hasA = !Number.isNaN(along[a])
    const hasB = !Number.isNaN(along[b])
    if (hasA && hasB) {
      out.push({ left: along[a], right: along[b], height, leftBase: base[a], rightBase: base[b] })
      along[node] = (along[a] + along[b]) / 2
      base[node] = height
    } else if (hasA || hasB) {
      const side = hasA ? a : b
      along[node] = along[side]
      base[node] = base[side]
    }
  }
  return out
}

/**
 * What a tree lane's label says of the picture: how many of the genomes it
 * holds, or how many genomes' trees of contigs — the one number a reader
 * cannot read off the branches — and whether the map is in another order than
 * the tree's, which is why its brackets cross.
 */
export function treeCellsSummary(cells: TreeCells): string {
  const count = (n: number): string => n.toLocaleString('en-US')
  if (cells.table === 'genomes') {
    const tree = cells.trees[0]
    if (tree === undefined) return 'no genome of the tree here'
    let shown = 0
    for (const at of tree.from) if (at >= 0) shown++
    const total = tree.tree.units.length
    const held = shown === total ? `${count(total)} genomes` : `${count(shown)} of ${count(total)} genomes`
    return cells.crossed > 0 ? `${held} · not in the map’s order` : held
  }
  const n = cells.trees.length
  if (n === 0) return 'no tree of contigs here'
  let shown = 0
  let total = 0
  for (const tree of cells.trees) {
    total += tree.tree.units.length
    for (const at of tree.from) if (at >= 0) shown++
  }
  // Contigs too small for a cell of their own share one and are hidden, here as
  // in every lane; the count is how a reader learns the tree is pruned.
  const contigs = shown === total ? `${count(total)} contigs` : `${count(shown)} of ${count(total)} contigs`
  const held = `${contigs} · ${count(n)} ${n === 1 ? 'genome' : 'genomes'}`
  if (cells.crossed === 0) return held
  return cells.crossed === n ? `${held} · not in the map’s order` : `${held} · ${count(cells.crossed)} not in the map’s order`
}

/** The leaf a cell is, for the readout: its tree and its unit's row; `null` where none. */
export function leafAt(cells: TreeCells, cell: number): { tree: Tree; leaf: number } | null {
  if (cell < 0 || cell >= cells.cellTree.length) return null
  const t = cells.cellTree[cell]
  if (t < 0) return null
  return { tree: cells.trees[t].tree, leaf: cells.cellLeaf[cell] }
}

// ---------------------------------------------------------------------------
// Out of the lane
// ---------------------------------------------------------------------------

/** The reserved characters of Newick, which a name holding one is quoted for. */
const NEWICK_SPECIAL = /[()[\]':;,\s]/

/** A Newick label: as it is, or quoted where it holds a reserved character. */
function newickLabel(label: string): string {
  return label !== '' && !NEWICK_SPECIAL.test(label) ? label : `'${label.replace(/'/g, "''")}'`
}

/**
 * A branch length, to ten significant digits, spelled as metacooler spells it:
 * Python's `format(max(value, 0.0), ".10g")`. Not `toPrecision`, which differs
 * three ways — `0.00005` where Python writes `5e-05`, `5e-7` where it writes
 * `5e-07`, and a half-way tie rounded up where Python rounds it to even — and a
 * file written here would then not be the file metacooler writes.
 */
export function newickNumber(value: number): string {
  return formatG(Math.max(0, value), 10)
}

/**
 * Python's `format(value, f".{precision}g")` for a finite value.
 *
 * From the double's exact decimal expansion, rounded half to even as Python
 * rounds it; then, as Python's rule has it, fixed notation for a decimal
 * exponent from −4 to one below the precision and scientific otherwise, with
 * the trailing zeros and a bare point taken off and the exponent signed and of
 * two digits at least.
 */
export function formatG(value: number, precision: number): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 'nan' : value > 0 ? 'inf' : '-inf'
  const sign = value < 0 || Object.is(value, -0) ? '-' : ''
  if (value === 0) return `${sign}0`
  const exact = exactDecimal(Math.abs(value))
  let digits = exact.digits
  let point = exact.point
  if (digits.length > precision) {
    const kept = digits.slice(0, precision)
    const rest = digits.slice(precision)
    const half = rest[0] === '5' && /^50*$/.test(rest)
    const up = rest[0] > '5' || (rest[0] === '5' && !half) || (half && Number(kept[kept.length - 1]) % 2 === 1)
    digits = up ? (BigInt(kept) + 1n).toString() : kept
    if (digits.length > precision) {
      digits = digits.slice(0, precision)
      point += 1
    }
  }
  digits = digits.replace(/0+$/, '') || '0'
  const exponent = point - 1
  if (exponent >= -4 && exponent < precision) {
    const fixed =
      point <= 0
        ? `0.${'0'.repeat(-point)}${digits}`
        : digits.length <= point
          ? `${digits}${'0'.repeat(point - digits.length)}`
          : `${digits.slice(0, point)}.${digits.slice(point)}`
    return `${sign}${fixed}`
  }
  const mantissa = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`
  const power = String(Math.abs(exponent)).padStart(2, '0')
  return `${sign}${mantissa}e${exponent < 0 ? '-' : '+'}${power}`
}

/**
 * The exact decimal digits of a positive finite double, with no leading zero,
 * and where its point falls: the value is `0.digits × 10^point`. A double is a
 * whole number times a power of two, and a negative power of two is that many
 * fives over the same power of ten, so the expansion is finite and BigInt
 * writes it out.
 */
function exactDecimal(value: number): { digits: string; point: number } {
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, value)
  const bits = view.getBigUint64(0)
  const biased = Number((bits >> 52n) & 0x7ffn)
  const fraction = bits & ((1n << 52n) - 1n)
  const whole = biased === 0 ? fraction : fraction | (1n << 52n)
  const power = (biased === 0 ? 1 : biased) - 1075
  if (power >= 0) {
    const digits = (whole << BigInt(power)).toString()
    return { digits, point: digits.length }
  }
  const digits = (whole * 5n ** BigInt(-power)).toString()
  return { digits, point: digits.length + power }
}

/**
 * One tree as one line of Newick: what metacooler writes for it
 * (`Dendrogram.to_newick`), so a tree exported here and one exported there
 * read the same in any tree viewer.
 *
 * Branch lengths are differences of heights, a leaf at `0`, and the root is
 * named — `genomes`, or the genome whose contigs these are.
 */
export function newickOf(tree: Tree, nameOf: (row: number) => string, root: string): string {
  const n = tree.units.length
  const heightOf = (node: number): number => (node < n ? 0 : tree.height[node - n])
  const out: string[] = []
  // Depth first, with a stack rather than recursion: a node to write, with the
  // height of its parent, or text.
  const stack: Array<{ node: number; above: number | null } | string> = [{ node: 2 * n - 2, above: null }]
  while (stack.length > 0) {
    const item = stack.pop() as { node: number; above: number | null } | string
    if (typeof item === 'string') {
      out.push(item)
      continue
    }
    const { node, above } = item
    const length = above === null ? '' : `:${newickNumber(above - heightOf(node))}`
    if (node < n) {
      out.push(newickLabel(nameOf(tree.units[node])) + length)
      continue
    }
    const height = heightOf(node)
    out.push('(')
    stack.push(`)${length}`, { node: tree.right[node - n], above: height }, ',', {
      node: tree.left[node - n],
      above: height,
    })
  }
  return `${out.join('')}${newickLabel(root)};`
}

/** Each tree's leaves left to right, by name. */
export function namesInOrder(tree: Tree, nameOf: (row: number) => string): string[] {
  return Array.from(tree.order, (leaf) => nameOf(tree.units[leaf]))
}

// ---------------------------------------------------------------------------
// The rows on the card
// ---------------------------------------------------------------------------

/** The id a table's tree row always has: one row per table, as a column has one. */
export function dendrogramId(table: TreeTable): string {
  return `${METADATA_PREFIX}${table}:${DENDROGRAM_COLUMN}`
}

/** Whether a row's source is a tree rather than a column. */
export function isTreeSource(source: AnnotationEntry['source']): source is MetadataSource & { table: TreeTable } {
  return source.kind === 'metadata' && source.column === DENDROGRAM_COLUMN && source.table !== 'bins'
}

/** What a table's tree row is called until the reader renames it. */
export function treeLabel(table: TreeTable): string {
  return table === 'genomes' ? 'genome tree' : 'contig trees'
}

/**
 * A table's trees, as a row on the card: an ordinary entry of the store, so the
 * rename, the height, the four edges, the placement, the hairline and the
 * session memory are the ones every lane has (§8.12).
 */
export function dendrogramEntry(
  table: TreeTable,
  colour: string,
): AnnotationEntry & { source: MetadataSource } {
  return {
    id: dendrogramId(table),
    card: 'metadata',
    kind: 'dendrogram',
    label: treeLabel(table),
    source: { kind: 'metadata', name: `dendrograms/${table}`, table, column: DENDROGRAM_COLUMN },
    status: 'ready',
    visible: true,
    placement: placementOn(METADATA_EDGE),
    style: defaultStyle('dendrogram', colour),
  }
}

/** `/dendrograms · genomes` — where the row says it comes from. */
export function treeOrigin(table: TreeTable): string {
  return `/dendrograms · ${table}`
}

/** `12 genomes · average linkage`, or `the contigs of 9 genomes · average linkage`. */
export function treeSummary(trees: Dendrograms, table: TreeTable): string | null {
  const held = treesOf(trees, table)
  if (held.length === 0) return null
  // As the lane's label counts them: the leaves, and for the contigs the
  // genomes whose trees they are.
  const leaves = held.reduce((sum, tree) => sum + tree.units.length, 0).toLocaleString('en-US')
  const what =
    table === 'genomes'
      ? `${leaves} genomes`
      : `${leaves} contigs · ${held.length.toLocaleString('en-US')} ${held.length === 1 ? 'genome' : 'genomes'}`
  return trees.method === null ? what : `${what} · ${trees.method} linkage`
}
