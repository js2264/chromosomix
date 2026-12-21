/**
 * Windows a lane has asked for and the session has not made yet (SPECS §34.4).
 *
 * The lane and the model are on different threads and run at different speeds:
 * the annotations worker posts what a frame is missing, and the page makes it,
 * one batch at a time, on the model's own worker. A drag raises a want per
 * frame, so the asks arrive faster than the work finishes, and what happens to
 * the overflow is the whole of this file.
 *
 * It used to be dropped — the session returned while a fill was in flight, on
 * the argument that the next frame would ask again. It does not. The worker
 * records a window the moment it posts it and will not post it again for a few
 * seconds, so a batch refused here was a batch nobody asked for twice, and a
 * reader who scrolled got a lane with stretches permanently blank between
 * stretches that had filled.
 *
 * So the overflow waits here instead. Two properties matter and are tested:
 *
 * - **Order is kept.** The first thing asked for is the first thing made, so a
 *   lane fills left to right as it was read rather than in a shuffle.
 * - **The oldest go first when it is full.** The cap is there so a fast drag
 *   across a chromosome does not leave the model grinding for minutes on places
 *   nobody is looking at; the windows furthest behind a moving view are the
 *   ones least likely to still be on screen, and the worker asks again for any
 *   of them that are.
 */

/**
 * How many windows may wait at once: four views' worth (`VIEW_CAP` is 48).
 *
 * Enough that steady scrolling never loses a stretch — a view's worth is made
 * while the next three are asked for — and few enough that the queue is a few
 * seconds of work on a laptop's GPU rather than a minute of it.
 */
export const QUEUE_CAP = 192

/** One sequence's worth of queued windows, oldest first. */
export interface QueuedWindows {
  contig: string
  windows: number[]
}

export class WindowQueue {
  /** Insertion-ordered: `Map` keeps the order its keys were first set in. */
  private readonly held = new Map<string, Set<number>>()

  constructor(private readonly cap: number = QUEUE_CAP) {}

  /** How many windows are waiting, over every sequence. */
  get size(): number {
    let total = 0
    for (const windows of this.held.values()) total += windows.size
    return total
  }

  /** Put windows at the back of the queue, dropping the oldest if it overflows. */
  add(contig: string, windows: readonly number[]): void {
    if (windows.length === 0) return
    const queued = this.held.get(contig) ?? new Set<number>()
    for (const k of windows) queued.add(k)
    this.held.set(contig, queued)
    this.trim()
  }

  /** The next sequence's windows, taken off the queue; `null` when it is empty. */
  take(): QueuedWindows | null {
    for (const [contig, windows] of this.held) {
      this.held.delete(contig)
      if (windows.size > 0) return { contig, windows: [...windows] }
    }
    return null
  }

  /** Forget everything waiting — a model closing, or a reader cancelling. */
  clear(): void {
    this.held.clear()
  }

  private trim(): void {
    let total = this.size
    if (total <= this.cap) return
    for (const [contig, windows] of this.held) {
      for (const k of windows) {
        if (total <= this.cap) break
        windows.delete(k)
        total--
      }
      if (windows.size === 0) this.held.delete(contig)
      if (total <= this.cap) break
    }
  }
}

/**
 * Empty a queue, one batch at a time, until there is nothing left.
 *
 * The loop that goes with the queue, and the half of the fix the queue alone
 * cannot carry: `run` is awaited, so anything added *while* a batch is being
 * made is still there when the batch finishes and is taken on the next turn.
 * That is the whole of what the old code got wrong — it returned instead, and
 * what had been added in the meantime was never asked for again.
 *
 * `open` is re-read each turn, so closing a model stops the drain between
 * batches rather than after the queue runs dry. A batch that throws is logged
 * as a gap by the lane and does not stop the rest: one window the model could
 * not make must not strand every window behind it.
 */
export async function drain(
  queue: WindowQueue,
  run: (next: QueuedWindows) => Promise<void>,
  options: { open?: () => boolean; after?: () => void } = {},
): Promise<void> {
  const open = options.open ?? (() => true)
  while (open()) {
    const next = queue.take()
    if (next === null) return
    try {
      await run(next)
    } catch {
      // A window that could not be made is a gap the lane draws as a gap.
    }
    options.after?.()
  }
}
