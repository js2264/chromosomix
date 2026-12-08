// @vitest-environment jsdom
/**
 * The attribute strip (§8.24): a column of coloured cells per drawn attribute,
 * between the track names and the data, a cell per lane in its value's colour,
 * under the attribute's name written up the column above the first lane.
 *
 * Held to what it plans — the drawn attributes at least one shown track holds,
 * in the drawn order, nothing at all when there are none, and as wide as its
 * cells and the gaps between them — and to what it paints, through a context
 * that writes down every call: each cell beside its lane in its value's
 * colour, a lane holding several tracks divided between them top to bottom in
 * the lane's order, an empty cell where a track holds nothing, and each name
 * up its column, cut with an ellipsis to the room above the first lane. The
 * same calls through the app's vector page are the PDF's, so the strip is in a
 * figure as on screen; a figure also gains a key, a line per attribute naming
 * its values beside their colours, carried onto another line when it is full.
 *
 * The colours are the card's and the pills': the softer palette until the
 * tracks are coloured by the attribute, and then the tracks' own.
 *
 * And to the buttons laid over it on screen: a cell's says the attribute, the
 * value and how many tracks hold it, and a press ticks those tracks, ⇧ adding
 * them; a name's opens the attribute's menu.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SOFT_PALETTE } from '@/annotations/attributes'
import { colourTracks } from '@/annotations/attributeVerbs'
import type { AnnotationEntry } from '@/annotations/types'
import {
  attributeHolders,
  columnOf,
  layoutKey,
  paintKey,
  paintStrip,
  planStrip,
  STRIP_CELL,
  STRIP_GAP,
  STRIP_RIGHT,
  StripControls,
  type StripLane,
  type StripPlan,
} from '@/ui/AttributeStrip'
import { el } from '@/ui/dom'
import { getTextScale, setTextScale } from '@/ui/textScale'
import { pdfColour } from '@/ui/vector'
import { all, drawingOf, setUpDom, type DomTeardown } from '../support/dom'
import { described, type Described, type TrackSpec } from '../support/attributes'

let teardown: DomTeardown
let scale: number

beforeEach(() => {
  teardown = setUpDom()
  sessionStorage.clear()
  // The sizes as written: every length here is measured at the identity.
  scale = getTextScale()
  setTextScale(1)
})

afterEach(() => {
  setTextScale(scale)
  vi.unstubAllGlobals()
  teardown()
  sessionStorage.clear()
})

/** Three tracks; the third holds no target. Two attributes drawn: biosample, then target. */
const TRACKS: TrackSpec[] = [
  { label: 'A', attributes: { biosample: 'K562', target: 'CTCF' } },
  { label: 'B', attributes: { biosample: 'HepG2', target: 'RAD21' } },
  { label: 'C', attributes: { biosample: 'K562' } },
]

/** What a context was asked to do, with the fill and the font it had at the time. */
interface Call {
  op: string
  args: number[] | [string, number, number]
  fillStyle: string
  font: string
}

/** A 2D context that writes down every call, measuring a word at five pixels a character. */
function recording(): { ctx: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = []
  let state = { fillStyle: '', font: '', globalAlpha: 1, textAlign: 'start', textBaseline: 'alphabetic' }
  const stack: Array<typeof state> = []
  const note =
    (op: string) =>
    (...args: Array<number | string>): void => {
      calls.push({ op, args: args as Call['args'], fillStyle: state.fillStyle, font: state.font })
    }
  const ctx = {
    get fillStyle() {
      return state.fillStyle
    },
    set fillStyle(value: string) {
      state.fillStyle = value
    },
    get font() {
      return state.font
    },
    set font(value: string) {
      state.font = value
    },
    get globalAlpha() {
      return state.globalAlpha
    },
    set globalAlpha(value: number) {
      state.globalAlpha = value
    },
    get textAlign() {
      return state.textAlign
    },
    set textAlign(value: string) {
      state.textAlign = value
    },
    get textBaseline() {
      return state.textBaseline
    },
    set textBaseline(value: string) {
      state.textBaseline = value
    },
    save: () => {
      stack.push({ ...state })
      note('save')()
    },
    restore: () => {
      state = stack.pop() ?? state
      note('restore')()
    },
    translate: note('translate'),
    rotate: note('rotate'),
    fillRect: note('fillRect'),
    fillText: note('fillText'),
    measureText: (text: string) => ({ width: text.length * 5 }),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

function entry(made: Described, id: string): AnnotationEntry {
  return made.store.byId(id) as AnnotationEntry
}

/** A lane per track, `thickness` tall, the first at `top`. */
function lanesOf(made: Described, ids: string[], top = 40, thickness = 20): StripLane[] {
  return ids.map((id, at) => ({ entries: [entry(made, id)], acrossFrom: top + at * thickness, thickness }))
}

function planOf(made: Described, shown: string[] = ['A', 'B', 'C']): StripPlan {
  const plan = planStrip(made.store, made.settings, shown.map((id) => entry(made, id)))
  if (plan === null) throw new Error('nothing to draw')
  return plan
}

function colourOf(plan: StripPlan, name: string, value: string): string {
  const colour = plan.columns.find((column) => column.name === name)?.colours.get(value)
  if (colour === undefined) throw new Error(`no colour for ${name}: ${value}`)
  return colour
}

/** The rectangles filled, as [x, y, width, height, colour]. */
function rects(calls: Call[]): Array<[number, number, number, number, string]> {
  return calls
    .filter((call) => call.op === 'fillRect')
    .map((call) => [...(call.args as number[]), call.fillStyle] as [number, number, number, number, string])
}

function words(calls: Call[]): string[] {
  return calls.filter((call) => call.op === 'fillText').map((call) => String(call.args[0]))
}

/** A channel as the vector page writes it. */
function trim(value: number): string {
  return value.toFixed(3).replace(/\.?0+$/, '')
}

/** The fill operator a colour is written with on a PDF page. */
function fillOp(hex: string): string {
  return `${pdfColour(hex).map(trim).join(' ')} rg`
}

describe('what the strip plans to draw', () => {
  it('is the drawn attributes, in the drawn order', () => {
    const made = described(TRACKS)
    expect(planOf(made).columns.map((column) => column.name)).toEqual(['biosample', 'target'])
    made.settings.setDrawn(['target', 'biosample'])
    expect(planOf(made).columns.map((column) => column.name)).toEqual(['target', 'biosample'])
  })

  it('leaves out a drawn attribute that no track shown holds', () => {
    const made = described(TRACKS)
    expect(planOf(made, ['C']).columns.map((column) => column.name)).toEqual(['biosample'])
  })

  it('is nothing when nothing is drawn, or no track shown holds what is', () => {
    const made = described([...TRACKS, { label: 'D' }])
    expect(planStrip(made.store, made.settings, [])).toBeNull()
    expect(planStrip(made.store, made.settings, [entry(made, 'D')])).toBeNull()
    made.settings.setDrawn([])
    expect(planStrip(made.store, made.settings, made.store.entries)).toBeNull()
  })

  it('is as wide as its cells, the gaps between them and the room after the last', () => {
    const made = described([
      ...TRACKS.slice(0, 2),
      { label: 'C', attributes: { biosample: 'K562', target: 'CTCF', lab: 'Snyder' } },
      { label: 'D', attributes: { lab: 'Bernstein' } },
    ])
    expect(planOf(made, ['A', 'B', 'C', 'D']).width).toBe(3 * STRIP_CELL + 2 * STRIP_GAP + STRIP_RIGHT)
    expect(planOf(made, ['D']).width).toBe(STRIP_CELL + STRIP_RIGHT)
  })
})

describe('a column’s values and colours', () => {
  it('lists the values in the legend’s order, counting the tracks and the maps that hold each', () => {
    const made = described(
      [
        { label: 'A', attributes: { stage: '30m' } },
        { label: 'B', attributes: { stage: '5m' } },
        { label: 'C', attributes: { stage: '10m' } },
      ],
      [{ uri: 'https://example.org/data/m.mcool', attributes: { stage: '5m' } }],
    )
    const column = columnOf('stage', attributeHolders(made.store, made.settings), made.settings, made.store)
    expect([...column.counts]).toEqual([
      ['5m', 2],
      ['10m', 1],
      ['30m', 1],
    ])
    expect([...column.colours]).toEqual([
      ['5m', SOFT_PALETTE[0]],
      ['10m', SOFT_PALETTE[1]],
      ['30m', SOFT_PALETTE[2]],
    ])
  })

  it('takes the tracks’ own colours where the tracks are coloured by it, by hand or by its menu', () => {
    const made = described([
      { ...TRACKS[0], colour: '#111111' },
      { ...TRACKS[1], colour: '#222222' },
      { ...TRACKS[2], colour: '#111111' },
    ])
    const holders = attributeHolders(made.store, made.settings)
    expect([...columnOf('biosample', holders, made.settings, made.store).colours]).toEqual([
      ['HepG2', '#222222'],
      ['K562', '#111111'],
    ])
    // Asked without the tracks, it has only the legend's own to go by.
    expect([...columnOf('biosample', holders, made.settings).colours]).toEqual([
      ['HepG2', SOFT_PALETTE[0]],
      ['K562', SOFT_PALETTE[1]],
    ])

    colourTracks(made.store, made.settings, 'target')
    const target = columnOf('target', holders, made.settings, made.store)
    expect(target.colours.get('CTCF')).toBe(entry(made, 'A').style.colour)
    expect(target.colours.get('RAD21')).toBe(entry(made, 'B').style.colour)
  })
})

describe('painting the strip', () => {
  it('fills a cell per lane and attribute beside the lane, in the value’s colour', () => {
    const made = described(TRACKS)
    const plan = planOf(made)
    const { ctx, calls } = recording()
    const { cells } = paintStrip(ctx, plan, lanesOf(made, ['A', 'B', 'C']), 100, '#222222')
    const second = 100 + STRIP_CELL + STRIP_GAP
    expect(rects(calls)).toEqual([
      [100, 41, STRIP_CELL, 18, colourOf(plan, 'biosample', 'K562')],
      [second, 41, STRIP_CELL, 18, colourOf(plan, 'target', 'CTCF')],
      [100, 61, STRIP_CELL, 18, colourOf(plan, 'biosample', 'HepG2')],
      [second, 61, STRIP_CELL, 18, colourOf(plan, 'target', 'RAD21')],
      // The third track holds no target: its cell is left empty.
      [100, 81, STRIP_CELL, 18, colourOf(plan, 'biosample', 'K562')],
    ])
    expect(cells.map((cell) => [cell.name, cell.value, cell.box[0], cell.box[1]])).toEqual([
      ['biosample', 'K562', 100, 41],
      ['target', 'CTCF', second, 41],
      ['biosample', 'HepG2', 100, 61],
      ['target', 'RAD21', second, 61],
      ['biosample', 'K562', 100, 81],
    ])
  })

  it('divides an overlaid lane’s cell between its tracks, top to bottom in the lane’s order', () => {
    const made = described(TRACKS)
    const plan = planOf(made)
    const { ctx, calls } = recording()
    const lane: StripLane = { entries: [entry(made, 'B'), entry(made, 'C')], acrossFrom: 40, thickness: 22 }
    paintStrip(ctx, plan, [lane], 100, '#222222')
    const second = 100 + STRIP_CELL + STRIP_GAP
    // Two parts of ten pixels each, a pixel apart; the second track holds no
    // target, so its part of that cell is empty.
    expect(rects(calls)).toEqual([
      [100, 41, STRIP_CELL, 9, colourOf(plan, 'biosample', 'HepG2')],
      [100, 51, STRIP_CELL, 9, colourOf(plan, 'biosample', 'K562')],
      [second, 41, STRIP_CELL, 9, colourOf(plan, 'target', 'RAD21')],
    ])
  })

  it('writes each name up its column, above the first lane, in the ink given', () => {
    const made = described(TRACKS)
    const plan = planOf(made)
    const { ctx, calls } = recording()
    const { heads } = paintStrip(ctx, plan, lanesOf(made, ['A', 'B', 'C'], 100), 100, '#222222')
    expect(words(calls)).toEqual(['biosample', 'target'])
    for (const [at, name] of ['biosample', 'target'].entries()) {
      const text = calls.findIndex((call) => call.op === 'fillText' && call.args[0] === name)
      const before = calls.slice(0, text)
      const moved = before.filter((call) => call.op === 'translate').pop()
      const turned = before.filter((call) => call.op === 'rotate').pop()
      // A quarter turn back, from the middle of the column, just above the first lane.
      expect(moved?.args).toEqual([100 + at * (STRIP_CELL + STRIP_GAP) + STRIP_CELL / 2, 94])
      expect(turned?.args).toEqual([-Math.PI / 2])
      expect(calls[text].fillStyle).toBe('#222222')
      expect(calls[text].font).toBe('600 10px system-ui, sans-serif')
    }
    expect(heads).toEqual([
      { name: 'biosample', box: [100, 94 - 45, STRIP_CELL, 45] },
      { name: 'target', box: [100 + STRIP_CELL + STRIP_GAP, 94 - 30, STRIP_CELL, 30] },
    ])
  })

  it('cuts a name with an ellipsis to the room above the first lane, and leaves out one with none', () => {
    const made = described(TRACKS)
    const plan = planOf(made)
    // Forty pixels above the first lane: room for six characters at five each.
    const cut = recording()
    paintStrip(cut.ctx, plan, lanesOf(made, ['A']), 100, '#222222')
    expect(words(cut.calls)).toEqual(['biosa…', 'target'])
    const none = recording()
    const { heads } = paintStrip(none.ctx, plan, lanesOf(made, ['A'], 8), 100, '#222222')
    expect(words(none.calls)).toEqual([])
    expect(heads).toEqual([])
  })

  it('draws nothing for no lanes', () => {
    const made = described(TRACKS)
    const { ctx, calls } = recording()
    expect(paintStrip(ctx, planOf(made), [], 100, '#222222')).toEqual({ cells: [], heads: [] })
    expect(calls).toEqual([])
  })

  it('leaves the context as it found it', () => {
    const made = described(TRACKS)
    const { ctx, calls } = recording()
    ctx.fillStyle = '#abcdef'
    ctx.font = '12px serif'
    paintStrip(ctx, planOf(made), lanesOf(made, ['A', 'B'], 100), 100, '#222222')
    expect([ctx.fillStyle, ctx.font, ctx.globalAlpha]).toEqual(['#abcdef', '12px serif', 1])
    expect(calls.filter((call) => call.op === 'save')).toHaveLength(calls.filter((call) => call.op === 'restore').length)
  })

  it('is in a vector figure, its cells and its names, as on screen', async () => {
    // Written uncompressed, so the page's operators can be read as they are.
    vi.stubGlobal('CompressionStream', undefined)
    const made = described(TRACKS)
    const plan = planOf(made)
    const lanes = lanesOf(made, ['A', 'B', 'C'], 100)
    const page = await drawingOf(
      { draw: (ctx) => void paintStrip(ctx, plan, lanes, 100, '#222222') },
      { width: 300, height: 200 },
    )
    expect(page).toContain('(biosample) Tj')
    expect(page).toContain('(target) Tj')
    for (const [name, value] of [
      ['biosample', 'K562'],
      ['biosample', 'HepG2'],
      ['target', 'CTCF'],
      ['target', 'RAD21'],
    ]) {
      expect(page).toContain(fillOp(colourOf(plan, name, value)))
    }
  })
})

describe('the key a figure gains', () => {
  /** A plan of one attribute and its values, each in a colour of its own. */
  function planOfValues(name: string, values: string[]): StripPlan {
    return {
      columns: [
        {
          name,
          colours: new Map(values.map((value, at) => [value, SOFT_PALETTE[at % SOFT_PALETTE.length]])),
          counts: new Map(values.map((value) => [value, 1])),
        },
      ],
      width: 0,
    }
  }

  it('has a line per drawn attribute, naming its values beside their colours', () => {
    const made = described(TRACKS)
    const plan = planOf(made)
    const { ctx } = recording()
    const key = layoutKey(ctx, plan, 600)
    expect(key.lines.map((line) => line.map((run) => [run.text, run.colour]))).toEqual([
      [
        ['biosample:', undefined],
        ['HepG2', colourOf(plan, 'biosample', 'HepG2')],
        ['K562', colourOf(plan, 'biosample', 'K562')],
      ],
      [
        ['target:', undefined],
        ['CTCF', colourOf(plan, 'target', 'CTCF')],
        ['RAD21', colourOf(plan, 'target', 'RAD21')],
      ],
    ])
    expect(key.height).toBe(2 * 16 + 8)
  })

  it('carries the values on to another line when a line is full, under the first value', () => {
    const values = ['5m', '10m', '30m', '60m', '120m', '240m']
    const { ctx } = recording()
    const key = layoutKey(ctx, planOfValues('stage', values), 120)
    expect(key.lines.length).toBeGreaterThan(1)
    expect(key.lines.flat().map((run) => run.text)).toEqual(['stage:', ...values])
    const indent = key.lines[0][1].x
    for (const line of key.lines.slice(1)) {
      expect(line[0].colour).toBeDefined()
      expect(line[0].x).toBe(indent)
    }
    // No value reaches past the right edge: the swatch, its gap and the word.
    for (const run of key.lines.flat().filter((each) => each.colour !== undefined)) {
      expect(run.x + 9 + 4 + run.text.length * 5).toBeLessThanOrEqual(120)
    }
    expect(key.height).toBe(key.lines.length * 16 + 8)
  })

  it('keeps one line per attribute where the width holds it', () => {
    const { ctx } = recording()
    const key = layoutKey(ctx, planOfValues('stage', ['5m', '10m', '30m', '60m', '120m', '240m']), 1000)
    expect(key.lines).toHaveLength(1)
  })

  it('paints each value’s swatch in its colour and every word in the ink', () => {
    const made = described(TRACKS)
    const plan = planOf(made)
    const { ctx, calls } = recording()
    const key = layoutKey(ctx, plan, 600)
    calls.length = 0
    paintKey(ctx, key, 300, '#222222')
    expect(rects(calls).map(([, , width, height, colour]) => [width, height, colour])).toEqual([
      [9, 9, colourOf(plan, 'biosample', 'HepG2')],
      [9, 9, colourOf(plan, 'biosample', 'K562')],
      [9, 9, colourOf(plan, 'target', 'CTCF')],
      [9, 9, colourOf(plan, 'target', 'RAD21')],
    ])
    const texts = calls.filter((call) => call.op === 'fillText')
    expect(texts.map((call) => call.args[0])).toEqual(['biosample:', 'HepG2', 'K562', 'target:', 'CTCF', 'RAD21'])
    expect(new Set(texts.map((call) => call.fillStyle))).toEqual(new Set(['#222222']))
    // Each line below the one before, all of them below the top given.
    const lines = texts.map((call) => call.args[2] as number)
    expect(lines[0]).toBeGreaterThan(300)
    expect(lines[3]).toBe(lines[0] + 16)
  })
})

describe('the buttons over the strip', () => {
  interface Laid {
    made: Described
    layer: HTMLElement
    controls: StripControls
    opened: string[]
    lanes: StripLane[]
  }

  function lay(tracks: TrackSpec[] = TRACKS, shown = ['A', 'B', 'C']): Laid {
    const made = described(tracks)
    const layer = el('div', { class: 'attribute-strip-layer' })
    document.body.append(layer)
    const opened: string[] = []
    const controls = new StripControls(layer, {
      store: made.store,
      settings: made.settings,
      openMenu: (name) => opened.push(name),
    })
    const lanes = lanesOf(made, shown, 100)
    const { cells, heads } = paintStrip(recording().ctx, planOf(made, shown), lanes, 100, '#222222')
    controls.sync(cells, heads)
    return { made, layer, controls, opened, lanes }
  }

  function cellButtons(layer: HTMLElement): HTMLButtonElement[] {
    return all<HTMLButtonElement>(layer, '.attribute-strip-cell')
  }

  it('lays a button over each name and each cell, where each was drawn', () => {
    const { layer } = lay()
    expect(all(layer, '.attribute-strip-head')).toHaveLength(2)
    const cells = cellButtons(layer)
    expect(cells).toHaveLength(5)
    expect([cells[0].style.left, cells[0].style.top, cells[0].style.width, cells[0].style.height]).toEqual([
      '100px',
      '101px',
      `${STRIP_CELL}px`,
      '18px',
    ])
    expect(cells[1].style.left).toBe(`${100 + STRIP_CELL + STRIP_GAP}px`)
  })

  it('says on each cell the attribute, the value and how many tracks hold it', () => {
    const { layer } = lay()
    const [first, , third] = cellButtons(layer)
    expect(first.title.split('\n')[0]).toBe('biosample: K562 · 2 tracks')
    expect(third.title.split('\n')[0]).toBe('biosample: HepG2 · 1 track')
    expect(first.getAttribute('aria-label')).toBe('biosample: K562. Tick its tracks')
  })

  it('ticks the tracks of a cell’s value at a press, and adds them with ⇧', () => {
    const { layer, made } = lay()
    const [k562, ctcf, hepg2] = cellButtons(layer)
    const parent = vi.fn()
    document.body.addEventListener('click', parent)
    k562.click()
    expect([...made.store.ticked].sort()).toEqual(['A', 'C'])
    hepg2.click()
    expect([...made.store.ticked]).toEqual(['B'])
    ctcf.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect([...made.store.ticked].sort()).toEqual(['A', 'B'])
    // The press is the strip's: the view under it does not take it as well.
    expect(parent).not.toHaveBeenCalled()
    document.body.removeEventListener('click', parent)
  })

  it('opens an attribute’s menu at a press on its name', () => {
    const { layer, opened } = lay()
    all<HTMLButtonElement>(layer, '.attribute-strip-head')[1].click()
    expect(opened).toEqual(['target'])
  })

  it('keeps its buttons while what is drawn stays the same, moving them with the lanes', () => {
    const { layer, controls, made } = lay()
    const before = cellButtons(layer)
    const moved = lanesOf(made, ['A', 'B', 'C'], 130)
    const again = paintStrip(recording().ctx, planOf(made), moved, 100, '#222222')
    controls.sync(again.cells, again.heads)
    expect(cellButtons(layer)).toEqual(before)
    expect(cellButtons(layer).every((button, at) => before[at] === button)).toBe(true)
    expect(before[0].style.top).toBe('131px')
  })

  it('builds its buttons again when what is drawn changes', () => {
    const { layer, controls, made } = lay()
    const before = cellButtons(layer)
    made.store.describe(new Map([['B', { biosample: 'GM12878', target: 'RAD21' }]]))
    const again = paintStrip(recording().ctx, planOf(made), lanesOf(made, ['A', 'B', 'C'], 100), 100, '#222222')
    controls.sync(again.cells, again.heads)
    const after = cellButtons(layer)
    expect(after[2]).not.toBe(before[2])
    expect(after[2].title.split('\n')[0]).toBe('biosample: GM12878 · 1 track')
  })

  it('counts on a cell every track holding its value, one not drawn among them', () => {
    const { layer, controls, made } = lay([...TRACKS, { label: 'D', attributes: { lab: 'Snyder' }, visible: false }])
    expect(cellButtons(layer)[0].title.split('\n')[0]).toBe('biosample: K562 · 2 tracks')
    // A track that is not drawn takes the value: the cells drawn are the same.
    made.store.describe(new Map([['D', { biosample: 'K562' }]]))
    const again = paintStrip(recording().ctx, planOf(made), lanesOf(made, ['A', 'B', 'C'], 100), 100, '#222222')
    controls.sync(again.cells, again.heads)
    expect(cellButtons(layer)[0].title.split('\n')[0]).toBe('biosample: K562 · 3 tracks')
  })

  it('takes every button away when cleared', () => {
    const { layer, controls } = lay()
    controls.clear()
    expect(layer.children).toHaveLength(0)
  })
})
