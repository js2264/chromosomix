/**
 * What the annotation store holds and does for attributes (§8.24): a track's
 * attributes as part of its row, the rows ticked on the Tracks card, and the
 * three writes an attribute's verbs go through — many rows' attributes at
 * once, a patch per row, and an order for some rows that leaves the others
 * where they are.
 *
 * Held to the section's word that a track's attributes are kept where its
 * colour is kept: on its row (`attributes` on a `StoredEntry`, §8.6), so
 * remembered by the session and copied onto a duplicate, and absent rather than
 * empty on a row that holds none. And to the store's own rule that one
 * gesture is one announcement: a sample sheet over twelve tracks is one write
 * to storage and one redraw, not twelve.
 *
 * Under node `UiMemory` falls back to a module-level map (`annotation-store.
 * test.ts` says why that is the same thing), and each store here is kept under
 * a key of its own.
 */

import { describe, expect, it } from 'vitest'

import type { Attributes } from '@/annotations/attributes'
import { AnnotationStore } from '@/annotations/store'
import type { AnnotationEntry } from '@/annotations/types'

let made = 0

/** A store no other test uses. */
function freshStore(): AnnotationStore {
  made += 1
  const store = new AnnotationStore(`store-attributes-${made}|yeast.cool`)
  store.clear()
  return store
}

/** A row over a remote bigWig, holding these attributes. */
function add(store: AnnotationStore, label: string, attributes?: Attributes): AnnotationEntry {
  return store.begin({
    card: 'linear',
    kind: 'track',
    source: { kind: 'remote', name: `${label}.bigWig`, url: `https://example.org/${label}.bigWig` },
    label,
    ...(attributes === undefined ? {} : { attributes }),
  })
}

/** Rows a…e, in that order. */
function five(store: AnnotationStore): AnnotationEntry[] {
  return ['a', 'b', 'c', 'd', 'e'].map((label) => add(store, label))
}

/** How many times the store announced a change, from now on. */
function counted(store: AnnotationStore): { heard: number } {
  const out = { heard: 0 }
  store.subscribe(() => {
    out.heard += 1
  })
  return out
}

const labels = (store: AnnotationStore): string[] => store.entries.map((entry) => entry.label)

describe('a track’s attributes, on its row', () => {
  it('are held by the row they were brought with, and a row brought with none has no field', () => {
    const store = freshStore()
    const described = add(store, 'ENCFF979PWH', { biosample: 'K562', target: 'CTCF' })
    const bare = add(store, 'genes')
    expect(store.byId(described.id)?.attributes).toEqual({ biosample: 'K562', target: 'CTCF' })
    expect(store.byId(bare.id)).not.toHaveProperty('attributes')
  })

  it('are remembered with the row, and a row holding none is remembered without the field', () => {
    const store = freshStore()
    const described = add(store, 'ENCFF979PWH', { biosample: 'K562', target: 'CTCF' })
    const bare = add(store, 'genes')
    store.update(described.id, { status: 'ready' })
    store.update(bare.id, { status: 'ready' })
    const rows = AnnotationStore.stored(store.memoryKey)
    expect(rows.find((row) => row.id === described.id)?.attributes).toEqual({ biosample: 'K562', target: 'CTCF' })
    expect(rows.find((row) => row.id === bare.id)).not.toHaveProperty('attributes')
  })

  it('are copied onto a duplicate, which is the same file drawn twice', () => {
    const store = freshStore()
    const first = add(store, 'ENCFF979PWH', { biosample: 'K562', target: 'CTCF' })
    const copy = store.duplicate(first.id)
    expect(copy?.attributes).toEqual({ biosample: 'K562', target: 'CTCF' })
  })

  it('are kept under the key the store’s other settings share', () => {
    const store = new AnnotationStore('session-7|https://example.org/yeast.cool')
    expect(store.memoryKey).toBe('session-7|https://example.org/yeast.cool')
  })
})

describe('the rows ticked on the Tracks card', () => {
  it('are these rows instead of what was ticked, or these as well, and never a row the store does not hold', () => {
    const store = freshStore()
    const [a, b, c] = five(store)
    store.tick([a.id, b.id])
    expect([...store.ticked]).toEqual([a.id, b.id])
    store.tick([c.id])
    expect([...store.ticked]).toEqual([c.id])
    store.tick([a.id, 'gone'], true)
    expect([...store.ticked]).toEqual([c.id, a.id])
    store.tick([])
    expect(store.ticked.size).toBe(0)
  })

  it('are announced, so the card and the strip redraw what is ticked', () => {
    const store = freshStore()
    const [a] = five(store)
    const told = counted(store)
    store.tick([a.id])
    expect(told.heard).toBe(1)
  })
})

describe('writing many rows’ attributes at once', () => {
  it('writes each row it names, takes away the attributes of one named with nothing, and announces once', () => {
    const store = freshStore()
    const [a, b, c] = five(store)
    store.describe(new Map([[c.id, { lab: 'Snyder' }]]))
    const told = counted(store)
    store.describe(
      new Map<string, Attributes | undefined>([
        [a.id, { biosample: 'K562' }],
        [b.id, { biosample: 'HepG2' }],
        [c.id, undefined],
      ]),
    )
    expect(told.heard).toBe(1)
    expect(store.byId(a.id)?.attributes).toEqual({ biosample: 'K562' })
    expect(store.byId(b.id)?.attributes).toEqual({ biosample: 'HepG2' })
    // Taken away is absent, not an empty record and not a key holding nothing.
    expect(store.byId(c.id)).not.toHaveProperty('attributes')
  })

  it('leaves every other row as it was, and says nothing when it names no row it holds', () => {
    const store = freshStore()
    const [a, b] = five(store)
    const before = store.byId(b.id)
    store.describe(new Map([[a.id, { biosample: 'K562' }]]))
    expect(store.byId(b.id)).toBe(before)
    const told = counted(store)
    store.describe(new Map([['gone', { biosample: 'K562' }]]))
    expect(told.heard).toBe(0)
  })

  it('is remembered, so a reload brings the attributes back', () => {
    const store = freshStore()
    const [a] = five(store)
    store.update(a.id, { status: 'ready' })
    store.describe(new Map([[a.id, { biosample: 'K562' }]]))
    expect(AnnotationStore.stored(store.memoryKey).find((row) => row.id === a.id)?.attributes).toEqual({
      biosample: 'K562',
    })
  })
})

describe('a patch into many rows, each its own', () => {
  it('patches each row it names from what that row holds, and announces once', () => {
    const store = freshStore()
    const [a, b, c] = five(store)
    const told = counted(store)
    store.patchEach([a.id, c.id, 'gone'], (entry) => ({ label: `${entry.label}!`, visible: false }))
    expect(told.heard).toBe(1)
    expect(labels(store)).toEqual(['a!', 'b', 'c!', 'd', 'e'])
    expect(store.byId(b.id)?.visible).toBe(true)
    expect(store.byId(c.id)?.visible).toBe(false)
  })

  it('says nothing when it names no row it holds', () => {
    const store = freshStore()
    five(store)
    const told = counted(store)
    store.patchEach(['gone'], () => ({ label: 'x' }))
    expect(told.heard).toBe(0)
  })
})

describe('an order for some of the rows', () => {
  it('puts them in that order in the places they hold between them, leaving every other row where it is', () => {
    const store = freshStore()
    const [, b, , d, e] = five(store)
    const told = counted(store)
    store.reorder([e.id, b.id, d.id])
    expect(labels(store)).toEqual(['a', 'e', 'c', 'b', 'd'])
    expect(told.heard).toBe(1)
  })

  it('skips a row that has gone, and does nothing with fewer than two it holds', () => {
    const store = freshStore()
    const [, b, , d] = five(store)
    const told = counted(store)
    store.reorder([b.id, 'gone'])
    expect(labels(store)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(told.heard).toBe(0)
    store.reorder([d.id, 'gone', b.id])
    expect(labels(store)).toEqual(['a', 'd', 'c', 'b', 'e'])
  })

  // Named twice, a row would take two places and push another out of the list.
  it('places a row named twice once, where it is first named', () => {
    const store = freshStore()
    const [, b, , d, e] = five(store)
    store.reorder([e.id, b.id, e.id, d.id])
    expect(labels(store)).toEqual(['a', 'e', 'c', 'b', 'd'])
    expect(store.entries).toHaveLength(5)
  })

  it('says nothing when the rows are in that order already', () => {
    const store = freshStore()
    const [, b, , d] = five(store)
    const told = counted(store)
    store.reorder([b.id, d.id])
    expect(told.heard).toBe(0)
  })

  it('is remembered, so a reload brings the order back', () => {
    const store = freshStore()
    const rows = five(store)
    for (const row of rows) store.update(row.id, { status: 'ready' })
    store.reorder([rows[4].id, rows[0].id])
    expect(AnnotationStore.stored(store.memoryKey).map((row) => row.label)).toEqual(['e', 'b', 'c', 'd', 'a'])
  })
})
