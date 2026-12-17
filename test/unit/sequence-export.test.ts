/**
 * The edited reference written as FASTA (§8.8): every sequence in order, sixty
 * bases a line across the windows it is read in, a sequence the reference
 * lacks left out and named, and one it holds shorter ending where it ends —
 * and never over the file the reference was opened from.
 */

import { describe, expect, it } from 'vitest'

import { editedFasta, openedNames } from '@/ui/sequenceExport'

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
