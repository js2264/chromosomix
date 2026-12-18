/**
 * The edited reference, written out as FASTA (§8.8).
 *
 * Every sequence of the reference in its order, each as it now reads — the
 * edited ones with the reader's bases in, the rest as the file has them — read
 * from the worker that holds the reference through the edit, a request's worth
 * at a time, and wrapped at sixty bases a line. The file's case is kept, so a
 * soft-masked repeat stays lower case, and a base typed in is upper case.
 *
 * A sequence is written as far as the reference has it: one the axis knows
 * that the FASTA does not is left out and named, and one the FASTA holds
 * shorter than the axis says ends where the FASTA's does — a run of `N` in its
 * place would be a sequence nobody sequenced.
 */

import type { AnnotationEntry } from '../annotations/types'
import type { EditedChange } from '../genome/sequenceEdit'

/** What one `bases` request answers whole (`annotations.worker.ts`'s `BASES_PER_REQUEST`). */
const CHUNK = 400_000

/** Bases a FASTA line holds, as `samtools faidx` and every writer in this app wraps them. */
export const FASTA_LINE = 60

const NEWLINE = 0x0a

/** A FASTA, in pieces a `Blob` takes, and what went into it. */
export interface EditedFasta {
  parts: Uint8Array[]
  /** The sequences written, in order. */
  written: string[]
  /** The sequences the reference does not have, left out. */
  missing: string[]
  /** Bases written, over every sequence. */
  bases: number
}

/**
 * Write `sequences` from `read`, which answers a window of a sequence as it
 * now reads, or `null` for a sequence it does not hold.
 */
export async function editedFasta(
  sequences: ReadonlyArray<{ name: string; length: number }>,
  read: (contig: string, start: number, end: number) => Promise<Uint8Array | null>,
  options: { width?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<EditedFasta> {
  const width = Math.max(1, Math.trunc(options.width ?? FASTA_LINE))
  const total = sequences.reduce((sum, sequence) => sum + sequence.length, 0)
  const parts: Uint8Array[] = []
  const written: string[] = []
  const missing: string[] = []
  let done = 0
  let bases = 0
  for (const sequence of sequences) {
    let column = 0
    const body: Uint8Array[] = []
    let any = false
    for (let at = 0; at < sequence.length; at += CHUNK) {
      const end = Math.min(sequence.length, at + CHUNK)
      const got = await read(sequence.name, at, end)
      if (got === null) break
      any = true
      // The bases with a line break after every `width` of them, counted on
      // from where the last window left the line.
      const out = new Uint8Array(got.length + Math.floor((got.length + column) / width) + 1)
      let o = 0
      for (let i = 0; i < got.length; i++) {
        out[o++] = got[i]
        if (++column === width) {
          out[o++] = NEWLINE
          column = 0
        }
      }
      body.push(out.subarray(0, o))
      bases += got.length
      done += end - at
      options.onProgress?.(done, total)
      // A shorter answer is the reference's own end of the sequence.
      if (got.length < end - at) break
    }
    if (!any) {
      missing.push(sequence.name)
      continue
    }
    if (column !== 0) body.push(Uint8Array.of(NEWLINE))
    parts.push(new TextEncoder().encode(`>${sequence.name}\n`), ...body)
    written.push(sequence.name)
  }
  return { parts, written, missing, bases }
}

// ---------------------------------------------------------------------------
// The list of edits, as a VCF
// ---------------------------------------------------------------------------

/** What one change is, as the list names it: its `INFO/EDIT`. */
export type EditKind = 'substitution' | 'insertion' | 'deletion' | 'replacement'

/** One record of the list: a change, as VCF writes it against the file. */
export interface EditRecord {
  contig: string
  /** 1-based, VCF's `POS`. */
  pos: number
  ref: string
  alt: string
  kind: EditKind
  /** Where `alt` begins in the edited sequence, 1-based: `INFO/EPOS`. */
  editedPos: number
}

/** The list of edits, written, and what went into it. */
export interface EditsVcf {
  text: string
  records: EditRecord[]
  /** The sequences with a record, in order. */
  sequences: string[]
  /** Sequences the edit took out whole, which no record of a VCF can say: named, and left out. */
  whole: string[]
  /** Sequences the reference could not read: their changes left out, and named. */
  missing: string[]
}

/** Where a VCF's text came from and when, for its header. */
export interface EditsVcfMeta {
  /** The file the reference was opened from: `##reference`. */
  reference: string
  /** The app and its version: `##source`. */
  source: string
  date: Date
}

/** A change cut to what differs from the file, case aside, before it is padded for VCF. */
interface Trimmed {
  start: number
  ref: string
  alt: string
  at: number
}

/**
 * The list of edits as a VCF (§8.8): one record per change the edit makes to
 * the file's sequence, against the file as it was opened, so `bcftools
 * consensus` rebuilds the edited sequence from the file and the list, a
 * genome browser draws it over the original, and this app opens it as a
 * variant lane.
 *
 * Every change (`changesOf`) is compared with the file's bases, case aside,
 * and cut to where they differ — from its end first, then its start, so a run
 * of one letter loses its leftmost base, as `bcftools norm` would have it; one
 * where nothing differs, bases typed over the same bases, is no record. A
 * substitution, of one base or several, and a replacement of a stretch by a
 * different number of bases are written as they are; an insertion or a
 * deletion carries VCF's padding base — the base before it, or at the
 * sequence's start the base after, as VCF 4.2 §1.6.1 asks. Bases are upper
 * case, as VCF writes them. `INFO/EDIT` names the change and `INFO/EPOS` says
 * where its `ALT` begins in the edited sequence, so the list reads both ways.
 *
 * Two cases a VCF cannot say are left out and named: a sequence taken out
 * whole, which leaves no base to pad with; and a change that, at a
 * sequence's start, would share its padding base with the next — those two
 * are written as one replacement instead, the base between them in both.
 *
 * @param sequences The reference's sequences in the axis's order, at the file's lengths.
 * @param changes A sequence's changes, from its parts.
 * @param read The file's own bases `[start, end)`, as opened — never through
 *   the edit — or `null` where the reference does not hold the sequence.
 */
export async function editsVcf(
  sequences: ReadonlyArray<{ name: string; length: number }>,
  changes: (name: string) => readonly EditedChange[],
  read: (contig: string, start: number, end: number) => Promise<string | null>,
  meta: EditsVcfMeta,
): Promise<EditsVcf> {
  const records: EditRecord[] = []
  const written: string[] = []
  const whole: string[] = []
  const missing: string[] = []
  // The file's bases over a stretch of any length, a request's worth at a time.
  const span = async (contig: string, start: number, end: number): Promise<string | null> => {
    let text = ''
    for (let at = start; at < end; at += CHUNK) {
      const got = await read(contig, at, Math.min(end, at + CHUNK))
      if (got === null) return null
      text += got
      if (got.length < Math.min(end, at + CHUNK) - at) break
    }
    return text.toUpperCase()
  }
  for (const sequence of sequences) {
    const list = changes(sequence.name)
    if (list.length === 0) continue
    const cut: Trimmed[] = []
    let unread = false
    for (const change of list) {
      const file = await span(sequence.name, change.start, change.end)
      if (file === null) {
        unread = true
        break
      }
      cut.push(...trimmed(change, file))
    }
    if (unread) {
      missing.push(sequence.name)
      continue
    }
    // At the sequence's start a change pads with the base after it; where the
    // next change pads with the same base, the two are one record.
    const first = cut[0]
    const second = cut[1]
    if (
      first !== undefined && second !== undefined && first.start === 0 && (first.ref === '' || first.alt === '') &&
      (second.ref === '' || second.alt === '') && second.start === first.ref.length + 1
    ) {
      const kept = (await span(sequence.name, first.ref.length, first.ref.length + 1)) ?? 'N'
      cut.splice(0, 2, { start: 0, ref: first.ref + kept + second.ref, alt: first.alt + kept + second.alt, at: first.at })
    }
    const before = records.length
    for (const change of cut) {
      const kind: EditKind =
        change.ref === '' ? 'insertion' : change.alt === '' ? 'deletion' : change.ref.length === change.alt.length ? 'substitution' : 'replacement'
      if (change.ref !== '' && change.alt !== '') {
        records.push({ contig: sequence.name, pos: change.start + 1, ref: change.ref, alt: change.alt, kind, editedPos: change.at + 1 })
        continue
      }
      if (change.start > 0) {
        const pad = (await span(sequence.name, change.start - 1, change.start)) ?? ''
        records.push({ contig: sequence.name, pos: change.start, ref: pad + change.ref, alt: pad + change.alt, kind, editedPos: change.at })
        continue
      }
      const pad = (await span(sequence.name, change.ref.length, change.ref.length + 1)) ?? ''
      if (pad === '') {
        whole.push(sequence.name)
        continue
      }
      records.push({ contig: sequence.name, pos: 1, ref: change.ref + pad, alt: change.alt + pad, kind, editedPos: change.at + 1 })
    }
    if (records.length > before) written.push(sequence.name)
  }
  return { text: vcfText(sequences, records, whole, meta), records, sequences: written, whole, missing }
}

/** A change cut to where its bases differ from the file's `file`, or nothing where none do. */
function trimmed(change: EditedChange, file: string): Trimmed[] {
  let ref = file
  let alt = change.bases.toUpperCase()
  let tail = 0
  while (tail < ref.length && tail < alt.length && ref[ref.length - 1 - tail] === alt[alt.length - 1 - tail]) tail++
  ref = ref.slice(0, ref.length - tail)
  alt = alt.slice(0, alt.length - tail)
  let head = 0
  while (head < ref.length && head < alt.length && ref[head] === alt[head]) head++
  ref = ref.slice(head)
  alt = alt.slice(head)
  if (ref === '' && alt === '') return []
  return [{ start: change.start + head, ref, alt, at: change.at + head }]
}

/** The VCF itself: its header, every sequence as a `##contig`, and the records. */
function vcfText(
  sequences: ReadonlyArray<{ name: string; length: number }>,
  records: readonly EditRecord[],
  whole: readonly string[],
  meta: EditsVcfMeta,
): string {
  const day = `${meta.date.getFullYear()}${String(meta.date.getMonth() + 1).padStart(2, '0')}${String(meta.date.getDate()).padStart(2, '0')}`
  const lines = [
    '##fileformat=VCFv4.2',
    `##fileDate=${day}`,
    `##source=${meta.source}`,
    `##reference=${meta.reference}`,
    ...sequences.map((sequence) => `##contig=<ID=${sequence.name},length=${sequence.length}>`),
    '##INFO=<ID=EDIT,Number=1,Type=String,Description="What the edit made of the reference here: substitution, insertion, deletion or replacement">',
    '##INFO=<ID=EPOS,Number=1,Type=Integer,Description="Where ALT begins in the edited sequence, 1-based">',
    ...whole.map((name) => `##comment=${name} was taken out whole, which no VCF record can say: not written`),
    '#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO',
    ...records.map((record) =>
      [record.contig, record.pos, '.', record.ref, record.alt, '.', '.', `EDIT=${record.kind};EPOS=${record.editedPos}`].join('\t'),
    ),
  ]
  return `${lines.join('\n')}\n`
}

/**
 * The names, lower-cased, of the files a row was opened from on this machine —
 * its own and its index's — which the edited FASTA is never saved over
 * (§8.8). Compared without case, as the file systems most readers have do;
 * none for a URL, which no save of this page can reach.
 */
export function openedNames(source: AnnotationEntry['source']): string[] {
  if (source.kind !== 'local') return []
  // A row read back from a workspace may name its file and not hold it.
  const names = [(source.file as File | undefined)?.name ?? source.name, source.index?.name]
  return names.filter((name): name is string => typeof name === 'string' && name !== '').map((name) => name.toLowerCase())
}
