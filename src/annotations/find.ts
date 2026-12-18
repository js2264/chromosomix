/**
 * Finding a sequence exactly, on both strands: what ⌘F looks for (§8.8).
 *
 * *Find a motif* (`annotations/motif.ts`, a task of the Analysis panel) asks a
 * question about a consensus — IUPAC codes, mismatches, a density — and answers
 * it as a job, with a price, a provenance and two lanes. This asks the question
 * a text editor's find asks: **where is this string**, exactly, now, in the
 * sequence as it reads on screen — edits and all — with the next one a key
 * away. So it is its own matcher and not the motif's with options set: the
 * alphabet is `A C G T` and `N`, and every letter means itself. An `N` in the
 * query finds an `N` in the reference — a run of them is how an assembly gap
 * is found — where the motif's `N` is a wildcard; and a reference `R` is found
 * by no query, since no exact string reads `R`.
 *
 * Case means nothing, as it means nothing to the motif search: a soft-masked
 * repeat is lower-case for a reason the reader can see in the lane, and is
 * searched like any other stretch. `U` is `T`, in the query and the reference.
 *
 * Pure: bytes in, hits out. The worker walks a reference with it, through the
 * edit where there is one (`annotations.worker.ts`'s `find`).
 */

/** Upper case, `U` as `T`, for every byte: the one table both sides are read through. */
const FOLD = ((): Uint8Array => {
  const table = new Uint8Array(256)
  for (let byte = 0; byte < 256; byte++) table[byte] = byte
  for (let byte = 0x61; byte <= 0x7a; byte++) table[byte] = byte - 0x20
  table[0x55] = 0x54
  table[0x75] = 0x54
  return table
})()

/** The complement of a query letter: `A`↔`T`, `C`↔`G`, `N` itself. */
const COMPLEMENT: Record<string, string> = { A: 'T', C: 'G', G: 'C', T: 'A', N: 'N' }

/**
 * The longest query: ten kilobases. Not a limit of the scan, which stops on the
 * first letter that differs, but of what a find is for — a construct, an
 * amplicon, a stretch copied from a paper; longer than this is an alignment.
 */
export const FIND_MAX_LENGTH = 10_000

/**
 * The most hits a find reports. A search for `GATC` in yeast is forty thousand
 * places and one for `A` six million; a lane of the first is still a picture and
 * an arrow can still walk it, and past this many the answer is *type more*.
 */
export const FIND_HIT_LIMIT = 10_000

/** A query, compiled: its letters, its reverse complement, and whether they are one. */
export interface FindQuery {
  /** Upper case, `A C G T N`. */
  text: string
  forward: Uint8Array
  reverse: Uint8Array
  /** Reads the same on both strands, so a hit is reported once (strand `0`). */
  palindrome: boolean
}

/**
 * The query as typed or pasted, or why it is not one.
 *
 * Whitespace and digits go, as a GenBank record's numbering and a FASTA's line
 * breaks do, and a `>` line with them; what is left must be `A C G T U N`.
 * The other IUPAC codes are refused with the place to take them: a code is a
 * consensus, and a consensus is *Find a motif*'s.
 */
export function compileFind(typed: string): FindQuery | { reason: string } {
  const text = typed
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('>'))
    .join('')
    .replace(/[\s\d]+/g, '')
    .toUpperCase()
    .replace(/U/g, 'T')
  if (text === '') return { reason: 'Type or paste a sequence to find.' }
  if (text.length > FIND_MAX_LENGTH) {
    return { reason: `${text.length.toLocaleString()} bases is longer than a find takes (${FIND_MAX_LENGTH.toLocaleString()}).` }
  }
  const bad = /[^ACGTN]/.exec(text)
  if (bad !== null) {
    return /[RYSWKMBDHV]/.test(bad[0])
      ? { reason: `Find matches A, C, G, T and N exactly; “${bad[0]}” is a code for several bases — Find a motif takes those.` }
      : { reason: `“${bad[0]}” is not a base.` }
  }
  const reverse = text
    .split('')
    .reverse()
    .map((letter) => COMPLEMENT[letter])
    .join('')
  return {
    text,
    forward: Uint8Array.from(text, (letter) => letter.charCodeAt(0)),
    reverse: Uint8Array.from(reverse, (letter) => letter.charCodeAt(0)),
    palindrome: reverse === text,
  }
}

/** Whether what {@link compileFind} returned is a refusal. */
export function isFindRefusal(value: FindQuery | { reason: string }): value is { reason: string } {
  return 'reason' in value
}

/** One place, `[start, end)`, and the strand it reads on: `0` for a palindrome found on both. */
export interface FoundAt {
  start: number
  end: number
  strand: 1 | -1 | 0
}

/** Whether `query` reads at `from` of `bases`, letter for letter. */
function readsAt(bases: Uint8Array, query: Uint8Array, from: number): boolean {
  for (let k = 0; k < query.length; k++) {
    if (FOLD[bases[from + k]] !== query[k]) return false
  }
  return true
}

/**
 * Every place the query reads in `bases`, overlapping ones too, in order of
 * position and the forward strand first at a shared one — the order a lane
 * wants and the arrows walk. `offset` is added to each, so a window of a
 * sequence answers in the sequence's coordinates. Stops at `limit`, and says
 * whether it did.
 */
export function findExact(
  bases: Uint8Array,
  query: FindQuery,
  options: { bothStrands: boolean; limit?: number; offset?: number },
): { hits: FoundAt[]; truncated: boolean } {
  const hits: FoundAt[] = []
  const length = query.forward.length
  if (length === 0 || bases.length < length) return { hits, truncated: false }
  const limit = options.limit ?? FIND_HIT_LIMIT
  const offset = options.offset ?? 0
  const both = options.bothStrands && !query.palindrome
  const forwardStrand: 0 | 1 = options.bothStrands && query.palindrome ? 0 : 1
  const first = query.forward[0]
  const firstBack = query.reverse[0]
  const last = bases.length - length
  for (let at = 0; at <= last; at++) {
    const head = FOLD[bases[at]]
    if (head === first && readsAt(bases, query.forward, at)) {
      if (hits.length >= limit) return { hits, truncated: true }
      hits.push({ start: at + offset, end: at + length + offset, strand: forwardStrand })
    }
    if (both && head === firstBack && readsAt(bases, query.reverse, at)) {
      if (hits.length >= limit) return { hits, truncated: true }
      hits.push({ start: at + offset, end: at + length + offset, strand: -1 })
    }
  }
  return { hits, truncated: false }
}

/** How many bases a window must carry past its end so a hit across a seam is found by one window. */
export function findOverlap(query: FindQuery): number {
  return Math.max(0, query.forward.length - 1)
}
