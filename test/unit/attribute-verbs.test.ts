/**
 * What is done with an attribute (§8.24), `annotations/attributeVerbs.ts`:
 * sort, colour, group, tick, show and name the tracks by it, sort and name the
 * maps, and rename, remove or write attributes everywhere at once.
 *
 * Each verb is held to the section's two promises. It is a write to what a
 * track already holds — its place in the list, its colour, its group, whether
 * it is drawn, its name — and nothing stays bound to the attribute afterwards.
 * And its *undo* puts back exactly what that one change replaced. Where the
 * draft spec and the code differ the code is held to: a sort leaves the tracks
 * that do not hold the attribute in their places rather than putting them last,
 * and the colours a value is drawn in follow the tracks' own wherever the
 * tracks read as coloured by the attribute, whoever coloured them.
 *
 * The tracks sit on a real `AnnotationStore`, whose rows take Okabe–Ito's
 * colours in turn as they arrive (§8.1): blue, vermillion, bluish green,
 * reddish purple, orange. The maps are a deck of the kind the session lends
 * (`AttributeMaps`), which moves and renames what it is told to. Every test
 * takes a file key of its own (see `attribute-settings.test.ts`).
 */

import { describe, expect, it } from 'vitest'

import { ATTRIBUTE_NAME_MAX, attributeNames, valuesOf, type Attributes } from '@/annotations/attributes'
import {
  attributeSettingsFor,
  type AttributeMaps,
  type AttributeSettings,
} from '@/annotations/attributeSettings'
import {
  colourTracks,
  colouredBy,
  cycleSort,
  describeAll,
  groupTracks,
  holdersOf,
  idsOfValue,
  isHeld,
  mapFileStem,
  mapNamesFromTemplate,
  nameMaps,
  namesFromTemplate,
  nameTracks,
  recolourValue,
  removeEverywhere,
  renameEverywhere,
  showValue,
  sortMaps,
  sortTracks,
  sortedBy,
  tickValue,
  trackColoursOf,
  tracksWord,
  valueShown,
} from '@/annotations/attributeVerbs'
import { AnnotationStore } from '@/annotations/store'
import type { AnnotationEntry, AnnotationKind } from '@/annotations/types'
import { fileLabel } from '@/ui/labels'

let made = 0

/** A store and the settings kept beside it, under a key no other test uses. */
function setUp(): { store: AnnotationStore; settings: AttributeSettings } {
  made += 1
  const store = new AnnotationStore(`verbs-${made}|yeast.cool`)
  store.clear()
  return { store, settings: attributeSettingsFor(store.memoryKey) }
}

/** A row over a remote file, holding these attributes; its file is `<label>.bigWig` unless said. */
function add(
  store: AnnotationStore,
  label: string,
  attributes?: Attributes,
  options: { kind?: AnnotationKind; file?: string } = {},
): AnnotationEntry {
  const file = options.file ?? `${label}.bigWig`
  return store.begin({
    card: 'linear',
    kind: options.kind ?? 'track',
    source: { kind: 'remote', name: file, url: `https://example.org/data/${file}` },
    label,
    ...(attributes === undefined ? {} : { attributes }),
  })
}

/**
 * Four ENCODE bigWigs: two biosamples by two targets, in the order K562,
 * HepG2, K562, HepG2 — so neither biosample's tracks are next to each other.
 * They arrive blue, vermillion, bluish green and reddish purple.
 */
function encode(store: AnnotationStore): AnnotationEntry[] {
  return [
    add(store, 'ENCFF979PWH', { biosample: 'K562', target: 'CTCF' }),
    add(store, 'ENCFF529HLC', { biosample: 'HepG2', target: 'CTCF' }),
    add(store, 'ENCFF001KBR', { biosample: 'K562', target: 'H3K27me3' }),
    add(store, 'ENCFF002HGH', { biosample: 'HepG2', target: 'H3K27me3' }),
  ]
}

const labels = (store: AnnotationStore): string[] => store.entries.map((entry) => entry.label)
const colours = (store: AnnotationStore): string[] => store.entries.map((entry) => entry.style.colour)
const groups = (store: AnnotationStore): string[] => store.entries.map((entry) => entry.style.group)
const attributesOf = (store: AnnotationStore, entry: AnnotationEntry): Attributes | undefined =>
  store.byId(entry.id)?.attributes

/** Colour the tracks by hand, as a reader with the picker on each row would. */
function paint(store: AnnotationStore, entries: readonly AnnotationEntry[], colour: string): void {
  for (const entry of entries) store.restyle(entry.id, { colour })
}

/** Whether `members` stand next to each other in `order`. */
function oneRun(order: readonly string[], members: readonly string[]): boolean {
  const at = members.map((member) => order.indexOf(member)).sort((a, b) => a - b)
  return at[0] >= 0 && at[at.length - 1] - at[0] === members.length - 1
}

// The maps: a time course of four, one of them asynchronous and holding no stage.
const M10 = 'https://example.org/maps/4DNFI10M.mcool::/resolutions/5000'
const ASYNC = 'https://example.org/maps/4DNFIASYN.mcool'
const M0 = 'https://example.org/maps/4DNFI00M.mcool'
const M5 = 'https://example.org/maps/4DNFI05M.mcool::/resolutions/1000'

/** The session's maps as the deck holds them: moved and renamed as it is told. */
class Deck implements AttributeMaps {
  readonly renamed: Array<[string, string | null]> = []

  constructor(public rows: Array<{ uri: string; label: string }>) {}

  list(): Array<{ uri: string; label: string }> {
    return this.rows.map((row) => ({ ...row }))
  }

  reorder(uris: readonly string[]): void {
    this.rows = uris.map((uri) => {
      const row = this.rows.find((each) => each.uri === uri)
      if (row === undefined) throw new Error(`${uri} is not on the deck`)
      return row
    })
  }

  rename(uri: string, name: string | null): void {
    this.renamed.push([uri, name])
    this.rows = this.rows.map((row) => (row.uri === uri ? { ...row, label: name ?? fileLabel(uri) } : row))
  }

  get uris(): string[] {
    return this.rows.map((row) => row.uri)
  }

  get labels(): string[] {
    return this.rows.map((row) => row.label)
  }
}

/**
 * The time course lent to `settings`: one map named by the reader, the others
 * called what their files are. Each map's stage is written at a rung other
 * than the one the deck shows, since a map's attributes are its file's.
 */
function timeCourse(settings: AttributeSettings): Deck {
  const deck = new Deck([
    { uri: M10, label: fileLabel(M10) },
    { uri: ASYNC, label: fileLabel(ASYNC) },
    { uri: M0, label: 'G1 release' },
    { uri: M5, label: fileLabel(M5) },
  ])
  settings.bindMaps(deck)
  settings.describeMaps(
    new Map([
      ['https://example.org/maps/4DNFI10M.mcool::/resolutions/1000', { stage: '10m' }],
      [M0, { stage: '0m' }],
      ['https://example.org/maps/4DNFI05M.mcool', { stage: '5m' }],
    ]),
  )
  return deck
}

describe('the words a change is told in', () => {
  it('counts tracks, and maps, in the singular and the plural', () => {
    expect(tracksWord(1)).toBe('1 track')
    expect(tracksWord(12)).toBe('12 tracks')
    expect(tracksWord(0)).toBe('0 tracks')
    expect(tracksWord(2, 'map')).toBe('2 maps')
    expect(tracksWord(1, 'track or map', 'tracks and maps')).toBe('1 track or map')
    expect(tracksWord(3, 'track or map', 'tracks and maps')).toBe('3 tracks and maps')
  })
})

describe('the tracks holding an attribute', () => {
  it('are the rows holding it, whatever its spelling, in the store’s order', () => {
    const { store } = setUp()
    add(store, 'genes', undefined, { kind: 'gtf', file: 'genes.gtf.gz' })
    add(store, 'one', { Biosample: 'K562' })
    add(store, 'two', { target: 'CTCF' })
    add(store, 'three', { biosample: 'HepG2' })
    expect(holdersOf(store, 'BIOSAMPLE').map((entry) => entry.label)).toEqual(['one', 'three'])
  })

  it('are known to hold it, as is a map holding it alone', () => {
    const { store, settings } = setUp()
    add(store, 'one', { biosample: 'K562' })
    settings.describeMaps(new Map([[ASYNC, { stage: 'G1' }]]))
    expect(isHeld(store, settings, 'BIOSAMPLE')).toBe(true)
    expect(isHeld(store, settings, 'Stage')).toBe(true)
    expect(isHeld(store, settings, 'lab')).toBe(false)
  })
})

describe('when the tracks read as coloured by an attribute', () => {
  it('is when each value’s tracks wear one colour of their own, whatever its capitals', () => {
    const { store, settings } = setUp()
    const [k1, h1, k2, h2] = encode(store)
    paint(store, [k1], '#E69F00')
    paint(store, [k2], '#e69f00')
    paint(store, [h1, h2], '#56b4e9')
    expect(Object.fromEntries(trackColoursOf(store, 'biosample') ?? [])).toEqual({
      K562: '#e69f00',
      HepG2: '#56b4e9',
    })
    // Read off the tracks, with no one having used the menu.
    expect(settings.colouredBy).toBeNull()
    expect(colouredBy(store, settings, 'Biosample')).toBe(true)
  })

  it('is not the palette’s colour per track read as a colouring by an identifier', () => {
    const { store, settings } = setUp()
    for (const accession of ['ENCFF979PWH', 'ENCFF529HLC', 'ENCFF001KBR', 'ENCFF002HGH']) {
      add(store, accession, { accession })
    }
    expect(trackColoursOf(store, 'accession')).toBeNull()
    expect(colouredBy(store, settings, 'accession')).toBe(false)
  })

  it('is not when one value’s tracks differ, or two values share a colour', () => {
    const { store } = setUp()
    const tracks = encode(store)
    // As they arrived: every track its own colour.
    expect(trackColoursOf(store, 'biosample')).toBeNull()
    paint(store, tracks, '#0072b2')
    expect(trackColoursOf(store, 'biosample')).toBeNull()
  })

  it('needs two values, and one of them held by more than one track', () => {
    const { store } = setUp()
    const k1 = add(store, 'one', { biosample: 'K562' })
    const k2 = add(store, 'two', { biosample: 'K562' })
    paint(store, [k1, k2], '#0072b2')
    expect(trackColoursOf(store, 'biosample')).toBeNull()
    const h1 = add(store, 'three', { biosample: 'HepG2' })
    paint(store, [h1], '#d55e00')
    expect(Object.fromEntries(trackColoursOf(store, 'biosample') ?? [])).toEqual({
      K562: '#0072b2',
      HepG2: '#d55e00',
    })

    const { store: pair } = setUp()
    add(pair, 'one', { biosample: 'K562' })
    add(pair, 'two', { biosample: 'HepG2' })
    expect(trackColoursOf(pair, 'biosample')).toBeNull()
  })

  it('is said once the tracks were coloured from the attribute’s menu', () => {
    const { store, settings } = setUp()
    encode(store)
    settings.colourBy('biosample', new Map())
    expect(colouredBy(store, settings, 'BIOSAMPLE')).toBe(true)
    expect(colouredBy(store, settings, 'target')).toBe(false)
  })
})

describe('colouring the tracks by an attribute', () => {
  it('gives each track holding it its value’s colour from the tracks’ palette, in the legend’s order', () => {
    const { store, settings } = setUp()
    add(store, 'genes', undefined, { kind: 'gtf', file: 'genes.gtf.gz' })
    encode(store)
    const change = colourTracks(store, settings, 'biosample')
    // HepG2 comes first in the legend and takes the blue; K562 the vermillion.
    // The gene track holds no biosample and keeps its own blue.
    expect(colours(store)).toEqual(['#0072b2', '#d55e00', '#0072b2', '#d55e00', '#0072b2'])
    expect(change?.line).toBe('coloured 4 tracks by biosample')
    expect(settings.colouredBy).toBe('biosample')
    expect(settings.pinnedOf('biosample')).toEqual({ HepG2: '#0072b2', K562: '#d55e00' })
    // The strip and the legend agree with the tracks from then on.
    expect(
      Object.fromEntries(settings.coloursFor('biosample', ['HepG2', 'K562'], trackColoursOf(store, 'biosample'))),
    ).toEqual({ HepG2: '#0072b2', K562: '#d55e00' })
  })

  it('changes nothing on screen when the tracks are coloured by it already, whoever coloured them', () => {
    const { store, settings } = setUp()
    const [k1, h1, k2, h2] = encode(store)
    paint(store, [k1, k2], '#e69f00')
    paint(store, [h1, h2], '#56b4e9')
    colourTracks(store, settings, 'biosample')
    expect(colours(store)).toEqual(['#e69f00', '#56b4e9', '#e69f00', '#56b4e9'])
    expect(settings.pinnedOf('biosample')).toEqual({ K562: '#e69f00', HepG2: '#56b4e9' })
  })

  it('gives a value the colour picked for it on the card', () => {
    const { store, settings } = setUp()
    encode(store)
    settings.setColour('biosample', 'K562', '#123456')
    colourTracks(store, settings, 'biosample')
    expect(colours(store)).toEqual(['#123456', '#0072b2', '#123456', '#0072b2'])
  })

  it('binds nothing: a track added afterwards is not coloured until asked', () => {
    const { store, settings } = setUp()
    encode(store)
    colourTracks(store, settings, 'biosample')
    const later = add(store, 'ENCFF999XYZ', { biosample: 'K562' })
    // The first of the palette no track wears, not K562's vermillion.
    expect(later.style.colour).toBe('#009e73')
  })

  it('puts back every track’s colour and the reader’s choices on undo', () => {
    const { store, settings } = setUp()
    encode(store)
    settings.setDrawn(['target'])
    colourTracks(store, settings, 'biosample')?.undo()
    expect(colours(store)).toEqual(['#0072b2', '#d55e00', '#009e73', '#cc79a7'])
    expect(settings.look).toEqual({ drawn: ['target'] })
    expect(settings.colouredBy).toBeNull()
  })

  it('does nothing for an attribute no track holds', () => {
    const { store, settings } = setUp()
    encode(store)
    expect(colourTracks(store, settings, 'stage')).toBeNull()
  })
})

describe('a new colour for one value', () => {
  it('is pinned on the value, and leaves the tracks alone when they are not coloured by it', () => {
    const { store, settings } = setUp()
    encode(store)
    const change = recolourValue(store, settings, 'biosample', 'K562', '#123456')
    expect(colours(store)).toEqual(['#0072b2', '#d55e00', '#009e73', '#cc79a7'])
    expect(settings.pinnedOf('biosample')).toEqual({ K562: '#123456' })
    expect(change.line).toBe('biosample: K562 in a new colour')
  })

  it('recolours that value’s tracks, and only those, when the tracks are coloured by it', () => {
    const { store, settings } = setUp()
    encode(store)
    colourTracks(store, settings, 'biosample')
    const change = recolourValue(store, settings, 'biosample', 'K562', '#123456')
    expect(colours(store)).toEqual(['#123456', '#0072b2', '#123456', '#0072b2'])
    expect(change.line).toBe('2 tracks of K562 in a new colour')
    change.undo()
    expect(colours(store)).toEqual(['#d55e00', '#0072b2', '#d55e00', '#0072b2'])
    expect(settings.pinnedOf('biosample')).toEqual({ HepG2: '#0072b2', K562: '#d55e00' })
  })

  it('recolours the tracks that read as coloured by it, whoever coloured them', () => {
    const { store, settings } = setUp()
    const [k1, h1, k2, h2] = encode(store)
    paint(store, [k1, k2], '#e69f00')
    paint(store, [h1, h2], '#56b4e9')
    const change = recolourValue(store, settings, 'biosample', 'HepG2', '#000000')
    expect(colours(store)).toEqual(['#e69f00', '#000000', '#e69f00', '#000000'])
    change.undo()
    expect(colours(store)).toEqual(['#e69f00', '#56b4e9', '#e69f00', '#56b4e9'])
    expect(settings.look).toEqual({})
  })
})

describe('sorting the tracks by an attribute', () => {
  it('puts the tracks holding it in the legend’s order in the places they held, and no other track moves', () => {
    const { store, settings } = setUp()
    add(store, 'genes', undefined, { kind: 'gtf', file: 'genes.gtf.gz' })
    add(store, 'at 10m', { stage: '10m' })
    add(store, 'at 5m', { stage: '5m' })
    add(store, 'peaks', undefined, { kind: 'segments', file: 'peaks.bed' })
    add(store, 'at 0m', { stage: '0m' })
    add(store, 'at 120m', { stage: '120m' })
    const change = sortTracks(store, settings, 'stage')
    // The draft spec puts the tracks without the attribute last; the code
    // leaves them where they are, so the gene track stays on top.
    expect(labels(store)).toEqual(['genes', 'at 0m', 'at 5m', 'peaks', 'at 10m', 'at 120m'])
    expect(change?.line).toBe('sorted 4 tracks by stage')
  })

  it('keeps the order they had among the tracks of one value', () => {
    const { store, settings } = setUp()
    encode(store)
    sortTracks(store, settings, 'biosample')
    expect(labels(store)).toEqual(['ENCFF529HLC', 'ENCFF002HGH', 'ENCFF979PWH', 'ENCFF001KBR'])
  })

  it('puts back the order it found on undo', () => {
    const { store, settings } = setUp()
    encode(store)
    const before = labels(store)
    sortTracks(store, settings, 'biosample')?.undo()
    expect(labels(store)).toEqual(before)
  })

  it('does nothing with fewer than two tracks to sort', () => {
    const { store, settings } = setUp()
    add(store, 'genes', undefined, { kind: 'gtf', file: 'genes.gtf.gz' })
    add(store, 'at 10m', { stage: '10m' })
    expect(sortTracks(store, settings, 'stage')).toBeNull()
    expect(labels(store)).toEqual(['genes', 'at 10m'])
    expect(sortedBy(store)).toBeNull()
  })

  it('sorts them the other way, down, ties still keeping the order they had', () => {
    const { store, settings } = setUp()
    add(store, 'genes', undefined, { kind: 'gtf', file: 'genes.gtf.gz' })
    add(store, 'at 10m', { stage: '10m' })
    add(store, 'at 5m', { stage: '5m' })
    add(store, 'at 0m, again', { stage: '0m' })
    add(store, 'at 0m', { stage: '0m' })
    const change = sortTracks(store, settings, 'stage', 'down')
    expect(labels(store)).toEqual(['genes', 'at 10m', 'at 5m', 'at 0m, again', 'at 0m'])
    expect(change?.line).toBe('sorted 4 tracks by stage, descending')
    encode(store)
    sortTracks(store, settings, 'biosample', 'down')
    expect(labels(store).slice(5)).toEqual(['ENCFF979PWH', 'ENCFF001KBR', 'ENCFF529HLC', 'ENCFF002HGH'])
  })

  it('says what the tracks stand sorted by and which way, until a track is moved', () => {
    const { store, settings } = setUp()
    const [first] = encode(store)
    expect(sortedBy(store)).toBeNull()
    sortTracks(store, settings, 'biosample')
    expect(sortedBy(store)).toEqual({ name: 'biosample', direction: 'up' })
    sortTracks(store, settings, 'target', 'down')
    expect(sortedBy(store)).toEqual({ name: 'target', direction: 'down' })
    // A track dragged to another place: the order is the reader's now.
    store.move(first.id, 0)
    expect(labels(store)[0]).toBe('ENCFF979PWH')
    expect(sortedBy(store)).toBeNull()
  })

  it('puts back on undo what the tracks stood sorted by before', () => {
    const { store, settings } = setUp()
    encode(store)
    sortTracks(store, settings, 'biosample')
    const before = labels(store)
    sortTracks(store, settings, 'target')?.undo()
    expect(labels(store)).toEqual(before)
    expect(sortedBy(store)).toEqual({ name: 'biosample', direction: 'up' })
  })
})

describe('a press on an attribute’s name: up, down, back', () => {
  /** Four tracks out of order, between two rows that hold no stage. */
  function course(store: AnnotationStore): string[] {
    add(store, 'genes', undefined, { kind: 'gtf', file: 'genes.gtf.gz' })
    add(store, 'at 10m', { stage: '10m' })
    add(store, 'at 0m', { stage: '0m' })
    add(store, 'at 30m', { stage: '30m' })
    add(store, 'peaks', undefined, { kind: 'segments', file: 'peaks.bed' })
    add(store, 'at 5m', { stage: '5m' })
    return labels(store)
  }

  it('sorts the tracks by it, then the other way, then puts them back as they were', () => {
    const { store, settings } = setUp()
    const unsorted = course(store)
    expect(cycleSort(store, settings, 'stage')?.line).toBe('sorted 4 tracks by stage')
    expect(labels(store)).toEqual(['genes', 'at 0m', 'at 5m', 'at 10m', 'peaks', 'at 30m'])
    expect(cycleSort(store, settings, 'stage')?.line).toBe('sorted 4 tracks by stage, descending')
    expect(labels(store)).toEqual(['genes', 'at 30m', 'at 10m', 'at 5m', 'peaks', 'at 0m'])
    expect(sortedBy(store)).toEqual({ name: 'stage', direction: 'down' })
    expect(cycleSort(store, settings, 'stage')?.line).toBe('put 4 tracks back in their order')
    expect(labels(store)).toEqual(unsorted)
    expect(sortedBy(store)).toBeNull()
    // And round again.
    cycleSort(store, settings, 'stage')
    expect(sortedBy(store)).toEqual({ name: 'stage', direction: 'up' })
  })

  it('takes the name in any case, as every attribute is', () => {
    const { store, settings } = setUp()
    course(store)
    cycleSort(store, settings, 'stage')
    cycleSort(store, settings, 'Stage')
    expect(sortedBy(store)?.direction).toBe('down')
  })

  it('starts from its first sort on another name, and puts back the order from before either', () => {
    const { store, settings } = setUp()
    encode(store)
    const before = labels(store)
    cycleSort(store, settings, 'biosample')
    cycleSort(store, settings, 'target')
    expect(sortedBy(store)).toEqual({ name: 'target', direction: 'up' })
    cycleSort(store, settings, 'target')
    cycleSort(store, settings, 'target')
    expect(labels(store)).toEqual(before)
  })

  it('starts again from its first sort once a track has been moved, and puts back the order the reader left', () => {
    const { store, settings } = setUp()
    const [first] = encode(store)
    cycleSort(store, settings, 'biosample')
    store.move(first.id, 0)
    const moved = labels(store)
    expect(cycleSort(store, settings, 'biosample')?.line).toBe('sorted 4 tracks by biosample')
    cycleSort(store, settings, 'biosample')
    cycleSort(store, settings, 'biosample')
    expect(labels(store)).toEqual(moved)
  })

  it('undoes each step to the order and the sort before it', () => {
    const { store, settings } = setUp()
    const unsorted = course(store)
    cycleSort(store, settings, 'stage')
    const up = labels(store)
    const down = cycleSort(store, settings, 'stage')
    down?.undo()
    expect(labels(store)).toEqual(up)
    expect(sortedBy(store)).toEqual({ name: 'stage', direction: 'up' })
    cycleSort(store, settings, 'stage')
    const downward = labels(store)
    const back = cycleSort(store, settings, 'stage')
    expect(labels(store)).toEqual(unsorted)
    back?.undo()
    expect(labels(store)).toEqual(downward)
    expect(sortedBy(store)).toEqual({ name: 'stage', direction: 'down' })
    // The next press after the undo is the one that was undone.
    cycleSort(store, settings, 'stage')
    expect(labels(store)).toEqual(unsorted)
  })

  it('ends the run without a change to undo when putting back moves nothing', () => {
    const { store, settings } = setUp()
    add(store, 'one', { biosample: 'K562' })
    add(store, 'two', { biosample: 'K562' })
    cycleSort(store, settings, 'biosample')
    cycleSort(store, settings, 'biosample')
    expect(cycleSort(store, settings, 'biosample')).toBeNull()
    expect(sortedBy(store)).toBeNull()
    expect(labels(store)).toEqual(['one', 'two'])
  })

  it('does nothing with fewer than two tracks to sort', () => {
    const { store, settings } = setUp()
    add(store, 'at 10m', { stage: '10m' })
    expect(cycleSort(store, settings, 'stage')).toBeNull()
    expect(sortedBy(store)).toBeNull()
  })
})

describe('grouping the tracks by an attribute', () => {
  it('puts each track in an autoscale group named by its value, each group one run, in the legend’s order', () => {
    const { store, settings } = setUp()
    add(store, 'genes', undefined, { kind: 'gtf', file: 'genes.gtf.gz' })
    encode(store)
    const change = groupTracks(store, settings, 'biosample')
    expect(labels(store)).toEqual(['genes', 'ENCFF529HLC', 'ENCFF002HGH', 'ENCFF979PWH', 'ENCFF001KBR'])
    expect(groups(store)).toEqual(['', 'HepG2', 'HepG2', 'K562', 'K562'])
    expect(change?.line).toBe('grouped 4 tracks by biosample')
    const scale = store.scaleGroups()
    expect([...scale.keys()].sort()).toEqual(['HepG2', 'K562'])
    expect(scale.get('K562')?.map((entry) => entry.label)).toEqual(['ENCFF979PWH', 'ENCFF001KBR'])
  })

  it('leaves a track that has no autoscale out of the groups, and where it was', () => {
    const { store, settings } = setUp()
    add(store, 'genes', { biosample: 'K562' }, { kind: 'gtf', file: 'genes.gtf.gz' })
    encode(store)
    groupTracks(store, settings, 'biosample')
    expect(labels(store)[0]).toBe('genes')
    expect(groups(store)[0]).toBe('')
  })

  // §8.24: "the tracks sorted so each group is one run of lanes" — a group's
  // bar joins lanes that are next to each other or it says nothing. An input
  // track holding no biosample sits among the four, as a control does.
  it('makes each group one run of lanes when a track holding no value sits among them', () => {
    const { store, settings } = setUp()
    add(store, 'ENCFF979PWH', { biosample: 'K562' })
    add(store, 'input', undefined)
    add(store, 'ENCFF529HLC', { biosample: 'HepG2' })
    add(store, 'ENCFF001KBR', { biosample: 'K562' })
    add(store, 'ENCFF002HGH', { biosample: 'HepG2' })
    groupTracks(store, settings, 'biosample')
    const order = labels(store)
    expect(oneRun(order, ['ENCFF529HLC', 'ENCFF002HGH'])).toBe(true)
    expect(oneRun(order, ['ENCFF979PWH', 'ENCFF001KBR'])).toBe(true)
    expect(order.indexOf('ENCFF529HLC')).toBeLessThan(order.indexOf('ENCFF979PWH'))
    // Gathered where the first of them stood, the track without a value after them.
    expect(order).toEqual(['ENCFF529HLC', 'ENCFF002HGH', 'ENCFF979PWH', 'ENCFF001KBR', 'input'])
  })

  it('puts back each track’s group and the order on undo', () => {
    const { store, settings } = setUp()
    const [first] = encode(store)
    store.restyle(first.id, { group: 'mine' })
    const before = labels(store)
    groupTracks(store, settings, 'biosample')?.undo()
    expect(labels(store)).toEqual(before)
    expect(groups(store)).toEqual(['mine', '', '', ''])
  })

  it('does nothing when no track that can join a group holds the attribute', () => {
    const { store, settings } = setUp()
    add(store, 'genes', { biosample: 'K562' }, { kind: 'gtf', file: 'genes.gtf.gz' })
    expect(groupTracks(store, settings, 'biosample')).toBeNull()
  })
})

describe('ticking and showing the tracks of one value', () => {
  it('finds the tracks of one value exactly, telling K562 from k562', () => {
    const { store } = setUp()
    const [k1, , k2] = encode(store)
    const typo = add(store, 'ENCFF999XYZ', { biosample: 'k562' })
    expect(idsOfValue(store, 'Biosample', 'K562')).toEqual([k1.id, k2.id])
    expect(idsOfValue(store, 'biosample', 'k562')).toEqual([typo.id])
  })

  it('ticks the tracks of one value instead of what is ticked, or as well', () => {
    const { store } = setUp()
    const [k1, h1, k2] = encode(store)
    store.tick([h1.id])
    expect(tickValue(store, 'biosample', 'K562')).toBe(2)
    expect([...store.ticked].sort()).toEqual([k1.id, k2.id].sort())
    // ⇧ adds the value to what is ticked.
    expect(tickValue(store, 'target', 'CTCF', true)).toBe(2)
    expect([...store.ticked].sort()).toEqual([k1.id, h1.id, k2.id].sort())
  })

  it('draws or hides the tracks of one value, and says whether all of them are drawn', () => {
    const { store } = setUp()
    const [, h1] = encode(store)
    expect(valueShown(store, 'biosample', 'K562')).toBe(true)
    showValue(store, 'biosample', 'K562', false)
    expect(store.entries.map((entry) => entry.visible)).toEqual([false, true, false, true])
    expect(valueShown(store, 'biosample', 'K562')).toBe(false)
    expect(valueShown(store, 'biosample', 'HepG2')).toBe(true)
    store.update(h1.id, { visible: false })
    expect(valueShown(store, 'biosample', 'HepG2')).toBe(false)
    showValue(store, 'biosample', 'K562', true)
    expect(store.entries.map((entry) => entry.visible)).toEqual([true, false, true, true])
    // No track of a value no track holds is hidden.
    expect(valueShown(store, 'biosample', 'GM12878')).toBe(true)
  })
})

describe('naming the tracks from attributes', () => {
  it('previews each track’s name, and keeps a track’s own where the template says nothing of it', () => {
    const { store } = setUp()
    const ctcf = add(store, 'CTCF in K562', { target: 'CTCF', biosample: 'K562' }, { file: 'ENCFF979PWH.bigWig' })
    const genes = add(store, 'genes', undefined, { kind: 'gtf', file: 'genes.gtf.gz' })
    expect(namesFromTemplate(store.entries, '{target} · {biosample}')).toEqual([
      { id: ctcf.id, from: 'CTCF in K562', to: 'CTCF · K562' },
      { id: genes.id, from: 'genes', to: 'genes' },
    ])
  })

  it('fills {file} with the file’s name, without a suffix the app recognises', () => {
    const { store } = setUp()
    add(store, 'CTCF in K562', { target: 'CTCF' }, { file: 'ENCFF979PWH.bigWig' })
    add(store, 'Genes', undefined, { kind: 'gtf', file: 'gencode.v44.gtf.gz' })
    expect(namesFromTemplate(store.entries, '{file}').map((each) => each.to)).toEqual(['ENCFF979PWH', 'gencode.v44'])
  })

  it('names every track when none is ticked', () => {
    const { store } = setUp()
    encode(store)
    const change = nameTracks(store, '{target} · {biosample}')
    expect(labels(store)).toEqual(['CTCF · K562', 'CTCF · HepG2', 'H3K27me3 · K562', 'H3K27me3 · HepG2'])
    expect(change?.line).toBe('named 4 tracks from {target} · {biosample}')
  })

  it('names only the ticked tracks when some are ticked', () => {
    const { store } = setUp()
    const [, h1] = encode(store)
    store.tick([h1.id])
    const change = nameTracks(store, '{target} · {biosample}')
    expect(labels(store)).toEqual(['ENCFF979PWH', 'CTCF · HepG2', 'ENCFF001KBR', 'ENCFF002HGH'])
    expect(change?.line).toBe('named 1 track from {target} · {biosample}')
  })

  it('leaves the name of a track the template would leave nameless, and does not count it', () => {
    const { store } = setUp()
    encode(store)
    add(store, 'genes', undefined, { kind: 'gtf', file: 'genes.gtf.gz' })
    const change = nameTracks(store, '{target}')
    expect(labels(store)).toEqual(['CTCF', 'CTCF', 'H3K27me3', 'H3K27me3', 'genes'])
    expect(change?.line).toBe('named 4 tracks from {target}')
  })

  it('puts every name back on undo', () => {
    const { store } = setUp()
    encode(store)
    const before = labels(store)
    nameTracks(store, '{target} · {biosample}')?.undo()
    expect(labels(store)).toEqual(before)
  })

  it('does nothing when no name would change', () => {
    const { store } = setUp()
    encode(store)
    expect(nameTracks(store, '{name}')).toBeNull()
    expect(nameTracks(store, '{stage}')).toBeNull()
  })
})

describe('a map’s {file}', () => {
  it('is its file’s name without a map’s suffix, compressed or not', () => {
    expect(mapFileStem('https://example.org/maps/wt.mcool')).toBe('wt')
    expect(mapFileStem('https://example.org/maps/wt.mcool::/resolutions/5000')).toBe('wt')
    expect(mapFileStem('rep1.pairs.gz')).toBe('rep1')
    expect(mapFileStem('GSE63525_GM12878.hic')).toBe('GSE63525_GM12878')
    expect(mapFileStem('cells.mmetacool')).toBe('cells')
  })

  // As a track's: `cleanLabel` takes only a track's own suffixes.
  it('keeps a dot that is not a map’s suffix', () => {
    expect(mapFileStem('sample.v2.mcool')).toBe('sample.v2')
    expect(mapFileStem('HiC_r1.0')).toBe('HiC_r1.0')
    expect(mapFileStem('.mcool')).toBe('.mcool')
  })
})

describe('the maps', () => {
  it('are sorted by an attribute through the deck, those without it after, and put back on undo', () => {
    const { store, settings } = setUp()
    const deck = timeCourse(settings)
    const change = sortMaps(store, settings, 'stage')
    // Read by file: the deck shows 10m at 5 kb and 5m at 1 kb, and their stages
    // were written at other rungs.
    expect(deck.uris).toEqual([M0, M5, M10, ASYNC])
    expect(change?.line).toBe('sorted 3 maps by stage')
    change?.undo()
    expect(deck.uris).toEqual([M10, ASYNC, M0, M5])
  })

  it('are not sorted without maps that can be moved, or with fewer than two holding the attribute', () => {
    const { store, settings } = setUp()
    expect(sortMaps(store, settings, 'stage')).toBeNull()
    const deck = timeCourse(settings)
    settings.bindMaps({ list: () => deck.list(), rename: () => {} })
    expect(sortMaps(store, settings, 'stage')).toBeNull()
    settings.bindMaps(deck)
    expect(sortMaps(store, settings, 'replicate')).toBeNull()
    settings.describeMaps(new Map([[M0, { stage: '0m', replicate: '1' }]]))
    expect(sortMaps(store, settings, 'replicate')).toBeNull()
  })

  // §8.24: `{file}` is the file's name without its suffix, a map's as a track's.
  it('are given names from a template, {file} being their file’s name without its suffix', () => {
    const { settings } = setUp()
    expect(mapNamesFromTemplate(settings, '{stage}')).toEqual([])
    timeCourse(settings)
    expect(mapNamesFromTemplate(settings, '{stage} · {file}')).toEqual([
      { uri: M10, from: '4DNFI10M.mcool', to: '10m · 4DNFI10M' },
      { uri: ASYNC, from: '4DNFIASYN.mcool', to: '4DNFIASYN' },
      { uri: M0, from: 'G1 release', to: '0m · 4DNFI00M' },
      { uri: M5, from: '4DNFI05M.mcool', to: '5m · 4DNFI05M' },
    ])
  })

  it('are named through the deck, and a name that was the file’s goes back to no name on undo', () => {
    const { settings } = setUp()
    const deck = timeCourse(settings)
    const change = nameMaps(settings, 'stage {stage}')
    expect(change?.line).toBe('named 3 maps from stage {stage}')
    expect(deck.labels).toEqual(['stage 10m', '4DNFIASYN.mcool', 'stage 0m', 'stage 5m'])
    expect(deck.renamed).toEqual([
      [M10, 'stage 10m'],
      [M0, 'stage 0m'],
      [M5, 'stage 5m'],
    ])
    change?.undo()
    // The reader's own name comes back; a map that was called what its file is
    // follows its file again rather than holding a copy of its name.
    expect(deck.renamed.slice(3)).toEqual([
      [M10, null],
      [M0, 'G1 release'],
      [M5, null],
    ])
    expect(deck.labels).toEqual(['4DNFI10M.mcool', '4DNFIASYN.mcool', 'G1 release', '4DNFI05M.mcool'])
  })

  it('are not named without the maps, or when no name would change', () => {
    const { settings } = setUp()
    expect(nameMaps(settings, '{stage}')).toBeNull()
    timeCourse(settings)
    expect(nameMaps(settings, '{name}')).toBeNull()
    expect(nameMaps(settings, '{replicate}')).toBeNull()
  })
})

describe('renaming an attribute everywhere', () => {
  it('renames it on every track and map holding it and in the reader’s choices, and undo puts all back', () => {
    const { store, settings } = setUp()
    const one = add(store, 'one', { cell: 'K562', target: 'CTCF' })
    const two = add(store, 'two', { cell: 'HepG2' })
    const three = add(store, 'three', { target: 'H3K27me3' })
    const deck = new Deck([
      { uri: M0, label: 'G1 release' },
      { uri: ASYNC, label: fileLabel(ASYNC) },
    ])
    settings.bindMaps(deck)
    settings.describeMaps(
      new Map<string, Attributes>([
        [M0, { cell: 'K562' }],
        [ASYNC, { stage: 'G1' }],
      ]),
    )
    settings.setDrawn(['cell', 'target'])
    settings.setColour('cell', 'K562', '#d55e00')
    const look = settings.look

    const change = renameEverywhere(store, settings, 'cell', ' biosample ')
    expect(change?.line).toBe('renamed cell to biosample')
    expect(attributesOf(store, one)).toEqual({ target: 'CTCF', biosample: 'K562' })
    expect(attributesOf(store, two)).toEqual({ biosample: 'HepG2' })
    expect(attributesOf(store, three)).toEqual({ target: 'H3K27me3' })
    expect(settings.mapAttributesOf(M0)).toEqual({ biosample: 'K562' })
    expect(settings.mapAttributesOf(ASYNC)).toEqual({ stage: 'G1' })
    expect(settings.drawnFor(store.entries.map((entry) => entry.attributes))).toEqual(['biosample', 'target'])
    expect(settings.pinnedOf('biosample')).toEqual({ K562: '#d55e00' })

    change?.undo()
    expect(attributesOf(store, one)).toEqual({ cell: 'K562', target: 'CTCF' })
    expect(attributesOf(store, two)).toEqual({ cell: 'HepG2' })
    expect(attributesOf(store, three)).toEqual({ target: 'H3K27me3' })
    expect(settings.mapAttributesOf(M0)).toEqual({ cell: 'K562' })
    expect(settings.mapAttributesOf(ASYNC)).toEqual({ stage: 'G1' })
    expect(settings.look).toEqual(look)
  })

  it('joins two columns into one when renamed into a name already held', () => {
    const { store, settings } = setUp()
    add(store, 'one', { cell: 'K562' })
    add(store, 'two', { biosample: 'HepG2' })
    const three = add(store, 'three', { cell: 'GM12878', biosample: 'GM12878' })
    renameEverywhere(store, settings, 'cell', 'Biosample')
    const holders = store.entries.map((entry) => entry.attributes)
    expect(attributeNames(holders)).toHaveLength(1)
    expect(valuesOf(holders, 'biosample').map(({ value }) => value)).toEqual(['GM12878', 'HepG2', 'K562'])
    expect(attributesOf(store, three)).toEqual({ biosample: 'GM12878' })
  })

  it('does nothing for an empty name, or for the name it has', () => {
    const { store, settings } = setUp()
    add(store, 'one', { cell: 'K562' })
    expect(renameEverywhere(store, settings, 'cell', '   ')).toBeNull()
    expect(renameEverywhere(store, settings, 'cell', 'cell')).toBeNull()
  })

  // The choices are kept under the name the rows hold: an uncut name in the
  // choices would be a drawn attribute no track holds.
  it('renames to the name as a row keeps it, on one line and cut to its length', () => {
    const { store, settings } = setUp()
    const one = add(store, 'one', { cell: 'K562' })
    add(store, 'two', { cell: 'HepG2' })
    settings.setDrawn(['cell'])
    const long = `the  cell line ${'x'.repeat(80)}`
    const change = renameEverywhere(store, settings, 'cell', long)
    const kept = `the cell line ${'x'.repeat(80)}`.slice(0, ATTRIBUTE_NAME_MAX)
    expect(change?.line).toBe(`renamed cell to ${kept}`)
    expect(attributesOf(store, one)).toEqual({ [kept]: 'K562' })
    expect(settings.drawnFor(store.entries.map((entry) => entry.attributes))).toEqual([kept])
  })

  // Undo takes back what the rename did, and only that.
  it('leaves an attribute drawn since as it is when the rename is undone', () => {
    const { store, settings } = setUp()
    add(store, 'one', { cell: 'K562', target: 'CTCF', stage: '5m' })
    add(store, 'two', { cell: 'HepG2', target: 'H3K27me3', stage: '10m' })
    settings.setDrawn(['cell', 'target'])
    const change = renameEverywhere(store, settings, 'cell', 'biosample')
    settings.setDrawn(['biosample', 'target', 'stage'])
    change?.undo()
    expect(settings.look.drawn).toEqual(['cell', 'target', 'stage'])
  })
})

describe('removing an attribute everywhere', () => {
  it('takes it off every track and map and out of the reader’s choices, and undo puts all back', () => {
    const { store, settings } = setUp()
    const one = add(store, 'one', { biosample: 'K562', lab: 'Snyder' })
    const two = add(store, 'two', { lab: 'Myers' })
    const three = add(store, 'three', { biosample: 'HepG2' })
    settings.bindMaps(
      new Deck([
        { uri: M0, label: 'G1 release' },
        { uri: ASYNC, label: fileLabel(ASYNC) },
      ]),
    )
    settings.describeMaps(
      new Map<string, Attributes>([
        [M0, { lab: 'Dekker', stage: '0m' }],
        [ASYNC, { stage: 'G1' }],
      ]),
    )
    settings.setDrawn(['lab', 'biosample'])
    settings.colourBy('lab', new Map([['Snyder', '#009e73']]))
    const look = settings.look

    const change = removeEverywhere(store, settings, 'Lab')
    expect(change?.line).toBe('removed Lab from 3 tracks and maps')
    expect(attributesOf(store, one)).toEqual({ biosample: 'K562' })
    // A track left holding none holds no field at all.
    expect(store.byId(two.id)).not.toHaveProperty('attributes')
    expect(attributesOf(store, three)).toEqual({ biosample: 'HepG2' })
    expect(settings.mapAttributesOf(M0)).toEqual({ stage: '0m' })
    expect(settings.mapAttributesOf(ASYNC)).toEqual({ stage: 'G1' })
    expect(settings.look).toEqual({ drawn: ['biosample'] })

    change?.undo()
    expect(attributesOf(store, one)).toEqual({ biosample: 'K562', lab: 'Snyder' })
    expect(attributesOf(store, two)).toEqual({ lab: 'Myers' })
    expect(settings.mapAttributesOf(M0)).toEqual({ lab: 'Dekker', stage: '0m' })
    expect(settings.look).toEqual(look)
  })

  it('counts one track in the singular', () => {
    const { store, settings } = setUp()
    add(store, 'one', { lab: 'Snyder' })
    expect(removeEverywhere(store, settings, 'lab')?.line).toBe('removed lab from 1 track or map')
  })

  it('does nothing for an attribute nobody holds', () => {
    const { store, settings } = setUp()
    add(store, 'one', { biosample: 'K562' })
    expect(removeEverywhere(store, settings, 'lab')).toBeNull()
  })
})

describe('a batch of attributes written at once', () => {
  it('is one change for tracks and maps, whose undo puts back the rows, the maps and the look', () => {
    const { store, settings } = setUp()
    const one = add(store, 'one', { biosample: 'K562' })
    const two = add(store, 'two')
    settings.bindMaps(
      new Deck([
        { uri: M0, label: 'G1 release' },
        { uri: ASYNC, label: fileLabel(ASYNC) },
      ]),
    )
    settings.describeMaps(new Map([[M0, { stage: '0m' }]]))
    settings.setDrawn(['biosample'])
    const heard = { store: 0 }
    store.subscribe(() => {
      heard.store += 1
    })

    const change = describeAll(
      store,
      settings,
      new Map<string, Attributes>([
        [one.id, { biosample: 'K562', target: 'CTCF' }],
        [two.id, { target: 'CTCF' }],
      ]),
      new Map([[ASYNC, { stage: 'G1' }]]),
      'described 2 tracks and 1 map from samples.txt',
      // A sheet's #colors are pinned after its values, as the table does, in the same change.
      () => settings.setColour('target', 'CTCF', '#009e73'),
    )
    expect(settings.pinnedOf('target')).toEqual({ CTCF: '#009e73' })
    expect(change?.line).toBe('described 2 tracks and 1 map from samples.txt')
    expect(heard.store).toBe(1)
    expect(attributesOf(store, one)).toEqual({ biosample: 'K562', target: 'CTCF' })
    expect(attributesOf(store, two)).toEqual({ target: 'CTCF' })
    expect(settings.mapAttributesOf(ASYNC)).toEqual({ stage: 'G1' })
    expect(settings.mapAttributesOf(M0)).toEqual({ stage: '0m' })

    change?.undo()
    expect(attributesOf(store, one)).toEqual({ biosample: 'K562' })
    expect(store.byId(two.id)).not.toHaveProperty('attributes')
    expect(settings.mapAttributesOf(ASYNC)).toBeUndefined()
    expect(settings.mapAttributesOf(M0)).toEqual({ stage: '0m' })
    expect(settings.look).toEqual({ drawn: ['biosample'] })
  })

  it('is nothing for an empty batch', () => {
    const { store, settings } = setUp()
    expect(describeAll(store, settings, new Map(), new Map(), 'nothing')).toBeNull()
  })
})
