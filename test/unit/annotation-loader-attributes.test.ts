/**
 * What a track is, through every road a row comes in by (§8.24): restored from
 * what a previous visit or a workspace remembered, carried across to the next
 * file, and opened by address from a store's row or a hub's stanza.
 *
 * Held to the section's word that a track's attributes are part of its row and
 * kept where its colour is kept — remembered by the session, saved in a
 * workspace, carried across a change of resolution — and to its rule for what
 * comes out of a file a stranger can write: a stored row's attributes are
 * cleaned on the way in as a sample sheet's cells are. A file gone missing has
 * not changed what the track is, so a dropped file that comes back detached
 * comes back described.
 *
 * `jsdom`, with the grant stores in memory, as the other loader suites run
 * (`track-reattach.test.ts`, `bam-two-rows.test.ts`): a restored local row asks
 * the grant store for its file. The worker is a fake that answers a `load` as a
 * file of the format the test names, or never.
 */

// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest'

import type { Attributes } from '@/annotations/attributes'
import { AnnotationLoader } from '@/annotations/loader'
import { AnnotationStore } from '@/annotations/store'
import type { StoredEntry } from '@/annotations/types'
import { useMemoryStores } from '@/state/idb'

/** A worker that reads every file as `format`, or reads none when there is none. */
class Worker {
  constructor(private readonly format: string | null = null) {}

  request(message: { kind: string }): Promise<unknown> {
    if (message.kind !== 'load' || this.format === null) return new Promise(() => {})
    return Promise.resolve({
      format: this.format,
      contigs: ['chrI'],
      overlap: { matched: 1, total: 1, missing: [] },
      summary: '1 reference',
    })
  }

  drop(): void {}
}

/** Enough turns for a load to land and a pile to be opened beside it. */
async function flush(): Promise<void> {
  for (let turn = 0; turn < 8; turn++) await Promise.resolve()
}

function setUp(format: string | null = null): { store: AnnotationStore; loader: AnnotationLoader } {
  const store = new AnnotationStore(`loader-attributes-${Math.random()}.cool`)
  store.clear()
  return { store, loader: new AnnotationLoader(store, new Worker(format) as never, []) }
}

/** A row as a previous visit or a workspace wrote it. */
function storedRow(source: StoredEntry['source'], attributes?: unknown): StoredEntry {
  return {
    id: 'a1',
    card: 'linear',
    kind: 'track',
    label: 'CTCF K562',
    source,
    visible: true,
    placement: { bottom: true },
    style: { colour: '#1f5fa9' },
    ...(attributes === undefined ? {} : { attributes: attributes as Attributes }),
  } as StoredEntry
}

const REMOTE = { kind: 'remote', name: 'ENCFF979PWH.bigWig', url: 'https://example.org/ENCFF979PWH.bigWig' } as const
const LOCAL = { kind: 'local', name: 'ENCFF979PWH.bigWig' } as const
const CTCF_K562 = { biosample: 'K562', target: 'CTCF' }

beforeEach(() => {
  useMemoryStores()
  ;(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}
})

describe('a row restored from what was remembered', () => {
  it('brings a remote track back with what it is', () => {
    const { store, loader } = setUp()
    loader.restore([storedRow(REMOTE, CTCF_K562)])
    expect(store.byId('a1')?.attributes).toEqual(CTCF_K562)
  })

  it('brings a dropped file back described, though the file itself has to be found again', async () => {
    const { store, loader } = setUp()
    loader.restore([storedRow(LOCAL, CTCF_K562)])
    await flush()
    expect(store.byId('a1')?.status).toBe('detached')
    expect(store.byId('a1')?.attributes).toEqual(CTCF_K562)
  })

  it('cleans what the row says, as a workspace is a file a stranger can write', () => {
    const { store, loader } = setUp()
    loader.restore([
      storedRow(REMOTE, { ' Biosample ': ' K562 ', target: '', replicate: 2, files: { a: 1 }, biosample: 'HepG2' }),
    ])
    expect(store.byId('a1')?.attributes).toEqual({ Biosample: 'K562', replicate: '2' })
  })

  it('holds no field for a row that held none, or held something that is not attributes', () => {
    const { store, loader } = setUp()
    loader.restore([storedRow(REMOTE)])
    expect(store.byId('a1')).not.toHaveProperty('attributes')
    const other = setUp()
    other.loader.restore([storedRow(LOCAL, 'biosample=K562')])
    expect(other.store.byId('a1')).not.toHaveProperty('attributes')
  })

  it('comes back as it was remembered, through the store’s own record', async () => {
    const before = setUp('bigwig')
    before.loader.addUrl(REMOTE.url, 'CTCF K562', undefined, CTCF_K562)
    await flush()
    const rows = AnnotationStore.stored(before.store.memoryKey)
    expect(rows).toHaveLength(1)

    const after = setUp()
    after.loader.restore(rows)
    expect(after.store.entries[0].attributes).toEqual(CTCF_K562)
  })
})

describe('a row carried to the next file', () => {
  it('keeps what the track is, as it keeps its colour', () => {
    const from = setUp()
    const entry = from.store.begin({
      card: 'linear',
      kind: 'track',
      source: REMOTE,
      label: 'CTCF K562',
      attributes: CTCF_K562,
    })
    from.store.update(entry.id, { status: 'ready' })

    const to = setUp()
    to.loader.carry(from.store.byId(entry.id)!)
    expect(to.store.byId(entry.id)?.attributes).toEqual(CTCF_K562)
  })
})

describe('a track opened by its address', () => {
  it('holds what the store’s row or the hub’s stanza said it is, through its load and into the record', async () => {
    const { store, loader } = setUp('bigwig')
    loader.addUrl(REMOTE.url, 'CTCF K562', undefined, CTCF_K562)
    expect(store.entries[0].attributes).toEqual(CTCF_K562)
    await flush()
    expect(store.entries[0].status).toBe('ready')
    expect(store.entries[0].attributes).toEqual(CTCF_K562)
    expect(AnnotationStore.stored(store.memoryKey)[0].attributes).toEqual(CTCF_K562)
  })

  it('holds no field when the place it came from said nothing', () => {
    const { store, loader } = setUp()
    loader.addUrl(REMOTE.url, 'CTCF K562')
    expect(store.entries[0]).not.toHaveProperty('attributes')
  })

  it('gives a BAM’s pile the attributes of the depth beside it, as they are one file', async () => {
    const { store, loader } = setUp('bam')
    loader.addUrl('https://example.org/reads.bam', 'reads', undefined, { biosample: 'K562' })
    await flush()
    expect(store.entries.map((entry) => entry.kind).sort()).toEqual(['alignments', 'reads'])
    for (const entry of store.entries) expect(entry.attributes).toEqual({ biosample: 'K562' })
  })
})
