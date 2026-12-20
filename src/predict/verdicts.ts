/**
 * What the agreement check decided, kept for the life of the page (§34.18).
 *
 * The check is §34.5's: a window through the accelerator and the same window
 * through WebAssembly, because onnxruntime-web's WebGPU provider silently
 * miscompiles an activation and a GPU that disagrees must be dropped rather
 * than left drawing plausible, wrong numbers. It is also, measured, **most of
 * the wait**: opening the 60 MB yeast model took 79 seconds in a browser with
 * a software adapter, of which 5 were reading the graph and **74 were the
 * check** — it reads the model a second time, on the other runtime, and runs a
 * forward pass through each.
 *
 * Paid once per model, not once per open. A reader who runs one model, runs a
 * second, and comes back to the first pays it twice; so does one who goes back
 * and forward and runs again, which is a new engine over the same bytes. The
 * answer cannot have changed in between: the same weights, the same runtime,
 * the same GPU, inside one live page.
 *
 * **In memory, and only in memory.** Not `localStorage`, and that is the
 * decision rather than an omission. A stored verdict would outlive a driver
 * update, a browser update and a machine the laptop was never checked on, and
 * the failure it would then cause is the silent one this check exists to
 * prevent — a lane of wrong numbers with nothing on it to say so. A page
 * reload is cheap; being wrong about this is not.
 *
 * Keyed by the model's digest alone. The provider cannot change under a live
 * page: the adapter is asked for once, and a model that was dropped to the
 * processor is reopened on the processor by {@link Verdict.provider} rather
 * than by being checked again.
 */

import type { Provider } from './runtime'

/** What was decided about one model, and how to open it next time. */
export interface Verdict {
  /**
   * The provider to open on without checking — `wasm` where the accelerator
   * was dropped, absent where it was kept and the best one may be chosen
   * again.
   */
  provider?: Provider
  /** The largest relative disagreement seen, where the check ran. */
  disagreement?: number
  /** The sentence the check produced, repeated so the run still says it. */
  note?: string
}

const held = new Map<string, Verdict>()

/** What was decided about this model, or `null` where it has not been checked. */
export function verdictFor(digest: string): Verdict | null {
  if (digest === '') return null
  return held.get(digest) ?? null
}

/**
 * Remember what the check decided about this model.
 *
 * A model opened with no digest is not remembered: the key would be shared by
 * every such model, and a verdict about one applied to another is exactly the
 * wrong answer in the one place being wrong is silent.
 */
export function rememberVerdict(digest: string, verdict: Verdict): void {
  if (digest === '') return
  held.set(digest, verdict)
}

/** Forget everything, for the tests. */
export function resetVerdicts(): void {
  held.clear()
}
