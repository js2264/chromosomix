/**
 * A reference's bases as the reader edited them, as the annotations worker
 * answers for them (§8.8).
 *
 * The worker holds the reference, so it is handed the edit's parts and answers
 * every window of the edited sequence in its coordinates: the letters, their
 * GC, and ⌘F's search. What is pinned here is that those answers are the
 * edited sequence's — base for base what `EditedReference.read` makes of the
 * file — over a FASTA held whole and over one read by range from its index;
 * and that an analysis task still reads the file as it was opened, which is
 * what its provenance names.
 */

import { beforeAll, describe, expect, it, vi } from 'vitest'

import type { AnnotationRequest, AnnotationResponse, BaseResult, FindResult } from '@/annotations/worker/protocol'
import type { FeatureSet, TrackSampleSet } from '@/annotations/types'
import type { IntervalsOutput, TaskResult } from '@/analysis/types'
import {
  EditedReference,
  emptySequenceEdit,
  sequenceFingerprint,
  withSequenceStep,
  type SequenceEdit,
  type SequenceStep,
} from '@/genome/sequenceEdit'

const posted: AnnotationResponse[] = []
let deliver: (request: AnnotationRequest) => void

beforeAll(async () => {
  ;(globalThis as unknown as { self: unknown }).self = globalThis
  ;(globalThis as unknown as { postMessage: unknown }).postMessage = (message: AnnotationResponse) => {
    posted.push(message)
  }
  await import('@/annotations/worker/annotations.worker')
  const handler = (globalThis as unknown as { onmessage: (event: { data: AnnotationRequest }) => void }).onmessage
  deliver = (request) => handler({ data: request })
})

let nextId = 1
type Unsent<T> = T extends { id: number } ? Omit<T, 'id'> : never

function settled(id: number): AnnotationResponse | undefined {
  return posted.find((message) => 'id' in message && message.id === id && message.type !== 'progress')
}

async function ask<T>(request: Unsent<AnnotationRequest>): Promise<T> {
  const id = nextId++
  deliver({ ...request, id } as AnnotationRequest)
  await vi.waitFor(() => {
    expect(settled(id)).toBeDefined()
  })
  const answer = settled(id) as AnnotationResponse
  expect(answer.type, JSON.stringify(answer)).toBe('result')
  return (answer as { payload: T }).payload
}

/** Sixty bases of I and twenty of II, I carrying `GATTACA` once at 20. */
const I = 'ACGTACGTACGTACGTACGTGATTACAACGTACGTAAAAACCCCCGGGGGTTTTTACGTA'
const II = 'TTTTTTTTTTGGGGGGGGGG'
const FASTA = `>I\n${I}\n>II\n${II}\n`

const step = (contig: string, start: number, end: number, bases: string): SequenceStep => ({ op: 'replace', contig, start, end, bases })

function editOf(steps: SequenceStep[]): SequenceEdit {
  let edit = emptySequenceEdit('held', { names: ['I', 'II'], lengths: [I.length, II.length] })
  for (const [i, each] of steps.entries()) edit = withSequenceStep(edit, each, i)
  return edit
}

/**
 * The edit every case below is made under: `GATTACA` taken out of I by one
 * substitution, a deletion before it, and an insertion after it that reads
 * `GATTACA` on the other strand.
 */
const EDIT = editOf([step('I', 23, 24, 'G'), step('I', 4, 8, ''), step('I', 40, 40, 'TGTAATC')])
const EDITED = EDIT === null ? null : EditedReference.of(EDIT)

/** The edited sequence I, as the model reads it from the file. */
const read = (edited: EditedReference, contig: string, file: string): string => {
  const bytes = edited.read(contig, 0, edited.lengthOf(contig) ?? 0, (start, end) =>
    Uint8Array.from(file.slice(start, end), (c) => c.charCodeAt(0)),
  )
  return String.fromCharCode(...(bytes ?? []))
}

async function edit(entry: string, with_: SequenceEdit | null): Promise<void> {
  const folded = with_ === null ? null : EditedReference.of(with_)
  await ask({ kind: 'edit', entry, key: sequenceFingerprint(with_), parts: folded === null ? {} : folded.wire() })
}

function hits(set: FeatureSet): Array<[string, number, number]> {
  const out: Array<[string, number, number]> = []
  for (let i = 0; i < set.length; i++) out.push([set.contigs[set.contig[i]], set.start[i], set.strand[i]])
  return out
}

describe('a FASTA held whole, edited', () => {
  beforeAll(async () => {
    await ask({
      kind: 'load',
      entry: 'held',
      source: { kind: 'local', file: new File([FASTA], 'ref.fa'), name: 'ref.fa' },
      mapContigs: [],
    })
  })

  it('answers its letters as edited, in the edited coordinates', async () => {
    await edit('held', EDIT)
    const want = read(EDITED as EditedReference, 'I', I)
    expect(want.length).toBe(I.length - 4 + 7)
    const got = await ask<BaseResult>({ kind: 'bases', entry: 'held', regions: [{ contig: 'I', start: 0, end: 200 }, { contig: 'II', start: 0, end: 20 }] })
    expect(String.fromCharCode(...got.regions[0].bases)).toBe(want)
    expect(got.regions[0].end).toBe(want.length)
    // A sequence the edit did not touch is the file's.
    expect(String.fromCharCode(...got.regions[1].bases)).toBe(II)
    // A window inside it, as the lane asks.
    const window = await ask<BaseResult>({ kind: 'bases', entry: 'held', regions: [{ contig: 'I', start: 30, end: 45 }] })
    expect(String.fromCharCode(...window.regions[0].bases)).toBe(want.slice(30, 45))
  })

  it('answers the file’s own letters, in its coordinates, where they are asked for as opened', async () => {
    await edit('held', EDIT)
    const got = await ask<BaseResult>({ kind: 'bases', entry: 'held', regions: [{ contig: 'I', start: 0, end: 200 }, { contig: 'I', start: 20, end: 30 }], original: true })
    expect(String.fromCharCode(...got.regions[0].bases)).toBe(I)
    expect(String.fromCharCode(...got.regions[1].bases)).toBe(I.slice(20, 30))
  })

  it('draws GC from the edited bases', async () => {
    await edit('held', editOf([step('II', 0, 10, 'GGGGGGGGGG')]))
    const gc = await ask<TrackSampleSet>({ kind: 'sample', entry: 'held', regions: [{ contig: 'II', start: 0, end: 20 }], basesPerPixel: 20 })
    expect(gc.regions[0].values[0]).toBeCloseTo(1)
    await edit('held', null)
    const file = await ask<TrackSampleSet>({ kind: 'sample', entry: 'held', regions: [{ contig: 'II', start: 0, end: 20 }], basesPerPixel: 20 })
    expect(file.regions[0].values[0]).toBeCloseTo(0.5)
  })

  it('finds in the edited sequence: not the site typed over, the one typed in', async () => {
    await edit('held', null)
    const before = await ask<FindResult>({ kind: 'find', entry: 'held', query: 'gattaca', bothStrands: true })
    expect(hits(before.hits)).toEqual([['I', 20, 1]])
    await edit('held', EDIT)
    const after = await ask<FindResult>({ kind: 'find', entry: 'held', query: 'GATTACA', bothStrands: true })
    // Inserted at 40 of the sequence as it read after the deletion: the steps
    // are each in the coordinates they were made in.
    expect(hits(after.hits)).toEqual([['I', 40, -1]])
    expect(after.total).toBe(1)
    expect(after.searched).toEqual(['I', 'II'])
    expect(read(EDITED as EditedReference, 'I', I).slice(40, 47)).toBe('TGTAATC')
  })

  it('searches only the sequences asked, and stops at its limit saying so', async () => {
    await edit('held', null)
    const some = await ask<FindResult>({ kind: 'find', entry: 'held', query: 'TTT', bothStrands: false, contigs: ['II'] })
    expect(some.searched).toEqual(['II'])
    expect(some.total).toBe(8)
    const capped = await ask<FindResult>({ kind: 'find', entry: 'held', query: 'TTT', bothStrands: false, limit: 3 })
    expect(capped.total).toBe(3)
    expect(capped.truncated).toBe(true)
    // A limit that falls on the last hit there is is no truncation.
    const exact = await ask<FindResult>({ kind: 'find', entry: 'held', query: 'GATTACA', bothStrands: false, limit: 1 })
    expect(exact.truncated).toBe(false)
  })

  it('says why a query is not one, rather than failing', async () => {
    const refused = await ask<FindResult>({ kind: 'find', entry: 'held', query: 'GATRC', bothStrands: true })
    expect(refused.reason).toMatch(/Find a motif/)
    expect(refused.total).toBe(0)
  })

  it('leaves an analysis task the file as it was opened', async () => {
    await edit('held', EDIT)
    const result = await ask<TaskResult>({
      kind: 'run',
      task: 'motif',
      params: { sequence: 'held', pattern: 'GATTACA', bothStrands: false },
      framing: { uri: 'ref.fa', label: 'ref', binsize: 0, binsPerCell: 1, rows: [0, 0], cols: [0, 0], balance: false, value: '', normalise: null, level: 'bin' },
      inputs: { contigLengths: { I: I.length, II: II.length } },
    })
    const sites = result.outputs.find((one): one is IntervalsOutput => one.kind === 'intervals')
    const set = sites?.payload.kind === 'features' ? sites.payload.data : null
    expect(set === null ? [] : hits(set)).toEqual([['I', 20, 1]])
  })
})

describe('a FASTA read by range, edited', () => {
  const BYTES = new TextEncoder().encode(FASTA)
  const FAI = `I\t${I.length}\t3\t${I.length}\t${I.length + 1}\nII\t${II.length}\t${3 + I.length + 1 + 4}\t${II.length}\t${II.length + 1}\n`

  beforeAll(async () => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(typeof input === 'string' || input instanceof URL ? input : input.url)
      const headers = (init?.headers ?? {}) as Record<string, string>
      const range = /bytes=(\d+)-(\d*)/.exec(String(headers['range'] ?? headers['Range'] ?? ''))
      if (url.endsWith('.fai')) {
        const body = new TextEncoder().encode(FAI)
        return new Response(body as unknown as BodyInit, { status: 200, headers: { 'content-length': String(body.length) } })
      }
      if (range === null) return new Response(BYTES as unknown as BodyInit, { status: 200, headers: { 'content-length': String(BYTES.length) } })
      const from = Number(range[1])
      const to = range[2] === '' ? BYTES.length - 1 : Math.min(Number(range[2]), BYTES.length - 1)
      const slice = BYTES.slice(from, to + 1)
      // A size far over the line, so the file is read by its index.
      return new Response(slice as unknown as BodyInit, {
        status: 206,
        headers: { 'content-length': String(slice.length), 'content-range': `bytes ${from}-${from + slice.length - 1}/500000000` },
      })
    }) as typeof fetch
    await ask({ kind: 'load', entry: 'ranged', source: { kind: 'remote', url: 'https://h.example/big.fa', name: 'big.fa' }, mapContigs: [] })
  })

  it('answers the same letters as the reference held whole', async () => {
    const ranged = { ...EDIT, entry: 'ranged' }
    await edit('ranged', ranged)
    const want = read(EDITED as EditedReference, 'I', I)
    for (const [from, to] of [
      [0, want.length],
      [2, 9],
      [30, 45],
      [50, want.length],
    ]) {
      const got = await ask<BaseResult>({ kind: 'bases', entry: 'ranged', regions: [{ contig: 'I', start: from, end: to }] })
      expect(String.fromCharCode(...got.regions[0].bases), `[${from}, ${to})`).toBe(want.slice(from, to))
    }
    // …and the file's own, asked for as opened.
    const file = await ask<BaseResult>({ kind: 'bases', entry: 'ranged', regions: [{ contig: 'I', start: 2, end: 30 }], original: true })
    expect(String.fromCharCode(...file.regions[0].bases)).toBe(I.slice(2, 30))
  })

  it('finds through the edit, as the held one does', async () => {
    await edit('ranged', { ...EDIT, entry: 'ranged' })
    const found = await ask<FindResult>({ kind: 'find', entry: 'ranged', query: 'GATTACA', bothStrands: true })
    expect(hits(found.hits)).toEqual([['I', 40, -1]])
  })
})
