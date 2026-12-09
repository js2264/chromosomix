/**
 * Track attributes (§8.24): what a track or a map *is*, as names and values.
 *
 * `biosample: K562`, `target: CTCF`, `stage: 30m`. Text on both sides and
 * nothing more — no types, no units, no hierarchy — because everything a reader
 * does with one (sees it, sorts by it, colours, groups or ticks by it) needs
 * only that two values are the same or are not.
 *
 * Pure: the rules every surface shares — how a raw value is cleaned, how two
 * spellings of a name are one name, what order values are listed in, which
 * attributes are drawn until the reader says, what colour a value is drawn in,
 * and how a name is made from a template. The settings that remember the
 * reader's choices are `attributeSettings.ts`; the sample sheet is
 * `sampleSheet.ts`; splitting names into pieces is `splitNames.ts`.
 */

/** A track's or a map's attributes: each name, as first spelled, to its value. */
export type Attributes = Readonly<Record<string, string>>

/** The longest name kept; longer is cut (§8.24). */
export const ATTRIBUTE_NAME_MAX = 64
/** The longest value kept; longer is cut. */
export const ATTRIBUTE_VALUE_MAX = 200
/** How many attributes one track or map holds; past it, the rest are not kept. */
export const ATTRIBUTES_MAX = 64

/**
 * The softer palette every attribute but the one the tracks are coloured by
 * draws its values in: ColorBrewer's *Set2*, light enough to read as a label's
 * colour and not a track's, so one blue does not mean GM12878 in one column and
 * CTCF in the next.
 */
export const SOFT_PALETTE = [
  '#66c2a5',
  '#fc8d62',
  '#8da0cb',
  '#e78ac3',
  '#a6d854',
  '#ffd92f',
  '#e5c494',
  '#b3b3b3',
] as const

/**
 * The form two spellings of one name share.
 *
 * `Biosample` and `biosample` are one attribute: a sample sheet written by one
 * person and a store's column written by another agree on what they mean long
 * before they agree on a capital letter.
 */
export function attributeKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** A name as kept: one line, trimmed, cut to {@link ATTRIBUTE_NAME_MAX}. */
export function cleanAttributeName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, ATTRIBUTE_NAME_MAX).trim()
}

/**
 * A value as kept: one line, trimmed, cut to {@link ATTRIBUTE_VALUE_MAX}.
 *
 * One line because a value is written into a cell and into a tab-separated
 * file, where a tab or a newline inside it would be a second cell or a second
 * row. Numbers and booleans are written as text, since a store's JSON may carry
 * a replicate as `1`; anything else is no value.
 */
export function cleanAttributeValue(raw: unknown): string {
  const text =
    typeof raw === 'string'
      ? raw
      : typeof raw === 'number' && Number.isFinite(raw)
        ? String(raw)
        : typeof raw === 'boolean'
          ? String(raw)
          : ''
  return text.replace(/[\t\r\n]+/g, ' ').trim().slice(0, ATTRIBUTE_VALUE_MAX).trim()
}

/**
 * Attributes out of anything: a workspace, a store row, a hub — every one a file
 * a stranger can write.
 *
 * Empty names and empty values are dropped (an empty value is no value), a
 * second spelling of a name already held is dropped, and past
 * {@link ATTRIBUTES_MAX} the rest are. `undefined` when nothing is left, so a
 * row that holds none has no field at all rather than an empty one.
 */
export function cleanAttributes(raw: unknown): Attributes | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const out: Record<string, string> = {}
  const seen = new Set<string>()
  for (const [rawName, rawValue] of Object.entries(raw as Record<string, unknown>)) {
    if (seen.size >= ATTRIBUTES_MAX) break
    const name = cleanAttributeName(rawName)
    const value = cleanAttributeValue(rawValue)
    if (name === '' || value === '') continue
    const key = attributeKey(name)
    if (seen.has(key)) continue
    seen.add(key)
    put(out, name, value)
  }
  return seen.size === 0 ? undefined : out
}

/**
 * `out[name] = value`, as an own property whatever the name.
 *
 * A name is text a sheet or a workspace can hold, `__proto__` included; assigned
 * with `=` that one name sets the object's prototype and is not kept.
 */
export function put<T>(out: Record<string, T>, name: string, value: T): void {
  Object.defineProperty(out, name, { value, enumerable: true, writable: true, configurable: true })
}

/** The value of `name` on these attributes, whatever its spelling there. */
export function attributeOf(attributes: Attributes | undefined, name: string): string | undefined {
  if (attributes === undefined) return undefined
  // Its own properties only: `toString` is on every object, and an attribute
  // called that is a name a reader can type.
  if (Object.prototype.hasOwnProperty.call(attributes, name)) return attributes[name]
  const key = attributeKey(name)
  for (const [own, value] of Object.entries(attributes)) {
    if (attributeKey(own) === key) return value
  }
  return undefined
}

/**
 * These attributes with `name` set to `value`, or taken away by an empty one.
 *
 * A name already held keeps the spelling it had — a column of the table is one
 * attribute however each cell's writer capitalised it.
 */
export function withAttribute(
  attributes: Attributes | undefined,
  name: string,
  value: string,
): Attributes | undefined {
  const clean = cleanAttributeName(name)
  if (clean === '') return attributes
  const key = attributeKey(clean)
  const kept = cleanAttributeValue(value)
  const out: Record<string, string> = {}
  let placed = false
  for (const [own, held] of Object.entries(attributes ?? {})) {
    if (attributeKey(own) === key) {
      placed = true
      if (kept !== '') put(out, own, kept)
      continue
    }
    put(out, own, held)
  }
  if (!placed && kept !== '' && Object.keys(out).length < ATTRIBUTES_MAX) put(out, clean, kept)
  return Object.keys(out).length === 0 ? undefined : out
}

/**
 * `over`'s values written onto `base`: a value of a name `base` holds replaces
 * it, and `base`'s other attributes stay — what a sample sheet does to a track.
 */
export function mergeAttributes(
  base: Attributes | undefined,
  over: Attributes | undefined,
): Attributes | undefined {
  let out = base
  for (const [name, value] of Object.entries(over ?? {})) out = withAttribute(out, name, value)
  return out
}

/**
 * These attributes with `name` renamed to `to`, or merged into `to` if held.
 *
 * Renamed where it stands: the table lists its columns in the order the tracks
 * hold them, and a column renamed is the same column, not a new one at the end.
 * Merged, the value `to` held already stays.
 */
export function renameAttribute(
  attributes: Attributes | undefined,
  name: string,
  to: string,
): Attributes | undefined {
  if (attributeOf(attributes, name) === undefined) return attributes
  const key = attributeKey(name)
  const target = cleanAttributeName(to)
  const targetKey = attributeKey(target)
  const merged = targetKey !== key && Object.keys(attributes ?? {}).some((own) => attributeKey(own) === targetKey)
  const out: Record<string, string> = {}
  for (const [own, held] of Object.entries(attributes ?? {})) {
    if (attributeKey(own) !== key) put(out, own, held)
    else if (!merged && target !== '') put(out, target, held)
  }
  return Object.keys(out).length === 0 ? undefined : out
}

/**
 * Every attribute name held, once each, spelled and ordered as first met.
 *
 * The table's columns and the card's list: first met means in the Tracks
 * card's order, then each track's own order, which is the order its source gave
 * them — a store's columns as the store lists them, a sheet's as its header.
 */
export function attributeNames(holders: ReadonlyArray<Attributes | undefined>): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  for (const attributes of holders) {
    for (const name of Object.keys(attributes ?? {})) {
      const key = attributeKey(name)
      if (seen.has(key)) continue
      seen.add(key)
      names.push(name)
    }
  }
  return names
}

/** One value of an attribute, and how many hold it. */
export interface AttributeValue {
  value: string
  count: number
}

/** The values `name` takes over these holders, in the legend's order, with their counts. */
export function valuesOf(holders: ReadonlyArray<Attributes | undefined>, name: string): AttributeValue[] {
  const counts = new Map<string, number>()
  for (const attributes of holders) {
    const value = attributeOf(attributes, name)
    if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => naturalCompare(a.value, b.value))
}

const COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'variant' })

/**
 * The legend's order: numbers by value, text in order with the numbers inside it
 * read as numbers — `5m` before `10m`, `rep2` before `rep10` — and numbers
 * before text.
 *
 * A sort by character would list a time course `0m, 10m, 120m, 15m, 5m`, which
 * is the order nobody means.
 */
export function naturalCompare(a: string, b: string): number {
  const x = numberOf(a)
  const y = numberOf(b)
  if (x !== null && y !== null) return x - y || COLLATOR.compare(a, b)
  if (x !== null) return -1
  if (y !== null) return 1
  return COLLATOR.compare(a, b)
}

function numberOf(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

/**
 * Whether these values name each holder rather than describe it: nine in ten
 * different, over five holders or more — §8.12's rule for a metadata column.
 *
 * An accession or a replicate's file name is information, and drawn as a strip
 * it is twelve colours saying twelve things are twelve things.
 */
export function isIdentifier(values: readonly AttributeValue[]): boolean {
  const held = values.reduce((sum, each) => sum + each.count, 0)
  return held >= 5 && values.length >= held * 0.9
}

/** How many attributes are drawn until the reader chooses. */
export const DEFAULT_DRAWN = 3

/**
 * The attributes drawn until the reader chooses (§8.24): those with two values
 * or more that are not an identifier, at most {@link DEFAULT_DRAWN}, in the
 * table's order.
 *
 * One value everywhere says nothing a column could; an identifier says nothing
 * a name does not.
 */
export function defaultDrawn(holders: ReadonlyArray<Attributes | undefined>): string[] {
  const drawn: string[] = []
  for (const name of attributeNames(holders)) {
    if (drawn.length >= DEFAULT_DRAWN) break
    const values = valuesOf(holders, name)
    if (values.length >= 2 && !isIdentifier(values)) drawn.push(name)
  }
  return drawn
}

/**
 * Every value's colour, for one attribute.
 *
 * A pinned colour is the value's own — picked on the card, or given when the
 * tracks were coloured by it. Every other value takes the palette's colour at
 * its place in the legend's order, so a colour picked for one value changes no
 * other: the fourth value is the palette's fourth colour whatever the first was
 * given. One whose place falls on a colour pinned to another value takes the
 * first colour no value holds, so a picked blue does not reappear on the value
 * whose blue it was. The attribute the tracks are coloured by draws from the
 * tracks' own palette (§8.1), every other from {@link SOFT_PALETTE}: the
 * caller says which, since the tracks' palette is the store's.
 */
export function valueColours(
  values: readonly string[],
  pinned: Readonly<Record<string, string>>,
  palette: readonly string[],
): Map<string, string> {
  const taken = new Set(Object.values(pinned).map((colour) => colour.toLowerCase()))
  const colours: Array<string | null> = values.map((value, at) => {
    if (Object.prototype.hasOwnProperty.call(pinned, value)) return pinned[value]
    const own = palette[at % palette.length]
    return taken.has(own.toLowerCase()) ? null : own
  })
  // The values whose place fell on a pinned colour, each given the first
  // colour no value holds yet — or, the palette spent, its place's own.
  colours.forEach((colour, at) => {
    if (colour !== null) return
    const held = new Set(colours.flatMap((each) => (each === null ? [] : [each.toLowerCase()])))
    colours[at] = palette.find((each) => !held.has(each.toLowerCase())) ?? palette[at % palette.length]
  })
  return new Map(values.map((value, at) => [value, colours[at] as string]))
}

/** The pieces of a template: text, and `{attribute}` placeholders. */
type Piece = { kind: 'text'; text: string } | { kind: 'field'; name: string }

function piecesOf(template: string): Piece[] {
  const pieces: Piece[] = []
  const pattern = /\{([^{}]+)\}/g
  let at = 0
  for (let match = pattern.exec(template); match !== null; match = pattern.exec(template)) {
    if (match.index > at) pieces.push({ kind: 'text', text: template.slice(at, match.index) })
    pieces.push({ kind: 'field', name: match[1].trim() })
    at = match.index + match[0].length
  }
  if (at < template.length) pieces.push({ kind: 'text', text: template.slice(at) })
  return pieces
}

/** The attribute names a template asks for, other than `{name}` and `{file}`. */
export function templateFields(template: string): string[] {
  return piecesOf(template)
    .filter((piece): piece is { kind: 'field'; name: string } => piece.kind === 'field')
    .map((piece) => piece.name)
    .filter((name) => name !== 'name' && name !== 'file')
}

/** A template read as a tree: its text, its fields, and the brackets that hold fields. */
type TemplateNode =
  | { kind: 'text'; text: string }
  | { kind: 'field'; name: string }
  | { kind: 'group'; open: string; close: string; nodes: TemplateNode[] }

/** The brackets a template's text can hold a field in, each to the one that closes it. */
const BRACKETS = new Map([
  ['(', ')'],
  ['[', ']'],
])

/** `node` added to `nodes`, a text beside a text joined to it. */
function add(nodes: TemplateNode[], node: TemplateNode): void {
  const last = nodes[nodes.length - 1]
  if (node.kind === 'text' && last?.kind === 'text') nodes[nodes.length - 1] = { kind: 'text', text: last.text + node.text }
  else nodes.push(node)
}

/**
 * The template's tree: a bracket opened in its text and closed later holds what
 * is between, if a field is among it. Brackets around text alone are text, and
 * so is a bracket never closed or one that closes nothing.
 */
function treeOf(template: string): TemplateNode[] {
  const stack: Array<{ open: string; nodes: TemplateNode[] }> = [{ open: '', nodes: [] }]
  const top = (): { open: string; nodes: TemplateNode[] } => stack[stack.length - 1]
  for (const piece of piecesOf(template)) {
    if (piece.kind === 'field') {
      add(top().nodes, piece)
      continue
    }
    for (const char of piece.text) {
      if (BRACKETS.has(char)) {
        stack.push({ open: char, nodes: [] })
      } else if (stack.length > 1 && BRACKETS.get(top().open) === char) {
        const group = stack.pop() as { open: string; nodes: TemplateNode[] }
        if (group.nodes.some((node) => node.kind !== 'text')) {
          add(top().nodes, { kind: 'group', open: group.open, close: char, nodes: group.nodes })
        } else {
          add(top().nodes, { kind: 'text', text: group.open + textOf(group.nodes) + char })
        }
      } else {
        add(top().nodes, { kind: 'text', text: char })
      }
    }
  }
  while (stack.length > 1) {
    const group = stack.pop() as { open: string; nodes: TemplateNode[] }
    add(top().nodes, { kind: 'text', text: group.open })
    for (const node of group.nodes) add(top().nodes, node)
  }
  return stack[0].nodes
}

/** The text of these nodes alone, their fields left out. */
function textOf(nodes: readonly TemplateNode[]): string {
  return nodes.map((node) => (node.kind === 'text' ? node.text : '')).join('')
}

/**
 * A name made from a template (§8.24): `{target} · {biosample}` on a track
 * holding both is `CTCF · K562`.
 *
 * `{name}` is the name the track has and `{file}` its file's; any other
 * `{…}` is an attribute, whatever its spelling. An attribute the track does not
 * hold is an empty piece, and the separator beside it goes with it — `CTCF`,
 * not `CTCF · ` — so one template names a set of tracks that do not all hold
 * the same attributes. Brackets around pieces go with them when every piece
 * inside is empty: `{target} ({biosample})` is `CTCF` on a track holding no
 * biosample, not `CTCF)`, and `(K562)` on one holding no target. The empty
 * string when nothing is left; the caller keeps the name the track had.
 */
export function renderTemplate(
  template: string,
  attributes: Attributes | undefined,
  own: { name: string; file: string },
): string {
  // A template of text alone is a name like any other.
  if (!piecesOf(template).some((piece) => piece.kind === 'field')) return template.replace(/\s+/g, ' ').trim()
  const valueOf = (node: TemplateNode): string => {
    if (node.kind === 'text') return ''
    if (node.kind === 'group') {
      const inner = said(node.nodes)
      return inner === '' ? '' : node.open + inner + node.close
    }
    return node.name === 'name' ? own.name : node.name === 'file' ? own.file : (attributeOf(attributes, node.name) ?? '')
  }
  const said = (nodes: readonly TemplateNode[]): string => {
    const pieces = nodes.flatMap((node, at) => (node.kind === 'text' ? [] : [at]))
    let out = ''
    for (const at of pieces) {
      const value = valueOf(nodes[at])
      if (value === '') continue
      // The separator is the text just before this piece, and only between two
      // pieces that both say something: an empty piece takes its own with it.
      const before = nodes[at - 1]
      if (out !== '' && before !== undefined && before.kind === 'text') out += before.text
      out += value
    }
    if (out === '') return ''
    return textOf(nodes.slice(0, pieces[0])) + out + textOf(nodes.slice(pieces[pieces.length - 1] + 1))
  }
  return said(treeOf(template)).replace(/\s+/g, ' ').trim()
}
