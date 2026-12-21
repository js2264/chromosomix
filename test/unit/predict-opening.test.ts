// @dev-feature predict
/**
 * The wait nobody could see (§34.18).
 *
 * The download has a percentage and always reported itself. What follows it —
 * hashing what was fetched, reading the graph, and checking an accelerator
 * against WebAssembly, which reads the graph a *second* time and runs a window
 * through each provider — had no numerator and said nothing at all. On
 * Enformer's 989 MB of fp32 that is the longer half of the wait, spent at a
 * progress bar sitting full.
 *
 * None of it can be given a percentage: onnxruntime reports nothing from
 * inside a session create. What it can be given is a name while it runs, and a
 * number once it is done — which is what `openingWords` says, and what this
 * holds it to.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { openingWords } from '@/predict/session'
import { rememberVerdict, resetVerdicts, verdictFor } from '@/predict/verdicts'
import { PREDICT_MODELS, PREDICT_MODEL_TASKS, checkpointOf } from '@/analysis/tasks/predicted'

describe('what opening the model cost', () => {
  it('says nothing about a model that opened quickly', () => {
    // Orca's 19 MB: the phases exist, they are just not worth a sentence.
    expect(openingWords([{ phase: 'reading the graph', seconds: 0.6 }])).toBeNull()
    expect(openingWords([])).toBeNull()
  })

  it('says nothing where the open reported no phases at all', () => {
    expect(openingWords(undefined)).toBeNull()
  })

  it('gives the total and the phases that earned a mention', () => {
    const said = openingWords([
      { phase: 'reading the graph', seconds: 31.4 },
      { phase: 'checking the GPU against the processor', seconds: 17.2 },
    ])
    expect(said).toBe('Opened in 49 s: 31 s reading the graph, 17 s checking the GPU against the processor.')
  })

  it('counts a phase too short to name into the total all the same', () => {
    // The total is what the reader waited; the breakdown is what is worth
    // reading. A phase left out of the list is not left out of the sum.
    const said = openingWords([
      { phase: 'reading the graph', seconds: 40 },
      { phase: 'something brief', seconds: 0.4 },
    ])
    expect(said).toBe('Opened in 40 s: 40 s reading the graph.')
  })

  it('still gives the total where every phase was individually brief', () => {
    const said = openingWords([
      { phase: 'a', seconds: 0.9 },
      { phase: 'b', seconds: 0.9 },
    ])
    expect(said).toBe('Opened in 2 s.')
  })

  it('names the second graph load separately, because it is a second one', () => {
    // A GPU that disagrees is dropped and the model is read again for the
    // processor (§34.5). Three gigabyte-scale loads in one open is a thing the
    // reader should be able to see having happened.
    const said = openingWords([
      { phase: 'reading the graph', seconds: 30 },
      { phase: 'checking the GPU against the processor', seconds: 45 },
      { phase: 'reading the graph again', seconds: 28 },
    ])
    expect(said).toContain('reading the graph again')
    expect(said).toMatch(/^Opened in 103 s/)
  })
})

describe('the check, paid once per model', () => {
  beforeEach(() => resetVerdicts())

  it('has nothing to say about a model it has not seen', () => {
    expect(verdictFor('abc')).toBeNull()
  })

  it('remembers that the accelerator was kept, so the next open skips the check', () => {
    rememberVerdict('abc', { disagreement: 0.0001 })
    const known = verdictFor('abc')
    expect(known).not.toBeNull()
    // No provider forced: the best one may be chosen again, because it was the
    // one that agreed.
    expect(known?.provider).toBeUndefined()
    expect(known?.disagreement).toBe(0.0001)
  })

  it('remembers that the accelerator was dropped, and names the processor', () => {
    // Skipping the check must never promote a GPU back. A model dropped to the
    // processor is reopened *on* the processor, by name.
    rememberVerdict('xyz', { provider: 'wasm', note: 'the GPU disagreed' })
    expect(verdictFor('xyz')?.provider).toBe('wasm')
    expect(verdictFor('xyz')?.note).toBe('the GPU disagreed')
  })

  it('refuses to remember a model with no digest, and never answers for one', () => {
    // The empty key would be shared by every undigested model, and a verdict
    // about one applied to another is wrong in the one place being wrong is
    // silent.
    rememberVerdict('', { provider: 'wasm' })
    expect(verdictFor('')).toBeNull()
  })

  it('keeps one verdict per model', () => {
    rememberVerdict('a', { provider: 'wasm' })
    rememberVerdict('b', {})
    expect(verdictFor('a')?.provider).toBe('wasm')
    expect(verdictFor('b')?.provider).toBeUndefined()
  })
})

describe('one task per model', () => {
  // §34.21: a reader does not come to this card wanting *a square*, they come
  // wanting Orca. The task names the model; the form asks only what is left.
  const task = (id: string) => PREDICT_MODEL_TASKS.find((held) => held.id === id)

  it('names the checkpoints each model is published under', () => {
    const chrom = PREDICT_MODELS.find((held) => held.id === 'predict-chrombpnet')
    expect(chrom?.checkpoints).toHaveLength(3)
    const orca = PREDICT_MODELS.find((held) => held.id === 'predict-orca')
    expect(orca?.checkpoints).toEqual(['orca-h1esc-1m'])
  })

  it('resolves the checkpoint without the form saying, where there is one', () => {
    const orca = PREDICT_MODELS.find((held) => held.id === 'predict-orca')
    expect(orca !== undefined && checkpointOf({}, orca)).toBe('orca-h1esc-1m')
  })

  it('takes the form’s answer where a model is published several times', () => {
    const chrom = PREDICT_MODELS.find((held) => held.id === 'predict-chrombpnet')
    if (chrom === undefined) throw new Error('no chrombpnet')
    expect(checkpointOf({ checkpoint: 'chrombpnet-atac-k562-ENCSR868FGK-fold0' }, chrom)).toBe(
      'chrombpnet-atac-k562-ENCSR868FGK-fold0',
    )
    // …and falls back to the first rather than to nothing, where the stored
    // answer names a checkpoint this model is not about.
    expect(checkpointOf({ checkpoint: 'orca-h1esc-1m' }, chrom)).toBe('chrombpnet-atac-k562-ENCSR868FGK')
  })

  it('switches to the attention checkpoint when the form asks for it', () => {
    const borzoi = PREDICT_MODELS.find((held) => held.id === 'predict-borzoi')
    if (borzoi === undefined) throw new Error('no borzoi')
    expect(checkpointOf({}, borzoi)).toBe('borzoi-k562-f0')
    expect(checkpointOf({ reads: 'attention' }, borzoi)).toBe('borzoi-attention')
  })

  it('leaves a model with no attention checkpoint on its own weights', () => {
    const enformer = PREDICT_MODELS.find((held) => held.id === 'predict-enformer')
    if (enformer === undefined) throw new Error('no enformer')
    expect(checkpointOf({ reads: 'attention' }, enformer)).toBe('enformer-k562')
  })

  it('can answer with either shape where attention is offered', () => {
    expect(task('predict-borzoi')?.outputs).toEqual(['profile', 'matrix'])
    expect(task('predict-enformer')?.outputs).toEqual(['profile'])
    expect(task('predict-orca')?.outputs).toEqual(['matrix'])
  })
})
