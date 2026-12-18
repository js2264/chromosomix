// @dev-feature predict
/**
 * A predicted track as a file (§34.6), read back by the reader this app ships.
 *
 * Every export button on a predicted row used to do nothing at all — silently,
 * in all three formats — because `exportEntry` looks for a stored profile and
 * a prediction has none. So what is pinned here is that a file now comes out,
 * and that it says the right thing:
 *
 * - **the values the lane draws**, through `blendTrack`, out through
 *   `writeBigWig` and back in through `@gmod/bbi`, which is the parser that
 *   draws a loaded track — a writer nobody reads back is a writer that is
 *   wrong (§18.7);
 * - **sparse**: a stretch nobody predicted is absent, not zero, so an importer
 *   gets a track defined exactly where the model has spoken;
 * - **at base resolution**, one interval per base, with no grid imposed on the
 *   way out.
 */

import { describe, expect, it } from 'vitest'

import { BigWig } from '@gmod/bbi'
import { BlobFile } from 'generic-filehandle2'

import { writeBigWig } from '@/analysis/write/bigwig'
import { spansToBedGraph } from '@/analysis/write/bedgraph'
import { blendTrack, spansToIntervals, type HeldWindow } from '@/predict/blend'
import { packHalf } from '@/predict/f16'
import { gridOf } from '@/predict/grid'
import type { Provenance } from '@/analysis/types'

const TRACKS = 2
const grid = gridOf({ input: 16000, output: 2000, offset: 7000 })
const LENGTH = 60_000
const CONTIGS = [{ name: 'I', length: LENGTH }]

/** A window whose track 0 ramps, so a value in the wrong place is visible. */
function ramp(k: number): Uint16Array {
  const out = new Float32Array(TRACKS * grid.output)
  for (let t = 0; t < TRACKS; t++) {
    for (let j = 0; j < grid.output; j++) out[t * grid.output + j] = (t + 1) * 2 + k + j / 4096
  }
  return packHalf(out)
}

function spansOf(windows: readonly number[]): ReturnType<typeof blendTrack> {
  const held: HeldWindow[] = windows.map((k) => ({ k, values: ramp(k) }))
  return blendTrack({
    contig: 'I',
    length: LENGTH,
    grid,
    circular: false,
    tracks: TRACKS,
    track: 0,
    scale: 1,
    space: 'cpm',
    units: 'cpm',
    windows: held,
  })
}

const PROVENANCE: Provenance = {
  task: 'predicted',
  taskVersion: 1,
  params: { model: 'Yeast, 29 tracks', track: 'ATAC', units: 'cpm' },
  framing: {
    uri: 'genome.fa',
    label: 'over the reference, where it has been run',
    binsize: 1,
    binsPerCell: 1,
    rows: [0, 0],
    cols: [0, 0],
    balance: false,
    value: '',
    normalise: null,
    level: 'bin',
  },
  app: 'chromosomix 0.0.0-test',
  createdAt: '2026-01-01T00:00:00.000Z',
} as unknown as Provenance

describe('a predicted track written out', () => {
  it('comes back from the bigWig as the values that went in', async () => {
    const spans = spansOf([5, 6])
    expect(spans).toHaveLength(1)
    const blob = await writeBigWig({ contigs: CONTIGS, spans: spansToIntervals(spans) })
    expect(blob.size).toBeGreaterThan(0)

    const file = new BigWig({ filehandle: new BlobFile(blob) })
    await file.getHeader()
    const read = await file.getFeatures('I', spans[0].start, spans[0].end)
    expect(read.length).toBeGreaterThan(0)
    // Every interval is one base, and carries the value the blend made.
    for (const feature of read.slice(0, 200)) {
      expect(feature.end - feature.start).toBe(1)
      expect(feature.score).toBeCloseTo(spans[0].values[feature.start - spans[0].start], 2)
    }
  })

  it('is absent where nothing was predicted, rather than zero', async () => {
    const spans = spansOf([5, 6])
    const blob = await writeBigWig({ contigs: CONTIGS, spans: spansToIntervals(spans) })
    const file = new BigWig({ filehandle: new BlobFile(blob) })
    await file.getHeader()
    // Well before the first window and well after the last: no features at all,
    // not a run of zeros an importer would average into its neighbours.
    expect(await file.getFeatures('I', 0, spans[0].start)).toEqual([])
    expect(await file.getFeatures('I', spans[0].end, LENGTH)).toEqual([])
  })

  it('writes two stretches where a hole lies between them', async () => {
    const spans = spansOf([4, 5, 9, 10])
    expect(spans).toHaveLength(2)
    const blob = await writeBigWig({ contigs: CONTIGS, spans: spansToIntervals(spans) })
    const file = new BigWig({ filehandle: new BlobFile(blob) })
    await file.getHeader()
    // Nothing in the hole, and something either side of it.
    expect((await file.getFeatures('I', spans[0].start, spans[0].end)).length).toBeGreaterThan(0)
    expect(await file.getFeatures('I', spans[0].end, spans[1].start)).toEqual([])
    expect((await file.getFeatures('I', spans[1].start, spans[1].end)).length).toBeGreaterThan(0)
  })

  it('writes a bedGraph line per base, and none for a hole', () => {
    const spans = spansOf([5])
    const text = [...spansToBedGraph(
      spansToIntervals(spans),
      CONTIGS.map((contig) => ({ ...contig, startBin: 0, bins: contig.length })),
      PROVENANCE,
    )].join('')
    const rows = text.split('\n').filter((line) => line !== '' && !line.startsWith('#'))
    expect(rows).toHaveLength(spans[0].end - spans[0].start)
    const [chrom, start, end, value] = rows[0].split('\t')
    expect(chrom).toBe('I')
    expect(Number(end) - Number(start)).toBe(1)
    expect(Number(value)).toBeCloseTo(spans[0].values[0], 2)
    // The provenance rides above it, so a file found later names its maker.
    expect(text).toMatch(/# .*predicted/)
  })

  it('turns a stretch into one interval per base and no more', () => {
    const spans = spansOf([5])
    const intervals = spansToIntervals(spans)
    expect(intervals).toHaveLength(1)
    const width = spans[0].end - spans[0].start
    expect(intervals[0].starts).toHaveLength(width)
    expect(intervals[0].ends).toHaveLength(width)
    expect(intervals[0].values).toHaveLength(width)
    expect(intervals[0].starts[0]).toBe(spans[0].start)
    expect(intervals[0].ends[width - 1]).toBe(spans[0].end)
    // The values are the blend's own array, not a copy that could drift.
    expect(intervals[0].values).toBe(spans[0].values)
  })
})
