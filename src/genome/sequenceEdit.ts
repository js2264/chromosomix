/**
 * An edit of a reference's bases, and the lens it makes (SPECS §8.8).
 *
 * The other edit of the reference (§27, `genome/edit.ts`) moves stretches: it
 * cuts, turns and joins the pieces a contact map says were put together wrong,
 * and every base it shows is a base of the file. This one changes the bases
 * themselves — a substitution, a deletion, an insertion — the edits a reader
 * makes to a construct, a synthetic chromosome or a site they want gone, in the
 * 1D browser, where the letters are drawn. It is its own module because its
 * question is different: not *where did this stretch go* but *what does this
 * base now read*, and a base typed in is a base no file holds.
 *
 * ## One step, in the coordinates it was made in
 *
 * Every edit is a **replace**: the stretch `[start, end)` of one sequence, as
 * the sequence read when the step was made, replaced by `bases`. A
 * substitution is a replace of as many bases as it puts back, a deletion one
 * of nothing, an insertion one of an empty stretch — so typing, deleting,
 * pasting over a selection and cutting it are four uses of one step, and the
 * history (`genome/history.ts`, the one the §27 edit keeps) replays them from
 * the file in order.
 *
 * ## The parts: the file's stretches, and the bases typed in
 *
 * The fold of the history is, per edited sequence, a list of **parts**: a
 * stretch of the file's sequence, or bases the reader typed. A typed run that
 * replaced as many of the file's bases **stands in** for them (`over`): a
 * substitution keeps its place in the file, so a coverage track or a gene drawn
 * across it is drawn across it still — a point mutation does not take a base
 * out of the genome. A typed run that replaced nothing is **inserted**, and is
 * nowhere in the file. A stretch replaced by fewer bases than it held loses its
 * last ones: they are **deleted**, and so is everything a step replaced with
 * nothing. Base for base from the left, which is what a reader typing over a
 * selection means.
 *
 * ## The lens
 *
 * Every other track is in the file's coordinates, and is drawn through the
 * edit the way §27's tracks are drawn through that one: each edited sequence on
 * the axis becomes the stretches of the file it is made of (`edit/axis.ts`),
 * so a gene after a deletion is drawn where the deletion moved it and nothing
 * is drawn in an inserted run. That lens is an `EditedAssembly` of the file's
 * sequences, **under their own names** — a chromosome with a point mutation is
 * still that chromosome — whose pieces are the file's stretches and whose gaps
 * are the inserted runs ({@link EditedReference.lens}). An edit of
 * substitutions alone moves nothing, and has no lens.
 *
 * ## The bases
 *
 * The letters are the one thing the lens cannot carry, since a typed base is
 * in no file. The annotations worker holds the reference, so the parts are
 * handed to it and it answers every window of the edited sequence in edited
 * coordinates ({@link readEdited}) — the letters, their GC, the reading frames,
 * a copy, a search, the FASTA written out. The tasks of the Analysis panel read
 * the file as it was opened, which is what their provenance and their command
 * line can name.
 *
 * Pure: no DOM, no worker, no store. 0-based and half-open throughout.
 */

import { appliedSteps, fnv1a, pushStep, stepBack, stepForward, type HistoryEntryOf, type HistoryOf } from './history'
import { EditedAssembly, type EditedSequence, type Part } from './edit'
import type { Assembly } from './assembly'

/** What a stored edit's `version` must say to be read. */
export const SEQUENCE_EDIT_VERSION = 1

/**
 * The longest run of bases one step may put in: ten megabases, a whole yeast
 * chromosome pasted twice over. A paste longer than that is a genome, and a
 * genome is a FASTA to open rather than a step to keep in session memory.
 */
export const STEP_BASES_MAX = 10_000_000

/** How many of the bases a step replaced it keeps, to say what they were. */
export const WAS_MAX = 64

/** One step: the stretch `[start, end)` of `contig`, as it read then, replaced by `bases`. */
export interface SequenceStep {
  op: 'replace'
  /** The sequence, under the name the session's axis gives it. */
  contig: string
  start: number
  end: number
  /** Upper-case IUPAC letters, or nothing for a deletion. */
  bases: string
  /**
   * The bases it replaced, as they read when it was made — where they were in
   * hand and no more than {@link WAS_MAX}: what the history and the readout say
   * a substitution was (`A → G`). Words only; nothing is computed from it.
   */
  was?: string
}

/** A history entry of a sequence edit. */
export type SequenceHistoryEntry = HistoryEntryOf<SequenceStep>

/** The sequences an edit was made on: the axis's names and their lengths, in order. */
export interface EditedOriginal {
  names: readonly string[]
  lengths: readonly number[]
}

/**
 * An edit of one reference: the steps, the cursor, and what it was made on.
 *
 * A fact about the reference row (`entry`) in one session, kept beside the
 * session's other memory and carried in a workspace (`state/sequenceEdit.ts`).
 */
export interface SequenceEdit extends HistoryOf<SequenceStep> {
  version: typeof SEQUENCE_EDIT_VERSION
  /** The reference row edited: its id on the Tracks card. */
  entry: string
  original: EditedOriginal
}

/** A new, empty edit of a reference. */
export function emptySequenceEdit(entry: string, original: EditedOriginal): SequenceEdit {
  return {
    version: SEQUENCE_EDIT_VERSION,
    entry,
    original: { names: [...original.names], lengths: [...original.lengths] },
    history: [],
    cursor: 0,
  }
}

/** The edit with one more step, any undone ones dropped. */
export function withSequenceStep(edit: SequenceEdit, step: SequenceStep, when: number, gesture?: string): SequenceEdit {
  return pushStep(edit, step, 'reader', when, undefined, gesture)
}

/** One step back, a gesture's steps together. */
export function sequenceUndone(edit: SequenceEdit): SequenceEdit {
  return stepBack(edit)
}

/** One step forward again, a gesture's steps together. */
export function sequenceRedone(edit: SequenceEdit): SequenceEdit {
  return stepForward(edit)
}

/**
 * A short string that changes whenever the applied steps do, and never with
 * what was undone past them: what a search and the worker's copy are keyed by.
 */
export function sequenceFingerprint(edit: SequenceEdit | null): string {
  if (edit === null || edit.cursor === 0) return ''
  return `${edit.cursor}:${fnv1a(JSON.stringify(appliedSteps(edit)))}`
}

// ---------------------------------------------------------------------------
// Typed bases
// ---------------------------------------------------------------------------

/** The letters a step may put in: the IUPAC alphabet, `N` among them. */
const IUPAC = /^[ACGTRYSWKMBDHVN]*$/

/**
 * Text as the bases a step puts in, or why it is not.
 *
 * What a reader pastes is as often a GenBank record's `1 gatcgatcga` or a
 * line copied out of a FASTA as it is bare letters, so whitespace and digits
 * are dropped, a `>` header line is dropped with its line, and the rest is read
 * upper-case, `U` as `T`. Anything left that is not a IUPAC base is refused,
 * named, rather than written into a genome.
 */
export function basesFromText(text: string): { bases: string } | { reason: string } {
  const body = text
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('>'))
    .join('')
    .replace(/[\s\d]+/g, '')
    .toUpperCase()
    .replace(/U/g, 'T')
  if (body.length > STEP_BASES_MAX) {
    return { reason: `${body.length.toLocaleString()} bases is more than one edit puts in (${STEP_BASES_MAX.toLocaleString()}).` }
  }
  if (!IUPAC.test(body)) {
    const bad = body.split('').find((letter) => !IUPAC.test(letter)) ?? '?'
    return { reason: `“${bad}” is not a base. A sequence is A, C, G, T, N and the IUPAC codes R Y S W K M B D H V.` }
  }
  return { bases: body }
}

// ---------------------------------------------------------------------------
// The fold
// ---------------------------------------------------------------------------

/** A stretch of the file's sequence, `[start, end)` on it. */
export interface FilePart {
  kind: 'file'
  start: number
  end: number
}

/**
 * Bases the reader put in. `over` is where in the file the first of them
 * stands — a substitution, one for one with the file's bases from there —
 * and absent for an insertion, which is nowhere in the file.
 */
export interface NewPart {
  kind: 'new'
  bases: string
  over?: number
}

export type SeqPart = FilePart | NewPart

/** How many bases a part is. */
export function seqPartLength(part: SeqPart): number {
  return part.kind === 'file' ? part.end - part.start : part.bases.length
}

/** A run of the removed stretch: where it was in the file, or `-1` for bases that were nowhere in it. */
interface Run {
  over: number
  length: number
}

/**
 * The file's positions of the first `count` bases of a run of parts, as runs:
 * what the bases typed over them stand in for, one for one.
 */
function placesOf(parts: readonly SeqPart[], count: number): Run[] {
  const out: Run[] = []
  let left = count
  for (const part of parts) {
    if (left <= 0) break
    const length = Math.min(left, seqPartLength(part))
    const over = part.kind === 'file' ? part.start : (part.over ?? -1)
    const last = out[out.length - 1]
    if (last !== undefined && last.over >= 0 && over >= 0 && last.over + last.length === over) last.length += length
    else if (last !== undefined && last.over < 0 && over < 0) last.length += length
    else out.push({ over, length })
    left -= length
  }
  return out
}

/** The part cut to `[from, to)` of its own bases. */
function slicePart(part: SeqPart, from: number, to: number): SeqPart {
  if (part.kind === 'file') return { kind: 'file', start: part.start + from, end: part.start + to }
  return part.over === undefined
    ? { kind: 'new', bases: part.bases.slice(from, to) }
    : { kind: 'new', bases: part.bases.slice(from, to), over: part.over + from }
}

/**
 * Parts with nothing in them dropped and neighbours that are one run merged: two
 * stretches of the file end to end, two runs inserted side by side, two runs
 * standing in for consecutive bases of the file.
 */
function coalesce(parts: readonly SeqPart[]): SeqPart[] {
  const out: SeqPart[] = []
  for (const part of parts) {
    if (seqPartLength(part) === 0) continue
    const last = out[out.length - 1]
    if (last?.kind === 'file' && part.kind === 'file' && last.end === part.start) {
      out[out.length - 1] = { kind: 'file', start: last.start, end: part.end }
      continue
    }
    if (last?.kind === 'new' && part.kind === 'new') {
      if (last.over === undefined && part.over === undefined) {
        out[out.length - 1] = { kind: 'new', bases: last.bases + part.bases }
        continue
      }
      if (last.over !== undefined && part.over !== undefined && last.over + last.bases.length === part.over) {
        out[out.length - 1] = { kind: 'new', bases: last.bases + part.bases, over: last.over }
        continue
      }
    }
    out.push(part)
  }
  return out
}

/**
 * One step on one sequence's parts: `[start, end)` replaced by `bases`, the
 * first of them standing in for the file's bases they replace, base for base,
 * the rest inserted, and the replaced bases left over deleted.
 */
export function replaceInParts(parts: readonly SeqPart[], start: number, end: number, bases: string): SeqPart[] {
  const total = parts.reduce((sum, part) => sum + seqPartLength(part), 0)
  const from = Math.max(0, Math.min(total, Math.round(start)))
  const to = Math.max(from, Math.min(total, Math.round(end)))
  const before: SeqPart[] = []
  const removed: SeqPart[] = []
  const after: SeqPart[] = []
  let offset = 0
  for (const part of parts) {
    const length = seqPartLength(part)
    const a = offset
    const b = offset + length
    offset = b
    if (b <= from) {
      before.push(part)
      continue
    }
    if (a >= to) {
      after.push(part)
      continue
    }
    if (a < from) before.push(slicePart(part, 0, from - a))
    removed.push(slicePart(part, Math.max(0, from - a), Math.min(length, to - a)))
    if (b > to) after.push(slicePart(part, to - a, length))
  }
  const typed: SeqPart[] = []
  let at = 0
  for (const run of placesOf(removed, Math.min(to - from, bases.length))) {
    const chunk = bases.slice(at, at + run.length)
    typed.push(run.over >= 0 ? { kind: 'new', bases: chunk, over: run.over } : { kind: 'new', bases: chunk })
    at += run.length
  }
  if (at < bases.length) typed.push({ kind: 'new', bases: bases.slice(at) })
  return coalesce([...before, ...typed, ...after])
}

/** What a stored step may be read as, or `null`: storage outlives code, and a workspace is a file. */
function readStep(value: unknown): SequenceStep | null {
  if (value === null || typeof value !== 'object') return null
  const { op, contig, start, end, bases, was } = value as Record<string, unknown>
  if (op !== 'replace' || typeof contig !== 'string' || typeof bases !== 'string') return null
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isInteger(start) || !Number.isInteger(end)) return null
  if (start < 0 || end < start || bases.length > STEP_BASES_MAX || !IUPAC.test(bases)) return null
  return {
    op: 'replace',
    contig,
    start,
    end,
    bases,
    ...(typeof was === 'string' && was.length <= WAS_MAX ? { was } : {}),
  }
}

/**
 * A stored edit, checked field by field on the way in; `null` where it will
 * not read, and every step of it or none.
 */
export function readSequenceEdit(stored: unknown): SequenceEdit | null {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return null
  const value = stored as Record<string, unknown>
  if (value['version'] !== SEQUENCE_EDIT_VERSION || typeof value['entry'] !== 'string') return null
  const original = value['original'] as Record<string, unknown> | undefined
  const names = original?.['names']
  const lengths = original?.['lengths']
  if (!Array.isArray(names) || !Array.isArray(lengths) || names.length !== lengths.length) return null
  if (!names.every((name) => typeof name === 'string')) return null
  if (!lengths.every((length) => typeof length === 'number' && Number.isFinite(length) && length >= 0)) return null
  const history = value['history']
  if (!Array.isArray(history)) return null
  const entries: SequenceHistoryEntry[] = []
  for (const raw of history) {
    if (raw === null || typeof raw !== 'object') return null
    const { step, when, gesture } = raw as Record<string, unknown>
    const read = readStep(step)
    if (read === null) return null
    entries.push({
      step: read,
      by: 'reader',
      when: typeof when === 'number' && Number.isFinite(when) ? when : 0,
      ...(typeof gesture === 'string' && gesture !== '' ? { gesture } : {}),
    })
  }
  const cursor = value['cursor']
  return {
    version: SEQUENCE_EDIT_VERSION,
    entry: value['entry'],
    original: { names: names as string[], lengths: lengths as number[] },
    history: entries,
    cursor: typeof cursor === 'number' && Number.isInteger(cursor) ? Math.max(0, Math.min(entries.length, cursor)) : entries.length,
  }
}

/**
 * Why an edit cannot be drawn over these sequences, or `null` where it can:
 * one it names is not among them, or not at the length it was made on — the
 * edit of another reference, or of another build of this one (§10).
 */
export function sequenceEditMismatch(edit: SequenceEdit, sequences: ReadonlyArray<{ name: string; length: number }>): string | null {
  const lengths = new Map(sequences.map((sequence) => [sequence.name, sequence.length]))
  const named = new Set(appliedSteps(edit).map((step) => step.contig))
  for (const [index, name] of edit.original.names.entries()) {
    if (!named.has(name)) continue
    const length = lengths.get(name)
    if (length === undefined) return `It was made on a sequence called ${name}, which this reference does not have.`
    if (length !== edit.original.lengths[index]) {
      return `It was made on ${name} at ${edit.original.lengths[index].toLocaleString()} bp, and this reference’s is ${length.toLocaleString()} bp.`
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// The edited reference
// ---------------------------------------------------------------------------

/** An edited place under the pointer, as the readout says it (§8.8). */
export type EditedPlace =
  | { kind: 'file'; bp: number }
  | { kind: 'typed'; bp: number; over: number }
  | { kind: 'inserted' }

/** What an edit did, where, in edited coordinates: what the lane marks (§8.8). */
export interface EditMark {
  kind: 'substituted' | 'inserted' | 'deleted'
  /** `[from, to)` on the edited sequence; a deletion is a point, `from === to`. */
  from: number
  to: number
  /** The bases a deletion took, how many. */
  deleted?: number
}

/**
 * An edit folded: every edited sequence's parts, and the questions asked of
 * them. Read-only, rebuilt whenever the edit's applied steps change.
 */
export class EditedReference {
  readonly edit: SequenceEdit
  private readonly originalLength = new Map<string, number>()
  private readonly folded = new Map<string, SeqPart[]>()
  /** Per edited sequence, the offset each part starts at, and the total. */
  private readonly offsets = new Map<string, number[]>()
  private held: EditedAssembly | null | undefined = undefined

  private constructor(edit: SequenceEdit) {
    this.edit = edit
    edit.original.names.forEach((name, i) => this.originalLength.set(name, edit.original.lengths[i]))
    for (const step of appliedSteps(edit)) {
      const length = this.originalLength.get(step.contig)
      // A step on a sequence the reference has not got does nothing: it was made
      // on another one, and is kept but not applied.
      if (length === undefined) continue
      const parts = this.folded.get(step.contig) ?? [{ kind: 'file', start: 0, end: length }]
      this.folded.set(step.contig, replaceInParts(parts, step.start, step.end, step.bases))
    }
    for (const [name, parts] of this.folded) {
      const offsets: number[] = []
      let at = 0
      for (const part of parts) {
        offsets.push(at)
        at += seqPartLength(part)
      }
      offsets.push(at)
      this.offsets.set(name, offsets)
    }
  }

  static of(edit: SequenceEdit): EditedReference {
    return new EditedReference(edit)
  }

  /** Whether any step is applied. */
  get edited(): boolean {
    return this.edit.cursor > 0
  }

  /** The sequences an applied step touched, in the original's order. */
  get touched(): string[] {
    return this.edit.original.names.filter((name) => this.folded.has(name))
  }

  /** A sequence's parts, or `null` where no step touched it. */
  partsOf(contig: string): readonly SeqPart[] | null {
    return this.folded.get(contig) ?? null
  }

  /** Every touched sequence's parts, as the worker is handed them. */
  wire(): Record<string, SeqPart[]> {
    return Object.fromEntries(this.folded)
  }

  /** A sequence's edited length; the original's where untouched, `null` for one it does not name. */
  lengthOf(contig: string): number | null {
    const offsets = this.offsets.get(contig)
    if (offsets !== undefined) return offsets[offsets.length - 1]
    return this.originalLength.get(contig) ?? null
  }

  /** How much longer than the file a sequence now is: negative for one made shorter. */
  deltaOf(contig: string): number {
    const now = this.lengthOf(contig)
    const was = this.originalLength.get(contig)
    return now === null || was === undefined ? 0 : now - was
  }

  /**
   * An assembly with the edited lengths: the browser's axis over the edited
   * sequences. The same object where nothing changed a length, so a view that
   * keys on identity does not rebuild for a substitution.
   */
  assembly(base: Assembly): Assembly {
    if (!base.contigs.some((contig) => this.deltaOf(contig.name) !== 0)) return base
    const contigs = base.contigs.map((contig) => ({ name: contig.name, length: Math.max(0, contig.length + this.deltaOf(contig.name)) }))
    return { ...base, contigs, total: contigs.reduce((sum, contig) => sum + contig.length, 0) }
  }

  /**
   * The lens between the edited sequences and the file's (§8.8, §27.7), or
   * `null` where nothing moved: each edited sequence the stretches of the file
   * it is made of, under its own name, a typed run that stands in for the
   * file's bases among them and an inserted one a gap that draws nothing.
   */
  lens(): EditedAssembly | null {
    if (this.held !== undefined) return this.held
    let moved = false
    const sequences: EditedSequence[] = this.edit.original.names.map((name, index) => {
      const length = this.edit.original.lengths[index]
      const parts = this.folded.get(name)
      if (parts === undefined) return { name, parts: [{ id: name, sequence: name, start: 0, end: length, strand: 1 }] }
      const laid: Part[] = []
      for (const part of parts) {
        const over = part.kind === 'file' ? part.start : part.over
        const size = seqPartLength(part)
        const last = laid[laid.length - 1]
        if (over === undefined) {
          if (last !== undefined && 'gap' in last) last.gap += size
          else laid.push({ gap: size })
          continue
        }
        if (last !== undefined && !('gap' in last) && last.end === over) last.end = over + size
        else laid.push({ id: `${name}~${laid.length}`, sequence: name, start: over, end: over + size, strand: 1 })
      }
      const whole = laid.length === 1 && !('gap' in laid[0]) && laid[0].start === 0 && laid[0].end === length
      if (!whole) moved = true
      return { name, parts: whole ? [{ id: name, sequence: name, start: 0, end: length, strand: 1 }] : laid }
    })
    this.held = moved ? EditedAssembly.fromSequences(this.edit.original, sequences) : null
    return this.held
  }

  /** What an edited base is: one of the file's, one typed over one of the file's, or one inserted. */
  placeOf(contig: string, bp: number): EditedPlace | null {
    const parts = this.folded.get(contig)
    const offsets = this.offsets.get(contig)
    if (parts === undefined || offsets === undefined) {
      const length = this.originalLength.get(contig)
      return length === undefined || bp < 0 || bp >= length ? null : { kind: 'file', bp }
    }
    const index = partAt(offsets, bp)
    if (index < 0) return null
    const part = parts[index]
    const k = bp - offsets[index]
    if (part.kind === 'file') return { kind: 'file', bp: part.start + k }
    return part.over === undefined ? { kind: 'inserted' } : { kind: 'typed', bp: part.over + k, over: part.over }
  }

  /** Every mark in `[from, to)` of an edited sequence: the runs typed in, and the points bases were taken out at. */
  marks(contig: string, from = 0, to = Number.POSITIVE_INFINITY): EditMark[] {
    const parts = this.folded.get(contig)
    const offsets = this.offsets.get(contig)
    if (parts === undefined || offsets === undefined) return []
    const out: EditMark[] = []
    // The file's position the next part would take up if nothing were deleted.
    let expected = 0
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      const start = offsets[i]
      const end = offsets[i + 1]
      const over = part.kind === 'file' ? part.start : part.over
      if (over !== undefined) {
        if (over > expected && start >= from && start <= to) out.push({ kind: 'deleted', from: start, to: start, deleted: over - expected })
        expected = over + (end - start)
      }
      if (part.kind === 'new' && end > from && start < to) {
        out.push({ kind: part.over === undefined ? 'inserted' : 'substituted', from: start, to: end })
      }
    }
    const length = this.originalLength.get(contig) ?? expected
    const last = offsets[offsets.length - 1]
    if (length > expected && last >= from && last <= to) out.push({ kind: 'deleted', from: last, to: last, deleted: length - expected })
    return out
  }

  /** The edited bases `[from, to)` of a sequence, read through `original` for the file's own. */
  read(contig: string, from: number, to: number, original: (start: number, end: number) => Uint8Array | undefined): Uint8Array | undefined {
    const parts = this.folded.get(contig)
    if (parts === undefined) return original(from, to)
    return readEdited(parts, from, to, original)
  }
}

/** The index of the part an offset falls in, or `-1` outside. */
function partAt(offsets: readonly number[], bp: number): number {
  if (bp < 0 || bp >= offsets[offsets.length - 1]) return -1
  let low = 0
  let high = offsets.length - 2
  while (low <= high) {
    const mid = (low + high) >> 1
    if (bp < offsets[mid]) high = mid - 1
    else if (bp >= offsets[mid + 1]) low = mid + 1
    else return mid
  }
  return -1
}

/**
 * The edited bases `[from, to)` of one sequence's parts: the file's stretches
 * read through `original`, the typed ones written out. Clamped to the edited
 * sequence; a stretch the file does not have — past its end, or a sequence it
 * lacks — is left out short rather than invented, as a read of the file is.
 *
 * Sync and async in one: `original` may return a promise (a reference read by
 * range, §8.8), and then so does this.
 */
export function readEdited(
  parts: readonly SeqPart[],
  from: number,
  to: number,
  original: (start: number, end: number) => Uint8Array | undefined,
): Uint8Array | undefined
export function readEdited(
  parts: readonly SeqPart[],
  from: number,
  to: number,
  original: (start: number, end: number) => Promise<Uint8Array | undefined>,
): Promise<Uint8Array | undefined>
export function readEdited(
  parts: readonly SeqPart[],
  from: number,
  to: number,
  original: (start: number, end: number) => Uint8Array | undefined | Promise<Uint8Array | undefined>,
): Uint8Array | undefined | Promise<Uint8Array | undefined> {
  const total = parts.reduce((sum, part) => sum + seqPartLength(part), 0)
  const a = Math.max(0, Math.min(total, Math.floor(from)))
  const b = Math.max(a, Math.min(total, Math.ceil(to)))
  // Each part's share of the window, in order: bytes in hand, or a read to make.
  const pieces: Array<Uint8Array | { start: number; end: number }> = []
  let offset = 0
  for (const part of parts) {
    const length = seqPartLength(part)
    const lo = Math.max(a, offset)
    const hi = Math.min(b, offset + length)
    if (hi > lo) {
      if (part.kind === 'file') pieces.push({ start: part.start + (lo - offset), end: part.start + (hi - offset) })
      else pieces.push(asciiBytes(part.bases.slice(lo - offset, hi - offset)))
    }
    offset += length
    if (offset >= b) break
  }
  const reads = pieces.map((piece) => (piece instanceof Uint8Array ? piece : original(piece.start, piece.end)))
  const join = (got: ReadonlyArray<Uint8Array | undefined>): Uint8Array | undefined => {
    // A sequence the file has not got at all answers nothing, as a read of it does.
    if (got.length > 0 && got[0] === undefined) return undefined
    const chunks: Uint8Array[] = []
    let length = 0
    for (const [i, bytes] of got.entries()) {
      if (bytes === undefined) break
      const piece = pieces[i]
      const want = piece instanceof Uint8Array ? piece.length : piece.end - piece.start
      const take = bytes.subarray(0, Math.min(want, bytes.length))
      chunks.push(take)
      length += take.length
      // A stretch the file holds less of than asked — its end — ends the window
      // there: what follows it would be drawn at the wrong place.
      if (take.length < want) break
    }
    const out = new Uint8Array(length)
    let at = 0
    for (const chunk of chunks) {
      out.set(chunk, at)
      at += chunk.length
    }
    return out
  }
  if (reads.some((read) => read instanceof Promise)) return Promise.all(reads).then(join)
  return join(reads as Array<Uint8Array | undefined>)
}

/**
 * The file's stretch `[low, high)` an edited window `[from, to)` reads from —
 * the span of every stretch of the file in it — or `null` where all of it was
 * typed in. What a reference read by range is asked for in one read.
 */
export function fileSpan(parts: readonly SeqPart[], from: number, to: number): [number, number] | null {
  let low = Number.POSITIVE_INFINITY
  let high = Number.NEGATIVE_INFINITY
  let offset = 0
  for (const part of parts) {
    const length = seqPartLength(part)
    const lo = Math.max(from, offset)
    const hi = Math.min(to, offset + length)
    if (hi > lo && part.kind === 'file') {
      low = Math.min(low, part.start + (lo - offset))
      high = Math.max(high, part.start + (hi - offset))
    }
    offset += length
    if (offset >= to) break
  }
  return high > low ? [low, high] : null
}

/**
 * One change the edit makes to the file's sequence, net of every step that
 * made it: the file's stretch `[start, end)` reads `bases` instead — empty for
 * a deletion, `start === end` for an insertion. `at` is where `bases` begin in
 * the edited sequence.
 */
export interface EditedChange {
  start: number
  end: number
  bases: string
  at: number
}

/**
 * What an edit changed in one sequence, as the file has it (§8.8): every
 * stretch where the edited sequence does not read the file's own bases, in
 * order, each the widest run with no base of the file kept unchanged inside it
 * — a deletion and the bases typed in its place are one change. Bases typed
 * over the file's are a change here even where they are the same letters; the
 * writer of the list (`ui/sequenceExport.ts`) compares them with the file's.
 *
 * The file's positions only rise along the parts — a step replaces a stretch
 * by bases and never moves one — so one walk, the file's cursor behind it,
 * finds every change: a jump of the cursor is a deletion, bases standing in
 * for the file's are a substitution, and bases standing in for nothing are an
 * insertion. `length` is the sequence's length in the file, so a deletion at
 * its end is found.
 */
export function changesOf(parts: readonly SeqPart[], length: number): EditedChange[] {
  const out: EditedChange[] = []
  let open: EditedChange | null = null
  let file = 0
  let edited = 0
  const grow = (to: number, bases: string): void => {
    open ??= { start: file, end: file, bases: '', at: edited }
    open.end = Math.max(open.end, to)
    open.bases += bases
  }
  for (const part of parts) {
    if (part.kind === 'file') {
      if (part.start > file) grow(part.start, '')
      if (open !== null) out.push(open)
      open = null
      file = part.end
      edited += part.end - part.start
      continue
    }
    if (part.over !== undefined) {
      if (part.over > file) grow(part.over, '')
      grow(part.over + part.bases.length, part.bases)
      file = part.over + part.bases.length
    } else {
      grow(file, part.bases)
    }
    edited += part.bases.length
  }
  if (length > file) grow(length, '')
  if (open !== null) out.push(open)
  return out
}

/** A string of ASCII letters as bytes. */
function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0x7f
  return out
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** A run of bases short enough for a line: the whole of it up to a dozen, its ends past that. */
export function shortBases(bases: string, room = 12): string {
  if (bases.length <= room) return bases
  const side = Math.max(2, Math.floor((room - 1) / 2))
  return `${bases.slice(0, side)}…${bases.slice(-side)}`
}

/**
 * A step in words, as the history lists it and the console writes it (§8.8):
 * `II:726,601 A → G`, `II:726,601–726,612 deleted (12 bp)`,
 * `GATTACA inserted after II:726,600`, `II:726,601–726,603 (3 bp) → GATTA`.
 * 1-based and inclusive, as every place a reader reads is (§26.1).
 */
export function stepWords(step: SequenceStep): string {
  const group = (n: number): string => n.toLocaleString('en-US')
  const span = step.end - step.start
  const where =
    span <= 1 ? `${step.contig}:${group(step.start + 1)}` : `${step.contig}:${group(step.start + 1)}–${group(step.end)}`
  if (span === 0) {
    const at = step.start === 0 ? `before ${step.contig}:1` : `after ${step.contig}:${group(step.start)}`
    return `${shortBases(step.bases)} inserted ${at}`
  }
  if (step.bases === '') return `${where} deleted (${group(span)} bp)`
  if (span === step.bases.length) {
    return step.was !== undefined && step.was.length === span
      ? `${where} ${shortBases(step.was)} → ${shortBases(step.bases)}`
      : `${where} → ${shortBases(step.bases)}`
  }
  return `${where} (${group(span)} bp) → ${shortBases(step.bases)}`
}
