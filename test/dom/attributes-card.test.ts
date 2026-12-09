// @vitest-environment jsdom
/**
 * The Attributes card (§8.24), and the pills the Tracks and Contact maps cards'
 * rows carry.
 *
 * The card is held to what it shows and to what each of its controls writes.
 * With no attribute anywhere it says where attributes come from and offers the
 * table. Otherwise, per drawn attribute — until the reader chooses, those with
 * two values or more that are not an identifier, at most three, in the table's
 * order — its name, the palette saying whether the tracks are coloured by it,
 * the eye and the chevron, over its values in the legend's order, each with
 * its colour as a picker and how many tracks and maps hold it; under them the
 * attributes held and not drawn, each a press from being drawn. The palette
 * colours the tracks from their own palette and keeps a line saying so, whose
 * *undo* puts back exactly what it replaced; a colour picked recolours the
 * value's tracks only where the tracks are coloured by the attribute; a value
 * ticks its tracks, and ⇧ adds them.
 *
 * A row's pills are one per drawn attribute it holds, in the value's colour —
 * the colour the strip and the card draw — and a track's pill ticks as a cell
 * of the strip does, where a map's, having no tick, is only a word.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ANNOTATION_PALETTE } from '@/annotations/store'
import { SOFT_PALETTE } from '@/annotations/attributes'
import { colourTracks } from '@/annotations/attributeVerbs'
import { AnnotationLoader } from '@/annotations/loader'
import { AnnotationCard } from '@/ui/AnnotationCard'
import { attributePills, pillColumns } from '@/ui/attributePills'
import { AttributesCard } from '@/ui/AttributesCard'
import { attributeHolders } from '@/ui/AttributeStrip'
import { el } from '@/ui/dom'
import { all, setUpDom, type DomTeardown } from '../support/dom'
import { closeEverything, described, menuRows, rgb, type Described, type TrackSpec } from '../support/attributes'

let teardown: DomTeardown
const cards: AttributesCard[] = []

beforeEach(() => {
  teardown = setUpDom()
  sessionStorage.clear()
})

afterEach(() => {
  closeEverything()
  for (const card of cards.splice(0)) card.destroy()
  teardown()
  sessionStorage.clear()
})

/** Three tracks of a time course: two biosamples, two targets, three stages. */
const TRACKS: TrackSpec[] = [
  { label: 'A', attributes: { biosample: 'K562', target: 'CTCF', stage: '30m' } },
  { label: 'B', attributes: { biosample: 'HepG2', target: 'CTCF', stage: '5m' } },
  { label: 'C', attributes: { biosample: 'K562', target: 'H3K27me3', stage: '10m' } },
]

/**
 * Six tracks holding six attributes: an accession on each (an identifier), one
 * assay for all (one value), and four that describe them.
 */
const SIX: TrackSpec[] = ['a', 'b', 'c', 'd', 'e', 'f'].map((label, at) => ({
  label,
  attributes: {
    accession: `ENCFF00${at}`,
    assay: 'ChIP-seq',
    biosample: at % 2 === 0 ? 'K562' : 'HepG2',
    target: at < 3 ? 'CTCF' : 'RAD21',
    replicate: at % 3 === 0 ? 'rep1' : 'rep2',
    lab: at < 4 ? 'Snyder' : 'Bernstein',
  },
}))

function mount(made: Described): AttributesCard {
  const card = new AttributesCard({ store: made.store, settings: made.settings })
  cards.push(card)
  document.body.append(card.el)
  return card
}

/** The names of the attributes drawn, as the card's groups head them. */
function drawn(card: AttributesCard): string[] {
  return all<HTMLElement>(card.el, '.attribute-group .group-title').map((node) => node.textContent ?? '')
}

/** One drawn attribute's group. */
function group(card: AttributesCard, name: string): HTMLElement {
  const found = all<HTMLElement>(card.el, '.attribute-group').find(
    (node) => node.querySelector('.group-title')?.textContent === name,
  )
  if (found === undefined) throw new Error(`${name} is not drawn`)
  return found
}

/** A drawn attribute's values, each as [value, colour, count]. */
function values(card: AttributesCard, name: string): Array<[string, string, string]> {
  return all<HTMLElement>(group(card, name), '.attribute-value').map((row) => [
    row.querySelector('.attribute-value-name')?.textContent ?? '',
    row.querySelector<HTMLInputElement>('input.attribute-value-colour')?.value ?? '',
    row.querySelector('.attribute-value-count')?.textContent ?? '',
  ])
}

/** The picker of one value. */
function picker(card: AttributesCard, name: string, value: string): HTMLInputElement {
  const row = all<HTMLElement>(group(card, name), '.attribute-value').find(
    (node) => node.querySelector('.attribute-value-name')?.textContent === value,
  )
  const found = row?.querySelector<HTMLInputElement>('input.attribute-value-colour')
  if (found === null || found === undefined) throw new Error(`no picker for ${name}: ${value}`)
  return found
}

/** The button that names one value. */
function valueButton(card: AttributesCard, name: string, value: string): HTMLButtonElement {
  const found = all<HTMLButtonElement>(group(card, name), '.attribute-value-name').find(
    (node) => node.textContent === value,
  )
  if (found === undefined) throw new Error(`no button for ${name}: ${value}`)
  return found
}

function palette(card: AttributesCard, name: string): HTMLButtonElement {
  return group(card, name).querySelector<HTMLButtonElement>('.group-head .btn-toggle') as HTMLButtonElement
}

/** The attributes held and not drawn, as their chips say. */
function rest(card: AttributesCard): string[] {
  return all<HTMLElement>(card.el, '.attributes-rest .attribute-chip').map((node) => node.textContent ?? '')
}

function changeLine(card: AttributesCard): string | null {
  return card.el.querySelector('.attributes-change-line')?.textContent ?? null
}

function undo(card: AttributesCard): void {
  const button = card.el.querySelector<HTMLButtonElement>('.attributes-undo')
  if (button === null) throw new Error('no undo')
  button.click()
}

/** Each track's colour, in the Tracks card's order. */
function colours(made: Described): Array<string | undefined> {
  return made.store.entries.map((entry) => entry.style.colour)
}

/** Pick a colour as the picker's dialog does on closing: the value, then `change`. */
function pick(input: HTMLInputElement, colour: string): void {
  input.value = colour
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('the Attributes card with nothing to show', () => {
  it('says where attributes come from and offers the table, which opens from it', () => {
    const card = mount(described([{ label: 'ATAC' }, { label: 'MNase' }]))
    const hint = card.el.querySelector('.attributes-card .hint')?.textContent ?? ''
    expect(hint).toContain('No attributes yet')
    expect(hint).toContain('a sample sheet')
    expect(card.el.querySelector('.attribute-group')).toBeNull()
    const table = card.el.querySelector<HTMLButtonElement>('.attributes-edit')
    expect(table?.textContent).toBe('edit the table…')
    table?.click()
    expect(document.querySelector('.attribute-table-modal .modal-title')?.textContent).toBe('Attributes')
  })
})

describe('the Attributes card’s drawn attributes', () => {
  it('heads each with its name, the palette, the eye that draws it, and the chevron for its menu', () => {
    const card = mount(described(TRACKS))
    expect(drawn(card)).toEqual(['biosample', 'target', 'stage'])
    for (const name of drawn(card)) {
      const head = group(card, name).querySelector('.group-head') as HTMLElement
      expect(palette(card, name).getAttribute('aria-pressed')).toBe('false')
      expect(head.querySelector('.ann-eye')?.getAttribute('aria-pressed')).toBe('true')
      expect(head.querySelector('.ann-more')).not.toBeNull()
    }
  })

  it('lists the values in the legend’s order, each in a colour of the softer palette, with how many hold it', () => {
    const card = mount(described(TRACKS))
    // 5m before 10m: the numbers in a value are read as numbers.
    expect(values(card, 'stage')).toEqual([
      ['5m', SOFT_PALETTE[0], '1'],
      ['10m', SOFT_PALETTE[1], '1'],
      ['30m', SOFT_PALETTE[2], '1'],
    ])
    expect(values(card, 'biosample')).toEqual([
      ['HepG2', SOFT_PALETTE[0], '1'],
      ['K562', SOFT_PALETTE[1], '2'],
    ])
  })

  it('counts the maps that hold a value with the tracks', () => {
    const card = mount(
      described(TRACKS, [{ uri: 'https://example.org/data/time.mcool', attributes: { stage: '5m', biosample: 'K562' } }]),
    )
    expect(values(card, 'stage')[0]).toEqual(['5m', SOFT_PALETTE[0], '2'])
    expect(values(card, 'biosample')[1]).toEqual(['K562', SOFT_PALETTE[1], '3'])
  })

  it('draws at most three until the reader chooses, leaving out an identifier and an attribute of one value', () => {
    const card = mount(described(SIX))
    expect(drawn(card)).toEqual(['biosample', 'target', 'replicate'])
    expect(rest(card)).toEqual(['accession', 'assay', 'lab'])
    expect(card.el.querySelector('.attributes-rest .hint')?.textContent).toBe('also held:')
  })

  it('draws an attribute held and not drawn at a press on it, after the others', () => {
    const made = described(SIX)
    const card = mount(made)
    all<HTMLButtonElement>(card.el, '.attributes-rest .attribute-chip')
      .find((chip) => chip.textContent === 'lab')
      ?.click()
    expect(drawn(card)).toEqual(['biosample', 'target', 'replicate', 'lab'])
    expect(rest(card)).toEqual(['accession', 'assay'])
    // The reader's choice stands from then on.
    expect(made.settings.chosen).toBe(true)
  })

  it('stops drawing an attribute at a press on its eye, and lists it as held', () => {
    const card = mount(described(TRACKS))
    group(card, 'target').querySelector<HTMLButtonElement>('.ann-eye')?.click()
    expect(drawn(card)).toEqual(['biosample', 'stage'])
    expect(rest(card)).toEqual(['target'])
    for (const name of ['biosample', 'stage']) group(card, name).querySelector<HTMLButtonElement>('.ann-eye')?.click()
    expect(drawn(card)).toEqual([])
    expect(card.el.querySelector('.attributes-rest .hint')?.textContent).toBe('held:')
    expect(rest(card)).toEqual(['biosample', 'target', 'stage'])
  })

  it('opens an attribute’s menu from its chevron, the table among its verbs', () => {
    const card = mount(described(TRACKS))
    group(card, 'biosample').querySelector<HTMLButtonElement>('.ann-more')?.click()
    const rows = menuRows()
    expect(rows[0]).toBe('# biosample')
    expect(rows).toEqual(expect.arrayContaining(['Colour the tracks by it', 'Edit the table…']))
  })

  it('keeps the edit the table… button under the attributes', () => {
    const card = mount(described(TRACKS))
    const host = card.el.querySelector('.attributes-card') as HTMLElement
    expect(host.lastElementChild?.textContent).toBe('edit the table…')
  })
})

describe('colouring the tracks from the card', () => {
  it('colours each track holding the attribute in its value’s colour, from the tracks’ own palette', () => {
    const made = described(TRACKS)
    const card = mount(made)
    palette(card, 'biosample').click()
    expect(palette(card, 'biosample').getAttribute('aria-pressed')).toBe('true')
    // The legend's order, from Okabe–Ito: HepG2 first, then K562.
    expect(values(card, 'biosample').map(([value, colour]) => [value, colour])).toEqual([
      ['HepG2', ANNOTATION_PALETTE[0]],
      ['K562', ANNOTATION_PALETTE[1]],
    ])
    expect(colours(made)).toEqual([ANNOTATION_PALETTE[1], ANNOTATION_PALETTE[0], ANNOTATION_PALETTE[1]])
  })

  it('says what it did, and puts back every track’s colour on undo', () => {
    const made = described(TRACKS)
    const card = mount(made)
    const before = colours(made)
    palette(card, 'biosample').click()
    expect(changeLine(card)).toBe('coloured 3 tracks by biosample')
    undo(card)
    expect(colours(made)).toEqual(before)
    expect(changeLine(card)).toBeNull()
    expect(palette(card, 'biosample').getAttribute('aria-pressed')).toBe('false')
    expect(values(card, 'biosample').map(([, colour]) => colour)).toEqual([SOFT_PALETTE[0], SOFT_PALETTE[1]])
  })

  it('shows the tracks as coloured by an attribute when their colours say so, and draws its values in them', () => {
    const made = described([
      { ...TRACKS[0], colour: '#111111' },
      { ...TRACKS[1], colour: '#222222' },
      { ...TRACKS[2], colour: '#111111' },
    ])
    const card = mount(made)
    expect(palette(card, 'biosample').getAttribute('aria-pressed')).toBe('true')
    expect(values(card, 'biosample').map(([value, colour]) => [value, colour])).toEqual([
      ['HepG2', '#222222'],
      ['K562', '#111111'],
    ])
    expect(palette(card, 'target').getAttribute('aria-pressed')).toBe('false')
  })

  it('offers no palette for an attribute only maps hold', () => {
    const card = mount(
      described(
        [{ label: 'ATAC' }],
        [
          { uri: 'https://example.org/data/a.mcool', attributes: { assay: 'Hi-C' } },
          { uri: 'https://example.org/data/b.mcool', attributes: { assay: 'Micro-C' } },
        ],
      ),
    )
    expect(drawn(card)).toEqual(['assay'])
    expect(palette(card, 'assay').disabled).toBe(true)
  })

  it('recolours a value’s tracks with the colour picked, where the tracks are coloured by the attribute', () => {
    const made = described(TRACKS)
    const card = mount(made)
    palette(card, 'biosample').click()
    const coloured = colours(made)
    pick(picker(card, 'biosample', 'K562'), '#123456')
    expect(colours(made)).toEqual(['#123456', coloured[1], '#123456'])
    expect(picker(card, 'biosample', 'K562').value).toBe('#123456')
    expect(changeLine(card)).toBe('2 tracks of K562 in a new colour')
    undo(card)
    expect(colours(made)).toEqual(coloured)
    expect(picker(card, 'biosample', 'K562').value).toBe(ANNOTATION_PALETTE[1])
  })

  it('changes only the legend with the colour picked, where the tracks are not coloured by the attribute', () => {
    const made = described(TRACKS)
    const card = mount(made)
    const before = colours(made)
    pick(picker(card, 'biosample', 'K562'), '#123456')
    expect(colours(made)).toEqual(before)
    expect(picker(card, 'biosample', 'K562').value).toBe('#123456')
    expect(changeLine(card)).toBe('biosample: K562 in a new colour')
    undo(card)
    expect(picker(card, 'biosample', 'K562').value).toBe(SOFT_PALETTE[1])
  })

  it('says what a colour picked did at once, though the picker keeps the focus once its dialog closes', () => {
    const made = described(TRACKS)
    const card = mount(made)
    palette(card, 'biosample').click()
    // A press on the picker gives it the focus, and the browser leaves it
    // there when its colour dialog closes and `change` fires.
    const input = picker(card, 'biosample', 'K562')
    input.focus()
    pick(input, '#123456')
    expect(colours(made)[0]).toBe('#123456')
    expect(changeLine(card)).toBe('2 tracks of K562 in a new colour')
    // The card is rebuilt, and the keyboard is where it was: on K562's picker.
    expect(document.activeElement).toBe(picker(card, 'biosample', 'K562'))
    expect(picker(card, 'biosample', 'K562')).not.toBe(input)
  })

  it('holds still under a picker in use rather than rebuild it, and catches up once it is left', () => {
    const made = described(TRACKS)
    const card = mount(made)
    const input = picker(card, 'stage', '5m')
    input.focus()
    made.store.describe(new Map([['A', { ...TRACKS[0].attributes, lab: 'Snyder' }]]))
    expect(card.el.contains(input)).toBe(true)
    expect(rest(card)).toEqual([])
    input.blur()
    made.store.describe(new Map([['B', { ...TRACKS[1].attributes, lab: 'Bernstein' }]]))
    expect(card.el.contains(input)).toBe(false)
    expect(drawn(card)).toEqual(['biosample', 'target', 'stage'])
    expect(rest(card)).toEqual(['lab'])
  })
})

describe('ticking the tracks of a value from the card', () => {
  it('ticks the tracks of the value pressed, instead of what was ticked', () => {
    const made = described(TRACKS)
    const card = mount(made)
    made.store.tick(['B'])
    valueButton(card, 'biosample', 'K562').click()
    expect([...made.store.ticked].sort()).toEqual(['A', 'C'])
  })

  it('adds them to what is ticked with ⇧', () => {
    const made = described(TRACKS)
    const card = mount(made)
    valueButton(card, 'stage', '5m').click()
    valueButton(card, 'target', 'H3K27me3').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect([...made.store.ticked].sort()).toEqual(['B', 'C'])
  })
})

describe('the card over time', () => {
  it('shows a track described elsewhere', () => {
    const made = described(TRACKS)
    const card = mount(made)
    made.store.describe(new Map([['B', { ...TRACKS[1].attributes, biosample: 'GM12878' }]]))
    expect(values(card, 'biosample').map(([value, , count]) => [value, count])).toEqual([
      ['GM12878', '1'],
      ['K562', '2'],
    ])
  })

  it('stops listening once destroyed', () => {
    const made = described(TRACKS)
    const card = mount(made)
    card.destroy()
    made.store.describe(new Map([['B', { ...TRACKS[1].attributes, biosample: 'GM12878' }]]))
    expect(values(card, 'biosample').map(([value]) => value)).toEqual(['HepG2', 'K562'])
  })
})

describe('a row’s pills', () => {
  /** The pills a track's row carries, ticking through `pick` when given. */
  function pillsOf(made: Described, id: string, pick?: (name: string, value: string, add: boolean) => void) {
    const columns = pillColumns(made.settings, attributeHolders(made.store, made.settings), made.store)
    return attributePills(made.store.byId(id)?.attributes, columns, pick)
  }

  function words(pills: HTMLElement | null): string[] {
    return pills === null ? [] : all<HTMLElement>(pills, '.attribute-pill').map((pill) => pill.textContent ?? '')
  }

  it('is one pill per drawn attribute the row holds, in the drawn order, each in its value’s colour', () => {
    const made = described([...TRACKS, { label: 'D', attributes: { stage: '10m', lab: 'Snyder' } }])
    const card = mount(made)
    const pills = pillsOf(made, 'A')
    expect(words(pills)).toEqual(['K562', 'CTCF', '30m'])
    const dots = all<HTMLElement>(pills as HTMLElement, '.attribute-pill-dot').map((dot) => dot.style.background)
    expect(dots).toEqual([
      rgb(picker(card, 'biosample', 'K562').value),
      rgb(picker(card, 'target', 'CTCF').value),
      rgb(picker(card, 'stage', '30m').value),
    ])
    expect(all<HTMLElement>(pills as HTMLElement, '.attribute-pill')[0].title).toContain('biosample: K562')
    // A row holding some of them has those alone.
    expect(words(pillsOf(made, 'D'))).toEqual(['10m'])
  })

  it('leaves out an attribute held and not drawn', () => {
    const made = described(SIX)
    expect(words(pillsOf(made, 'a'))).toEqual(['K562', 'CTCF', 'rep1'])
    made.settings.toggleDrawn('target', attributeHolders(made.store, made.settings))
    expect(words(pillsOf(made, 'a'))).toEqual(['K562', 'rep1'])
  })

  // A colour picked on the card changes no row, and the Tracks card's pills
  // follow it all the same: they listen to the reader's choices, not only to the rows.
  it('follows a colour picked on the Attributes card on the Tracks card’s rows, and an attribute put away', () => {
    const made = described(TRACKS)
    const card = mount(made)
    const loader = new AnnotationLoader(made.store, { request: () => Promise.resolve(null), drop: () => {} } as never, [])
    const tracks = new AnnotationCard({ store: made.store, loader, context: 'browser' })
    document.body.append(tracks.el)
    const dotOf = (value: string): string | undefined =>
      all<HTMLElement>(tracks.el, '.attribute-pill')
        .find((pill) => pill.textContent === value)
        ?.querySelector<HTMLElement>('.attribute-pill-dot')?.style.background
    try {
      expect(dotOf('HepG2')).toBe(rgb(picker(card, 'biosample', 'HepG2').value))
      const k562 = rgb(picker(card, 'biosample', 'K562').value)
      pick(picker(card, 'biosample', 'HepG2'), '#123456')
      expect(dotOf('HepG2')).toBe(rgb('#123456'))
      // The other value keeps its colour: a pick is one value's.
      expect(dotOf('K562')).toBe(k562)
      made.settings.toggleDrawn('biosample', attributeHolders(made.store, made.settings))
      expect(dotOf('HepG2')).toBeUndefined()
    } finally {
      tracks.destroy()
    }
  })

  it('is nothing at all for a row that holds none of the drawn attributes', () => {
    const made = described([...SIX, { label: 'g', attributes: { accession: 'ENCFF999' } }, { label: 'h' }])
    expect(pillsOf(made, 'g')).toBeNull()
    expect(pillsOf(made, 'h')).toBeNull()
  })

  it('ticks the tracks of a track’s value, ⇧ adding them, without the press reaching the row', () => {
    const made = described(TRACKS)
    const picked = vi.fn()
    const pills = pillsOf(made, 'C', picked) as HTMLElement
    const row = el('div', {}, pills)
    const rowClicked = vi.fn()
    row.addEventListener('click', rowClicked)
    document.body.append(row)
    const [biosample, target] = all<HTMLElement>(pills, '.attribute-pill')
    expect(biosample.tagName).toBe('BUTTON')
    biosample.click()
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(picked.mock.calls).toEqual([
      ['biosample', 'K562', false],
      ['target', 'H3K27me3', true],
    ])
    expect(rowClicked).not.toHaveBeenCalled()
    expect(biosample.title).toContain('click to tick the tracks of K562')
  })

  it('is only words where there is nothing to tick, as on a map’s row', () => {
    const made = described(TRACKS, [{ uri: 'https://example.org/data/a.mcool', attributes: { biosample: 'K562' } }])
    const columns = pillColumns(made.settings, attributeHolders(made.store, made.settings), made.store)
    const pills = attributePills(made.settings.mapAttributesOf('https://example.org/data/a.mcool'), columns)
    expect(words(pills)).toEqual(['K562'])
    expect(pills?.querySelector('button')).toBeNull()
    expect(pills?.querySelector('.attribute-pill')?.tagName).toBe('SPAN')
  })

  it('takes the tracks’ colours once the tracks are coloured by the attribute', () => {
    const made = described(TRACKS)
    colourTracks(made.store, made.settings, 'biosample')
    const dot = pillsOf(made, 'A')?.querySelector<HTMLElement>('.attribute-pill-dot')
    expect(dot?.style.background).toBe(rgb(made.store.byId('A')?.style.colour ?? ''))
  })
})
