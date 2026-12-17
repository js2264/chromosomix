/**
 * The reader's edit of a reference's bases, kept for the session (§8.8).
 *
 * One edit per session: the reference row it edits, its steps, where the
 * cursor stands in them, and the sequences it was made on. A fact about the
 * molecule rather than the window, so kept the way the circular declarations
 * and the §27 edit are (`state/referenceEdit.ts`): in the session's memory,
 * carried in a saved workspace, never in the view state. Everything a step does
 * goes through here, so the browser, the worker and the Tracks card hear of it
 * from one place.
 *
 * **Kept, not applied, where it does not fit.** An edit names the sequences it
 * was made on; one kept for a session whose reference has since changed — a
 * workspace opened over another build — is held untouched and said
 * ({@link SequenceEditStore.refusal}), and only replaced by the reader's next
 * step.
 */

import {
  EditedReference,
  emptySequenceEdit,
  readSequenceEdit,
  sequenceEditMismatch,
  sequenceFingerprint,
  sequenceRedone,
  sequenceUndone,
  withSequenceStep,
  type EditedOriginal,
  type SequenceEdit,
  type SequenceStep,
} from '../genome/sequenceEdit'
import { recall, remember } from './UiMemory'

/** The `UiMemory` scope the edit is kept under. Also in `SessionConfig`'s table. */
export const SEQUENCE_EDIT_SCOPE = 'sequence:edit'

/** What the browser asks of an edit: the parts it draws, and the acts it makes (§8.8). */
export interface SequenceEditHost {
  /** The edit folded, while a step is applied; `null` with none. */
  reference(): EditedReference | null
  /** The reference row edited, while a step is applied; `null` with none. */
  editedEntry(): string | null
  /** Why a kept edit is not drawn, or `null`. */
  refusal(): string | null
  /**
   * Make a step on a reference row. Refused — `false` — on a row other than the
   * one edited while that one has steps applied: one edited reference per
   * session, since the axis is that reference's.
   */
  apply(entry: string, step: SequenceStep, gesture?: string): boolean
  undo(): void
  redo(): void
  /** Every step undone, and kept to be redone. */
  revert(): void
  canUndo(): boolean
  canRedo(): boolean
  /** Steps applied. */
  applied(): number
  /** The edit as it stands, history and cursor, or `null` where none was ever made. */
  edit(): SequenceEdit | null
  subscribe(listener: () => void): () => void
}

/** The edit of the session's reference. */
export class SequenceEditStore implements SequenceEditHost {
  private held: SequenceEdit | null
  private folded: EditedReference | null = null
  private readonly listeners = new Set<() => void>()
  private readonly refused: string | null

  /**
   * @param key The session's memory key.
   * @param sequences The session's sequences as the file has them: what a new
   *   edit is made on, and what a kept one is checked against.
   * @param present Whether a reference row is on the Tracks card: an edit is
   *   drawn while the row it edits is there, and only then — one closed, or
   *   not yet restored after a reload, leaves the browser as the files have it.
   */
  constructor(
    private readonly key: string,
    private readonly sequences: () => ReadonlyArray<{ name: string; length: number }>,
    private readonly clock: () => number = () => Date.now(),
    private readonly present: (entry: string) => boolean = () => true,
  ) {
    const stored = readSequenceEdit(recall<unknown>(key, SEQUENCE_EDIT_SCOPE))
    const wrong = stored === null ? null : sequenceEditMismatch(stored, sequences())
    this.refused = wrong === null ? null : `The edit kept for this session’s reference was made on another one. ${wrong}`
    this.held = wrong === null ? stored : null
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  edit(): SequenceEdit | null {
    return this.held
  }

  refusal(): string | null {
    return this.held === null || this.held.history.length === 0 ? this.refused : null
  }

  reference(): EditedReference | null {
    if (this.held === null || this.held.cursor === 0 || !this.present(this.held.entry)) return null
    this.folded ??= EditedReference.of(this.held)
    return this.folded
  }

  editedEntry(): string | null {
    return this.held !== null && this.held.cursor > 0 && this.present(this.held.entry) ? this.held.entry : null
  }

  /** The row the edit is of, applied or all undone; `null` where none was made. */
  entry(): string | null {
    return this.held !== null && this.held.history.length > 0 ? this.held.entry : null
  }

  applied(): number {
    return this.held?.cursor ?? 0
  }

  canUndo(): boolean {
    return (this.held?.cursor ?? 0) > 0
  }

  canRedo(): boolean {
    return this.held !== null && this.held.cursor < this.held.history.length
  }

  /** What the applied steps are known by: changes whenever they do. */
  fingerprint(): string {
    return sequenceFingerprint(this.held)
  }

  apply(entry: string, step: SequenceStep, gesture?: string): boolean {
    const held = this.held
    const other = held !== null && held.entry !== entry
    if (other && held.cursor > 0 && this.present(held.entry)) return false
    // A first step — or one on another row, once the edited one has every step
    // undone or has been closed — starts the edit afresh, on the sequences as
    // the file has them now.
    const base = held === null || other ? emptySequenceEdit(entry, this.original()) : held
    this.set(withSequenceStep(base, step, this.clock(), gesture))
    return true
  }

  undo(): void {
    if (this.held !== null) this.set(sequenceUndone(this.held))
  }

  redo(): void {
    if (this.held !== null) this.set(sequenceRedone(this.held))
  }

  /** Move the cursor to just after `count` steps: a row of the history, pressed. */
  goTo(count: number): void {
    if (this.held === null) return
    const cursor = Math.max(0, Math.min(this.held.history.length, Math.trunc(count)))
    if (cursor !== this.held.cursor) this.set({ ...this.held, cursor })
  }

  revert(): void {
    this.goTo(0)
  }

  /** Let the whole edit go, history and all: the row it edits was closed. */
  discard(): void {
    if (this.held === null) return
    this.set(null)
  }

  /** Replace the lot — how a workspace arrives. */
  replace(edit: SequenceEdit): void {
    this.set(edit)
  }

  private original(): EditedOriginal {
    const sequences = this.sequences()
    return { names: sequences.map((sequence) => sequence.name), lengths: sequences.map((sequence) => sequence.length) }
  }

  private set(next: SequenceEdit | null): void {
    if (next === this.held) return
    this.held = next
    this.folded = null
    // An empty history is not kept at all, so a reference nobody edited leaves
    // no record — and a workspace from it carries no field.
    remember(this.key, SEQUENCE_EDIT_SCOPE, next === null || next.history.length === 0 ? null : next)
    for (const listener of this.listeners) listener()
  }
}
