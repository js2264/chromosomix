/**
 * A window across a circle's origin, read off another rung of its `.mcool`.
 *
 * What this holds is `ori` (§8.15) on a map whose block comes from a sibling
 * rung — the first read of a map opened at a ladder's root, every refine of a
 * zoom, every map of a deck. Each of them names a rung, and the worker carries
 * the window onto it from the open map's bins. Carried with the conversion
 * written for a window inside the file, which holds an end past a sequence at
 * that sequence's end, the window across the origin — past the end by
 * construction — came back as the half of the circle before the junction:
 * 465 bins of E. coli at 5 kb where the circle is 929, its origin at the edge of
 * the picture rather than in the middle. `crossWrapped` carries it a lap at a
 * time.
 *
 * The oracle is the rung's own square for the sequence, read the ordinary way
 * and rolled to open where the window does: turned round the circle, that
 * square is what a reader should see, and nothing else. Run against the real
 * files for the reason `cross-resolution.test.ts` gives — a constructed file has
 * the bin table the arithmetic predicts — and these two do not: E. coli's last
 * bin is short at every rung, and the yeast file's circle is the last of
 * eighteen sequences, so a bin past its end is past the file's.
 *
 * The worker module cannot be imported into a test (`crossRung`'s note in
 * `worker/reader.worker.ts`), so this composes the three steps it takes for a
 * wrapped read naming a rung: the sequence's extent carried with
 * `crossResolution`, the window with `crossWrapped`, the block read with
 * `readWrapped`.
 */

import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { crossResolution } from '@/metacooler/coords'
import { MetaCooler } from '@/metacooler/MetaCooler'
import { parseMetacoolerRange } from '@/metacooler/range'
import { LocalFileSource } from '@/sources/LocalFileSource'
import type { Extent } from '@/types'
import type { WorkerRequest } from '@/worker/protocol'
import { crossWrapped, needsWrapping } from '@/worker/wrap'
import { readWrapped, type WrapEnv } from '@/worker/wrappedMatrix'

const demo = (rel: string): string => decodeURIComponent(new URL(`../../demo/${rel}`, import.meta.url).pathname)

const ECOLI = demo('ecoli/Ecoli.mcool')
const YEAST = demo('yeast-mpneumoniae/Yeast_mpneumoniae_G2M.mcool')

interface Rungs {
  open: MetaCooler
  rung: MetaCooler
}

async function withRungs<T>(file: string, open: number, rung: number, body: (rungs: Rungs) => Promise<T>): Promise<T> {
  const source = await LocalFileSource.open(file)
  const a = await MetaCooler.open(`${file}::resolutions/${open}`, source)
  const b = await MetaCooler.open(`${file}::resolutions/${rung}`, source)
  try {
    return await body({ open: a, rung: b })
  } finally {
    a.close()
    b.close()
  }
}

/**
 * `ori`'s window on a sequence whose origin is its first base, written as
 * `Session.centreOnOrigin` writes it and read as the region box reads it: half
 * a lap after the origin round to half a lap before, one base short of a lap.
 */
function oriFrame(mc: MetaCooler, name: string): Extent {
  const length = mc.coords.contigLengths[mc.chromnames.indexOf(name)]
  const from = Math.ceil(length / 2) % length
  const to = (from - 1 + length) % length
  return parseMetacoolerRange(mc, `${name}:${from}-${to}`, undefined, [name]).extent
}

/** The window and the sequence on the rung, as the worker carries them there. */
function carried({ open, rung }: Rungs, name: string, window: Extent): { rows: Extent; wrap: Extent } {
  const across = (extent: Extent): Extent => crossResolution(open.coords, rung.coords, extent)
  const sequence = open.extent(name)
  const wrap = across(sequence)
  return { rows: crossWrapped(window, sequence, wrap, across), wrap }
}

/** The worker's environment for a read at the file's own bins. */
const BINS: WrapEnv = {
  planFor: () => null,
  snap: (extent) => extent,
  hint: () => '',
  throwIfCancelled: () => {},
}

function request(rows: Extent): Extract<WorkerRequest, { kind: 'matrix' }> {
  return { id: 1, kind: 'matrix', rows }
}

/** The sequence's own square at the rung, rolled to open `start` bins in. */
async function rolled(mc: MetaCooler, wrap: Extent, start: number): Promise<Float32Array> {
  const square = await mc.matrix({ rows: wrap, cols: wrap })
  const lap = wrap[1] - wrap[0]
  const out = new Float32Array(lap * lap)
  for (let r = 0; r < lap; r++) {
    const i = (start + r) % lap
    for (let c = 0; c < lap; c++) out[r * lap + c] = square.values[i * lap + ((start + c) % lap)]
  }
  return out
}

/** How many cells of two equal-sized blocks differ. */
function differing(a: Float32Array, b: Float32Array): number {
  let n = 0
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) n += 1
  return n
}

const suite = existsSync(ECOLI) && existsSync(YEAST) ? describe : describe.skip

suite('a window across the origin, on another rung', () => {
  // Opened at the root of E. coli's ladder, the map is 2 kb and its first read
  // the 5 kb rung — the case the regression was reported on.
  it('frames the whole circle with the origin in the middle', async () => {
    await withRungs(ECOLI, 2000, 5000, async (rungs) => {
      const name = 'NC_000913.3'
      const frame = oriFrame(rungs.open, name)
      expect(frame).toEqual([1160, 3482])

      const { rows, wrap } = carried(rungs, name, frame)
      expect(wrap).toEqual(rungs.rung.extent(name))
      // What the plain conversion made of it: the half before the junction.
      expect(crossResolution(rungs.open.coords, rungs.rung.coords, frame)).toEqual([464, 929])
      expect(rows).toEqual([464, 1394])
      expect(needsWrapping(rows, wrap)).toBe(true)

      const block = await readWrapped(rungs.rung, request(rows), rows, rows, wrap, BINS)
      const lap = wrap[1] - wrap[0]
      expect([block.nrows, block.ncols]).toEqual([lap, lap])
      expect(block.rowExtent).toEqual([464, 464 + lap])
      expect(differing(block.values, await rolled(rungs.rung, wrap, rows[0] - wrap[0]))).toBe(0)
      // The sequence's first bin, its origin, in the middle cell of the block.
      expect(lap - (rows[0] - wrap[0])).toBe(Math.ceil(lap / 2))
    })
  })

  it('frames it at a coarser rung still', async () => {
    await withRungs(ECOLI, 2000, 10000, async (rungs) => {
      const name = 'NC_000913.3'
      const { rows, wrap } = carried(rungs, name, oriFrame(rungs.open, name))
      const lap = wrap[1] - wrap[0]
      expect(rows[1] - rows[0]).toBeGreaterThanOrEqual(lap)
      const block = await readWrapped(rungs.rung, request(rows), rows, rows, wrap, BINS)
      expect([block.nrows, block.ncols]).toEqual([lap, lap])
      expect(differing(block.values, await rolled(rungs.rung, wrap, rows[0] - wrap[0]))).toBe(0)
      expect(Math.abs(lap - (rows[0] - wrap[0]) - lap / 2)).toBeLessThanOrEqual(1)
    })
  })

  // The circle as the last of eighteen sequences, coarser and finer: the
  // second is a refine, which reads a finer rung than the open map.
  for (const [open, rung] of [
    [1000, 4000],
    [2000, 1000],
  ]) {
    it(`frames a circle at the end of its file, ${open / 1000} kb onto ${rung / 1000} kb`, async () => {
      await withRungs(YEAST, open, rung, async (rungs) => {
        const name = 'Mpneumo'
        const frame = oriFrame(rungs.open, name)
        const { rows, wrap } = carried(rungs, name, frame)
        expect(wrap).toEqual(rungs.rung.extent(name))
        const lap = wrap[1] - wrap[0]
        expect(rows[1] - rows[0]).toBeGreaterThanOrEqual(lap)
        expect(needsWrapping(rows, wrap)).toBe(true)
        // The plain conversion stopped at the file's last bin.
        expect(crossResolution(rungs.open.coords, rungs.rung.coords, frame)[1]).toBe(wrap[1])

        const block = await readWrapped(rungs.rung, request(rows), rows, rows, wrap, BINS)
        expect([block.nrows, block.ncols]).toEqual([lap, lap])
        expect(differing(block.values, await rolled(rungs.rung, wrap, rows[0] - wrap[0]))).toBe(0)
        expect(Math.abs(lap - (rows[0] - wrap[0]) - lap / 2)).toBeLessThanOrEqual(1)
      })
    })
  }

  // Panned past the junction and zoomed until the rung changes: the window is
  // wholly on the next lap, which is the sequence's own beginning again.
  it('reads a window on the next lap as the sequence’s beginning', async () => {
    await withRungs(ECOLI, 2000, 5000, async (rungs) => {
      const name = 'NC_000913.3'
      const lap = rungs.open.extent(name)[1]
      const { rows, wrap } = carried(rungs, name, [lap + 100, lap + 300])
      expect(rows).toEqual([wrap[1] + 40, wrap[1] + 120])

      const block = await readWrapped(rungs.rung, request(rows), rows, rows, wrap, BINS)
      const stored = await rungs.rung.matrix({ rows: [40, 120] })
      expect([block.nrows, block.ncols]).toEqual([80, 80])
      expect(differing(block.values, stored.values)).toBe(0)
    })
  })

  it('carries a window inside the sequence exactly as before', async () => {
    await withRungs(ECOLI, 2000, 5000, async (rungs) => {
      const name = 'NC_000913.3'
      const window: Extent = [1000, 1700]
      expect(carried(rungs, name, window).rows).toEqual(
        crossResolution(rungs.open.coords, rungs.rung.coords, window),
      )
    })
  })
})
