/**
 * The model's corner key on an exported figure (§25.5, §25.7).
 *
 * The cell's key is DOM, so a model's PNG and PDF carried none: a model
 * coloured by a track or by its sequences left as colours nobody could name.
 * `figureKeyOf` decides what the figure's key says from what the cell's is
 * painted from, and `drawFigureKey` draws it; what is pinned is that the two
 * say the same thing — the same title, rows, order, caps and faint rows — and
 * that the drawing lands in the corner the screen has it in, as text and paths
 * on a page.
 */

import { describe, expect, it } from 'vitest'

import type { ManualMark } from '@/annotations/manual'
import {
  FIGURE_KEY_INSET,
  KEY_LEVEL_ROWS,
  KEY_SEQUENCE_ROWS,
  drawFigureKey,
  figureKeyOf,
  type FigureKey,
  type FigureKeyContext,
} from '@/structure/figureKey'
import type { StructureKey } from '@/structure/colour'
import { VectorPage } from '@/ui/vector'

const PLAIN: FigureKeyContext = { colourBy: 'sequence', ghosted: [], haplotype: '', marks: null }

function levels(title: string, count: number): StructureKey {
  return {
    kind: 'levels',
    title,
    levels: Array.from({ length: count }, (_, i) => ({ label: `chr${i + 1}`, colour: '#1f77b4' })),
  }
}

describe('what the figure’s key says', () => {
  it('is the ramp the screen’s is, its two ends and its tint', () => {
    const key: StructureKey = { kind: 'ramp', title: 'ATAC', colormap: 'white-tint', min: 0.113, max: 1406, tint: '#d55e00' }
    expect(figureKeyOf(key, { ...PLAIN, colourBy: 'track:a1' })).toEqual({
      kind: 'ramp',
      title: 'ATAC',
      colormap: 'white-tint',
      min: 0.113,
      max: 1406,
      tint: '#d55e00',
    })
  })

  it('lists the sequences, a ghosted one faint, as many as the screen does', () => {
    const key = figureKeyOf(levels('sequence', 60), { ...PLAIN, ghosted: ['chr2'] })
    expect(key?.kind).toBe('rows')
    const rows = key?.kind === 'rows' ? key.rows : []
    expect(rows).toHaveLength(KEY_SEQUENCE_ROWS)
    expect(rows.slice(0, 3).map((row) => [row.label, row.faded])).toEqual([
      ['chr1', false],
      ['chr2', true],
      ['chr3', false],
    ])
  })

  it('lists every name of a set and caps any other levels where the screen does', () => {
    const names = figureKeyOf(levels('compartments', 30), { ...PLAIN, colourBy: 'names:a2' })
    expect(names?.kind === 'rows' ? names.rows : []).toHaveLength(30)
    const other = figureKeyOf(levels('strand', 30), { ...PLAIN, colourBy: 'features:a2' })
    expect(other?.kind === 'rows' ? other.rows : []).toHaveLength(KEY_LEVEL_ROWS)
  })

  it('fades the homologues a phased model is not drawing', () => {
    const key: StructureKey = {
      kind: 'levels',
      title: 'haplotype',
      levels: [
        { label: 'pat', colour: '#111111' },
        { label: 'mat', colour: '#999999' },
      ],
    }
    const shown = figureKeyOf(key, { ...PLAIN, colourBy: 'haplotype', haplotype: 'mat' })
    expect(shown?.kind === 'rows' ? shown.rows.map((row) => row.faded) : []).toEqual([true, false])
  })

  it('lists the reader’s marks, one column, a hidden one faint', () => {
    const marks = [
      { id: 'm1', kind: 'line', axis: 'vertical', at: { contig: 'IV', bp: 1_200_000 }, colour: '#c0392b' },
      {
        id: 'm2',
        kind: 'rect',
        a: { contig: 'IV', from: 1_100_000, to: 1_150_000 },
        b: { contig: 'IV', from: 1_100_000, to: 1_150_000 },
        colour: '#1f5fa9',
        hidden: 'hand',
      },
    ] as unknown as ManualMark[]
    const key = figureKeyOf({ kind: 'none', title: '' }, { ...PLAIN, colourBy: 'marks', marks })
    expect(key).toMatchObject({ kind: 'rows', title: 'manual annotations', oneColumn: true })
    const rows = key?.kind === 'rows' ? key.rows : []
    expect(rows.map((row) => row.label)).toEqual(['│ IV:1,200,001', '▭ IV:1,100,001-1,150,000'])
    expect(rows.map((row) => row.faded)).toEqual([false, true])
  })

  it('is no key where the screen’s is a sentence about what to do next, or nothing', () => {
    expect(figureKeyOf({ kind: 'none', title: 'displacement' }, PLAIN)).toBeNull()
    expect(figureKeyOf({ kind: 'levels', title: 'sequence', levels: [] }, PLAIN)).toBeNull()
    expect(figureKeyOf({ kind: 'none', title: '' }, { ...PLAIN, colourBy: 'marks', marks: [] })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The drawing
// ---------------------------------------------------------------------------

const STYLE = { font: 'system-ui, sans-serif', ink: '#222222', paper: '#ffffff', border: '#222222' }

async function contentOf(key: FigureKey, box = { width: 400, height: 300 }): Promise<{ content: string; at: ReturnType<typeof drawFigureKey> }> {
  const page = new VectorPage(box.width, box.height)
  const at = drawFigureKey(page.ctx, box, key, STYLE)
  const bytes = new Uint8Array(await (await page.toBlob({ title: 'test', created: new Date(0) })).arrayBuffer())
  const text = new TextDecoder('latin1').decode(bytes)
  const header = /4 0 obj\n<< \/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/.exec(text)
  if (header === null) throw new Error('no content stream')
  const start = (header.index ?? 0) + header[0].length
  const raw = bytes.slice(start, start + Number(header[1]))
  if (header[2] === undefined) return { content: new TextDecoder('latin1').decode(raw), at }
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))
  return { content: new TextDecoder('latin1').decode(new Uint8Array(await new Response(stream).arrayBuffer())), at }
}

describe('the figure’s key, drawn', () => {
  it('stands in the bottom-left corner, inset as the screen’s is', async () => {
    const { at } = await contentOf({ kind: 'ramp', title: 'ATAC', colormap: 'viridis', min: 0, max: 86.5 })
    expect(at).not.toBeNull()
    expect(at?.x).toBe(FIGURE_KEY_INSET)
    expect((at?.y ?? 0) + (at?.height ?? 0)).toBe(300 - FIGURE_KEY_INSET)
  })

  it('writes a ramp’s title and two ends as text, with the ramp between them as paths', async () => {
    const { content } = await contentOf({ kind: 'ramp', title: 'ATAC', colormap: 'viridis', min: 0, max: 86.5 })
    expect(content).toContain('(ATAC) Tj')
    expect(content).toContain('(0) Tj')
    expect(content).toContain('(86.5) Tj')
    // The plate, its edge and the bands of the ramp.
    expect((content.match(/^f$/gm) ?? []).length).toBeGreaterThan(10)
    expect(content).toMatch(/^S$/m)
  })

  it('writes each row’s name beside a disc of its colour, a faint row through an alpha', async () => {
    const key: FigureKey = {
      kind: 'rows',
      title: 'sequence',
      rows: [
        { label: 'chrIV', colour: '#1f77b4', faded: false },
        { label: 'chrV', colour: '#ff7f0e', faded: true },
      ],
      oneColumn: false,
    }
    const { content } = await contentOf(key)
    expect(content).toContain('(sequence) Tj')
    expect(content).toContain('(chrIV) Tj')
    expect(content).toContain('(chrV) Tj')
    // Two discs, each four cubics round.
    expect((content.match(/ c$/gm) ?? []).length).toBe(8)
    expect(content).toContain('0.122 0.467 0.706 rg')
    expect(content).toContain('1 0.498 0.055 rg')
  })

  it('lays sixteen sequences out in two columns of eight, as the screen does', async () => {
    const rows = Array.from({ length: 16 }, (_, i) => ({ label: `chr${i + 1}`, colour: '#1f77b4', faded: false }))
    const eight = await contentOf({ kind: 'rows', title: 'sequence', rows: rows.slice(0, 8), oneColumn: true })
    const sixteen = await contentOf({ kind: 'rows', title: 'sequence', rows, oneColumn: false })
    // As tall as one column of eight, and wider: two columns.
    expect(sixteen.at?.height).toBe(eight.at?.height)
    expect(sixteen.at?.width).toBeGreaterThan(eight.at?.width ?? Infinity)
    // …and seven are one column, as on screen.
    const seven = await contentOf({ kind: 'rows', title: 'sequence', rows: rows.slice(0, 7), oneColumn: false })
    expect(seven.at?.height).toBeLessThan(eight.at?.height ?? 0)
  })

  it('takes more columns rather than stand over more than half the picture', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ label: `s${i + 1}`, colour: '#1f77b4', faded: false }))
    const { at } = await contentOf({ kind: 'rows', title: 'sequence', rows, oneColumn: false }, { width: 600, height: 200 })
    expect(at?.height ?? Infinity).toBeLessThanOrEqual(200 * 0.55)
    expect(at?.width ?? Infinity).toBeLessThanOrEqual(600 - 2 * FIGURE_KEY_INSET)
  })

  it('cuts a name too long for the picture with an ellipsis rather than run off it', async () => {
    const long = 'a-contig-name-far-longer-than-any-cell-is-wide-on-a-deck-of-four'
    const { content, at } = await contentOf(
      { kind: 'rows', title: 'sequence', rows: [{ label: long, colour: '#1f77b4', faded: false }], oneColumn: false },
      { width: 160, height: 200 },
    )
    expect(content).not.toContain(`(${long}) Tj`)
    expect(content).toMatch(/\(a-contig[^)]*\\205\) Tj/)
    expect((at?.x ?? 0) + (at?.width ?? 0)).toBeLessThanOrEqual(160 - FIGURE_KEY_INSET)
  })
})
