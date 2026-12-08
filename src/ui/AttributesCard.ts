/**
 * The Attributes card (§8.24), in the Aesthetics column above Groups — in the
 * 1D browser and beside a map alike.
 *
 * Per drawn attribute: its name, whether the tracks are coloured by it, the eye
 * that draws it beside the names, and the chevron for its menu; under it each
 * value with its colour, which is a picker, and how many tracks and maps hold
 * it. Then the attributes held and not drawn, each a
 * press from being drawn, and *edit the table…*. After a change made from an
 * attribute's menu the card keeps a line saying what it did, with the *undo*
 * that puts back exactly what that change replaced.
 */

import { attributeKey, attributeNames } from '../annotations/attributes'
import type { AttributeSettings } from '../annotations/attributeSettings'
import { colouredBy, colourTracks, holdersOf, recolourValue, tickValue, tracksWord } from '../annotations/attributeVerbs'
import type { AnnotationStore } from '../annotations/store'
import { openAttributeMenu } from './attributeMenu'
import { attributeHolders, columnOf } from './AttributeStrip'
import { openAttributeTable } from './AttributeTable'
import { el } from './dom'
import { cardTitle, iconButton } from './icons'

export interface AttributesCardOptions {
  store: AnnotationStore
  settings: AttributeSettings
}

export class AttributesCard {
  readonly el: HTMLElement
  private readonly host = el('div', { class: 'panel-controls attributes-card' })
  private readonly offs: Array<() => void> = []

  constructor(private readonly options: AttributesCardOptions) {
    this.el = el('div', { class: 'controls-card' }, cardTitle('Attributes', 'tag', 'controls-title'), this.host)
    this.offs.push(options.store.subscribe(() => this.paint()))
    this.offs.push(options.settings.subscribe(() => this.paint()))
    this.paint()
  }

  destroy(): void {
    for (const off of this.offs) off()
    this.offs.length = 0
  }

  /**
   * Build the card again from the store and the settings.
   *
   * `picked` is a picker whose dialog has just closed on a colour: the card is
   * rebuilt under it all the same, since the browser leaves it the focus and
   * the line saying what the colour did would otherwise wait for the next
   * change; and the picker for the same value takes the focus back, if it had it.
   */
  private paint(picked: HTMLInputElement | null = null): void {
    // A picker held open keeps its card: rebuilding under it would close the
    // colour dialog the reader is choosing in.
    const active = document.activeElement
    if (picked === null && this.host.contains(active) && active instanceof HTMLInputElement) return
    this.build()
    if (picked === null || active !== picked) return
    const again = [...this.host.querySelectorAll<HTMLInputElement>('input.attribute-value-colour')].find(
      (input) => input.dataset['name'] === picked.dataset['name'] && input.dataset['value'] === picked.dataset['value'],
    )
    again?.focus()
  }

  private build(): void {
    const { store, settings } = this.options
    const holders = attributeHolders(store, settings)
    const names = attributeNames(holders)
    const table = el('button', {
      class: 'btn btn-sm attributes-edit',
      type: 'button',
      text: 'edit the table…',
      title: 'Every track and map, a column per attribute: type, paste, load a sample sheet or split the names',
      on: { click: () => openAttributeTable({ store, settings }) },
    })
    if (names.length === 0) {
      this.host.replaceChildren(
        el('p', {
          class: 'hint',
          text:
            'No attributes yet. An attribute says what a track is — biosample: K562, target: CTCF. Tracks opened ' +
            'from a store or a hub bring theirs; a sample sheet, the table or the names describe the rest.',
        }),
        table,
      )
      return
    }
    const drawn = settings.drawnFor(holders)
    const drawnKeys = new Set(drawn.map(attributeKey))
    const rest = names.filter((name) => !drawnKeys.has(attributeKey(name)))
    const change = settings.lastChange
    this.host.replaceChildren(
      ...(change === null
        ? []
        : [
            el(
              'div',
              { class: 'attributes-change', attrs: { role: 'status' } },
              el('span', { class: 'attributes-change-line', text: change.line, title: change.line }),
              el('button', {
                class: 'btn-link attributes-undo',
                type: 'button',
                text: 'undo',
                title: `Put back what “${change.line}” replaced`,
                on: {
                  click: () => {
                    settings.noteChange(null)
                    change.undo()
                  },
                },
              }),
            ),
          ]),
      ...drawn.map((name) => this.attribute(name, holders)),
      ...(rest.length === 0
        ? []
        : [
            el(
              'div',
              { class: 'attributes-rest' },
              el('span', { class: 'hint', text: drawn.length === 0 ? 'held:' : 'also held:' }),
              ...rest.map((name) =>
                el('button', {
                  class: 'attribute-chip',
                  type: 'button',
                  text: name,
                  title: `Draw ${name} beside the track names`,
                  on: { click: () => settings.toggleDrawn(name, holders) },
                }),
              ),
            ),
          ]),
      table,
    )
  }

  /** One drawn attribute: its head and its values. */
  private attribute(name: string, holders: ReturnType<typeof attributeHolders>): HTMLElement {
    const { store, settings } = this.options
    const column = columnOf(name, holders, settings, store)
    const coloured = colouredBy(store, settings, name)
    const tracks = holdersOf(store, name).length
    const paint = iconButton(
      'palette',
      coloured
        ? `The tracks are coloured by ${name}. Press to colour them by it again, after a track’s colour changed`
        : `Colour the ${tracksWord(tracks)} holding ${name} by it`,
      () => {
        const done = colourTracks(store, settings, name)
        if (done !== null) settings.noteChange(done)
      },
      { class: 'btn btn-icon btn-toggle', size: 14 },
    )
    paint.setAttribute('aria-pressed', String(coloured))
    paint.disabled = tracks === 0
    const eye = iconButton(
      'eye',
      `Drawn beside the track names. Press to stop drawing ${name}`,
      () => settings.toggleDrawn(name, holders),
      { class: 'btn btn-icon ann-eye', size: 14 },
    )
    eye.setAttribute('aria-pressed', 'true')
    const more = iconButton(
      'chevron-down',
      `What to do with ${name}: sort, colour, group or name by it`,
      () => {
        const box = more.getBoundingClientRect()
        openAttributeMenu({ store, settings, name, x: box.left, y: box.bottom })
      },
      { class: 'btn btn-icon ann-more', size: 14 },
    )
    const values = [...column.colours].map(([value, colour]) => {
      const picker = el('input', {
        class: 'attribute-value-colour',
        type: 'color',
        value: colour,
        title: `Colour for ${name}: ${value}`,
      })
      picker.dataset['name'] = name
      picker.dataset['value'] = value
      // Where the tracks are coloured by it, the value's tracks take the colour too.
      picker.addEventListener('change', () => {
        settings.noteChange(recolourValue(store, settings, name, value, picker.value))
        this.paint(picker)
      })
      const count = column.counts.get(value) ?? 0
      return el(
        'div',
        { class: 'attribute-value' },
        picker,
        el('button', {
          class: 'attribute-value-name',
          type: 'button',
          text: value,
          title: `Tick the tracks whose ${name} is ${value} on the Tracks card`,
          on: { click: (event: Event) => void tickValue(store, name, value, (event as MouseEvent).shiftKey) },
        }),
        el('span', { class: 'hint attribute-value-count', text: String(count) }),
      )
    })
    return el(
      'div',
      { class: 'attribute-group' },
      el(
        'div',
        { class: 'group-head' },
        el('span', { class: 'group-title', text: name, title: `${name}: ${tracksWord(column.colours.size, 'value')}` }),
        paint,
        eye,
        more,
      ),
      el('div', { class: 'attribute-values' }, ...values),
    )
  }
}
