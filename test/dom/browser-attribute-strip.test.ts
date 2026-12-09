// @vitest-environment jsdom
/**
 * The attribute strip in the 1D browser (§8.24, §8.8): drawn under a switch of
 * its own, the *attribute strip*, and not the name column's — after the names'
 * column where there is one, and alone before the handles' room where the
 * names are written over the tracks, the default — and that switch on the
 * Tracks card, after the name column's, on to begin with.
 *
 * Held through the buttons laid over the strip, which are laid from what the
 * paint drew: where the first cell is is where the strip was drawn. The strip's
 * own drawing is held to its calls in `attribute-strip.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { attributeSettingsFor } from '@/annotations/attributeSettings'
import type { Attributes } from '@/annotations/attributes'
import { AnnotationClient } from '@/annotations/worker/client'
import { AnnotationStore } from '@/annotations/store'
import { GroupSettings } from '@/annotations/groups'
import { ManualStore } from '@/annotations/manual'
import { assemblyOf } from '@/genome/assembly'
import { SequenceSelection } from '@/genome/selection'
import { GROUP_BAR } from '@/render/lane'
import { BrowserView } from '@/ui/BrowserView'
import { getPlotOptions, PLOT_OPTION_LABELS, setPlotOptions } from '@/ui/plotOptions'
import type { PlotOptions } from '@/render/heatmap'
import { all, setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
let before: PlotOptions
const built: BrowserView[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
  window.sessionStorage.clear()
  before = getPlotOptions()
  setPlotOptions({ text: true, gutter: false, strip: true })
})

afterEach(() => {
  for (const view of built.splice(0, built.length)) view.destroy()
  setPlotOptions(before)
  teardown()
  window.sessionStorage.clear()
})

/** A worker that takes every request and answers none. */
class SilentWorker {
  onmessage: unknown = null
  onerror: unknown = null
  postMessage(): void {}
  terminate(): void {}
}

const frame = (): Promise<unknown> => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))

/** A browser of two described bigWig lanes, `assay` drawn, laid out. */
async function mount(): Promise<{ view: BrowserView; store: AnnotationStore }> {
  const key = `browser-strip-${Math.random()}.bw`
  const store = new AnnotationStore(key, { persist: false })
  const tracks: Array<[string, Attributes]> = [
    ['ATAC', { assay: 'ATAC-seq' }],
    ['Pol II', { assay: 'ChIP-seq' }],
  ]
  for (const [label, attributes] of tracks) {
    const entry = store.begin({
      card: 'linear',
      kind: 'track',
      label,
      source: { kind: 'remote', url: `${label}.bw`, name: `${label}.bw` },
      attributes,
    })
    store.update(entry.id, { status: 'ready' })
  }
  attributeSettingsFor(store.memoryKey).setDrawn(['assay'])
  const view = new BrowserView({
    assembly: assemblyOf({ uri: key, name: key, contigs: [{ name: 'I', length: 1_000 }], origin: 'sizes' }),
    store,
    client: new AnnotationClient(() => new SilentWorker() as unknown as Worker),
    selection: new SequenceSelection(),
    groups: new GroupSettings(key),
    manual: new ManualStore(key),
    onLocusChange: () => {},
  })
  built.push(view)
  document.body.append(view.el, view.sideEl)
  view.remeasure()
  await frame()
  return { view, store }
}

const cells = (view: BrowserView): HTMLElement[] => all<HTMLElement>(view.el, '.attribute-strip-cell')

/** The Tracks card's switch for the strip, or none. */
const stripSwitch = (view: BrowserView): HTMLButtonElement | undefined =>
  all<HTMLButtonElement>(view.sideEl, '.btn-toggle').find((node) =>
    node.title.startsWith(PLOT_OPTION_LABELS.strip.label),
  )

describe('the attribute strip in the browser', () => {
  it('is drawn with the names over the tracks, alone before the handles’ room', async () => {
    const { view } = await mount()
    const laid = cells(view)
    expect(laid).toHaveLength(2)
    // Just past the groups' bars: no names' column, and nothing in a group.
    expect(laid[0].style.left).toBe(`${GROUP_BAR + 2}px`)
    expect(all(view.el, '.attribute-strip-head')).toHaveLength(1)
  })

  it('stands after the names’ column when there is one', async () => {
    setPlotOptions({ gutter: true })
    const { view } = await mount()
    const laid = cells(view)
    expect(laid).toHaveLength(2)
    expect(Number.parseFloat(laid[0].style.left)).toBeGreaterThan(GROUP_BAR + 2 + 30)
  })

  it('is put away by its own switch, after the name column’s on the Tracks card and on to begin with', async () => {
    const { view } = await mount()
    const toggle = stripSwitch(view)
    expect(toggle?.getAttribute('aria-pressed')).toBe('true')
    const previous = toggle?.previousElementSibling as HTMLButtonElement | null
    expect(previous?.title.startsWith(PLOT_OPTION_LABELS.gutter.label)).toBe(true)
    // Both step aside while the ideogram is drawn, which has neither.
    expect(toggle?.classList.contains('axis-only')).toBe(true)
    toggle?.click()
    expect(getPlotOptions().strip).toBe(false)
    expect(toggle?.getAttribute('aria-pressed')).toBe('false')
    await frame()
    expect(cells(view)).toHaveLength(0)
    toggle?.click()
    await frame()
    expect(cells(view)).toHaveLength(2)
  })
})
