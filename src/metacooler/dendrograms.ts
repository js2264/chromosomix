/**
 * A metagenome's dendrograms, as the file stores them (§8.12).
 *
 * metacooler's `/dendrograms` group (`metacooler dendrogram`, and metaTOR's
 * pipeline by default): one tree of the genomes, and one of each genome's
 * contigs, each a linkage in scipy's convention with its leaves numbered in the
 * order they are drawn, left to right. Stored the way the rest of the file is —
 * a table of trees, then every tree's leaves and every tree's merges one after
 * the other, cut by two offsets — so it is read here the same way: a handful
 * of columns, typed, and nothing checked but their presence. What the leaves
 * and the merges mean, and whether they hold together, is the main thread's
 * question (`annotations/dendrogram.ts`), because that is where the tables the
 * leaves are rows of are.
 *
 * Never a pixel and never `/bins`: the trees are a few numbers per genome and
 * per contig, read whole, once per file.
 */

import type { Hdf5Handle } from '../h5/api'

/** Where metacooler writes them, relative to the map's own group. */
export const DENDROGRAMS_GROUP = 'dendrograms'

/** Every column the reader needs; a group missing one of them is not read. */
const COLUMNS = [
  'table/genome',
  'indexes/leaf_offset',
  'indexes/merge_offset',
  'leaves/unit',
  'merges/left',
  'merges/right',
  'merges/height',
] as const

/**
 * The trees of one map, column by column, exactly as stored.
 *
 * `genome` has one entry per tree: the row of `/genomes` whose contigs the tree
 * is of, or `-1` for the tree of the genomes. `leafOffset` and `mergeOffset`
 * have one more, and cut `unit` (a leaf's row of `/genomes` or `/contigs`, left
 * to right) and the three merge columns into each tree's.
 */
export interface DendrogramsPayload {
  /** The `parameters` attribute: the JSON text metacooler wrote, or `'{}'`. */
  parameters: string
  genome: Int32Array
  leafOffset: Float64Array
  mergeOffset: Float64Array
  unit: Int32Array
  left: Int32Array
  right: Int32Array
  height: Float64Array
}

/**
 * The map's `/dendrograms`, or `null` where it has none.
 *
 * `null` too where the group is there and a column is not — a group written by
 * something other than metacooler, or cut short — because a tree missing its
 * merges is not a smaller tree, and the lane would draw something the file does
 * not say.
 */
export function readDendrograms(handle: Hdf5Handle): DendrogramsPayload | null {
  if (!handle.has(DENDROGRAMS_GROUP)) return null
  const at = (column: string): string => `${DENDROGRAMS_GROUP}/${column}`
  if (!COLUMNS.every((column) => handle.has(at(column)))) return null
  const parameters = handle.attrsAt(DENDROGRAMS_GROUP)['parameters']
  const ints = (column: string): Int32Array => Int32Array.from(handle.readNumeric(at(column)))
  return {
    parameters: typeof parameters === 'string' ? parameters : '{}',
    genome: ints('table/genome'),
    leafOffset: handle.readNumeric(at('indexes/leaf_offset')),
    mergeOffset: handle.readNumeric(at('indexes/merge_offset')),
    unit: ints('leaves/unit'),
    left: ints('merges/left'),
    right: ints('merges/right'),
    height: handle.readNumeric(at('merges/height')),
  }
}
