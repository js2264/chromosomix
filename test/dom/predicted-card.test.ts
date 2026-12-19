// @vitest-environment jsdom
// @dev-feature predict
/**
 * The Predicted card with several models on it (§34.4, §34.8).
 *
 * The card used to carry one line, because the session held one model and
 * closed it the moment another was run. Several may be open now, so the card
 * is a legend: **a line per model**, in the order they were opened, over rows
 * that each name their own model in their summary. What is pinned here is that
 * the legend tracks the models — one line each, none when none is open, and no
 * line left behind by a model that has gone — because a card still naming a
 * model whose rows have left is a card that lies about what is drawn.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AnnotationLoader } from '@/annotations/loader'
import { AnnotationStore } from '@/annotations/store'
import { AnnotationCard } from '@/ui/AnnotationCard'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
const built: AnnotationCard[] = []

beforeEach(() => {
  teardown = setUpDom()
  sessionStorage.clear()
})

afterEach(() => {
  for (const card of built.splice(0, built.length)) card.destroy()
  teardown()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

function cardOf(notes: () => string[]): AnnotationCard {
  const store = new AnnotationStore('test')
  const card = new AnnotationCard({
    store,
    loader: new AnnotationLoader(store, { request: () => Promise.resolve(null), drop: () => {} } as never, []),
    variant: 'predicted',
    notes,
  })
  built.push(card)
  document.body.append(card.el)
  return card
}

const lines = (card: AnnotationCard): string[] =>
  [...card.el.querySelectorAll('.ann-model-note')].map((node) => node.textContent ?? '')

describe('the Predicted card’s legend', () => {
  it('writes a line for the one model that is open', () => {
    const card = cardOf(() => ['Yeast, 29 tracks · 29 tracks · 29.6 M parameters · metal-3'])
    expect(lines(card)).toEqual(['Yeast, 29 tracks · 29 tracks · 29.6 M parameters · metal-3'])
  })

  it('writes one per model, in the order they were opened', () => {
    const said = ['Yeast, 29 tracks · 29 tracks', 'ChromBPNet K562 · 1 track']
    const card = cardOf(() => said)
    expect(lines(card)).toEqual(said)
  })

  it('takes a line away with the model it named', () => {
    const said = ['one model', 'another model']
    const card = cardOf(() => said)
    expect(lines(card)).toHaveLength(2)
    said.pop()
    card.renamed()
    expect(lines(card)).toEqual(['one model'])
  })

  it('writes nothing at all while no model is open', () => {
    const card = cardOf(() => [])
    expect(lines(card)).toEqual([])
    // …and the block that would hold them is out of the way rather than an
    // empty gap above the rows.
    const block = card.el.querySelector('.ann-model-notes')
    expect(block?.classList.contains('hidden')).toBe(true)
  })

  it('is the Predicted card and not the Tracks card', () => {
    const store = new AnnotationStore('test')
    const plain = new AnnotationCard({
      store,
      loader: new AnnotationLoader(store, { request: () => Promise.resolve(null), drop: () => {} } as never, []),
    })
    built.push(plain)
    document.body.append(plain.el)
    // A card with no predicted variant has no legend block at all.
    expect(plain.el.querySelector('.ann-model-notes')).toBeNull()
  })
})
