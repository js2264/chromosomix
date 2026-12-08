/**
 * What a hub's tracks are, as their attributes (§8.24, §24.10).
 *
 * A hub says what each of its files is twice: in a stanza's own `metadata`
 * line, and in the `subGroups` a composite sorts its subtracks by. A hub is
 * written for UCSC's browser and read here second, so both are held to UCSC's
 * trackDb format as its documentation states it (the trackDb settings library)
 * and as kent reads it (`trackDbCustom.c`, `hui.c`):
 *
 * - **`metadata name=value …`** — split at whitespace outside double quotes, a
 *   value with spaces wrapped in them, each word cut at its first `=`, and a
 *   word starting with `#` ending the line;
 * - **`subGroupN group Title tag=Label …`** on the composite — split at
 *   whitespace, so an underscore in a title or a label is a space, and read
 *   whatever N is;
 * - **`subGroups group=tag …`** on a subtrack, whose parent may be a view whose
 *   parent is the composite that declares the groups.
 */

import { describe, expect, it } from 'vitest'

import { parseTrackDb, readHub } from '@/state/hub'
import { storeFromText } from '@/state/store'
import type { StoreEntry, StoreFile } from '@/state/store'

const HUB_URL = 'https://lab.example.org/tfbsHub/hub.txt'
const TRACKDB_URL = 'https://lab.example.org/tfbsHub/hg38/trackDb.txt'

/**
 * A composite by view, in the shape UCSC's documentation gives one: the
 * composite declares the groups (one over a continued line, as the
 * documentation recommends for long ones, and one numbered past nine), a view
 * stanza under it holds the subtracks, and each subtrack says where it sits.
 * One subtrack is in an `include`d file, as a large hub splits itself up, and
 * beside the composite are a contact map and a track that says nothing of
 * itself.
 */
const FILES: Record<string, string> = {
  [HUB_URL]: `hub tfbsHub
shortLabel TFBS
longLabel Transcription factor binding, by view
genomesFile genomes.txt
email somebody@example.org
`,
  'https://lab.example.org/tfbsHub/genomes.txt': `genome hg38
trackDb hg38/trackDb.txt
`,
  [TRACKDB_URL]: `track tfbs
compositeTrack on
shortLabel TFBS
longLabel Transcription factor ChIP-seq, by view
subGroup1 view Views PK=Peaks SIG=Signals
subGroup2 cellType Cell_Type K562=K562 HepG2=HepG2 \\
    GM12878=GM12878_(Tier_1)
subGroup3 factor Factor CTCF=CTCF POL2=Pol_II
subGroup10 rep Replicate rep1=Replicate_1 rep2=Replicate_2
dimensions dimX=cellType dimY=factor
sortOrder cellType=+ factor=+ view=+
type bigWig
visibility full

    track tfbsViewSIG
    shortLabel Signal
    view SIG
    parent tfbs
    visibility full

        track k562Ctcf
        parent tfbsViewSIG on
        shortLabel K562 CTCF
        bigDataUrl k562Ctcf.bw
        type bigWig
        subGroups view=SIG cellType=K562 factor=CTCF rep=rep1
        metadata differentiation="10 hour" treatment=X donor=A lab=Snyder

        track gm12878Pol2
        parent tfbsViewSIG on
        shortLabel GM12878 Pol II
        bigDataUrl gm12878Pol2.bw
        type bigWig
        subGroups view=SIG cellType=GM12878 factor=POL2 rep=rep2

    track tfbsViewPK
    shortLabel Peaks
    view PK
    parent tfbs
    visibility dense

include peaks.txt

track contacts
shortLabel K562 contacts
bigDataUrl k562.hic
type hic
metadata cellType=K562 assay=in_situ_Hi-C lab="Aiden Lab"

track genes
shortLabel Genes
bigDataUrl genes.bb
type bigBed 12
`,
  'https://lab.example.org/tfbsHub/hg38/peaks.txt': `track helaCtcfPeaks
parent tfbsViewPK on
shortLabel HeLa CTCF peaks
bigDataUrl helaCtcf.bb
type bigNarrowPeak
subGroups view=PK cellType=HeLa_S3 factor=CTCF stage=late_G1
`,
}

function reader(files: Record<string, string>): (url: string) => Promise<string | null> {
  return async (url) => files[url] ?? null
}

async function hub(): Promise<StoreFile> {
  const store = await readHub(HUB_URL, FILES[HUB_URL], reader(FILES))
  if (store === null) throw new Error('the hub did not read')
  return store
}

/** A one-file hub over these track stanzas, which reads with nothing fetched. */
async function oneFileHub(stanzas: string): Promise<StoreFile> {
  const text = `hub edge\nshortLabel Edge cases\nuseOneFile on\n\ngenome hg38\n\n${stanzas}`
  const store = await readHub('https://lab.example.org/edge/hub.txt', text, async () => null)
  if (store === null) throw new Error('the hub did not read')
  return store
}

function entryNamed(entries: readonly StoreEntry[], label: string): StoreEntry {
  const found = entries.find((entry) => entry.label === label)
  if (found === undefined) throw new Error(`no entry called ${label}: ${entries.map((e) => e.label).join(', ')}`)
  return found
}

describe('metadata, as UCSC writes it', () => {
  it('takes a pair at a time, a quoted value with its spaces and without its quotes', () => {
    // The example UCSC's own documentation gives for the setting…
    const [track] = parseTrackDb('track a\nmetadata cellType=K562 antibody=CTCF lab="Broad Institute"\n')
    expect(track.metadata).toEqual([
      ['cellType', 'K562'],
      ['antibody', 'CTCF'],
      ['lab', 'Broad Institute'],
    ])
    // …and one whose quoted value comes first, so that the pairs after it are
    // found only if its quotes are where the word ends.
    const [other] = parseTrackDb('track b\nmetadata differentiation="10 hour" treatment=X donor=A lab=Snyder\n')
    expect(other.metadata).toEqual([
      ['differentiation', '10 hour'],
      ['treatment', 'X'],
      ['donor', 'A'],
      ['lab', 'Snyder'],
    ])
  })

  it('keeps a value as written, cut from its name at the first `=` only', () => {
    // An underscore is a space in a subgroup's words, which cannot be quoted. A
    // metadata value can be, so an underscore in one is the author's own.
    const [track] = parseTrackDb(
      'track a\nmetadata treatment=EtOH_0.02pct protocol=https://lab.example.org/p?id=7 "cell line"=K562\n',
    )
    expect(track.metadata).toEqual([
      ['treatment', 'EtOH_0.02pct'],
      ['protocol', 'https://lab.example.org/p?id=7'],
      // kent splits a quoted name the same way, and the quotes come off it too.
      ['cell line', 'K562'],
    ])
  })

  it('passes over a name with no value, and stops at a word starting with #', () => {
    const [track] = parseTrackDb('track a\nmetadata orphan cellType=K562 # antibody=CTCF lab=Snyder\n')
    expect(track.metadata).toEqual([['cellType', 'K562']])
  })
})

describe('subgroups, under what their composite declares', () => {
  it('reads the declarations, an underscore in a title or a label read as a space', () => {
    const tracks = parseTrackDb(FILES[TRACKDB_URL])
    const composite = tracks.find((track) => track.track === 'tfbs')!
    // Its last tag is on the continued line, which is where a long one goes.
    expect(composite.declaredSubGroups?.get('cellType')).toEqual({
      title: 'Cell Type',
      labels: new Map([
        ['K562', 'K562'],
        ['HepG2', 'HepG2'],
        ['GM12878', 'GM12878 (Tier 1)'],
      ]),
    })
    // A tag is what a subtrack names and its label what a reader sees, and in
    // UCSC's own example of a view, the line above, the two differ.
    expect(composite.declaredSubGroups?.get('view')?.labels.get('SIG')).toBe('Signals')
    // The number orders the lines and names nothing: a tenth is read like a first.
    expect(composite.declaredSubGroups?.get('rep')?.title).toBe('Replicate')
    const sub = tracks.find((track) => track.track === 'k562Ctcf')!
    expect(sub.subGroups).toEqual([
      ['view', 'SIG'],
      ['cellType', 'K562'],
      ['factor', 'CTCF'],
      ['rep', 'rep1'],
    ])
  })

  it('names each subgroup by its composite’s title and label', async () => {
    const store = await hub()
    expect(entryNamed(store.entries, 'GM12878 Pol II').attributes).toEqual({
      Views: 'Signals',
      'Cell Type': 'GM12878 (Tier 1)',
      Factor: 'Pol II',
      Replicate: 'Replicate 2',
    })
  })

  it('finds the composite through the view a subtrack hangs under', async () => {
    const store = await hub()
    const row = entryNamed(store.entries, 'K562 CTCF')
    // The subtrack's parent is the view, which declares nothing…
    expect(row.fields?.['group']).toBe('tfbsViewSIG')
    // …and the composite over the view is what names its groups.
    expect(row.attributes?.['Views']).toBe('Signals')
    expect(row.attributes?.['Cell Type']).toBe('K562')
  })

  it('calls a group or a tag the composite does not declare by its own name', async () => {
    const store = await hub()
    // In an included file, too: the composite is found across the include.
    expect(entryNamed(store.entries, 'HeLa CTCF peaks').attributes).toEqual({
      Views: 'Peaks',
      // A tag the declaration does not list, under the group's title…
      'Cell Type': 'HeLa S3',
      Factor: 'CTCF',
      // …and a group no line declares at all, its underscores read as spaces as
      // a declared one's would be.
      stage: 'late G1',
    })
  })
})

describe('the row a hub track becomes', () => {
  it('lists the metadata first and the subgroups after, each in the order written', async () => {
    const store = await hub()
    const attributes = entryNamed(store.entries, 'K562 CTCF').attributes
    expect(attributes).toEqual({
      differentiation: '10 hour',
      treatment: 'X',
      donor: 'A',
      lab: 'Snyder',
      Views: 'Signals',
      'Cell Type': 'K562',
      Factor: 'CTCF',
      Replicate: 'Replicate 1',
    })
    expect(Object.keys(attributes ?? {})).toEqual([
      'differentiation',
      'treatment',
      'donor',
      'lab',
      'Views',
      'Cell Type',
      'Factor',
      'Replicate',
    ])
  })

  it('keeps the first of a name met twice, whatever its spelling', async () => {
    const store = await oneFileHub(`track chip
compositeTrack on
shortLabel ChIP
subGroup1 factor Factor CTCF=CTCF
type bigWig

    track chipCtcfHa
    parent chip on
    shortLabel CTCF-HA
    bigDataUrl https://lab.example.org/data/ctcfHa.bw
    type bigWig
    metadata factor=CTCF-HA donor=A donor=B
    subGroups factor=CTCF
`)
    // `factor` from the metadata and *Factor* from the composite are one
    // attribute (§8.24), and the metadata came first.
    expect(entryNamed(store.entries, 'CTCF-HA').attributes).toEqual({ factor: 'CTCF-HA', donor: 'A' })
  })

  it('lets a pair with no value hold no name against a later one', async () => {
    const store = await oneFileHub(`track bare
shortLabel Bare
bigDataUrl https://lab.example.org/data/bare.bw
type bigWig
metadata cellType= lab=""
subGroups cellType=K562
`)
    expect(entryNamed(store.entries, 'Bare').attributes).toEqual({ cellType: 'K562' })
  })

  it('gives a contact map its attributes as well', async () => {
    const store = await hub()
    const map = entryNamed(store.entries, 'K562 contacts')
    expect(map.kind).toBe('map')
    expect(map.attributes).toEqual({ cellType: 'K562', assay: 'in_situ_Hi-C', lab: 'Aiden Lab' })
  })

  it('adds no field where there is nothing to say', async () => {
    const store = await hub()
    expect(entryNamed(store.entries, 'Genes')).not.toHaveProperty('attributes')
    // A db hub with no sequence of its own opens its genome row on a track's
    // header (§24.10) — K562 CTCF's here — and the row is the assembly all the
    // same, not that track.
    const genome = entryNamed(store.entries, 'hg38')
    expect(genome.uri).toBe(entryNamed(store.entries, 'K562 CTCF').uri)
    expect(genome).not.toHaveProperty('attributes')
    const [plain] = parseTrackDb('track plain\nbigDataUrl plain.bw\ntype bigWig\n')
    expect(plain).not.toHaveProperty('metadata')
    expect(plain).not.toHaveProperty('subGroups')
    expect(plain).not.toHaveProperty('declaredSubGroups')
  })

  it('reaches the store a pasted hub becomes, its quotes intact through the one-file road', async () => {
    const result = await storeFromText(`hub pasted
shortLabel Pasted hub

genome hg38

track chip
compositeTrack on
shortLabel ChIP
subGroup1 cellType Cell_Type K562=K562
type bigWig

    track chipK562
    parent chip on
    shortLabel K562
    bigDataUrl https://lab.example.org/data/k562.bw
    type bigWig
    metadata treatment="10 hour" lab=Snyder
    subGroups cellType=K562
`)
    if (!result.ok) throw new Error(`refused: ${result.message}`)
    expect(entryNamed(result.store.entries, 'K562').attributes).toEqual({
      treatment: '10 hour',
      lab: 'Snyder',
      'Cell Type': 'K562',
    })
  })
})
