// @vitest-environment jsdom
/**
 * What a map key is headed (§7.5): the score picker's word, once; what was
 * derived from it, where that is another word; and the despeckle, last.
 *
 * Pinned on the panel rather than on `keyTitle` because the bug lived between
 * the two halves: the despeckle's words were read off the end of the
 * derivation's label, which begins with the normalisation's own name, and the
 * key put the picker's word — the same name — in front of it again. `ICE ICE ·
 * smoothed 3 × 3` on the map's key and the lower reading's, `VC VC`, `Counts
 * counts`; and an O/E key, which names the baseline by the panel's own word
 * instead of the label, said nothing of a despeckle at all.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LowerPresentation } from '@/ui/LowerReading'
import { MatrixPanel, type DerivePresentation } from '@/ui/MatrixPanel'
import { BASELINE_SCORE, scoreChoices } from '@/ui/scores'
import type { MatrixResult } from '@/worker/protocol'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
const built: MatrixPanel[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
})

afterEach(() => {
  for (const panel of built.splice(0, built.length)) panel.destroy()
  vi.restoreAllMocks()
  teardown()
})

const N = 16

/** Counts falling off with distance, so every derivation has something to say. */
function block(): MatrixResult {
  const values = new Float32Array(N * N)
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) values[r * N + c] = 40 / (1 + Math.abs(r - c)) + ((r * 7 + c) % 3)
  return {
    nrows: N,
    ncols: N,
    values,
    rowExtent: [0, N],
    colExtent: [0, N],
    rowGroups: [{ label: 'IV', start: 0, end: N, unitStart: 0 }],
    colGroups: [{ label: 'IV', start: 0, end: N, unitStart: 0 }],
    level: 'bin',
    binsPerCell: 1,
  } as unknown as MatrixResult
}

const CHOICES = scoreChoices({ hasWeights: true })

/** A score picker's entry and the derivation it asks for, as the session hands them over. */
function reading(score: string, derive: Partial<DerivePresentation>): { current: string; derive: DerivePresentation; balance: boolean } {
  const choice = CHOICES.find((entry) => entry.id === score)
  if (choice === undefined) throw new Error(`no ${score} score`)
  return {
    current: score,
    balance: choice.balance,
    derive: {
      expected: false,
      smooth: '0',
      correlate: false,
      baseline: choice.baseline === true,
      ...(choice.normalise === undefined ? {} : { normalise: choice.normalise }),
      onExpectedChange: () => {},
      onSmoothChange: () => {},
      ...derive,
    },
  }
}

function map(upper: ReturnType<typeof reading>, lower?: ReturnType<typeof reading>): MatrixPanel {
  const below: LowerPresentation | undefined =
    lower === undefined
      ? undefined
      : {
          on: true,
          set: true,
          onToggle: () => {},
          scores: { choices: CHOICES, current: lower.current, onChange: () => {} },
          derive: lower.derive,
          scale: { transform: 'log10', colormap: 'default' },
          onScaleChange: () => {},
          balance: lower.balance,
          read: null,
        }
  const panel = new MatrixPanel({
    binsize: 1000,
    detachedControls: true,
    hideTitle: true,
    balance: upper.balance,
    derive: upper.derive,
    scores: { choices: CHOICES, current: upper.current, onChange: () => {} },
    initial: { transform: 'log10', colormap: 'default', defaults: { transform: 'log10', colormap: 'default' } },
    ...(below === undefined ? {} : { lower: below }),
  })
  built.push(panel)
  document.body.append(panel.el, panel.controlsEl)
  return panel
}

/** Every key's title on the map, the upper reading's first. */
async function titles(panel: MatrixPanel): Promise<string[]> {
  panel.setData(block(), 'IV')
  // The keys are set by the frame that draws the block, and the lower reading's
  // by the one after it installs its layer.
  for (let frame = 0; frame < 2; frame++) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  // The second file's key is there and hidden on a map of one file.
  return Array.from(panel.el.querySelectorAll('.map-key:not(.hidden) .map-key-title')).map((node) => node.textContent ?? '')
}

describe('the map key’s title', () => {
  it('says a normalisation’s name once, with the despeckle after it', async () => {
    const [ice] = await titles(map(reading('ice', { smooth: '1' })))
    expect(ice).toBe('ICE · smoothed 3 × 3 (log10)')
    const [vc] = await titles(map(reading('vc', { smooth: '2' })))
    expect(vc).toBe('VC · smoothed 5 × 5 (log10)')
  })

  it('says `counts` and `balanced` once, with the despeckle after them', async () => {
    const [counts] = await titles(map(reading('count', { smooth: '1' })))
    expect(counts).toBe('Counts · smoothed 3 × 3 (log10)')
    const [balanced] = await titles(map(reading('balanced', { smooth: 'a50' })))
    expect(balanced).toBe('Balanced · smoothed adaptively (log10)')
  })

  it('names the despeckle on an O/E as it does on counts', async () => {
    const [plain] = await titles(map(reading('ice', { expected: true })))
    expect(plain).toMatch(/^ICE O\/E \(/)
    const [smoothed] = await titles(map(reading('ice', { expected: true, smooth: '1' })))
    expect(smoothed).toMatch(/^ICE O\/E · smoothed 3 × 3 \(/)
    const [adaptive] = await titles(map(reading('balanced', { expected: true, smooth: 'a50' })))
    expect(adaptive).toMatch(/^Balanced O\/E · smoothed adaptively \(/)
  })

  it('names the baseline once, smoothed or not', async () => {
    const [expected] = await titles(map(reading(BASELINE_SCORE, { smooth: '1' })))
    expect(expected).toMatch(/^Expected · smoothed 3 × 3 \(/)
  })

  it('leaves a map nothing was done to as it was', async () => {
    expect((await titles(map(reading('balanced', {}))))[0]).toBe('Balanced (log10)')
    expect((await titles(map(reading('ice', {}))))[0]).toBe('ICE (log10)')
  })

  it('heads the lower reading’s key by the same rule', async () => {
    const [upper, lower] = await titles(
      map(reading('balanced', {}), reading('ice', { smooth: '1' })),
    )
    expect(upper).toMatch(/^◥ Balanced/)
    expect(lower).toBe('◣ ICE · smoothed 3 × 3 (log10)')
    const panel = map(reading('balanced', {}), reading('ice', { expected: true, smooth: '1' }))
    const [, oe] = await titles(panel)
    expect(oe).toMatch(/^◣ ICE O\/E · smoothed 3 × 3 \(/)
    // And its line of the caption, which put the score's word in front of the
    // derivation that begins with it.
    const detail = panel.figureCaption(new Date()).detail
    expect(detail).toContain('below the diagonal: ICE · O/E · smoothed 3 × 3 · log2')
    expect(detail).not.toMatch(/ICE · ICE/)
  })
})
