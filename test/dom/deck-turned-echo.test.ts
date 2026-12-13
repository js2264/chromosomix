// @vitest-environment jsdom
/**
 * A pointer on one map of a turned deck, marked on the others (§16.3, §17).
 *
 * At bin level a deck carries the pointer between two maps as the contact it is
 * over — found in one block by `contactAt` and again in the other by
 * `cellOfContact` — because a cell index counts from where each block begins.
 * `cellOfContact` answered `null` on any turned map, and the turn is the deck's:
 * pressing it turns every map (§16.2). So on a turned deck a pointer on a map
 * left no mark on any other map and no tick in any other map's tracks, while a
 * pointer on a track, carried by position rather than by contact, reached them
 * all — the one gesture of the two a reader makes most, missing.
 *
 * Asserted on real panels holding real blocks, through the panels' own two
 * halves of the conversion, so the arithmetic in between is the one the deck
 * runs and not a copy of it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LaneGeometry } from '@/ui/AnnotationLanes'
import type { LowerPresentation } from '@/ui/LowerReading'
import { MatrixPanel } from '@/ui/MatrixPanel'
import { scoreChoices } from '@/ui/scores'
import type { MatrixResult } from '@/worker/protocol'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
const panels: MatrixPanel[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
})

afterEach(() => {
  for (const panel of panels.splice(0)) panel.destroy()
  teardown()
  vi.restoreAllMocks()
})

/** The stretch every map here shows: IV from 200 kb to 400 kb. */
const FROM = 200_000
const TO = 400_000
/** Yeast IV, the sequence the window is of. */
const IV = 1_531_933
/** How far from the diagonal every band reaches: 50 kb. */
const REACH = 50_000

/**
 * A map of IV:200–400 kb at `binsize`, square or turned, as `MapPanel` builds
 * one: told its resolution, then handed its block.
 */
function mapOf(binsize: number, turned: boolean, lower?: LowerPresentation): MatrixPanel {
  const panel = new MatrixPanel({
    binsize,
    detachedControls: true,
    hideTitle: true,
    turn: { on: turned },
    ...(lower === undefined
      ? {}
      : {
          scores: { choices: scoreChoices({ hasWeights: false }), current: 'count', onChange: () => {} },
          lower,
        }),
  })
  panels.push(panel)
  document.body.append(panel.el)
  const n = (TO - FROM) / binsize
  const first = FROM / binsize
  // The distance every band of a deck reaches, which the deck hands each map
  // rather than leaving it to a box jsdom never lays out (`syncTurnReach`).
  panel.setTurnReach(REACH)
  panel.setResolution(binsize)
  panel.setData(
    {
      nrows: n,
      ncols: n,
      values: new Float32Array(n * n).fill(1),
      rowExtent: [first, first + n],
      colExtent: [first, first + n],
      // IV begins the file, so its first bin is bin 0, and it runs on well past
      // the window (`locusAxisFrom`).
      rowGroups: [{ label: 'IV', start: 0, end: n, unitStart: 0, unitLength: IV }],
      colGroups: [{ label: 'IV', start: 0, end: n, unitStart: 0, unitLength: IV }],
      level: 'bin',
      binsPerCell: 1,
      binsize,
    } as unknown as MatrixResult,
    'IV',
  )
  return panel
}

/** The band cell of a turned map over the contact between bins `i` and `j` of its square. */
function bandCellOf(panel: MatrixPanel, i: number, j: number): { row: number; col: number } {
  const turned = (panel as unknown as { turned: { maxSeparation: number; direction: string } }).turned
  const separation = j - i
  const row = turned.direction === 'up' ? turned.maxSeparation - separation : separation
  return { row, col: i + j }
}

/** What the panel hands its lanes, which is where the ticks under the map come from. */
function lanesOf(panel: MatrixPanel): LaneGeometry {
  return (panel as unknown as { laneGeometry(): LaneGeometry }).laneGeometry()
}

describe('a pointer on a turned map, carried to another turned map', () => {
  it('lands on the cell over the same contact', () => {
    const from = mapOf(1000, true)
    const to = mapOf(1000, true)
    expect(from.isTurned()).toBe(true)
    expect(to.isTurned()).toBe(true)
    const pointer = bandCellOf(from, 40, 45)
    const contact = from.contactAt(pointer)
    expect(contact).not.toBeNull()
    expect(contact?.rows.contig).toBe('IV')
    expect(contact?.rows.bp).toBe(FROM + 40_500)
    expect(contact?.cols.bp).toBe(FROM + 45_500)
    const landed = to.cellOfContact(contact!)
    expect(landed).toEqual(pointer)
    expect(to.contactAt(landed!)).toEqual(contact)
  })

  it('lands on the same contact on a coarser map beside it', () => {
    const from = mapOf(1000, true)
    const to = mapOf(5000, true)
    // 240.5 kb × 271.5 kb: the 5 kb bins 48 and 54 of IV, 8 and 14 of the block.
    const contact = from.contactAt(bandCellOf(from, 40, 71))
    const landed = to.cellOfContact(contact!)
    expect(landed).toEqual(bandCellOf(to, 8, 14))
    const back = to.contactAt(landed!)
    expect(back?.rows.bp).toBe(FROM + 42_500)
    expect(back?.cols.bp).toBe(FROM + 72_500)
  })

  it('is marked, on the map and by a tick at each of its two ends in the tracks', () => {
    const from = mapOf(1000, true)
    const to = mapOf(1000, true)
    const heatmap = (to as unknown as { heatmap: { setEchoCell(cell: unknown): void } }).heatmap
    const marked = vi.spyOn(heatmap, 'setEchoCell')
    const pointer = bandCellOf(from, 40, 45)
    to.showHoverEcho(to.cellOfContact(from.contactAt(pointer)!))
    expect(marked).toHaveBeenLastCalledWith(pointer)
    // The middle of bins 40 and 45, in the band's half-bin columns.
    expect(lanesOf(to).echoAnchors).toEqual([81, 91])
  })

  it('says nowhere for a contact further apart than the band reaches', () => {
    const from = mapOf(1000, false)
    const to = mapOf(1000, true)
    const reach = (to as unknown as { turned: { maxSeparation: number } }).turned.maxSeparation
    expect(reach).toBeLessThan(150)
    const contact = from.contactAt({ row: 10, col: 10 + reach + 1 })
    expect(to.cellOfContact(contact!)).toBeNull()
    const inside = from.contactAt({ row: 10, col: 10 + reach })
    expect(to.cellOfContact(inside!)).not.toBeNull()
  })
})

describe('a pointer carried between a turned map and a square one', () => {
  it('lands on a turned map from either triangle of a square one', () => {
    const square = mapOf(1000, false)
    const turned = mapOf(1000, true)
    const above = turned.cellOfContact(square.contactAt({ row: 40, col: 45 })!)
    const below = turned.cellOfContact(square.contactAt({ row: 45, col: 40 })!)
    // One band draws the upper triangle, and a contact is the same pair of
    // places from below the diagonal.
    expect(above).toEqual(bandCellOf(turned, 40, 45))
    expect(below).toEqual(above)
  })

  it('lands on a square map from a turned one, as it always did', () => {
    const turned = mapOf(1000, true)
    const square = mapOf(1000, false)
    expect(square.cellOfContact(turned.contactAt(bandCellOf(turned, 40, 45))!)).toEqual({ row: 40, col: 45 })
  })
})

/**
 * A square with a reading of its own below the diagonal turns into two bands
 * mirrored about one axis (§5.10, §17.2), and the band beneath the fold is the
 * square's lower triangle. A pointer there is reading the lower file, so the
 * contact it is over comes away below the diagonal, and lands back beneath the
 * fold of a map drawn the same way.
 */
describe('a pointer on a mirrored pair', () => {
  /** A lower reading that is on: counts below the diagonal as above it. */
  function lowerReading(): LowerPresentation {
    return {
      on: true,
      set: true,
      onToggle: () => {},
      scores: { choices: scoreChoices({ hasWeights: false }), current: 'count', onChange: () => {} },
      derive: {
        expected: false,
        smooth: '0',
        correlate: false,
        baseline: false,
        onExpectedChange: () => {},
        onSmoothChange: () => {},
      },
      scale: { transform: 'log1p', colormap: 'default' },
      onScaleChange: () => {},
      balance: false,
      read: null,
    }
  }

  it('names the lower triangle from the band beneath the fold, and lands back there', () => {
    const from = mapOf(1000, true, lowerReading())
    const to = mapOf(1000, true, lowerReading())
    const turned = (from as unknown as { turned: { fold?: number } }).turned
    expect(turned.fold).toBeDefined()
    const fold = turned.fold!
    // Bins 40 and 45 of the square, five apart, in the band beneath the fold.
    const below = { row: fold + 5, col: 85 }
    const contact = from.contactAt(below)
    expect(contact?.rows.bp).toBe(FROM + 45_500)
    expect(contact?.cols.bp).toBe(FROM + 40_500)
    expect(to.cellOfContact(contact!)).toEqual(below)
    // …and the band above it is the upper triangle, as on a single band.
    const above = bandCellOf(from, 40, 45)
    expect(from.contactAt(above)?.rows.bp).toBe(FROM + 40_500)
    expect(to.cellOfContact(from.contactAt(above)!)).toEqual(above)
  })

  it('puts a pointer below a square map’s diagonal in the lower band', () => {
    const square = mapOf(1000, false)
    const mirrored = mapOf(1000, true, lowerReading())
    const fold = (mirrored as unknown as { turned: { fold: number } }).turned.fold
    expect(mirrored.cellOfContact(square.contactAt({ row: 45, col: 40 })!)).toEqual({ row: fold + 5, col: 85 })
  })
})
