/**
 * IEEE half precision, packed by hand, for predicted windows held and cached.
 *
 * A window of 29 tracks over 2 kb is 232 KB in float32 and 116 KB in float16,
 * and a whole yeast genome is 6,762 windows; the cache in the browser's Cache
 * Storage and the windows the annotations worker holds both keep half. The
 * values are in the model's arcsinh space, about 0–5, where half precision
 * resolves steps of 0.002 — a small fraction of the model's own error.
 *
 * By hand rather than `Float16Array`, which not every browser this app supports
 * has yet. Round-to-nearest-even on the way in, exact on the way out.
 */

const scratch = new Float32Array(1)
const bits = new Uint32Array(scratch.buffer)

/** One float32 as the 16 bits of the nearest float16. */
export function toHalf(value: number): number {
  scratch[0] = value
  const x = bits[0]
  const sign = (x >>> 16) & 0x8000
  const exponent = (x >>> 23) & 0xff
  let mantissa = x & 0x7fffff
  if (exponent === 0xff) return sign | 0x7c00 | (mantissa !== 0 ? 0x200 : 0) // Inf, NaN
  const e = exponent - 127 + 15
  if (e >= 0x1f) return sign | 0x7c00 // overflow to Inf
  if (e <= 0) {
    if (e < -10) return sign // underflow to signed zero
    mantissa |= 0x800000
    const shift = 14 - e
    const half = mantissa >>> shift
    const rest = mantissa & ((1 << shift) - 1)
    const middle = 1 << (shift - 1)
    return sign | (half + (rest > middle || (rest === middle && (half & 1) === 1) ? 1 : 0))
  }
  const half = (e << 10) | (mantissa >>> 13)
  const rest = mantissa & 0x1fff
  return sign | (half + (rest > 0x1000 || (rest === 0x1000 && (half & 1) === 1) ? 1 : 0))
}

/** The float a float16's 16 bits stand for. */
export function fromHalf(h: number): number {
  const sign = h & 0x8000 ? -1 : 1
  const exponent = (h >>> 10) & 0x1f
  const mantissa = h & 0x3ff
  if (exponent === 0) return sign * mantissa * 2 ** -24
  if (exponent === 0x1f) return mantissa === 0 ? sign * Infinity : Number.NaN
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15)
}

/** A whole array, packed. */
export function packHalf(values: Float32Array): Uint16Array {
  const out = new Uint16Array(values.length)
  for (let at = 0; at < values.length; at++) out[at] = toHalf(values[at])
  return out
}

/** Decoding table: all 65,536 halves, so unpacking a window is one lookup a value. */
let table: Float32Array | null = null

/** The float of each half in `packed[from, to)`, into `into` at `at`. */
export function unpackHalf(packed: Uint16Array, into: Float32Array, at = 0, from = 0, to = packed.length): void {
  if (table === null) {
    table = new Float32Array(65536)
    for (let h = 0; h < 65536; h++) table[h] = fromHalf(h)
  }
  for (let i = from; i < to; i++) into[at + i - from] = table[packed[i]]
}

/** One packed value as a float, through the table. */
export function halfAt(packed: Uint16Array, index: number): number {
  if (table === null) {
    table = new Float32Array(65536)
    for (let h = 0; h < 65536; h++) table[h] = fromHalf(h)
  }
  return table[packed[index]]
}
