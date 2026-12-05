/**
 * A metagenome's scaffolds, as metaTOR stores them in its map (§8.12).
 *
 * `metator scaffold` orders and orients the contigs of each MAG into scaffolds
 * with instaGRAAL, and stores where each contig went in the map's contigs
 * table: its scaffold (`scaffold`), its place among its genome's contigs, from
 * 1, in the order of the scaffolds and of the contigs in each
 * (`scaffold_rank`), and its orientation there, `1` as the assembly has it and
 * `-1` reverse-complemented (`scaffold_orientation`). A contig of a genome it
 * did not scaffold — the pool, a mobile element, a MAG it skipped — has none.
 *
 * The file stays in metacooler's order, genome then length (C4), so the
 * scaffolds are drawn the way every other reordering is: as the reader's order
 * of each genome's contigs (§7.6), which *map by scaffolds* sets from the
 * ranks. **An order, not an edit**: each contig moves whole and is drawn as the
 * file stores it, so one the scaffolds hold reverse-complemented is drawn
 * forward, and two contigs side by side in a scaffold are two blocks side by
 * side on the map, not one sequence — turning and joining them is the
 * reference editor's (§27.10).
 *
 * Free of DOM and of the reader, so the order can be tested as arithmetic
 * (`test/unit/scaffolds.test.ts`).
 */

import type { MetaTable } from './metadata'

/** The contigs columns `metator scaffold` writes, in the order it writes them. */
export const SCAFFOLD_COLUMNS: readonly string[] = ['scaffold', 'scaffold_rank', 'scaffold_orientation']

/** The column the order is read from: a contig's place among its genome's contigs, from 1. */
export const SCAFFOLD_RANK = 'scaffold_rank'

/** The column that says which contigs a scaffold holds reverse-complemented (`-1`). */
export const SCAFFOLD_ORIENTATION = 'scaffold_orientation'

/** Whether a column of the Metadata card is one of metaTOR's scaffold columns: its row offers *map by scaffolds*. */
export function isScaffoldColumn(table: MetaTable, column: string): boolean {
  return table === 'contigs' && SCAFFOLD_COLUMNS.includes(column)
}

/** The order the scaffolds put each genome's contigs in, and what drawing it leaves undone. */
export interface ScaffoldOrder {
  /**
   * Each genome with a ranked contig, and its contigs in the order of its
   * scaffolds — the whole genome, for the reader's order (§7.6) to put in
   * place of whatever order it had.
   */
  contigs: Record<string, string[]>
  /** How many contigs have a rank: the ones the scaffolds place. */
  placed: number
  /** How many of those the scaffolds hold reverse-complemented, which the map still draws forward. */
  turned: number
}

/** The contigs table's columns the order is read from: one value per contig, in the table's order. */
export interface ScaffoldColumns {
  names: readonly string[]
  /** The row of each contig's genome in the genomes table; not a finite number for none. */
  genomeIds: ArrayLike<number>
  /** `scaffold_rank`: not a finite number for a contig no scaffold holds. */
  ranks: ArrayLike<number>
  /** `scaffold_orientation`, where the table has it. */
  orientations?: ArrayLike<number>
}

/**
 * Each scaffolded genome's contigs in the order of its scaffolds: those with a
 * rank by their rank, a tie in the table's order, then the genome's others in
 * the table's order (none, from `metator scaffold`, which places every contig
 * of a MAG it scaffolds; any, from another writer). A genome with no ranked
 * contig is left out, so its order stays what it was, and a contig of no
 * genome is in none. `null` where no contig has a rank.
 */
export function scaffoldOrder(columns: ScaffoldColumns, genomeName: (row: number) => string | undefined): ScaffoldOrder | null {
  const { names, genomeIds, ranks, orientations } = columns
  const rowsOf = new Map<string, number[]>()
  const ranked = new Set<string>()
  let placed = 0
  let turned = 0
  for (let row = 0; row < names.length; row++) {
    const id = genomeIds[row]
    const genome = Number.isFinite(id) ? genomeName(id) : undefined
    if (genome === undefined) continue
    const rows = rowsOf.get(genome)
    if (rows === undefined) rowsOf.set(genome, [row])
    else rows.push(row)
    if (!Number.isFinite(ranks[row])) continue
    ranked.add(genome)
    placed++
    if (orientations !== undefined && orientations[row] === -1) turned++
  }
  if (placed === 0) return null
  const contigs: Record<string, string[]> = {}
  for (const genome of ranked) {
    const rows = rowsOf.get(genome) ?? []
    // Stable: a tie, and every contig without a rank, keeps the table's order.
    const inOrder = [...rows].sort((a, b) => byRank(ranks[a], ranks[b]))
    contigs[genome] = inOrder.map((row) => names[row])
  }
  return { contigs, placed, turned }
}

/** Two ranks compared: a contig without one after every contig with one, and two without one a tie. */
function byRank(a: number, b: number): number {
  const x = Number.isFinite(a) ? a : Number.POSITIVE_INFINITY
  const y = Number.isFinite(b) ? b : Number.POSITIVE_INFINITY
  return x < y ? -1 : x > y ? 1 : 0
}

/** What *map by scaffolds* says it does, and what it leaves undone (§8.12). */
export function scaffoldOrderTitle(order: Pick<ScaffoldOrder, 'turned'> | null): string {
  const lead = 'Put each genome’s contigs in the order of its scaffolds, on every map of this file: each scaffold’s contigs side by side, in its order.'
  if (order === null || order.turned === 0) return lead
  const which =
    order.turned === 1
      ? 'the one contig the scaffolds reverse-complement is'
      : `the ${order.turned.toLocaleString('en-US')} contigs the scaffolds reverse-complement are`
  return `${lead} Each contig is drawn as the file stores it: ${which} not turned.`
}
