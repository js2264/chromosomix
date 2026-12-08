// @vitest-environment jsdom
/**
 * A track's limits row on autoscale reads the pair its lane is drawn against
 * (§8.8).
 *
 * It read the file's: the boxes were seeded once from the range a bigWig's
 * header gives for the whole genome and never moved, so the linear tracks
 * example's ATAC row said `0.113 [ ] 1406 · auto · 0.113 – 1406` for the length of a
 * session beside a lane reading `0 – 86.5`, then `0 – 21.6` a pan later — and
 * a ceiling typed into the row started from a floor of 0.113 the lane had never
 * been drawn from. Now the lanes report the pair they drew against
 * (`ui/drawnLimits.ts`) and the row follows it, as the Map card's clip boxes
 * follow the scale the map resolved.
 *
 * The row is asked first, against reported pairs; then the map's own lanes,
 * drawn on a silent canvas, are asked whether they report — a barChart's, whose
 * axis needs no worker to answer.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { parseBarChart } from '@/annotations/barchart'
import { AnnotationStore } from '@/annotations/store'
import { defaultStyle, type AnnotationEntry } from '@/annotations/types'
import { LocusAxis } from '@/render/locus'
import { Scale } from '@/render/scale'
import { AnnotationLanes, type LaneGeometry } from '@/ui/AnnotationLanes'
import { drawnLimitsOf, noteDrawnLimits, resetDrawnLimits } from '@/ui/drawnLimits'
import { limitsField } from '@/ui/laneSettings'
import { all, setUpDom, textsOf, type DomTeardown } from '../support/dom'

let teardown: DomTeardown

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  resetDrawnLimits()
})

afterEach(() => {
  resetDrawnLimits()
  teardown()
})

/** A bigWig's row, with the whole-genome range its header gives. */
function track(): { store: AnnotationStore; id: string } {
  const store = new AnnotationStore(`limits-${Math.random()}.bw`, { persist: false })
  const entry = store.begin({
    card: 'linear',
    kind: 'track',
    label: 'ATAC',
    source: { kind: 'remote', url: 'Yeast_ATAC.bw', name: 'Yeast_ATAC.bw' },
  })
  store.update(entry.id, { status: 'ready', fileExtent: { min: 0.11299999803304672, max: 1406.0400390625 } })
  return { store, id: entry.id }
}

function live(store: AnnotationStore, id: string): AnnotationEntry {
  const found = store.byId(id)
  if (found === undefined) throw new Error('the row went away')
  return found
}

/** The row as the Tracks card mounts it: in the page. */
function row(store: AnnotationStore, id: string): HTMLElement {
  const field = limitsField(store, live(store, id))
  document.body.append(field)
  return field
}

/** The two ends' boxes, foot then head — the centre left out. */
function ends(field: HTMLElement): [HTMLInputElement, HTMLInputElement] {
  const [foot, head] = all<HTMLInputElement>(field, '.ann-limits input:not(.input-centre)')
  return [foot, head]
}

function shown(field: HTMLElement): { boxes: string[]; note: string } {
  return { boxes: ends(field).map((box) => box.value), note: textsOf(field, '.clip-note')[0] }
}

/** The queued report out to the rows, as after a frame. */
async function reported(): Promise<void> {
  await Promise.resolve()
}

describe('a track’s limits row on autoscale', () => {
  it('starts from the file’s range in its boxes, and claims no range before its lane is drawn', () => {
    const { store, id } = track()
    // Somewhere to start an edit from, not a statement about a picture.
    expect(shown(row(store, id))).toEqual({ boxes: ['0.113', '1406'], note: 'auto' })
  })

  it('reads the pair its lane is drawn against, and follows it as the view moves', async () => {
    const { store, id } = track()
    const field = row(store, id)
    noteDrawnLimits(id, { min: 0, max: 86.523 })
    await reported()
    // Written as the lane writes it under its name, to three figures.
    expect(shown(field)).toEqual({ boxes: ['0', '86.5'], note: 'auto · 0 – 86.5' })
    // A pan: the window holds less.
    noteDrawnLimits(id, { min: 0, max: 21.6 })
    await reported()
    expect(shown(field)).toEqual({ boxes: ['0', '21.6'], note: 'auto · 0 – 21.6' })
  })

  it('is built reading the pair already drawn, as a card rebuilt mid-session is', () => {
    const { store, id } = track()
    noteDrawnLimits(id, { min: -2.5, max: 2.5 })
    expect(shown(row(store, id))).toEqual({ boxes: ['-2.5', '2.5'], note: 'auto · -2.5 – 2.5' })
  })

  it('shows a flipped track’s ceiling first, as it does a clipped one', async () => {
    const { store, id } = track()
    store.restyle(id, { flip: true })
    const field = row(store, id)
    noteDrawnLimits(id, { min: 0, max: 40 })
    await reported()
    expect(shown(field)).toEqual({ boxes: ['40', '0'], note: 'auto · 40 – 0 · flipped' })
  })

  it('leaves a box with the caret in it as the reader has it', async () => {
    const { store, id } = track()
    const field = row(store, id)
    const [, head] = ends(field)
    head.focus()
    head.value = '5'
    noteDrawnLimits(id, { min: 0, max: 86.5 })
    await reported()
    expect(shown(field).boxes).toEqual(['0', '5'])
    // The line under them still says what the lane is on.
    expect(shown(field).note).toBe('auto · 0 – 86.5')
  })

  it('leaves auto for a typed ceiling from the floor on screen, not from the file’s', async () => {
    const { store, id } = track()
    const field = row(store, id)
    noteDrawnLimits(id, { min: 0, max: 86.5 })
    await reported()
    const [, head] = ends(field)
    head.value = '50'
    head.dispatchEvent(new Event('change'))
    expect(live(store, id).style.limits).toEqual({ auto: false, min: 0, max: 50 })
    expect(shown(field).note).toBe('clipped · 0 – 50')
  })

  it('stops following once clipped: a clip is the reader’s pair, wherever the view goes', async () => {
    const { store, id } = track()
    store.restyle(id, { limits: { auto: false, min: 0, max: 50 } })
    const field = row(store, id)
    expect(shown(field)).toEqual({ boxes: ['0', '50'], note: 'clipped · 0 – 50' })
    noteDrawnLimits(id, { min: 0, max: 86.5 })
    await reported()
    expect(shown(field)).toEqual({ boxes: ['0', '50'], note: 'clipped · 0 – 50' })
  })

  it('says `auto` alone on the way back to auto, until the lane is drawn on it', async () => {
    const { store, id } = track()
    store.restyle(id, { limits: { auto: false, min: 0, max: 50 } })
    noteDrawnLimits(id, { min: 0, max: 50 })
    const field = row(store, id)
    field.querySelector<HTMLButtonElement>('.clip-auto')?.click()
    expect(live(store, id).style.limits.auto).toBe(true)
    // The clip being let go of is not the range auto will find.
    expect(shown(field).note).toBe('auto')
    noteDrawnLimits(id, { min: 0, max: 86.5 })
    await reported()
    expect(shown(field)).toEqual({ boxes: ['0', '86.5'], note: 'auto · 0 – 86.5' })
  })

  it('is not moved by another track’s lane, nor once it has left the page', async () => {
    const { store, id } = track()
    const field = row(store, id)
    noteDrawnLimits('someone-else', { min: 0, max: 3 })
    await reported()
    expect(shown(field).note).toBe('auto')
    field.remove()
    noteDrawnLimits(id, { min: 0, max: 86.5 })
    await reported()
    expect(shown(field)).toEqual({ boxes: ['0.113', '1406'], note: 'auto' })
  })
})

// ---------------------------------------------------------------------------
// The lanes beside a map report what they drew
// ---------------------------------------------------------------------------

const LENGTH = 10_000

function axis(): LocusAxis {
  return new LocusAxis([
    { contig: 'chrI', unitStart: 0, unitEnd: LENGTH, bpStart: 0, bpPerUnit: 1, contigLength: LENGTH },
  ])
}

/** A 400-pixel map with a six-pixel margin all round, as `lane-corners.test.ts` draws one. */
function geometry(): LaneGeometry {
  return {
    plot: { x: 6, y: 6, width: 400, height: 400 },
    data: { x: 6, y: 6, width: 400, height: 400 },
    colScale: new Scale([0, LENGTH], 400),
    rowScale: new Scale([0, LENGTH], 400),
    cssWidth: 412,
    cssHeight: 412,
    hover: null,
    anchors: null,
    crosshair: false,
    echo: null,
    echoAnchors: null,
    laneEcho: null,
    guide: null,
    border: null,
    handles: true,
    grip: null,
    pill: null,
    scaling: null,
    palette: { guide: '#333', halo: '#fff', crosshair: '#f00' },
  }
}

const CHART = [
  'track type=barChart name="Toy" barChartBars="liver kidney lung"',
  ['chrI', '1000', '2000', 'YAL001C', '500', '+', 'TFC3', '3', '10.5,3.2,0'].join('\t'),
  ['chrI', '3000', '4000', 'YAL002W', '300', '-', 'VPS8', '3', '1,2,9'].join('\t'),
].join('\n')

describe('the lanes beside a map', () => {
  it('report the axis each track was drawn against, and the row reads it', async () => {
    const store = new AnnotationStore(`chart-${Math.random()}.cool`, { persist: false })
    store.begin({
      card: 'linear',
      kind: 'barchart',
      id: 'chart',
      label: 'expression',
      source: { kind: 'local', name: 'toy.bed', file: new File([], 'toy.bed') },
      placement: { top: false, right: false, bottom: true, left: false },
      style: { ...defaultStyle('barchart', '#0072b2'), size: 60 },
      visible: true,
    })
    store.update('chart', { status: 'ready', payload: { kind: 'features', data: parseBarChart(CHART, 'toy.bed') } })
    const lanes = new AnnotationLanes({ store, onChange: () => {} })
    lanes.setAxes({ rows: axis(), cols: axis() })
    lanes.draw(geometry())
    // Zero to the tallest bar in the file: the axis a chart on auto is drawn on.
    expect(drawnLimitsOf('chart')).toEqual({ min: 0, max: 10.5 })

    const field = row(store, 'chart')
    expect(shown(field)).toEqual({ boxes: ['0', '10.5'], note: 'auto · 0 – 10.5' })

    // A clip typed on the row is what the lane is then drawn against.
    const [, head] = ends(field)
    head.value = '5'
    head.dispatchEvent(new Event('change'))
    lanes.draw(geometry())
    await reported()
    expect(drawnLimitsOf('chart')).toEqual({ min: 0, max: 5 })
  })

  it('report nothing from a figure: an export is not the screen', () => {
    const store = new AnnotationStore(`chart-${Math.random()}.cool`, { persist: false })
    store.begin({
      card: 'linear',
      kind: 'barchart',
      id: 'chart',
      label: 'expression',
      source: { kind: 'local', name: 'toy.bed', file: new File([], 'toy.bed') },
      placement: { top: false, right: false, bottom: true, left: false },
      style: { ...defaultStyle('barchart', '#0072b2'), size: 60 },
      visible: true,
    })
    store.update('chart', { status: 'ready', payload: { kind: 'features', data: parseBarChart(CHART, 'toy.bed') } })
    const lanes = new AnnotationLanes({ store, onChange: () => {} })
    lanes.setAxes({ rows: axis(), cols: axis() })
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (ctx === null) throw new Error('no stub context')
    lanes.renderInto(ctx, geometry(), 2)
    expect(drawnLimitsOf('chart')).toBeUndefined()
  })
})
