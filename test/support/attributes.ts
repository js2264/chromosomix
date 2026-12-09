/**
 * Tracks and maps described by attributes (§8.24), for the suites of the
 * surfaces that show them: the table, the Attributes card and the pills, the
 * strip, the menu and the dialogs.
 *
 * A store of its own per call, under a key of its own, so that the settings
 * `attributeSettingsFor` hands out — one instance per key, for the life of the
 * module — start empty in every test: what one test drew, coloured or noted is
 * never the next one's starting point. The settings write what the reader
 * chose to `sessionStorage`, which each suite clears between tests.
 */

import type { Attributes } from '@/annotations/attributes'
import { attributeSettingsFor, type AttributeSettings } from '@/annotations/attributeSettings'
import { AnnotationStore } from '@/annotations/store'
import type { AnnotationEntry, AnnotationKind } from '@/annotations/types'
import { fileBaseLabel } from '@/ui/labels'
import { closeMenu } from '@/ui/Menu'

/** A track to open: its name, which is also its id, and what it is. */
export interface TrackSpec {
  label: string
  /** The file it was opened from; `<label>.bw` unless given. */
  file?: string
  kind?: AnnotationKind
  attributes?: Attributes
  /** A colour given by hand, over the one the store hands a new track. */
  colour?: string
  visible?: boolean
}

/** A map of the session: its address, the name it is shown under, and what it is. */
export interface MapSpec {
  uri: string
  label?: string
  attributes?: Attributes
}

/** The session's maps as the settings are lent them, with what was asked of them. */
export interface FakeDeck {
  /** The maps in the deck's order. */
  maps: Array<{ uri: string; label: string }>
  /** Every rename asked for: the address and the name, `null` for the file's own. */
  renames: Array<[string, string | null]>
}

export interface Described {
  store: AnnotationStore
  settings: AttributeSettings
  deck: FakeDeck
}

let made = 0

/** A track on `store`, ready, holding what `spec` says. */
export function trackOf(store: AnnotationStore, spec: TrackSpec): AnnotationEntry {
  const file = spec.file ?? `${spec.label}.bw`
  const entry = store.begin({
    card: 'linear',
    kind: spec.kind ?? 'track',
    id: spec.label,
    label: spec.label,
    source: { kind: 'remote', url: `https://example.org/data/${file}`, name: file },
    ...(spec.attributes === undefined ? {} : { attributes: spec.attributes }),
  })
  store.update(entry.id, { status: 'ready', ...(spec.visible === undefined ? {} : { visible: spec.visible }) })
  if (spec.colour !== undefined) store.restyle(entry.id, { colour: spec.colour })
  return store.byId(entry.id) as AnnotationEntry
}

/**
 * A store of these tracks, its settings, and — where maps are given, or
 * `withDeck` asks — the session's maps lent to the settings as a deck that can
 * be reordered (unless `reorder` is false) and renamed.
 */
export function described(
  tracks: readonly TrackSpec[],
  maps: readonly MapSpec[] = [],
  options: { withDeck?: boolean; reorder?: boolean } = {},
): Described {
  const store = new AnnotationStore(`attributes-${++made}-${Math.random()}.cool`, { persist: false })
  for (const spec of tracks) trackOf(store, spec)
  const settings = attributeSettingsFor(store.memoryKey)
  const deck: FakeDeck = {
    maps: maps.map((map) => ({ uri: map.uri, label: map.label ?? fileBaseLabel(map.uri) })),
    renames: [],
  }
  if (maps.length > 0 || options.withDeck === true) {
    settings.bindMaps({
      list: () => deck.maps.map((map) => ({ ...map })),
      ...(options.reorder === false
        ? {}
        : {
            reorder: (uris: readonly string[]) => {
              deck.maps = uris.map((uri) => deck.maps.find((map) => map.uri === uri) as { uri: string; label: string })
            },
          }),
      rename: (uri: string, name: string | null) => {
        deck.renames.push([uri, name])
        deck.maps = deck.maps.map((map) => (map.uri === uri ? { uri, label: name ?? fileBaseLabel(uri) } : map))
      },
    })
    const held = maps.filter((map) => map.attributes !== undefined)
    if (held.length > 0) settings.describeMaps(new Map(held.map((map) => [map.uri, map.attributes])))
  }
  return { store, settings, deck }
}

/** One attribute of one track, as the store holds it now. */
export function valueOn(store: AnnotationStore, id: string, name: string): string | undefined {
  return store.byId(id)?.attributes?.[name]
}

/** Close the menu and every dialog up, the one on top first, so no listener outlives its test. */
export function closeEverything(): void {
  closeMenu()
  const backdrops = [...document.querySelectorAll<HTMLElement>('.modal-backdrop')].reverse()
  for (const backdrop of backdrops) backdrop.querySelector<HTMLButtonElement>('.btn-close')?.click()
}

/** `#rrggbb` as a style reads it back: `rgb(r, g, b)`. */
export function rgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  return `rgb(${r}, ${g}, ${b})`
}

/** The rows of the menu that is up, as a reader reads them: `# heading`, `label`, `✓ label` when ticked. */
export function menuRows(): string[] {
  const menu = document.querySelector('.context-menu')
  if (menu === null) return []
  return [...menu.children].map((node) => {
    if (node.classList.contains('context-menu-head')) return `# ${node.textContent ?? ''}`
    const label = [...node.querySelectorAll('span')].find((span) => !span.classList.contains('context-menu-check'))
    const check = node.querySelector('.context-menu-check')?.textContent ?? ''
    return `${check === '' ? '' : `${check} `}${label?.textContent ?? ''}`
  })
}

/** Press the menu row labelled `label`. */
export function pressMenuRow(label: string): void {
  const row = [...document.querySelectorAll<HTMLButtonElement>('.context-menu .crumb-menu-item')].find((node) =>
    [...node.querySelectorAll('span')].some(
      (span) => !span.classList.contains('context-menu-check') && span.textContent === label,
    ),
  )
  if (row === undefined) throw new Error(`no menu row “${label}”`)
  row.click()
}
