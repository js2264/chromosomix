/**
 * The light a model is drawn in (`structure/shading.ts`), held to three.js —
 * the renderer whose pixels the PNG is, and whose colour management the
 * numbers here have to agree with for the PDF and the key to be the same
 * colours as the screen (§25.5, §25.7).
 */

import { Color, ColorManagement, SRGBColorSpace } from 'three'
import { describe, expect, it } from 'vitest'

import { CATEGORY_PALETTE } from '@/render/meta'
import { parseColour } from '@/structure/colour'
import { linearOf, linearToSrgb, srgbOf, srgbToLinear } from '@/structure/shading'

describe('the colour spaces', () => {
  it('are three.js’s own two curves', () => {
    for (let k = 0; k <= 255; k++) {
      const c = k / 255
      // three decodes a CSS colour into its linear working space…
      expect(srgbToLinear(c)).toBeCloseTo(new Color().setRGB(c, c, c, SRGBColorSpace).r, 12)
      // …and encodes back on the way out.
      expect(linearToSrgb(srgbToLinear(c))).toBeCloseTo(c, 4)
    }
    expect(ColorManagement.enabled).toBe(true)
  })

  it('carry every colour of the key to the screen as itself', () => {
    // What the adapter hands three for a bead (`recolour`), encoded the way the
    // renderer encodes a pixel: the key's swatch, to the byte.
    for (const css of CATEGORY_PALETTE) {
      const rgb = parseColour(css)
      const linear = linearOf(rgb)
      const shown = new Color().setRGB(linear[0], linear[1], linear[2])
      expect(`#${shown.getHexString()}`).toBe(css)
      expect(srgbOf(linear).map((v) => Math.round(v * 255))).toEqual(rgb.map((v) => Math.round(v * 255)))
    }
  })

  it('would not, handed the CSS bytes as they are', () => {
    // The bug this fixed: the key's blue came out cyan and its vermillion amber.
    const blue = parseColour('#0072b2')
    const shown = parseColour(`#${new Color().setRGB(blue[0], blue[1], blue[2]).getHexString()}`)
    // #0072b2 drawn as #00b2d9: green and blue each a quarter of the way to white.
    expect(shown[1] - blue[1]).toBeGreaterThan(0.2)
    expect(shown[2] - blue[2]).toBeGreaterThan(0.1)
  })
})
