/**
 * The two dialogs that write attributes or names in bulk (§8.24): *name the
 * tracks from attributes…* and *split the names…*.
 *
 * Both are previews first. A template is seen on the tracks it would name
 * before it names them, and a split shows the columns it would make before it
 * makes them — guessing what each piece of a name means is what the split does
 * not do, so the reader names the columns, and a column that names each track
 * or says the same thing everywhere starts unticked.
 */

import { attributeKey, attributeNames, mergeAttributes, type Attributes } from '../annotations/attributes'
import type { AttributeSettings } from '../annotations/attributeSettings'
import {
  describeAll,
  mapNamesFromTemplate,
  nameMaps,
  namesFromTemplate,
  nameTracks,
  tracksWord,
} from '../annotations/attributeVerbs'
import { cleanLabel } from '../annotations/names'
import { SEPARATORS, separatorsIn, splitAttributes, splitNames, type Separator } from '../annotations/splitNames'
import type { AnnotationStore } from '../annotations/store'
import type { AnnotationEntry } from '../annotations/types'
import { el } from './dom'
import { Modal } from './Modal'

/** The tracks a bulk change applies to: the ticked ones if any are, every one otherwise. */
export function targetsOf(store: AnnotationStore): { entries: AnnotationEntry[]; ticked: boolean } {
  const ticked = store.entries.filter((entry) => store.ticked.has(entry.id))
  return ticked.length > 0 ? { entries: ticked, ticked: true } : { entries: [...store.entries], ticked: false }
}

/** A template to start from: the first two attributes drawn, or held. */
function suggestion(names: readonly string[]): string {
  return names.length === 0 ? '{name}' : names.slice(0, 2).map((name) => `{${name}}`).join(' · ')
}

/**
 * *Name the tracks from attributes…* — or, with `maps`, the maps (§16.10).
 *
 * A template such as `{target} · {biosample}`, previewed on every track it
 * would name; *name* applies it, and the Attributes card offers to undo it.
 */
export function openTemplateDialog(options: {
  store: AnnotationStore
  settings: AttributeSettings
  maps?: boolean
  drawn: readonly string[]
}): void {
  const { store, settings } = options
  const forMaps = options.maps === true
  const held = forMaps
    ? attributeNames(Object.values(settings.mapAttributes()))
    : attributeNames(store.entries.map((entry) => entry.attributes))
  const input = el('input', {
    class: 'input attribute-template',
    type: 'text',
    value: suggestion(options.drawn.length > 0 ? options.drawn : held),
    attrs: { 'aria-label': 'Template', spellcheck: 'false' },
  })
  const preview = el('ol', { class: 'attribute-preview' })
  const apply = el('button', { class: 'btn btn-primary', type: 'button', text: 'name' })
  const scope = el('p', { class: 'hint' })
  const insert = (name: string): void => {
    const at = input.selectionStart ?? input.value.length
    const field = `{${name}}`
    input.value = `${input.value.slice(0, at)}${field}${input.value.slice(input.selectionEnd ?? at)}`
    input.focus()
    // After the field it put in, so that the next chip goes after it rather
    // than at the end.
    input.setSelectionRange(at + field.length, at + field.length)
    refresh()
  }
  const chips = el(
    'div',
    { class: 'attribute-chips' },
    ...['name', 'file', ...held].map((name) =>
      el('button', {
        class: 'attribute-chip',
        type: 'button',
        text: `{${name}}`,
        title:
          name === 'name'
            ? 'The name it has now'
            : name === 'file'
              ? 'Its file’s name, without its suffix'
              : `Its ${name}; a track without one leaves the piece out, with the separator beside it`,
        on: { click: () => insert(name) },
      }),
    ),
  )
  const refresh = (): void => {
    const rows = forMaps
      ? mapNamesFromTemplate(settings, input.value)
      : namesFromTemplate(targetsOf(store).entries, input.value)
    const changing = rows.filter((row) => row.to !== row.from).length
    preview.replaceChildren(
      ...rows.map((row) =>
        el(
          'li',
          { class: row.to === row.from ? 'is-same' : '' },
          el('span', { class: 'attribute-preview-from', text: row.from }),
          el('span', { class: 'attribute-preview-arrow', text: '→' }),
          el('span', { class: 'attribute-preview-to', text: row.to }),
        ),
      ),
    )
    const noun = forMaps ? 'map' : 'track'
    apply.textContent = `name ${tracksWord(changing, noun)}`
    apply.disabled = changing === 0
    scope.textContent = forMaps
      ? `Names every map of this session. A map it would leave nameless keeps its name.`
      : targetsOf(store).ticked
        ? `Names the ${tracksWord(rows.length, 'ticked track')}. A track it would leave nameless keeps its name.`
        : `Names every track; tick some on the Tracks card to name only those. A track it would leave nameless keeps its name.`
  }
  input.addEventListener('input', refresh)
  const modal = new Modal({
    title: forMaps ? 'Name the maps from attributes' : 'Name the tracks from attributes',
    variant: 'attribute-dialog',
    body: (close) => {
      apply.addEventListener('click', () => {
        const change = forMaps ? nameMaps(settings, input.value) : nameTracks(store, input.value)
        if (change !== null) settings.noteChange(change)
        close()
      })
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return
        // Kept from the page: the dialog closes on this key, and the focus it
        // hands back would otherwise take the same press as a click.
        event.preventDefault()
        if (!apply.disabled) apply.click()
      })
      return el(
        'div',
        { class: 'attribute-dialog-body' },
        el('label', { class: 'attribute-field' }, el('span', { text: 'template' }), input),
        chips,
        scope,
        preview,
        el(
          'div',
          { class: 'modal-actions' },
          el('button', { class: 'btn', type: 'button', text: 'cancel', on: { click: () => close() } }),
          apply,
        ),
      )
    },
  })
  void modal
  refresh()
  input.select()
}

/**
 * *Split the names…* (§8.24): the pieces between separators as columns, each
 * named by the reader, previewed with the values it would hold; nothing is
 * written until *add*. Splits the ticked tracks where any are ticked, so a
 * session holding two naming schemes is split one scheme at a time.
 */
export function openSplitDialog(options: {
  store: AnnotationStore
  settings: AttributeSettings
  /** After *add* has written and the dialog is gone: the table takes the keyboard back. */
  onAdded?: () => void
}): void {
  const { store, settings } = options
  const { entries, ticked } = targetsOf(store)
  let fromFiles = false
  const textsOf = (): string[] => entries.map((entry) => (fromFiles ? cleanLabel(entry.source.name) : entry.label))
  let separators = new Set<Separator>(separatorsIn(textsOf()))
  const names: Array<string | null> = []
  const kept: boolean[] = []

  const switches = el('div', { class: 'attribute-switches' })
  const source = el('div', { class: 'attribute-switches' })
  const grid = el('div', { class: 'attribute-split-grid' })
  const misfits = el('p', { class: 'hint' })
  const add = el('button', { class: 'btn btn-primary', type: 'button', text: 'add' })

  const label = (separator: Separator): string => (separator === ' ' ? 'space' : separator)
  const paintSwitches = (): void => {
    switches.replaceChildren(
      el('span', { class: 'hint', text: 'split at' }),
      ...SEPARATORS.map((separator) => {
        const box = el('input', { type: 'checkbox' })
        box.checked = separators.has(separator)
        box.addEventListener('change', () => {
          if (box.checked) separators.add(separator)
          else separators.delete(separator)
          names.length = 0
          kept.length = 0
          refresh()
        })
        return el('label', { class: 'attribute-switch' }, box, el('code', { text: label(separator) }))
      }),
    )
    source.replaceChildren(
      el('span', { class: 'hint', text: 'split' }),
      ...[false, true].map((files) => {
        const radio = el('input', { type: 'radio', attrs: { name: 'attribute-split-source' } })
        radio.checked = fromFiles === files
        radio.addEventListener('change', () => {
          fromFiles = files
          separators = new Set(separatorsIn(textsOf()))
          names.length = 0
          kept.length = 0
          paintSwitches()
          refresh()
        })
        return el('label', { class: 'attribute-switch' }, radio, el('span', { text: files ? 'the file names' : 'the names' }))
      }),
    )
  }

  const refresh = (): void => {
    const texts = textsOf()
    const preview = splitNames(texts, [...separators])
    preview.columns.forEach((column, at) => {
      if (kept[at] === undefined) kept[at] = !column.identifier && !column.constant
      if (names[at] === undefined) names[at] = ''
    })
    const head = el(
      'tr',
      {},
      el('th', { text: fromFiles ? 'file name' : 'name' }),
      ...preview.columns.map((column, at) => {
        const box = el('input', {
          type: 'checkbox',
          title: column.identifier
            ? 'Different on every track: it names each one rather than describing it'
            : column.constant
              ? 'The same on every track: it says nothing a column could'
              : 'Add this column',
        })
        box.checked = kept[at] === true
        const field = el('input', {
          class: 'input',
          type: 'text',
          placeholder: `attribute ${at + 1}`,
          value: names[at] ?? '',
          attrs: { 'aria-label': `Name of piece ${at + 1}` },
        })
        box.addEventListener('change', () => {
          kept[at] = box.checked
          count()
        })
        field.addEventListener('input', () => {
          names[at] = field.value
          if (field.value.trim() !== '' && !box.checked) {
            box.checked = true
            kept[at] = true
          }
          count()
        })
        return el('th', {}, el('div', { class: 'attribute-split-head' }, box, field))
      }),
    )
    const rows = texts.map((text, row) =>
      el(
        'tr',
        { class: preview.misfits.includes(row) ? 'is-misfit' : '' },
        el('td', { class: 'attribute-split-name', text, title: text }),
        ...preview.columns.map((column) => el('td', { text: column.values[row] ?? '' })),
      ),
    )
    grid.replaceChildren(el('table', { class: 'attribute-split-table' }, el('thead', {}, head), el('tbody', {}, ...rows)))
    misfits.textContent =
      preview.misfits.length === 0
        ? ''
        : `${tracksWord(preview.misfits.length, 'name falls', 'names fall')} into another number of pieces and ` +
          `${preview.misfits.length === 1 ? 'gets' : 'get'} no values: ` +
          preview.misfits.map((row) => texts[row]).slice(0, 6).join(', ') +
          (preview.misfits.length > 6 ? '…' : '')
    count()
  }

  const chosen = (): Array<string | null> =>
    names.map((name, at) => (kept[at] === true && name !== null && name.trim() !== '' ? name.trim() : null))

  const count = (): void => {
    // Two columns given one name write one attribute, and are counted as one.
    const columns = new Set(
      chosen().flatMap((name) => (name === null ? [] : [attributeKey(name)])),
    ).size
    add.textContent = columns === 0 ? 'add' : `add ${tracksWord(columns, 'attribute')}`
    add.disabled = columns === 0
  }

  new Modal({
    title: 'Split the names',
    variant: 'attribute-dialog attribute-split',
    body: (close) => {
      add.addEventListener('click', () => {
        const preview = splitNames(textsOf(), [...separators])
        const pieces = splitAttributes(preview, chosen())
        const changes = new Map<string, Attributes | undefined>()
        entries.forEach((entry, at) => {
          const own = pieces[at]
          if (own !== undefined) changes.set(entry.id, mergeAttributes(entry.attributes, own))
        })
        const change = describeAll(
          store,
          settings,
          changes,
          new Map(),
          `split the names of ${tracksWord(changes.size)}`,
        )
        if (change !== null) settings.noteChange(change)
        close()
        options.onAdded?.()
      })
      return el(
        'div',
        { class: 'attribute-dialog-body' },
        el(
          'p',
          { class: 'hint' },
          ticked
            ? `Splits the ${tracksWord(entries.length, 'ticked track')}. `
            : 'Splits every track; tick some on the Tracks card to split only those — one naming scheme at a time. ',
          'Name each piece worth keeping; nothing is written until add.',
        ),
        switches,
        source,
        grid,
        misfits,
        el(
          'div',
          { class: 'modal-actions' },
          el('button', { class: 'btn', type: 'button', text: 'cancel', on: { click: () => close() } }),
          add,
        ),
      )
    },
  })
  paintSwitches()
  refresh()
}
