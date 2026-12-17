/**
 * The light a model is drawn in, as arithmetic (§25.3, §25.7).
 *
 * Pure: no DOM and no three.js, so the vector painter (`structure/painter.ts`)
 * and the GPU's adapter (`structure/three.ts`) take their numbers from one
 * place, and a test can hold either to them.
 *
 * ## Colour spaces
 *
 * A colour the reader sees named — a key's swatch, a CSS colour — is **sRGB**:
 * its bytes are already encoded for the screen. Light adds up in **linear**
 * units, and three.js works in them: a colour handed to it as three numbers is
 * read as linear, and its renderer encodes every pixel to sRGB on the way out.
 * So a CSS colour goes to the GPU through {@link srgbToLinear}, and a colour the
 * page is written in comes back through {@link linearToSrgb} — the same two
 * curves three.js's own `ColorManagement` applies, which is what makes the
 * PNG, the PDF and the key one colour.
 */

/** Red, green and blue, each `0..1`. */
export type Rgb = [number, number, number]

/**
 * One sRGB channel, `0..1`, as linear light — the IEC 61966-2-1 curve three.js
 * decodes a CSS colour with (`SRGBToLinear` in its `ColorManagement`).
 */
export function srgbToLinear(channel: number): number {
  return channel < 0.04045 ? channel * 0.0773993808 : Math.pow(channel * 0.9478672986 + 0.0521327014, 2.4)
}

/** One linear channel, `0..1`, encoded as sRGB — the inverse, the curve the renderer writes pixels with. */
export function linearToSrgb(channel: number): number {
  return channel < 0.0031308 ? channel * 12.92 : 1.055 * Math.pow(channel, 0.41666) - 0.055
}

/** A colour's three channels through {@link srgbToLinear}. */
export function linearOf(rgb: Readonly<Rgb>): Rgb {
  return [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])]
}

/** A colour's three channels through {@link linearToSrgb}. */
export function srgbOf(rgb: Readonly<Rgb>): Rgb {
  return [linearToSrgb(rgb[0]), linearToSrgb(rgb[1]), linearToSrgb(rgb[2])]
}
