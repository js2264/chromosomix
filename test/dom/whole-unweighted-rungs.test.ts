// @vitest-environment jsdom
/**
 * The whole-genome picture of a ladder balanced only at its fine end (§2, §7.3).
 *
 * A micro-C ladder of 10 bp to 1 kb, as this app writes one from a `.pairs`,
 * balanced at 10, 20 and 50 bp and opened at 50 bp: balanced counts are on, and
 * the picture is planned on the 1 kb rung, which has no weights. Its read may
 * not go down to the open map for them — that is the pass over every pixel the
 * gate prices, and reading a coarser rung is why the gate was not asked — so the
 * reader refuses it, naming the rungs with no weights (`worker/weighed.ts`), and
 * the view used to hand the refusal to the error page. It now takes them off its
 * ladder and plans again: the open map's picture, read at once on a file of few
 * pixels and behind the gate on one of many, which says why and offers the raw
 * counts its coarse rungs do draw.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { WholeView } from '@/ui/WholeView'
import { REFINE_DEFAULT, setRefineEnabled } from '@/ui/refine'
import type { ScoreChoice } from '@/ui/scores'
import type { ReaderClient } from '@/worker/client'
import type { MatrixResult } from '@/worker/protocol'
import { unweightedRefusal } from '@/worker/weighed'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
const views: WholeView[] = []

beforeEach(() => {
  teardown = setUpDom({ canvas: 'stub' })
})

afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  setRefineEnabled(REFINE_DEFAULT)
  teardown()
})

const RUNGS = ['10', '20', '50', '100', '200', '500', '1000']
/** The rungs `cooler balance` was not run on. */
const UNWEIGHTED = ['100', '200', '500', '1000']
const BINSIZE = 50
/** S. cerevisiae, 17 sequences. */
const GENOME_BP = 12_157_105

type Asked = Record<string, unknown> & { kind: string }

/**
 * A reader of that ladder: a balanced read of a rung with no weights whose
 * reach stops above the open map is refused as the worker refuses it, and
 * every other read is answered.
 */
function reader(asked: Asked[]): ReaderClient {
  const answer = (request: Asked): unknown => {
    asked.push(request)
    if (request.kind !== 'matrix') throw new Error(`not asked of this reader: ${request.kind}`)
    const rung = request.rung as string | undefined
    if (request.balance === true && rung !== undefined && UNWEIGHTED.includes(rung) && request.finer === 'coarser') {
      throw unweightedRefusal([rung, ...UNWEIGHTED.filter((name) => name !== rung)])
    }
    const rows = request.rows as [number, number]
    const size = rung === undefined ? BINSIZE : Number(rung)
    const span = Math.ceil(((rows[1] - rows[0]) * BINSIZE) / size)
    const k = (request.binsPerCell as number | undefined) ?? 1
    const cells = Math.max(1, Math.ceil(span / k))
    return {
      nrows: cells,
      ncols: cells,
      values: new Float32Array(1),
      rowExtent: [0, span],
      colExtent: [0, span],
      rowGroups: [{ label: 'I', start: 0, end: cells, unitStart: 0 }],
      colGroups: [{ label: 'I', start: 0, end: cells, unitStart: 0 }],
      level: 'bin',
      binsPerCell: k,
      ...(rung === undefined ? {} : { binsize: size, source: { rows, cols: rows } }),
    } as unknown as MatrixResult
  }
  return {
    request: async (request: Asked) => answer(request),
    cancellable: (request: Asked) => ({ promise: Promise.resolve().then(() => answer(request)), cancel: () => {} }),
  } as unknown as ReaderClient
}

/** The whole genome of that file, with `nnz` stored pixels at the open rung. */
function mount(nnz: number) {
  const asked: Asked[] = []
  const errors: unknown[] = []
  const scores: ScoreChoice[] = []
  const nBins = Math.ceil(GENOME_BP / BINSIZE)
  const view = new WholeView({
    client: reader(asked),
    binsize: BINSIZE,
    rungs: RUNGS,
    nBins,
    displayExtent: [0, nBins],
    nnz,
    nContigs: 17,
    level: 'bin',
    scale: {},
    balance: true,
    hasWeights: true,
    noun: 'chromosome',
    namesGenomes: false,
    onScoreChange: (choice) => scores.push(choice),
    onScaleChange: () => {},
    onOpenRegion: () => {},
    onError: (err) => errors.push(err),
  })
  views.push(view)
  document.body.append(view.el)
  const reads = (): Asked[] => asked.filter((one) => one.kind === 'matrix')
  return { view, reads, errors, scores }
}

async function settle(until: () => boolean): Promise<void> {
  for (let tick = 0; tick < 40 && !until(); tick++) await new Promise((resolve) => setTimeout(resolve, 0))
  // And the turns after it, for whatever the last answer set going.
  for (let tick = 0; tick < 5; tick++) await new Promise((resolve) => setTimeout(resolve, 0))
}

function gate(view: WholeView): HTMLElement | null {
  const actions = view.el.querySelector('.whole-gate-actions')
  const box = actions?.parentElement ?? null
  return box === null || box.classList.contains('hidden') ? null : box
}

function gateButton(view: WholeView, label: string): HTMLButtonElement | undefined {
  return [...view.el.querySelectorAll<HTMLButtonElement>('.whole-gate-actions button')].find(
    (button) => button.textContent === label,
  )
}

describe('the whole-genome picture of a ladder balanced only at its fine end', () => {
  for (const refining of [true, false]) {
    it(`reads the open map at once where it has few pixels (refine on zoom ${refining ? 'on' : 'off'})`, async () => {
      setRefineEnabled(refining)
      const { view, reads, errors } = mount(1_390_736)
      await settle(() => reads().length >= 2)
      const [first, second] = reads()
      // Planned on a rung with no weights, and not allowed down to the open map.
      expect(UNWEIGHTED).toContain(first.rung)
      expect(first.finer).toBe('coarser')
      // Then the open map, with no rung and no reach to bound.
      expect(second.rung).toBeUndefined()
      expect(second.finer).toBeUndefined()
      expect(second.balance).toBe(true)
      expect(reads()).toHaveLength(2)
      expect(errors).toEqual([])
      expect(gate(view)).toBeNull()
    })
  }

  it('puts the gate up where the open map has many, says why, and offers the raw counts', async () => {
    setRefineEnabled(true)
    const { view, reads, errors, scores } = mount(23_050_879)
    await settle(() => gate(view) !== null)
    expect(reads()).toHaveLength(1)
    expect(errors).toEqual([])
    const shown = gate(view)
    expect(shown?.textContent).toContain('reads every stored pixel of the file')
    expect(shown?.textContent).toContain('None of the file’s resolutions coarser than 50 bp carries weights')
    // No rung to open the file at instead: every coarser one is unbalanced.
    expect(gateButton(view, 'open at 1 kb instead')).toBeUndefined()

    gateButton(view, 'view raw counts')?.click()
    expect(scores.map((choice) => [choice.id, choice.balance])).toEqual([['count', false]])
    expect(reads()).toHaveLength(1)

    gateButton(view, 'compute whole genome')?.click()
    await settle(() => reads().length >= 2)
    const computed = reads()[1]
    expect(computed.rung).toBeUndefined()
    expect(computed.balance).toBe(true)
    expect(errors).toEqual([])
  })

  it('still hands any other refusal to the error page', async () => {
    setRefineEnabled(true)
    const asked: Asked[] = []
    const errors: unknown[] = []
    const nBins = Math.ceil(GENOME_BP / BINSIZE)
    const client = {
      cancellable: (request: Asked) => {
        asked.push(request)
        return { promise: Promise.reject(new Error('the file is gone')), cancel: () => {} }
      },
      request: async () => {
        throw new Error('not asked')
      },
    } as unknown as ReaderClient
    const view = new WholeView({
      client,
      binsize: BINSIZE,
      rungs: RUNGS,
      nBins,
      displayExtent: [0, nBins],
      nnz: 1_000,
      nContigs: 17,
      level: 'bin',
      scale: {},
      balance: true,
      hasWeights: true,
      noun: 'chromosome',
      namesGenomes: false,
      onScoreChange: () => {},
      onScaleChange: () => {},
      onOpenRegion: () => {},
      onError: (err) => errors.push(err),
    })
    views.push(view)
    document.body.append(view.el)
    await settle(() => errors.length > 0)
    expect(asked).toHaveLength(1)
    expect(errors.map((err) => (err as Error).message)).toEqual(['the file is gone'])
  })
})
