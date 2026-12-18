/**
 * What a key does to a sequence being edited (§8.8): the step it makes, and
 * where the caret is after it.
 *
 * A text editor's keys, because that is what a reader editing letters has in
 * their hands already: a base typed replaces what is selected — one base for
 * one is a substitution — or goes in at the caret; ⌫ takes out what is
 * selected or the base before the caret, ⌦ the base after it; ← and → move the
 * caret a base, ⇧ with them stretches the selection from where it began. Pure,
 * so every key is a line of a test: the browser turns a press into one of
 * these and makes the step (`ui/BrowserView.ts`).
 */

import type { SequenceStep } from '../genome/sequenceEdit'

/**
 * Where the reader is in a sequence being edited: the base the selection was
 * begun at (`anchor`) and the one it reaches to (`head`), positions *between*
 * bases — a caret where they are one.
 */
export interface EditSpot {
  contig: string
  anchor: number
  head: number
}

/** The stretch a spot selects, low end first: `[start, end)`. */
export function spotStretch(spot: EditSpot): { start: number; end: number } {
  return { start: Math.min(spot.anchor, spot.head), end: Math.max(spot.anchor, spot.head) }
}

/** A caret at one place. */
export function caretAt(contig: string, at: number): EditSpot {
  return { contig, anchor: at, head: at }
}

/**
 * The letters a key types: the four bases and `N`, `U` as `T`. Not the other
 * IUPAC codes, which go in pasted: W, H, S, V, Y and B are commands here, and
 * a reader who pressed one with a caret in the letters meant the command, not
 * a base nobody would see go in (§8.8).
 */
const TYPED = /^[ACGTUN]$/i

/**
 * Whether a key types a base — the four bases, `U` or `N`: the keys that, on
 * letters selected that may not be edited, say why rather than run the
 * shortcut they are elsewhere (§8.8).
 */
export function isBaseKey(key: string): boolean {
  return TYPED.test(key)
}

/** What a key does: a step and the caret after it, a move of the caret, or nothing it knows. */
export type EditKey = { step: SequenceStep; spot: EditSpot } | { spot: EditSpot } | null

/**
 * A key, read as an edit of `spot` on a sequence `length` bases long.
 *
 * @param was The bases selected, as they read — kept with a substitution, so
 *   its row in the history can say what it was. Absent where not in hand.
 */
export function editForKey(
  key: { key: string; shiftKey?: boolean },
  spot: EditSpot,
  length: number,
  was?: string,
): EditKey {
  const { start, end } = spotStretch(spot)
  const contig = spot.contig
  if (TYPED.test(key.key)) {
    const base = key.key.toUpperCase().replace('U', 'T')
    return {
      step: replace(contig, start, end, base, was),
      spot: caretAt(contig, start + 1),
    }
  }
  switch (key.key) {
    case 'Backspace':
      if (end > start) return { step: replace(contig, start, end, '', was), spot: caretAt(contig, start) }
      if (start === 0) return { spot }
      return { step: replace(contig, start - 1, start, ''), spot: caretAt(contig, start - 1) }
    case 'Delete':
      if (end > start) return { step: replace(contig, start, end, '', was), spot: caretAt(contig, start) }
      if (start >= length) return { spot }
      return { step: replace(contig, start, start + 1, ''), spot: caretAt(contig, start) }
    case 'ArrowLeft':
    case 'ArrowRight': {
      const by = key.key === 'ArrowLeft' ? -1 : 1
      if (key.shiftKey === true) return { spot: { contig, anchor: spot.anchor, head: clamp(spot.head + by, 0, length) } }
      // A selection collapses to the end the arrow points at, as in every editor.
      if (end > start) return { spot: caretAt(contig, by < 0 ? start : end) }
      return { spot: caretAt(contig, clamp(start + by, 0, length)) }
    }
    case 'Home':
      return { spot: key.shiftKey === true ? { contig, anchor: spot.anchor, head: 0 } : caretAt(contig, 0) }
    case 'End':
      return { spot: key.shiftKey === true ? { contig, anchor: spot.anchor, head: length } : caretAt(contig, length) }
    default:
      return null
  }
}

/** Bases put in over a spot — a paste — and the caret after them. */
export function pasteAt(spot: EditSpot, bases: string, was?: string): { step: SequenceStep; spot: EditSpot } {
  const { start, end } = spotStretch(spot)
  return { step: replace(spot.contig, start, end, bases, was), spot: caretAt(spot.contig, start + bases.length) }
}

function replace(contig: string, start: number, end: number, bases: string, was?: string): SequenceStep {
  return { op: 'replace', contig, start, end, bases, ...(was === undefined || was === '' ? {} : { was }) }
}

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value
}
