/**
 * A loaded BED, on its two surfaces, as the loader lands it (§8.1).
 *
 * A BED is a lane when it is dropped beside the map, and the display on its row
 * puts it on the map — the same dropdown a called set has, so that the
 * boundaries exported from a run and dropped back can be drawn where the run
 * drew them. Two things happen here and nowhere else: the row's card, which is
 * where the display is held, survives the bytes landing — a row put on the map
 * before its file was read (dropped on the map's face) stays there — and a
 * fresh BED is given the look its intervals ask for, a point for places and a
 * corner for extents, before anybody puts it on the map.
 */

// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest'

import { FeatureBuilder, PairBuilder } from '@/annotations/featureset'
import { AnnotationLoader } from '@/annotations/loader'
import { AnnotationStore } from '@/annotations/store'
import { overlayShapeOf, type AnnotationPayload, type ContigOverlap, type StoredEntry } from '@/annotations/types'
import type { LoadResult } from '@/annotations/worker/protocol'
import { setDisplay } from '@/analysis/surfaces'
import { useMemoryStores } from '@/state/idb'

/** A worker whose answer to each `load` is handed to it by the test. */
class Scripted {
  private readonly waiting = new Map<string, (result: unknown) => void>()

  request(message: { kind: string; entry?: string }): Promise<unknown> {
    if (message.kind !== 'load' || message.entry === undefined) return Promise.resolve(null)
    const entry = message.entry
    return new Promise((resolve) => this.waiting.set(entry, resolve))
  }

  async land(entry: string, result: LoadResult): Promise<void> {
    const resolve = this.waiting.get(entry)
    if (resolve === undefined) throw new Error(`${entry} is not loading`)
    this.waiting.delete(entry)
    resolve(result)
    for (let turn = 0; turn < 4; turn++) await Promise.resolve()
  }

  drop(): void {}
}

const overlap: ContigOverlap = { matched: 1, total: 1, missing: [], extra: [] }

/** Boundaries one bin wide, 300 kb apart: places. */
function boundaries(): AnnotationPayload {
  const build = new FeatureBuilder()
  for (let i = 0; i < 10; i++) build.add('I', i * 300_000, i * 300_000 + 10_000, { name: `boundary_${i + 1}` })
  return { kind: 'features', data: build.finish() }
}

/** Domains tiling the sequence: extents. */
function domains(): AnnotationPayload {
  const build = new FeatureBuilder()
  for (let i = 0; i < 10; i++) build.add('I', i * 300_000, (i + 1) * 300_000, { name: `domain_${i + 1}` })
  return { kind: 'features', data: build.finish() }
}

const bed = (payload: AnnotationPayload): LoadResult => ({
  format: 'bed',
  contigs: ['I'],
  overlap,
  summary: '10 features',
  payload,
})

function setUp(): { store: AnnotationStore; worker: Scripted; loader: AnnotationLoader } {
  const store = new AnnotationStore(`bed-display-${Math.random()}.cool`)
  store.clear()
  const worker = new Scripted()
  return { store, worker, loader: new AnnotationLoader(store, worker as never, []) }
}

beforeEach(() => {
  useMemoryStores()
  ;(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}
})

describe('a BED dropped beside the map', () => {
  it('is a lane, with the look its intervals ask for kept for the map', async () => {
    const { store, worker, loader } = setUp()
    loader.addFiles([new File(['x'], 'boundaries.bed'), new File(['x'], 'domains.bed')])
    const [places, extents] = store.entries.map((entry) => entry.id)
    await worker.land(places, bed(boundaries()))
    await worker.land(extents, bed(domains()))
    expect(store.byId(places)?.card).toBe('linear')
    expect(store.overlays()).toHaveLength(0)
    expect(overlayShapeOf(store.byId(places)!.style)).toBe('point')
    expect(overlayShapeOf(store.byId(extents)!.style)).toBe('corner')
    // …and the display puts it on the map in that look.
    setDisplay(store, places, 'overlay')
    expect(store.overlays().map((row) => row.id)).toEqual([places])
  })
})

describe('a BED put on the map before its bytes land', () => {
  it('stays on the map once they do', async () => {
    const { store, worker, loader } = setUp()
    loader.addFiles([new File(['x'], 'boundaries.bed')])
    const id = store.entries[0].id
    setDisplay(store, id, 'overlay')
    await worker.land(id, bed(boundaries()))
    expect(store.byId(id)).toMatchObject({ card: 'overlay', kind: 'segments', status: 'ready' })
    expect(store.overlays().map((row) => row.id)).toEqual([id])
    expect(overlayShapeOf(store.byId(id)!.style)).toBe('point')
  })

  it('is a lane after all where its bytes are a bigWig’s', async () => {
    const { store, worker, loader } = setUp()
    // A name that says nothing: guessed a BED, and put on the map's face.
    loader.addFiles([new File(['x'], 'signal.txt')])
    const id = store.entries[0].id
    setDisplay(store, id, 'overlay')
    await worker.land(id, { format: 'bigwig', contigs: ['I'], overlap, summary: '1 contig' })
    expect(store.byId(id)).toMatchObject({ card: 'linear', kind: 'track' })
    expect(store.overlays()).toHaveLength(0)
  })
})

describe('a set of pairs behind a name that reads as a BED', () => {
  it('opens on the map, as a set of pairs does', async () => {
    const { store, worker, loader } = setUp()
    loader.addFiles([new File(['x'], 'loops.tsv')])
    const id = store.entries[0].id
    // Guessed from the name: a BED, a lane's card.
    expect(store.byId(id)).toMatchObject({ card: 'linear', kind: 'segments' })
    const build = new PairBuilder()
    build.add('I', 0, 1000, 'I', 90_000, 91_000, { score: 1, name: 'loop_1' })
    await worker.land(id, {
      format: 'bedpe',
      contigs: ['I'],
      overlap,
      summary: '1 pair',
      payload: { kind: 'pairs', data: build.finish() },
    })
    expect(store.byId(id)).toMatchObject({ card: 'overlay', kind: 'pairs' })
  })
})

describe('a BED the reader left on the map', () => {
  it('comes back on the map, in the look they chose, through a reattach', async () => {
    const { store, worker, loader } = setUp()
    loader.restore([
      {
        id: 'b1',
        card: 'overlay',
        kind: 'segments',
        label: 'boundaries',
        source: { kind: 'local', name: 'boundaries.bed' },
        visible: true,
        placement: { bottom: true },
        style: { colour: '#1f5fa9', shape: 'border' },
      } as StoredEntry,
    ])
    expect(store.byId('b1')?.status).toBe('detached')
    loader.addFiles([new File(['x'], 'boundaries.bed')])
    await worker.land('b1', bed(domains()))
    expect(store.byId('b1')).toMatchObject({ card: 'overlay', kind: 'segments', status: 'ready' })
    // The reader's look, not the one the intervals would have been given.
    expect(overlayShapeOf(store.byId('b1')!.style)).toBe('border')
  })
})
