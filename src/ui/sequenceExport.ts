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
