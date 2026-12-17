/**
 * ⌘F in the 1D browser: a sequence, found exactly, and walked hit by hit (§8.8).
 *
 * The motif search is a task — a consensus, a price, two lanes, a run to keep.
 * This is a text editor's find: one box, every exact hit on both strands of the
 * reference as it reads on screen, edits and all, **one lane** of them, and two
 * arrows at that lane's right end that go to the hit before and the one after
 * and **select its letters** on the sequence lane — so a hit found is a hit
 * copied, or typed over, with no more aim taken. Typing searches as it goes;
 * an edit searches again; Enter is the next hit and ⇧Enter the one before.
 *
 * The lane is an ordinary row of the Tracks card, drawn, coloured and moved
 * as any other — `derived`, so it is not kept across a reload, as a find is
 * not — and its controls are this module's: the box, the strands, the count,
 * the arrows and the ×, laid over the lane's right end by the browser.
 */

import type { AnnotationEntry, FeatureSet } from '../annotations/types'
import type { AnnotationStore } from '../annotations/store'
import type { AnnotationClient } from '../annotations/worker/client'
import type { FindResult } from '../annotations/worker/protocol'
import { FIND_HIT_LIMIT } from '../annotations/find'
import { FeatureBuilder } from '../annotations/featureset'
import { shortBases } from '../genome/sequenceEdit'
import { el, fmt } from './dom'
import { iconButton, setPressed } from './icons'

/** One hit, in the coordinates of the sequence as it reads. */
export interface FoundHit {
  contig: string
  start: number
  end: number
  /** `1` forward, `-1` reverse, `0` a palindrome found on both. */
  strand: number
}

/** What the find asks of the browser it is in. */
export interface SequenceFindHost {
  readonly client: AnnotationClient
  readonly store: AnnotationStore
  /** The reference to search: the row being edited, else the first sequence row shown. */
  reference(): AnnotationEntry | null
  /** The sequences a find searches, by the axis's names: those the browser is showing. */
  sequences(reference: AnnotationEntry): string[]
  /** Where a place is along the axis — the order the arrows walk — or `null` off it. */
  unitOf(contig: string, bp: number): number | null
  /** Where a search starts walking from: the letters selected, else the left of the view. */
  here(): number
  /** Go to a hit and select its letters. */
  show(hit: FoundHit): void
  /** Hand the keys back to the tracks: Escape in the box. */
  leave(): void
  /** Something drawn changed. */
  changed(): void
}

/** How long typing rests before the search runs. */
const TYPING_REST_MS = 140

/** The find's row, the box over it, and the hits it walks. */
export class SequenceFind {
  /** The controls laid over the lane's right end. */
  readonly bar: HTMLElement
  private readonly input: HTMLInputElement
  private readonly strands: HTMLButtonElement
  private readonly count: HTMLElement
  /** The row the hits are drawn in, while the find is open. */
  private row: string | null = null
  /** The reference the hits are of. */
  private searched: string | null = null
  private query = ''
  private bothStrands = true
  private hits: FoundHit[] = []
  private current = -1
  private truncated = false
  private reason: string | null = null
  private running = false
  /** Bumped by every search, so an answer to a query since retyped is dropped. */
  private generation = 0
  private timer: number | null = null
  /** Go to a hit when the search under way lands: typed, or asked for by Enter. */
  private goOnLanding = false
  /** The caret is owed to the box, once it is over its lane. */
  private focusPending = false
  /** Where the last search looked, where that was one sequence of several: ` in IV`. */
  private scope = ''

  constructor(private readonly host: SequenceFindHost) {
    this.input = el('input', {
      class: 'input find-input',
      type: 'text',
      placeholder: 'find a sequence',
      title:
        'A sequence to find exactly, on both strands: A, C, G, T and N, pasted with its spaces and ' +
        'numbers if need be. Enter goes to the next hit, ⇧Enter to the one before.',
      attrs: { spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Find a sequence' },
    })
    this.input.addEventListener('input', () => this.typed())
    this.input.addEventListener('keydown', (event) => this.onKey(event))
    this.strands = iconButton('arrow-left-right', 'Both strands: the reverse complement too', () => this.toggleStrands(), {
      class: 'btn btn-icon find-strands',
      size: 14,
      pressed: true,
    })
    this.count = el('span', { class: 'find-count', attrs: { 'aria-live': 'polite' } })
    const prev = iconButton('chevron-left', 'The hit before (⇧Enter)', () => this.step(-1), { class: 'btn btn-icon find-step', size: 15 })
    const next = iconButton('chevron-right', 'The next hit (Enter)', () => this.step(1), { class: 'btn btn-icon find-step', size: 15 })
    const close = iconButton('x', 'Close the find, and its lane', () => this.close(), { class: 'btn btn-icon find-close', size: 14 })
    this.bar = el('div', { class: 'find-bar hidden', attrs: { role: 'search' } }, this.input, this.strands, this.count, prev, next, close)
    // The tracks' own gestures stay the tracks': a press in the bar is the bar's.
    this.bar.addEventListener('pointerdown', (event) => event.stopPropagation())
  }

  /** Whether the find is open: its row is on the Tracks card. */
  get open(): boolean {
    return this.row !== null
  }

  /** The find's row, while it is open. */
  get rowId(): string | null {
    return this.row
  }

  /** The reference the hits are in. */
  get reference(): string | null {
    return this.searched
  }

  /** The hit the arrows stand on, or `null`. */
  get currentHit(): FoundHit | null {
    return this.current >= 0 ? (this.hits[this.current] ?? null) : null
  }

  /** Whether the box has the caret. */
  get focused(): boolean {
    return document.activeElement === this.input
  }

  /**
   * Open the find, its row under the reference's, and put the caret in its box
   * — with `seed`, the letters selected, in it and searched for. `false` where
   * there is no sequence to search.
   */
  start(seed?: string): boolean {
    const reference = this.host.reference()
    if (reference === null) return false
    if (this.row === null || this.host.store.byId(this.row) === undefined) {
      const row = this.host.store.begin({
        card: 'linear',
        kind: 'segments',
        source: { kind: 'derived', name: 'find' },
        label: 'find',
      })
      this.row = row.id
      this.host.store.update(row.id, { status: 'ready', payload: { kind: 'features', data: emptySet() }, summary: 'no sequence typed' })
      const under = this.host.store.entries.findIndex((entry) => entry.id === reference.id)
      if (under >= 0) this.host.store.moveTo(row.id, under + 1)
    }
    this.bar.classList.remove('hidden')
    if (seed !== undefined && seed !== '' && seed !== this.query) {
      this.input.value = seed
      this.typed(true)
    }
    // The caret goes in once the bar is over its lane: a row just begun has no
    // lane until the next frame, and a box that is not shown takes no focus.
    this.focusPending = true
    this.placed(this.bar.style.visibility !== 'hidden')
    return true
  }

  /** The bar was placed over its lane, or found none to go over: where it is shown, the caret it is owed. */
  placed(shown: boolean): void {
    if (!shown || !this.focusPending) return
    this.focusPending = false
    this.input.focus({ preventScroll: true })
    this.input.select()
  }

  /** The next hit, or the one before: Enter and ⇧Enter, and the arrows. */
  step(by: 1 | -1): void {
    if (this.timer !== null || this.running) {
      // Typed but not yet searched, or searching: go once the answer lands.
      this.goOnLanding = true
      if (this.timer !== null) this.flush()
      return
    }
    if (this.hits.length === 0) return
    this.current = this.current < 0 ? (by > 0 ? 0 : this.hits.length - 1) : (this.current + by + this.hits.length) % this.hits.length
    this.sync()
    this.host.show(this.hits[this.current])
    this.host.changed()
  }

  /** Search again, as the sequence now reads: after an edit, the hits stay where the arrows were. */
  rerun(): void {
    if (this.row === null || this.query === '') return
    void this.search(false)
  }

  /** Close the find and take its row away. */
  close(): void {
    const row = this.row
    this.reset()
    if (row !== null) this.host.store.remove(row)
    this.host.changed()
  }

  /**
   * Notice the row was closed from elsewhere — its × on the Tracks card — and
   * put the find away with it.
   */
  sync(): void {
    if (this.row !== null && this.host.store.byId(this.row) === undefined) this.reset()
    this.count.textContent = this.countText()
    this.count.title = this.reason ?? ''
    setPressed(this.strands, this.bothStrands)
    this.strands.title = this.bothStrands
      ? 'Both strands: the reverse complement too — press for the forward strand alone'
      : 'The forward strand alone — press for both'
  }

  destroy(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    this.bar.remove()
  }

  private reset(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    this.row = null
    this.hits = []
    this.current = -1
    this.reason = null
    this.generation += 1
    this.bar.classList.add('hidden')
  }

  private countText(): string {
    if (this.query === '') return ''
    if (this.reason !== null) return 'not a sequence'
    if (this.running && this.hits.length === 0) return 'finding…'
    if (this.hits.length === 0) return 'no hit'
    const of = `${fmt.int(this.hits.length)}${this.truncated ? '+' : ''}`
    return this.current < 0 ? `${of} hits` : `${fmt.int(this.current + 1)} of ${of}`
  }

  private typed(now = false): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.goOnLanding = true
    if (now) {
      this.timer = null
      void this.search(true)
      return
    }
    this.timer = window.setTimeout(() => this.flush(), TYPING_REST_MS)
  }

  private flush(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    void this.search(this.goOnLanding)
  }

  private toggleStrands(): void {
    this.bothStrands = !this.bothStrands
    this.sync()
    void this.search(false)
  }

  private onKey(event: KeyboardEvent): void {
    // The box's own keys stop here; a chord — the palette, ⌘F again — goes on
    // to the app, which leaves what is typed into a box alone.
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      this.step(event.shiftKey ? -1 : 1)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      this.step(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      this.host.leave()
    }
  }

  /**
   * Search, and — where `go` — go to the first hit at or after where the
   * reader is: the letters selected, else the view's left edge.
   */
  private async search(go: boolean): Promise<void> {
    const generation = ++this.generation
    const reference = this.host.reference()
    const query = this.input.value
    this.query = query.trim()
    if (reference === null || this.row === null || this.query === '') {
      this.hits = []
      this.current = -1
      this.reason = null
      this.updateRow([], emptySet(), reference)
      return
    }
    const before = this.currentHit
    const beforeUnit = before === null ? null : this.host.unitOf(before.contig, before.start)
    this.running = true
    this.sync()
    let result: FindResult
    try {
      result = await this.host.client.request<'find'>({
        kind: 'find',
        entry: reference.id,
        query: this.query,
        bothStrands: this.bothStrands,
        limit: FIND_HIT_LIMIT,
        contigs: this.host.sequences(reference),
      })
    } catch (err) {
      if (generation !== this.generation) return
      this.running = false
      this.reason = err instanceof Error ? err.message : String(err)
      this.hits = []
      this.current = -1
      this.updateRow([], emptySet(), reference)
      return
    }
    if (generation !== this.generation || this.row === null) return
    this.running = false
    this.searched = reference.id
    this.reason = result.reason ?? null
    this.truncated = result.truncated
    const placed = hitsOf(result.hits)
      .map((hit) => ({ hit, unit: this.host.unitOf(hit.contig, hit.start) }))
      .filter((each): each is { hit: FoundHit; unit: number } => each.unit !== null)
      .sort((a, b) => a.unit - b.unit || b.hit.strand - a.hit.strand)
    this.hits = placed.map((each) => each.hit)
    const go_ = go || this.goOnLanding
    this.goOnLanding = false
    if (this.hits.length === 0) this.current = -1
    else if (go_) {
      const from = this.host.here()
      const at = placed.findIndex((each) => each.unit >= from - 1e-6)
      this.current = at < 0 ? 0 : at
    } else if (beforeUnit !== null) {
      // After an edit, the hit nearest where the arrows stood.
      let best = 0
      for (let i = 1; i < placed.length; i++) {
        if (Math.abs(placed[i].unit - beforeUnit) < Math.abs(placed[best].unit - beforeUnit)) best = i
      }
      this.current = best
    } else this.current = -1
    this.scope = result.searched.length === 1 ? ` in ${result.searched[0]}` : ''
    this.updateRow(this.hits, result.hits, reference)
    if (go_ && this.current >= 0) this.host.show(this.hits[this.current])
    this.host.changed()
  }

  /** The row's hits, its name and its line on the Tracks card. */
  private updateRow(hits: readonly FoundHit[], set: FeatureSet, reference: AnnotationEntry | null): void {
    this.sync()
    if (this.row === null) return
    const label = this.query === '' ? 'find' : `find ${shortBases(this.query.toUpperCase().replace(/\s+/g, ''), 16)}`
    const summary =
      this.reason !== null
        ? this.reason
        : this.query === ''
          ? 'no sequence typed'
          : `${hits.length === 0 ? 'no hit' : `${fmt.int(hits.length)}${this.truncated ? '+' : ''} ${hits.length === 1 ? 'hit' : 'hits'}`}` +
            `${this.bothStrands ? ' on both strands' : ' on the forward strand'}` +
            (reference === null ? '' : ` of ${reference.label}`) +
            this.scope
    this.host.store.update(this.row, { label, summary, payload: { kind: 'features', data: set } })
  }
}

/** The hits of a find, one per interval of its set. */
function hitsOf(set: FeatureSet): FoundHit[] {
  const out: FoundHit[] = []
  for (let i = 0; i < set.length; i++) {
    out.push({ contig: set.contigs[set.contig[i]] ?? '', start: set.start[i], end: set.end[i], strand: set.strand[i] })
  }
  return out
}

/** No hits: what the lane draws before anything is typed. */
function emptySet(): FeatureSet {
  return new FeatureBuilder().finish()
}
