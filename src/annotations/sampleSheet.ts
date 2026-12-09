/**
 * The sample sheet (§8.24): a table of text whose first column names a track
 * or a map and whose other columns say what it is.
 *
 * Twelve bigWigs fetched from a portal open as twelve accessions, and the table
 * that says which is CTCF in K562 usually exists already — in a spreadsheet, or
 * as the *sample information* file IGV reads beside its tracks. So a sheet is
 * read in IGV's layout and in the two a spreadsheet saves: tab- or
 * comma-separated, a header naming the attributes, a row per track. IGV's file
 * may also hold a `#sampleMapping` section, joining a track to a row keyed by
 * its sample rather than by its file, and a `#colors` section giving values
 * their colours; a file with no section line is all table.
 *
 * Read as IGV reads it (`AttributeManager.loadSampleTable`), and more
 * forgivingly where a spreadsheet has been at the file: a byte-order mark, CRLF
 * or CR line ends, commas for tabs, quoted cells, and lines padded with empty
 * cells to the table's width all read as the sheet that was meant. What cannot
 * be read as a sheet is refused by name, saying what to do (§10).
 *
 * Pure, in three steps the caller strings together: text in, a sheet or a
 * refusal out ({@link parseSampleSheet}); a sheet and what is open in, what each
 * track and map takes from it out ({@link matchSheet}); and a table written back
 * in IGV's layout ({@link sheetText}), so a sheet goes out and comes back in,
 * and IGV reads it. What a value is once read — its length, how two spellings
 * of a name are one — is `attributes.ts`'s to say.
 */

import {
  ATTRIBUTES_MAX,
  attributeKey,
  attributeOf,
  cleanAttributeName,
  cleanAttributeValue,
  put,
  type Attributes,
} from './attributes'

/** A colour a sheet gives to an attribute's value, from IGV's `#colors` section. */
export interface SheetColour {
  /** The attribute, as the line spells it. */
  attribute: string
  /** The value it colours; `*` colours every value of the attribute. */
  value: string
  /** `#rrggbb` in lower case, whichever way the sheet wrote it. */
  colour: string
}

/** What a sample sheet says, as read. */
export interface SampleSheet {
  /**
   * The attribute names, from the header after its first cell, in order
   * (cleaned; empty and case-insensitive duplicates dropped, and any past what
   * a track can hold).
   */
  columns: string[]
  /** Each data row: its first cell, and the attributes its non-empty cells give (under the header's names). */
  rows: Array<{ key: string; attributes: Attributes }>
  /** `#sampleMapping` pairs, as written: a track and a row's key, in either order. */
  mapping: Array<[string, string]>
  /** `#colors` lines, in the sheet's order. */
  colours: SheetColour[]
}

/**
 * A refusal says what is wrong and what to do (the project's doctrine, SPECS
 * §10): one or two plain sentences, naming the file with backticks.
 */
export interface SheetRefusal {
  refused: string
}

/** The sections of IGV's file: the table, the joins of tracks to its rows, and the colours. */
type Section = 'table' | 'mapping' | 'colours'

/**
 * The lines that open a section, in lower case: IGV's three, and `#colours`
 * as this app spells it, since a line spelled that way would otherwise be a
 * comment and the colours under it rows of the table.
 */
const SECTIONS: ReadonlyMap<string, Section> = new Map([
  ['#sampletable', 'table'],
  ['#samplemapping', 'mapping'],
  ['#colors', 'colours'],
  ['#colours', 'colours'],
])

/** A line of nothing but white space and separators: blank, or padded so by a spreadsheet. */
const BLANK = /^[\s,;]*$/

/**
 * How much of a file is looked at to tell text from what is not. A workbook,
 * an archive or a picture says what it is in its first bytes; counting the
 * whole of a long text would only be slower.
 */
const TEXT_SAMPLE = 65_536

/** What separates a table's cells: a spreadsheet in French or German saves CSV split at semicolons. */
type Delimiter = '\t' | ',' | ';'

/** A table's header: how its lines split, and the name each cell is read under. */
interface Header {
  delimiter: Delimiter
  /** How many cells the header has, named or not. */
  width: number
  /** The name each cell is read under, `''` for one read under none — the first, the key's, among them. */
  names: string[]
  /** The names kept, in order. */
  columns: string[]
}

/**
 * A sample sheet out of a file's text, or why it is not one.
 *
 * `name` is the file's, for the refusal: a reader who dropped three files needs
 * to know which was not a sheet. The table is split at its header's separator —
 * a tab if the header holds one, else a comma if it holds one — because a value
 * may hold a comma in a tab-separated file, and a header of names is the line
 * least likely to. Split at commas, a cell may be quoted, with `""` for a quote
 * inside it; split at tabs, a cell is what lies between them, as IGV reads it,
 * unless all of it is in quotes — how Excel and R's `write.table` save a cell,
 * and not how anyone writes a value. A header holding no tab is split at
 * semicolons where it holds more of them than commas: a spreadsheet in French
 * or German saves CSV so, a decimal comma being theirs. Lines of
 * `#sampleMapping` and `#colors` are split as the table is, or, before any
 * table, as their own line would be.
 *
 * A row with no key is skipped and an empty cell gives no attribute, since an
 * empty value is no value (§8.24); a cell past the header's last name has no
 * name to be read under. A mapping or a colour line that cannot be read is
 * skipped without a word: it can only lose a join or a colour, and the rest of
 * the sheet is worth having.
 */
export function parseSampleSheet(text: string, name: string): SampleSheet | SheetRefusal {
  const file = `\`${name}\``
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text
  const kind = textKind(body)
  if (kind === 'utf16') {
    return {
      refused:
        `${file} is not a sample sheet this can read: it is UTF-16 text, as Excel's Unicode Text is. ` +
        'Save it as tab-separated or comma-separated text in UTF-8 and load that.',
    }
  }
  if (kind === 'bytes') {
    return {
      refused:
        `${file} is not a sample sheet: it is not text. ` +
        'Save it as tab-separated or comma-separated text and load that.',
    }
  }
  let section: Section = 'table'
  let header: Header | null = null
  const rows: SampleSheet['rows'] = []
  const mapping: SampleSheet['mapping'] = []
  const colours: SheetColour[] = []
  for (const line of body.split(/\r\n|\r|\n/)) {
    if (BLANK.test(line)) continue
    if (line.startsWith('#')) {
      // A section opens on a line that is its name alone, in any case, as IGV
      // reads it; any other line starting with `#` is a comment.
      section = SECTIONS.get(line.replace(/[\s,;]+$/, '').toLowerCase()) ?? section
      continue
    }
    if (section === 'mapping') {
      const pair = mappingOf(line, header?.delimiter)
      if (pair !== null) mapping.push(pair)
    } else if (section === 'colours') {
      const colour = colourLineOf(line, header?.delimiter)
      if (colour !== null) colours.push(colour)
    } else if (header === null) {
      header = headerOf(line)
      if (header.width < 2) {
        return {
          refused:
            `${file} names no attributes: its header has one column. ` +
            'Its first column names a track and every other column an attribute, separated by tabs, commas or semicolons.',
        }
      }
      if (header.columns.length === 0) {
        return {
          refused:
            `${file} names no attributes: the columns of its header after the first have no names. ` +
            'Its first column names a track and every other column an attribute.',
        }
      }
    } else {
      const row = rowOf(cellsOf(line, header.delimiter), header.names)
      if (row !== null) rows.push(row)
    }
  }
  if (header === null) {
    return {
      refused:
        `${file} holds no sample table. ` +
        'Add a header naming the attributes after a first column for the tracks, and a line per track or map under it.',
    }
  }
  if (rows.length === 0) {
    return {
      refused:
        `${file} describes nothing: it has a header and no row under it. ` +
        'Add a line per track or map, with its file name in the first column.',
    }
  }
  return { columns: header.columns, rows, mapping, colours }
}

/**
 * Whether a file's characters are text, UTF-16 read as UTF-8, or neither.
 *
 * No text holds a NUL, and a workbook, an archive or a picture holds one in its
 * first bytes. UTF-16 holds one too, beside every character of the ASCII range
 * and always on the same side of it, and is told apart because saving as UTF-8
 * is the fix for it and not for a workbook. A file with no NUL is text unless
 * more than one character in a hundred, and more than three, is a control
 * character no text is written with.
 */
function textKind(text: string): 'text' | 'utf16' | 'bytes' {
  const sample = text.slice(0, TEXT_SAMPLE)
  const nuls = [0, 0]
  let controls = 0
  for (let at = 0; at < sample.length; at++) {
    const code = sample.charCodeAt(at)
    if (code === 0) nuls[at % 2] += 1
    else if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) controls += 1
  }
  const most = Math.max(nuls[0], nuls[1])
  const least = Math.min(nuls[0], nuls[1])
  if (most === 0) return controls > 3 && controls * 100 > sample.length ? 'bytes' : 'text'
  return most * 4 >= sample.length && least * 20 <= most ? 'utf16' : 'bytes'
}

/**
 * A table's separator, from its header: a tab where it has one, else whichever
 * of a comma and a semicolon it holds more of — a header of names holds one of
 * them between every two cells, and the other only inside a name.
 */
function delimiterOf(line: string): Delimiter {
  if (line.includes('\t')) return '\t'
  const commas = line.split(',').length - 1
  const semicolons = line.split(';').length - 1
  return semicolons > commas ? ';' : commas > 0 ? ',' : '\t'
}

/**
 * A section line's separator: a tab where it holds one, as for a header; else
 * the table's, where the line holds it — a sheet keeps to one — else the
 * line's own. A colour's `r,g,b` holds two commas, so a colour line split at
 * semicolons, counted alone, could be taken for one split at commas.
 */
function lineDelimiter(line: string, table: Delimiter | undefined): Delimiter {
  if (line.includes('\t')) return '\t'
  return table !== undefined && line.includes(table) ? table : delimiterOf(line)
}

/** A line's cells, split at this separator, out of the quotes a spreadsheet put round them. */
function cellsOf(line: string, delimiter: Delimiter): string[] {
  return delimiter === '\t' ? line.split('\t').map(unquoted) : quotedCells(line, delimiter)
}

/**
 * A comma- or semicolon-separated line's cells: a cell may be in quotes, as a
 * spreadsheet quotes one holding the separator, with `""` for a quote inside
 * it. A quote opens a cell only where the cell starts; anywhere else it is a
 * character like any.
 */
function quotedCells(line: string, delimiter: ',' | ';'): string[] {
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let at = 0; at < line.length; at++) {
    const char = line[at]
    if (quoted) {
      if (char !== '"') cell += char
      else if (line[at + 1] === '"') {
        cell += '"'
        at += 1
      } else quoted = false
    } else if (char === delimiter) {
      cells.push(cell)
      cell = ''
    } else if (char === '"' && cell.trim() === '') {
      quoted = true
      cell = ''
    } else cell += char
  }
  cells.push(cell)
  return cells
}

/** Whether a tab-separated cell is all in quotes, and so read as what they hold. */
function readsAsQuoted(cell: string): boolean {
  const text = cell.trim()
  return text.length >= 2 && text.startsWith('"') && text.endsWith('"')
}

/** A tab-separated cell, out of the quotes a spreadsheet put round the whole of it. */
function unquoted(cell: string): string {
  return readsAsQuoted(cell) ? cell.trim().slice(1, -1).replace(/""/g, '"') : cell
}

/** The header a line makes: its separator, and the name each of its cells is read under. */
function headerOf(line: string): Header {
  const delimiter = delimiterOf(line)
  const cells = cellsOf(line, delimiter)
  return { delimiter, width: cells.length, ...namesOf(cells) }
}

/**
 * The name each header cell is read under, and the names kept.
 *
 * The first cell is the key's and names no attribute. Every other is cleaned,
 * and one that is empty, a second spelling of a name already kept, or past
 * what a track can hold ({@link ATTRIBUTES_MAX}) is read under no name, so its
 * cells are not read at all — a column is one attribute, under the spelling
 * first met (§8.24).
 */
function namesOf(cells: readonly string[]): { names: string[]; columns: string[] } {
  const names = ['']
  const columns: string[] = []
  const seen = new Set<string>()
  for (const cell of cells.slice(1)) {
    const name = cleanAttributeName(cell)
    const key = attributeKey(name)
    const kept = name !== '' && !seen.has(key) && columns.length < ATTRIBUTES_MAX
    if (kept) {
      seen.add(key)
      columns.push(name)
    }
    names.push(kept ? name : '')
  }
  return { names, columns }
}

/** A row of the table, or `null` for one with no key, which describes nothing. */
function rowOf(cells: readonly string[], names: readonly string[]): SampleSheet['rows'][number] | null {
  const key = cells[0].trim()
  if (key === '') return null
  const attributes: Record<string, string> = {}
  const width = Math.min(cells.length, names.length)
  for (let at = 1; at < width; at++) {
    const value = cleanAttributeValue(cells[at])
    if (names[at] !== '' && value !== '') put(attributes, names[at], value)
  }
  return { key, attributes }
}

/** A `#sampleMapping` line's two names, or `null` for a line without two. */
function mappingOf(line: string, table?: Delimiter): [string, string] | null {
  const [a = '', b = ''] = cellsOf(line, lineDelimiter(line, table)).map((cell) => cell.trim())
  return a !== '' && b !== '' ? [a, b] : null
}

/** A `#colors` line — attribute, value or `*`, colour — or `null` for one that cannot be read. */
function colourLineOf(line: string, table?: Delimiter): SheetColour | null {
  const delimiter = lineDelimiter(line, table)
  const cells = cellsOf(line, delimiter)
  // A spreadsheet pads a line with empty cells to the width of the table.
  while (cells.length > 0 && cells[cells.length - 1].trim() === '') cells.pop()
  if (cells.length < 3) return null
  const attribute = cleanAttributeName(cells[0])
  const value = cleanAttributeValue(cells[1])
  // Split at commas, an `r,g,b` out of quotes is three cells of its own.
  const colour = colourOf(delimiter === ',' ? cells.slice(2).join(',') : cells[2])
  return attribute === '' || value === '' || colour === null ? null : { attribute, value, colour }
}

/**
 * A colour as `#rrggbb` in lower case, from the ways a sheet writes one: IGV's
 * `r,g,b`, also as the `rgb(r,g,b)` IGV reads; `#rrggbb`; and `#rgb`. `null`
 * for anything else, a channel past 255 included.
 */
function colourOf(raw: string): string | null {
  const text = raw.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)
  if (hex !== null) {
    const digits = hex[1].length === 3 ? hex[1].replace(/./g, (digit) => digit + digit) : hex[1]
    return `#${digits.toLowerCase()}`
  }
  const inner = /^rgb\((.*)\)$/i.exec(text)?.[1] ?? text
  const rgb = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/.exec(inner.trim())
  if (rgb === null) return null
  const channels = rgb.slice(1).map(Number)
  if (channels.some((channel) => channel > 255)) return null
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

/** A track or a map a sheet may describe. */
export interface SheetTarget {
  /** What the caller knows it by; the key it is given under in {@link SheetMatch.assigned}. */
  id: string
  /** Its file's path or address, as opened; an entry after `::`, a query and a fragment are read past. */
  file: string
  /** The name it is shown under. */
  name: string
}

/** What a sheet gives to what is open, and what of it found nothing. */
export interface SheetMatch {
  /** Each matched target's id → the attributes its row gives. */
  assigned: Map<string, Attributes>
  /** How many of the sheet's rows matched at least one target: named it, directly or through the mapping. */
  rowsMatched: number
  /** The keys of the rows that matched nothing, in the sheet's order. */
  unmatched: string[]
}

/**
 * What each target takes from a sheet: a track or a map, matched by its file
 * first and by its name after (§8.24).
 *
 * A row's key is compared, trimmed and without regard to case, with the forms
 * of a target, closest first: its file's path; its file name, read past a
 * `?query`, a `#fragment` and a `::` entry, and decoded where an address
 * percent-encodes it; that name without its last suffix; that name without all
 * of them; and then the name it is shown under. The file first because it is
 * what the sheet's writer had in hand, where a name is this session's; without
 * its suffixes because a portal's table lists `ENCFF979PWH` and the file is
 * `ENCFF979PWH.bigWig`. The closest form wins — `K562_CTCF.rep2` over
 * `K562_CTCF` for `K562_CTCF.rep2.bw`, whatever their order — and of two rows
 * naming a target by the same form, the one higher in the sheet. A target no
 * row names directly is joined through `#sampleMapping`, either way round of a
 * pair and by the same forms in the same order; a row naming a target directly
 * wins over one the mapping joins it to.
 *
 * Every target a row names takes its attributes: a sheet keyed by cell line
 * describes every track of that line. A row counts as matched when its key
 * names a target here, directly or through the mapping, even where that target
 * took a closer or an earlier row, so that *matches nothing here* is said only
 * of a row naming nothing that is open: the row whose key has a typo, or whose
 * file was never loaded.
 */
export function matchSheet(sheet: SampleSheet, targets: readonly SheetTarget[]): SheetMatch {
  // The row each key names: the first, since a later row of the same key is
  // never the one taken.
  const first = new Map<string, number>()
  sheet.rows.forEach((row, at) => {
    const key = keyOf(row.key)
    if (!first.has(key)) first.set(key, at)
  })
  const pairs = sheet.mapping.map(([a, b]) => [keyOf(a), keyOf(b)] as const)
  /** The row a rank of forms names directly, the highest in the sheet. */
  const direct = (forms: readonly string[]): number | undefined => {
    let found: number | undefined
    for (const form of forms) {
      const at = first.get(form)
      if (at !== undefined && (found === undefined || at < found)) found = at
    }
    return found
  }
  /** The row the first `#sampleMapping` pair naming one of these forms joins them to. */
  const mapped = (forms: readonly string[]): number | undefined => {
    for (const [a, b] of pairs) {
      const at = (forms.includes(a) ? first.get(b) : undefined) ?? (forms.includes(b) ? first.get(a) : undefined)
      if (at !== undefined) return at
    }
    return undefined
  }
  const assigned = new Map<string, Attributes>()
  const named = new Set<string>()
  for (const target of targets) {
    const ranks = formsOf(target)
    const forms = ranks.flat()
    for (const form of forms) if (first.has(form)) named.add(form)
    for (const [a, b] of pairs) {
      if (forms.includes(a) && first.has(b)) named.add(b)
      if (forms.includes(b) && first.has(a)) named.add(a)
    }
    const at = closest(ranks, direct) ?? closest(ranks, mapped)
    if (at !== undefined) assigned.set(target.id, sheet.rows[at].attributes)
  }
  const unmatched = sheet.rows.filter((row) => !named.has(keyOf(row.key))).map((row) => row.key)
  return { assigned, rowsMatched: sheet.rows.length - unmatched.length, unmatched }
}

/** The row the closest rank of forms finds, or `undefined` where none finds one. */
function closest(
  ranks: ReadonlyArray<readonly string[]>,
  find: (forms: readonly string[]) => number | undefined,
): number | undefined {
  for (const forms of ranks) {
    const at = find(forms)
    if (at !== undefined) return at
  }
  return undefined
}

/**
 * The forms a sheet may name a target by, as keys, in ranks, closest first:
 * its file's path; its file name, as written and decoded; that name without its
 * last suffix; without all of them; and its name. A form already in a closer
 * rank is not repeated, and an empty one is none.
 */
function formsOf(target: SheetTarget): string[][] {
  // The file before a `::` entry, as `ui/labels.ts` splits a URI, and before a
  // fragment and a query, which name the request for a file and not the file.
  const cut = target.file.indexOf('::')
  const path = (cut < 0 ? target.file : target.file.slice(0, cut)).split('#')[0].split('?')[0].trim()
  const own = path.split(/[\\/]/).pop() ?? ''
  const names = [own]
  try {
    names.push(decodeURIComponent(own))
  } catch {
    // A `%` that begins no escape: the name as written is the only one.
  }
  const ranks = [
    [path],
    names,
    names.map((each) => withoutSuffix(each, each.lastIndexOf('.'))),
    names.map((each) => withoutSuffix(each, each.indexOf('.'))),
    [target.name],
  ]
  const seen = new Set<string>()
  return ranks.map((rank) => {
    const fresh: string[] = []
    for (const form of rank.map(keyOf)) {
      if (form === '' || seen.has(form)) continue
      seen.add(form)
      fresh.push(form)
    }
    return fresh
  })
}

/** A file name up to the dot at `dot`; none where the dot is missing or starts the name. */
function withoutSuffix(name: string, dot: number): string {
  return dot > 0 ? name.slice(0, dot) : ''
}

/**
 * A key or a form as compared: trimmed, in one case and one Unicode form, so
 * `k562` in a sheet is `K562` on a file, and an accented name a Mac wrote
 * decomposed is the one typed composed.
 */
function keyOf(text: string): string {
  return text.normalize('NFC').trim().toLowerCase()
}

/**
 * A table of attributes as a sample sheet in IGV's layout, so a sheet goes out
 * and comes back in, and IGV reads it (§8.24).
 *
 * `#sampleTable`; a header of `ID` and the columns; a line per row, its key
 * then each column's value or nothing; and, only where there are colours,
 * `#colors` and a line per colour, written `r,g,b` as IGV documents it. The
 * caller chooses the keys and the columns — the table keys by file name.
 *
 * One line a row and one cell a value: a tab or a line break inside a key or a
 * value is written as a space. A row whose key is empty is left out, since
 * nothing could read it back; a key starting with `#` is written after a
 * space, so that neither this nor IGV reads its line as a comment; and a cell
 * that would read back as quoted is quoted, so that it reads back as itself.
 * {@link parseSampleSheet} gives back the same columns, rows and colours — a
 * row with no value as a row with no attributes.
 */
export function sheetText(options: {
  columns: readonly string[]
  rows: ReadonlyArray<{ key: string; attributes: Attributes | undefined }>
  colours?: readonly SheetColour[]
}): string {
  const { columns } = namesOf(['', ...options.columns])
  const lines = ['#sampleTable', ['ID', ...columns].map(cellText).join('\t')]
  for (const row of options.rows) {
    const key = cellText(row.key.trim())
    if (key === '') continue
    const values = columns.map((column) => cellText(cleanAttributeValue(attributeOf(row.attributes, column) ?? '')))
    lines.push([lineStart(key), ...values].join('\t'))
  }
  const colours = (options.colours ?? []).flatMap(colourText)
  if (colours.length > 0) lines.push('#colors', ...colours)
  return `${lines.join('\n')}\n`
}

/** A cell as written: on one line, and quoted where it would otherwise read back out of its own quotes. */
function cellText(text: string): string {
  const one = text.replace(/[\t\r\n]+/g, ' ')
  return readsAsQuoted(one) ? `"${one.replace(/"/g, '""')}"` : one
}

/** A line's first cell, after a space where it starts with `#` and would make the line a comment. */
function lineStart(cell: string): string {
  return cell.startsWith('#') ? ` ${cell}` : cell
}

/** A colour's line under `#colors`, with the colour as IGV's `r,g,b`; none for one that is not a colour. */
function colourText(colour: SheetColour): string[] {
  const attribute = cleanAttributeName(colour.attribute)
  const value = cleanAttributeValue(colour.value)
  const hex = colourOf(colour.colour)
  if (attribute === '' || value === '' || hex === null) return []
  const rgb = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(',')
  return [[lineStart(cellText(attribute)), cellText(value), rgb].join('\t')]
}
