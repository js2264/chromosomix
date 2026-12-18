/**
 * An edit of a reference's bases (§8.8): substitutions, deletions and
 * insertions, folded into parts — the file's stretches and the bases typed in.
 *
 * What is held to account here is the one property every picture of an edited
 * sequence rests on: **the parts read as the edited sequence**, base for base,
 * and **say where each base was in the file** — one of the file's, one typed
 * over one of the file's (a substitution, which keeps its place), or one
 * inserted (which has none). The reference implementation is the plainest
 * possible: an array of letters, each carrying where it came from, with each
 * step spliced into it. A few hundred random histories are replayed against
 * it, as well as the cases a reader actually makes.
 */

import { describe, expect, it } from 'vitest'

import { assemblyOf } from '@/genome/assembly'
import { axisThroughEdit } from '@/edit/axis'
import { assemblyAxis } from '@/genome/assembly'
import {
  EditedReference,
  basesFromText,
  changesOf,
  emptySequenceEdit,
  readEdited,
  readSequenceEdit,
  replaceInParts,
  sequenceEditMismatch,
  sequenceFingerprint,
  sequenceRedone,
  sequenceUndone,
  stepWords,
  withSequenceStep,
  type SeqPart,
  type SequenceEdit,
  type SequenceStep,
} from '@/genome/sequenceEdit'

/** A letter of the edited sequence, where it came from, and whether a reader typed it. */
interface Cell {
  letter: string
  origin: number
  typed: boolean
}

/** The reference: an array of cells, spliced. */
function model(file: string): Cell[] {
  return file.split('').map((letter, origin) => ({ letter, origin, typed: false }))
}

function splice(cells: Cell[], start: number, end: number, bases: string): Cell[] {
  const removed = cells.slice(start, end)
  const typed = bases.split('').map((letter, i) => ({ letter, origin: i < removed.length ? removed[i].origin : -1, typed: true }))
  return [...cells.slice(0, start), ...typed, ...cells.slice(end)]
}

const bytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0))
const text = (data: Uint8Array | undefined): string => (data === undefined ? '∅' : String.fromCharCode(...data))

/** A file read as a held FASTA is: a window, clamped to the sequence. */
function reader(file: string): (start: number, end: number) => Uint8Array {
  return (start, end) => bytes(file.slice(Math.max(0, start), Math.min(file.length, end)))
}

const step = (contig: string, start: number, end: number, bases: string, was?: string): SequenceStep => ({
  op: 'replace',
  contig,
  start,
  end,
  bases,
  ...(was === undefined ? {} : { was }),
})

function editOf(steps: SequenceStep[], names = ['I'], lengths = [40]): SequenceEdit {
  let edit = emptySequenceEdit('fasta-1', { names, lengths })
  for (const [i, each] of steps.entries()) edit = withSequenceStep(edit, each, i)
  return edit
}

const FILE = 'ACGTACGTAAGGCCTTGATCGATCNNNNACGTTTTTCCCC'

describe('replaceInParts', () => {
  const whole: SeqPart[] = [{ kind: 'file', start: 0, end: 40 }]

  it('types over as many bases as it puts back: a substitution standing in for them', () => {
    expect(replaceInParts(whole, 10, 12, 'TT')).toEqual([
      { kind: 'file', start: 0, end: 10 },
      { kind: 'new', bases: 'TT', over: 10 },
      { kind: 'file', start: 12, end: 40 },
    ])
  })

  it('deletes with nothing, and inserts into nothing', () => {
    expect(replaceInParts(whole, 5, 9, '')).toEqual([
      { kind: 'file', start: 0, end: 5 },
      { kind: 'file', start: 9, end: 40 },
    ])
    expect(replaceInParts(whole, 5, 5, 'GG')).toEqual([
      { kind: 'file', start: 0, end: 5 },
      { kind: 'new', bases: 'GG' },
      { kind: 'file', start: 5, end: 40 },
    ])
  })

  it('maps the first bases of a longer run over the stretch, and inserts the rest', () => {
    expect(replaceInParts(whole, 4, 6, 'AAAA')).toEqual([
      { kind: 'file', start: 0, end: 4 },
      { kind: 'new', bases: 'AA', over: 4 },
      { kind: 'new', bases: 'AA' },
      { kind: 'file', start: 6, end: 40 },
    ])
  })

  it('deletes the last bases of a stretch replaced by fewer', () => {
    expect(replaceInParts(whole, 4, 8, 'C')).toEqual([
      { kind: 'file', start: 0, end: 4 },
      { kind: 'new', bases: 'C', over: 4 },
      { kind: 'file', start: 8, end: 40 },
    ])
  })

  it('merges what is one run again: an insertion deleted, two substitutions side by side', () => {
    const inserted = replaceInParts(whole, 5, 5, 'GG')
    expect(replaceInParts(inserted, 5, 7, '')).toEqual(whole)
    const one = replaceInParts(whole, 10, 11, 'T')
    expect(replaceInParts(one, 11, 12, 'T')).toEqual([
      { kind: 'file', start: 0, end: 10 },
      { kind: 'new', bases: 'TT', over: 10 },
      { kind: 'file', start: 12, end: 40 },
    ])
  })

  it('clamps a stretch to the sequence', () => {
    expect(replaceInParts(whole, 38, 99, '')).toEqual([{ kind: 'file', start: 0, end: 38 }])
    expect(replaceInParts(whole, 50, 60, 'A')).toEqual([
      { kind: 'file', start: 0, end: 40 },
      { kind: 'new', bases: 'A' },
    ])
  })
})

describe('the parts, against the reference splice', () => {
  /** A small deterministic generator, so a failure names its seed. */
  function random(seed: number): () => number {
    let state = seed >>> 0
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 2 ** 32
    }
  }

  it('reads as the edited sequence and says where every base was, over random histories', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const next = random(seed)
      let cells = model(FILE)
      const steps: SequenceStep[] = []
      const count = 1 + Math.floor(next() * 8)
      for (let k = 0; k < count; k++) {
        const length = cells.length
        const start = Math.floor(next() * (length + 1))
        const end = Math.min(length, start + Math.floor(next() * 6))
        const bases = 'ACGTN'.slice(0, Math.floor(next() * 5))
        steps.push(step('I', start, end, bases))
        cells = splice(cells, start, end, bases)
      }
      const edited = EditedReference.of(editOf(steps))
      const want = cells.map((cell) => cell.letter).join('')
      expect(edited.lengthOf('I'), `seed ${seed}`).toBe(want.length)
      expect(text(edited.read('I', 0, want.length, reader(FILE))), `seed ${seed}`).toBe(want)
      // A window anywhere reads as the same window of the whole.
      const from = Math.floor(next() * want.length)
      const to = from + Math.floor(next() * (want.length - from + 1))
      expect(text(edited.read('I', from, to, reader(FILE))), `seed ${seed} [${from}, ${to})`).toBe(want.slice(from, to))
      const lens = edited.lens()
      for (const [bp, cell] of cells.entries()) {
        const place = edited.placeOf('I', bp)
        if (cell.origin < 0) expect(place, `seed ${seed} at ${bp}`).toEqual({ kind: 'inserted' })
        else expect(place?.kind === 'inserted' ? -1 : place?.bp, `seed ${seed} at ${bp}`).toBe(cell.origin)
        if (!cell.typed) expect(place?.kind, `seed ${seed} at ${bp}`).toBe('file')
        // The lens: an edited base is the file's base it stands in, an inserted one a gap.
        if (lens !== null) {
          const back = lens.toOriginal('I', bp)
          expect(back === null ? -1 : back.bp, `seed ${seed} lens at ${bp}`).toBe(cell.origin)
        }
      }
      // A lens only where something moved: a history of substitutions moves nothing.
      const moved = cells.length !== FILE.length || cells.some((cell, i) => cell.origin !== i)
      expect(lens !== null, `seed ${seed}`).toBe(moved)
    }
  })
})

describe('changesOf', () => {
  /** The file with every change put in, from the last back, so each is where the file has it. */
  const applied = (file: string, changes: ReturnType<typeof changesOf>): string =>
    [...changes].reverse().reduce((out, change) => out.slice(0, change.start) + change.bases + out.slice(change.end), file)

  it('names a substitution, an insertion and a deletion where the file has them', () => {
    const edited = EditedReference.of(editOf([step('I', 3, 4, 'G'), step('I', 10, 10, 'TTT'), step('I', 20, 24, '')]))
    expect(changesOf(edited.partsOf('I') ?? [], 40)).toEqual([
      { start: 3, end: 4, bases: 'G', at: 3 },
      { start: 10, end: 10, bases: 'TTT', at: 10 },
      // Where the deletion is in the file: three bases on, past the insertion.
      { start: 17, end: 21, bases: '', at: 20 },
    ])
  })

  it('makes one change of a deletion and the bases typed in its place, and finds one at the end', () => {
    // Two bases shorter after the first step, so the last four are 34–38 of the edit, 36–40 of the file.
    const edited = EditedReference.of(editOf([step('I', 5, 9, 'CC'), step('I', 34, 38, '')]))
    expect(changesOf(edited.partsOf('I') ?? [], 40)).toEqual([
      { start: 5, end: 9, bases: 'CC', at: 5 },
      { start: 36, end: 40, bases: '', at: 34 },
    ])
  })

  it('puts the file back as the edit reads, over random histories, and says where in the edit each change is', () => {
    function random(seed: number): () => number {
      let state = seed >>> 0
      return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        return state / 2 ** 32
      }
    }
    for (let seed = 1; seed <= 300; seed++) {
      const next = random(seed)
      let cells = model(FILE)
      const steps: SequenceStep[] = []
      const count = 1 + Math.floor(next() * 8)
      for (let k = 0; k < count; k++) {
        const start = Math.floor(next() * (cells.length + 1))
        const end = Math.min(cells.length, start + Math.floor(next() * 6))
        const bases = 'ACGTN'.slice(0, Math.floor(next() * 5))
        steps.push(step('I', start, end, bases))
        cells = splice(cells, start, end, bases)
      }
      const want = cells.map((cell) => cell.letter).join('')
      const changes = changesOf(EditedReference.of(editOf(steps)).partsOf('I') ?? [], FILE.length)
      expect(applied(FILE, changes), `seed ${seed}`).toBe(want)
      for (const change of changes) {
        expect(want.slice(change.at, change.at + change.bases.length), `seed ${seed}`).toBe(change.bases)
        // Changes stand apart: a base of the file, kept, between any two.
        expect(change.end >= change.start, `seed ${seed}`).toBe(true)
      }
      for (const [i, change] of changes.entries()) {
        if (i > 0) expect(change.start > changes[i - 1].end, `seed ${seed}`).toBe(true)
      }
    }
  })
})

describe('EditedReference', () => {
  it('leaves an untouched sequence to the file, and knows its length', () => {
    const edited = EditedReference.of(editOf([step('I', 2, 4, '')], ['I', 'II'], [40, 10]))
    expect(edited.partsOf('II')).toBeNull()
    expect(edited.lengthOf('II')).toBe(10)
    expect(edited.lengthOf('I')).toBe(38)
    expect(edited.deltaOf('I')).toBe(-2)
    expect(edited.lengthOf('III')).toBeNull()
    expect(text(edited.read('II', 0, 4, reader('TTTTGGGGCC')))).toBe('TTTT')
  })

  it('gives the browser an assembly at the edited lengths, and the same one where none changed', () => {
    const base = assemblyOf({ uri: 'g.fa', name: 'g', origin: 'fasta', contigs: [{ name: 'I', length: 40 }, { name: 'II', length: 10 }] })
    const substituted = EditedReference.of(editOf([step('I', 3, 4, 'A')], ['I', 'II'], [40, 10]))
    expect(substituted.assembly(base)).toBe(base)
    const grown = EditedReference.of(editOf([step('I', 3, 3, 'AAAA')], ['I', 'II'], [40, 10]))
    expect(grown.assembly(base).contigs).toEqual([
      { name: 'I', length: 44 },
      { name: 'II', length: 10 },
    ])
    expect(grown.assembly(base).total).toBe(54)
  })

  it('marks the runs typed in and the points bases were taken out at', () => {
    const edited = EditedReference.of(
      editOf([step('I', 10, 11, 'G', 'A'), step('I', 20, 23, ''), step('I', 30, 30, 'TTT')]),
    )
    expect(edited.marks('I')).toEqual([
      { kind: 'substituted', from: 10, to: 11 },
      { kind: 'deleted', from: 20, to: 20, deleted: 3 },
      { kind: 'inserted', from: 30, to: 33 },
    ])
    // Only what is in the window.
    expect(edited.marks('I', 25, 40)).toEqual([{ kind: 'inserted', from: 30, to: 33 }])
    // A sequence's last bases taken out is a mark at its new end.
    const cut = EditedReference.of(editOf([step('I', 35, 40, '')]))
    expect(cut.marks('I')).toEqual([{ kind: 'deleted', from: 35, to: 35, deleted: 5 }])
  })

  it('draws every other track through the lens: a gene after a deletion moves up', () => {
    const base = assemblyOf({ uri: 'g.fa', name: 'g', origin: 'fasta', contigs: [{ name: 'I', length: 40 }] })
    const edited = EditedReference.of(editOf([step('I', 10, 15, '')]))
    const axis = assemblyAxis(edited.assembly(base))
    const through = axisThroughEdit(axis, edited.lens())
    // The file's base 20 is the edited sequence's 15: five bases earlier.
    expect(through?.locusToUnit('I', 20)).toBe(15)
    // And the file's 12, deleted, is nowhere drawn.
    expect(through?.locusToUnits('I', 12)).toEqual([])
  })

  it('applies nothing on a sequence the reference has not got', () => {
    const edited = EditedReference.of(editOf([step('chrZ', 1, 2, 'A')]))
    expect(edited.touched).toEqual([])
    expect(edited.lens()).toBeNull()
  })
})

describe('readEdited', () => {
  const parts = replaceInParts([{ kind: 'file', start: 0, end: 40 }], 4, 4, 'NNN')

  it('reads through a promise, for a reference read by range', async () => {
    const read = reader(FILE)
    const got = await readEdited(parts, 0, 10, async (start, end) => read(start, end))
    expect(text(got)).toBe('ACGTNNNACG')
  })

  it('stops where the file runs out, rather than placing what follows wrongly', () => {
    // A file shorter than the sequence it is drawn over: the reference is 40
    // long, the FASTA 6.
    expect(text(readEdited(parts, 0, 12, reader('ACGTAC')))).toBe('ACGTNNNAC')
  })

  it('answers nothing for a sequence the file has not got', () => {
    expect(readEdited([{ kind: 'file', start: 0, end: 10 }], 0, 5, () => undefined)).toBeUndefined()
  })
})

describe('the history', () => {
  it('undoes and redoes, and a fingerprint follows only what is applied', () => {
    const once = editOf([step('I', 1, 2, 'A'), step('I', 5, 6, '')])
    const back = sequenceUndone(once)
    expect(back.cursor).toBe(1)
    expect(EditedReference.of(back).lengthOf('I')).toBe(40)
    expect(sequenceFingerprint(back)).not.toBe(sequenceFingerprint(once))
    expect(sequenceFingerprint(sequenceRedone(back))).toBe(sequenceFingerprint(once))
    expect(sequenceFingerprint(emptySequenceEdit('x', { names: [], lengths: [] }))).toBe('')
  })

  it('takes a gesture’s steps back together', () => {
    let edit = emptySequenceEdit('fasta-1', { names: ['I'], lengths: [40] })
    edit = withSequenceStep(edit, step('I', 0, 1, 'A'), 1)
    edit = withSequenceStep(edit, step('I', 5, 6, 'A'), 2, 'all')
    edit = withSequenceStep(edit, step('I', 9, 10, 'A'), 3, 'all')
    expect(sequenceUndone(edit).cursor).toBe(1)
  })
})

describe('stepWords', () => {
  it('says a step as a reader reads a place: 1-based, inclusive, grouped', () => {
    expect(stepWords(step('II', 726_600, 726_601, 'G', 'A'))).toBe('II:726,601 A → G')
    expect(stepWords(step('II', 726_600, 726_601, 'G'))).toBe('II:726,601 → G')
    expect(stepWords(step('II', 726_600, 726_612, ''))).toBe('II:726,601–726,612 deleted (12 bp)')
    expect(stepWords(step('II', 726_600, 726_600, 'GATTACA'))).toBe('GATTACA inserted after II:726,600')
    expect(stepWords(step('II', 0, 0, 'GA'))).toBe('GA inserted before II:1')
    expect(stepWords(step('II', 10, 13, 'GATTA'))).toBe('II:11–13 (3 bp) → GATTA')
    // A long run by its two ends.
    expect(stepWords(step('II', 10, 10, 'ACGTACGTACGTACGTACGT'))).toBe('ACGTA…TACGT inserted after II:10')
  })
})

describe('basesFromText', () => {
  it('takes what a reader pastes: a GenBank record’s digits and spaces, a FASTA header, lower case, U', () => {
    expect(basesFromText('1 gatcgatcga ucgu\n61 ACGT')).toEqual({ bases: 'GATCGATCGATCGTACGT' })
    expect(basesFromText('>II some words\nACGT\nNNNN\n')).toEqual({ bases: 'ACGTNNNN' })
    expect(basesFromText('ryswkmbdhv')).toEqual({ bases: 'RYSWKMBDHV' })
  })

  it('refuses a letter that is not a base, naming it', () => {
    const refused = basesFromText('ACGXT')
    expect('reason' in refused && refused.reason).toMatch(/“X” is not a base/)
  })
})

describe('reading an edit back', () => {
  it('round-trips through storage, and refuses a step it cannot read', () => {
    const edit = editOf([step('I', 1, 2, 'A', 'C'), step('I', 3, 3, 'GG')])
    expect(readSequenceEdit(JSON.parse(JSON.stringify(edit)))).toEqual(edit)
    const bad = JSON.parse(JSON.stringify(edit))
    bad.history[1].step.bases = 'GGX'
    expect(readSequenceEdit(bad)).toBeNull()
    expect(readSequenceEdit({ ...edit, version: 2 })).toBeNull()
    expect(readSequenceEdit(null)).toBeNull()
  })

  it('is refused over another reference, naming the sequence', () => {
    const edit = editOf([step('I', 1, 2, 'A')])
    expect(sequenceEditMismatch(edit, [{ name: 'I', length: 40 }])).toBeNull()
    expect(sequenceEditMismatch(edit, [{ name: 'I', length: 41 }])).toMatch(/I at 40 bp/)
    expect(sequenceEditMismatch(edit, [{ name: 'II', length: 40 }])).toMatch(/called I/)
  })
})
