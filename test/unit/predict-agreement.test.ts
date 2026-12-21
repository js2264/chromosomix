// @dev-feature predict
/**
 * What happens to an accelerator that cannot be checked (§34.5).
 *
 * The check exists because onnxruntime-web's WebGPU provider silently
 * miscompiles an activation this repository's own model is built from: a GPU
 * that disagrees with the processor is dropped, because the alternative is a
 * lane of plausible, wrong numbers with nothing on it to say so.
 *
 * It has a blind spot, and a real model found it. The check runs the model a
 * second time *on the processor*, whose runtime holds the weights and every
 * working tensor in one 32-bit heap. Borzoi needs about 3.7 GB for one window
 * and so cannot run there at all — while sitting comfortably on a GPU with
 * gigabytes to spare. Refusing it would be the check denying a reader the one
 * runtime that can run their model, to guard against a fault neither runtime
 * has been shown to have. So an unavailable reference keeps the accelerator
 * and says the check was not made; only a reference that *ran and disagreed*
 * drops it.
 */

import { describe, expect, it } from 'vitest'

import { AGREEMENT_TOLERANCE, ReferenceUnavailable, agreementVerdict } from '@/predict/runtime'

describe('what the agreement check decides', () => {
  it('keeps the accelerator, and says nothing, when the two agree', () => {
    for (const worst of [0, 1e-9, AGREEMENT_TOLERANCE / 2, AGREEMENT_TOLERANCE]) {
      const verdict = agreementVerdict(worst, null)
      expect(verdict.keepAccelerator).toBe(true)
      expect(verdict.note).toBeUndefined()
    }
  })

  it('drops the accelerator, and says by how much, when they differ', () => {
    const verdict = agreementVerdict(0.25, null)
    expect(verdict.keepAccelerator).toBe(false)
    expect(verdict.note).toMatch(/different values/)
    expect(verdict.note).toMatch(/25\.0 %/)
    expect(verdict.note).toMatch(/on the processor instead/)
  })

  it('drops it just past the tolerance, and not just inside it', () => {
    expect(agreementVerdict(AGREEMENT_TOLERANCE, null).keepAccelerator).toBe(true)
    expect(agreementVerdict(AGREEMENT_TOLERANCE * 1.0001, null).keepAccelerator).toBe(false)
  })

  it('treats a disagreement that is not a number as a disagreement', () => {
    // `NaN <= tolerance` is false, and a check that returned nothing comparable
    // has not shown the two to agree.
    const verdict = agreementVerdict(Number.NaN, null)
    expect(verdict.keepAccelerator).toBe(false)
  })

  it('keeps the accelerator when the processor could not run the model', () => {
    const verdict = agreementVerdict(null, 'std::bad_alloc')
    expect(verdict.keepAccelerator).toBe(true)
    expect(verdict.note).toMatch(/too large to run on the processor/)
    expect(verdict.note).toMatch(/could not be made/)
    // And it tells the reader what to do about it, rather than only what happened.
    expect(verdict.note).toMatch(/compare them with measured data/)
  })

  it('prefers the unavailable reference over any number beside it', () => {
    // If the reference never ran, whatever `disagreement` holds is not a
    // comparison and must not be read as one.
    const verdict = agreementVerdict(0.9, 'std::bad_alloc')
    expect(verdict.keepAccelerator).toBe(true)
    expect(verdict.note).toMatch(/too large to run on the processor/)
  })
})

describe('the error that says the reference could not run', () => {
  it('carries its reason, and is an Error the worker can tell apart', () => {
    const error = new ReferenceUnavailable('std::bad_alloc')
    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(ReferenceUnavailable)
    expect(error.reason).toBe('std::bad_alloc')
    expect(error.name).toBe('ReferenceUnavailable')
    expect(error.message).toMatch(/std::bad_alloc/)
  })

  it('is not matched by an ordinary failure, which must still propagate', () => {
    // The accelerator's own run failing is this model not working here, and
    // belongs in front of the reader as itself.
    expect(new Error('failed to call OrtRun()')).not.toBeInstanceOf(ReferenceUnavailable)
  })
})
