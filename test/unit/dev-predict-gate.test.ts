/**
 * Tracks predicted from the sequence, behind the dev features switch (§29.3,
 * §34).
 *
 * Switched off, a reader sees **nothing** of the feature: the task is not
 * offered on any file and not greyed with a sentence on it, and it is not in
 * the catalogue the shell and the site read. Switched on, each of those comes
 * back, which is what makes this a gate rather than a deletion. The single
 * file is without the feature for a reason of its own — it can fetch neither
 * a catalogue nor a model (§34.5) — which is a second gate, and the last case
 * here pins the one line that closes it.
 *
 * Without a `// @dev-feature` header on purpose: the half that matters most —
 * that nothing shows — is the state `npm test` runs in, and a gate tested only
 * under `--mode dev` would never be tested in the mode it guards.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { taskCatalogue } from '@/analysis/catalogue'
import { buildAnalysisContext } from '@/analysis/context'
import { TASKS, runnableTasks, tasksFor } from '@/analysis/registry'
import { TRACK_RUNNERS } from '@/analysis/run/tracks'
import { RUNNERS } from '@/analysis/run/index'
import { PREDICT_MODEL_TASKS } from '@/analysis/tasks/predicted'

// §34.21: one task per model. Any of them answers for the gate, which is
// about the venue and the dev flag they all share.
const PREDICTED_TASK = PREDICT_MODEL_TASKS[0]
import { DEV_FEATURES, devFeature, resetDevFeatures } from '@/state/devFeatures'
import type { AnalysisContext } from '@/analysis/types'

afterEach(() => {
  resetDevFeatures(null)
})

/** A reference loaded and nothing else, which is the file this task is for. */
function context(): AnalysisContext {
  return buildAnalysisContext({
    uri: 'genome.fa',
    layout: 'cool',
    binsize: 1000,
    nBins: 100,
    hasGenomes: false,
    hasWeights: false,
    scoreColumns: ['count'],
    contigs: {
      length: 1,
      columns: ['name', 'length'],
      data: { name: ['chrI'], length: Float64Array.from([230_218]) },
    },
    genomes: null,
    displayGenomes: null,
    entries: [],
    framing: null,
    blockLoaded: false,
    blockBytes: 0,
  })
}

describe('predicting tracks', () => {
  it('is a dev feature with a reason of its own, like every other', () => {
    expect(Object.keys(DEV_FEATURES)).toContain('predict')
    expect(DEV_FEATURES.predict).toMatch(/\S/)
    expect(PREDICTED_TASK.dev).toBe('predict')
    expect(TASKS.map((task) => task.id)).toContain('predict-gcp')
  })

  it('offers nothing with the switch off — not a row, not a greyed one', () => {
    resetDevFeatures(false)
    expect(devFeature('predict')).toBe(false)
    expect(tasksFor(context()).map((task) => task.id)).not.toContain('predict-gcp')
    expect(runnableTasks(context()).map((task) => task.id)).not.toContain('predict-gcp')
    expect(taskCatalogue().map((task) => task.id)).not.toContain('predict-gcp')
  })

  it('offers it again when the page has asked for it', () => {
    resetDevFeatures(true)
    expect(devFeature('predict')).toBe(true)
    expect(tasksFor(context()).map((task) => task.id)).toContain('predict-gcp')
    expect(taskCatalogue({ dev: true }).map((task) => task.id)).toContain('predict-gcp')
  })

  it('runs in a venue of its own, so neither worker map claims it (§34.7)', () => {
    expect(PREDICTED_TASK.venue).toBe('predict')
    expect(Object.keys(TRACK_RUNNERS)).not.toContain('predict-gcp')
    expect(Object.keys(RUNNERS)).not.toContain('predict-gcp')
  })

  it('is compiled out of the single file, which can fetch no model (§34.5)', () => {
    const config = readFileSync(join(__dirname, '..', '..', 'vite.standalone.config.ts'), 'utf8')
    expect(config).toMatch(/__PREDICT__:\s*'false'/)
    // And left in everywhere else, where a page can reach a bucket.
    const site = readFileSync(join(__dirname, '..', '..', 'vite.config.ts'), 'utf8')
    expect(site).toMatch(/__PREDICT__:\s*'true'/)
  })
})
