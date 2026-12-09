/**
 * The pills a row of the Tracks card or the Contact maps card carries (§8.24):
 * one per drawn attribute it holds, in the value's colour, saying what the
 * track or map is under its name. A track's pill ticks the tracks of its value,
 * as a cell of the strip does.
 */

import { attributeOf, type Attributes } from '../annotations/attributes'
import type { AttributeSettings } from '../annotations/attributeSettings'
import type { AnnotationStore } from '../annotations/store'
import { el } from './dom'
import type { StripColumn } from './AttributeStrip'
import { columnOf } from './AttributeStrip'

/** The drawn attributes and their colours, worked out once per render of a card. */
export function pillColumns(
  settings: AttributeSettings,
  holders: ReadonlyArray<Attributes | undefined>,
  store?: AnnotationStore,
): StripColumn[] {
  return settings.drawnFor(holders).map((name) => columnOf(name, holders, settings, store))
}

/** A row's pills, or `null` when it holds none of the drawn attributes. */
export function attributePills(
  attributes: Attributes | undefined,
  columns: readonly StripColumn[],
  onPick?: (name: string, value: string, add: boolean) => void,
): HTMLElement | null {
  const pills: HTMLElement[] = []
  for (const column of columns) {
    const value = attributeOf(attributes, column.name)
    if (value === undefined) continue
    const colour = column.colours.get(value) ?? '#c8c8c8'
    const text = `${column.name}: ${value}`
    const pill =
      onPick === undefined
        ? el('span', { class: 'attribute-pill', title: text })
        : el('button', {
            class: 'attribute-pill',
            type: 'button',
            title: `${text} — click to tick the tracks of ${value}, ⇧-click to add them`,
          })
    pill.append(el('span', { class: 'attribute-pill-dot', style: { background: colour } }), value)
    if (onPick !== undefined) {
      pill.addEventListener('click', (event) => {
        event.stopPropagation()
        onPick(column.name, value, event.shiftKey)
      })
    }
    pills.push(pill)
  }
  return pills.length === 0 ? null : el('div', { class: 'attribute-pills' }, ...pills)
}
