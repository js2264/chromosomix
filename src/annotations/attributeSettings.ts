/**
 * What the reader chose about attributes for one file's session (§8.24), and
 * the maps' attributes beside them.
 *
 * A track's attributes are on its row (`StoredEntry.attributes`); everything
 * else is here: which attributes are drawn and in what order, the colours the
 * reader pinned on values, which attribute the tracks were last coloured by,
 * and what each map of the session is — maps have no row of their own, so their
 * attributes are a record keyed by file, kept as their names are (§16.10).
 *
 * One instance per file key, handed out by {@link attributeSettingsFor} rather
 * than passed down: every surface that shows attributes — the strip, both
 * Attributes cards, the Tracks and Contact maps cards' pills, the table — holds
 * the store, and the store knows its key. Read from storage on every question
 * rather than cached, so a workspace applied over the session is what the next
 * frame draws without anyone having to tell this object.
 */

import { recall, remember } from '../state/UiMemory'
import { splitUri } from '../ui/labels'
import {
  attributeKey,
  attributeNames,
  cleanAttributes,
  defaultDrawn,
  put,
  SOFT_PALETTE,
  valueColours,
  type Attributes,
} from './attributes'
import { ANNOTATION_PALETTE } from './store'

/** Where the reader's choices are kept, per file; saved as a workspace tab's `attributes`. */
export const ATTRIBUTES_SCOPE = 'browser:attributes'

/** Where the maps' attributes are kept, per session; saved as a workspace tab's `mapAttributes`. */
export const MAP_ATTRIBUTES_SCOPE = 'map:attributes'

/** The reader's choices, as kept. Every field absent until a choice is made. */
export interface AttributeLook {
  /** The attributes drawn beside the names, in order, once the reader has chosen. */
  drawn?: string[]
  /** Pinned colours: attribute key → value → `#rrggbb`. */
  colours?: Record<string, Record<string, string>>
  /** The key of the attribute the tracks were last coloured by. */
  colouredBy?: string
}

const COLOUR = /^#[0-9a-f]{6}$/i

/** A look read field by field: a workspace is a file a stranger can edit. */
export function readAttributeLook(raw: unknown): AttributeLook {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const row = raw as Record<string, unknown>
  const out: AttributeLook = {}
  if (Array.isArray(row['drawn'])) {
    const seen = new Set<string>()
    out.drawn = (row['drawn'] as unknown[])
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
      .filter((name) => {
        const key = attributeKey(name)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
  }
  const colours = row['colours']
  if (typeof colours === 'object' && colours !== null && !Array.isArray(colours)) {
    const kept: Record<string, Record<string, string>> = {}
    for (const [name, values] of Object.entries(colours as Record<string, unknown>)) {
      if (typeof values !== 'object' || values === null || Array.isArray(values)) continue
      const own: Record<string, string> = {}
      for (const [value, colour] of Object.entries(values as Record<string, unknown>)) {
        if (typeof colour === 'string' && COLOUR.test(colour)) put(own, value, colour.toLowerCase())
      }
      if (Object.keys(own).length > 0) put(kept, attributeKey(name), own)
    }
    if (Object.keys(kept).length > 0) out.colours = kept
  }
  if (typeof row['colouredBy'] === 'string' && row['colouredBy'] !== '') {
    out.colouredBy = attributeKey(row['colouredBy'])
  }
  return out
}

/**
 * `current` with what a change did to a look taken back: the change took it
 * from `before` to `after`.
 *
 * Field by field, and only where the change touched it: each attribute's
 * colours that differ go back to what they were, the colouring by an attribute
 * if it was changed, and in the list of what is drawn, the names the change put
 * in come out and the names it took out go back where they stood. A name drawn
 * or hidden by the reader since, by hand, stays as the reader left it.
 */
export function lookTakenBack(current: AttributeLook, before: AttributeLook, after: AttributeLook): AttributeLook {
  const colours: Record<string, Record<string, string>> = { ...current.colours }
  const keys = new Set([...Object.keys(before.colours ?? {}), ...Object.keys(after.colours ?? {})])
  for (const key of keys) {
    const was = own(before.colours, key)
    if (JSON.stringify(was) === JSON.stringify(own(after.colours, key))) continue
    if (was === undefined) delete colours[key]
    else put(colours, key, was)
  }
  const colouredBy = before.colouredBy !== after.colouredBy ? before.colouredBy : current.colouredBy
  let drawn = current.drawn
  const was = before.drawn
  const made = after.drawn
  if (JSON.stringify(was) !== JSON.stringify(made)) {
    if (was === undefined || made === undefined || current.drawn === undefined) drawn = was
    else {
      const added = new Set(made.filter((name) => !was.includes(name)))
      const list = current.drawn.filter((name) => !added.has(name))
      was.forEach((name, at) => {
        if (!made.includes(name) && !list.includes(name)) list.splice(Math.min(at, list.length), 0, name)
      })
      drawn = list
    }
  }
  return {
    ...(drawn === undefined ? {} : { drawn }),
    ...(Object.keys(colours).length === 0 ? {} : { colours }),
    ...(colouredBy === undefined ? {} : { colouredBy }),
  }
}

/** A record's own entry under `key`, never what every object inherits. */
function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined
}

/** Each map's attributes, by the path of its file. */
export type MapAttributes = Record<string, Attributes>

/** A record of the maps' attributes read entry by entry, on {@link readAttributeLook}'s rule. */
export function cleanMapAttributes(raw: unknown): MapAttributes {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: MapAttributes = {}
  for (const [path, attributes] of Object.entries(raw as Record<string, unknown>)) {
    const clean = cleanAttributes(attributes)
    if (path !== '' && clean !== undefined) put(out, path, clean)
  }
  return out
}

/** The maps' attributes of the session kept under `key`. */
export function readMapAttributes(key: string): MapAttributes {
  return cleanMapAttributes(recall<unknown>(key, MAP_ATTRIBUTES_SCOPE))
}

/**
 * The record with its paths put through `resolve` — what a workspace opened
 * from somewhere else does to every file it names, as `resolveMapNames` does.
 */
export function resolveMapAttributes(record: MapAttributes, resolve: (uri: string) => string): MapAttributes {
  const out: MapAttributes = {}
  for (const [path, attributes] of Object.entries(record)) out[splitUri(resolve(path)).path] = attributes
  return out
}

/** The session's maps, as the attributes see them: what the session lends this object. */
export interface AttributeMaps {
  /** The session's maps in the deck's order: each file's address and what it is called. */
  list(): Array<{ uri: string; label: string }>
  /** Put the maps in this order of addresses (§16.9); absent where the maps cannot be moved. */
  reorder?(uris: readonly string[]): void
  /** Call a map something, or give it back its file's name (§16.10). */
  rename(uri: string, name: string | null): void
}

/** The line the Attributes card keeps after a change, and how to take it back. */
export interface AttributeChange {
  line: string
  undo(): void
}

export class AttributeSettings {
  private readonly listeners = new Set<() => void>()
  private mapHost: AttributeMaps | null = null
  private change: AttributeChange | null = null

  constructor(readonly key: string) {}

  /** Hear every change this object makes; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The reader's choices as kept now. */
  get look(): AttributeLook {
    return readAttributeLook(recall<unknown>(this.key, ATTRIBUTES_SCOPE))
  }

  /** Whether the reader has chosen what is drawn; until then the default rule does. */
  get chosen(): boolean {
    return this.look.drawn !== undefined
  }

  /**
   * The attributes drawn over these holders, in order (§8.24): the reader's
   * choice where there is one, else {@link defaultDrawn}. Names held by nothing
   * are left out, each spelled as the holders spell it.
   */
  drawnFor(holders: ReadonlyArray<Attributes | undefined>): string[] {
    const drawn = this.look.drawn
    if (drawn === undefined) return defaultDrawn(holders)
    const held = new Map(attributeNames(holders).map((name) => [attributeKey(name), name]))
    return drawn.flatMap((name) => {
      const own = held.get(attributeKey(name))
      return own === undefined ? [] : [own]
    })
  }

  /** Draw exactly these, in this order; the reader's choice stands from then on. */
  setDrawn(names: readonly string[]): void {
    this.write({ ...this.look, drawn: [...names] })
  }

  /** Draw `name`, at the end, or take it away. */
  toggleDrawn(name: string, holders: ReadonlyArray<Attributes | undefined>): void {
    const now = this.drawnFor(holders)
    const key = attributeKey(name)
    this.setDrawn(
      now.some((each) => attributeKey(each) === key)
        ? now.filter((each) => attributeKey(each) !== key)
        : [...now, name],
    )
  }

  /** The key of the attribute the tracks were last coloured by, or `null`. */
  get colouredBy(): string | null {
    return this.look.colouredBy ?? null
  }

  /** The colours pinned on `name`'s values. */
  pinnedOf(name: string): Record<string, string> {
    const colours = this.look.colours
    const key = attributeKey(name)
    return colours !== undefined && Object.prototype.hasOwnProperty.call(colours, key) ? colours[key] : {}
  }

  /**
   * Every value's colour, for one attribute: the colours its tracks show, when
   * they are coloured by it (`follow`, from `trackColoursOf`) — what is on
   * screen is not contradicted beside it — then the pinned colours, then the
   * palette in the legend's order: the tracks' own for the attribute they are
   * coloured by, the softer one for every other (§8.24).
   */
  coloursFor(name: string, values: readonly string[], follow?: ReadonlyMap<string, string> | null): Map<string, string> {
    const strong = this.colouredBy === attributeKey(name) || (follow !== undefined && follow !== null)
    const pinned = follow === undefined || follow === null ? this.pinnedOf(name) : { ...this.pinnedOf(name), ...Object.fromEntries(follow) }
    return valueColours(values, pinned, strong ? ANNOTATION_PALETTE : SOFT_PALETTE)
  }

  /** Pin one value's colour, as the card's picker does. */
  setColour(name: string, value: string, colour: string): void {
    if (!COLOUR.test(colour)) return
    const look = this.look
    const key = attributeKey(name)
    this.write({
      ...look,
      colours: { ...look.colours, [key]: { ...look.colours?.[key], [value]: colour.toLowerCase() } },
    })
  }

  /**
   * Say the tracks are now coloured by `name`, pinning the colours they were
   * given: from then on a value's colour is its own, so the legend and the
   * tracks agree until the reader changes one of them.
   */
  colourBy(name: string, colours: ReadonlyMap<string, string>): void {
    const look = this.look
    const key = attributeKey(name)
    this.write({
      ...look,
      colouredBy: key,
      colours: { ...look.colours, [key]: { ...look.colours?.[key], ...Object.fromEntries(colours) } },
    })
  }

  /** Put back a look exactly as it was. */
  restore(look: AttributeLook): void {
    this.write(look)
  }

  /**
   * Take back what one change did to the reader's choices — what *undo* does:
   * the look went from `before` to `after`, and only what differs between the
   * two goes back, so an attribute drawn or hidden since is left as it is.
   */
  takeBack(before: AttributeLook, after: AttributeLook): void {
    this.write(lookTakenBack(this.look, before, after))
  }

  /**
   * Rename an attribute in the choices: where it is drawn, and its colours.
   * The rows' own values are renamed by the caller, on the store.
   */
  renameIn(name: string, to: string): void {
    const look = this.look
    const from = attributeKey(name)
    const into = attributeKey(to)
    const colours = { ...look.colours }
    // Colours are kept by the name's key, which a change of capitals leaves as it was.
    if (colours[from] !== undefined && from !== into) {
      put(colours, into, { ...colours[from], ...colours[into] })
      delete colours[from]
    }
    this.write({
      ...(look.drawn === undefined
        ? {}
        : {
            drawn: look.drawn
              .map((each) => (attributeKey(each) === from ? to : each))
              .filter((each, at, all) => all.findIndex((other) => attributeKey(other) === attributeKey(each)) === at),
          }),
      ...(Object.keys(colours).length === 0 ? {} : { colours }),
      ...(look.colouredBy === undefined ? {} : { colouredBy: look.colouredBy === from ? into : look.colouredBy }),
    })
  }

  /** Forget an attribute's choices, when the attribute itself is removed. */
  forget(name: string): void {
    const look = this.look
    const key = attributeKey(name)
    const colours = { ...look.colours }
    delete colours[key]
    this.write({
      ...(look.drawn === undefined ? {} : { drawn: look.drawn.filter((each) => attributeKey(each) !== key) }),
      ...(Object.keys(colours).length === 0 ? {} : { colours }),
      ...(look.colouredBy === undefined || look.colouredBy === key ? {} : { colouredBy: look.colouredBy }),
    })
  }

  /** The session's maps, once the session has lent them. */
  get maps(): AttributeMaps | null {
    return this.mapHost
  }

  /** Lend the session's maps, or take them back with `null`. */
  bindMaps(host: AttributeMaps | null): void {
    this.mapHost = host
    this.changed()
  }

  /** Every map's attributes, by the path of its file. */
  mapAttributes(): MapAttributes {
    return readMapAttributes(this.key)
  }

  /** One map's attributes. */
  mapAttributesOf(uri: string): Attributes | undefined {
    return this.mapAttributes()[splitUri(uri).path]
  }

  /** Write several maps' attributes as one change; `undefined` takes a map's away. */
  describeMaps(changes: ReadonlyMap<string, Attributes | undefined>): void {
    const record = { ...this.mapAttributes() }
    for (const [uri, attributes] of changes) {
      const path = splitUri(uri).path
      if (attributes === undefined) delete record[path]
      else put(record, path, attributes)
    }
    remember(this.key, MAP_ATTRIBUTES_SCOPE, record)
    this.changed()
  }

  /** The line the card shows after the last change, if it has not been taken back. */
  get lastChange(): AttributeChange | null {
    return this.change
  }

  /** Note a change the card can offer to undo; `null` clears the line. */
  noteChange(change: AttributeChange | null): void {
    this.change = change
    this.changed()
  }

  /** Tell the listeners something changed that this object does not hold — the rows' values. */
  touch(): void {
    this.changed()
  }

  private write(look: AttributeLook): void {
    remember(this.key, ATTRIBUTES_SCOPE, look)
    this.changed()
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }
}

const held = new Map<string, AttributeSettings>()

/** The settings for the file kept under `key`: one instance, whoever asks. */
export function attributeSettingsFor(key: string): AttributeSettings {
  let settings = held.get(key)
  if (settings === undefined) {
    settings = new AttributeSettings(key)
    held.set(key, settings)
  }
  return settings
}
