/**
 * A random share of a `.pairs` file's records, kept as `pairtools sample` keeps
 * them (§3.7).
 *
 * ## Why the records, and not the map
 *
 * A map can already be drawn to a total (§6.5): `cooltools random-sample` over
 * the binned pixels. That is a draw of the *binned* contacts at *one* grid, and a
 * subsample of the library is more than that. Drawn here, in the import's one
 * pass and before anything else reads a record, everything the pass makes is of
 * the same records: every rung of the ladder (one draw, summed up the ladder,
 * where §6.5 draws each rung on its own), the counts `pairtools stats` makes, the
 * four orientation curves, Pairs QC's fragments and the `.mcool` written from
 * it. It is the file `pairtools sample` would have written, imported.
 *
 * ## Which draw
 *
 * `pairtools sample FRACTION --seed SEED`, exactly. pairtools 1.1.2's whole
 * command is
 *
 * ```python
 * header, body_stream = headerops.get_header(instream)
 * random.seed(seed)
 * for line in body_stream:
 *     if random.random() <= fraction:
 *         outstream.write(line)
 * ```
 *
 * — one draw of Python's `random.random()` per line after the `#` lines the
 * file opens with, the line kept where the draw is at most the fraction. So the
 * number kept is binomial and not exact, which is the reference's and is said
 * wherever the sample is: *10 % of the records*, *about 2,000,000*, never
 * *N records*. A total that must be exact is §6.5's box, which still draws on
 * top of this.
 *
 * ## A share, or about a number of records
 *
 * A reader asks for either: `10%` (or pairtools' own `0.1`), or `2M` — about
 * two million records. The second is the first once the file's records are
 * counted, and that is how it is drawn: the share is the number asked over the
 * records the file holds, to four significant digits ({@link shareOf}), which is
 * what a reader would hand pairtools after counting them, and the command it
 * is written as (`pairtools sample 0.01116 --seed 1`) is then one a reader can
 * type. The count is the index's where the file has one; without one the
 * import counts the records in a read of their own before it draws
 * (`pairs/import.ts`) — and hands on the share, so nothing that reads the
 * same map again counts them twice.
 *
 * {@link PythonRandom} is CPython's generator, ported line for line from
 * `Modules/_randommodule.c` — MT19937, seeded through `init_by_array` with the
 * seed's 32-bit words least significant first, and `random()` built from two
 * outputs as 53 bits — so the same fraction and seed keep **the same records**
 * as `pairtools sample` does, line for line, and a sample made here can be made
 * again with pairtools and checked against it
 * (`scripts/make_pairs_sample_golden.py`, `test/unit/pairs-sample.test.ts`).
 * pairtools' own default seed is `None` — the operating system's entropy, a
 * different sample every run — and that one is not offered: a sample that
 * differs between the reader worker and the analysis worker, or between two
 * opens of one link, is two maps under one name. The seed is
 * {@link DEFAULT_SAMPLE_SEED} unless one is named.
 */

import { contactsText, parseContacts } from '../contacts'
import { ViewerError } from '../errors'

/** The seed a sample is drawn with when none is named: the app's one default for a draw, as §6.5's is. */
export const DEFAULT_SAMPLE_SEED = 1

/** What a sample is: `pairtools sample FRACTION --seed SEED`. */
export interface PairsSample {
  /** The share of the records kept, above 0 and at most 1. */
  fraction: number
  /** The seed, a whole number 0 or more, as `random.seed` takes it. */
  seed: number
  /**
   * The number of records it was asked for, where it was asked as one: then
   * {@link fraction} is that number over the file's records ({@link shareOf}).
   */
  records?: number
}

/**
 * A sample as a reader asks for it: a share of the records, or about a number
 * of them, which is a share once the file's records are counted
 * ({@link resolveSample}). A share where both are given — the form a number is
 * handed on in once it has been drawn, so the share is not worked out again.
 */
export interface SampleRequest {
  fraction?: number
  records?: number
  seed: number
}

/** What a sample did, once the pass is over. */
export interface SampleOutcome extends PairsSample {
  /** Lines drawn on: every line after the file's opening `#` lines. */
  read: number
  /** Of those, the lines kept — the lines `pairtools sample` writes. */
  kept: number
}

// ---------------------------------------------------------------------------
// CPython's generator
// ---------------------------------------------------------------------------

const N = 624
const M = 397
const MATRIX_A = 0x9908b0df
const UPPER_MASK = 0x80000000
const LOWER_MASK = 0x7fffffff
/** 2⁵³, the denominator of `random()`'s 53 random bits. */
const TWO_53 = 9007199254740992
const TWO_32 = 4294967296

/**
 * CPython's `random.Random`, as far as `seed(int)` and `random()`: MT19937
 * (Matsumoto & Nishimura), seeded by `init_by_array`, its doubles made from
 * two 32-bit outputs, 27 bits and 26.
 *
 * The comments name the C each step is, so the port can be read against
 * `Modules/_randommodule.c`.
 */
export class PythonRandom {
  private readonly mt = new Uint32Array(N)
  private index = N

  /** `random.seed(seed)` for a whole number: Python takes its absolute value. */
  constructor(seed: number) {
    const value = Math.abs(Math.trunc(Number.isFinite(seed) ? seed : 0))
    if (value > Number.MAX_SAFE_INTEGER) {
      throw new ViewerError('unsupported', `A seed of ${seed} is past the whole numbers a double holds exactly.`, { seed })
    }
    // `random_seed`: the number split into 32-bit words from the right, as many
    // as it needs and at least one (a seed of 0 is the key `[0]`).
    const key = value < TWO_32 ? [value] : [value % TWO_32, Math.floor(value / TWO_32)]
    this.initByArray(key)
  }

  /** `init_genrand`. */
  private initGenrand(s: number): void {
    const mt = this.mt
    mt[0] = s >>> 0
    for (let i = 1; i < N; i++) {
      const previous = mt[i - 1]
      mt[i] = (Math.imul(1812433253, (previous ^ (previous >>> 30)) >>> 0) + i) >>> 0
    }
    this.index = N
  }

  /** `init_by_array`. */
  private initByArray(key: readonly number[]): void {
    const mt = this.mt
    this.initGenrand(19650218)
    let i = 1
    let j = 0
    for (let k = Math.max(N, key.length); k > 0; k--) {
      const previous = mt[i - 1]
      // Non-linear; the sum is below 2³⁴, exact in a double, and wrapped once.
      mt[i] = ((mt[i] ^ Math.imul((previous ^ (previous >>> 30)) >>> 0, 1664525)) >>> 0) + key[j] + j
      i++
      j++
      if (i >= N) {
        mt[0] = mt[N - 1]
        i = 1
      }
      if (j >= key.length) j = 0
    }
    for (let k = N - 1; k > 0; k--) {
      const previous = mt[i - 1]
      mt[i] = (((mt[i] ^ Math.imul((previous ^ (previous >>> 30)) >>> 0, 1566083941)) >>> 0) - i) >>> 0
      i++
      if (i >= N) {
        mt[0] = mt[N - 1]
        i = 1
      }
    }
    // The most significant bit set: an initial state of all zeros is impossible.
    mt[0] = 0x80000000
  }

  /** `genrand_uint32`: the next 32-bit output, regenerating the 624 words when they run out. */
  nextUint32(): number {
    const mt = this.mt
    if (this.index >= N) {
      let kk = 0
      for (; kk < N - M; kk++) {
        const y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK)
        mt[kk] = mt[kk + M] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0)
      }
      for (; kk < N - 1; kk++) {
        const y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK)
        mt[kk] = mt[kk + (M - N)] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0)
      }
      const y = (mt[N - 1] & UPPER_MASK) | (mt[0] & LOWER_MASK)
      mt[N - 1] = mt[M - 1] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0)
      this.index = 0
    }
    let y = mt[this.index++]
    // Tempering.
    y ^= y >>> 11
    y ^= (y << 7) & 0x9d2c5680
    y ^= (y << 15) & 0xefc60000
    y ^= y >>> 18
    return y >>> 0
  }

  /** `random()`: a double in `[0, 1)` from 53 random bits — 27 of one output and 26 of the next. */
  random(): number {
    const a = this.nextUint32() >>> 5
    const b = this.nextUint32() >>> 6
    return (a * 67108864 + b) / TWO_53
  }
}

// ---------------------------------------------------------------------------
// The sample
// ---------------------------------------------------------------------------

/**
 * One draw a line, as `pairtools sample`'s loop makes it.
 *
 * Asked once for **every** line past the header, whatever the line holds — an
 * unmapped record, one on a sequence the header does not declare, an empty line
 * — because pairtools draws for each of them, and a line skipped here would
 * shift every draw after it onto the next record.
 */
export class RecordSampler {
  private readonly rng: PythonRandom
  private readonly fraction: number
  read = 0
  kept = 0

  constructor(readonly sample: PairsSample) {
    this.fraction = sample.fraction
    this.rng = new PythonRandom(sample.seed)
  }

  /** Whether the next line is kept. */
  keep(): boolean {
    this.read++
    if (this.rng.random() <= this.fraction) {
      this.kept++
      return true
    }
    return false
  }

  outcome(): SampleOutcome {
    const { fraction, seed, records } = this.sample
    return { fraction, seed, ...(records === undefined ? {} : { records }), read: this.read, kept: this.kept }
  }
}

/**
 * A sample as asked, checked: `null` where it keeps every record (a fraction of
 * 1, which `random() ≤ 1` always passes), so that nothing claims a sample that
 * kept the whole file; refused where it is no share of the records or no seed.
 */
export function checkSample(sample: PairsSample | undefined): PairsSample | null {
  if (sample === undefined) return null
  const { fraction, seed, records } = sample
  if (!Number.isFinite(fraction) || !(fraction > 0) || fraction > 1) {
    throw new ViewerError('unsupported', `${fraction} is not a share of the records: it is above 0 and at most 1.`, {
      fraction,
    })
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > Number.MAX_SAFE_INTEGER) {
    throw new ViewerError('unsupported', `${seed} is not a seed: it is a whole number, 0 or more.`, { seed })
  }
  if (records !== undefined) checkRecords(records)
  return fraction >= 1 ? null : { fraction, seed, ...(records === undefined ? {} : { records }) }
}

/** A number of records asked for, checked: a whole number, 1 or more. */
function checkRecords(records: number | undefined): number {
  if (records === undefined || !Number.isSafeInteger(records) || records < 1) {
    throw new ViewerError('unsupported', `${records} is not a number of records: it is a whole number, 1 or more.`, {
      records,
    })
  }
  return records
}

/** Significant digits the share a number of records asks for is drawn at. */
const SHARE_DIGITS = 4

/**
 * The share that keeps about `records` of a file's `total`: the one over the
 * other to four significant digits — `2M` of 179,175,551 records is `0.01116`
 * — so the command that keeps the same records is one a reader can type, and
 * still about the number asked: the rounding moves the number kept by at most
 * 0.05 %. 1, which keeps every record, where the file holds no more than asked.
 */
export function shareOf(records: number, total: number): number {
  if (!(total > 0) || records >= total) return 1
  return Math.min(1, Number((records / total).toPrecision(SHARE_DIGITS)))
}

/**
 * A sample as asked, made a draw over a file of `total` records: the share it
 * draws at, or `null` where it keeps every record — and `whole` where that is
 * because a number of records was asked of a file holding no more, which is
 * said rather than drawn. A share needs no count, and `total` may be `null`
 * for one; a number of records needs it, and is refused without it.
 */
export function resolveSample(
  request: SampleRequest,
  total: number | null,
): { sample: PairsSample | null; whole: boolean } {
  const { seed, records } = request
  if (request.fraction !== undefined) {
    return {
      sample: checkSample({ fraction: request.fraction, seed, ...(records === undefined ? {} : { records }) }),
      whole: false,
    }
  }
  const asked = checkRecords(records)
  if (total === null) {
    throw new ViewerError(
      'unsupported',
      `About ${contactsText(asked)} records is a share of the file only once its records are counted.`,
      { records: asked },
    )
  }
  const fraction = shareOf(asked, total)
  if (fraction >= 1) return { sample: null, whole: true }
  return { sample: checkSample({ fraction, seed, records: asked }), whole: false }
}

/**
 * A sample as a reader types it: a share of the records — `10%`, or `0.1` as
 * pairtools takes it — or about a number of them — `2M`, `1,000,000`, `2.5e6`,
 * as the contacts box takes a total (§6.5) — `null` for nothing typed, or why
 * it is neither. A bare number is a share up to 1 and a number of records past
 * it, so `1` keeps every record, as `pairtools sample 1` does.
 */
export function parseSample(text: string): { fraction: number } | { records: number } | null | { refused: string } {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const share = (): { fraction: number } | null | { refused: string } => {
    const fraction = parseFraction(trimmed)
    return fraction === null || typeof fraction === 'object' ? fraction : { fraction }
  }
  if (trimmed.endsWith('%')) return share()
  if (/^(\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(trimmed) && Number(trimmed) <= 1) return share()
  const records = parseContacts(trimmed)
  if (records === null) return null
  if (typeof records === 'object') {
    return {
      refused: `“${trimmed}” is neither a share of the records, 10% or 0.1, nor a number of them, 2M or 1,000,000.`,
    }
  }
  return { records }
}

/**
 * A share of the records as a reader types it: `0.1`, `.25`, `1e-3`, or a
 * percentage, `10%` — `null` for nothing typed, or why it is not one.
 *
 * A percentage becomes the fraction its decimal says (`0.07%` is the double
 * `0.0007` parses to, not `0.07 / 100`, which is `0.0007000000000000001`), so
 * the fraction written on a command line is the one pairtools is handed.
 */
export function parseFraction(text: string): number | null | { refused: string } {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const match = /^(\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?\s*(%)?$/i.exec(trimmed)
  if (match === null) {
    return { refused: `“${trimmed}” is not a share of the records: type one like 0.1 or 10%.` }
  }
  const [, digits, exponent, percent] = match
  const value = percent === undefined ? Number(trimmed) : percentOf(`${digits}${exponent ?? ''}`)
  if (!Number.isFinite(value) || !(value > 0)) {
    return { refused: 'A sample keeps some of the records: a share above 0.' }
  }
  if (value > 1) return { refused: `“${trimmed}” is more than every record: a share is at most 1, or 100%.` }
  return value
}

/** The fraction a percentage's decimal text says: `0.07` → the double `0.0007` parses to. */
export function percentOf(text: string): number {
  const match = /^(\d+(?:\.\d*)?|\.\d+)(?:e([+-]?\d+))?$/i.exec(text.trim())
  if (match === null) return Number.NaN
  return Number(`${match[1]}e${Number(match[2] ?? 0) - 2}`)
}

/** `0.1` → `10%`, `0.0558` → `5.58%`: the share as a reader reads it, to the digits it was given. */
export function percentText(fraction: number): string {
  // Through the decimal the fraction prints as, so 0.0558 is 5.58 and not
  // 5.579999999999999: its digits, and its exponent moved two places.
  const [digits, exponent = '0'] = String(fraction).split('e')
  return `${Number(`${digits}e${Number(exponent) + 2}`)}%`
}

/**
 * `.sample-0.1`, `.sample-2M` where a number of records was asked, and
 * `-seed7` after either where the seed is not the default: what a file made of
 * a sample adds to its name — the `.mcool` an import writes and the `.stats`
 * of its counts, which has nowhere else to say it — so the whole library's and
 * a tenth of it do not land under one name.
 */
export function sampleSuffix(sample: PairsSample): string {
  const share = sample.records === undefined ? String(sample.fraction) : compactCount(sample.records)
  return `.sample-${share}${sample.seed === DEFAULT_SAMPLE_SEED ? '' : `-seed${sample.seed}`}`
}

/** `2000000` → `2M`, `1500` → `1.5k`, `1234567` as it is: a number of records as a file's name carries it. */
function compactCount(records: number): string {
  for (const [size, unit] of [
    [1e9, 'G'],
    [1e6, 'M'],
    [1e3, 'k'],
  ] as const) {
    // Two decimals at most: `2.5M`, and never `1234.567k`.
    if (records >= size && Number.isInteger(records / (size / 100))) return `${records / size}${unit}`
  }
  return String(records)
}

/** `pairtools sample 0.1 --seed 1`: the command that keeps the same records. */
export function pairtoolsSampleCommand(sample: PairsSample): string {
  return `pairtools sample ${sample.fraction} --seed ${sample.seed}`
}

/**
 * `a 10% sample of the records (pairtools sample 0.1 --seed 1)` — what a map
 * binned from a sample is of, as a task's framing, a figure's caption and the
 * console say it, beside §6.5's *subsampled to 10,000,000 contacts*: a figure
 * travels without the dialog that drew it, and a tenth of a library is not the
 * library.
 */
export function samplePhrase(sample: PairsSample): string {
  const asked = sample.records === undefined ? '' : `, about ${contactsText(sample.records)}`
  return `a ${percentText(sample.fraction)} sample of the records${asked} (${pairtoolsSampleCommand(sample)})`
}

/**
 * `a 10% sample of them`, `about 2,000,000 of them`: a sample as asked, before
 * the file's records are counted — what the shell says as an import starts.
 */
export function requestPhrase(request: SampleRequest): string {
  return request.fraction !== undefined
    ? `a ${percentText(request.fraction)} sample of them`
    : `about ${contactsText(request.records ?? 0)} of them`
}

/**
 * `--sample 0.1`, and `--sample-seed 7` where the seed is not the default: the
 * flags `chromosomix` keeps the same records with (§23). The share even where a
 * number of records was asked, since it is what was drawn: the same number
 * over a count that came another way — the index's, or a read of the file —
 * is a share that need not round alike.
 */
export function sampleFlags(sample: PairsSample): string[] {
  return [
    '--sample',
    String(sample.fraction),
    ...(sample.seed === DEFAULT_SAMPLE_SEED ? [] : ['--sample-seed', String(sample.seed)]),
  ]
}
