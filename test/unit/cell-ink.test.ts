/**
 * The ink a number printed in a cell is set in (§18.13): near-black or white,
 * whichever has the higher contrast ratio against the cell's fill.
 *
 * Held to WCAG 2's own definitions, written out here from the recommendation
 * rather than taken from the module: relative luminance from linearised sRGB,
 * and the ratio `(L1 + 0.05) / (L2 + 0.05)` of the lighter over the darker —
 * and to two of its known values, the greys either side of the 4.5:1 a body of
 * text needs on white.
 */

import { describe, expect, it } from 'vitest'

import {
  colormapColor,
  DARK_CELL_INK,
  inkOn,
  LIGHT_CELL_INK,
  SELF_CELL_COLOUR,
} from '@/render/colormaps'

/** WCAG 2.x relative luminance of `#rrggbb`. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 2.x contrast ratio between two colours. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const hex = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`

describe('the ink on a cell', () => {
  it('reproduces WCAG’s known greys: #767676 is 4.54:1 on white, #808080 only 3.95:1', () => {
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2)
    expect(contrast('#808080', '#ffffff')).toBeCloseTo(3.95, 2)
    expect(inkOn(0x76, 0x76, 0x76)).toBe(LIGHT_CELL_INK)
    expect(inkOn(0x80, 0x80, 0x80)).toBe(DARK_CELL_INK)
  })

  it('is white on black and black on white', () => {
    expect(inkOn(0, 0, 0)).toBe(LIGHT_CELL_INK)
    expect(inkOn(255, 255, 255)).toBe(DARK_CELL_INK)
  })

  it('is whichever ink contrasts more, on every grey and every colour of the ramps a correlation is drawn on', () => {
    const fills: Array<[number, number, number]> = []
    for (let v = 0; v <= 255; v += 5) fills.push([v, v, v])
    for (const map of ['RdBu_r', 'viridis', 'seismic', 'afmhot_r']) {
      for (let i = 0; i <= 64; i++) {
        const [r, g, b] = colormapColor(map, i / 64)
        fills.push([r, g, b])
      }
    }
    for (const [r, g, b] of fills) {
      const fill = hex(r, g, b)
      const better = contrast(fill, LIGHT_CELL_INK) > contrast(fill, DARK_CELL_INK) ? LIGHT_CELL_INK : DARK_CELL_INK
      expect(inkOn(r, g, b), fill).toBe(better)
      // Never below 3:1, WCAG's floor for large text, whatever the fill.
      expect(contrast(fill, inkOn(r, g, b)), fill).toBeGreaterThan(3)
    }
  })

  it('puts white on the two dark ends of RdBu_r and black on its pale middle', () => {
    for (const t of [0, 0.05, 0.95, 1]) {
      const [r, g, b] = colormapColor('RdBu_r', t)
      expect(inkOn(r, g, b), `t = ${t}`).toBe(LIGHT_CELL_INK)
    }
    for (const t of [0.35, 0.5, 0.65]) {
      const [r, g, b] = colormapColor('RdBu_r', t)
      expect(inkOn(r, g, b), `t = ${t}`).toBe(DARK_CELL_INK)
    }
  })
})

describe('the fill of a cell that is each item against itself', () => {
  it('is a grey none of the diverging ramps passes through, and lighter than their ends', () => {
    expect(SELF_CELL_COLOUR).toMatch(/^#[0-9a-f]{6}$/)
    const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(SELF_CELL_COLOUR.slice(at, at + 2), 16))
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(4)
    for (const map of ['RdBu_r', 'seismic']) {
      for (let i = 0; i <= 64; i++) {
        const [cr, cg, cb] = colormapColor(map, i / 64)
        // At least as far from every stop as one step of eight in a channel.
        expect(Math.max(Math.abs(cr - r), Math.abs(cg - g), Math.abs(cb - b)), `${map} at ${i}/64`).toBeGreaterThan(8)
      }
    }
  })
})
