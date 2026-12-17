/**
 * The keys of a sequence being edited (§8.8), each a step and a caret.
 *
 * A text editor's keys, held to what a text editor does with them: the step a
 * key makes is checked by applying it to the letters, and the caret by where
 * the next letter typed would land.
 */

import { describe, expect, it } from 'vitest'

import { caretAt, editForKey, isBaseKey, pasteAt, spotStretch, type EditSpot } from '@/ui/sequenceEditing'
import type { SequenceStep } from '@/genome/sequenceEdit'

/** The letters after a step, by the plainest splice there is. */
function applied(text: string, step: SequenceStep): string {
  return text.slice(0, step.start) + step.bases + text.slice(step.end)
}

const TEXT = 'ACGTACGT'
const sel = (anchor: number, head: number): EditSpot => ({ contig: 'I', anchor, head })

function press(key: string, spot: EditSpot, shiftKey = false): { text: string; spot: EditSpot } {
  const done = editForKey({ key, shiftKey }, spot, TEXT.length)
  if (done === null) throw new Error(`${key} does nothing`)
  return { text: 'step' in done ? applied(TEXT, done.step) : TEXT, spot: done.spot }
}

describe('a base typed', () => {
  it('goes in at the caret, which moves past it', () => {
    expect(press('g', caretAt('I', 2))).toEqual({ text: 'ACGGTACGT', spot: caretAt('I', 3) })
  })

  it('replaces a selection, one base for one a substitution', () => {
    const done = editForKey({ key: 'A' }, sel(3, 4), TEXT.length, 'T')
    expect(done !== null && 'step' in done && done.step).toEqual({ op: 'replace', contig: 'I', start: 3, end: 4, bases: 'A', was: 'T' })
    expect(press('A', sel(3, 4)).text).toBe('ACGAACGT')
    // Selected backwards, the same stretch.
    expect(press('A', sel(4, 3)).text).toBe('ACGAACGT')
  })

  it('reads U as T and N as N, upper case', () => {
    expect(press('u', caretAt('I', 0)).text).toBe('TACGTACGT')
    expect(press('n', caretAt('I', 0)).text).toBe('NACGTACGT')
  })

  it('is not a letter that is not a base, nor a code for several — those are pasted', () => {
    expect(editForKey({ key: 'x' }, caretAt('I', 1), TEXT.length)).toBeNull()
    expect(editForKey({ key: 'q' }, caretAt('I', 1), TEXT.length)).toBeNull()
    // W, H, S, V, Y and B are commands elsewhere; R and the rest go with them.
    for (const code of ['w', 'h', 's', 'v', 'y', 'b', 'R', 'K', 'M', 'D']) {
      expect(editForKey({ key: code }, caretAt('I', 1), TEXT.length)).toBeNull()
    }
  })
})

describe('deleting', () => {
  it('⌫ takes out the base before the caret, ⌦ the one after', () => {
    expect(press('Backspace', caretAt('I', 2))).toEqual({ text: 'AGTACGT', spot: caretAt('I', 1) })
    expect(press('Delete', caretAt('I', 2))).toEqual({ text: 'ACTACGT', spot: caretAt('I', 2) })
  })

  it('either takes out a selection whole', () => {
    expect(press('Backspace', sel(1, 5))).toEqual({ text: 'ACGT', spot: caretAt('I', 1) })
    expect(press('Delete', sel(5, 1))).toEqual({ text: 'ACGT', spot: caretAt('I', 1) })
  })

  it('does nothing at the end it points past', () => {
    expect(press('Backspace', caretAt('I', 0))).toEqual({ text: TEXT, spot: caretAt('I', 0) })
    expect(press('Delete', caretAt('I', 8))).toEqual({ text: TEXT, spot: caretAt('I', 8) })
  })
})

describe('moving', () => {
  it('moves the caret a base, held to the sequence', () => {
    expect(press('ArrowRight', caretAt('I', 2)).spot).toEqual(caretAt('I', 3))
    expect(press('ArrowLeft', caretAt('I', 0)).spot).toEqual(caretAt('I', 0))
    expect(press('ArrowRight', caretAt('I', 8)).spot).toEqual(caretAt('I', 8))
  })

  it('collapses a selection to the end the arrow points at', () => {
    expect(press('ArrowLeft', sel(2, 6)).spot).toEqual(caretAt('I', 2))
    expect(press('ArrowRight', sel(6, 2)).spot).toEqual(caretAt('I', 6))
  })

  it('stretches a selection from where it began with ⇧', () => {
    const once = press('ArrowRight', caretAt('I', 2), true).spot
    const twice = press('ArrowRight', once, true).spot
    expect(spotStretch(twice)).toEqual({ start: 2, end: 4 })
    expect(spotStretch(press('ArrowLeft', twice, true).spot)).toEqual({ start: 2, end: 3 })
    expect(spotStretch(press('Home', caretAt('I', 5), true).spot)).toEqual({ start: 0, end: 5 })
    expect(press('End', caretAt('I', 5)).spot).toEqual(caretAt('I', 8))
  })
})

describe('pasting', () => {
  it('puts the bases in over the selection, the caret after them', () => {
    const done = pasteAt(sel(2, 4), 'TTTT')
    expect(applied(TEXT, done.step)).toBe('ACTTTTACGT')
    expect(done.spot).toEqual(caretAt('I', 6))
  })
})

describe('the bases’ keys', () => {
  it('are the four bases, U and N, either case — the keys that type — not the other IUPAC codes, nor a key with a name', () => {
    expect(['a', 'C', 'g', 'T', 'u', 'N'].every(isBaseKey)).toBe(true)
    expect(['w', 'R', 'e', 'x', 'Enter', ' ', 'AC'].some(isBaseKey)).toBe(false)
  })
})
