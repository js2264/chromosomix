/**
 * The vector painter draws the beads and sticks as paths, through the app's
 * own PDF context (§25).
 *
 * `drawingOf` runs the same `draw` the export runs into a `VectorPage`, so a
 * figure that drew nothing is caught by an empty operator stream — and a
 * painter that reached for something outside `VectorTarget` is caught at the
 * type level, which is the whole reason the subset exists.
 */

import { describe, expect, it } from 'vitest'

import { parseG3d } from '@/annotations/g3d'
import { defaultStructureStyle } from '@/annotations/types'
import { defaultCamera, fitCamera } from '@/structure/camera'
import { resolveColours } from '@/structure/colour'
import {
  PAPER_PALETTE,
  drawStructure,
  drawStructureLabels,
  fadeOf,
  groundOf,
  type StructureView,
} from '@/structure/painter'
import { buildStructure, centroidOf, distanceBetween } from '@/structure/scene'
import { fmt } from '@/units'
import { VectorPage, pdfColour } from '@/ui/vector'

function rows(lines: string[]): string {
  return lines.map((line) => line.replace(/ +/g, '\t')).join('\n')
}

const MODEL = rows([
  'chrA 0 0 0 0',
  'chrA 10000 1 0 0',
  'chrA 20000 2 0.5 0',
  'chrA 40000 4 1 0',
  'chrB 0 0 2 1',
  'chrB 10000 1 2 1',
])

function view(overrides: Partial<StructureView> = {}): StructureView {
  const structure = buildStructure(parseG3d(MODEL))
  if (structure === null) throw new Error('no model')
  const all = centroidOf(structure, Array.from({ length: structure.set.length }, (_, i) => i))
  const camera = all === null ? defaultCamera() : fitCamera(defaultCamera(), all)
  const style = { ...defaultStructureStyle(), beads: true, sticks: true, tube: false }
  return {
    structure,
    camera,
    style,
    colours: resolveColours(structure, style),
    lit: null,
    hovered: [],
    pinned: -1,
    chord: null,
    chords: [],
    measures: [],
  marks: [],
    ruler: [],
    overlay: null,
    haplotype: -1,
    ...overrides,
  }
}

async function streamOf(v: StructureView): Promise<string> {
  const page = new VectorPage(400, 300)
  drawStructure(page.ctx, { width: 400, height: 300 }, v, PAPER_PALETTE)
  const blob = await page.toBlob({ title: 'test', created: new Date(0) })
  return blob.text()
}

describe('the painter', () => {
  it('puts marks on the page', async () => {
    // The content stream is deflated, so what can be asserted is that it is
    // there and that it is larger than a page with nothing drawn on it.
    const drawn = await streamOf(view())
    const empty = new VectorPage(400, 300)
    const blank = await (await empty.toBlob({ title: 'test', created: new Date(0) })).text()
    expect(drawn).toContain('/Length')
    expect(drawn.length).toBeGreaterThan(blank.length + 200)
  })

  it('draws a dashed run across a gap, always', async () => {
    // With the fade off, so the dashes are the backdrop's ink exactly.
    const sticks = { ...defaultStructureStyle(), beads: false, sticks: true, tube: false, fogOn: false }
    const dashed = await contentOf(view({ style: sticks }))
    // The gap between 20 kb and 40 kb on chrA is a dashed segment of ink. With
    // the far side of the gap hidden there is no gap to dash, and no ink
    // stroked anywhere on the page.
    const lit = new Uint8Array([1, 1, 1, 0, 1, 1])
    const cut = await contentOf(view({ lit, style: { ...sticks, others: 'hide' } }))
    expect(dashed).toContain(`${rgbOf(PAPER_PALETTE.line)} RG`)
    expect(cut).not.toContain(`${rgbOf(PAPER_PALETTE.line)} RG`)
  })

  it('hides beads outside the window under `hide`, and keeps them under `ghost`', async () => {
    const lit = new Uint8Array([1, 1, 0, 0, 0, 0])
    const ghosted = await streamOf(view({ lit }))
    const hidden = await streamOf(
      view({ lit, style: { ...defaultStructureStyle(), beads: true, sticks: false, tube: false, others: 'hide' } }),
    )
    const beadsOnly = await streamOf(view({ style: { ...defaultStructureStyle(), beads: true, sticks: false, tube: false } }))
    expect(hidden.length).toBeLessThan(beadsOnly.length)
    expect(ghosted.length).toBeGreaterThanOrEqual(beadsOnly.length)
  })

  it('draws a haloed bead for the pointer and a chord between two', async () => {
    const bare = await streamOf(view({ style: { ...defaultStructureStyle(), beads: true, sticks: false, tube: false } }))
    const marked = await streamOf(
      view({ style: { ...defaultStructureStyle(), beads: true, sticks: false, tube: false }, hovered: [0], chord: [0, 3] }),
    )
    expect(marked.length).toBeGreaterThan(bare.length)
  })

  it('draws one haplotype alone when asked', async () => {
    const both = await streamOf(view())
    const one = await streamOf(view({ haplotype: 0 }))
    // An unphased file has one haplotype, so asking for it draws everything.
    expect(one.length).toBe(both.length)
  })

  it('cuts the model at its box, as the GPU’s canvas does (§25.7)', async () => {
    // Zoomed far past the box, so most of the model lies outside it.
    const near = view()
    const zoomed = view({ camera: { ...near.camera, distance: near.camera.distance / 8 } })
    const content = await contentOf(zoomed)
    // The box, corner by corner in page space (y runs up), as the clip every
    // mark after it is drawn under — and nothing drawn before it but the
    // backdrop, a radial shading painted through the same rectangle.
    const backdrop = content.indexOf('0 300 m\n400 300 l\n400 0 l\n0 0 l\nh\nW n\n/Sh0 sh\nQ')
    expect(backdrop).toBeGreaterThan(-1)
    const clip = content.indexOf('0 300 m\n400 300 l\n400 0 l\n0 0 l\nh\nW n', backdrop + 1)
    expect(clip).toBeGreaterThan(backdrop)
    expect(content.slice(0, clip).match(/^(f|S)$|^\/Sh\d+ sh$/gm) ?? []).toEqual(['/Sh0 sh'])
    // …and let go only at the end, so every mark after it, the labels too, is
    // cut there: walked as a stack from the clip, nothing is painted once the
    // `Q` that closes the clip's own level has gone by.
    const after = content.slice(clip).split('\n')
    let depth = 0
    let closed = -1
    after.forEach((op, at) => {
      if (closed >= 0) return
      if (op === 'q') depth++
      else if (op === 'Q' && --depth < 0) closed = at
    })
    expect(closed).toBeGreaterThan(0)
    expect(after.slice(0, closed).some((op) => op === 'f')).toBe(true)
    expect(after.slice(closed).filter((op) => /^(f|f\*|S|sh|Do)$|Tj$|\/Sh\d+ sh$/.test(op))).toEqual([])
  })
})

/**
 * The page's content stream, inflated — the operators a PDF reader draws with.
 * Located by its declared length, as `vector.test.ts` reads it. And never an
 * image: whatever the model is drawn as, its page is paths and text.
 */
async function contentOf(v: StructureView, box = { width: 400, height: 300 }): Promise<string> {
  const page = new VectorPage(box.width, box.height)
  drawStructure(page.ctx, box, v, PAPER_PALETTE)
  const bytes = new Uint8Array(await (await page.toBlob({ title: 'test', created: new Date(0) })).arrayBuffer())
  const text = new TextDecoder('latin1').decode(bytes)
  expect(text).not.toContain('/Subtype /Image')
  const header = /4 0 obj\n<< \/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/.exec(text)
  if (header === null) throw new Error('no content stream')
  const at = (header.index ?? 0) + header[0].length
  const raw = bytes.slice(at, at + Number(header[1]))
  if (header[2] === undefined) return new TextDecoder('latin1').decode(raw)
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))
  return new TextDecoder('latin1').decode(new Uint8Array(await new Response(stream).arrayBuffer()))
}

/** A colour as the page writes it: `r g b` to three decimals, trailing zeros dropped. */
function rgbOf(hex: string): string {
  const [r, g, b] = pdfColour(hex)
  const trim = (value: number): string => value.toFixed(3).replace(/\.?0+$/, '')
  return `${trim(r)} ${trim(g)} ${trim(b)}`
}

describe('the tube', () => {
  const tube = { ...defaultStructureStyle(), beads: false, sticks: false, tube: true, axes: false, labels: false }

  it('is paths: the curve the screen draws, lit band by band, and no image', async () => {
    // Wide enough to be shaded: a stack of bands per bead, each a shade of
    // the bead's colour, from its rim in shadow to its highlight, each filled
    // as the outline of the curve offset either side of it.
    const content = await contentOf(view({ style: { ...tube, tubeRadius: 0.5 } }))
    const fills = new Set(content.match(/^[\d.]+ [\d.]+ [\d.]+ rg$/gm) ?? [])
    expect(fills.size).toBeGreaterThanOrEqual(12)
    expect(content).toMatch(/^h$/m)
    // A run's two ends are round, which a band cut square at its midpoints
    // cannot be: a disc, written as the arc's many short lines.
    expect((content.match(/ l$/gm) ?? []).length).toBeGreaterThan(100)
  })

  it('is one flat band per bead where it is too thin to shade', async () => {
    // A small page, so the thinner tube is under a pixel across.
    const small = { width: 40, height: 30 }
    const wide = await contentOf(view({ style: { ...tube, tubeRadius: 0.5 } }), small)
    const thin = await contentOf(view({ style: { ...tube, tubeRadius: 0.05 } }), small)
    const count = (content: string): number => (content.match(/^f$/gm) ?? []).length
    expect(count(thin)).toBeLessThan(count(wide))
    expect(new Set(thin.match(/^[\d.]+ [\d.]+ [\d.]+ rg$/gm) ?? []).size).toBeLessThan(
      new Set(wide.match(/^[\d.]+ [\d.]+ [\d.]+ rg$/gm) ?? []).size,
    )
  })

  it('dashes the gap where the file left a bead out, whatever the model is drawn as', async () => {
    // chrA's beads at 20 kb and 40 kb are a gap; the dashes are butt-capped,
    // in the backdrop's ink (with the fade off, so in that ink exactly).
    for (const style of [tube, { ...tube, tube: false, beads: true }]) {
      const content = await contentOf(view({ style: { ...style, fogOn: false } }))
      expect(content).toMatch(/^0 J$/m)
      expect(content).toContain(`${rgbOf(PAPER_PALETTE.line)} RG`)
    }
  })

  it('leaves out what the depth slab cuts away', async () => {
    const whole = await contentOf(view({ style: tube }))
    const sliced = await contentOf(view({ style: { ...tube, slab: 0.05 } }))
    expect(sliced.length).toBeLessThan(whole.length)
  })
})

describe('the beads', () => {
  const beads = { ...defaultStructureStyle(), beads: true, sticks: false, tube: false, axes: false, labels: false }

  it('are lit spheres: a radial shading per bead, painted through its disc', async () => {
    const page = new VectorPage(400, 300)
    drawStructure(page.ctx, { width: 400, height: 300 }, view({ style: { ...beads, beadRadius: 0.4 } }), PAPER_PALETTE)
    const file = await (await page.toBlob({ title: 'test', created: new Date(0) })).text()
    const content = await contentOf(view({ style: { ...beads, beadRadius: 0.4 } }))
    // Six beads, six shadings, each from a highlight to the rim — and the
    // backdrop's, under them all.
    expect(file.match(/\/ShadingType 3/g) ?? []).toHaveLength(7)
    expect(content.match(/^\/Sh\d+ sh$/gm) ?? []).toHaveLength(7)
    expect(content).toMatch(/^W n$/m)
  })

})

describe('what else the PNG carries, on the page too', () => {
  const plain = { ...defaultStructureStyle(), beads: true, sticks: false, tube: false, labels: false }

  it('draws the centre of rotation in the axis colours, when the style shows it', async () => {
    const shown = await contentOf(view({ style: { ...plain, axes: true } }))
    const hidden = await contentOf(view({ style: { ...plain, axes: false } }))
    for (const colour of ['#d8453c', '#2f9e44', '#3b7ddd']) {
      expect(shown).toContain(`${rgbOf(colour)} rg`)
      expect(hidden).not.toContain(`${rgbOf(colour)} rg`)
    }
  })

  it('draws the ruler’s ticks and writes their labels', async () => {
    const content = await contentOf(view({ style: { ...plain, axes: false }, ruler: [{ bead: 2, label: '20 kb' }] }))
    expect(content).toContain('(20 kb) Tj')
  })

  it('writes a measurement in the file’s own units, as the card and the cell print it', async () => {
    const v = view({ style: { ...plain, axes: false }, measures: [[0, 3]] })
    const content = await contentOf(v)
    expect(content).toContain(`(${fmt.num(distanceBetween(v.structure, 0, 3))}) Tj`)
  })

  it('names the bookmarks with the sequences, under the same switch', async () => {
    const named = await contentOf(
      view({ style: { ...plain, axes: false, labels: true }, bookmarks: [{ bead: 1, label: 'my locus' }] }),
    )
    expect(named).toContain('(my locus) Tj')
    expect(named).toContain('(chrA) Tj')
    const unnamed = await contentOf(
      view({ style: { ...plain, axes: false, labels: false }, bookmarks: [{ bead: 1, label: 'my locus' }] }),
    )
    expect(unnamed).not.toContain('(my locus) Tj')
  })
})

describe('the words on the model', () => {
  it('are the cell’s: a sequence hidden from the window is not named, and one ghosted is named faintly', () => {
    const written: Array<{ text: string; alpha: number }> = []
    let alpha = 1
    const ctx = {
      save: () => {},
      restore: () => {},
      setLineDash: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      quadraticCurveTo: () => {},
      closePath: () => {},
      fill: () => {},
      stroke: () => {},
      measureText: (text: string) => ({ width: text.length * 6 }),
      set strokeStyle(_value: string) {},
      set lineWidth(_value: number) {},
      fillText: (text: string) => written.push({ text, alpha }),
      set globalAlpha(value: number) {
        alpha = value
      },
      get globalAlpha() {
        return alpha
      },
      set font(_value: string) {},
      set textAlign(_value: string) {},
      set textBaseline(_value: string) {},
      set fillStyle(_value: string) {},
    } as unknown as CanvasRenderingContext2D
    const labels = { ...defaultStructureStyle(), labels: true }
    // chrB's beads outside the window: ghosted, then hidden.
    const lit = new Uint8Array([1, 1, 1, 1, 0, 0])
    drawStructureLabels(ctx, { width: 400, height: 300 }, view({ style: labels, lit }), PAPER_PALETTE)
    expect(written.filter((run) => run.text === 'chrB').every((run) => run.alpha < 1)).toBe(true)
    expect(written.some((run) => run.text === 'chrB')).toBe(true)
    expect(written.filter((run) => run.text === 'chrA').every((run) => run.alpha === 1)).toBe(true)
    written.length = 0
    drawStructureLabels(
      ctx,
      { width: 400, height: 300 },
      view({ style: { ...labels, others: 'hide' }, lit }),
      PAPER_PALETTE,
    )
    expect(written.some((run) => run.text === 'chrB')).toBe(false)
    expect(written.some((run) => run.text === 'chrA')).toBe(true)
  })
})

describe('the ground and the words', () => {
  const plain = { ...defaultStructureStyle(), beads: true, sticks: false, tube: false, axes: false, labels: true }

  it('lays the model on the backdrop: its gradient first, through the box, from the inner stop to the outer', async () => {
    const page = new VectorPage(400, 300)
    drawStructure(page.ctx, { width: 400, height: 300 }, view({ style: plain }), PAPER_PALETTE)
    const file = await (await page.toBlob({ title: 'test', created: new Date(0) })).text()
    const first = /\/Sh0 << ([^\n]*?) >>(?= \/Sh1| >>)/.exec(file)?.[1] ?? ''
    for (const stop of PAPER_PALETTE.backdrop.stops) expect(first).toContain(`[${rgbOf(stop)}]`)
  })

  it('writes each name on a chip of the halo, as the cell does, and none with the names off', async () => {
    const named = await contentOf(view({ style: plain }))
    const unnamed = await contentOf(view({ style: { ...plain, labels: false } }))
    expect(named).toContain('(chrA) Tj')
    expect(named).toContain(`${rgbOf(PAPER_PALETTE.halo)} rg`)
    expect(unnamed).not.toContain(`${rgbOf(PAPER_PALETTE.halo)} rg`)
    // Written once, in ink over the chip — not twice, a halo under it, as it
    // was before the cell's chips were the figure's.
    expect(named).not.toMatch(/\(chrA\) Tj[\s\S]*\(chrA\) Tj/)
  })

  it('sinks what is behind the centre of rotation into the backdrop, unless the fog is off', async () => {
    const fogged = await contentOf(view({ style: plain }))
    const clear = await contentOf(view({ style: { ...plain, fogOn: false } }))
    expect(fogged).not.toBe(clear)
  })

  it('is the palette’s plain ground with the backdrop off, which the far side then fades into', () => {
    expect(groundOf({ backdrop: true }, PAPER_PALETTE)).toBe(PAPER_PALETTE.backdrop)
    expect(groundOf({ backdrop: false }, PAPER_PALETTE)).toEqual({
      stops: [PAPER_PALETTE.plain, PAPER_PALETTE.plain, PAPER_PALETTE.plain],
      fade: PAPER_PALETTE.plain,
    })
    // White, as every export without its backdrop is laid on (§7.2).
    expect(PAPER_PALETTE.plain).toBe('#ffffff')
  })

  it('lays the model on a plain white page with the backdrop off: a rectangle, and no shading under it', async () => {
    // The page split where the model starts: at the clip to the box, which is
    // the box's outline clipped to and *not* filled with a shading, as the
    // backdrop's gradient is.
    const split = (page: string): [string, string] => {
      const at = /0 300 m\n400 300 l\n400 0 l\n0 0 l\nh\nW n\n(?!\/Sh)/.exec(page)?.index ?? -1
      expect(at).toBeGreaterThan(0)
      return [page.slice(0, at), page.slice(at)]
    }
    const bare = { ...plain, backdrop: false }
    const [ground, model] = split(await contentOf(view({ style: bare })))
    expect(ground).toContain(`${rgbOf(PAPER_PALETTE.plain)} rg`)
    expect(ground).toMatch(/\nf\n/)
    expect(ground).not.toMatch(/ sh\n/)
    const [backdrop, laid] = split(await contentOf(view({ style: plain })))
    expect(backdrop).toMatch(/\/Sh0 sh\n/)
    // Without the fog, the model is drawn alike on either ground — the same
    // paths in the same colours, its beads' shadings numbered one later on
    // the backdrop, whose gradient is the first.
    const unnumbered = (page: string): string => page.replace(/\/Sh\d+ sh/g, '/Sh sh')
    const shadings = (file: string): string[] =>
      [...file.matchAll(/\/Sh\d+ << ([^\n]*?) >>(?= \/Sh\d+| >>)/g)].map((match) => match[1])
    const beads = async (style: typeof plain, behind: boolean): Promise<string[]> =>
      shadings(await streamOf(view({ style }))).slice(behind ? 1 : 0)
    const [, clearBare] = split(await contentOf(view({ style: { ...bare, fogOn: false } })))
    const [, clearLaid] = split(await contentOf(view({ style: { ...plain, fogOn: false } })))
    expect(unnumbered(clearBare)).toBe(unnumbered(clearLaid))
    expect(await beads({ ...bare, fogOn: false }, false)).toEqual(await beads({ ...plain, fogOn: false }, true))
    // With it, the far side sinks into the plain ground rather than into the
    // backdrop's fade: the beads' shadings and the gap's faded dashes differ.
    expect(unnumbered(model)).not.toBe(unnumbered(laid))
    const fadedBare = await beads(bare, false)
    const fadedLaid = await beads(plain, true)
    expect(fadedBare).toHaveLength(fadedLaid.length)
    expect(fadedBare).not.toEqual(fadedLaid)
  })
})

describe('the fade', () => {
  it('is the screen’s: from a little in front of the centre of rotation to past the slab’s far face, as deep as the fog lets it', () => {
    const camera = { ...defaultCamera(), distance: 10 }
    const style = { ...defaultStructureStyle(), fog: 0.6, fogOn: true }
    // A slab two units either side of the centre, at depth 10.
    const fade = fadeOf(camera, style, 2)
    // In front of −0.72 of a half-slab, nothing.
    expect(fade(10 - 0.72 * 2)).toBeCloseTo(0, 12)
    expect(fade(6)).toBe(0)
    // At the centre: 0.72 × smoothstep(−0.72, 1.2, 0).
    const s = (t: number): number => {
      const x = Math.max(0, Math.min(1, (t + 0.72) / 1.92))
      return x * x * (3 - 2 * x)
    }
    expect(fade(10)).toBeCloseTo(0.72 * s(0), 9)
    // At the slab's far face, most of the way; deeper still, the most it goes.
    expect(fade(12)).toBeCloseTo(0.72 * s(1), 9)
    expect(fade(100)).toBeCloseTo(0.72, 9)
    // At a fog of 1 the far face is the backdrop itself.
    expect(fadeOf(camera, { ...style, fog: 1 }, 2)(12)).toBe(1)
    expect(fadeOf(camera, { ...style, fogOn: false }, 2)(14)).toBe(0)
  })
})
