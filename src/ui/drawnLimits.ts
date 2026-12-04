/**
 * The pair each lane was last drawn against, for the Tracks card (§8.8).
 *
 * The card is built from the store, and a track on autoscale has no pair in the
 * store: *auto* means the range of what is in view, which only the lanes know,
 * as they draw. So the card's limits row used to fall back on the one range the
 * store did hold — the file's own, out of a bigWig's header — and printed
 * `auto · 0.113 – 1406` in its boxes and under them, for the whole of a session,
 * beside an ATAC lane reading `0 – 86.5` over the window on screen. Two numbers
 * for the axis of one track, the card's never the one in force; and a reader
 * nudging the ceiling from the box started from a number that was not on screen,
 * and from a floor the lane was not drawn from (auto anchors a one-signed track
 * at zero).
 *
 * So the lanes report the pair here as they draw — beside a map
 * (`ui/AnnotationLanes.ts`) and in the 1D browser (`ui/BrowserView.ts`), the
 * screen's paint only and never an export's — and the row listens, as the map's
 * clip boxes are handed the scale its renderer resolved (`ui/ClipRange.ts`). The
 * shape is `ui/modCodes.ts`'s, a fact about the lanes kept by entry for a card
 * built from the store, with one difference: a code met is kept for good, and a
 * pair is replaced by the next one drawn.
 *
 * **The last drawn wins.** A track drawn in two places can be drawn against two
 * pairs — above an off-diagonal stretch of a map and beside it, or on a deck's
 * companion taken off the chain — and the row is one row, so it shows the pair
 * of the lane that moved last, which is the lane the reader is moving. Each pair
 * is the range of a lane on screen; the file's extent was the range of none.
 *
 * Kept by entry id, which is unique in the page (`annotations/store.ts`'s
 * `mintAnnotationId`), so two tabs' stores cannot read each other's pairs.
 */

/** A value axis as drawn: its foot and its head, in the units the store keeps limits in. */
export interface DrawnPair {
  min: number
  max: number
}

const drawn = new Map<string, DrawnPair>()
const listeners = new Set<(entries: ReadonlySet<string>) => void>()
let changed = new Set<string>()
let queued = false

/**
 * Record the pair a lane was drawn against. Tells the rows only when it moved,
 * and after the paint rather than inside it: once per batch, as a microtask,
 * so a frame that redraws twenty lanes writes twenty rows once and never
 * touches the DOM between two lanes of a canvas.
 */
export function noteDrawnLimits(entry: string, pair: DrawnPair): void {
  if (!Number.isFinite(pair.min) || !Number.isFinite(pair.max)) return
  const held = drawn.get(entry)
  if (held !== undefined && held.min === pair.min && held.max === pair.max) return
  drawn.set(entry, { min: pair.min, max: pair.max })
  changed.add(entry)
  if (queued) return
  queued = true
  queueMicrotask(() => {
    queued = false
    const batch = changed
    changed = new Set()
    for (const listener of [...listeners]) listener(batch)
  })
}

/** The pair this entry's lane was last drawn against, if it has been drawn. */
export function drawnLimitsOf(entry: string): DrawnPair | undefined {
  return drawn.get(entry)
}

/**
 * Be told which entries were drawn against a new pair. Returns the
 * unsubscribe; a row gone from the page calls it from its own listener, as
 * the mod-code picker does.
 */
export function onDrawnLimits(listener: (entries: ReadonlySet<string>) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Forget every pair — for a test, which must not inherit the last one's lanes. */
export function resetDrawnLimits(): void {
  drawn.clear()
  changed = new Set()
}
