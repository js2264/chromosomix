/**
 * What is done with an attribute (§8.24): sort, colour, group, tick, show and
 * name the tracks by it, and sort and name the maps.
 *
 * Every verb is a **write** to what a track or a map already holds — its place
 * in the list, its colour, its group, whether it is drawn, its name — and
 * nothing stays bound to the attribute afterwards: a track coloured by
 * biosample is recoloured by hand like any other, and a track added later is
 * not coloured until asked. So there is no state here to go stale, and a
 * workspace opened by a build that knows nothing of attributes draws the same
 * picture.
 *
 * And every verb that changes the picture answers with the line the Attributes
 * card keeps after it and the *undo* that puts back exactly what it replaced:
 * a track's settings have no history of their own (§5.5 keeps the view's), and
 * a colouring is twelve choices thrown away at once.
 *
 * One thing is kept: which way the tracks were last sorted by a name in the
 * strip, and the order they had before, for the press that turns the sort
 * round and the one after that puts them back ({@link cycleSort}). It is held
 * to the order it left, not trusted: a track moved since, by hand or by
 * another verb, and there is no sort to turn round.
 */

import { fileBaseLabel, fileLabel } from '../ui/labels'
import {
  attributeKey,
  attributeOf,
  cleanAttributeName,
  renameAttribute,
  renderTemplate,
  valueColours,
  valuesOf,
  withAttribute,
  type Attributes,
} from './attributes'
import type { AttributeChange, AttributeSettings } from './attributeSettings'
import { cleanLabel } from './names'
import { ANNOTATION_PALETTE, type AnnotationStore } from './store'
import { hasTrackControls, type AnnotationEntry } from './types'

/** "1 track", "12 tracks". */
export function tracksWord(count: number, one = 'track', many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

/** The rows that hold `name`, in the store's order. */
export function holdersOf(store: AnnotationStore, name: string): AnnotationEntry[] {
  return store.entries.filter((entry) => attributeOf(entry.attributes, name) !== undefined)
}

/**
 * The colour each of `name`'s values shows on the tracks, when the tracks say
 * so: every track of a value in one colour, no two values sharing one, and a
 * value held by more than one track — so a colouring by hand, by a store or by
 * an earlier session reads as one by `name`, and the tracks' palette colours,
 * one each, do not read as one by an identifier. `null` otherwise.
 */
export function trackColoursOf(store: AnnotationStore, name: string): Map<string, string> | null {
  const colours = new Map<string, string>()
  const holding = holdersOf(store, name)
  for (const entry of holding) {
    const value = attributeOf(entry.attributes, name)
    const colour = entry.style.colour?.toLowerCase()
    if (value === undefined || colour === undefined || colour === '') return null
    const was = colours.get(value)
    if (was === undefined) colours.set(value, colour)
    else if (was !== colour) return null
  }
  if (colours.size < 2 || holding.length === colours.size) return null
  return new Set(colours.values()).size === colours.size ? colours : null
}

/** Whether the tracks are coloured by `name`: by its menu, or as their colours read. */
export function colouredBy(store: AnnotationStore, settings: AttributeSettings, name: string): boolean {
  return settings.colouredBy === attributeKey(name) || trackColoursOf(store, name) !== null
}

/**
 * Give one of `name`'s values a colour, as the card's picker does; where the
 * tracks are coloured by `name`, the value's tracks take it too, so the strip
 * and the tracks go on agreeing.
 */
export function recolourValue(
  store: AnnotationStore,
  settings: AttributeSettings,
  name: string,
  value: string,
  colour: string,
): AttributeChange {
  const look = settings.look
  const ids = colouredBy(store, settings, name) ? idsOfValue(store, name, value) : []
  const was = new Map(ids.map((id) => [id, store.byId(id)?.style.colour]))
  settings.setColour(name, value, colour)
  if (ids.length > 0) store.restyleEach(ids, { colour: colour.toLowerCase() })
  const after = settings.look
  return {
    line: ids.length === 0 ? `${name}: ${value} in a new colour` : `${tracksWord(ids.length)} of ${value} in a new colour`,
    undo: () => {
      store.restyleEach([...was.keys()], (style, id) => ({ colour: was.get(id) ?? style.colour }))
      settings.takeBack(look, after)
    },
  }
}

/** The legend's order of `name`'s values over every row and map, as a rank per value. */
function ranks(store: AnnotationStore, settings: AttributeSettings | null, name: string): Map<string, number> {
  const holders = [
    ...store.entries.map((entry) => entry.attributes),
    ...Object.values(settings?.mapAttributes() ?? {}),
  ]
  return new Map(valuesOf(holders, name).map(({ value }, at) => [value, at]))
}

/** Which way the tracks are sorted by an attribute: the legend's order, or its reverse. */
export type SortDirection = 'up' | 'down'

/**
 * A run of sorts by the strip's names (§8.24): the attribute and the way it
 * was last sorted, the order the tracks had before the run began, and the
 * order the sort left them in — by which the run is known to still hold.
 */
interface SortRun {
  name: string
  direction: SortDirection
  before: string[]
  after: string[]
}

/** Each store's run, while there is one. */
const runs = new WeakMap<AnnotationStore, SortRun>()

function orderOf(store: AnnotationStore): string[] {
  return store.entries.map((entry) => entry.id)
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, at) => id === b[at])
}

/** The store's run, where nothing has moved a track since its last sort. */
function liveRun(store: AnnotationStore): SortRun | null {
  const run = runs.get(store)
  return run !== undefined && sameOrder(run.after, orderOf(store)) ? run : null
}

/**
 * The attribute the tracks stand sorted by, and which way — while they stand
 * as that sort left them; `null` once a track has moved since, or when they
 * were never sorted. What the strip marks its name with on screen.
 */
export function sortedBy(store: AnnotationStore): { name: string; direction: SortDirection } | null {
  const run = liveRun(store)
  return run === null ? null : { name: run.name, direction: run.direction }
}

/** Put back a store's run as it was, or none. */
function restoreRun(store: AnnotationStore, run: SortRun | undefined): void {
  if (run === undefined) runs.delete(store)
  else runs.set(store, run)
}

/**
 * Sort the tracks by `name`, in the legend's order or, `down`, its reverse:
 * the tracks holding it are put in that order in the places they hold between
 * them, and every other row stays where it is — a gene track above twelve
 * signals stays above them. Ties keep the order they had.
 *
 * Begins a run of sorts, or carries one on ({@link cycleSort}): the order the
 * run puts back is the one the tracks had before the first sort of it, by
 * whichever name.
 */
export function sortTracks(
  store: AnnotationStore,
  settings: AttributeSettings,
  name: string,
  direction: SortDirection = 'up',
): AttributeChange | null {
  const rank = ranks(store, settings, name)
  const holding = holdersOf(store, name)
  if (holding.length < 2) return null
  const before = orderOf(store)
  const was = runs.get(store)
  const begun = liveRun(store)?.before ?? before
  const sign = direction === 'up' ? 1 : -1
  const sorted = [...holding].sort(
    (a, b) =>
      sign *
      ((rank.get(attributeOf(a.attributes, name) ?? '') ?? 0) - (rank.get(attributeOf(b.attributes, name) ?? '') ?? 0)),
  )
  store.reorder(sorted.map((entry) => entry.id))
  runs.set(store, { name, direction, before: begun, after: orderOf(store) })
  return {
    line: `sorted ${tracksWord(holding.length)} by ${name}${direction === 'up' ? '' : ', descending'}`,
    undo: () => {
      store.reorder(before)
      restoreRun(store, was)
    },
  }
}

/**
 * What a press on an attribute's name in the strip does (§8.24): sort the
 * tracks by it; pressed again, sort them the other way; a third time, put
 * them back in the order they had before the first sort. A press on another
 * name, or on one whose sort a moved track has undone, starts again from its
 * first sort.
 */
export function cycleSort(store: AnnotationStore, settings: AttributeSettings, name: string): AttributeChange | null {
  const run = liveRun(store)
  const same = run !== null && attributeKey(run.name) === attributeKey(name)
  if (!same || run === null) return sortTracks(store, settings, name, 'up')
  if (run.direction === 'up') return sortTracks(store, settings, name, 'down')
  // The third press: back as they were before the run.
  const before = orderOf(store)
  runs.delete(store)
  store.reorder(run.before)
  if (sameOrder(before, orderOf(store))) {
    // Already in that order — every track held one value — so the run ends
    // and nothing else changes: there is no line to keep, nor anything to undo.
    return null
  }
  return {
    line: `put ${tracksWord(holdersOf(store, name).length)} back in their order`,
    undo: () => {
      store.reorder(before)
      runs.set(store, run)
    },
  }
}

/**
 * Colour the tracks by `name`: each track holding it takes its value's colour,
 * from the tracks' own palette (§8.1), and those colours are pinned on the
 * values — so the strip, the legend and the tracks agree from then on.
 */
export function colourTracks(
  store: AnnotationStore,
  settings: AttributeSettings,
  name: string,
): AttributeChange | null {
  const holding = holdersOf(store, name)
  if (holding.length === 0) return null
  const values = [...ranks(store, settings, name).keys()]
  // The colours the tracks already show by it, kept: colouring by what they
  // are coloured by changes nothing on screen.
  const follow = trackColoursOf(store, name)
  const colours = valueColours(
    values,
    follow === null ? settings.pinnedOf(name) : { ...settings.pinnedOf(name), ...Object.fromEntries(follow) },
    ANNOTATION_PALETTE,
  )
  const look = settings.look
  const was = new Map(holding.map((entry) => [entry.id, entry.style.colour]))
  settings.colourBy(name, colours)
  store.restyleEach(
    holding.map((entry) => entry.id),
    (style, id) => {
      const value = attributeOf(store.byId(id)?.attributes, name)
      return { colour: (value === undefined ? undefined : colours.get(value)) ?? style.colour }
    },
  )
  const after = settings.look
  return {
    line: `coloured ${tracksWord(holding.length)} by ${name}`,
    undo: () => {
      store.restyleEach([...was.keys()], (style, id) => ({ colour: was.get(id) ?? style.colour }))
      settings.takeBack(look, after)
    },
  }
}

/**
 * Group the tracks by `name`: an autoscale group (§8.1) per value, named by the
 * value, and the tracks sorted so each group is one run of lanes — a group's
 * bar joins lanes that are next to each other or it says nothing.
 *
 * The groups are gathered where the first of their tracks stood; a track that
 * holds no value and sat among them (an input, a gene track) follows them, in
 * the order it had, rather than splitting a group in two.
 */
export function groupTracks(store: AnnotationStore, settings: AttributeSettings, name: string): AttributeChange | null {
  const holding = holdersOf(store, name).filter((entry) => hasTrackControls(entry.kind))
  if (holding.length === 0) return null
  const was = new Map(holding.map((entry) => [entry.id, entry.style.group]))
  const order = store.entries.map((entry) => entry.id)
  store.restyleEach(
    holding.map((entry) => entry.id),
    (style, id) => ({ group: attributeOf(store.byId(id)?.attributes, name) ?? style.group }),
  )
  const rank = ranks(store, settings, name)
  const grouped = [...holding]
    .sort(
      (a, b) =>
        (rank.get(attributeOf(a.attributes, name) ?? '') ?? 0) -
        (rank.get(attributeOf(b.attributes, name) ?? '') ?? 0),
    )
    .map((entry) => entry.id)
  const joined = new Set(grouped)
  const first = order.findIndex((id) => joined.has(id))
  const last = order.length - 1 - [...order].reverse().findIndex((id) => joined.has(id))
  store.reorder([
    ...order.slice(0, first),
    ...grouped,
    ...order.slice(first, last + 1).filter((id) => !joined.has(id)),
    ...order.slice(last + 1),
  ])
  return {
    line: `grouped ${tracksWord(holding.length)} by ${name}`,
    undo: () => {
      store.restyleEach([...was.keys()], (style, id) => ({ group: was.get(id) ?? style.group }))
      store.reorder(order)
    },
  }
}

/** The ids of the rows whose `name` is `value`. */
export function idsOfValue(store: AnnotationStore, name: string, value: string): string[] {
  return store.entries.filter((entry) => attributeOf(entry.attributes, name) === value).map((entry) => entry.id)
}

/**
 * Tick the tracks of one value on the Tracks card (§8.1), instead of what is
 * ticked or, with `add`, as well — so the batch box sets them together.
 */
export function tickValue(store: AnnotationStore, name: string, value: string, add = false): number {
  const ids = idsOfValue(store, name, value)
  store.tick(ids, add)
  return ids.length
}

/** Whether every track of one value is drawn. */
export function valueShown(store: AnnotationStore, name: string, value: string): boolean {
  return store.entries.every((entry) => attributeOf(entry.attributes, name) !== value || entry.visible)
}

/** Draw the tracks of one value, or hide them: the switch beside each value. */
export function showValue(store: AnnotationStore, name: string, value: string, visible: boolean): void {
  store.patchEach(idsOfValue(store, name, value), () => ({ visible }))
}

/** What `{file}` is for a track: its file's name without its suffix, the name it was first given. */
function fileOf(entry: AnnotationEntry): string {
  return cleanLabel(entry.source.name)
}

/** The names a template gives these tracks, in order; a track it would leave nameless keeps its own. */
export function namesFromTemplate(
  entries: readonly AnnotationEntry[],
  template: string,
): Array<{ id: string; from: string; to: string }> {
  return entries.map((entry) => {
    const made = renderTemplate(template, entry.attributes, { name: entry.label, file: fileOf(entry) })
    return { id: entry.id, from: entry.label, to: made === '' ? entry.label : made }
  })
}

/** Name the tracks from a template (§8.24), the ticked ones if any are ticked and every one otherwise. */
export function nameTracks(store: AnnotationStore, template: string): AttributeChange | null {
  const ticked = store.entries.filter((entry) => store.ticked.has(entry.id))
  const targets = ticked.length > 0 ? ticked : [...store.entries]
  const names = namesFromTemplate(targets, template).filter((each) => each.to !== each.from)
  if (names.length === 0) return null
  const to = new Map(names.map((each) => [each.id, each.to]))
  const from = new Map(names.map((each) => [each.id, each.from]))
  store.patchEach([...to.keys()], (entry) => ({ label: to.get(entry.id) ?? entry.label }))
  return {
    line: `named ${tracksWord(names.length)} from ${template}`,
    undo: () => store.patchEach([...from.keys()], (entry) => ({ label: from.get(entry.id) ?? entry.label })),
  }
}

/** Sort the maps by `name` (§16.9), those without it after, in the order they had. */
export function sortMaps(store: AnnotationStore, settings: AttributeSettings, name: string): AttributeChange | null {
  const host = settings.maps
  if (host === null || host.reorder === undefined) return null
  const reorder = host.reorder.bind(host)
  const maps = host.list()
  const rank = ranks(store, settings, name)
  const rankOf = (uri: string): number => {
    const value = attributeOf(settings.mapAttributesOf(uri), name)
    return value === undefined ? Number.POSITIVE_INFINITY : (rank.get(value) ?? Number.POSITIVE_INFINITY)
  }
  const holding = maps.filter((map) => rankOf(map.uri) !== Number.POSITIVE_INFINITY)
  if (holding.length < 2) return null
  const before = maps.map((map) => map.uri)
  const sorted = [...maps].sort((a, b) => {
    const x = rankOf(a.uri)
    const y = rankOf(b.uri)
    return x === y ? 0 : x < y ? -1 : 1
  })
  reorder(sorted.map((map) => map.uri))
  return { line: `sorted ${tracksWord(holding.length, 'map')} by ${name}`, undo: () => reorder(before) }
}

/** The suffixes of the files a map is read from (§3), each perhaps compressed. */
const MAP_SUFFIX = /\.(mcool|cool|scool|hic|metacool|mmetacool|pairs)(\.(gz|bgz))?$/i

/**
 * A map's `{file}`: its file's name without its suffix, as a track's is —
 * `wt.mcool` is `wt`, `rep1.pairs.gz` is `rep1`. Only a map's own suffixes go,
 * as `cleanLabel` takes only a track's: `sample.v2.mcool` is `sample.v2`.
 */
export function mapFileStem(uri: string): string {
  const base = fileBaseLabel(uri)
  const stem = base.replace(MAP_SUFFIX, '')
  return stem === '' ? base : stem
}

/** The names a template gives the session's maps. */
export function mapNamesFromTemplate(
  settings: AttributeSettings,
  template: string,
): Array<{ uri: string; from: string; to: string }> {
  return (settings.maps?.list() ?? []).map((map) => {
    const made = renderTemplate(template, settings.mapAttributesOf(map.uri), {
      name: map.label,
      file: mapFileStem(map.uri),
    })
    return { uri: map.uri, from: map.label, to: made === '' ? map.label : made }
  })
}

/** Name the maps from a template, as the Contact maps card names one (§16.10). */
export function nameMaps(settings: AttributeSettings, template: string): AttributeChange | null {
  const host = settings.maps
  if (host === null) return null
  const names = mapNamesFromTemplate(settings, template).filter((each) => each.to !== each.from)
  if (names.length === 0) return null
  for (const each of names) host.rename(each.uri, each.to)
  return {
    line: `named ${tracksWord(names.length, 'map')} from ${template}`,
    undo: () => {
      // A name that was the file's own goes back to being no name at all, so
      // the map follows its file again rather than holding a copy of it.
      for (const each of names) host.rename(each.uri, each.from === fileLabel(each.uri) ? null : each.from)
    },
  }
}

/**
 * Everyone's attributes before a change to them: call what this returns once
 * the change is made, for the *undo* that puts them back.
 *
 * The maps' record is put back whole — a map closed since keeps what it held —
 * and the reader's choices only where the change touched them.
 */
function attributesBefore(store: AnnotationStore, settings: AttributeSettings): () => () => void {
  const rows = new Map(store.entries.map((entry) => [entry.id, entry.attributes]))
  const maps = settings.mapAttributes()
  const look = settings.look
  return () => {
    const after = settings.look
    return () => {
      store.describe(rows)
      const changes = new Map<string, Attributes | undefined>()
      for (const path of Object.keys(settings.mapAttributes())) changes.set(path, undefined)
      for (const [path, attributes] of Object.entries(maps)) changes.set(path, attributes)
      settings.describeMaps(changes)
      settings.takeBack(look, after)
    }
  }
}

/** Rename an attribute everywhere it is held, and in the reader's choices. */
export function renameEverywhere(
  store: AnnotationStore,
  settings: AttributeSettings,
  name: string,
  to: string,
): AttributeChange | null {
  // The name as the rows will keep it: cut to its length, on one line, so the
  // choices are kept under the name the rows hold.
  const target = cleanAttributeName(to)
  if (target === '' || target === name) return null
  const before = attributesBefore(store, settings)
  const rows = new Map<string, Attributes | undefined>()
  for (const entry of holdersOf(store, name)) rows.set(entry.id, renameAttribute(entry.attributes, name, target))
  store.describe(rows)
  const maps = new Map<string, Attributes | undefined>()
  for (const [path, attributes] of Object.entries(settings.mapAttributes())) {
    if (attributeOf(attributes, name) !== undefined) maps.set(path, renameAttribute(attributes, name, target))
  }
  if (maps.size > 0) settings.describeMaps(maps)
  settings.renameIn(name, target)
  return { line: `renamed ${name} to ${target}`, undo: before() }
}

/** Take an attribute off every track and map that holds it. */
export function removeEverywhere(
  store: AnnotationStore,
  settings: AttributeSettings,
  name: string,
): AttributeChange | null {
  const before = attributesBefore(store, settings)
  const rows = new Map<string, Attributes | undefined>()
  for (const entry of holdersOf(store, name)) rows.set(entry.id, withAttribute(entry.attributes, name, ''))
  const maps = new Map<string, Attributes | undefined>()
  for (const [path, attributes] of Object.entries(settings.mapAttributes())) {
    if (attributeOf(attributes, name) !== undefined) maps.set(path, withAttribute(attributes, name, ''))
  }
  if (rows.size === 0 && maps.size === 0) return null
  store.describe(rows)
  if (maps.size > 0) settings.describeMaps(maps)
  settings.forget(name)
  return {
    line: `removed ${name} from ${tracksWord(rows.size + maps.size, 'track or map', 'tracks and maps')}`,
    undo: before(),
  }
}

/**
 * Write a batch of track and map attributes as one change with one *undo* —
 * a sample sheet, a split of the names, a block pasted into the table.
 *
 * `also` is the rest of the same change, done after the values are written —
 * a sheet's `#colors`, pinned on the values it gave — and taken back with them.
 */
export function describeAll(
  store: AnnotationStore,
  settings: AttributeSettings,
  tracks: ReadonlyMap<string, Attributes | undefined>,
  maps: ReadonlyMap<string, Attributes | undefined>,
  line: string,
  also?: () => void,
): AttributeChange | null {
  if (tracks.size === 0 && maps.size === 0) return null
  const before = attributesBefore(store, settings)
  if (tracks.size > 0) store.describe(tracks)
  if (maps.size > 0) settings.describeMaps(maps)
  also?.()
  return { line, undo: before() }
}

/** Whether `name` is held by any track or map. */
export function isHeld(store: AnnotationStore, settings: AttributeSettings, name: string): boolean {
  const key = attributeKey(name)
  return (
    store.entries.some((entry) => Object.keys(entry.attributes ?? {}).some((own) => attributeKey(own) === key)) ||
    Object.values(settings.mapAttributes()).some((attributes) =>
      Object.keys(attributes).some((own) => attributeKey(own) === key),
    )
  )
}
