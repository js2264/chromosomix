/**
 * What the reader chose about attributes, and what each map is (§8.24):
 * `annotations/attributeSettings.ts`.
 *
 * Held to the section's rules. Until the reader chooses, the default decides
 * what is drawn, and from then on the reader's choice stands. A value's colour
 * is the tracks' own where they are coloured by the attribute, then the colour
 * pinned on it, then the palette in the legend's order — the tracks' palette
 * (§8.1's Okabe–Ito) for the attribute they are coloured by, a softer one for
 * every other, which is ColorBrewer's *Set2* and is checked against it. A map's
 * attributes are kept by file and never by rung, as its name is (§16.10). And
 * because a workspace is a file a stranger can write, what is read back is read
 * field by field.
 *
 * Under node `UiMemory` falls back to a module-level map, which is what is
 * exercised here (`annotation-store.test.ts` says why that is the same thing).
 * Every test takes a key of its own, so neither what is stored nor
 * `attributeSettingsFor`'s one-object-per-file registry carries from one test
 * into the next.
 */

import { describe, expect, it } from 'vitest'

import type { Attributes } from '@/annotations/attributes'
import {
  ATTRIBUTES_SCOPE,
  MAP_ATTRIBUTES_SCOPE,
  attributeSettingsFor,
  cleanMapAttributes,
  lookTakenBack,
  readAttributeLook,
  resolveMapAttributes,
  type AttributeChange,
  type AttributeMaps,
  type AttributeSettings,
} from '@/annotations/attributeSettings'
import { SOFT_PALETTE } from '@/annotations/attributes'
import { ANNOTATION_PALETTE } from '@/annotations/store'
import { recall, remember } from '@/state/UiMemory'

let made = 0

/** Settings no other test has touched. */
function fresh(): AttributeSettings {
  made += 1
  return attributeSettingsFor(`settings-${made}|yeast.cool`)
}

/** How many times `settings` told its listeners something changed, from now on. */
function counted(settings: AttributeSettings): { heard: number; off: () => void } {
  const out = { heard: 0, off: (): void => {} }
  out.off = settings.subscribe(() => {
    out.heard += 1
  })
  return out
}

/** The colours as an object, value → colour, for a comparison that does not care about order. */
const byValue = (colours: ReadonlyMap<string, string>): Record<string, string> => Object.fromEntries(colours)

/** Six ENCODE-like tracks; drawn by default: biosample, target, replicate (`attributes.test.ts`). */
const ENCODE: Attributes[] = [
  { accession: 'ENCFF979PWH', biosample: 'K562', target: 'CTCF', replicate: '1', lab: 'Snyder' },
  { accession: 'ENCFF529HLC', biosample: 'K562', target: 'H3K27me3', replicate: '2', lab: 'Snyder' },
  { accession: 'ENCFF001AAA', biosample: 'K562', target: 'POLR2A', replicate: '1', lab: 'Bernstein' },
  { accession: 'ENCFF002BBB', biosample: 'HepG2', target: 'CTCF', replicate: '2', lab: 'Bernstein' },
  { accession: 'ENCFF003CCC', biosample: 'HepG2', target: 'H3K27me3', replicate: '1', lab: 'Myers' },
  { accession: 'ENCFF004DDD', biosample: 'HepG2', target: 'POLR2A', replicate: '2', lab: 'Myers' },
]

/** The legend of biosample over the tracks and a map, in its order. */
const VALUES = ['GM12878', 'HepG2', 'K562']

describe('the reader’s choices, read back from a workspace', () => {
  it('are nothing when what is read is no record', () => {
    for (const raw of [null, undefined, 'drawn', [], 7]) expect(readAttributeLook(raw)).toEqual({})
  })

  it('keep the drawn names in order, once each whatever their spelling, and only names', () => {
    expect(
      readAttributeLook({ drawn: ['target', 'Biosample', 'TARGET', '', '  ', 7, null, 'biosample', 'stage'] }),
    ).toEqual({ drawn: ['target', 'Biosample', 'stage'] })
  })

  it('keep a choice to draw nothing, which is a choice', () => {
    expect(readAttributeLook({ drawn: [] })).toEqual({ drawn: [] })
  })

  it('keep only colours written #rrggbb, in lower case, under the attribute’s key', () => {
    expect(
      readAttributeLook({
        colours: {
          Biosample: { K562: '#D55E00', HepG2: 'red', GM12878: '#abc', IMR90: 0x0072b2, H1: '#0072b2ff' },
          target: 'blue',
          stage: ['#000000'],
          lab: {},
        },
      }),
    ).toEqual({ colours: { biosample: { K562: '#d55e00' } } })
    expect(readAttributeLook({ colours: { biosample: { K562: 'red' } } })).toEqual({})
  })

  it('keep the attribute the tracks were coloured by as its key', () => {
    expect(readAttributeLook({ colouredBy: ' Cell  Type ' })).toEqual({ colouredBy: 'cell type' })
    expect(readAttributeLook({ colouredBy: '' })).toEqual({})
    expect(readAttributeLook({ colouredBy: 3 })).toEqual({})
  })
})

describe('the maps’ attributes, read back', () => {
  it('keep each map’s, cleaned, and leave out a map holding none', () => {
    expect(
      cleanMapAttributes({
        'https://example.org/wt.mcool': { stage: ' G1 ', replicate: 1 },
        'https://example.org/ko.mcool': { stage: '' },
        '': { stage: 'S' },
        'b.cool': 'G2',
      }),
    ).toEqual({ 'https://example.org/wt.mcool': { stage: 'G1', replicate: '1' } })
  })

  it('are nothing when what is read is no record', () => {
    for (const raw of [null, [], 'wt.mcool']) expect(cleanMapAttributes(raw)).toEqual({})
  })

  it('follow their files when a workspace is opened from somewhere else, by file and not by rung', () => {
    const at = (uri: string): string => (/^https:/.test(uri) ? uri : `https://example.org/demo/${uri}`)
    expect(
      resolveMapAttributes(
        {
          'wt.mcool': { stage: 'G1' },
          'https://elsewhere.example/ko.mcool': { stage: 'S' },
          'rep2.mcool::/resolutions/1000': { stage: 'G2' },
        },
        at,
      ),
    ).toEqual({
      'https://example.org/demo/wt.mcool': { stage: 'G1' },
      'https://elsewhere.example/ko.mcool': { stage: 'S' },
      'https://example.org/demo/rep2.mcool': { stage: 'G2' },
    })
  })
})

describe('what is drawn', () => {
  it('is the default until the reader chooses', () => {
    const settings = fresh()
    expect(settings.chosen).toBe(false)
    expect(settings.drawnFor(ENCODE)).toEqual(['biosample', 'target', 'replicate'])
  })

  it('is the reader’s choice from then on, in their order, as the tracks spell each name', () => {
    const settings = fresh()
    const holders = [
      { Biosample: 'K562', target: 'CTCF', lab: 'Snyder' },
      { Biosample: 'HepG2', target: 'CTCF', lab: 'Myers' },
    ]
    settings.setDrawn(['LAB', 'biosample', 'stage'])
    expect(settings.chosen).toBe(true)
    // `stage` is held by no track here, so there is no column to draw.
    expect(settings.drawnFor(holders)).toEqual(['lab', 'Biosample'])
  })

  it('stays nothing once the reader has chosen to draw nothing', () => {
    const settings = fresh()
    settings.setDrawn([])
    expect(settings.drawnFor(ENCODE)).toEqual([])
  })

  it('takes one more at the end, or one away, with the eye — past the default’s three', () => {
    const settings = fresh()
    settings.toggleDrawn('lab', ENCODE)
    expect(settings.chosen).toBe(true)
    expect(settings.drawnFor(ENCODE)).toEqual(['biosample', 'target', 'replicate', 'lab'])
    settings.toggleDrawn('TARGET', ENCODE)
    expect(settings.drawnFor(ENCODE)).toEqual(['biosample', 'replicate', 'lab'])
  })

  it('is written where a workspace gathers it from', () => {
    const settings = fresh()
    settings.setDrawn(['target'])
    expect(recall(settings.key, ATTRIBUTES_SCOPE)).toEqual({ drawn: ['target'] })
  })

  it('is what storage holds now, so a workspace applied over the session is what is drawn next', () => {
    const settings = fresh()
    remember(settings.key, ATTRIBUTES_SCOPE, { drawn: ['lab'] })
    expect(settings.chosen).toBe(true)
    expect(settings.drawnFor(ENCODE)).toEqual(['lab'])
  })
})

describe('the colours a value is drawn in', () => {
  it('come from ColorBrewer’s Set2 for an attribute the tracks are not coloured by', () => {
    expect([...SOFT_PALETTE]).toEqual(['#66c2a5', '#fc8d62', '#8da0cb', '#e78ac3', '#a6d854', '#ffd92f', '#e5c494', '#b3b3b3'])
    expect([...fresh().coloursFor('biosample', VALUES)]).toEqual([
      ['GM12878', '#66c2a5'],
      ['HepG2', '#fc8d62'],
      ['K562', '#8da0cb'],
    ])
  })

  it('come from the tracks’ own palette for the attribute the tracks are coloured by', () => {
    const settings = fresh()
    settings.colourBy('biosample', new Map([['K562', ANNOTATION_PALETTE[1]]]))
    // K562 keeps the vermillion it was given; the others take the blue and
    // the green, the free colours of the tracks' palette in order.
    expect([...settings.coloursFor('Biosample', VALUES)]).toEqual([
      ['GM12878', ANNOTATION_PALETTE[0]],
      ['HepG2', ANNOTATION_PALETTE[2]],
      ['K562', ANNOTATION_PALETTE[1]],
    ])
  })

  it('keep a colour picked for a value, which no other value is then given', () => {
    const settings = fresh()
    settings.setColour('biosample', 'HepG2', '#66C2A5')
    expect(settings.pinnedOf('Biosample')).toEqual({ HepG2: '#66c2a5' })
    expect([...settings.coloursFor('biosample', VALUES)]).toEqual([
      ['GM12878', '#fc8d62'],
      ['HepG2', '#66c2a5'],
      ['K562', '#8da0cb'],
    ])
  })

  it('follow the tracks’ own colours over a picked one, and draw the rest from the tracks’ palette', () => {
    const settings = fresh()
    settings.setColour('biosample', 'K562', '#123456')
    const follow = new Map([
      ['K562', '#cc79a7'],
      ['HepG2', '#e69f00'],
    ])
    expect(byValue(settings.coloursFor('biosample', VALUES, follow))).toEqual({
      GM12878: '#0072b2',
      HepG2: '#e69f00',
      K562: '#cc79a7',
    })
    // No colouring read from the tracks is none at all.
    expect(byValue(settings.coloursFor('biosample', VALUES, null))).toEqual({
      GM12878: '#66c2a5',
      HepG2: '#fc8d62',
      K562: '#123456',
    })
  })

  it('are pinned one value at a time, without touching the others', () => {
    const settings = fresh()
    settings.setColour('biosample', 'K562', '#D55E00')
    settings.setColour('Biosample', 'HepG2', '#0072b2')
    settings.setColour('target', 'CTCF', '#009e73')
    expect(settings.look.colours).toEqual({
      biosample: { K562: '#d55e00', HepG2: '#0072b2' },
      target: { CTCF: '#009e73' },
    })
  })

  it('refuse a colour not written #rrggbb, and say nothing', () => {
    const settings = fresh()
    const told = counted(settings)
    for (const colour of ['red', '#abc', '#12345g', 'd55e00', '#d55e00 ', '#d55e0000']) {
      settings.setColour('biosample', 'K562', colour)
    }
    expect(settings.look).toEqual({})
    expect(told.heard).toBe(0)
  })

  it('read no inherited property as a colour pinned on an attribute', () => {
    const settings = fresh()
    expect(settings.pinnedOf('toString')).toEqual({})
    expect(settings.pinnedOf('constructor')).toEqual({})
  })

  it('are pinned as the tracks are coloured by an attribute, beside the ones picked before', () => {
    const settings = fresh()
    expect(settings.colouredBy).toBeNull()
    settings.setColour('biosample', 'GM12878', '#e69f00')
    settings.colourBy(
      'Biosample',
      new Map([
        ['K562', '#d55e00'],
        ['HepG2', '#0072b2'],
      ]),
    )
    expect(settings.colouredBy).toBe('biosample')
    expect(settings.pinnedOf('biosample')).toEqual({ GM12878: '#e69f00', K562: '#d55e00', HepG2: '#0072b2' })
  })
})

describe('renaming and forgetting an attribute in the choices', () => {
  it('renames it where it is drawn, in its colours, and as what the tracks are coloured by', () => {
    const settings = fresh()
    settings.setDrawn(['cell', 'target'])
    settings.colourBy('cell', new Map([['K562', '#d55e00']]))
    settings.renameIn('Cell', 'biosample')
    expect(settings.look).toEqual({
      drawn: ['biosample', 'target'],
      colours: { biosample: { K562: '#d55e00' } },
      colouredBy: 'biosample',
    })
  })

  it('joins it to an attribute already there, whose own colours win', () => {
    const settings = fresh()
    settings.setDrawn(['cell', 'biosample', 'target'])
    settings.setColour('cell', 'K562', '#111111')
    settings.setColour('cell', 'HepG2', '#222222')
    settings.setColour('biosample', 'K562', '#333333')
    settings.renameIn('cell', 'biosample')
    expect(settings.look.drawn).toEqual(['biosample', 'target'])
    expect(settings.pinnedOf('biosample')).toEqual({ K562: '#333333', HepG2: '#222222' })
    expect(settings.pinnedOf('cell')).toEqual({})
  })

  it('leaves a choice the reader has not made unmade', () => {
    const settings = fresh()
    settings.renameIn('cell', 'biosample')
    expect(settings.chosen).toBe(false)
  })

  // The column's menu renames `biosample` to `Biosample` (§8.24): one
  // attribute under another spelling, whose values have not changed colour.
  it('keeps its colours when only the capitals of its name change', () => {
    const settings = fresh()
    settings.setDrawn(['biosample'])
    settings.colourBy('biosample', new Map([['K562', '#d55e00']]))
    settings.renameIn('biosample', 'Biosample')
    expect(settings.look.drawn).toEqual(['Biosample'])
    expect(settings.colouredBy).toBe('biosample')
    expect(settings.pinnedOf('Biosample')).toEqual({ K562: '#d55e00' })
  })

  it('forgets a removed attribute where it was drawn, its colours, and the colouring by it', () => {
    const settings = fresh()
    settings.setDrawn(['biosample', 'target'])
    settings.colourBy('biosample', new Map([['K562', '#d55e00']]))
    settings.setColour('target', 'CTCF', '#009e73')
    settings.forget('Biosample')
    expect(settings.look).toEqual({ drawn: ['target'], colours: { target: { CTCF: '#009e73' } } })
  })

  it('keeps the colouring by another attribute when one is forgotten', () => {
    const settings = fresh()
    settings.colourBy('biosample', new Map([['K562', '#d55e00']]))
    settings.forget('target')
    expect(settings.colouredBy).toBe('biosample')
    expect(settings.chosen).toBe(false)
  })

  it('puts back a look exactly as it was', () => {
    const settings = fresh()
    settings.setColour('target', 'CTCF', '#009e73')
    const before = settings.look
    settings.setDrawn(['target'])
    settings.colourBy('biosample', new Map([['K562', '#d55e00']]))
    settings.restore(before)
    expect(settings.look).toEqual({ colours: { target: { CTCF: '#009e73' } } })
    expect(settings.chosen).toBe(false)
    expect(settings.colouredBy).toBeNull()
  })
})

describe('what each map is', () => {
  const WT_1KB = 'https://example.org/wt.mcool::/resolutions/1000'
  const WT_5KB = 'https://example.org/wt.mcool::/resolutions/5000'
  const KO = 'https://example.org/ko.mcool'

  it('is kept by the map’s file, whichever rung was open', () => {
    const settings = fresh()
    settings.describeMaps(new Map([[WT_1KB, { stage: 'G1' }]]))
    expect(settings.mapAttributes()).toEqual({ 'https://example.org/wt.mcool': { stage: 'G1' } })
    expect(settings.mapAttributesOf(WT_5KB)).toEqual({ stage: 'G1' })
    expect(settings.mapAttributesOf('https://example.org/wt.mcool')).toEqual({ stage: 'G1' })
    expect(settings.mapAttributesOf(KO)).toBeUndefined()
  })

  it('is written for several maps as one change, and taken away from one with nothing', () => {
    const settings = fresh()
    const told = counted(settings)
    settings.describeMaps(
      new Map<string, Attributes | undefined>([
        [WT_1KB, { stage: 'G1' }],
        [KO, { stage: 'S' }],
      ]),
    )
    expect(told.heard).toBe(1)
    settings.describeMaps(new Map([[KO, undefined]]))
    expect(settings.mapAttributes()).toEqual({ 'https://example.org/wt.mcool': { stage: 'G1' } })
  })

  it('is kept in the session’s record, where a workspace gathers it from', () => {
    const settings = fresh()
    settings.describeMaps(new Map([[KO, { stage: 'S' }]]))
    expect(recall(settings.key, MAP_ATTRIBUTES_SCOPE)).toEqual({ [KO]: { stage: 'S' } })
  })

  it('is read from the record field by field', () => {
    const settings = fresh()
    remember(settings.key, MAP_ATTRIBUTES_SCOPE, { 'a.cool': { stage: '' }, 'b.cool': { stage: ' S ' }, 'c.cool': 7 })
    expect(settings.mapAttributes()).toEqual({ 'b.cool': { stage: 'S' } })
  })

  it('is listed through the maps the session lends, until it takes them back', () => {
    const settings = fresh()
    const told = counted(settings)
    const host: AttributeMaps = { list: () => [{ uri: KO, label: 'ko.mcool' }], rename: () => {} }
    expect(settings.maps).toBeNull()
    settings.bindMaps(host)
    expect(settings.maps).toBe(host)
    settings.bindMaps(null)
    expect(settings.maps).toBeNull()
    expect(told.heard).toBe(2)
  })
})

describe('the line after a change, and who hears of a change', () => {
  it('keeps the last change until it is cleared', () => {
    const settings = fresh()
    const change: AttributeChange = { line: 'coloured 12 tracks by biosample', undo: () => {} }
    expect(settings.lastChange).toBeNull()
    settings.noteChange(change)
    expect(settings.lastChange).toBe(change)
    settings.noteChange(null)
    expect(settings.lastChange).toBeNull()
  })

  it('tells each listener of every change, until it stops listening', () => {
    const settings = fresh()
    const told = counted(settings)
    settings.setDrawn(['biosample'])
    settings.toggleDrawn('target', ENCODE)
    settings.setColour('biosample', 'K562', '#d55e00')
    settings.colourBy('biosample', new Map())
    settings.renameIn('biosample', 'cell')
    settings.forget('cell')
    settings.restore({})
    settings.describeMaps(new Map([['https://example.org/wt.mcool', { stage: 'G1' }]]))
    settings.noteChange(null)
    settings.touch()
    expect(told.heard).toBe(10)
    told.off()
    settings.setDrawn([])
    expect(told.heard).toBe(10)
  })

  it('is one object per file, whoever asks', () => {
    const key = `one-object-${Math.random()}|yeast.cool`
    expect(attributeSettingsFor(key)).toBe(attributeSettingsFor(key))
    expect(attributeSettingsFor(key).key).toBe(key)
    expect(attributeSettingsFor(key)).not.toBe(attributeSettingsFor(`${key}-other`))
  })
})

describe('what a change did to the reader’s choices, taken back', () => {
  it('is the look before where nothing was changed since', () => {
    const before = { drawn: ['cell', 'target'], colours: { cell: { K562: '#d55e00' } } }
    const after = { drawn: ['biosample', 'target'], colours: { biosample: { K562: '#d55e00' } } }
    expect(lookTakenBack(after, before, after)).toEqual(before)
  })

  it('takes out of what is drawn the names the change put in, and puts back those it took out, where they stood', () => {
    const before = { drawn: ['cell', 'target'] }
    const after = { drawn: ['biosample', 'target'] }
    expect(lookTakenBack({ drawn: ['biosample', 'target', 'stage'] }, before, after)).toEqual({
      drawn: ['cell', 'target', 'stage'],
    })
    // A name hidden since stays hidden; one the change took out comes back at the end when there is less room.
    expect(lookTakenBack({ drawn: ['target'] }, { drawn: ['lab', 'cell', 'target'] }, { drawn: ['target'] })).toEqual({
      drawn: ['lab', 'cell', 'target'],
    })
    expect(lookTakenBack({ drawn: [] }, { drawn: ['target', 'lab'] }, { drawn: ['target'] })).toEqual({ drawn: ['lab'] })
  })

  it('puts back only the colours the change touched, and the colouring if it changed it', () => {
    const before = { colours: { cell: { K562: '#d55e00' } } }
    const after = { colours: { cell: { K562: '#123456' } }, colouredBy: 'cell' }
    const since = { colours: { cell: { K562: '#123456' }, target: { CTCF: '#009e73' } }, colouredBy: 'cell' }
    expect(lookTakenBack(since, before, after)).toEqual({
      colours: { cell: { K562: '#d55e00' }, target: { CTCF: '#009e73' } },
    })
    // Colours the change gave an attribute that had none are taken away with it.
    expect(lookTakenBack(after, {}, after)).toEqual({})
  })

  it('leaves the colouring alone when the change did not touch it', () => {
    const before = { colouredBy: 'cell', drawn: ['cell'] }
    const after = { colouredBy: 'cell', drawn: ['cell', 'target'] }
    expect(lookTakenBack({ colouredBy: 'target', drawn: ['cell', 'target'] }, before, after)).toEqual({
      colouredBy: 'target',
      drawn: ['cell'],
    })
  })

  it('goes back to the defaults where the change was the first choice made', () => {
    expect(lookTakenBack({ drawn: ['cell', 'lab'] }, {}, { drawn: ['cell'] })).toEqual({})
  })
})
