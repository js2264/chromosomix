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
 * scaffolds are drawn the way every other reordering is, in one of two ways:
 *
 * - **Turned**, where the session draws a genome laid out by its edit of the
 *   reference (§33.4, the `curate` and `edit` dev features): *map by
 *   scaffolds* keeps, for each scaffolded genome, an edit whose one step lays
 *   it out as its scaffolds ({@link scaffoldLayout}) — its contigs in their
 *   order, each whole and a sequence of its own, reverse-complemented where
 *   its scaffold holds it so. Read from the file as it is
 *   ({@link FileScaffolds}), since a genome drawn laid out names a turned
 *   contig otherwise.
 * - **Ordered**, elsewhere: the reader's order of each genome's contigs
 *   (§7.6), set from the ranks ({@link scaffoldOrder}). An order, not an edit:
 *   a contig the scaffolds reverse-complement is drawn as the file stores it.
 *
 * Neither joins two contigs into one sequence: a join puts two contigs' bins
 * in one where they meet, and joining is the reference editor's (§27.10),
 * which opens on a genome as its scaffolds lay it out.
 *
 * Free of DOM and of the reader, so the order and the layout can be tested as
 * arithmetic (`test/unit/scaffolds.test.ts`).
 */

import { baseName, emptyEdit, type LayoutStep, type OriginalAssembly, type ReferenceEdit } from '../genome/edit'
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

/** What *map by scaffolds* says it does where it lays the genomes out, turned (§8.12). */
export function scaffoldLayoutTitle(order: Pick<ScaffoldOrder, 'turned'> | null): string {
  const lead = 'Lay each genome’s contigs out in the order of its scaffolds, on every map of this file: each scaffold’s contigs side by side, in its order'
  const turned =
    order === null || order.turned === 0
      ? ''
      : order.turned === 1
        ? ', and the one contig the scaffolds reverse-complement turned'
        : `, and the ${order.turned.toLocaleString('en-US')} contigs the scaffolds reverse-complement turned`
  return `${lead}${turned}. A genome edited on its own stage is left as it is; the Map card’s file order puts the others back.`
}

// ---------------------------------------------------------------------------
// Turned: a genome laid out as its scaffolds (§33.4)
// ---------------------------------------------------------------------------

/**
 * What a genome's history names the scaffolds' layout by — *lay out as in
 * metaTOR's scaffolds* (`edit/words.ts`) — and how *map by scaffolds* and
 * *file order* tell an edit of the scaffolds' own from one a reader made.
 */
export const SCAFFOLDS_LAYOUT = 'metaTOR’s scaffolds'

/**
 * metaTOR's scaffold columns as the file stores them, beneath any lens: one
 * value per contig, in the file's order. What a genome is laid out from.
 */
export interface FileScaffolds {
  /** `scaffold_rank`: not a finite number for a contig no scaffold holds. */
  rank: Float64Array
  /** `scaffold_orientation`: `-1` where its scaffold holds the contig reverse-complemented. */
  orientation: Float64Array
}

/** The scaffold columns of a file's contigs table, or `null` where it has no rank at all. */
export function fileScaffolds(columns: readonly string[], numbers: (column: string) => ArrayLike<number>): FileScaffolds | null {
  if (!columns.includes(SCAFFOLD_RANK)) return null
  const rank = Float64Array.from(numbers(SCAFFOLD_RANK), (value) => (Number.isFinite(value) ? value : Number.NaN))
  if (!rank.some((value) => Number.isFinite(value))) return null
  const orientation = columns.includes(SCAFFOLD_ORIENTATION)
    ? Float64Array.from(numbers(SCAFFOLD_ORIENTATION), (value) => (value === -1 ? -1 : 1))
    : new Float64Array(rank.length).fill(1)
  return { rank, orientation }
}

/** One genome laid out as its scaffolds, and what the layout does. */
export interface ScaffoldLayout {
  step: LayoutStep
  /** Contigs with a rank: the ones its scaffolds place. */
  placed: number
  /** Of those, the ones it draws reverse-complemented. */
  turned: number
  /**
   * Whether it changes the genome at all: a contig moved or turned. One that
   * does not is the genome as the file has it, which the map draws already
   * and §33.4 draws no layout for.
   */
  moves: boolean
}

/**
 * A genome's contigs laid out as its scaffolds (§8.12): those with a rank in
 * the order of their ranks, each whole and a sequence of its own, turned where
 * its scaffold holds it reverse-complemented; then the others, in the order
 * given. A rank orders a contig among the contigs of the file's genome it was
 * ranked in, so a genome a curation made of several of the file's keeps each
 * one's scaffolds together, the one holding its first contig first. A turned
 * contig is named as the edit names any sequence that is no longer the file's
 * (`_e1`, §27.2). `null` where none of the contigs has a rank.
 *
 * @param members The genome's contigs, as indices of the file's, in the order
 *   the curated map draws them (`curate/layouts.ts`, `memberContigsInOrder`).
 * @param fileGenome Each of the file's contigs' genome in the file, `-1` for the pool.
 */
export function scaffoldLayout(
  members: readonly number[],
  file: { names: readonly string[]; lengths: ArrayLike<number> },
  scaffolds: FileScaffolds,
  fileGenome: ArrayLike<number>,
): ScaffoldLayout | null {
  const ranked: number[] = []
  const rest: number[] = []
  for (const c of members) (Number.isFinite(scaffolds.rank[c]) ? ranked : rest).push(c)
  if (ranked.length === 0) return null
  // The file's genomes, in the order their first contig comes among the members.
  const group = new Map<number, number>()
  for (const c of members) if (Number.isFinite(scaffolds.rank[c]) && !group.has(fileGenome[c])) group.set(fileGenome[c], group.size)
  // Stable: a tie keeps the order given.
  ranked.sort((a, b) => (group.get(fileGenome[a]) ?? 0) - (group.get(fileGenome[b]) ?? 0) || byRank(scaffolds.rank[a], scaffolds.rank[b]))
  let turned = 0
  const order = [...ranked, ...rest]
  const sequences = order.map((c) => {
    const name = file.names[c]
    const strand: 1 | -1 = Number.isFinite(scaffolds.rank[c]) && scaffolds.orientation[c] === -1 ? -1 : 1
    if (strand === -1) turned++
    return { name: strand === 1 ? name : `${baseName(name)}_e1`, parts: [{ sequence: name, start: 0, end: file.lengths[c], strand }] }
  })
  const moves = turned > 0 || order.some((c, i) => c !== members[i])
  return { step: { op: 'layout', from: SCAFFOLDS_LAYOUT, sequences, aside: [] }, placed: ranked.length, turned, moves }
}

/** The edit a genome is laid out as its scaffolds by: made on its contigs, its one step the layout, the app's. */
export function scaffoldsEdit(original: OriginalAssembly, layout: ScaffoldLayout, when: number): ReferenceEdit {
  return { ...emptyEdit(original), history: [{ step: layout.step, by: 'auto', when }], cursor: 1 }
}

/** Whether a step is a scaffolds' layout. */
function isScaffoldsStep(step: { op: string }): boolean {
  return step.op === 'layout' && (step as LayoutStep).from === SCAFFOLDS_LAYOUT
}

/**
 * Whether a genome's edit is the scaffolds' own — every step of its history,
 * applied or undone, a scaffolds' layout — which *map by scaffolds* may
 * replace and *file order* undo. An edit with a step of the reader's is
 * theirs: neither touches it, and nothing they could redo is dropped.
 */
export function isScaffoldsEdit(edit: ReferenceEdit): boolean {
  return edit.history.every((entry) => isScaffoldsStep(entry.step))
}

/** Whether a genome is drawn laid out by its scaffolds alone: the scaffolds' own edit, its step applied. */
export function laidOutByScaffolds(edit: ReferenceEdit): boolean {
  return edit.cursor > 0 && isScaffoldsEdit(edit)
}

/** What *map by scaffolds* does to one genome's kept edit. */
export type ScaffoldsChange =
  /** Left as it is: an edit with a step of the reader's, or one kept for another assembly. */
  | { to: 'theirs' }
  /** In its scaffolds' order as the file has it: nothing kept, and a layout kept before undone. */
  | { to: 'already'; undo: boolean }
  /** Laid out: the edit to keep, `null` where the very same one is kept and applied already. */
  | { to: 'laid'; keep: ReferenceEdit | null }

/**
 * What *map by scaffolds* does to a genome (§8.12), given the edit kept under
 * its id and the layout its scaffolds make. The scaffolds' own edit — or none —
 * is replaced by the layout, a step and all, so a second press after the
 * curation moved contigs lays the genome out as it is now; the reader's is
 * theirs, undone steps included, since a step they could redo is theirs too.
 *
 * @param refused Whether the kept edit was made on another assembly (§27.10):
 *   its stage holds it untouched, and so does this.
 */
export function scaffoldsChange(
  kept: ReferenceEdit,
  refused: boolean,
  layout: ScaffoldLayout,
  original: OriginalAssembly,
  when: number,
): ScaffoldsChange {
  if (refused || !isScaffoldsEdit(kept)) return { to: 'theirs' }
  if (!layout.moves) return { to: 'already', undo: laidOutByScaffolds(kept) }
  // The same layout, kept and applied: kept as it is, so the map drawn is the same map.
  const same =
    laidOutByScaffolds(kept) &&
    kept.history.length === 1 &&
    JSON.stringify(kept.history[0].step) === JSON.stringify(layout.step) &&
    JSON.stringify(kept.original) === JSON.stringify(original)
  return { to: 'laid', keep: same ? null : scaffoldsEdit(original, layout, when) }
}

/** What *map by scaffolds* did, genome by genome (§8.12). */
export interface ScaffoldsLaidOut {
  /** Genomes laid out as their scaffolds. */
  genomes: number
  /** Their contigs a scaffold places, and of those the ones turned. */
  placed: number
  turned: number
  /** Genomes in their scaffolds' order as the file has them: nothing to lay out. */
  already: number
  /** Genomes whose edit is the reader's, left as they are. */
  theirs: number
}

/** What *map by scaffolds* says it did, where it laid the genomes out (§8.12). */
export function scaffoldsLaidOutWords({ genomes, placed, turned, already, theirs }: ScaffoldsLaidOut): string {
  const count = (n: number): string => n.toLocaleString('en-US')
  const same =
    already === 0
      ? ''
      : already === 1
        ? ' One genome already in its scaffolds’ order is drawn as it is.'
        : ` ${count(already)} genomes already in their scaffolds’ order are drawn as they are.`
  const left =
    theirs === 0
      ? ''
      : theirs === 1
        ? ' One genome edited on its own stage is left as it is.'
        : ` ${count(theirs)} genomes edited on their own stage are left as they are.`
  if (genomes === 0) return `No genome laid out as its scaffolds.${same}${left}`
  const which = genomes === 1 ? '1 genome laid out as its scaffolds' : `${count(genomes)} genomes laid out as their scaffolds`
  const how = turned === 0 ? '' : turned === placed ? ', every one turned' : `, ${count(turned)} of them turned`
  return `${which}: ${count(placed)} contig${placed === 1 ? '' : 's'} in their order${how}.${same}${left}`
}
