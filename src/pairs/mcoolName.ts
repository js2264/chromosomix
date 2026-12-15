import { sampleSuffix, type PairsSample } from './sample'

/**
 * What an `.mcool` written from an imported `.pairs` is called:
 * `Hum53.pairs.gz` → `Hum53.mcool`, the pairs file's own stem without the
 * `.pairs`, `.gz` (or `.bgz`) or `.px2` it came with.
 *
 * A sample of the records says so, and which: `Hum53.sample-0.1.mcool`, and
 * `Hum53.sample-0.1-seed7.mcool` where the seed is not the default (§3.7). It is
 * another map of the same library, and the download of the whole file and of a
 * tenth of it must not land under one name — the second as `Hum53 (1).mcool`.
 *
 * Its own module because two runtimes need it: the worker, which writes the
 * file, and the session, which has to ask where it goes *before* the worker
 * starts — a save dialog is opened from the press, and the press is long gone
 * by the time a whole ladder of resolutions has been written (`ui/export.ts`).
 */
export function mcoolNameFor(uri: string, sample?: PairsSample | null): string {
  const leaf = uri.split(/[\\/]/).pop() ?? 'pairs'
  const stem = leaf.replace(/\.px2$/i, '').replace(/\.b?gz$/i, '').replace(/\.pairs$/i, '')
  return `${stem || 'pairs'}${sample == null ? '' : sampleSuffix(sample)}.mcool`
}
