/**
 * A track named by its address alone, and what its name says it is.
 *
 * Two readers need the same guess. The loader puts a placeholder row on screen
 * while a file's bytes are read, under the card and colour its name suggests;
 * and a workspace written by a script rather than by the app may name a track by
 * its address and nothing else — `"tracks": ["ATAC.bw"]` — which is read here
 * into the row the app would have written for that file freshly opened: the
 * kind its name suggests, the next colour of the palette, under the map, drawn.
 * The bytes then decide, as they do for any file (§8.3).
 */

import { isStructureName } from './g3d'
import { cleanLabel } from './names'
import { splitIndexFragment } from './sidecar'
import { ANNOTATION_PALETTE } from './store'
import {
  defaultStyle,
  placementOn,
  type AnnotationCard,
  type AnnotationKind,
  type StoredEntry,
} from './types'
import { canonicalUrl } from '../sources/rewrite'

/**
 * What a file's *name* suggests it is.
 *
 * A guess, and only ever used for the placeholder row while the bytes are being
 * read: §8.3 makes the content decide, and it corrects this a moment later. It
 * exists at all because a row that says "reading…" under the wrong colour and
 * the wrong height is a row that jumps when it lands.
 */
export function guessOf(name: string): { card: AnnotationCard; kind: AnnotationKind } {
  if (/\.bedpe(\.b?gz)?$/i.test(name)) return { card: 'overlay', kind: 'pairs' }
  if (/\.(interact|biginteract|longrange|longtabix)(\.b?gz)?$/i.test(name)) {
    return { card: 'overlay', kind: 'pairs' }
  }
  if (/\.(bw|bigwig)(\.b?gz)?$/i.test(name)) return { card: 'linear', kind: 'track' }
  if (/\.(bdg|bedgraph|wig)(\.b?gz)?$/i.test(name)) return { card: 'linear', kind: 'track' }
  if (/\.(bedmethyl|bigmethyl)(\.b?gz)?$/i.test(name)) return { card: 'linear', kind: 'track' }
  if (/\.(fa|fasta|fna|fas)(\.b?gz)?$/i.test(name)) return { card: 'linear', kind: 'sequence' }
  if (/\.2bit$/i.test(name)) return { card: 'linear', kind: 'sequence' }
  if (/\.(gtf|gff3?)(\.b?gz)?$/i.test(name)) return { card: 'linear', kind: 'gtf' }
  if (/\.(genepred|genepredext|refflat)(\.txt)?(\.b?gz)?$/i.test(name)) {
    return { card: 'linear', kind: 'gtf' }
  }
  if (/\.vcf(\.b?gz)?$/i.test(name)) return { card: 'linear', kind: 'variants' }
  if (/\.(bigbarchart|barchart)(\.b?gz)?$/i.test(name)) return { card: 'linear', kind: 'barchart' }
  // UCSC publishes both as a bare `.txt.gz`, so the name is the tell (§8.22) —
  // in the plural too, as `browse/route.ts` reads it: `Yeast_cytobands.txt`.
  if (/cytoband(s|ideo)?(\.txt)?(\.b?gz)?$/i.test(name)) return { card: 'linear', kind: 'ideogram' }
  // STAR's table, a junctions BED, leafcutter's `.junc` (§8.23).
  if (/(sj\.out\.tab|junctions?\.bed|\.junc)(\.b?gz)?$/i.test(name)) {
    return { card: 'linear', kind: 'junctions' }
  }
  if (/\.bam$/i.test(name)) return { card: 'linear', kind: 'alignments' }
  // WashU's g3d, text or container, and Dip-C's `.3dg` which is the same text
  // with the haplotype folded into the chromosome's name (§25).
  if (isStructureName(name)) return { card: 'structure', kind: 'structure' }
  return { card: 'linear', kind: 'segments' }
}

/**
 * The rows a workspace tab's `tracks` hold, with every entry that is an address
 * read into a row (see the header) and every other entry left as it was — the
 * store's own guard checks those, as it checks any stored row.
 *
 * A string that is not an address — empty, or blank — is dropped. An id is
 * minted for each addressed row that no row of the tab already holds, and its
 * colour is the first of the palette no row of the tab is using, as a track
 * added to the open tab is given.
 */
export function readTracks(value: unknown): StoredEntry[] {
  const entries: unknown[] = Array.isArray(value) ? value : []
  const taken = new Set<string>()
  const used = new Set<string>()
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) continue
    const row = entry as { id?: unknown; style?: { colour?: unknown } }
    if (typeof row.id === 'string') taken.add(row.id)
    if (typeof row.style?.colour === 'string') used.add(row.style.colour)
  }
  let minted = 0
  let count = entries.length
  const rows: StoredEntry[] = []
  for (const entry of entries) {
    if (typeof entry !== 'string') {
      rows.push(entry as StoredEntry)
      continue
    }
    const trimmed = canonicalUrl(entry.trim())
    if (trimmed === '') continue
    let id: string
    do {
      minted += 1
      id = `addressed-${minted}`
    } while (taken.has(id))
    taken.add(id)
    const colour =
      ANNOTATION_PALETTE.find((each) => !used.has(each)) ??
      ANNOTATION_PALETTE[count++ % ANNOTATION_PALETTE.length]
    used.add(colour)
    rows.push(addressedEntry(trimmed, id, colour))
  }
  return rows
}

/** The row for one address: see the header. */
export function addressedEntry(url: string, id: string, colour: string): StoredEntry {
  const { address, index } = splitIndexFragment(url)
  const name = address.split('/').pop() ?? address
  const guess = guessOf(name)
  return {
    id,
    card: guess.card,
    kind: guess.kind,
    label: cleanLabel(name),
    source: { kind: 'remote', name, url: address, ...(index === undefined ? {} : { index }) },
    visible: true,
    placement: placementOn('bottom'),
    style: defaultStyle(guess.kind, colour),
  }
}
