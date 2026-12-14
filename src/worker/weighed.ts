/**
 * Which rung answers a balanced read of one that carries no weights (§2).
 *
 * A ladder need not be balanced at every rung. The lab's E. coli micro-C
 * `.mcool` balanced 100 bp to 10 kb and not its 10 bp; a ladder balanced by
 * hand at the rungs somebody meant to look at — `cooler balance` run on the
 * fine end of a `zoomify`d file, not on the rungs above it — carries weights at
 * the bottom and none at the top. Balanced counts are on wherever the open map
 * is balanced (`OpenResult.hasWeights`), so a view of such a file asks a rung
 * with no weights for them, and the read was refused. On a micro-C map opened
 * at 50 bp and balanced only up to 50 bp, the first picture of a chromosome —
 * read at its 1 kb rung, the one nearest a pixel — was the error page, *no
 * /bins/weight column*, and so was every chromosome after it.
 *
 * Balanced counts at that rung are not in the file, so another rung answers:
 *
 * - **the nearest coarser rung that has them**, with the pooling asked for
 *   carried onto its bins: a picture no finer than the one planned, its values
 *   balanced at their own resolution;
 * - **else the nearest finer one, its bins summed to the cell asked**: the
 *   picture planned, each cell a sum of the finer rung's balanced values, as a
 *   resolution the reader adds is drawn (§3.4). Never a cell finer than the one
 *   asked, and exactly that cell wherever the rung's bins divide it, which on a
 *   ladder that `zoomify` or this app wrote they do;
 * - **no further down than the read may go** ({@link FinerReach}): the open map
 *   at the most, where a balanced view is always balanced, so every view's read
 *   is answered and none walks pixels finer than the map that is open; and not
 *   at all for a read whose worth is that it is cheap.
 *
 * Every rung gone round for want of weights is named, the one asked first
 * (`MatrixResult.unweighted`), so the zoom stops asking them (`ui/refine.ts`).
 * Where no rung in reach has weights nothing answers, and the read is refused
 * with {@link unweightedRefusal}, which names them too.
 *
 * Here rather than in `reader.worker.ts` because it is the decision worth
 * testing, and a worker entry point cannot be imported by a test: it touches
 * `self` at module scope. What it needs of the worker is whether a rung carries
 * weights, which opens the rung, so it asks from the nearest rung out and stops
 * at the first that answers.
 */

import { ViewerError } from '../errors'
import { resolutionLabel } from '../units'

/** A stored rung of the open file's ladder: its entry's name, and its bin size in base pairs. */
export interface LadderRung {
  name: string
  binsize: number
}

/**
 * How far **down** the ladder a balanced read may go for weights where no rung
 * above the one it asked carries them (`WorkerRequest` `matrix.finer`).
 *
 * - `'open'`: down to the open map and no further — every view's read.
 * - `'coarser'`: only to rungs coarser than the open map — the whole-genome
 *   picture's first read, which is ungated because it reads a coarser rung, and
 *   must not become the pass over the open map its gate prices (§7.3).
 * - `'none'`: not at all — a stand-in, worth reading only while it is cheaper
 *   than the block it stands in for (§7.2).
 */
export type FinerReach = 'open' | 'coarser' | 'none'

/** Where a balanced read of a rung with no weights is answered from. */
export interface Weighed {
  /** The rung that answers; `null` where no rung in reach carries weights. */
  rung: LadderRung | null
  /** Its bins summed into one cell; 1 where nothing answers. */
  binsPerCell: number
  /** Every rung gone round for want of weights, the one asked for first. */
  skipped: string[]
}

/**
 * The rung that answers a balanced read of `asked`, a rung with no weights.
 *
 * `weighted` is asked about each rung at most once, from the nearest out —
 * every coarser rung first, then the finer ones in reach — and not about any
 * rung past the one that answers.
 */
export async function weighedRung(options: {
  /** The rung asked for, which carries no weights. */
  asked: LadderRung
  /** Its bins summed into one cell, as asked; absent or 1 is a read bin for bin. */
  binsPerCell?: number
  /** Every rung the file stores, the open map's among them, in any order. */
  ladder: readonly LadderRung[]
  /** The open map's bin size, in base pairs. */
  open: number
  /** How far down the read may go; `'open'` when absent. */
  reach?: FinerReach
  /** Whether a rung carries weights. */
  weighted(rung: LadderRung): Promise<boolean>
}): Promise<Weighed> {
  const { asked, open } = options
  const pooled = Math.max(1, options.binsPerCell ?? 1)
  const cell = pooled * asked.binsize
  const skipped = [asked.name]
  const others = options.ladder.filter(
    (rung) => rung.binsize > 0 && rung.name !== asked.name && rung.binsize !== asked.binsize,
  )

  const coarser = others.filter((rung) => rung.binsize > asked.binsize).sort((a, b) => a.binsize - b.binsize)
  for (const rung of coarser) {
    if (await options.weighted(rung)) {
      return { rung, binsPerCell: Math.max(1, Math.round(cell / rung.binsize)), skipped }
    }
    skipped.push(rung.name)
  }

  const reach = options.reach ?? 'open'
  const inReach = (rung: LadderRung): boolean =>
    reach === 'open' ? rung.binsize >= open : reach === 'coarser' ? rung.binsize > open : false
  const finer = others
    .filter((rung) => rung.binsize < asked.binsize && inReach(rung))
    .sort((a, b) => b.binsize - a.binsize)
  for (const rung of finer) {
    if (await options.weighted(rung)) {
      // Whole bins of the finer rung, never fewer than the cell asked holds:
      // the cell itself where they divide it, the next whole number up where
      // they do not — a cell coarser than planned is one the ladder keeps,
      // and one finer would be more cells than the plan allowed for.
      return { rung, binsPerCell: Math.max(1, Math.ceil(cell / rung.binsize - 1e-9)), skipped }
    }
    skipped.push(rung.name)
  }
  return { rung: null, binsPerCell: 1, skipped }
}

/**
 * The refusal of a balanced read no rung in its reach can answer: the asked
 * rung and every one gone round, named as bin sizes in the sentence and as
 * entry names in `detail.unweighted`, for the view that can do something else
 * with the read — the whole-genome picture puts its gate up instead (§7.3).
 */
export function unweightedRefusal(skipped: readonly string[]): ViewerError {
  const sizes = skipped
    .map(Number)
    .filter((size) => Number.isFinite(size) && size > 0)
    .sort((a, b) => a - b)
    .map(resolutionLabel)
  const where = sizes.length === 0 ? '' : ` at ${sizes.join(', ')}`
  return new ViewerError(
    'unsupported',
    `This file has no /bins/weight column${where}, nor at a resolution this read may use instead, ` +
      'so there are no weights to balance with. Run `cooler balance` on it, or view the raw counts.',
    { column: 'weight', unweighted: [...skipped] },
  )
}
