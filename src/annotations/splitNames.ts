/**
 * Splitting names into attributes (§8.24, *Split the names*).
 *
 * Most names that carry anything carry it between separators —
 * `G2_4DNFILLAMSTE_compartments`, `K562_CTCF_rep1` — and what each piece means
 * is the one thing a name does not say. So nothing here guesses it. The names
 * are cut where the reader's switches say, each position is a column the
 * reader names, and all that is worked out is what can be seen without knowing
 * what a piece means: how many pieces the names have, which names do not fit
 * that, and which columns say nothing a name does not.
 *
 * Pure: the preview the dialog draws, the switches it starts with, and the
 * attributes *add* writes. Which names are split — the ticked tracks' or every
 * track's, their names or their files' — and where the attributes go are the
 * dialog's.
 */

import {
  ATTRIBUTES_MAX,
  attributeKey,
  cleanAttributeName,
  cleanAttributeValue,
  put,
  type Attributes,
} from './attributes'

/**
 * The separators a name can be split at, each a switch, in the order the
 * preview offers them: the four that names are written with.
 */
export const SEPARATORS = ['_', '-', '.', ' '] as const

/** One of {@link SEPARATORS}. */
export type Separator = (typeof SEPARATORS)[number]

/**
 * What each separator cuts at. The space cuts at any white space, since a tab
 * or a no-break space in a name is drawn as a space and read as one.
 */
const CUTS: Readonly<Record<Separator, RegExp>> = { _: /_/, '-': /-/, '.': /\./, ' ': /\s/ }

/** One column of the preview: a value per name (undefined for a misfit or an empty piece). */
export interface SplitColumn {
  /** One per name, in the names' order. */
  values: Array<string | undefined>
  /**
   * The value differs on every name that fits: an identifier, which starts unticked.
   *
   * At least two values and no two alike, empty pieces aside: strictly every
   * one, and over as few as two names, where `isIdentifier` asks nine in ten
   * over five. That rule chooses what is drawn unasked across a session; this
   * one only what starts unticked in a preview the reader sees whole, where
   * three accessions on three tracks are as plainly an identifier as thirty on
   * thirty.
   */
  identifier: boolean
  /**
   * The same value on every name that fits: says nothing, starts unticked.
   *
   * One value or none, empty pieces aside: a suffix every file has, a word
   * every track shares, or a column of nothing at all. A single value is
   * constant and not an identifier, so the two flags never stand together.
   */
  constant: boolean
}

/** What splitting a set of names would write, before anything is. */
export interface SplitPreview {
  /** How many pieces most names fall into; 0 when there are no names. */
  width: number
  /** A column per piece, `width` of them, in the order the pieces stand in the names. */
  columns: SplitColumn[]
  /** The indices of the names that fall into a different number of pieces than most: listed, given no values. */
  misfits: number[]
}

/**
 * Split names at any of the separators given.
 *
 * Every separator is a cut, a run of them too: `a__b` is `a`, an empty piece
 * and `b`. Taking the run as one cut would move every piece after it a column
 * to the left — `K562__rep1` is a name of the `K562_CTCF_rep1` scheme with its
 * target left out, and its `rep1` belongs under the others' — so an empty
 * piece is kept as a position and given no value (an empty value is no value).
 * A name is trimmed before it is cut, so a stray space at either end is not a
 * piece, and each piece is a value as {@link cleanAttributeValue} keeps one.
 *
 * The width is the number of pieces most names have, and on a tie the larger,
 * so that the scheme saying more is the one previewed; a reader after the other
 * ticks its tracks and splits again. A name with any other number is a misfit,
 * listed and given no value in any column: which of its pieces is the
 * biosample is exactly the guess this does not make. With no separator
 * switched on, every name is one piece.
 */
export function splitNames(names: readonly string[], separators: readonly Separator[]): SplitPreview {
  const pattern = patternOf(separators)
  const pieces = names.map((name) => (pattern === null ? [name.trim()] : name.trim().split(pattern)))
  const width = widthOf(pieces)
  const misfits = pieces.flatMap((each, at) => (each.length === width ? [] : [at]))
  const columns: SplitColumn[] = []
  for (let column = 0; column < width; column++) {
    columns.push(columnOf(pieces.map((each) => (each.length === width ? valueOf(each[column]) : undefined))))
  }
  return { width, columns, misfits }
}

/**
 * The separators that occur in at least half the names, in SEPARATORS' order: the switches a preview starts with.
 *
 * Half and not every name, so that one name of another scheme does not switch
 * off the separator all the others are written with; half and not any name, so
 * that the hyphen in one cell line's name (`HAP-1_CTCF` among `K562_CTCF`s)
 * does not cut that name into a misfit. A name is trimmed first, as
 * {@link splitNames} trims it, so a space at either end switches nothing on.
 */
export function separatorsIn(names: readonly string[]): Separator[] {
  if (names.length === 0) return []
  const trimmed = names.map((name) => name.trim())
  return SEPARATORS.filter((separator) => {
    const holding = trimmed.filter((name) => CUTS[separator].test(name)).length
    return holding * 2 >= trimmed.length
  })
}

/**
 * A preview's columns as attributes for each name, given each column's attribute name or null for a column left out.
 *
 * What *add* writes, a record per name in the names' order. A column's name is
 * cleaned as every attribute's is, and one left blank leaves its column out as
 * `null` does, as does a column past the end of `names`. Two columns given one
 * name — whatever its spelling, since it is one attribute — give each name the
 * first of their values it holds, so one fills the other's gaps and neither
 * overwrites. Each value is cleaned again, so that no empty one is written:
 * merged onto a track, an empty value would take that attribute away.
 *
 * `undefined` for a name that gains nothing — a misfit always — so that the
 * caller writes nothing to its track rather than an empty record. The rest go
 * onto each track's own as a sheet's do (`mergeAttributes`): a value of a name
 * the track holds is replaced, and its other attributes stay.
 */
export function splitAttributes(
  preview: SplitPreview,
  names: ReadonlyArray<string | null>,
): Array<Attributes | undefined> {
  const given = preview.columns.map((_, column) => cleanAttributeName(names[column] ?? ''))
  const count = preview.columns.length === 0 ? 0 : preview.columns[0].values.length
  return Array.from({ length: count }, (_, at) => {
    const out: Record<string, string> = {}
    const seen = new Set<string>()
    for (let column = 0; column < preview.columns.length && seen.size < ATTRIBUTES_MAX; column++) {
      const name = given[column]
      const value = cleanAttributeValue(preview.columns[column].values[at])
      if (name === '' || value === '') continue
      const key = attributeKey(name)
      if (seen.has(key)) continue
      seen.add(key)
      put(out, name, value)
    }
    return seen.size === 0 ? undefined : out
  })
}

/** One pattern for every separator switched on; `null` for none, which cuts nothing. */
function patternOf(separators: readonly Separator[]): RegExp | null {
  const on = SEPARATORS.filter((separator) => separators.includes(separator))
  return on.length === 0 ? null : new RegExp(on.map((separator) => CUTS[separator].source).join('|'))
}

/** The number of pieces most names have, the larger on a tie; 0 for no names. */
function widthOf(pieces: ReadonlyArray<readonly string[]>): number {
  const names = new Map<number, number>()
  for (const each of pieces) names.set(each.length, (names.get(each.length) ?? 0) + 1)
  let width = 0
  let most = 0
  for (const [count, held] of names) {
    if (held > most || (held === most && count > width)) {
      width = count
      most = held
    }
  }
  return width
}

/** A piece as a value: cleaned, and no value at all when that leaves it empty. */
function valueOf(piece: string): string | undefined {
  const value = cleanAttributeValue(piece)
  return value === '' ? undefined : value
}

/** A column of values, with what it says before the reader names it. */
function columnOf(values: Array<string | undefined>): SplitColumn {
  const held = values.filter((value): value is string => value !== undefined)
  const distinct = new Set(held).size
  return { values, identifier: held.length >= 2 && distinct === held.length, constant: distinct <= 1 }
}
