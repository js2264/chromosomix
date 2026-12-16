/**
 * A sample of a `.pairs` file's records, held to `pairtools sample` (§3.7).
 *
 * The golden is pairtools 1.1.2's own (`scripts/make_pairs_sample_golden.py`):
 * which records `pairtools sample FRACTION --seed SEED` keeps of the pairs-stats
 * fixture, what `pairtools stats` counts of the file it writes, and CPython's
 * `random.random()` on its own — the generator pairtools draws with. What is
 * held: the generator, draw for draw; the import keeping the very records
 * pairtools keeps, in its order; the counts pairtools makes of them; the map
 * being those records binned and no others, at every rung — one draw summed up
 * the ladder, which §6.5's draw of a binned map is not; the command line
 * keeping the same records, for the map, for `stats` and for the second read
 * Pairs QC makes of them; and about a number of records, which is the share that
 * number is of the file's records — the golden's share as Python works it out,
 * and the records pairtools keeps at it.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterAll, describe, expect, it, vi } from 'vitest'

import { cliCommandFor } from '@/analysis/cliCommand'
import { taskById } from '@/analysis/registry'
import { defaultParams, type AnalysisFraming, type Provenance } from '@/analysis/types'
import { main, parseCommandLine } from '@/cli/main'
import { ViewerError } from '@/errors'
import { getH5 } from '@/h5/bootstrap'
import { binPairs, type BinnedPixels } from '@/pairs/bin'
import { readPairsHeader } from '@/pairs/format'
import { pairsHandle } from '@/pairs/handle'
import { countRecords, importPairs, probePairs } from '@/pairs/import'
import { mcoolNameFor } from '@/pairs/mcoolName'
import {
  checkSample,
  DEFAULT_SAMPLE_SEED,
  pairtoolsSampleCommand,
  parseFraction,
  parseSample,
  percentOf,
  percentText,
  PythonRandom,
  requestPhrase,
  resolveSample,
  sampleFlags,
  samplePhrase,
  sampleSuffix,
  shareOf,
  type PairsSample,
} from '@/pairs/sample'
import { pairtoolsStatsEntries, statText } from '@/pairs/stats'
import { writeMcool } from '@/pairs/write'
import { openMap } from '@/worker/open'
import { BytesSource } from '../support/pairs'

const GOLDEN = resolve(__dirname, '../golden/pairs_sample')
const FIXTURE = resolve(__dirname, '../golden/pairs_stats/sample.pairs.gz')
const RECORDS = 30_300

/** The three draws the golden holds: the app's seed, a typed percentage, a seed of two words. */
const CASES = [
  { fraction: 0.1, seed: 1 },
  { fraction: 0.0558, seed: 0 },
  { fraction: 0.025, seed: 4_294_967_301 },
] as const

/**
 * About a number of records, as the golden asked for it: the share Python made
 * of it over the fixture's records, and the records it was counted against.
 */
const COUNTED = (() => {
  const counts = JSON.parse(readFileSync(resolve(GOLDEN, 'counts.json'), 'utf8')) as Record<
    string,
    { seed: number; records: number; fraction: string }
  >
  const [asked, made] = Object.entries(counts)[0]
  return { records: Number(asked), seed: made.seed, total: made.records, fraction: Number(made.fraction) }
})()

const nameOf = (c: { fraction: number; seed: number }): string => `${c.fraction}-seed${c.seed}`

/** The read ids pairtools kept, in the order it wrote them. */
const goldenIds = (c: { fraction: number; seed: number }): string[] =>
  readFileSync(resolve(GOLDEN, `${nameOf(c)}.ids`), 'utf8').trimEnd().split('\n')

/** pairtools' `.stats` of the file it wrote, as `key → value text`. */
function goldenStats(c: { fraction: number; seed: number }): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of readFileSync(resolve(GOLDEN, `${nameOf(c)}.stats`), 'utf8').split('\n')) {
    if (line === '') continue
    const [key, value] = line.split('\t')
    out.set(key, value)
  }
  return out
}

const fixtureBytes = (): Uint8Array => new Uint8Array(readFileSync(FIXTURE))
const fixtureText = (): string => new TextDecoder().decode(gunzipSync(fixtureBytes()))

/**
 * The file `pairtools sample` wrote, made again from the fixture and the ids it
 * kept: the header, and the records it kept in their order.
 */
function keptText(ids: readonly string[]): string {
  const keep = new Set(ids)
  const lines = fixtureText().split('\n')
  return `${lines.filter((line) => line.startsWith('#') || keep.has(line.split('\t', 1)[0])).filter((line) => line !== '').join('\n')}\n`
}

/** The import's pass over `bytes`, binned at `binSize`, drawing `sample` where one is given. */
async function pass(
  bytes: Uint8Array,
  options: { binSize?: number; sample?: PairsSample; ids?: string[] } = {},
): Promise<BinnedPixels> {
  const source = new BytesSource(bytes)
  const header = await readPairsHeader(source)
  const decoder = new TextDecoder()
  const binned = await binPairs(source, {
    binSize: options.binSize ?? 10_000,
    contigs: header.contigs,
    columns: header.columns,
    ...(options.sample === undefined ? {} : { sample: options.sample }),
    ...(options.ids === undefined
      ? {}
      : {
          onRecord: (line: Uint8Array) => {
            options.ids!.push(decoder.decode(line.subarray(0, line.indexOf(0x09))))
          },
        }),
  })
  if (binned === null) throw new Error('the pass was cancelled')
  return binned
}

const pixelsOf = (table: BinnedPixels): string[] =>
  Array.from(table.bin1, (b1, i) => `${b1}:${table.bin2[i]}:${table.count[i]}`)

describe('CPython’s generator, which pairtools sample draws with', () => {
  it('draws what random.random() draws after random.seed, draw for draw', () => {
    const golden = JSON.parse(readFileSync(resolve(GOLDEN, 'random.json'), 'utf8')) as {
      seeds: Record<string, Record<string, number>>
    }
    // Seeds of one 32-bit word and of two, at the first draws and across the
    // points where MT19937 regenerates its 624 words.
    expect(Object.keys(golden.seeds)).toContain('4294967296')
    for (const [seed, draws] of Object.entries(golden.seeds)) {
      const rng = new PythonRandom(Number(seed))
      const last = Math.max(...Object.keys(draws).map(Number))
      const values: number[] = []
      for (let i = 0; i <= last; i++) values.push(rng.random())
      for (const [at, value] of Object.entries(draws)) {
        expect(values[Number(at)], `seed ${seed}, draw ${at}`).toBe(value)
      }
    }
  })

  it('makes each double of 53 bits, as random() makes it, so every draw is below 1', () => {
    const rng = new PythonRandom(DEFAULT_SAMPLE_SEED)
    for (let i = 0; i < 10_000; i++) {
      const value = rng.random()
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
      expect(Number.isInteger(value * 2 ** 53)).toBe(true)
    }
  })
})

describe('the records a sampled import keeps', () => {
  for (const c of CASES) {
    it(`keeps the records pairtools sample ${c.fraction} --seed ${c.seed} keeps, in its order`, async () => {
      const ids: string[] = []
      const binned = await pass(fixtureBytes(), { sample: c, ids })
      expect(ids).toEqual(goldenIds(c))
      expect(binned.sampled).toEqual({ fraction: c.fraction, seed: c.seed, read: RECORDS, kept: ids.length })
    })

    it(`counts what pairtools stats counts of the file pairtools sample ${c.fraction} --seed ${c.seed} writes`, async () => {
      const binned = await pass(fixtureBytes(), { sample: c })
      const ours = pairtoolsStatsEntries(binned.stats!)
      const theirs = goldenStats(c)
      expect(ours.map(([key]) => key).sort()).toEqual([...theirs.keys()].sort())
      for (const [key, value] of ours) {
        const expected = theirs.get(key)
        if (key === 'summary/complexity_naive' && 'float' in value) {
          // Lambert's W near its branch point, by two implementations — as the
          // whole file's golden allows (`pairs-stats.test.ts`).
          expect(Math.abs(value.float - Number(expected)) / Number(expected), key).toBeLessThan(1e-12)
          continue
        }
        expect(statText(value), key).toBe(expected)
      }
    })
  }

  it('bins those records and no others, at every rung: one draw, summed up the ladder', async () => {
    const c = CASES[0]
    const source = new BytesSource(fixtureBytes())
    const probe = await probePairs(source, async () => null)
    const imported = await importPairs(source, probe, { base: 2_000, rungs: 4, sample: c })
    expect(imported).not.toBeNull()
    const kept = new TextEncoder().encode(keptText(goldenIds(c)))
    for (const size of imported!.rungs) {
      // The file pairtools sample wrote, binned whole at this rung's own size:
      // the same table, so a coarser rung is the finer rung's records summed and
      // never a draw of its own.
      const whole = await pass(kept, { binSize: size })
      const rung = imported!.tables.get(size)!
      expect(pixelsOf(rung), `pixels at ${size}`).toEqual(pixelsOf(whole))
      expect(rung.sum, `sum at ${size}`).toBe(whole.sum)
      expect(rung.sampled, `sample at ${size}`).toEqual(imported!.tables.get(2_000)!.sampled)
    }
  })

  it('draws the same records in the analysis worker’s own mount, handed the binning', async () => {
    // The second mount (§18.3): the reader's binning, sample and all, is what
    // the analysis worker opens the file with, and the map it binds is the
    // reader's — the same records, the same pixels.
    const c = CASES[0]
    const binning = { base: 10_000, rungs: 2, sample: c }
    // A dropped file is read a slice at a time through `FileReaderSync`, which a
    // worker has and Node has not. Stood in for here by one that reads the
    // slices of a file whose bytes are in hand — once the file is mounted, which
    // in Node copies it whole, since a mount that saw a `FileReaderSync` would
    // build the worker's lazy node, which Node's filesystem has no room for.
    const held = new WeakMap<Blob, Uint8Array>()
    let mounted = false
    class HeldFile extends File {
      readonly content: Uint8Array
      constructor(content: Uint8Array, name: string) {
        super([content as BlobPart], name)
        this.content = content
      }
      override async arrayBuffer(): Promise<ArrayBuffer> {
        mounted = true
        return this.content.slice().buffer
      }
      override slice(start = 0, end = this.size): Blob {
        const part = new Blob([this.content.subarray(start, end) as BlobPart])
        held.set(part, this.content.subarray(start, end))
        return part
      }
    }
    class StandIn {
      readAsArrayBuffer(blob: Blob): ArrayBuffer {
        return held.get(blob)!.slice().buffer
      }
    }
    Object.defineProperty(globalThis, 'FileReaderSync', { configurable: true, get: () => (mounted ? StandIn : undefined) })
    const file = new HeldFile(fixtureBytes(), 'sample.pairs.gz')
    const { mc } = await openMap('sample.pairs.gz', { kind: 'local', file }, { binning }).finally(() => {
      delete (globalThis as { FileReaderSync?: unknown }).FileReaderSync
    })
    try {
      const reader = await pass(fixtureBytes(), { sample: c })
      expect(mc.info['pairs-sample-kept']).toBe(goldenIds(c).length)
      expect(mc.info['pairs-sample-fraction']).toBe(0.1)
      expect(mc.info['sum']).toBe(reader.sum)
      expect(mc.nnz).toBe(reader.nnz)
    } finally {
      mc.close()
    }
  })

  it('draws the same records on a second pass, and other records under another seed', async () => {
    const first = await pass(fixtureBytes(), { sample: { fraction: 0.3, seed: 11 } })
    const again = await pass(fixtureBytes(), { sample: { fraction: 0.3, seed: 11 } })
    const other = await pass(fixtureBytes(), { sample: { fraction: 0.3, seed: 12 } })
    expect(pixelsOf(again)).toEqual(pixelsOf(first))
    expect(pixelsOf(other)).not.toEqual(pixelsOf(first))
  })

  it('draws once for every line past the header — an empty one, a `#` one — and for none of the header', async () => {
    const header = ['## pairs format v1.0', '#chromsize: chrI 10000', '#columns: readID chrom1 pos1 chrom2 pos2']
    const body: string[] = []
    for (let i = 0; i < 400; i++) {
      // A blank line and a stray comment among the records, as pairtools'
      // `for line in body_stream` meets them: each takes a draw of its own.
      if (i === 50) body.push('')
      if (i === 120) body.push('#a comment the body happens to carry')
      body.push(`r${i}\tchrI\t${1 + 20 * i}\tchrI\t${2_000 + 15 * i}`)
    }
    const text = `${[...header, ...body].join('\n')}\n`
    const ids: string[] = []
    await pass(new TextEncoder().encode(text), { sample: { fraction: 0.5, seed: 3 }, ids })
    // pairtools' loop, by the generator the golden holds to CPython's.
    const rng = new PythonRandom(3)
    const expected = body.filter((line) => rng.random() <= 0.5 && line !== '' && !line.startsWith('#')).map((line) => line.split('\t')[0])
    expect(ids).toEqual(expected)
  })

  it('reads every record at a share of 1, and refuses what is no share and no seed', async () => {
    const whole = await pass(fixtureBytes())
    const all = await pass(fixtureBytes(), { sample: { fraction: 1, seed: 5 } })
    expect(all.sampled).toBeNull()
    expect(pixelsOf(all)).toEqual(pixelsOf(whole))
    expect(checkSample(undefined)).toBeNull()
    expect(checkSample({ fraction: 1, seed: 1 })).toBeNull()
    expect(checkSample({ fraction: 0.5, seed: 0 })).toEqual({ fraction: 0.5, seed: 0 })
    for (const fraction of [0, -0.1, 1.5, Number.NaN]) {
      expect(() => checkSample({ fraction, seed: 1 }), String(fraction)).toThrow(ViewerError)
    }
    for (const seed of [-1, 1.5, 2 ** 53]) {
      expect(() => checkSample({ fraction: 0.5, seed }), String(seed)).toThrow(ViewerError)
    }
  })
})

describe('about a number of records', () => {
  const asked = { records: COUNTED.records, seed: COUNTED.seed }
  const drawnAt = { fraction: COUNTED.fraction, seed: COUNTED.seed }

  it('is the share that number is of the records, to four significant digits, as Python rounds it', () => {
    expect(COUNTED.total).toBe(RECORDS)
    expect(shareOf(COUNTED.records, COUNTED.total)).toBe(COUNTED.fraction)
    expect(resolveSample(asked, RECORDS)).toEqual({ sample: { ...drawnAt, records: COUNTED.records }, whole: false })
    // A library of 179 M records asked for two million of them.
    expect(shareOf(2_000_000, 179_175_551)).toBe(0.01116)
    // No more records than asked: every one, and said.
    expect(shareOf(40_000, RECORDS)).toBe(1)
    expect(resolveSample({ records: 40_000, seed: 1 }, RECORDS)).toEqual({ sample: null, whole: true })
    // A number needs the count; a share does not.
    expect(() => resolveSample(asked, null)).toThrow(ViewerError)
    expect(resolveSample({ fraction: 0.1, seed: 1 }, null)).toEqual({ sample: { fraction: 0.1, seed: 1 }, whole: false })
  })

  it('keeps the records pairtools sample keeps at that share, in its order', async () => {
    const c = drawnAt
    const ids: string[] = []
    const binned = await pass(fixtureBytes(), { sample: { ...c, records: COUNTED.records }, ids })
    expect(ids).toEqual(goldenIds(c))
    expect(binned.sampled).toEqual({ ...c, records: COUNTED.records, read: RECORDS, kept: ids.length })
    // About the number asked, as a binomial draw is: within a few of its spreads.
    expect(Math.abs(ids.length - COUNTED.records)).toBeLessThan(4 * Math.sqrt(COUNTED.records))
  })

  it('counts the records of an unindexed file first, in a read of their own, and draws the same share', async () => {
    const source = new BytesSource(fixtureBytes())
    const probe = await probePairs(source, async () => null)
    expect(probe.records).toBeNull()
    expect(await countRecords(source)).toBe(RECORDS)
    const notes: string[] = []
    const imported = await importPairs(source, probe, {
      base: 10_000,
      rungs: 2,
      sample: asked,
      onProgress: (_done, _total, note) => {
        if (note !== undefined) notes.push(note)
      },
    })
    expect(imported?.sample).toEqual({ ...drawnAt, records: COUNTED.records })
    expect(imported?.sampleWhole).toBeNull()
    expect(notes).toContain('counting records')
    // The same records as the share asked outright.
    const kept = new TextEncoder().encode(keptText(goldenIds(drawnAt)))
    expect(pixelsOf(imported!.tables.get(10_000)!)).toEqual(pixelsOf(await pass(kept)))
  })

  it('takes the index’s count where there is one, and reads the file once', async () => {
    const source = new BytesSource(fixtureBytes())
    const probe = { ...(await probePairs(source, async () => null)), records: RECORDS }
    const notes: string[] = []
    const imported = await importPairs(source, probe, {
      base: 10_000,
      rungs: 1,
      sample: asked,
      onProgress: (_done, _total, note) => {
        if (note !== undefined) notes.push(note)
      },
    })
    expect(imported?.sample).toEqual({ ...drawnAt, records: COUNTED.records })
    expect(notes).not.toContain('counting records')
  })

  it('bins every record of a file holding no more than asked, and says so', async () => {
    const source = new BytesSource(fixtureBytes())
    const probe = await probePairs(source, async () => null)
    const imported = await importPairs(source, probe, { base: 10_000, rungs: 1, sample: { records: 40_000, seed: 1 } })
    expect(imported?.sample).toBeNull()
    expect(imported?.sampleWhole).toEqual({ records: 40_000, total: RECORDS })
    expect(pixelsOf(imported!.tables.get(10_000)!)).toEqual(pixelsOf(await pass(fixtureBytes())))
  })
})

describe('what a sampled import says of itself', () => {
  it('names the sample in the handle’s attributes and in every rung of the written .mcool', async () => {
    const c = CASES[0]
    const source = new BytesSource(fixtureBytes())
    const probe = await probePairs(source, async () => null)
    const imported = (await importPairs(source, probe, { base: 5_000, rungs: 2, sample: c }))!
    const base = imported.tables.get(5_000)!
    const attrs = pairsHandle({
      uri: 'sample.pairs.gz',
      header: imported.header,
      pixels: base,
      rungs: imported.rungs,
      indexed: false,
    }).attrs()
    expect(attrs['pairs-sample-fraction']).toBe(0.1)
    expect(attrs['pairs-sample-seed']).toBe(1)
    expect(attrs['pairs-sample-read']).toBe(RECORDS)
    expect(attrs['pairs-sample-kept']).toBe(goldenIds(c).length)

    const bytes = await writeMcool(imported)
    const directory = mkdtempSync(join(tmpdir(), 'pairs-sample-'))
    try {
      const path = join(directory, mcoolNameFor('data/sample.pairs.gz', base.sampled))
      writeFileSync(path, bytes!)
      const h5 = await getH5()
      const file = new h5.File(path, 'r')
      try {
        for (const size of imported.rungs) {
          const group = file.get(`resolutions/${size}`) as { attrs: Record<string, { value: unknown }> }
          const metadata = JSON.parse(String(group.attrs['metadata'].value)) as Record<string, unknown>
          expect(metadata['records-sampled'], `metadata at ${size}`).toEqual({
            fraction: 0.1,
            seed: 1,
            'records-read': RECORDS,
            'records-kept': goldenIds(c).length,
            'same-records-as': 'pairtools sample 0.1 --seed 1',
          })
        }
      } finally {
        file.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('names the .mcool of a sample apart from the whole file’s', () => {
    expect(sampleSuffix({ fraction: 0.1, seed: DEFAULT_SAMPLE_SEED })).toBe('.sample-0.1')
    expect(sampleSuffix({ fraction: 0.0558, seed: 0 })).toBe('.sample-0.0558-seed0')
    // By the number asked, where one was, in a file name's short form.
    expect(sampleSuffix({ fraction: 0.01116, seed: 1, records: 2_000_000 })).toBe('.sample-2M')
    expect(sampleSuffix({ fraction: 0.01, seed: 1, records: 2_500_000 })).toBe('.sample-2.5M')
    expect(sampleSuffix({ fraction: 0.1, seed: 7, records: 3000 })).toBe('.sample-3k-seed7')
    expect(sampleSuffix({ fraction: 0.01, seed: 1, records: 1_234_567 })).toBe('.sample-1234567')
    expect(mcoolNameFor('data/Hum53.pairs.gz')).toBe('Hum53.mcool')
    expect(mcoolNameFor('data/Hum53.pairs.gz', null)).toBe('Hum53.mcool')
    expect(mcoolNameFor('data/Hum53.pairs.gz', { fraction: 0.1, seed: DEFAULT_SAMPLE_SEED })).toBe('Hum53.sample-0.1.mcool')
    expect(mcoolNameFor('Hum53.pairs.gz', { fraction: 0.0558, seed: 7 })).toBe('Hum53.sample-0.0558-seed7.mcool')
  })
})

describe('a share, as it is typed and said', () => {
  it('reads a fraction as pairtools takes one, and a percentage as the fraction its decimal says', () => {
    expect(parseFraction('0.1')).toBe(0.1)
    expect(parseFraction('.25')).toBe(0.25)
    expect(parseFraction('1e-3')).toBe(0.001)
    expect(parseFraction('10%')).toBe(0.1)
    expect(parseFraction(' 5.58 % ')).toBe(0.0558)
    expect(parseFraction('1')).toBe(1)
    expect(parseFraction('')).toBeNull()
    for (const typed of ['0', '0%', '150%', '1.5', 'abc', '-0.1', '10 percent']) {
      expect(parseFraction(typed), typed).toHaveProperty('refused')
    }
    // `0.07 / 100` is not the double `0.0007` parses to; the percentage's is.
    expect(0.07 / 100).not.toBe(0.0007)
    expect(percentOf('0.07')).toBe(0.0007)
    expect(parseFraction('0.07%')).toBe(0.0007)
    expect(percentOf('5.58')).toBe(0.0558)
    expect(percentOf('10')).toBe(0.1)
    expect(Number.isNaN(percentOf('ten'))).toBe(true)
  })

  it('reads a share or about a number of records out of one box, and refuses what is neither', () => {
    expect(parseSample('10%')).toEqual({ fraction: 0.1 })
    expect(parseSample('0.1')).toEqual({ fraction: 0.1 })
    // A bare 1 is pairtools' fraction, every record; past it, a number of records.
    expect(parseSample('1')).toEqual({ fraction: 1 })
    expect(parseSample('2M')).toEqual({ records: 2_000_000 })
    expect(parseSample('1000000')).toEqual({ records: 1_000_000 })
    expect(parseSample('1,000,000')).toEqual({ records: 1_000_000 })
    expect(parseSample('2.5e6')).toEqual({ records: 2_500_000 })
    expect(parseSample('500k')).toEqual({ records: 500_000 })
    expect(parseSample(' ')).toBeNull()
    for (const typed of ['0', '0%', '150%', '1.5', 'most', '-3', '2.5k5']) {
      expect(parseSample(typed), typed).toHaveProperty('refused')
    }
  })

  it('says a share as the percentage it was typed as, and the command that keeps its records', () => {
    expect(percentText(0.1)).toBe('10%')
    expect(percentText(0.0558)).toBe('5.58%')
    expect(percentText(1e-7)).toBe('0.00001%')
    expect(pairtoolsSampleCommand({ fraction: 0.0558, seed: 0 })).toBe('pairtools sample 0.0558 --seed 0')
    expect(samplePhrase({ fraction: 0.1, seed: 1 })).toBe('a 10% sample of the records (pairtools sample 0.1 --seed 1)')
    expect(sampleFlags({ fraction: 0.1, seed: DEFAULT_SAMPLE_SEED })).toEqual(['--sample', '0.1'])
    expect(sampleFlags({ fraction: 0.1, seed: 7 })).toEqual(['--sample', '0.1', '--sample-seed', '7'])
    // About a number of records: the number said, and the share drawn written.
    expect(samplePhrase({ fraction: 0.09901, seed: 1, records: 3000 })).toBe(
      'a 9.901% sample of the records, about 3,000 (pairtools sample 0.09901 --seed 1)',
    )
    expect(sampleFlags({ fraction: 0.09901, seed: 1, records: 3000 })).toEqual(['--sample', '0.09901'])
    expect(requestPhrase({ records: 2_000_000, seed: 1 })).toBe('about 2,000,000 of them')
    expect(requestPhrase({ fraction: 0.1, seed: 1 })).toBe('a 10% sample of them')
  })
})

describe('chromosomix with --sample', () => {
  const directory = mkdtempSync(join(tmpdir(), 'chromosomix-sample-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  /** Run a command with stderr kept, and stdout quiet. */
  async function run(argv: string[]): Promise<{ code: number; said: string }> {
    const said: string[] = []
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      said.push(String(chunk))
      return true
    })
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    try {
      return { code: await main(argv), said: said.join('') }
    } finally {
      err.mockRestore()
      out.mockRestore()
    }
  }

  const parsed = (text: string): Map<string, string> =>
    new Map(text.trimEnd().split('\n').map((line) => line.split('\t') as [string, string]))

  for (const c of [CASES[0], CASES[2]]) {
    it(`stats --sample ${c.fraction} writes what pairtools sample | pairtools stats writes`, async () => {
      const out = join(directory, `stats-${nameOf(c)}`)
      const seed = c.seed === DEFAULT_SAMPLE_SEED ? [] : ['--sample-seed', String(c.seed)]
      const { code, said } = await run(['stats', FIXTURE, '--sample', String(c.fraction), ...seed, '--out', out])
      expect(code, said).toBe(0)
      // Named for the sample, as the file has no line but its counts to say so.
      expect(readdirSync(out)).toEqual([`sample${sampleSuffix(c)}.stats`])
      const ours = parsed(readFileSync(join(out, `sample${sampleSuffix(c)}.stats`), 'utf8'))
      const theirs = goldenStats(c)
      expect([...ours.keys()].sort()).toEqual([...theirs.keys()].sort())
      for (const [key, value] of theirs) {
        if (key === 'summary/complexity_naive') expect(Number(ours.get(key))).toBeCloseTo(Number(value), 6)
        else expect(ours.get(key), key).toBe(value)
      }
      expect(said).toContain(`kept ${goldenIds(c).length.toLocaleString('en-US')} of 30,300`)
    })
  }

  it('stats --sample 3000 counts the records first, and writes what pairtools writes at the share they make', async () => {
    const out = join(directory, 'stats-count')
    const { code, said } = await run(['stats', FIXTURE, '--sample', '3000', '--out', out])
    expect(code, said).toBe(0)
    expect(said).toContain('counting records first')
    expect(readdirSync(out)).toEqual(['sample.sample-3k.stats'])
    const ours = parsed(readFileSync(join(out, 'sample.sample-3k.stats'), 'utf8'))
    const theirs = goldenStats({ fraction: COUNTED.fraction, seed: COUNTED.seed })
    for (const [key, value] of theirs) {
      if (key === 'summary/complexity_naive') expect(Number(ours.get(key))).toBeCloseTo(Number(value), 6)
      else expect(ours.get(key), key).toBe(value)
    }
    // More than the file holds: every record, and said.
    const whole = await run(['stats', FIXTURE, '--sample', '50k', '--out', join(directory, 'stats-whole')])
    expect(whole.code).toBe(0)
    expect(whole.said).toContain('every record counted: the file holds 30,300, no more than the 50,000 asked')
    expect(readdirSync(join(directory, 'stats-whole'))).toEqual(['sample.stats'])
  })

  it('runs a task on about a number of records: the share they make of the file', async () => {
    const sampled = join(directory, 'kept-count.pairs')
    writeFileSync(sampled, keptText(goldenIds({ fraction: COUNTED.fraction, seed: COUNTED.seed })))
    const drawn = join(directory, 'drawn-count')
    const whole = join(directory, 'whole-count')
    const asked = await run(['coverage', FIXTURE, '--bin-size', '10000', '--sample', '3k', '--out', drawn])
    expect(asked.code, asked.said).toBe(0)
    expect(asked.said).toContain('about 3,000 of them')
    expect(asked.said).toContain('pairtools sample 0.09901 --seed 1')
    expect((await run(['coverage', sampled, '--bin-size', '10000', '--out', whole, '--quiet'])).code).toBe(0)
    const rows = (path: string): string[] =>
      readFileSync(path, 'utf8').split('\n').filter((line) => line !== '' && !line.startsWith('#'))
    for (const name of readdirSync(drawn).filter((file) => file.endsWith('.tsv'))) {
      expect(rows(join(drawn, name)), name).toEqual(rows(join(whole, name.replace(/^sample\./, 'kept-count.'))))
    }
  })

  it('takes a share as a percentage too, the same records as its fraction', async () => {
    const out = join(directory, 'stats-percent')
    const { code } = await run(['stats', FIXTURE, '--sample', '10%', '--out', out, '--quiet'])
    expect(code).toBe(0)
    expect(parsed(readFileSync(join(out, 'sample.sample-0.1.stats'), 'utf8')).get('total')).toBe(
      String(goldenIds(CASES[0]).length),
    )
  })

  it('refuses before any file what is no share, a seed with no share, and a share with no bin size', async () => {
    for (const argv of [
      ['stats', FIXTURE, '--sample', '0'],
      ['stats', FIXTURE, '--sample', '1.5'],
      ['stats', FIXTURE, '--sample', 'most'],
      ['stats', FIXTURE, '--sample-seed', '3'],
      ['stats', FIXTURE, '--sample', '0.1', '--sample-seed', '-3'],
      ['coverage', FIXTURE, '--sample', '0.1', '--out', join(directory, 'refused')],
    ]) {
      const { code, said } = await run(argv)
      expect(code, argv.join(' ')).toBe(2)
      expect(said, argv.join(' ')).toMatch(/--sample/)
    }
  })

  it('runs a task on the records the sample keeps: the run over the file pairtools sample writes', async () => {
    const c = CASES[0]
    const sampled = join(directory, 'kept.pairs')
    writeFileSync(sampled, keptText(goldenIds(c)))
    const drawn = join(directory, 'drawn')
    const whole = join(directory, 'whole')
    expect((await run(['coverage', FIXTURE, '--bin-size', '10000', '--sample', '0.1', '--out', drawn, '--quiet'])).code).toBe(0)
    expect((await run(['coverage', sampled, '--bin-size', '10000', '--out', whole, '--quiet'])).code).toBe(0)
    const rows = (path: string): string[] =>
      readFileSync(path, 'utf8').split('\n').filter((line) => line !== '' && !line.startsWith('#'))
    const written = readdirSync(drawn).filter((name) => name.endsWith('.tsv'))
    expect(written.length).toBeGreaterThan(0)
    for (const name of written) {
      expect(rows(join(drawn, name)), name).toEqual(rows(join(whole, name.replace(/^sample\./, 'kept.'))))
      // …and says whose records they are, as the app's framing says it.
      expect(readFileSync(join(drawn, name), 'utf8')).toContain('a 10% sample of the records (pairtools sample 0.1 --seed 1)')
    }
  })

  it('reads the records again by the same sample, for the fragments Pairs QC counts on a second read', async () => {
    const c = CASES[0]
    const sampled = join(directory, 'kept.pairs')
    writeFileSync(sampled, keptText(goldenIds(c)))
    const fasta = resolve(__dirname, '../../demo/yeast/S288c_syn40-XIII.fa')
    const drawn = join(directory, 'qc-drawn')
    const whole = join(directory, 'qc-whole')
    const digest = ['--sequence', fasta, '--enzyme', 'DpnII', '--quiet']
    expect((await run(['pairsqc', FIXTURE, '--bin-size', '10000', '--sample', '0.1', ...digest, '--out', drawn])).code).toBe(0)
    expect((await run(['pairsqc', sampled, '--bin-size', '10000', ...digest, '--out', whole])).code).toBe(0)
    const rows = (path: string): string[] =>
      readFileSync(path, 'utf8').split('\n').filter((line) => line !== '' && !line.startsWith('#'))
    const written = readdirSync(drawn).filter((name) => name.endsWith('.tsv'))
    // The fragments are among them: the second read, which a sample left out of
    // would have counted every record of the file.
    expect(written).toContain('sample.pairsqc.pairsqc-classes-table.tsv')
    for (const name of written) {
      expect(rows(join(drawn, name)), name).toEqual(rows(join(whole, name.replace(/^sample\./, 'kept.'))))
    }
  })

  it('refuses --sample over a map already binned, by name, and runs the rest of the batch', async () => {
    const cooler = resolve(__dirname, '../../demo/yeast/Yeast_microC_G2M_1kb.cool')
    const { code, said } = await run([
      'coverage', FIXTURE, cooler, '--bin-size', '10000', '--sample', '0.1', '--out', join(directory, 'mixed'), '--quiet',
    ])
    expect(code).toBe(1)
    expect(said).toMatch(/Yeast_microC_G2M_1kb\.cool is a binned map, and --sample draws the records of a \.pairs/)
    expect(readdirSync(join(directory, 'mixed')).some((name) => name.startsWith('sample.'))).toBe(true)
  })

  it('writes a console line the parser takes, which keeps the same records', () => {
    const coverage = taskById('coverage')!
    const framing: AnalysisFraming = {
      uri: 'data/sample.pairs.gz',
      rows: [0, 10],
      cols: [0, 10],
      binsize: 10_000,
      binsPerCell: 1,
      balance: false,
      value: 'count',
      normalise: null,
      level: 'bin',
      label: 'whole file',
      sample: { fraction: 0.0558, seed: 7 },
    }
    const provenance: Provenance = {
      task: 'coverage',
      taskVersion: coverage.version,
      params: defaultParams(coverage.params),
      framing,
      app: 'test',
      createdAt: '2026-12-15T00:00:00',
    }
    const line = cliCommandFor({ task: coverage, provenance, context: null }).text.split('\n').find((row) => row.startsWith('chromosomix'))!
    expect(line).toContain('data/sample.pairs.gz --bin-size 10000 --sample 0.0558 --sample-seed 7')
    const args = parseCommandLine(line.split(/\s+/).slice(1))
    expect(args.flags.get('sample')).toEqual(['0.0558'])
    expect(args.flags.get('sample-seed')).toEqual(['7'])
  })
})
