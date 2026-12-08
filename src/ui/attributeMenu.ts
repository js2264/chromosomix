/**
 * What is done with an attribute, from one menu (§8.24) — at a right-click on
 * its name in the strip, on its chevron on the Attributes card, on its column
 * in the table.
 *
 * One list in one place, so the three doors open onto the same room: a verb
 * added here is offered everywhere an attribute is.
 */

import { attributeKey, attributeOf, cleanAttributeName, valuesOf } from '../annotations/attributes'
import type { AttributeSettings } from '../annotations/attributeSettings'
import {
  colourTracks,
  cycleSort,
  groupTracks,
  holdersOf,
  removeEverywhere,
  renameEverywhere,
  showValue,
  sortMaps,
  sortedBy,
  tickValue,
  tracksWord,
  valueShown,
} from '../annotations/attributeVerbs'
import type { AnnotationStore } from '../annotations/store'
import { hasTrackControls } from '../annotations/types'
import { openTemplateDialog } from './AttributeDialogs'
import { attributeHolders } from './AttributeStrip'
import { openAttributeTable } from './AttributeTable'
import { el } from './dom'
import { openMenu, type MenuItem } from './Menu'
import { Modal } from './Modal'

/** How many values a menu lists one by one before it leaves them to the card. */
const LISTED = 12

/** Open `name`'s menu at a point on the page. */
export function openAttributeMenu(options: {
  store: AnnotationStore
  settings: AttributeSettings
  name: string
  x: number
  y: number
  /** Opened from the table, which is already open and holds the column's own verbs. */
  inTable?: boolean
}): void {
  openMenu(options.x, options.y, attributeMenuItems(options))
}

/** The menu's items, for a test to read and for {@link openAttributeMenu} to show. */
export function attributeMenuItems(options: {
  store: AnnotationStore
  settings: AttributeSettings
  name: string
  inTable?: boolean
}): MenuItem[] {
  const { store, settings, name } = options
  const holders = attributeHolders(store, settings)
  const tracks = holdersOf(store, name)
  const values = valuesOf(
    store.entries.map((entry) => entry.attributes),
    name,
  )
  const drawnNames = settings.drawnFor(holders)
  const drawn = drawnNames.some((each) => attributeKey(each) === attributeKey(name))
  const maps = (settings.maps?.list() ?? []).filter(
    (map) => attributeOf(settings.mapAttributesOf(map.uri), name) !== undefined,
  )
  const note = (change: ReturnType<typeof cycleSort>): void => {
    if (change !== null) settings.noteChange(change)
  }
  // The sort is a press on the name in the strip, round and round: sorted,
  // the other way, back. The menu offers whichever of the three comes next.
  const sorted = sortedBy(store)
  const way = sorted !== null && attributeKey(sorted.name) === attributeKey(name) ? sorted.direction : null
  const items: MenuItem[] = [{ label: name }]
  if (tracks.length > 0) {
    items.push(
      {
        label:
          way === null
            ? 'Sort the tracks by it'
            : way === 'up'
              ? 'Sort the tracks by it, descending'
              : 'Put the tracks back in their order',
        title:
          way === 'down'
            ? 'The order they had before they were sorted'
            : `In ${way === 'up' ? 'the reverse of ' : ''}the legend’s order, in the places they hold; ` +
              'the tracks without it stay where they are',
        disabled: way !== 'down' && tracks.length < 2,
        run: () => note(cycleSort(store, settings, name)),
      },
      {
        label: 'Colour the tracks by it',
        title: 'Each track takes its value’s colour; recolour any of them by hand afterwards',
        run: () => note(colourTracks(store, settings, name)),
      },
      {
        label: 'Group the tracks by it',
        title: 'A group per value, sharing one axis, each one run of lanes',
        disabled: !tracks.some((entry) => hasTrackControls(entry.kind)),
        run: () => note(groupTracks(store, settings, name)),
      },
      {
        label: 'Name the tracks from attributes…',
        run: () => openTemplateDialog({ store, settings, drawn: drawnNames }),
      },
      {
        label: 'Draw it beside the names',
        checked: drawn,
        title:
          'A column of cells between the names and the data, in the 1D browser and beside a map, and in their figures',
        run: () => settings.toggleDrawn(name, holders),
      },
    )
    if (values.length <= LISTED) {
      items.push({ label: 'Show the tracks of' })
      for (const { value, count } of values) {
        const shown = valueShown(store, name, value)
        items.push({
          label: `${value} · ${count}`,
          checked: shown,
          run: () => showValue(store, name, value, !shown),
        })
      }
      items.push({ label: 'Tick the tracks of' })
      for (const { value, count } of values) {
        items.push({
          label: `${value} · ${count}`,
          title: `Tick the ${tracksWord(count)} whose ${name} is ${value} on the Tracks card`,
          run: () => void tickValue(store, name, value),
        })
      }
    }
  }
  if (maps.length > 0) {
    items.push(
      { label: 'Maps' },
      {
        label: 'Sort the maps by it',
        disabled: maps.length < 2 || settings.maps?.reorder === undefined,
        run: () => note(sortMaps(store, settings, name)),
      },
      {
        label: 'Name the maps from attributes…',
        run: () => openTemplateDialog({ store, settings, maps: true, drawn: [name] }),
      },
    )
  }
  items.push({ label: 'Column' })
  if (options.inTable !== true) {
    items.push({ label: 'Edit the table…', run: () => openAttributeTable({ store, settings, focus: name }) })
  }
  items.push(
    { label: 'Rename…', run: () => openRename({ store, settings, name }) },
    {
      label: 'Remove',
      title: `Take ${name} off every track and map that holds it; the Attributes card offers to undo it`,
      run: () => note(removeEverywhere(store, settings, name)),
    },
  )
  return items
}

/** Ask for a new name for an attribute, and rename it everywhere. */
function openRename(options: { store: AnnotationStore; settings: AttributeSettings; name: string }): void {
  const field = el('input', {
    class: 'input',
    type: 'text',
    value: options.name,
    attrs: { 'aria-label': `New name for ${options.name}`, spellcheck: 'false' },
  })
  new Modal({
    title: `Rename ${options.name}`,
    variant: 'attribute-dialog',
    body: (close) => {
      const apply = (): void => {
        const to = cleanAttributeName(field.value)
        const change = to === '' ? null : renameEverywhere(options.store, options.settings, options.name, to)
        if (change !== null) options.settings.noteChange(change)
        close()
      }
      field.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return
        // Kept from the page: the dialog closes on this key, and the focus it
        // hands back would otherwise take the same press as a click.
        event.preventDefault()
        apply()
      })
      return el(
        'div',
        { class: 'attribute-dialog-body' },
        el('p', {
          class: 'hint',
          text: 'Renamed on every track and map. A name another attribute already has joins the two.',
        }),
        field,
        el(
          'div',
          { class: 'modal-actions' },
          el('button', { class: 'btn', type: 'button', text: 'cancel', on: { click: () => close() } }),
          el('button', { class: 'btn btn-primary', type: 'button', text: 'rename', on: { click: apply } }),
        ),
      )
    },
  })
  field.select()
}
