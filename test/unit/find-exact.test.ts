/**
 * ⌘F's search: a sequence, exactly, on both strands (§8.8).
 *
 * Not the motif search with its options set, and the difference is what is
 * pinned here: every letter means itself — an `N` finds an `N`, where the
 * motif's `N` is any base — and a code for several bases is refused with the
 * place that takes one. The reference implementation is `String.indexOf`, over
 * the sequence and over its reverse complement, which is the plainest statement
 * of "where does this string read" there is.
 */

import { describe, expect, it } from 'vitest'

import { FIND_MAX_LENGTH, compileFind, findExact, findOverlap, isFindRefusal, type FindQuery } from '@/annotations/find'

const bytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0))

function compiled(text: string): FindQuery {
  const query = compileFind(text)
  if (isFindRefusal(query)) throw new Error(query.reason)
  return query
}

/** Every start of `query` in `text`, overlapping ones included: indexOf, walked. */
function starts(text: string, query: string): number[] {
  const out: number[] = []
  for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + 1)) out.push(at)
  return out
}

function reverseComplement(text: string): string {
  const pairs: Record<string, string> = { A: 'T', C: 'G', G: 'C', T: 'A', N: 'N' }
  return text
    .split('')
    .reverse()
    .map((c) => pairs[c])
    .join('')
}

describe('compileFind', () => {
  it('takes what is typed or pasted: spaces, digits, lower case, U, a FASTA header', () => {
    expect(compiled('gat ta\nca 12').text).toBe('GATTACA')
    expect(compiled('>x\nACGU').text).toBe('ACGT')
  })

  it('knows a palindrome, which is found once rather than twice', () => {
    expect(compiled('GAATTC').palindrome).toBe(true)
    expect(compiled('GATTACA').palindrome).toBe(false)
    expect(String.fromCharCode(...compiled('GATTACA').reverse)).toBe('TGTAATC')
  })

  it('refuses a code for several bases, naming the task that takes one', () => {
    const refused = compileFind('GATRC')
    expect(isFindRefusal(refused) && refused.reason).toMatch(/“R” is a code for several bases — Find a motif/)
    const junk = compileFind('GAT*C')
    expect(isFindRefusal(junk) && junk.reason).toMatch(/“\*” is not a base/)
    expect(isFindRefusal(compileFind('  '))).toBe(true)
    expect(isFindRefusal(compileFind('A'.repeat(FIND_MAX_LENGTH + 1)))).toBe(true)
  })
})

describe('findExact', () => {
  it('finds every place a string reads, overlapping ones, against indexOf', () => {
    // A small deterministic generator over A C G T and the odd N.
    let state = 7
    const next = (): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 2 ** 32
    }
    for (let round = 0; round < 200; round++) {
      const text = Array.from({ length: 300 }, () => 'ACGTN'[Math.floor(next() * (next() < 0.05 ? 5 : 4))]).join('')
      const query = Array.from({ length: 1 + Math.floor(next() * 4) }, () => 'ACGT'[Math.floor(next() * 4)]).join('')
      const one = findExact(bytes(text), compiled(query), { bothStrands: false })
      expect(one.hits.map((hit) => hit.start), `${query} in round ${round}`).toEqual(starts(text, query))
      const both = findExact(bytes(text), compiled(query), { bothStrands: true })
      const reverse = reverseComplement(query)
      const want =
        reverse === query
          ? starts(text, query).map((at) => [at, 0])
          : [...starts(text, query).map((at) => [at, 1]), ...starts(text, reverse).map((at) => [at, -1])].sort(
              (a, b) => a[0] - b[0] || b[1] - a[1],
            )
      expect(both.hits.map((hit) => [hit.start, hit.strand]), `${query} both, round ${round}`).toEqual(want)
    }
  })

  it('reads case as nothing, and an N only as an N', () => {
    const text = bytes('aaGATTACAaaNNNNgattaca')
    expect(findExact(text, compiled('GATTACA'), { bothStrands: false }).hits.map((hit) => hit.start)).toEqual([2, 15])
    expect(findExact(text, compiled('NNN'), { bothStrands: false }).hits.map((hit) => hit.start)).toEqual([11, 12])
    // An N in the reference is not an A.
    expect(findExact(bytes('ANA'), compiled('AAA'), { bothStrands: false }).hits).toEqual([])
  })

  it('reports a palindrome once, strand 0, and a forward-only one as forward', () => {
    expect(findExact(bytes('TTGAATTCTT'), compiled('GAATTC'), { bothStrands: true }).hits).toEqual([{ start: 2, end: 8, strand: 0 }])
    expect(findExact(bytes('TTGAATTCTT'), compiled('GAATTC'), { bothStrands: false }).hits).toEqual([{ start: 2, end: 8, strand: 1 }])
  })

  it('stops at its limit, and says so only where there was more', () => {
    const text = bytes('ATATATAT')
    const capped = findExact(text, compiled('AT'), { bothStrands: false, limit: 2 })
    expect(capped).toEqual({ hits: [{ start: 0, end: 2, strand: 1 }, { start: 2, end: 4, strand: 1 }], truncated: true })
    expect(findExact(text, compiled('AT'), { bothStrands: false, limit: 4 }).truncated).toBe(false)
    // With no room at all, a look for one more.
    expect(findExact(text, compiled('AT'), { bothStrands: false, limit: 0 })).toEqual({ hits: [], truncated: true })
    expect(findExact(text, compiled('GG'), { bothStrands: false, limit: 0 })).toEqual({ hits: [], truncated: false })
  })

  it('places a window’s hits on its sequence, and says how far a window must reach past its end', () => {
    expect(findExact(bytes('xxGATC'), compiled('GATC'), { bothStrands: false, offset: 100 }).hits).toEqual([
      { start: 102, end: 106, strand: 1 },
    ])
    expect(findOverlap(compiled('GATTACA'))).toBe(6)
  })
})
