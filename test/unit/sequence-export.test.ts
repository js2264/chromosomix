/**
 * The edited reference written as FASTA (§8.8): every sequence in order, sixty
 * bases a line across the windows it is read in, a sequence the reference
 * lacks left out and named, and one it holds shorter ending where it ends —
 * and never over the file the reference was opened from.
 */

import { describe, expect, it } from 'vitest'

import { EditedReference, changesOf, emptySequenceEdit, withSequenceStep, type SequenceStep } from '@/genome/sequenceEdit'
import { editedFasta, editsVcf, openedNames, type EditRecord } from '@/ui/sequenceExport'

const bytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0))
const text = (parts: Uint8Array[]): string => parts.map((part) => new TextDecoder().decode(part)).join('')

describe('editedFasta', () => {
  it('writes each sequence whole, wrapped, its case kept', async () => {
    const held = new Map([
      ['I', 'ACGTacgtAC'],
      ['II', 'GGGG'],
    ])
    const out = await editedFasta(
      [
        { name: 'I', length: 10 },
        { name: 'II', length: 4 },
      ],
      async (contig, start, end) => bytes((held.get(contig) ?? '').slice(start, end)),
      { width: 4 },
    )
    expect(text(out.parts)).toBe('>I\nACGT\nacgt\nAC\n>II\nGGGG\n')
    expect(out.written).toEqual(['I', 'II'])
    expect(out.bases).toBe(14)
  })

  it('wraps across the windows a long sequence is read in', async () => {
    const long = 'ACGT'.repeat(250_000)
    const out = await editedFasta([{ name: 'chr', length: long.length }], async (_contig, start, end) => bytes(long.slice(start, end)))
    const lines = text(out.parts).split('\n')
    expect(lines[0]).toBe('>chr')
    expect(lines.slice(1, -1).every((line) => line.length === 60 || line === lines[lines.length - 2])).toBe(true)
    expect(lines.slice(1).join('')).toBe(long)
  })

  it('leaves out a sequence the reference has not got, and ends one where the reference does', async () => {
    const out = await editedFasta(
      [
        { name: 'I', length: 8 },
        { name: 'chrM', length: 5 },
      ],
      async (contig, start, end) => (contig === 'I' ? bytes('ACGTA'.slice(start, end)) : null),
    )
    expect(text(out.parts)).toBe('>I\nACGTA\n')
    expect(out.missing).toEqual(['chrM'])
  })
})

describe('openedNames', () => {
  it('names a dropped file and its index, without case, and nothing for a URL or a computed row', () => {
    const file = { name: 'S288c.fa' } as File
    const index = { name: 'S288c.fa.fai' } as File
    expect(openedNames({ kind: 'local', file, name: 'S288c.fa', index })).toEqual(['s288c.fa', 's288c.fa.fai'])
    expect(openedNames({ kind: 'local', file, name: 'S288c.fa' })).toEqual(['s288c.fa'])
    expect(openedNames({ kind: 'remote', url: 'https://example.org/S288c.fa', name: 'S288c.fa' })).toEqual([])
    expect(openedNames({ kind: 'derived', name: 'find GATC' })).toEqual([])
  })
})

describe('editsVcf', () => {
  const FILES: Record<string, string> = { I: 'ACGTACGTAAGGCCTTGATC', II: 'ttgaCCGGAA' }
  const META = { reference: 'ref.fa', source: 'chromosomix 0.0.0-test', date: new Date(2026, 11, 17) }

  /** The list of an edit made of `steps`, against {@link FILES}. */
  async function listOf(steps: Array<[string, number, number, string]>, files = FILES) {
    let edit = emptySequenceEdit('fasta-1', { names: Object.keys(files), lengths: Object.values(files).map((file) => file.length) })
    for (const [i, [contig, start, end, bases]] of steps.entries()) {
      const each: SequenceStep = { op: 'replace', contig, start, end, bases }
      edit = withSequenceStep(edit, each, i)
    }
    const edited = EditedReference.of(edit)
    const sequences = Object.entries(files).map(([name, file]) => ({ name, length: file.length }))
    return editsVcf(
      sequences,
      (name) => {
        const parts = edited.partsOf(name)
        return parts === null ? [] : changesOf(parts, files[name].length)
      },
      async (contig, start, end) => files[contig]?.slice(start, end) ?? null,
      META,
    )
  }
  const brief = (records: readonly EditRecord[]): string[] =>
    records.map((record) => `${record.contig}:${record.pos} ${record.ref}>${record.alt} ${record.kind} @${record.editedPos}`)

  it('writes a substitution, an insertion and a deletion against the file, indels padded with the base before', async () => {
    const out = await listOf([
      ['I', 3, 4, 'G'],
      ['I', 10, 10, 'TTT'],
      // Three bases on, past the insertion: the file's 14–17.
      ['I', 17, 20, ''],
    ])
    expect(brief(out.records)).toEqual(['I:4 T>G substitution @4', 'I:10 A>ATTT insertion @10', 'I:14 CTTG>C deletion @17'])
    expect(out.sequences).toEqual(['I'])
  })

  it('cuts a change to where it differs, and writes nothing where a base was typed over itself', async () => {
    const out = await listOf([
      ['I', 0, 4, 'ACTT'],
      ['I', 8, 9, 'A'],
      // Lower case in the file is the same base.
      ['II', 0, 2, 'TT'],
    ])
    // ACGT typed over as ACTT: the one base that differs.
    expect(brief(out.records)).toEqual(['I:3 G>T substitution @3'])
  })

  it('pads at a sequence’s start with the base after, and writes a replacement as it is', async () => {
    const out = await listOf([
      ['I', 0, 0, 'GG'],
      ['II', 0, 2, ''],
      ['II', 4, 6, 'TTTT'],
    ])
    expect(brief(out.records)).toEqual([
      'I:1 A>GGA insertion @1',
      'II:1 TTG>G deletion @1',
      // The edit's 4–6 are the file's 6–8, GG, two on for the deletion before them: now TTTT.
      'II:7 GG>TTTT replacement @5',
    ])
  })

  it('makes one record of two changes at a start that would share their padding base', async () => {
    // GG inserted before the first base, the second base deleted: both would pad with the first.
    const out = await listOf([
      ['I', 0, 0, 'GG'],
      ['I', 3, 4, ''],
    ])
    expect(brief(out.records)).toEqual(['I:1 AC>GGA replacement @1'])
  })

  it('names a sequence taken out whole, which no record can say, and writes the rest', async () => {
    const out = await listOf([
      ['II', 0, 10, ''],
      ['I', 19, 20, 'G'],
    ])
    expect(out.whole).toEqual(['II'])
    expect(brief(out.records)).toEqual(['I:20 C>G substitution @20'])
    expect(out.text).toContain('##comment=II was taken out whole')
  })

  it('writes a header that names the reference, every sequence and both INFO fields', async () => {
    const out = await listOf([['I', 3, 4, 'G']])
    const lines = out.text.split('\n')
    expect(lines.slice(0, 6)).toEqual([
      '##fileformat=VCFv4.2',
      '##fileDate=20261217',
      '##source=chromosomix 0.0.0-test',
      '##reference=ref.fa',
      '##contig=<ID=I,length=20>',
      '##contig=<ID=II,length=10>',
    ])
    expect(lines.filter((line) => line.startsWith('##INFO=<ID=EDIT') || line.startsWith('##INFO=<ID=EPOS'))).toHaveLength(2)
    expect(lines).toContain('#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO')
    expect(lines).toContain('I\t4\t.\tT\tG\t.\t.\tEDIT=substitution;EPOS=4')
    expect(out.text.endsWith('\n')).toBe(true)
  })

  it('names a sequence the reference cannot read, and leaves its changes out', async () => {
    let edit = emptySequenceEdit('fasta-1', { names: ['I'], lengths: [20] })
    edit = withSequenceStep(edit, { op: 'replace', contig: 'I', start: 1, end: 2, bases: 'T' }, 0)
    const edited = EditedReference.of(edit)
    const out = await editsVcf([{ name: 'I', length: 20 }], () => changesOf(edited.partsOf('I') ?? [], 20), async () => null, META)
    expect(out.missing).toEqual(['I'])
    expect(out.records).toEqual([])
  })

  it('reads as the edited sequence when each record is put in the file, over random histories', async () => {
    /** VCF's own reading of a record: its REF where the file has it, then ALT in its place, the last first. */
    const consensus = (file: string, records: readonly EditRecord[]): string => {
      let out = file.toUpperCase()
      for (const record of [...records].reverse()) {
        expect(out.slice(record.pos - 1, record.pos - 1 + record.ref.length)).toBe(record.ref)
        out = out.slice(0, record.pos - 1) + record.alt + out.slice(record.pos - 1 + record.ref.length)
      }
      return out
    }
    let state = 7
    const next = (): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 2 ** 32
    }
    for (let round = 0; round < 300; round++) {
      const file = Array.from({ length: 12 + Math.floor(next() * 20) }, () => 'ACGTacgtN'[Math.floor(next() * 9)]).join('')
      let now = file
      const steps: Array<[string, number, number, string]> = []
      for (let k = 0, count = 1 + Math.floor(next() * 7); k < count; k++) {
        const start = Math.floor(next() * (now.length + 1))
        const end = Math.min(now.length, start + Math.floor(next() * 5))
        const bases = Array.from({ length: Math.floor(next() * 4) }, () => 'ACGT'[Math.floor(next() * 4)]).join('')
        steps.push(['S', start, end, bases])
        now = now.slice(0, start) + bases + now.slice(end)
      }
      const out = await listOf(steps, { S: file })
      if (out.whole.length > 0) {
        expect(now, `round ${round}`).toBe('')
        continue
      }
      expect(consensus(file, out.records), `round ${round}: ${brief(out.records).join(', ')}`).toBe(now.toUpperCase())
      for (const record of out.records) {
        // EPOS: where ALT reads in the edited sequence.
        expect(now.toUpperCase().slice(record.editedPos - 1, record.editedPos - 1 + record.alt.length), `round ${round}`).toBe(record.alt)
      }
      // Sorted, and apart: no two records touch the same base of the file.
      for (const [i, record] of out.records.entries()) {
        if (i > 0) expect(record.pos > out.records[i - 1].pos + out.records[i - 1].ref.length - 1, `round ${round}`).toBe(true)
      }
    }
  })
})
