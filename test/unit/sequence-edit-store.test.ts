/**
 * The edit of a reference's bases, as the session keeps it (§8.8): steps, undo
 * and redo, back to the file and forward again; one edited reference at a time;
 * drawn only while the row it edits is there; and a record made on another
 * reference kept untouched rather than applied.
 */

import { describe, expect, it } from 'vitest'

import { SEQUENCE_EDIT_SCOPE, SequenceEditStore } from '@/state/sequenceEdit'
import { recall, remember } from '@/state/UiMemory'
import type { SequenceStep } from '@/genome/sequenceEdit'

const SEQUENCES = [
  { name: 'I', length: 1000 },
  { name: 'II', length: 600 },
]

const step = (contig: string, start: number, end: number, bases: string): SequenceStep => ({ op: 'replace', contig, start, end, bases })

describe('SequenceEditStore', () => {
  it('makes a step, undoes and redoes it, and keeps each on the way', () => {
    const key = 'seq|a.fa'
    const store = new SequenceEditStore(key, () => SEQUENCES, () => 7)
    let heard = 0
    store.subscribe(() => heard++)
    expect(store.reference()).toBeNull()
    expect(store.apply('fa-1', step('I', 10, 20, ''))).toBe(true)
    expect(store.reference()?.lengthOf('I')).toBe(990)
    expect(store.editedEntry()).toBe('fa-1')
    store.undo()
    expect(store.reference()).toBeNull()
    expect(store.canRedo()).toBe(true)
    store.redo()
    expect(store.applied()).toBe(1)
    expect(heard).toBe(3)
    // A fresh store over the same key reads back where it stood.
    const again = new SequenceEditStore(key, () => SEQUENCES)
    expect(again.applied()).toBe(1)
    expect(again.edit()?.history[0].when).toBe(7)
    expect(again.reference()?.lengthOf('I')).toBe(990)
  })

  it('edits one reference at a time, until that one has every step undone', () => {
    const store = new SequenceEditStore('seq|two.fa', () => SEQUENCES)
    store.apply('fa-1', step('I', 1, 2, 'A'))
    expect(store.apply('fa-2', step('I', 1, 2, 'C'))).toBe(false)
    store.revert()
    expect(store.reference()).toBeNull()
    // All undone: the other row may start its own, the first's history let go.
    expect(store.apply('fa-2', step('I', 1, 2, 'C'))).toBe(true)
    expect(store.editedEntry()).toBe('fa-2')
    expect(store.edit()?.history).toHaveLength(1)
  })

  it('is drawn only while the row it edits is there, and gives way once it is gone', () => {
    let present = true
    const store = new SequenceEditStore('seq|gone.fa', () => SEQUENCES, undefined, () => present)
    store.apply('fa-1', step('II', 0, 5, ''))
    expect(store.reference()?.lengthOf('II')).toBe(595)
    present = false
    expect(store.reference()).toBeNull()
    expect(store.editedEntry()).toBeNull()
    // Another row may be edited then, from the file.
    expect(store.apply('fa-2', step('II', 0, 1, 'A'))).toBe(true)
    expect(store.edit()?.entry).toBe('fa-2')
  })

  it('keeps no record of a reference nobody edited, and lets the whole edit go', () => {
    const key = 'seq|none.fa'
    const store = new SequenceEditStore(key, () => SEQUENCES)
    store.apply('fa-1', step('I', 0, 0, 'G'))
    expect(recall(key, SEQUENCE_EDIT_SCOPE)).not.toBeNull()
    store.discard()
    expect(recall(key, SEQUENCE_EDIT_SCOPE)).toBeNull()
    expect(store.edit()).toBeNull()
  })

  it('keeps a record made on another reference untouched, says so, and is replaced by a new step', () => {
    const key = 'seq|other.fa'
    remember(key, SEQUENCE_EDIT_SCOPE, {
      version: 1,
      entry: 'fa-9',
      original: { names: ['I'], lengths: [999] },
      history: [{ step: step('I', 3, 4, 'T'), by: 'reader', when: 1 }],
      cursor: 1,
    })
    const store = new SequenceEditStore(key, () => SEQUENCES)
    expect(store.refusal()).toMatch(/I at 999 bp/)
    expect(store.reference()).toBeNull()
    // Untouched until the reader makes a step.
    expect((recall(key, SEQUENCE_EDIT_SCOPE) as { original: { lengths: number[] } }).original.lengths).toEqual([999])
    store.apply('fa-1', step('I', 0, 1, 'A'))
    expect(store.refusal()).toBeNull()
    expect((recall(key, SEQUENCE_EDIT_SCOPE) as { original: { lengths: number[] } }).original.lengths).toEqual([1000, 600])
  })
})
