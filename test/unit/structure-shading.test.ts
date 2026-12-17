/**
 * The light a model is drawn in (`structure/shading.ts`), held to three.js —
 * the renderer whose pixels the PNG is, and whose colour management the
 * numbers here have to agree with for the PDF and the key to be the same
 * colours as the screen (§25.5, §25.7).
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { Color, ColorManagement, SRGBColorSpace } from 'three'
import { describe, expect, it } from 'vitest'

import { CATEGORY_PALETTE } from '@/render/meta'
import { parseColour } from '@/structure/colour'
import { PAPER_PALETTE } from '@/structure/painter'
import {
  BACK,
  FADE_GLSL,
  HIGHLIGHT,
  KEY,
  LIGHT_BACKDROP,
  SHADE_GLSL,
  SPHERE_MEAN,
  SPHERE_PROFILE,
  SPHERE_STOPS,
  VIEW,
  backdropCircle,
  fadeAmount,
  fadeAt,
  lightAt,
  linearOf,
  linearToSrgb,
  lit,
  paintBackdrop,
  plainBackdrop,
  srgbOf,
  srgbToLinear,
  tubeLight,
  tubeLightOver,
  type Rgb,
  type Vec3,
} from '@/structure/shading'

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

/**
 * The light written out longhand, one expression with its literals, as the
 * reference the module's named constants and their GLSL are held to: the same
 * light for every normal, whatever the tint.
 */
function referenceLight(tint: Rgb, n: Vec3, v: Vec3): Rgb {
  const norm = (a: number[]): number[] => {
    const l = Math.hypot(a[0], a[1], a[2])
    return [a[0] / l, a[1] / l, a[2] / l]
  }
  const d = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const key = norm([-0.46, 0.77, 0.55])
  const diffuse = Math.max(0, 0.42 + 0.58 * d(key, n))
  const rim = Math.pow(1 - Math.max(0, d(v, n)), 2.5)
  const sheen = Math.pow(Math.max(0, d(n, norm([key[0] + v[0], key[1] + v[1], key[2] + v[2]]))), 30)
  const back = Math.pow(Math.max(0, d(n, norm([0.6, 0.7, -0.35]))), 3)
  const white = [0.95, 0.98, 1]
  const blue = [0.22, 0.34, 0.55]
  return [0, 1, 2].map(
    (c) => tint[c] * (0.22 + 1.12 * diffuse * diffuse) + white[c] * (0.46 * sheen + 0.13 * rim) + blue[c] * back,
  ) as Rgb
}

function sphere(i: number, j: number, steps: number): Vec3 | null {
  const x = (i / steps) * 2 - 1
  const y = (j / steps) * 2 - 1
  const rr = x * x + y * y
  return rr > 1 ? null : [x, y, Math.sqrt(1 - rr)]
}

describe('the light', () => {
  it('is the reference light, constant for constant, on every face of a sphere and for any tint', () => {
    const tints: Rgb[] = [
      [0, 0, 0],
      [1, 1, 1],
      linearOf(parseColour('#0072b2')),
      linearOf(parseColour('#f0e442')),
    ]
    for (const tint of tints) {
      for (let i = 0; i <= 20; i++) {
        for (let j = 0; j <= 20; j++) {
          const n = sphere(i, j, 20)
          if (n === null) continue
          const ours = lit(tint, lightAt(n))
          const reference = referenceLight(tint, n, VIEW)
          for (let c = 0; c < 3; c++) expect(ours[c]).toBeCloseTo(reference[c], 12)
        }
      }
      // And from an eye off the axis, as a perspective camera sees it.
      const v: Vec3 = [0.3, -0.2, Math.sqrt(1 - 0.13)]
      const n: Vec3 = [0.6, 0.48, 0.64]
      const ours = lit(tint, lightAt(n, v))
      const reference = referenceLight(tint, n, v)
      for (let c = 0; c < 3; c++) expect(ours[c]).toBeCloseTo(reference[c], 12)
    }
  })

  it('is written into the shader from the same numbers', () => {
    const f = (x: number): string => {
      const text = Number(x.toPrecision(9)).toString()
      return /[.e]/.test(text) ? text : `${text}.0`
    }
    for (const part of [
      `vec3(${f(KEY[0])}, ${f(KEY[1])}, ${f(KEY[2])})`,
      `vec3(${f(BACK[0])}, ${f(BACK[1])}, ${f(BACK[2])})`,
      '0.42 + 0.58',
      '2.5',
      '30.0',
      '3.0',
      '(0.22 + 1.12',
      'vec3(0.95, 0.98, 1.0) * (0.46 * sheen + 0.13 * rim)',
      'vec3(0.22, 0.34, 0.55) * back',
    ]) {
      expect(SHADE_GLSL).toContain(part)
    }
    expect(FADE_GLSL).toContain('smoothstep(-0.72, 1.2, along)')
  })

  it('puts the highlight up and to the left, and the brightest stop of a bead there', () => {
    expect(HIGHLIGHT[0]).toBeLessThan(0)
    expect(HIGHLIGHT[1]).toBeGreaterThan(0)
    const first = SPHERE_PROFILE[0]
    const middle = SPHERE_PROFILE[SPHERE_STOPS >> 1]
    const rim = SPHERE_PROFILE[SPHERE_STOPS]
    expect(SPHERE_PROFILE).toHaveLength(SPHERE_STOPS + 1)
    // The highlight's stop carries the white of the sheen; the rim's, the
    // glow of the silhouette over a surface turned from the key.
    expect(first.added[0]).toBeGreaterThan(middle.added[0])
    expect(first.diffuse).toBeGreaterThan(rim.diffuse)
    expect(rim.added[0]).toBeGreaterThan(middle.added[0])
    expect(SPHERE_MEAN.diffuse).toBeLessThan(first.diffuse)
    expect(SPHERE_MEAN.diffuse).toBeGreaterThan(rim.diffuse)
  })

  it('lights a tube across the page on its upper side, and rims both its edges', () => {
    // Running left to right, square to the eye; +1 across is up the page.
    const along: Vec3 = [1, 0, 0]
    const up: Vec3 = [0, 1, 0]
    expect(tubeLight(along, up, 0.7).diffuse).toBeGreaterThan(tubeLight(along, up, -0.7).diffuse)
    expect(tubeLight(along, up, -0.98).added[0]).toBeGreaterThan(tubeLight(along, up, -0.5).added[0])
    // Seen across its section, a tube is the sphere's light along one line.
    expect(lightAt([0, 0.6, 0.8]).diffuse).toBeCloseTo(tubeLight(along, up, 0.6).diffuse, 12)
    // The mean over a stretch of the width is the mean of what it sees.
    const over = tubeLightOver(along, up, -1, 1)
    expect(over.diffuse).toBeLessThan(tubeLight(along, up, 0.5).diffuse)
    // A tube pointing at the eye has no side to light: its face is the eye's.
    expect(tubeLight([0, 0, 1], up, 0).diffuse).toBeCloseTo(lightAt(VIEW).diffuse, 12)
  })
})

describe('the fade', () => {
  it('is 72 % of a smoothstep from −0.72 to 1.2 half-slabs at the fog slider’s default', () => {
    const smooth = (a: number, b: number, x: number): number => {
      const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
      return t * t * (3 - 2 * t)
    }
    const amount = fadeAmount(true, 0.6)
    expect(amount).toBeCloseTo(0.72, 12)
    for (const depth of [5, 8, 9.5, 10, 10.7, 12, 15, 30]) {
      // centre 10, half-slab 2: `.72 * smoothstep(-.72, 1.2, (depth - centre) / half)`.
      expect(fadeAt(depth, 10, 2, amount)).toBeCloseTo(0.72 * smooth(-0.72, 1.2, (depth - 10) / 2), 12)
    }
    expect(fadeAmount(false, 0.6)).toBe(0)
    expect(fadeAmount(true, 0)).toBe(0)
    expect(fadeAt(30, 10, 2, fadeAmount(true, 1))).toBe(1)
  })
})

describe('the backdrop', () => {
  /** A context that records what the backdrop asks of it. */
  function recorder(gradients = true) {
    const calls: { gradient?: number[]; stops: Array<[number, string]>; rect?: number[]; fill?: unknown } = { stops: [] }
    const ctx = {
      set fillStyle(value: unknown) {
        calls.fill = value
      },
      fillRect: (...rect: number[]) => {
        calls.rect = rect
      },
      ...(gradients
        ? {
            createRadialGradient: (...gradient: number[]) => {
              calls.gradient = gradient
              return { addColorStop: (offset: number, colour: string) => calls.stops.push([offset, colour]) }
            },
          }
        : {}),
    } as unknown as CanvasRenderingContext2D
    return { ctx, calls }
  }

  it('is a radial gradient: brightest at 46 % and 43 %, to the farthest corner, through three stops', () => {
    const { ctx, calls } = recorder()
    paintBackdrop(ctx, { width: 400, height: 300 }, LIGHT_BACKDROP)
    const [x0, y0, r0, x1, y1, r1] = calls.gradient as number[]
    expect([x0, y0, r0, x1, y1]).toEqual([184, 129, 0, 184, 129])
    expect(r1).toBeCloseTo(Math.hypot(400 - 184, 300 - 129), 9)
    expect(calls.stops).toEqual([
      [0, LIGHT_BACKDROP.stops[0]],
      [0.56, LIGHT_BACKDROP.stops[1]],
      [1, LIGHT_BACKDROP.stops[2]],
    ])
    expect(calls.rect).toEqual([0, 0, 400, 300])
    expect(backdropCircle({ width: 400, height: 300 }).radius).toBeCloseTo(r1, 12)
  })

  it('is its middle colour, flat, on a context with no gradients', () => {
    const { ctx, calls } = recorder(false)
    paintBackdrop(ctx, { width: 40, height: 30 }, LIGHT_BACKDROP)
    expect(calls.fill).toBe(LIGHT_BACKDROP.stops[1])
    expect(calls.rect).toEqual([0, 0, 40, 30])
  })

  it('is one flat fill when it is a plain ground, which is the colour the model fades into too', () => {
    const plain = plainBackdrop('#ffffff')
    expect(plain).toEqual({ stops: ['#ffffff', '#ffffff', '#ffffff'], fade: '#ffffff' })
    // No shading of one colour: a rectangle, on a context that has gradients.
    const { ctx, calls } = recorder()
    paintBackdrop(ctx, { width: 400, height: 300 }, plain)
    expect(calls.gradient).toBeUndefined()
    expect(calls.fill).toBe('#ffffff')
    expect(calls.rect).toEqual([0, 0, 400, 300])
  })

  it('is the stylesheet’s: the light theme’s the painter’s own and every export’s, the dark theme’s said the same twice', () => {
    const css = readFileSync(fileURLToPath(new URL('../../src/ui/styles.css', import.meta.url)), 'utf8')
    /**
     * The `--structure-*` a rule of exactly this selector declares — the one
     * rule of it that declares any, the cell's own layout rule only reading
     * them.
     */
    const block = (selector: string): Record<string, string> => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const bodies = [...css.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped} \\{([^}]*)\\}`, 'g'))]
        .map((m) => m[1])
        .filter((body) => /--structure-[a-z-]+\s*:/.test(body))
      expect(bodies, selector).toHaveLength(1)
      return Object.fromEntries([...bodies[0].matchAll(/(--structure-[a-z-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
    }
    // The light ones on the cell and on the hidden paper every export is
    // drawn from, which no dark rule reaches: a model leaves the app in the
    // light theme whatever the theme it is looked at in (§7.2, §25.7).
    const light = block('.structure-wrap,\n.figure-paper')
    expect(css).not.toMatch(/(data-theme='dark'\]|:not\(\[data-theme\]\))[^{]*\.figure-paper/)
    expect(light).toEqual({
      '--structure-backdrop-inner': LIGHT_BACKDROP.stops[0],
      '--structure-backdrop-middle': LIGHT_BACKDROP.stops[1],
      '--structure-backdrop-outer': LIGHT_BACKDROP.stops[2],
      '--structure-fade': LIGHT_BACKDROP.fade,
      '--structure-plain': PAPER_PALETTE.plain,
      '--structure-line': PAPER_PALETTE.line,
      '--structure-chip': PAPER_PALETTE.halo,
      '--structure-text': PAPER_PALETTE.ink,
    })
    const auto = block(':root:not([data-theme]) .structure-wrap')
    const chosen = block(":root[data-theme='dark'] .structure-wrap")
    expect(Object.keys(auto).sort()).toEqual(Object.keys(light).sort())
    expect(auto).toEqual(chosen)
    // Dark: a backdrop darker than the light theme's, a plain ground as dark,
    // and ink lighter.
    expect(parseColour(auto['--structure-backdrop-middle'])[0]).toBeLessThan(0.2)
    expect(parseColour(auto['--structure-plain'])[0]).toBeLessThan(0.2)
    expect(parseColour(auto['--structure-line'])[0]).toBeGreaterThan(0.6)
    // The cell wears its plain ground under the canvas with its backdrop off.
    expect(css).toMatch(/\n\.structure-wrap\.is-plain \{\s*background: var\(--structure-plain\);\s*\}/)
  })
})
