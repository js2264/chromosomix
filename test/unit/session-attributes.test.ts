/**
 * Attributes in a tab written down and read back (§8.24, `state/SessionConfig.ts`).
 *
 * Two scopes of the session's memory travel with a workspace: what the reader
 * chose about attributes (`browser:attributes`, a tab's `attributes`) and what
 * each map is (`map:attributes`, a tab's `mapAttributes`); a track's own are on
 * its row and travel with it. Held to the rules the section borrows from the
 * maps' names (§16.10), as `session-config.test.ts` holds `mapNames` to them:
 * gathered from the session's key and put back under the importing tab's; absent
 * rather than empty when there is nothing to say, so a workspace from before
 * attributes leaves a tab's own alone; read field by field, since a workspace is
 * a file a stranger can write; keyed by file and never by rung, and resolved
 * against where a published workspace is, like every other file it names. And
 * in a share link, the one test every field keyed on a file is put to: only the
 * maps a recipient can open, since a local map's key is a filename off the
 * sender's own disk.
 *
 * No storage to clear: under node `UiMemory` keeps a module-level map, and each
 * test uses keys of its own.
 */

import { describe, expect, it } from 'vitest'

import { ATTRIBUTES_SCOPE, MAP_ATTRIBUTES_SCOPE, attributeSettingsFor } from '@/annotations/attributeSettings'
import { AnnotationStore } from '@/annotations/store'
import {
  CONFIG_VERSION,
  applyConfig,
  buildConfig,
  isRefusal,
  parseTab,
  resolveConfig,
  type ConfigRefusal,
  type SessionConfig,
} from '@/state/SessionConfig'
import { decodeShare, encodeShare } from '@/state/shareLink'
import { recall, remember } from '@/state/UiMemory'
import type { ViewState } from '@/types'
import { DEFAULT_UI_PLOT_OPTIONS } from '@/ui/plotOptions'

const STATE: ViewState = {
  uri: 'https://example.org/yeast.cool',
  view: 'region',
  region: 'IV:400,000-500,000',
}

/** What the reader chose: two attributes drawn, the tracks coloured by one. */
const LOOK = {
  drawn: ['biosample', 'target'],
  colours: { biosample: { K562: '#d55e00', HepG2: '#0072b2' } },
  colouredBy: 'biosample',
}

/** What two maps are: the session's own and a companion. */
const MAPS = {
  'https://example.org/yeast.cool': { stage: 'G1' },
  'https://example.org/rep2.mcool': { stage: 'G2/M', replicate: '2' },
}

/** A tab gathered from `key`. */
function gathered(key: string): SessionConfig {
  return buildConfig({ state: STATE, memoryKey: key, plot: DEFAULT_UI_PLOT_OPTIONS, now: new Date(0) })
}

/** Through the JSON a file holds, and back (see `session-config.test.ts`). */
function roundTrip(value: unknown): SessionConfig | null {
  return parseTab(JSON.parse(JSON.stringify(value)))
}

/** A session in which the reader chose `LOOK` and described the maps as `MAPS`, through the settings. */
function described(key: string): void {
  const settings = attributeSettingsFor(key)
  settings.setDrawn(LOOK.drawn)
  settings.colourBy(
    'Biosample',
    new Map([
      ['K562', '#d55e00'],
      ['HepG2', '#0072b2'],
    ]),
  )
  settings.describeMaps(
    new Map([
      ['https://example.org/yeast.cool::/resolutions/1000', MAPS['https://example.org/yeast.cool']],
      ['https://example.org/rep2.mcool', MAPS['https://example.org/rep2.mcool']],
    ]),
  )
}

describe('a tab’s attributes, written down', () => {
  it('are gathered from the session’s memory: the reader’s choices and what each map is', () => {
    const key = 'attributes-build|yeast.cool'
    described(key)
    const config = gathered(key)
    expect(config.attributes).toEqual(LOOK)
    expect(config.mapAttributes).toEqual(MAPS)
  })

  it('carry each track’s attributes on its row', () => {
    const key = 'attributes-tracks|yeast.cool'
    const store = new AnnotationStore(key)
    const entry = store.begin({
      card: 'linear',
      kind: 'track',
      source: { kind: 'remote', name: 'ENCFF979PWH.bigWig', url: 'https://example.org/ENCFF979PWH.bigWig' },
      attributes: { biosample: 'K562', target: 'CTCF' },
    })
    store.update(entry.id, { status: 'ready' })
    const config = gathered(key)
    expect(config.tracks[0].attributes).toEqual({ biosample: 'K562', target: 'CTCF' })
    expect(roundTrip(config)?.tracks[0].attributes).toEqual({ biosample: 'K562', target: 'CTCF' })
  })

  it('carry a choice to draw nothing, which is a choice', () => {
    const key = 'attributes-none-drawn|yeast.cool'
    attributeSettingsFor(key).setDrawn([])
    expect(gathered(key).attributes).toEqual({ drawn: [] })
  })

  it('say nothing in a session where nothing was chosen or described', () => {
    const config = gathered('attributes-plain|yeast.cool')
    expect('attributes' in config).toBe(false)
    expect('mapAttributes' in config).toBe(false)
    // Absent rather than empty, so importing it leaves what the tab had.
    const kept = 'attributes-kept|yeast.cool'
    remember(kept, ATTRIBUTES_SCOPE, { drawn: ['lab'] })
    remember(kept, MAP_ATTRIBUTES_SCOPE, { 'a.cool': { stage: 'S' } })
    applyConfig(config, kept)
    expect(recall(kept, ATTRIBUTES_SCOPE)).toEqual({ drawn: ['lab'] })
    expect(recall(kept, MAP_ATTRIBUTES_SCOPE)).toEqual({ 'a.cool': { stage: 'S' } })
  })

  it('gather only what in the session’s memory is a choice or an attribute', () => {
    const key = 'attributes-junk|yeast.cool'
    remember(key, ATTRIBUTES_SCOPE, { drawn: 'biosample', colours: { biosample: { K562: 'red' } } })
    remember(key, MAP_ATTRIBUTES_SCOPE, { 'a.cool': { stage: '' }, 'b.cool': 'S' })
    const config = gathered(key)
    expect('attributes' in config).toBe(false)
    expect('mapAttributes' in config).toBe(false)
  })
})

describe('a tab’s attributes, read back', () => {
  it('come back as they went, and are put under the importing tab’s key', () => {
    described('attributes-out|yeast.cool')
    const back = roundTrip(gathered('attributes-out|yeast.cool'))
    expect(back?.attributes).toEqual(LOOK)
    expect(back?.mapAttributes).toEqual(MAPS)

    const into = 'attributes-in|yeast.cool'
    applyConfig(back!, into)
    const settings = attributeSettingsFor(into)
    expect(settings.look).toEqual(LOOK)
    expect(settings.colouredBy).toBe('biosample')
    // By file, so the companion's attributes are found at whichever rung opens.
    expect(settings.mapAttributesOf('https://example.org/rep2.mcool::/resolutions/1000')).toEqual({
      stage: 'G2/M',
      replicate: '2',
    })
    expect(settings.drawnFor([{ Target: 'CTCF', Biosample: 'K562' }, { Target: 'CTCF', Biosample: 'HepG2' }])).toEqual([
      'Biosample',
      'Target',
    ])
  })

  it('are read field by field, keeping only what is a choice or an attribute', () => {
    const read = parseTab({
      state: STATE,
      attributes: {
        drawn: ['target', 'TARGET', 3, 'biosample'],
        colours: { Biosample: { K562: '#D55E00', HepG2: 'blue' } },
        colouredBy: 'Biosample',
      },
      mapAttributes: {
        'a.cool': { stage: ' G1 ', empty: '' },
        'b.cool': 'G2',
        '': { stage: 'S' },
      },
    })
    expect(read?.attributes).toEqual({
      drawn: ['target', 'biosample'],
      colours: { biosample: { K562: '#d55e00' } },
      colouredBy: 'biosample',
    })
    expect(read?.mapAttributes).toEqual({ 'a.cool': { stage: 'G1' } })
  })

  it('are absent where what a file holds is none', () => {
    const read = parseTab({ state: STATE, attributes: 'biosample', mapAttributes: ['a.cool'] })
    expect(read).not.toBeNull()
    expect('attributes' in (read ?? {})).toBe(false)
    expect('mapAttributes' in (read ?? {})).toBe(false)
  })
})

describe('a tab published beside its data', () => {
  it('resolves the file each map’s attributes are for against where the workspace is, keeping the file and not the rung', () => {
    const base = 'https://example.org/app/demo/workspace.chromosomix.json'
    const published = parseTab({
      state: { uri: 'yeast.cool', view: 'region', region: 'IV' },
      attributes: LOOK,
      mapAttributes: {
        'yeast.cool': { stage: 'G1' },
        'https://elsewhere.example/b.cool': { stage: 'S' },
        'rep2.mcool::/resolutions/1000': { stage: 'G2' },
      },
    })
    const config = resolveConfig(published!, base)
    expect(config.mapAttributes).toEqual({
      'https://example.org/app/demo/yeast.cool': { stage: 'G1' },
      'https://elsewhere.example/b.cool': { stage: 'S' },
      'https://example.org/app/demo/rep2.mcool': { stage: 'G2' },
    })
    // The reader's choices name no file, and are as they were.
    expect(config.attributes).toEqual(LOOK)
  })
})

describe('a tab in a share link', () => {
  /** The session a link decoded to, or `null` (see `share-link.test.ts`). */
  function decoded(value: SessionConfig | ConfigRefusal | null): SessionConfig | null {
    return value === null || isRefusal(value) ? null : value
  }

  // §16.10: "*Can open* is one test for every field of a link keyed on a
  // file" — and §8.24 keeps the maps' attributes on §16.10's rule.
  it('sends the attributes of the maps a recipient can open, and holds a local map’s back', async () => {
    const config = {
      version: CONFIG_VERSION,
      createdAt: '2026-12-08T09:00:00.000Z',
      state: { uri: 'https://example.org/lead.cool', view: 'region' },
      tracks: [],
      manual: [],
      bookmarks: [],
      deck: { locals: [{ index: 1, uri: 'rep2.cool' }] },
      mapAttributes: {
        'https://example.org/lead.cool': { stage: 'G1' },
        'rep2.cool': { stage: 'unpublished' },
      },
    } as unknown as SessionConfig
    const back = decoded(await decodeShare(await encodeShare(config)))
    expect(back?.mapAttributes).toEqual({ 'https://example.org/lead.cool': { stage: 'G1' } })
    expect(JSON.stringify(back)).not.toContain('rep2.cool')
  })
})
