// @dev-feature scaffolds curate edit
/**
 * A metagenome's genomes laid out as their scaffolds (§8.12, §33.4): each
 * genome's contigs in the order metaTOR ranked them, the ones its scaffolds
 * hold reverse-complemented turned, as the one `layout` step of an edit of the
 * reference kept under the genome's id — what tells such an edit from one the
 * reader made, what the curated map draws of it, and what is said of it.
 */

import { describe, expect, it } from 'vitest'

import {
  SCAFFOLDS_LAYOUT,
  fileScaffolds,
  isScaffoldsEdit,
  laidOutByScaffolds,
  scaffoldLayout,
  scaffoldLayoutTitle,
  scaffoldsChange,
  scaffoldsEdit,
  scaffoldsLaidOutWords,
  type FileScaffolds,
} from '@/annotations/scaffolds'
import { drawnLayouts, memberContigsInOrder } from '@/curate/layouts'
import { CuratedBinning, emptyCuration, fileBinning, withCurationStep, type BaseBinning } from '@/genome/curation'
import { EditedAssembly, emptyEdit, withStep, type LayoutPart, type Part } from '@/genome/edit'

/**
 * MAG A: a1–a4, longest first; MAG B: b1–b2; the pool: u1. metaTOR's
 * scaffolds put A as a3 (turned), a1, a4, with a2 in none, and B as b2, b1
 * (turned).
 */
const BASE: BaseBinning = {
  names: ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'u1'],
  lengths: [9000, 8000, 7000, 6000, 5000, 4000, 500],
  genomeOf: Int32Array.from([0, 0, 0, 0, 1, 1, -1]),
  genomes: [
    { name: 'A', kind: 'mag' },
    { name: 'B', kind: 'mag' },
  ],
  links: [],
}

const SCAFFOLDS: FileScaffolds = {
  rank: Float64Array.from([2, Number.NaN, 1, 3, 2, 1, Number.NaN]),
  orientation: Float64Array.from([1, 1, -1, 1, -1, 1, 1]),
}

const FILE = { names: BASE.names, lengths: BASE.lengths }

/** The curated binning as the file has it, or after these moves. */
function binning(...moves: Array<{ contigs: string[]; to: string }>): CuratedBinning {
  const curation = moves.reduce(
    (held, move, i) => withCurationStep(held, { op: 'move', ...move }, 'reader', i),
    emptyCuration(fileBinning(BASE)),
  )
  return CuratedBinning.of(BASE, curation)
}

/** A genome's contigs, as the curated map draws them, by indices of the file's. */
function members(held: CuratedBinning, id: string): number[] {
  return memberContigsInOrder(held, held.indexOfId(id) as number, BASE.names, BASE.lengths)
}

/** A sequence's parts in words: `a3-`, a stretch `a1:0-2000+`. */
function words(parts: ReadonlyArray<Part | LayoutPart>): string {
  return parts
    .map((part) => {
      if ('gap' in part) return `N${part.gap}`
      const whole = part.start === 0 && part.end === BASE.lengths[BASE.names.indexOf(part.sequence)]
      return `${part.sequence}${whole ? '' : `:${part.start}-${part.end}`}${part.strand === 1 ? '+' : '-'}`
    })
    .join(' ')
}

/** A layout's sequences: `name = parts`. */
function sequences(held: { sequences: ReadonlyArray<{ name: string; parts: ReadonlyArray<Part | LayoutPart> }> }): string[] {
  return held.sequences.map((sequence) => `${sequence.name} = ${words(sequence.parts)}`)
}

/** A genome's edit, laid out as its scaffolds. */
function laidOut(held: CuratedBinning, id: string, when = 1) {
  const contigs = members(held, id)
  const layout = scaffoldLayout(contigs, FILE, SCAFFOLDS, BASE.genomeOf)
  if (layout === null) throw new Error(`${id} has no scaffolds`)
  const original = { names: contigs.map((c) => BASE.names[c]), lengths: contigs.map((c) => BASE.lengths[c]), genome: id }
  return { layout, original, edit: scaffoldsEdit(original, layout, when) }
}

describe('the scaffold columns as the file stores them', () => {
  const numbers = (columns: Record<string, number[]>) => (column: string) => columns[column]

  it('reads the ranks, NaN for a contig no scaffold holds, and turns only an orientation of −1', () => {
    const read = fileScaffolds(
      ['name', 'scaffold_rank', 'scaffold_orientation'],
      numbers({ scaffold_rank: [2, Number.NaN, 1, Number.POSITIVE_INFINITY], scaffold_orientation: [-1, Number.NaN, 1, -1] }),
    )
    expect([...(read?.rank ?? [])]).toEqual([2, Number.NaN, 1, Number.NaN])
    expect([...(read?.orientation ?? [])]).toEqual([-1, 1, 1, -1])
  })

  it('draws every contig forward where the file has no orientation', () => {
    const read = fileScaffolds(['scaffold_rank'], numbers({ scaffold_rank: [1, 2] }))
    expect([...(read?.orientation ?? [])]).toEqual([1, 1])
  })

  it('is nothing for a map metaTOR did not scaffold, or none of whose contigs it ranked', () => {
    expect(fileScaffolds(['name', 'length'], numbers({}))).toBeNull()
    expect(fileScaffolds(['scaffold_rank'], numbers({ scaffold_rank: [Number.NaN, Number.NaN] }))).toBeNull()
  })
})

describe('a genome laid out as its scaffolds', () => {
  it('puts the ranked contigs in their order, each whole, turned where its scaffold holds it so, and the rest after', () => {
    const { layout } = laidOut(binning(), 'A')
    expect(layout.step.op).toBe('layout')
    expect(layout.step.from).toBe(SCAFFOLDS_LAYOUT)
    expect(layout.step.aside).toEqual([])
    // Turned, a contig is named as the edit names any sequence no longer the file's (§27.2).
    expect(sequences(layout.step)).toEqual(['a3_e1 = a3-', 'a1 = a1+', 'a4 = a4+', 'a2 = a2+'])
    expect([layout.placed, layout.turned, layout.moves]).toEqual([3, 1, true])
  })

  it('keeps the scaffolds of each of the file’s genomes together in a genome the curation made of several', () => {
    // B's two contigs moved into A: A's own scaffolds first, its longest contig being A's own.
    const held = binning({ contigs: ['b1', 'b2'], to: 'A' })
    const { layout } = laidOut(held, 'A')
    expect(sequences(layout.step)).toEqual(['a3_e1 = a3-', 'a1 = a1+', 'a4 = a4+', 'b2 = b2+', 'b1_e1 = b1-', 'a2 = a2+'])
    expect([layout.placed, layout.turned]).toEqual([5, 2])
  })

  it('moves nothing where the contigs are in their scaffolds’ order already, none of them turned', () => {
    const layout = scaffoldLayout([0, 2], FILE, { rank: Float64Array.from([1, 9, 2, 9, 9, 9, 9]), orientation: new Float64Array(7).fill(1) }, BASE.genomeOf)
    expect(sequences(layout!.step)).toEqual(['a1 = a1+', 'a3 = a3+'])
    expect(layout?.moves).toBe(false)
    // Turned in place, it moves.
    const turned = scaffoldLayout([0, 2], FILE, { rank: Float64Array.from([1, 9, 2, 9, 9, 9, 9]), orientation: Float64Array.from([1, 1, -1, 1, 1, 1, 1]) }, BASE.genomeOf)
    expect(turned?.moves).toBe(true)
  })

  it('is nothing for a genome none of whose contigs a scaffold holds', () => {
    expect(scaffoldLayout([1, 6], FILE, SCAFFOLDS, BASE.genomeOf)).toBeNull()
    expect(scaffoldLayout([], FILE, SCAFFOLDS, BASE.genomeOf)).toBeNull()
  })
})

describe('the edit it is kept as', () => {
  it('is one step of the app’s, applied, and folds into the genome as its scaffolds lay it out', () => {
    const { edit, original } = laidOut(binning(), 'A', 42)
    expect(edit.original).toEqual(original)
    expect(edit.cursor).toBe(1)
    expect(edit.history.map((entry) => [entry.by, entry.when])).toEqual([['auto', 42]])
    const assembly = EditedAssembly.of(edit)
    expect(assembly.isIdentity).toBe(false)
    expect(sequences(assembly)).toEqual(['a3_e1 = a3-', 'a1 = a1+', 'a4 = a4+', 'a2 = a2+'])
  })

  it('is the scaffolds’ own while every step is theirs, applied or undone, and laid out only while applied', () => {
    const { edit } = laidOut(binning(), 'A')
    expect([isScaffoldsEdit(edit), laidOutByScaffolds(edit)]).toEqual([true, true])
    // Undone, kept to be redone: still theirs to replace, no longer drawn.
    const undone = { ...edit, cursor: 0 }
    expect([isScaffoldsEdit(undone), laidOutByScaffolds(undone)]).toEqual([true, false])
    // A genome nobody edited: nothing to undo, nothing of the reader's to keep.
    const blank = emptyEdit(edit.original)
    expect([isScaffoldsEdit(blank), laidOutByScaffolds(blank)]).toEqual([true, false])
  })

  it('is the reader’s once it holds a step of theirs, even one undone', () => {
    const { edit } = laidOut(binning(), 'A')
    const theirs = withStep(edit, { op: 'invert', sequence: 'a1', from: 0, to: 9000 }, 'reader', 2)
    expect([isScaffoldsEdit(theirs), laidOutByScaffolds(theirs)]).toEqual([false, false])
    expect(isScaffoldsEdit({ ...theirs, cursor: 1 })).toBe(false)
    const mine = withStep(emptyEdit(edit.original), { op: 'invert', sequence: 'a1', from: 0, to: 9000 }, 'reader', 1)
    expect(isScaffoldsEdit(mine)).toBe(false)
  })

  it('is drawn by the curated map in the genome’s place, its turned contig turned (§33.4)', () => {
    const held = binning()
    const { edit } = laidOut(held, 'A')
    const drawn = drawnLayouts({ binning: held, names: BASE.names, lengths: BASE.lengths, edits: new Map([['A', edit]]) })
    expect(drawn.map((layout) => layout.id)).toEqual(['A'])
    expect(sequences(drawn[0])).toEqual(['a3_e1 = a3-', 'a1 = a1+', 'a4 = a4+', 'a2 = a2+'])
    expect(drawn[0].aside).toEqual([])
    // Undone, it is drawn as the file has it: by no layout.
    expect(drawnLayouts({ binning: held, names: BASE.names, lengths: BASE.lengths, edits: new Map([['A', { ...edit, cursor: 0 }]]) })).toEqual([])
  })
})

describe('what a press does to a genome’s kept edit', () => {
  it('lays out a genome nobody edited, and one whose scaffolds’ layout was undone', () => {
    const { layout, original, edit } = laidOut(binning(), 'A', 7)
    expect(scaffoldsChange(emptyEdit(original), false, layout, original, 7)).toEqual({ to: 'laid', keep: edit })
    expect(scaffoldsChange({ ...edit, cursor: 0 }, false, layout, original, 7)).toEqual({ to: 'laid', keep: edit })
  })

  it('keeps the same layout as it is, and lays the genome out again where the curation moved its contigs', () => {
    const { layout, original, edit } = laidOut(binning(), 'A', 7)
    expect(scaffoldsChange(edit, false, layout, original, 8)).toEqual({ to: 'laid', keep: null })
    // B's contigs moved into A since: the layout of A as it is now, replacing the one kept.
    const now = laidOut(binning({ contigs: ['b1', 'b2'], to: 'A' }), 'A', 8)
    expect(scaffoldsChange(edit, false, now.layout, now.original, 8)).toEqual({ to: 'laid', keep: now.edit })
  })

  it('leaves the reader’s edit as it is, and one kept for another assembly', () => {
    const { layout, original, edit } = laidOut(binning(), 'A')
    const theirs = withStep(emptyEdit(original), { op: 'invert', sequence: 'a1', from: 0, to: 9000 }, 'reader', 1)
    expect(scaffoldsChange(theirs, false, layout, original, 2)).toEqual({ to: 'theirs' })
    expect(scaffoldsChange({ ...theirs, cursor: 0 }, false, layout, original, 2)).toEqual({ to: 'theirs' })
    expect(scaffoldsChange(edit, true, layout, original, 2)).toEqual({ to: 'theirs' })
  })

  it('keeps nothing for a genome in its scaffolds’ order already, and undoes a layout kept for it before', () => {
    const { original, edit } = laidOut(binning(), 'A')
    const still = { ...laidOut(binning(), 'A').layout, moves: false }
    expect(scaffoldsChange(emptyEdit(original), false, still, original, 2)).toEqual({ to: 'already', undo: false })
    expect(scaffoldsChange(edit, false, still, original, 2)).toEqual({ to: 'already', undo: true })
    expect(scaffoldsChange({ ...edit, cursor: 0 }, false, still, original, 2)).toEqual({ to: 'already', undo: false })
  })
})

describe('what map by scaffolds says', () => {
  it('says what its press turns, where the scaffolds turn any', () => {
    const lead =
      'Lay each genome’s contigs out in the order of its scaffolds, on every map of this file: each scaffold’s contigs side by side, in its order'
    const tail = '. A genome edited on its own stage is left as it is; the Map card’s file order puts the others back.'
    expect(scaffoldLayoutTitle(null)).toBe(`${lead}${tail}`)
    expect(scaffoldLayoutTitle({ turned: 0 })).toBe(`${lead}${tail}`)
    expect(scaffoldLayoutTitle({ turned: 1 })).toBe(`${lead}, and the one contig the scaffolds reverse-complement turned${tail}`)
    expect(scaffoldLayoutTitle({ turned: 3279 })).toBe(`${lead}, and the 3,279 contigs the scaffolds reverse-complement turned${tail}`)
  })

  it('says what it laid out, what was in order already and what it left the reader', () => {
    const said = (genomes: number, placed: number, turned: number, already = 0, theirs = 0) =>
      scaffoldsLaidOutWords({ genomes, placed, turned, already, theirs })
    expect(said(46, 7405, 728, 4)).toBe(
      '46 genomes laid out as their scaffolds: 7,405 contigs in their order, 728 of them turned. 4 genomes already in their scaffolds’ order are drawn as they are.',
    )
    expect(said(1, 3, 0)).toBe('1 genome laid out as its scaffolds: 3 contigs in their order.')
    expect(said(1, 1, 1, 0, 1)).toBe(
      '1 genome laid out as its scaffolds: 1 contig in their order, every one turned. One genome edited on its own stage is left as it is.',
    )
    expect(said(2, 10, 3, 1, 2)).toBe(
      '2 genomes laid out as their scaffolds: 10 contigs in their order, 3 of them turned. One genome already in its scaffolds’ order is drawn as it is. 2 genomes edited on their own stage are left as they are.',
    )
    expect(said(0, 0, 0, 0, 3)).toBe('No genome laid out as its scaffolds. 3 genomes edited on their own stage are left as they are.')
    expect(said(0, 0, 0, 2)).toBe('No genome laid out as its scaffolds. 2 genomes already in their scaffolds’ order are drawn as they are.')
  })
})
