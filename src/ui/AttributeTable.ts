/**
 * The attributes table (§8.24): a row per track, then a row per map, and a
 * column per attribute — one table, not a form per track.
 *
 * Describing tracks is comparing them: a column filled down, a block pasted
 * from a spreadsheet, a gap or a `k562` seen among twelve. So the grid is a
 * spreadsheet to the keyboard. The arrows move between cells; typing replaces
 * what is in one, and Enter or F2 edits it in place, where Left and Right move
 * the caret instead; Enter writes and moves down, Tab writes and moves right;
 * Escape in a cell being edited puts back what was there, and out of one closes
 * the table. It writes as it goes: there is nothing to save.
 *
 * Its head loads a sample sheet (also dropped anywhere on the table), splits
 * the names, and writes the table out as a sheet IGV reads.
 */

import {
  attributeKey,
  attributeNames,
  attributeOf,
  cleanAttributeName,
  mergeAttributes,
  valuesOf,
  withAttribute,
  type Attributes,
} from '../annotations/attributes'
import type { AttributeSettings } from '../annotations/attributeSettings'
import { describeAll, trackColoursOf, tracksWord } from '../annotations/attributeVerbs'
import { matchSheet, parseSampleSheet, sheetText, type SheetColour } from '../annotations/sampleSheet'
import type { AnnotationStore } from '../annotations/store'
import { openSplitDialog } from './AttributeDialogs'
import { openAttributeMenu } from './attributeMenu'
import { el } from './dom'
import { downloadBlob } from './export'
import { iconButton } from './icons'
import { fileBaseLabel } from './labels'
import { Modal } from './Modal'
import { TAB_WALKS } from './tabWalk'

/** A row of the table: a track or a map. */
interface Row {
  kind: 'track' | 'map'
  /** The track's id, or the map's address. */
  id: string
  label: string
  colour?: string
  /** The file it is, which a sample sheet names it by. */
  file: string
  attributes: Attributes | undefined
}

/** A cell being edited: in place (Enter, F2) or replaced by typing. */
interface Editing {
  row: number
  col: number
  mode: 'replace' | 'edit'
  input: HTMLInputElement
  before: string
}

let lists = 0

/** Open the table, with the cursor on `focus`'s column when one is named. */
export function openAttributeTable(options: {
  store: AnnotationStore
  settings: AttributeSettings
  focus?: string
}): void {
  new AttributeTable(options.store, options.settings, options.focus)
}

class AttributeTable {
  private readonly grid = el('div', { class: 'attribute-grid', attrs: { [TAB_WALKS]: '' } })
  private readonly status = el('p', { class: 'hint attribute-status', attrs: { role: 'status' } })
  private readonly picker = el('input', {
    type: 'file',
    class: 'hidden',
    attrs: { accept: '.tsv,.csv,.txt,.tab,text/plain,text/csv,text/tab-separated-values' },
  })
  private readonly extra: string[] = []
  /** The columns' keys in the order last drawn: see {@link keptOrder}. */
  private shown: string[] = []
  private at = { row: 0, col: 0 }
  private editing: Editing | null = null
  private readonly modal: Modal
  private readonly offs: Array<() => void> = []
  private readonly listId = `attribute-values-${++lists}`

  constructor(
    private readonly store: AnnotationStore,
    private readonly settings: AttributeSettings,
    focus?: string,
  ) {
    this.picker.addEventListener('change', () => {
      const file = this.picker.files?.[0]
      this.picker.value = ''
      if (file !== undefined) void this.loadSheet(file)
    })
    const head = el(
      'div',
      { class: 'attribute-table-actions' },
      el('button', {
        class: 'btn btn-sm',
        type: 'button',
        text: 'load a sample sheet…',
        title:
          'A table of text — tab- or comma-separated, or IGV’s sample information file — whose first column ' +
          'names a track or a map by its file or its name, and whose other columns are attributes. ' +
          'You can also drop one on this table.',
        on: { click: () => this.picker.click() },
      }),
      el('button', {
        class: 'btn btn-sm',
        type: 'button',
        text: 'split the names…',
        title: 'Make attributes from the pieces of the tracks’ names, between separators such as _ and -',
        on: {
          click: () => openSplitDialog({ store: this.store, settings: this.settings, onAdded: () => this.mark() }),
        },
      }),
      iconButton('download', 'Write the table as a TSV sample sheet, in the layout IGV reads', () => void this.export(), {
        class: 'btn btn-icon',
        size: 14,
      }),
      this.picker,
    )
    this.modal = new Modal({
      title: 'Attributes',
      variant: 'attribute-table-modal',
      head: { end: head },
      onEscape: () => {
        if (this.editing !== null) this.cancel()
        else this.modal.close()
      },
      onClose: () => {
        for (const off of this.offs) off()
      },
      body: () => {
        const body = el(
          'div',
          { class: 'attribute-table-body' },
          el('p', {
            class: 'hint attribute-table-hint',
            text:
              'Arrows move · type to replace a cell, Enter or F2 to edit it · Enter writes and moves down, Tab ' +
              'right · paste a block from a spreadsheet · drop a sample sheet here · Esc closes',
          }),
          this.grid,
          this.status,
        )
        body.addEventListener('dragover', (event) => {
          if (event.dataTransfer?.types.includes('Files') === true) {
            event.preventDefault()
            body.classList.add('is-dropping')
          }
        })
        body.addEventListener('dragleave', () => body.classList.remove('is-dropping'))
        body.addEventListener('drop', (event) => {
          body.classList.remove('is-dropping')
          const file = event.dataTransfer?.files[0]
          if (file === undefined) return
          event.preventDefault()
          void this.loadSheet(file)
        })
        return body
      },
    })
    this.grid.addEventListener('keydown', (event) => this.onKey(event))
    this.grid.addEventListener('paste', (event) => this.onPaste(event))
    this.offs.push(this.store.subscribe(() => this.refresh()))
    this.offs.push(this.settings.subscribe(() => this.refresh()))
    if (focus !== undefined) {
      const col = this.columns().findIndex((name) => attributeKey(name) === attributeKey(focus))
      if (col >= 0) this.at = { row: 0, col }
    }
    this.render(true)
  }

  /** The rows: every track in the Tracks card's order, then every map. */
  private rows(): Row[] {
    const tracks: Row[] = this.store.entries.map((entry) => ({
      kind: 'track',
      id: entry.id,
      label: entry.label,
      colour: entry.style.colour,
      file: entry.source.name,
      attributes: entry.attributes,
    }))
    const maps: Row[] = (this.settings.maps?.list() ?? []).map((map) => ({
      kind: 'map',
      id: map.uri,
      label: map.label,
      file: fileBaseLabel(map.uri),
      attributes: this.settings.mapAttributesOf(map.uri),
    }))
    return [...tracks, ...maps]
  }

  /**
   * The columns: every attribute held, in the order first met, then any added
   * and not yet written — each kept where the table last drew it.
   */
  private columns(rows: readonly Row[] = this.rows()): string[] {
    const held = attributeNames(rows.map((row) => row.attributes))
    const keys = new Set(held.map(attributeKey))
    return keptOrder([...held, ...this.extra.filter((name) => !keys.has(attributeKey(name)))], this.shown)
  }

  private refresh(): void {
    if (this.editing === null) this.render(this.grid.contains(document.activeElement))
  }

  private render(focus: boolean): void {
    const rows = this.rows()
    const columns = this.columns(rows)
    this.shown = columns.map(attributeKey)
    this.at = {
      row: Math.max(0, Math.min(rows.length - 1, this.at.row)),
      col: Math.max(0, Math.min(columns.length - 1, this.at.col)),
    }
    const holders = rows.map((row) => row.attributes)
    const head = el(
      'tr',
      {},
      el('th', { class: 'attribute-corner', text: rows.some((row) => row.kind === 'map') ? 'track or map' : 'track' }),
      ...columns.map((name) => {
        const count = holders.filter((attributes) => attributeOf(attributes, name) !== undefined).length
        const button = el(
          'button',
          {
            class: 'attribute-column-head',
            type: 'button',
            title: `${name}: held by ${tracksWord(count, 'row')}. Sort, colour, group or name by it; rename or remove it`,
          },
          el('span', { class: 'attribute-column-name', text: name }),
          el('span', { class: 'hint', text: String(count) }),
        )
        button.addEventListener('click', () => {
          const box = button.getBoundingClientRect()
          openAttributeMenu({
            store: this.store,
            settings: this.settings,
            name,
            x: box.left,
            y: box.bottom,
            inTable: true,
          })
        })
        return el('th', { attrs: { scope: 'col' } }, button)
      }),
      el('th', { class: 'attribute-add' }, this.addButton()),
    )
    const body: HTMLElement[] = []
    rows.forEach((row, r) => {
      if (row.kind === 'map' && (r === 0 || rows[r - 1].kind !== 'map')) {
        body.push(el('tr', { class: 'attribute-section' }, el('th', { text: 'maps', attrs: { colspan: String(columns.length + 2) } })))
      }
      body.push(
        el(
          'tr',
          {},
          el(
            'th',
            { class: 'attribute-row-head', attrs: { scope: 'row' }, title: `${row.label} — ${row.file}` },
            row.colour === undefined
              ? el('span', { class: 'attribute-row-chip is-map' })
              : el('span', { class: 'attribute-row-chip', style: { background: row.colour } }),
            el('span', { class: 'attribute-row-name', text: row.label }),
          ),
          ...columns.map((name, c) => {
            const value = attributeOf(row.attributes, name) ?? ''
            const active = r === this.at.row && c === this.at.col
            const cell = el('td', {
              class: `attribute-cell${active ? ' is-active' : ''}`,
              text: value,
              attrs: { role: 'gridcell', tabindex: active ? '0' : '-1', 'data-row': String(r), 'data-col': String(c) },
            })
            cell.addEventListener('mousedown', () => {
              if (this.editing !== null) this.commit()
              this.at = { row: r, col: c }
              this.mark()
            })
            cell.addEventListener('dblclick', () => this.begin('edit'))
            return cell
          }),
          el('td', { class: 'attribute-add-cell' }),
        ),
      )
    })
    const table = el(
      'table',
      { class: 'attribute-table', attrs: { role: 'grid', 'aria-label': 'Attributes of the tracks and maps' } },
      el('thead', {}, head),
      el('tbody', {}, ...body),
    )
    this.grid.replaceChildren(
      columns.length === 0
        ? el('p', {
            class: 'hint attribute-empty',
            text:
              'No attribute yet. Add one with + attribute, load a sample sheet, or split the names — or open ' +
              'tracks from a store or a hub, whose rows say what their files are.',
          })
        : table,
      ...(columns.length === 0 ? [this.addButton()] : []),
    )
    if (focus) this.cellAt(this.at.row, this.at.col)?.focus()
  }

  /** The + attribute button, which asks for a name and makes an empty column of it. */
  private addButton(): HTMLElement {
    const button = el('button', {
      class: 'btn btn-sm attribute-add-button',
      type: 'button',
      text: '+ attribute',
      title: 'A new column: name it, then fill it in',
    })
    button.addEventListener('click', () => {
      const field = el('input', {
        class: 'input attribute-add-input',
        type: 'text',
        placeholder: 'name',
        attrs: { 'aria-label': 'Name of the new attribute' },
      })
      const done = (keep: boolean): void => {
        const name = cleanAttributeName(field.value)
        if (keep && name !== '' && !this.columns().some((each) => attributeKey(each) === attributeKey(name))) {
          this.extra.push(name)
          this.at = { row: 0, col: this.columns().findIndex((each) => attributeKey(each) === attributeKey(name)) }
        }
        this.render(true)
      }
      field.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          done(true)
        }
      })
      field.addEventListener('blur', () => done(true))
      button.replaceWith(field)
      field.focus()
    })
    return button
  }

  private cellAt(row: number, col: number): HTMLElement | null {
    return this.grid.querySelector<HTMLElement>(`td[data-row="${row}"][data-col="${col}"]`)
  }

  /** Show the active cell as active, without rebuilding the table. */
  private mark(): void {
    for (const cell of this.grid.querySelectorAll<HTMLElement>('td.attribute-cell')) {
      const active = cell.dataset['row'] === String(this.at.row) && cell.dataset['col'] === String(this.at.col)
      cell.classList.toggle('is-active', active)
      cell.tabIndex = active ? 0 : -1
    }
    const cell = this.cellAt(this.at.row, this.at.col)
    cell?.focus()
    cell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }

  /** Move the cursor; Tab and Shift-Tab carry on onto the next or the previous row. */
  private move(rows: number, cols: number, wrap = false): void {
    const height = this.rows().length
    const width = this.columns().length
    if (height === 0 || width === 0) return
    let row = this.at.row + rows
    let col = this.at.col + cols
    if (wrap && col >= width && row < height - 1) {
      col = 0
      row += 1
    } else if (wrap && col < 0 && row > 0) {
      col = width - 1
      row -= 1
    }
    this.at = { row: Math.max(0, Math.min(height - 1, row)), col: Math.max(0, Math.min(width - 1, col)) }
    this.mark()
  }

  private onKey(event: KeyboardEvent): void {
    if (this.editing !== null) return
    if (!(event.target instanceof HTMLElement) || !event.target.classList.contains('attribute-cell')) return
    const step: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    }
    const arrow = step[event.key]
    if (arrow !== undefined) {
      event.preventDefault()
      this.move(arrow[0], arrow[1])
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      this.move(0, event.shiftKey ? -1 : 1, true)
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      this.at = { row: this.at.row, col: event.key === 'Home' ? 0 : this.columns().length - 1 }
      this.mark()
      return
    }
    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault()
      this.begin('edit')
      return
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      this.write(this.at.row, this.at.col, '')
      return
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      this.begin('replace', event.key)
    }
  }

  /** Start editing the active cell: in place, or replacing it with what was typed. */
  private begin(mode: 'replace' | 'edit', typed = ''): void {
    const cell = this.cellAt(this.at.row, this.at.col)
    const name = this.columns()[this.at.col]
    if (cell === null || name === undefined) return
    const before = cell.textContent ?? ''
    const options = el(
      'datalist',
      { attrs: { id: this.listId } },
      ...valuesOf(
        this.rows().map((row) => row.attributes),
        name,
      ).map((each) => el('option', { attrs: { value: each.value } })),
    )
    const input = el('input', {
      class: 'attribute-cell-input',
      type: 'text',
      value: mode === 'replace' ? typed : before,
      attrs: { list: this.listId, 'aria-label': `${name} of ${this.rows()[this.at.row]?.label ?? ''}`, spellcheck: 'false' },
    })
    this.editing = { row: this.at.row, col: this.at.col, mode, input, before }
    // The editor takes the cell's own width, so the column holds still as
    // editing starts: an input's natural width is some twenty characters,
    // whatever the column holds. It widens with a value typed past that width,
    // as the column will once the value is written, rather than scroll the
    // start of it out of sight under the caret.
    const width = cell.clientWidth
    cell.replaceChildren(input, options)
    cell.classList.add('is-editing')
    // What the value runs past the field by is its scroll width less its
    // client width, whichever box an engine measures both in (Chromium leaves
    // a text field's padding out of both); the field's own width is its
    // border box, so that much more, and room for the caret, is what it takes.
    const fit = (): void => {
      if (width <= 0) return
      input.style.width = `${width}px`
      const over = input.scrollWidth - input.clientWidth
      if (over > 0) input.style.width = `${input.offsetWidth + over + 2}px`
    }
    fit()
    input.addEventListener('input', fit)
    input.focus()
    const end = input.value.length
    input.setSelectionRange(end, end)
    input.addEventListener('keydown', (event) => this.onEditKey(event))
    input.addEventListener('blur', () => {
      if (this.editing?.input === input) this.commit()
    })
  }

  private onEditKey(event: KeyboardEvent): void {
    const editing = this.editing
    if (editing === null) return
    // Escape is the dialog's (`onEscape`): it puts the cell back.
    if (event.key === 'Escape') return
    event.stopPropagation()
    const go = (rows: number, cols: number, wrap = false): void => {
      event.preventDefault()
      this.commit()
      this.move(rows, cols, wrap)
    }
    if (event.key === 'Enter') return go(event.shiftKey ? -1 : 1, 0)
    if (event.key === 'Tab') return go(0, event.shiftKey ? -1 : 1, true)
    if (event.key === 'ArrowUp') return go(-1, 0)
    if (event.key === 'ArrowDown') return go(1, 0)
    // In place, Left and Right move the caret; replacing, they move the cell.
    if (editing.mode === 'replace' && event.key === 'ArrowLeft') return go(0, -1)
    if (editing.mode === 'replace' && event.key === 'ArrowRight') return go(0, 1)
  }

  /** Write the cell being edited and stop editing it. */
  private commit(): void {
    const editing = this.editing
    if (editing === null) return
    this.editing = null
    const value = editing.input.value
    if (value.trim() !== editing.before) this.write(editing.row, editing.col, value)
    else this.render(true)
  }

  /** Put back what the cell held and stop editing it. */
  private cancel(): void {
    if (this.editing === null) return
    this.editing = null
    this.render(true)
  }

  /** Write one cell, as it is typed: no line to undo, since retyping it is the undo. */
  private write(row: number, col: number, value: string): void {
    const target = this.rows()[row]
    const name = this.columns()[col]
    if (target === undefined || name === undefined) return
    const next = withAttribute(target.attributes, name, value)
    if (target.kind === 'track') this.store.describe(new Map([[target.id, next]]))
    else this.settings.describeMaps(new Map([[target.id, next]]))
    this.render(true)
  }

  /**
   * A block pasted from a spreadsheet — lines of tab-separated cells — fills
   * from the active cell down and across, over the rows and columns there are.
   * A single value typed into a cell being edited is the input's own.
   */
  private onPaste(event: ClipboardEvent): void {
    const text = event.clipboardData?.getData('text/plain') ?? ''
    // A picture or a file holds no text, and empties no cell. A cell copied
    // empty from a spreadsheet is a line's end, and does.
    if (text === '') return
    const block = /[\t\n]/.test(text.replace(/\r?\n$/, ''))
    if (this.editing !== null && !block) return
    event.preventDefault()
    if (this.editing !== null) this.commit()
    const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
    const rows = this.rows()
    const columns = this.columns(rows)
    const tracks = new Map<string, Attributes | undefined>()
    const maps = new Map<string, Attributes | undefined>()
    let cells = 0
    lines.forEach((line, down) => {
      const row = rows[this.at.row + down]
      if (row === undefined) return
      const into = row.kind === 'track' ? tracks : maps
      let attributes = into.has(row.id) ? into.get(row.id) : row.attributes
      line.split('\t').forEach((value, across) => {
        const name = columns[this.at.col + across]
        if (name === undefined) return
        attributes = withAttribute(attributes, name, value)
        cells += 1
      })
      into.set(row.id, attributes)
    })
    const change = describeAll(this.store, this.settings, tracks, maps, `pasted ${tracksWord(cells, 'cell')}`)
    if (change !== null) this.settings.noteChange(change)
    this.status.textContent = cells === 0 ? 'Nothing pasted: the block starts past the last row or column.' : ''
    this.render(true)
  }

  /** Read a sample sheet and write what it says onto the tracks and maps it names (§8.24). */
  private async loadSheet(file: File): Promise<void> {
    let text: string
    try {
      text = await file.text()
    } catch (err) {
      this.status.textContent = `${file.name} could not be read: ${err instanceof Error ? err.message : String(err)}.`
      return
    }
    const sheet = parseSampleSheet(text, file.name)
    if ('refused' in sheet) {
      this.status.textContent = sheet.refused
      return
    }
    const rows = this.rows()
    const match = matchSheet(
      sheet,
      rows.map((row) => ({ id: `${row.kind}:${row.id}`, file: row.file, name: row.label })),
    )
    if (match.assigned.size === 0) {
      this.status.textContent =
        `${file.name} names nothing here: its first column is matched to the file names and the names of the ` +
        `tracks and maps, and none of its ${tracksWord(sheet.rows.length, 'row')} is one of them.`
      return
    }
    const tracks = new Map<string, Attributes | undefined>()
    const maps = new Map<string, Attributes | undefined>()
    for (const row of rows) {
      const own = match.assigned.get(`${row.kind}:${row.id}`)
      if (own === undefined) continue
      ;(row.kind === 'track' ? tracks : maps).set(row.id, mergeAttributes(row.attributes, own))
    }
    const described = [
      tracks.size > 0 ? tracksWord(tracks.size) : '',
      maps.size > 0 ? tracksWord(maps.size, 'map') : '',
    ]
      .filter((part) => part !== '')
      .join(' and ')
    const change = describeAll(this.store, this.settings, tracks, maps, `described ${described} from ${file.name}`, () =>
      this.applyColours(sheet.colours),
    )
    if (change !== null) this.settings.noteChange(change)
    // The keyboard back on the grid, from the button or the window the sheet came by.
    this.mark()
    const missing = match.unmatched
    this.status.textContent =
      `${tracksWord(match.rowsMatched, 'row')} matched ${described}` +
      (missing.length === 0
        ? '.'
        : ` · ${missing
            .slice(0, 3)
            .map((key) => `“${key}”`)
            .join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''} ` +
          `${missing.length === 1 ? 'matches' : 'match'} nothing here.`)
  }

  /**
   * A sheet's `#colors`: each becomes its value's colour. As IGV reads them, a
   * value of `*` is every value the attribute holds, and an attribute of `*`
   * every attribute holding the value.
   */
  private applyColours(colours: readonly SheetColour[]): void {
    const holders = this.rows().map((row) => row.attributes)
    for (const colour of colours) {
      const names = colour.attribute === '*' ? attributeNames(holders) : [colour.attribute]
      for (const name of names) {
        const held = valuesOf(holders, name).map((each) => each.value)
        const values = colour.value === '*' ? held : colour.attribute === '*' ? held.filter((value) => value === colour.value) : [colour.value]
        for (const value of values) this.settings.setColour(name, value, colour.colour)
      }
    }
  }

  /** The table as a TSV sample sheet, keyed by file name, with the drawn attributes' colours. */
  private async export(): Promise<void> {
    const rows = this.rows()
    const columns = this.columns(rows).filter((name) => rows.some((row) => attributeOf(row.attributes, name) !== undefined))
    const holders = rows.map((row) => row.attributes)
    const colours: SheetColour[] = []
    for (const name of this.settings.drawnFor(holders)) {
      const values = valuesOf(holders, name).map((each) => each.value)
      // The colours on screen: the tracks' own, for the attribute they are coloured by.
      for (const [value, colour] of this.settings.coloursFor(name, values, trackColoursOf(this.store, name))) {
        colours.push({ attribute: name, value, colour })
      }
    }
    const text = sheetText({
      columns,
      rows: rows.map((row) => ({ key: row.file, attributes: row.attributes })),
      colours,
    })
    const saved = await downloadBlob(new Blob([text], { type: 'text/tab-separated-values' }), 'attributes.tsv')
    if (saved !== null) this.status.textContent = `Wrote ${saved}.`
  }
}

/**
 * `names` in the order `shown` had them, a name not shown before put after the
 * one it follows in `names`.
 *
 * The columns are listed as first met, over the rows; taken as they come, a
 * value taken from the first row would move its column to the end, under the
 * cursor. A spreadsheet's column stays where it is while the reader works in
 * it, and a column renamed — a new name where the old one stood — comes back
 * where it was.
 */
export function keptOrder(names: readonly string[], shown: readonly string[]): string[] {
  const byKey = new Map(names.map((name) => [attributeKey(name), name]))
  const out = shown.flatMap((key) => {
    const name = byKey.get(key)
    return name === undefined ? [] : [name]
  })
  const was = new Set(shown)
  names.forEach((name, at) => {
    if (was.has(attributeKey(name))) return
    let after = -1
    for (let back = at - 1; back >= 0 && after < 0; back--) {
      after = out.findIndex((each) => attributeKey(each) === attributeKey(names[back]))
    }
    out.splice(after + 1, 0, name)
  })
  return out
}
