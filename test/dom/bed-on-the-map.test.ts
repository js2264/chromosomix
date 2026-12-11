// @vitest-environment jsdom
/**
 * A loaded BED on the map (§8.1).
 *
 * A called interval set has a display — a 1D track beside the map, or a map
 * overlay on it — and its exports write it as a BED. Dropped back, that BED was
 * a lane and nothing else: no display on its row, and the middle of the map,
 * *on this map*, put it on the map's usual edge like a bigWig. So a set of
 * boundaries could be drawn on the map only for as long as the run that called
 * them was open. A loaded BED offers the display now, with every look, since its
 * file does not say whether it holds places or extents; and dropped on the
 * map's face, it opens there.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { FeatureBuilder } from '@/annotations/featureset'
import { AnnotationLoader } from '@/annotations/loader'
import { AnnotationStore } from '@/annotations/store'
import { assemblyOf } from '@/genome/assembly'
import { Session, type SessionHost } from '@/app/Session'
import type { ViewState } from '@/types'
import { AnnotationCard } from '@/ui/AnnotationCard'
import { setUpDom, type DomTeardown } from '../support/dom'
import { openEveryRow } from '../support/tracksCard'

class DeadWorker {
  onmessage: unknown = null
  onerror: unknown = null
  postMessage(): void {}
  terminate(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

let teardown: DomTeardown
let hadWorker: unknown
const cleanups: Array<() => void> = []

beforeEach(() => {
  teardown = setUpDom()
  hadWorker = (globalThis as Record<string, unknown>).Worker
  ;(globalThis as Record<string, unknown>).Worker = DeadWorker
  window.sessionStorage.clear()
})

afterEach(() => {
  for (const clean of cleanups.splice(0, cleanups.length)) clean()
  ;(globalThis as Record<string, unknown>).Worker = hadWorker
  teardown()
  window.sessionStorage.clear()
})

function store(): AnnotationStore {
  return new AnnotationStore(`bed-map-${Math.random()}.cool`, { persist: false })
}

/** A BED of boundaries as the loader leaves it: a lane, its intervals on the row. */
function boundariesBed(held: AnnotationStore): string {
  const build = new FeatureBuilder()
  for (let i = 0; i < 10; i++) build.add('I', i * 300_000, i * 300_000 + 10_000, { name: `boundary_${i + 1}` })
  const entry = held.begin({
    card: 'linear',
    kind: 'segments',
    id: 'boundaries',
    label: 'boundaries',
    source: { kind: 'remote', url: 'boundaries.bed', name: 'boundaries.bed' },
  })
  // The look the loader gives a set of boundaries when its bytes land.
  held.restyle(entry.id, { shape: 'point' })
  held.update(entry.id, { status: 'ready', payload: { kind: 'features', data: build.finish() } })
  return entry.id
}

function genes(held: AnnotationStore): string {
  const entry = held.begin({
    card: 'linear',
    kind: 'gtf',
    id: 'genes',
    label: 'genes',
    source: { kind: 'remote', url: 'genes.gtf', name: 'genes.gtf' },
  })
  held.update(entry.id, { status: 'ready' })
  return entry.id
}

/** The Tracks card over `held`, every row's settings open. */
function card(held: AnnotationStore): HTMLElement {
  const made = new AnnotationCard({
    store: held,
    loader: new AnnotationLoader(held, { request: () => Promise.resolve(null), drop: () => {} } as never, []),
  })
  document.body.append(made.el)
  cleanups.push(() => {
    made.destroy()
    made.el.remove()
  })
  openEveryRow(made.el)
  return made.el
}

const labelsOf = (host: HTMLElement, id: string): string[] =>
  Array.from(host.querySelectorAll(`.ann-row[data-id="${id}"] .field-label`)).map((node) => node.textContent ?? '')

const select = (host: HTMLElement, id: string, field: string): HTMLSelectElement | null =>
  host.querySelector<HTMLSelectElement>(`.ann-row[data-id="${id}"] select[data-field="${field}"]`)

function pick(control: HTMLSelectElement | null, value: string): void {
  if (control === null) throw new Error('no such dropdown')
  control.value = value
  control.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('a loaded BED’s row on the Tracks card', () => {
  it('opens its settings on the display, a 1D track to begin with', () => {
    const held = store()
    const id = boundariesBed(held)
    const host = card(held)
    expect(labelsOf(host, id)[0]).toBe('display')
    const display = select(host, id, 'display')
    expect(Array.from(display?.options ?? []).map((option) => option.text)).toEqual(['1D track', 'map overlay'])
    expect(display?.value).toBe('lane')
    expect(labelsOf(host, id)).toContain('location')
    expect(labelsOf(host, id)).not.toContain('look')
  })

  it('puts it on the map, with an overlay’s controls and every look', () => {
    const held = store()
    const id = boundariesBed(held)
    pick(select(card(held), id, 'display'), 'overlay')
    expect(held.byId(id)?.card).toBe('overlay')
    expect(held.overlays().map((row) => row.id)).toEqual([id])

    const host = card(held)
    const labels = labelsOf(host, id)
    expect(labels[0]).toBe('display')
    expect(labels).toContain('look')
    expect(labels).toContain('opacity')
    expect(labels).not.toContain('location')
    const look = select(host, id, 'look')
    expect(Array.from(look?.options ?? []).map((option) => option.text)).toEqual([
      'point',
      'short diagonal marker',
      'corner',
    ])
    expect(look?.value).toBe('point')
    pick(look, 'corner')
    expect(held.byId(id)?.style.shape).toBe('corner')
  })

  it('is not offered to a gene model, which is a track and nothing else', () => {
    const held = store()
    const id = genes(held)
    const host = card(held)
    expect(select(host, id, 'display')).toBeNull()
    expect(labelsOf(host, id)).not.toContain('display')
  })
})

const host: SessionHost = {
  sessionChanged: () => {},
  stateChanged: () => {},
  panelsChanged: () => {},
  openFileDialog: () => {},
  openStore: () => {},
  openConnect: () => {},
  folderConnected: () => {},
  openWorkspaceFile: () => {},
  panelLayout: () => ({}) as never,
  applyPanelLayout: () => {},
  notify: () => {},
  withdrawNotice: () => {},
  activity: () => {},
  landingFileOpened: () => {},
}

interface Innards {
  annotations: { store: AnnotationStore } | null
  assembly: unknown
  setUpBrowserAnnotations(assembly: unknown): void
}

/** A session with its annotation stores built, and a worker that never answers. */
function session(): { session: Session; held: AnnotationStore } {
  const made = new Session(host)
  cleanups.push(() => made.destroy())
  document.body.append(made.contentEl)
  const inside = made as unknown as Innards
  const uri = 'yeast.chrom.sizes'
  const assembly = assemblyOf({ uri, name: uri, contigs: [{ name: 'I', length: 3_000_000 }], origin: 'sizes' })
  inside.setUpBrowserAnnotations(assembly)
  inside.assembly = assembly
  made.store.adopt({ uri, view: 'browser' } as ViewState)
  const held = inside.annotations?.store
  if (held === undefined) throw new Error('no annotation store')
  return { session: made, held }
}

const rowNamed = (held: AnnotationStore, name: string) => held.entries.find((entry) => entry.source.name === name)

describe('a file dropped on the map’s face, *on this map*', () => {
  it('opens a BED on the map, before its bytes are read', () => {
    const { session: tab, held } = session()
    tab.annotationContext()?.loadOnEdge?.([new File(['I\t0\t10000\n'], 'boundaries.bed')], null)
    expect(rowNamed(held, 'boundaries.bed')).toMatchObject({ card: 'overlay', kind: 'segments' })
  })

  it('leaves a BED dropped on an edge a track on that edge', () => {
    const { session: tab, held } = session()
    tab.annotationContext()?.loadOnEdge?.([new File(['I\t0\t10000\n'], 'boundaries.bed')], 'left')
    const row = rowNamed(held, 'boundaries.bed')
    expect(row?.card).toBe('linear')
    expect(row?.placement.left).toBe(true)
  })

  it('leaves a bigWig and a gene model on their usual edge', () => {
    const { session: tab, held } = session()
    tab.annotationContext()?.loadOnEdge?.([new File(['x'], 'atac.bw'), new File(['x'], 'genes.gtf')], null)
    expect(rowNamed(held, 'atac.bw')?.card).toBe('linear')
    expect(rowNamed(held, 'genes.gtf')?.card).toBe('linear')
  })
})
