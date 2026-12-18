/**
 * The list of a sequence's edits, held to `bcftools consensus` (§8.8).
 *
 * `scripts/make_sequence_edits_golden.py` writes a small reference and twelve
 * lists of edits — a substitution of one base and of three, an insertion, a
 * deletion, a replacement, each shape at a sequence's start and end, in a
 * soft-masked stretch and over a run of `N`, three records a base apart, and
 * all of them at once — with what bcftools makes of the reference once each
 * list is put in. Each list is typed in here as the reader's steps, every
 * record's REF typed over with its ALT, the last first so each is where the
 * file has it; then the edit must read as bcftools' consensus, and the app's
 * own list of it must be the records it was typed from.
 *
 * bcftools keeps a soft-masked stretch soft-masked, writing an ALT there in
 * lower case, where the app types upper case: the edited sequence is compared
 * without case, and every base the edit left as the file has it — case and all.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { EditedReference, changesOf, emptySequenceEdit, withSequenceStep, type SequenceEdit } from '@/genome/sequenceEdit'
import { editsVcf } from '@/ui/sequenceExport'

interface GoldenRecord {
  chrom: string
  pos: number
  ref: string
  alt: string
}

interface Golden {
  tool: string
  reference: Record<string, string>
  cases: Array<{ name: string; records: GoldenRecord[]; consensus: Record<string, string> }>
}

const golden = JSON.parse(readFileSync(join(__dirname, '../golden/sequence_edits/edits.json'), 'utf8')) as Golden
const names = Object.keys(golden.reference)
const files = golden.reference

/** A file read as a held FASTA is: a window, clamped to the sequence. */
const reader =
  (file: string) =>
  (start: number, end: number): Uint8Array =>
    Uint8Array.from(file.slice(Math.max(0, start), Math.min(file.length, end)), (c) => c.charCodeAt(0))

/** The records typed in, the last first: each REF's stretch replaced by its ALT where the file has it. */
function typedIn(records: readonly GoldenRecord[]): SequenceEdit {
  let edit = emptySequenceEdit('fasta-1', { names, lengths: names.map((name) => files[name].length) })
  for (const [i, record] of [...records].reverse().entries()) {
    const start = record.pos - 1
    edit = withSequenceStep(edit, { op: 'replace', contig: record.chrom, start, end: start + record.ref.length, bases: record.alt }, i)
  }
  return edit
}

describe(`the list of edits, against ${golden.tool}`, () => {
  it('has every list the oracle was written with', () => {
    expect(golden.cases.map((each) => each.name)).toHaveLength(12)
  })

  for (const each of golden.cases) {
    it(`${each.name}: the edit reads as bcftools puts the list in, and lists itself as the records it was typed from`, async () => {
      const edited = EditedReference.of(typedIn(each.records))
      for (const name of names) {
        const read = edited.read(name, 0, Number.POSITIVE_INFINITY, reader(files[name]))
        const got = read === undefined ? '' : new TextDecoder('latin1').decode(read)
        const want = each.consensus[name]
        expect(got.toUpperCase(), `${each.name}: ${name}`).toBe(want.toUpperCase())
        // Where the edit left the file's base, its case is the file's, as in bcftools'.
        for (let i = 0; i < got.length; i++) {
          if (edited.placeOf(name, i)?.kind === 'file') expect(got[i], `${each.name}: ${name} at ${i}`).toBe(want[i])
        }
      }
      const out = await editsVcf(
        names.map((name) => ({ name, length: files[name].length })),
        (name) => {
          const parts = edited.partsOf(name)
          return parts === null ? [] : changesOf(parts, files[name].length)
        },
        async (contig, start, end) => files[contig]?.slice(start, end) ?? null,
        { reference: 'ref.fa', source: 'chromosomix test', date: new Date(2026, 11, 17) },
      )
      expect(out.records.map(({ contig, pos, ref, alt }) => ({ chrom: contig, pos, ref, alt }))).toEqual(each.records)
      expect(out.whole).toEqual([])
      expect(out.missing).toEqual([])
    })
  }
})
