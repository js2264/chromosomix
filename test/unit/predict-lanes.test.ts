// @dev-feature predict
/**
 * A predicted lane: what it draws, what it asks for, and what it refuses
 * (§34.4).
 *
 * The set is the part a reader meets as *the track filling in*, so the
 * properties checked here are the ones that are visible: a window that has
 * landed is drawn, one that has not is a gap and is asked for once, two
 * overlapping windows are blended rather than stepped, a view too wide to
 * predict says so instead of starting an hour of arithmetic, and a track drawn
 * in CPM is the arcsinh undone.
 */

import { describe, expect, it } from 'vitest'

import { PredictedSet, VIEW_CAP, type PredictedWindow } from '../../src/annotations/worker/predicted'
import { packHalf } from '../../src/predict/f16'
import { outputOf, weightAt } from '../../src/predict/grid'
import type { LaneFrame } from '../../src/render/lane'
import { LocusAxis } from '../../src/render/locus'
import { laneNote, profileOf } from '../../src/render/tracks'

const TRACKS = 2
const GEOMETRY = { input: 16000, output: 2000, offset: 7000 }
const CONTIGS = [{ name: 'I', length: 100_000 }]

function makeSet(overrides: Partial<ConstructorParameters<typeof PredictedSet>[0]> = {}): PredictedSet {
  return new PredictedSet({
    set: 'set',
    tracks: TRACKS,
    geometry: GEOMETRY,
    contigs: CONTIGS,
    space: 'arcsinh',
    scale: [2, 4],
    ...overrides,
  })
}

/** A window whose every base of track `t` is `t + k`, so a blend is checkable. */
function flatWindow(set: PredictedSet, k: number, values: number[]): PredictedWindow {
  const out = new Float32Array(TRACKS * set.grid.output)
  for (let t = 0; t < TRACKS; t++) out.fill(values[t], t * set.grid.output, (t + 1) * set.grid.output)
  return { contig: 'I', k, values: packHalf(out) }
}

/** A window that ramps from `from` to `to` across its output, per track. */
function rampWindow(set: PredictedSet, k: number, from: number, to: number): PredictedWindow {
  const out = new Float32Array(TRACKS * set.grid.output)
  for (let t = 0; t < TRACKS; t++) {
    for (let j = 0; j < set.grid.output; j++) {
      out[t * set.grid.output + j] = from + ((to - from) * j) / (set.grid.output - 1)
    }
  }
  return { contig: 'I', k, values: packHalf(out) }
}

const row = { set: 'set', track: 0, units: 'arcsinh' as const }

describe('a predicted lane', () => {
  it('draws a window that has landed, at base resolution', () => {
    const set = makeSet()
    set.add([flatWindow(set, 10, [1.5, 2.5])])
    const answer = set.sample(row, [{ contig: 'I', start: 18_200, end: 18_400 }], 1, true, null)
    expect(answer.regions).toHaveLength(1)
    const region = answer.regions[0]
    expect(region.starts).toHaveLength(200)
    for (const value of region.values) expect(value).toBeCloseTo(1.5, 2)
  })

  it('reads the track the row names, and nothing else', () => {
    const set = makeSet()
    set.add([flatWindow(set, 10, [1.5, 2.5])])
    const second = set.sample({ ...row, track: 1 }, [{ contig: 'I', start: 18_200, end: 18_400 }], 1, true, null)
    for (const value of second.regions[0].values) expect(value).toBeCloseTo(2.5, 2)
  })

  it('undoes the model’s arcsinh where the row is drawn in CPM', () => {
    const set = makeSet()
    set.add([flatWindow(set, 10, [1.5, 2.5])])
    const cpm = set.sample({ ...row, units: 'cpm' }, [{ contig: 'I', start: 18_200, end: 18_400 }], 1, true, null)
    // scale[0] is 2, so CPM is sinh(1.5) × 2.
    for (const value of cpm.regions[0].values) expect(value).toBeCloseTo(Math.sinh(1.5) * 2, 1)
  })

  it('blends two windows across their overlap rather than stepping between them', () => {
    const set = makeSet()
    // Two neighbours that disagree: 0 everywhere in one, 10 in the other. Across
    // the fade the answer must walk from one to the other, and at the tile edge
    // — where both weigh a half — sit exactly between.
    set.add([flatWindow(set, 10, [0, 0]), flatWindow(set, 11, [10, 10])])
    const edge = 11 * set.grid.tile
    const answer = set.sample(row, [{ contig: 'I', start: edge - 150, end: edge + 150 }], 1, true, null)
    const values = [...answer.regions[0].values]
    expect(values[0]).toBeLessThan(1) // well inside window 10
    expect(values[values.length - 1]).toBeGreaterThan(9) // well inside window 11
    expect(values[150]).toBeCloseTo(5, 0) // the seam itself, half of each
    // Monotone across the fade: a step would show as a jump.
    for (let at = 1; at < values.length; at++) expect(values[at]).toBeGreaterThanOrEqual(values[at - 1] - 1e-3)
  })

  it('agrees with the weights the grid declares', () => {
    const set = makeSet()
    set.add([rampWindow(set, 10, 0, 1), rampWindow(set, 11, 0, 1)])
    const edge = 11 * set.grid.tile
    const at = edge + 40
    const answer = set.sample(row, [{ contig: 'I', start: at, end: at + 1 }], 1, true, null)
    // What the blend should be, from the grid's own arithmetic.
    let sum = 0
    let weight = 0
    for (const k of [10, 11]) {
      const j = at - outputOf(set.grid, k).start
      if (j < 0 || j >= set.grid.output) continue
      const w = weightAt(set.grid, j)
      sum += w * (j / (set.grid.output - 1))
      weight += w
    }
    expect(answer.regions[0].values[0]).toBeCloseTo(sum / weight, 2)
  })

  it('asks for a window it has not got, once, and draws nothing there meanwhile', () => {
    const set = makeSet()
    const asked: Array<{ contig: string; windows: number[] }> = []
    const wants = (_set: string, contig: string, windows: number[]): void => {
      asked.push({ contig, windows })
    }
    const region = [{ contig: 'I', start: 18_200, end: 18_400 }]
    expect(set.sample(row, region, 1, false, wants).regions).toHaveLength(0)
    expect(asked).toEqual([{ contig: 'I', windows: [10] }])
    // Asked again in the same breath — the next frame of a pan — it is not
    // asked for twice: the page is already working on it.
    set.sample(row, region, 1, false, wants)
    expect(asked).toHaveLength(1)
  })

  it('draws a window the model could not read as a gap, and stops asking', () => {
    const set = makeSet()
    const asked: number[][] = []
    set.add([{ contig: 'I', k: 10, values: null }])
    set.sample(row, [{ contig: 'I', start: 18_200, end: 18_400 }], 1, false, (_s, _c, windows) => asked.push(windows))
    expect(asked).toEqual([])
  })

  it('refuses a view too wide to predict as it is browsed, and says so', () => {
    const set = makeSet()
    const asked: number[][] = []
    const whole = [{ contig: 'I', start: 0, end: 100_000 }] // 56 windows, past the cap
    const answer = set.sample(row, whole, 1, false, (_s, _c, windows) => asked.push(windows))
    expect(asked).toEqual([])
    // The state, and the count that makes the blank stretches legible; what to
    // do about it is the card's sentence, which has room to wrap (§34.4).
    expect(answer.note).toMatch(/too wide to fill in/i)
    expect(answer.note).toMatch(/0 of 56 tiles/)
    // The cap is what decides it: a narrower view asks.
    const narrow = [{ contig: 'I', start: 0, end: VIEW_CAP * set.grid.tile - set.grid.tile }]
    set.sample(row, narrow, 1, false, (_s, _c, windows) => asked.push(windows))
    expect(asked.length).toBe(1)
  })

  it('answers a wide view from summaries, without asking for the windows again', () => {
    const set = makeSet()
    set.add([flatWindow(set, 10, [1.5, 2.5]), flatWindow(set, 11, [3, 4])])
    const answer = set.sample(row, [{ contig: 'I', start: 18_000, end: 22_000 }], 1000, false, null)
    expect(answer.regions).toHaveLength(1)
    expect(answer.regions[0].summary).toBe(true)
    // Means in the row's units, from the windows' own tiles.
    const values = [...answer.regions[0].values]
    expect(Math.min(...values)).toBeCloseTo(1.5, 1)
    expect(Math.max(...values)).toBeCloseTo(3, 1)
  })

  it('keeps summaries when a window’s values are let go, so a chromosome still draws', () => {
    // A budget of nothing: every window's full resolution is dropped as it lands.
    const set = makeSet({ budget: 1 })
    set.add([flatWindow(set, 10, [1.5, 2.5])])
    expect(set.stats().bytes).toBe(0)
    const wide = set.sample(row, [{ contig: 'I', start: 18_000, end: 20_000 }], 1000, false, null)
    expect(wide.regions.length).toBeGreaterThan(0)
    // …and asked at base resolution it wants the window back rather than
    // drawing the summary as if it were the data.
    const asked: number[][] = []
    set.sample(row, [{ contig: 'I', start: 18_200, end: 18_400 }], 1, false, (_s, _c, windows) => asked.push(windows))
    expect(asked).toEqual([[10]])
  })

  it('works to the view and draws the margin around it (§34.4)', () => {
    // Every sample is fetched with half a view of margin on each side, and the
    // cap used to be counted against that: a lane stated as filling in up to
    // 86.4 kb stopped at about 43 kb of view, and a reader crossing that line
    // saw no reason for it.
    const set = makeSet()
    const asked: number[][] = []
    // 40 kb on screen — 23 tiles, well inside the cap — fetched with the
    // margin as 80 kb, which is 46 and used to tip it over.
    const seen = [{ contig: 'I', start: 20_000, end: 60_000 }]
    const padded = [{ contig: 'I', start: 0, end: 80_000 }]
    const answer = set.sample(row, padded, 1, false, (_s, _c, windows) => asked.push(windows), seen)
    expect(answer.note).not.toMatch(/too wide/)
    expect(asked).toHaveLength(1)
    // Only the view's own tiles were asked for, not the margin's.
    const wanted = asked[0]
    const first = Math.floor((20_000 - set.grid.fade) / set.grid.tile)
    const last = Math.floor((60_000 - 1 + set.grid.fade) / set.grid.tile)
    expect(Math.min(...wanted)).toBe(first)
    expect(Math.max(...wanted)).toBe(last)
    expect(wanted.length).toBeLessThanOrEqual(VIEW_CAP)
  })

  it('still draws the margin from what it holds', () => {
    const set = makeSet()
    // A window out in the margin, nowhere near the view.
    set.add([flatWindow(set, 2, [1.5, 2.5])])
    const seen = [{ contig: 'I', start: 20_000, end: 24_000 }]
    const padded = [{ contig: 'I', start: 2_000, end: 42_000 }]
    const answer = set.sample(row, padded, 1, true, null, seen)
    // The drawn span is the request's, so a pan into the margin is free where
    // the windows are there.
    expect(answer.regions[0].start).toBeLessThanOrEqual(2_000)
    expect(answer.regions[0].end).toBeGreaterThanOrEqual(42_000)
  })

  it('counts a view past the cap by the view, not by the margin', () => {
    const set = makeSet()
    const asked: number[][] = []
    // 120 kb on screen is 68 tiles: past the cap on its own merits.
    const seen = [{ contig: 'I', start: 0, end: 120_000 }]
    const answer = set.sample(row, seen, 1, false, (_s, _c, w) => asked.push(w), seen)
    expect(asked).toEqual([])
    expect(answer.note).toMatch(/too wide to fill in/)
  })

  it('crosses the origin of a circle, so a plasmid has no seam there (§8.15)', () => {
    // Twenty whole tiles, so the last window's output runs exactly one fade
    // past the end and the first starts one fade before the origin.
    const length = 20 * 1800
    const round = new PredictedSet({
      set: 'set',
      tracks: TRACKS,
      geometry: GEOMETRY,
      contigs: [{ name: 'p', length }],
      circular: ['p'],
      space: 'arcsinh',
      scale: [2, 4],
    })
    const flat = (k: number, value: number): PredictedWindow => {
      const out = new Float32Array(TRACKS * round.grid.output)
      for (let t = 0; t < TRACKS; t++) out.fill(value, t * round.grid.output, (t + 1) * round.grid.output)
      return { contig: 'p', k, values: packHalf(out) }
    }
    // The window before the origin says 2, the one after says 4. Blended, the
    // hundred bases either side of the origin walk from one to the other.
    round.add([flat(19, 2), flat(0, 4)])
    const answer = round.sample(
      { set: 'set', track: 0, units: 'arcsinh' },
      [{ contig: 'p', start: length - 100, end: length }, { contig: 'p', start: 0, end: 100 }],
      1,
      true,
      null,
    )
    const values = answer.regions.flatMap((region) => [...region.values])
    expect(values).toHaveLength(200)
    // No step: neighbours differ by a two-hundredth of the range, never by all of it.
    for (let at = 1; at < values.length; at++) {
      expect(Math.abs(values[at] - values[at - 1])).toBeLessThan(0.05)
    }
    expect(values[0]).toBeGreaterThan(2)
    expect(values[0]).toBeLessThan(2.2)
    expect(values[values.length - 1]).toBeGreaterThan(3.8)
    // Without the declaration the same windows leave the step the fade is for.
    const line = new PredictedSet({
      set: 'set',
      tracks: TRACKS,
      geometry: GEOMETRY,
      contigs: [{ name: 'p', length }],
      space: 'arcsinh',
      scale: [2, 4],
    })
    line.add([flat(19, 2), flat(0, 4)])
    const straight = line.sample(
      { set: 'set', track: 0, units: 'arcsinh' },
      [{ contig: 'p', start: length - 1, end: length }, { contig: 'p', start: 0, end: 1 }],
      1,
      true,
      null,
    )
    const ends = straight.regions.flatMap((region) => [...region.values])
    expect(Math.abs(ends[1] - ends[0])).toBeCloseTo(2, 1)
  })

  it('wants the window across the origin when the view touches it', () => {
    const length = 20 * 1800
    const round = new PredictedSet({
      set: 'set',
      tracks: TRACKS,
      geometry: GEOMETRY,
      contigs: [{ name: 'p', length }],
      circular: ['p'],
      space: 'arcsinh',
      scale: [2, 4],
    })
    const asked: number[][] = []
    round.sample(
      { set: 'set', track: 0, units: 'arcsinh' },
      [{ contig: 'p', start: 0, end: 200 }],
      1,
      false,
      (_s, _c, windows) => asked.push(windows),
    )
    expect(asked).toHaveLength(1)
    expect([...asked[0]].sort((a, b) => a - b)).toEqual([0, 19])
  })

  it('says how much of a wide view is predicted, rather than going quiet (§34.4)', () => {
    // Screenshot of the real app: a 719.8 kb view with three predicted blocks
    // in it. The lane drew data, so it kept its value range and said nothing —
    // and the reader had no way to tell the blank stretches from flat signal.
    const set = new PredictedSet({
      set: 'set',
      tracks: TRACKS,
      geometry: GEOMETRY,
      contigs: [{ name: 'XIII', length: 924_431 }],
      space: 'arcsinh',
      scale: [2, 4],
    })
    const landed: PredictedWindow[] = []
    for (const [from, to] of [
      [90, 180],
      [230, 300],
      [360, 410],
    ]) {
      for (let k = from; k < to; k++) landed.push({ ...flatWindow(set, k, [1.5, 2.5]), contig: 'XIII' })
    }
    set.add(landed)
    const answer = set.sample(row, [{ contig: 'XIII', start: 155_347, end: 875_180 }], 360, false, () => {})
    // Data on the lane *and* something to say about it.
    expect(answer.extent).not.toBeNull()
    expect(answer.note).toMatch(/of 401 tiles/)
    expect(answer.note).toMatch(/too wide/)
    // Short enough for a lane's gutter: the advice is the card's.
    expect((answer.note ?? '').length).toBeLessThanOrEqual(42)
    expect(answer.note).not.toMatch(/zoom|run Predicted/)
  })

  it('says it is predicting while the tiles it asked for are on their way', () => {
    const set = makeSet()
    const asked: number[][] = []
    const first = set.sample(row, [{ contig: 'I', start: 18_000, end: 30_000 }], 1, false, (_s, _c, w) =>
      asked.push(w),
    )
    expect(asked).toHaveLength(1)
    expect(first.note).toMatch(/^predicting/)
    // Asked again before they land: still predicting, not silent.
    const again = set.sample(row, [{ contig: 'I', start: 18_000, end: 30_000 }], 1, false, () => {})
    expect(again.note).toMatch(/^predicting/)
    // They land, and the lane has nothing left to say.
    set.add(asked[0].map((k) => flatWindow(set, k, [1.5, 2.5])))
    const done = set.sample(row, [{ contig: 'I', start: 18_000, end: 30_000 }], 1, false, () => {})
    expect(done.note).toBeUndefined()
  })

  it('keeps its note on the way to the lane, even having drawn something', () => {
    // `profileOf` used to hang the note on the empty profile alone, on the rule
    // that a note means a lane drew nothing. A predicted lane breaks that rule,
    // and the note was silently dropped for every view that had any data in it.
    const set = makeSet()
    set.add([flatWindow(set, 10, [1.5, 2.5])])
    const answer = set.sample(row, [{ contig: 'I', start: 0, end: 100_000 }], 1, false, null)
    expect(answer.note).toBeDefined()
    expect(answer.regions.length).toBeGreaterThan(0)
    // One stretch of chromosome I across 400 pixels, at 250 bases a pixel.
    const axis = new LocusAxis([
      { contig: 'I', unitStart: 0, unitEnd: 400, bpStart: 0, bpPerUnit: 250, contigLength: 100_000 },
    ])
    const frame: LaneFrame = {
      orientation: 'bottom',
      toPixel: (unit) => unit,
      toUnit: (pixel) => pixel,
      domain: [0, 400],
      alongFrom: 0,
      alongTo: 400,
      acrossFrom: 0,
      thickness: 40,
    }
    const profile = profileOf(frame, axis, answer)
    expect(profile.note).toBe(answer.note)
    expect(laneNote([{ profile }])).toEqual({ kind: 'text', text: answer.note })
  })

  it('says where the tiles it is working on are (§34.4)', () => {
    const set = makeSet()
    const asked: number[][] = []
    const seen = [{ contig: 'I', start: 18_000, end: 24_000 }]
    const answer = set.sample(row, seen, 1, false, (_s, _c, w) => asked.push(w), seen)
    expect(asked).toHaveLength(1)
    // Every tile asked for on this frame is in flight from this frame.
    expect(answer.pending).toBeDefined()
    const spans = answer.pending ?? []
    expect(spans.every((span) => span.contig === 'I')).toBe(true)
    // One span per tile, in order: the lane breathes neighbours out of phase,
    // and a run joined into one bar has a single phase and cannot ripple.
    expect(spans).toHaveLength(asked[0].length)
    for (const [at, k] of asked[0].entries()) {
      expect(spans[at].start).toBe(k * set.grid.tile)
      expect(spans[at].end).toBe((k + 1) * set.grid.tile)
    }
  })

  it('stops saying so once the tiles have landed', () => {
    const set = makeSet()
    const asked: number[][] = []
    const seen = [{ contig: 'I', start: 18_000, end: 24_000 }]
    set.sample(row, seen, 1, false, (_s, _c, w) => asked.push(w), seen)
    set.add(asked[0].map((k) => flatWindow(set, k, [1.5, 2.5])))
    const done = set.sample(row, seen, 1, false, () => {}, seen)
    expect(done.pending).toBeUndefined()
    expect(done.note).toBeUndefined()
  })

  it('says nothing is in flight where nothing will be made', () => {
    const set = makeSet()
    // Past the cap: no tile is asked for, so none is pending either — the
    // blank is a blank, and the note is what explains it.
    const wide = [{ contig: 'I', start: 0, end: 200_000 }]
    const answer = set.sample(row, wide, 1, false, () => {}, wide)
    expect(answer.pending).toBeUndefined()
    expect(answer.note).toMatch(/too wide to fill in/)
  })

  it('answers a name the reference spells differently, as every lane does (§5.9)', () => {
    const set = new PredictedSet({
      set: 'set',
      tracks: TRACKS,
      geometry: GEOMETRY,
      contigs: [{ name: 'chrI', length: 100_000 }],
      space: 'arcsinh',
      scale: [2, 4],
    })
    set.add([{ ...flatWindow(set, 10, [1.5, 2.5]), contig: 'I' }])
    const answer = set.sample(row, [{ contig: 'I', start: 18_200, end: 18_400 }], 1, true, null)
    expect(answer.regions).toHaveLength(1)
    expect(answer.regions[0].contig).toBe('I')
  })
})

/**
 * An attribution row's samples (§34.13).
 *
 * A logo row is a view onto the same set as the coverage row beside it: no
 * second model, no second run, and one run's scores read by every track's row.
 * What it has to get right is what it hands over — see the detach below, which
 * is a bug this suite now owns rather than a story.
 */
describe('an attribution row', () => {
  const scored = (set: PredictedSet): void => {
    set.setAttribution({
      contig: 'I',
      start: 10_000,
      tracks: TRACKS,
      length: 4,
      // Track 0 rises, track 1 falls: two rows of one run, told apart.
      scores: new Float32Array([1, 2, 3, 4, -1, -2, -3, -4]),
      bases: new Uint8Array([65, 67, 71, 84]),
    })
  }

  it('draws its own track’s scores, not the other’s', () => {
    const set = makeSet()
    scored(set)
    const seen = [{ contig: 'I', start: 10_000, end: 10_004 }]
    const first = set.sample({ set: 'set', track: 0, units: 'cpm', attribution: true }, seen, 1, true, null)
    const second = set.sample({ set: 'set', track: 1, units: 'cpm', attribution: true }, seen, 1, true, null)
    expect([...(first.regions[0]?.values ?? [])]).toEqual([1, 2, 3, 4])
    expect([...(second.regions[0]?.values ?? [])]).toEqual([-1, -2, -3, -4])
    expect(first.extent).toEqual({ min: 1, max: 4 })
    expect(second.extent).toEqual({ min: -4, max: -1 })
  })

  it('carries the letters of its own region, for the logo', () => {
    const set = makeSet()
    scored(set)
    const answer = set.sample(
      { set: 'set', track: 0, units: 'cpm', attribution: true },
      [{ contig: 'I', start: 10_000, end: 10_004 }],
      1,
      true,
      null,
    )
    expect(answer.logo?.start).toBe(10_000)
    expect([...(answer.logo?.bases ?? [])]).toEqual([65, 67, 71, 84])
    expect([...(answer.logo?.scores ?? [])]).toEqual([1, 2, 3, 4])
  })

  it('hands over copies, so one row’s answer cannot detach the next row’s', () => {
    // The worker posts a reply with `transfersFor`, which transfers
    // `value.buffer` — and the buffer behind a subarray is the whole array it
    // views. A view here would give the first row the run's entire scores,
    // leaving this set holding detached memory and the second row's reply
    // unpostable: a lane stuck at *fetching…* for ever. So: no shared buffers,
    // between the two answers or with what the set keeps.
    const set = makeSet()
    scored(set)
    const seen = [{ contig: 'I', start: 10_000, end: 10_004 }]
    const first = set.sample({ set: 'set', track: 0, units: 'cpm', attribution: true }, seen, 1, true, null)
    const second = set.sample({ set: 'set', track: 1, units: 'cpm', attribution: true }, seen, 1, true, null)
    const held = set.attributed()
    expect(held).not.toBeNull()
    for (const answer of [first, second]) {
      expect(answer.logo?.scores.buffer).not.toBe(held?.scores.buffer)
      expect(answer.logo?.bases.buffer).not.toBe(held?.bases.buffer)
    }
    expect(first.logo?.scores.buffer).not.toBe(second.logo?.scores.buffer)
    expect(first.logo?.bases.buffer).not.toBe(second.logo?.bases.buffer)
    // Each a buffer of its own length, not a view onto a longer one.
    expect(first.logo?.scores.buffer.byteLength).toBe(4 * 4)
  })

  it('says so rather than drawing zeros before a run has scored anything', () => {
    const set = makeSet()
    const answer = set.sample(
      { set: 'set', track: 0, units: 'cpm', attribution: true },
      [{ contig: 'I', start: 10_000, end: 10_004 }],
      1,
      true,
      null,
    )
    expect(answer.note).toMatch(/not attributed yet/)
    expect(answer.regions).toEqual([])
    expect(answer.logo).toBeUndefined()
  })

  it('asks for no windows and reports no tiles: it is a result, not a lane that fills in', () => {
    const set = makeSet()
    scored(set)
    const asked: number[][] = []
    const seen = [{ contig: 'I', start: 10_000, end: 10_004 }]
    const answer = set.sample(
      { set: 'set', track: 0, units: 'cpm', attribution: true },
      seen,
      1,
      true,
      (_s, _c, windows) => asked.push(windows),
      seen,
    )
    expect(asked).toEqual([])
    expect(answer.note).toBeUndefined()
  })

  it('draws nothing where it was not computed, rather than zero', () => {
    const set = makeSet()
    scored(set)
    const answer = set.sample(
      { set: 'set', track: 0, units: 'cpm', attribution: true },
      [{ contig: 'I', start: 9_998, end: 10_006 }],
      1,
      true,
      null,
    )
    const region = answer.regions[0]
    // Four values for eight bases asked about: the unscored ones yield no
    // interval at all rather than an interval of zero, which is how a lane
    // draws nothing there. Zero is a real score — the base that makes no
    // difference — so it has to look different from a base nobody asked about.
    expect([...(region?.values ?? [])]).toEqual([1, 2, 3, 4])
    expect(region?.starts[0]).toBe(10_000)
    expect(region?.ends[3]).toBe(10_004)
  })
})
