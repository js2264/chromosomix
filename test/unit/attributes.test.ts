/**
 * Track attributes (§8.24): the rules every surface shares, in
 * `annotations/attributes.ts` — how a name and a value are cleaned, how two
 * spellings of a name are one name, the legend's order, which attributes are
 * drawn until the reader chooses, the colour each value is drawn in, and a name
 * made from a template.
 *
 * Every expected value is worked out by hand from §8.24 and the module's own
 * comments, never read off the code's output. Where a rule is borrowed it is
 * held to where it comes from: the identifier rule is §8.12's — nine values in
 * ten different, over five holders or more — and the legend's order is a
 * natural sort, the order a time course `0m, 5m, 10m, 15m, 120m` is read in and
 * not the `0m, 10m, 120m, 15m, 5m` of a sort by character. The tracks are named
 * as ENCODE names its files, which is the case the section opens on.
 */

import { describe, expect, it } from 'vitest'

import {
  ATTRIBUTE_NAME_MAX,
  ATTRIBUTE_VALUE_MAX,
  ATTRIBUTES_MAX,
  attributeKey,
  attributeNames,
  attributeOf,
  cleanAttributeName,
  cleanAttributes,
  cleanAttributeValue,
  defaultDrawn,
  isIdentifier,
  mergeAttributes,
  naturalCompare,
  renameAttribute,
  renderTemplate,
  templateFields,
  valueColours,
  valuesOf,
  withAttribute,
  type Attributes,
  type AttributeValue,
} from '@/annotations/attributes'

/** `count` attributes named `a0`, `a1`, … each holding `value`. */
function many(count: number, value = 'v'): Record<string, string> {
  return Object.fromEntries(Array.from({ length: count }, (_, at) => [`a${at}`, value]))
}

/** The legend of one attribute called `id` over holders each holding one of `values`. */
function legend(values: readonly string[]): AttributeValue[] {
  return valuesOf(
    values.map((value) => ({ id: value })),
    'id',
  )
}

/**
 * Six ENCODE-like tracks: an accession each (an identifier), two biosamples,
 * three targets, one assay everywhere, two replicates and three labs.
 */
const ENCODE: Attributes[] = [
  { accession: 'ENCFF979PWH', biosample: 'K562', target: 'CTCF', assay: 'ChIP-seq', replicate: '1', lab: 'Snyder' },
  { accession: 'ENCFF529HLC', biosample: 'K562', target: 'H3K27me3', assay: 'ChIP-seq', replicate: '2', lab: 'Snyder' },
  { accession: 'ENCFF001AAA', biosample: 'K562', target: 'POLR2A', assay: 'ChIP-seq', replicate: '1', lab: 'Bernstein' },
  { accession: 'ENCFF002BBB', biosample: 'HepG2', target: 'CTCF', assay: 'ChIP-seq', replicate: '2', lab: 'Bernstein' },
  { accession: 'ENCFF003CCC', biosample: 'HepG2', target: 'H3K27me3', assay: 'ChIP-seq', replicate: '1', lab: 'Myers' },
  { accession: 'ENCFF004DDD', biosample: 'HepG2', target: 'POLR2A', assay: 'ChIP-seq', replicate: '2', lab: 'Myers' },
]

describe('a name and a value, as kept', () => {
  it('holds two spellings of a name as one: its case, its ends and its runs of white space', () => {
    expect(attributeKey('Biosample')).toBe(attributeKey('biosample'))
    expect(attributeKey('  Cell \t Type ')).toBe('cell type')
    // Only white space is forgiven: a name without its space is another name.
    expect(attributeKey('Cell Type')).not.toBe(attributeKey('CellType'))
  })

  it('keeps a name on one line, trimmed, with its capitals, and cut at 64 characters', () => {
    expect(cleanAttributeName('  Cell\n\tType  ')).toBe('Cell Type')
    expect(cleanAttributeName('Biosample')).toBe('Biosample')
    expect(ATTRIBUTE_NAME_MAX).toBe(64)
    expect(cleanAttributeName('n'.repeat(70))).toBe('n'.repeat(64))
    // A cut that lands on a space leaves no space at the end.
    expect(cleanAttributeName(`${'n'.repeat(63)} tail`)).toBe('n'.repeat(63))
  })

  it('keeps a value on one line, trimmed, and cut at 200 characters', () => {
    expect(cleanAttributeValue('  K562 ')).toBe('K562')
    // A tab or a line end inside a value would be a second cell or a second
    // row of the TSV the table writes, so each run of them is one space.
    expect(cleanAttributeValue('H3K27me3\tHepG2\r\nrep 1')).toBe('H3K27me3 HepG2 rep 1')
    expect(ATTRIBUTE_VALUE_MAX).toBe(200)
    expect(cleanAttributeValue('v'.repeat(250))).toBe('v'.repeat(200))
    expect(cleanAttributeValue(`${'v'.repeat(199)} w`)).toBe('v'.repeat(199))
  })

  it('writes a number or a yes-or-no as text, as a store’s JSON may hold a replicate', () => {
    expect(cleanAttributeValue(1)).toBe('1')
    expect(cleanAttributeValue(0)).toBe('0')
    expect(cleanAttributeValue(2.5)).toBe('2.5')
    expect(cleanAttributeValue(-3)).toBe('-3')
    expect(cleanAttributeValue(true)).toBe('true')
    expect(cleanAttributeValue(false)).toBe('false')
  })

  it('holds no value for anything else, nor for white space alone', () => {
    for (const raw of [NaN, Infinity, null, undefined, {}, [], ['K562'], '', '   ', '\t\n']) {
      expect(cleanAttributeValue(raw)).toBe('')
    }
  })
})

describe('attributes read from a file a stranger wrote', () => {
  it('keeps each pair, its name and its value cleaned, in the order written', () => {
    const clean = cleanAttributes({ ' Biosample ': ' K562 ', target: 'CTCF', replicate: 2, paired: true })
    expect(clean).toEqual({ Biosample: 'K562', target: 'CTCF', replicate: '2', paired: 'true' })
    expect(Object.keys(clean ?? {})).toEqual(['Biosample', 'target', 'replicate', 'paired'])
  })

  it('drops an empty value, an empty name and a value that is not one', () => {
    expect(
      cleanAttributes({
        biosample: 'K562',
        target: '',
        '': 'nameless',
        '  ': 'blank',
        lab: null,
        files: ['a.bw'],
        nested: { donor: 'A' },
      }),
    ).toEqual({ biosample: 'K562' })
  })

  it('keeps the first spelling of a name met twice, and its value', () => {
    expect(cleanAttributes({ Biosample: 'K562', biosample: 'HepG2', BIOSAMPLE: 'GM12878' })).toEqual({
      Biosample: 'K562',
    })
  })

  it('lets a spelling with no value hold nothing against a later one', () => {
    expect(cleanAttributes({ biosample: '', Biosample: 'K562' })).toEqual({ Biosample: 'K562' })
  })

  it('keeps the first 64 attributes and not the rest, counting only those kept', () => {
    expect(ATTRIBUTES_MAX).toBe(64)
    const kept = cleanAttributes(many(70))
    expect(Object.keys(kept ?? {})).toEqual(Object.keys(many(64)))
    // Five empty values first: they are not kept, so they take no place.
    const padded = { e0: '', e1: '', e2: '', e3: '', e4: '', ...many(64), z: 'one too many' }
    expect(Object.keys(cleanAttributes(padded) ?? {})).toEqual(Object.keys(many(64)))
  })

  it('is no field at all where nothing is left, rather than an empty one', () => {
    for (const raw of [{}, { target: '' }, null, undefined, 42, 'biosample=K562', ['K562']]) {
      expect(cleanAttributes(raw)).toBeUndefined()
    }
  })

  // A name is text (§8.24), and `__proto__` is text a workspace or a sheet can
  // hold; assigned to a plain object it is the one name that is not a property.
  it('keeps an attribute named __proto__ as it keeps any other name', () => {
    const read = cleanAttributes(JSON.parse('{"__proto__": "x", "biosample": "K562"}'))
    expect(Object.entries(read ?? {})).toEqual([
      ['__proto__', 'x'],
      ['biosample', 'K562'],
    ])
    expect(attributeOf(withAttribute(undefined, '__proto__', 'x'), '__proto__')).toBe('x')
  })
})

describe('the value of one attribute', () => {
  it('is found whatever the spelling of its name', () => {
    expect(attributeOf({ 'Cell Type': 'K562' }, 'cell type')).toBe('K562')
    expect(attributeOf({ 'Cell Type': 'K562' }, ' CELL  TYPE ')).toBe('K562')
  })

  it('is nothing for a name not held, and on a track holding none', () => {
    expect(attributeOf({ biosample: 'K562' }, 'target')).toBeUndefined()
    expect(attributeOf(undefined, 'biosample')).toBeUndefined()
  })

  it('is never what every object inherits', () => {
    for (const name of ['toString', 'constructor', 'hasOwnProperty', 'valueOf', '__proto__']) {
      expect(attributeOf({ biosample: 'K562' }, name)).toBeUndefined()
    }
    // …and is the track's own where the track holds one of that name.
    expect(attributeOf({ toString: 'a value' }, 'toString')).toBe('a value')
    expect(attributeOf({ Constructor: 'by hand' }, 'constructor')).toBe('by hand')
  })
})

describe('writing one attribute', () => {
  it('adds a name not held after the others, cleaned', () => {
    const added = withAttribute({ biosample: 'K562' }, 'target', 'CTCF')
    expect(Object.keys(added ?? {})).toEqual(['biosample', 'target'])
    expect(withAttribute(undefined, ' Cell\tType ', ' K562 ')).toEqual({ 'Cell Type': 'K562' })
  })

  it('writes over a name held, which keeps its spelling and its place', () => {
    // A column of the table is one attribute however each cell's writer
    // capitalised it.
    const written = withAttribute({ Biosample: 'K562', target: 'CTCF' }, 'biosample', 'HepG2')
    expect(written).toEqual({ Biosample: 'HepG2', target: 'CTCF' })
    expect(Object.keys(written ?? {})).toEqual(['Biosample', 'target'])
  })

  it('takes a name away with an empty value, and is nothing once none is left', () => {
    expect(withAttribute({ Biosample: 'K562', target: 'CTCF' }, 'BIOSAMPLE', '')).toEqual({ target: 'CTCF' })
    expect(withAttribute({ biosample: 'K562' }, 'biosample', '  ')).toBeUndefined()
    expect(withAttribute(undefined, 'biosample', '')).toBeUndefined()
  })

  it('changes nothing for a name that is no name, and never what it was given', () => {
    const held = { biosample: 'K562' }
    expect(withAttribute(held, '   ', 'x')).toBe(held)
    withAttribute(held, 'biosample', 'HepG2')
    withAttribute(held, 'target', 'CTCF')
    expect(held).toEqual({ biosample: 'K562' })
  })

  it('adds nothing to a track holding 64 already, and still writes over what it holds', () => {
    const full = many(64)
    const more = withAttribute(full, 'one more', 'v')
    expect(Object.keys(more ?? {})).toHaveLength(64)
    expect(attributeOf(more, 'one more')).toBeUndefined()
    expect(attributeOf(withAttribute(full, 'A3', 'w'), 'a3')).toBe('w')
  })
})

describe('a sheet’s values written over a track’s', () => {
  it('replaces the values of the names the track holds, and leaves its others', () => {
    expect(mergeAttributes({ biosample: 'K562', target: 'CTCF' }, { Biosample: 'HepG2', stage: '30m' })).toEqual({
      biosample: 'HepG2',
      target: 'CTCF',
      stage: '30m',
    })
  })

  it('is either side alone where the other holds nothing', () => {
    const base = { biosample: 'K562' }
    expect(mergeAttributes(base, undefined)).toBe(base)
    expect(mergeAttributes(undefined, { stage: '30m' })).toEqual({ stage: '30m' })
    expect(mergeAttributes(undefined, undefined)).toBeUndefined()
  })
})

describe('renaming an attribute on a track', () => {
  it('moves its value to the new name, whatever the spelling of the old', () => {
    expect(renameAttribute({ cell: 'K562', target: 'CTCF' }, 'Cell', 'biosample')).toEqual({
      target: 'CTCF',
      biosample: 'K562',
    })
  })

  it('joins it to a name already held, keeping the value held under that name', () => {
    expect(renameAttribute({ cell: 'K562', biosample: 'HepG2' }, 'cell', 'Biosample')).toEqual({ biosample: 'HepG2' })
    // Over a set of tracks the two columns become one.
    const before: Attributes[] = [{ cell: 'K562' }, { biosample: 'HepG2' }, { cell: 'GM12878', biosample: 'GM12878' }]
    const tracks = before.map((held) => renameAttribute(held, 'cell', 'biosample'))
    expect(attributeNames(tracks)).toEqual(['biosample'])
    expect(Object.fromEntries(valuesOf(tracks, 'biosample').map(({ value, count }) => [value, count]))).toEqual({
      GM12878: 1,
      HepG2: 1,
      K562: 1,
    })
  })

  it('can change only the capitals of a name', () => {
    const renamed = renameAttribute({ biosample: 'K562', target: 'CTCF' }, 'biosample', 'Biosample')
    expect(renamed).toEqual({ Biosample: 'K562', target: 'CTCF' })
  })

  it('changes nothing on a track without the name', () => {
    const held = { target: 'CTCF' }
    expect(renameAttribute(held, 'biosample', 'cell')).toBe(held)
    expect(renameAttribute(undefined, 'biosample', 'cell')).toBeUndefined()
  })
})

describe('the names held over many tracks', () => {
  it('lists each once, spelled and ordered as first met, track by track', () => {
    expect(
      attributeNames([
        { Biosample: 'K562', target: 'CTCF' },
        undefined,
        { biosample: 'HepG2', stage: '30m', Target: 'POLR2A' },
      ]),
    ).toEqual(['Biosample', 'target', 'stage'])
    expect(attributeNames([])).toEqual([])
  })
})

describe('the legend: an attribute’s values and how many hold each', () => {
  it('counts the tracks holding each value and leaves out those without the attribute', () => {
    const holders: Array<Attributes | undefined> = [
      { biosample: 'K562' },
      { Biosample: 'HepG2' },
      { target: 'CTCF' },
      undefined,
      { biosample: 'K562' },
    ]
    expect(valuesOf(holders, 'BIOSAMPLE')).toEqual([
      { value: 'HepG2', count: 1 },
      { value: 'K562', count: 2 },
    ])
  })

  it('tells K562 from k562, which is how the typo is found', () => {
    const values = valuesOf([{ biosample: 'K562' }, { biosample: 'k562' }, { biosample: 'K562' }], 'biosample')
    expect(Object.fromEntries(values.map(({ value, count }) => [value, count]))).toEqual({ K562: 2, k562: 1 })
  })

  it('lists a time course in time and replicates by number', () => {
    expect(legend(['120m', '5m', '0m', '15m', '10m']).map(({ value }) => value)).toEqual([
      '0m',
      '5m',
      '10m',
      '15m',
      '120m',
    ])
    expect(legend(['rep10', 'rep2', 'rep1']).map(({ value }) => value)).toEqual(['rep1', 'rep2', 'rep10'])
  })
})

describe('the legend’s order', () => {
  it('reads numbers by value', () => {
    expect(['10', '9', '100', '2.5', '-1'].sort(naturalCompare)).toEqual(['-1', '2.5', '9', '10', '100'])
  })

  it('reads the numbers inside text as numbers', () => {
    expect(naturalCompare('5m', '10m')).toBeLessThan(0)
    expect(naturalCompare('rep2', 'rep10')).toBeLessThan(0)
    expect(naturalCompare('rep10', 'rep2')).toBeGreaterThan(0)
  })

  it('puts numbers before text', () => {
    expect(['G1', '30', 'S', '5'].sort(naturalCompare)).toEqual(['5', '30', 'G1', 'S'])
  })

  it('calls a value equal to itself', () => {
    expect(naturalCompare('K562', 'K562')).toBe(0)
    expect(naturalCompare('10', '10')).toBe(0)
  })
})

describe('an identifier, by §8.12’s rule', () => {
  it('is five different values over five holders', () => {
    expect(isIdentifier(legend(['a', 'b', 'c', 'd', 'e']))).toBe(true)
  })

  it('needs five holders: four different values over four is not one', () => {
    expect(isIdentifier(legend(['a', 'b', 'c', 'd']))).toBe(false)
  })

  it('is nine values in ten different, and not eight', () => {
    expect(isIdentifier(legend(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'i']))).toBe(true)
    expect(isIdentifier(legend(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'h', 'h']))).toBe(false)
  })
})

describe('what is drawn until the reader chooses', () => {
  it('is what has two values or more and is no identifier, three at most, in the table’s order', () => {
    // The accession is an identifier and the assay one value everywhere; the
    // lab would be drawn but comes fourth.
    expect(defaultDrawn(ENCODE)).toEqual(['biosample', 'target', 'replicate'])
  })

  it('is nothing over tracks that hold one value each, or nothing', () => {
    expect(defaultDrawn([{ assay: 'Hi-C' }, { assay: 'Hi-C' }])).toEqual([])
    expect(defaultDrawn([undefined, undefined])).toEqual([])
    expect(defaultDrawn([])).toEqual([])
  })

  it('draws a column of different values over too few tracks to call it an identifier', () => {
    expect(defaultDrawn([{ replicate: '1' }, { replicate: '2' }, { replicate: '3' }])).toEqual(['replicate'])
  })

  it('judges an identifier over the tracks that hold it, not over every track', () => {
    // Five accessions on five of ten tracks: one per track holding it, so an
    // identifier, though five values over ten tracks would not be one.
    const holders = ['G1', 'S', 'G1', 'S', 'G1', 'S', 'G1', 'S', 'G1', 'S'].map(
      (stage, at): Attributes => (at < 5 ? { accession: `ENCFF00${at}XYZ`, stage } : { stage }),
    )
    expect(defaultDrawn(holders)).toEqual(['stage'])
  })
})

describe('the colour of each value', () => {
  const PALETTE = ['#111111', '#222222', '#333333', '#444444']

  it('gives the palette’s colours to the values in the order given', () => {
    expect([...valueColours(['G1', 'S', 'G2'], {}, PALETTE)]).toEqual([
      ['G1', '#111111'],
      ['S', '#222222'],
      ['G2', '#333333'],
    ])
  })

  it('keeps a pinned colour, and gives the others the colours nothing is pinned to', () => {
    // G1 is pinned to the palette's second colour, so it is not handed to S.
    expect([...valueColours(['G1', 'S', 'G2'], { G1: '#222222' }, PALETTE)]).toEqual([
      ['G1', '#222222'],
      ['S', '#111111'],
      ['G2', '#333333'],
    ])
    expect([...valueColours(['G1', 'S', 'G2'], { S: '#111111' }, PALETTE)]).toEqual([
      ['G1', '#222222'],
      ['S', '#111111'],
      ['G2', '#333333'],
    ])
  })

  it('knows a pinned colour whatever its capitals', () => {
    expect([...valueColours(['a', 'b'], { a: '#0072B2' }, ['#0072b2', '#d55e00'])]).toEqual([
      ['a', '#0072B2'],
      ['b', '#d55e00'],
    ])
  })

  // A colour picked for one value is that value's alone: the others keep the
  // colours their places give them, rather than each moving one colour along.
  it('changes no other value’s colour when one is pinned to a colour of its own', () => {
    expect([...valueColours(['a', 'b', 'c', 'd'], { a: '#999999' }, PALETTE)]).toEqual([
      ['a', '#999999'],
      ['b', '#222222'],
      ['c', '#333333'],
      ['d', '#444444'],
    ])
    expect([...valueColours(['a', 'b', 'c', 'd'], { c: '#999999' }, PALETTE)]).toEqual([
      ['a', '#111111'],
      ['b', '#222222'],
      ['c', '#999999'],
      ['d', '#444444'],
    ])
  })

  it('gives a value whose place falls on another’s pinned colour the first colour no value holds', () => {
    expect([...valueColours(['a', 'b', 'c'], { a: '#333333' }, PALETTE)]).toEqual([
      ['a', '#333333'],
      ['b', '#222222'],
      ['c', '#111111'],
    ])
  })

  it('goes round the palette when there are more values than colours', () => {
    expect([...valueColours(['a', 'b', 'c'], {}, ['#111111', '#222222'])]).toEqual([
      ['a', '#111111'],
      ['b', '#222222'],
      ['c', '#111111'],
    ])
  })

  it('uses the whole palette again once every colour of it is pinned', () => {
    expect([...valueColours(['a', 'b'], { a: '#111111' }, ['#111111'])]).toEqual([
      ['a', '#111111'],
      ['b', '#111111'],
    ])
  })

  it('takes no inherited property for a pinned colour', () => {
    expect([...valueColours(['toString', 'constructor'], {}, PALETTE)]).toEqual([
      ['toString', '#111111'],
      ['constructor', '#222222'],
    ])
  })
})

describe('the fields of a template', () => {
  it('are the attributes it asks for, not {name} or {file}', () => {
    expect(templateFields('{target} · {biosample} ({name}, {file})')).toEqual(['target', 'biosample'])
    expect(templateFields('{ stage }')).toEqual(['stage'])
    expect(templateFields('no fields {} here')).toEqual([])
  })
})

describe('a name made from a template', () => {
  const CTCF_K562 = { target: 'CTCF', biosample: 'K562' }
  const OWN = { name: 'CTCF in K562', file: 'ENCFF979PWH' }

  it('fills each field with the track’s value', () => {
    expect(renderTemplate('{target} · {biosample}', CTCF_K562, OWN)).toBe('CTCF · K562')
  })

  it('reads a field’s name without regard to case', () => {
    expect(renderTemplate('{Target} · {BIOSAMPLE}', CTCF_K562, OWN)).toBe('CTCF · K562')
  })

  it('takes a missing attribute away with the separator before it', () => {
    expect(renderTemplate('{target} · {stage} · {biosample}', CTCF_K562, OWN)).toBe('CTCF · K562')
    expect(renderTemplate('{target} · {stage}', CTCF_K562, OWN)).toBe('CTCF')
    expect(renderTemplate('{stage} · {target}', CTCF_K562, OWN)).toBe('CTCF')
  })

  it('fills {name} with the track’s name and {file} with its file’s', () => {
    expect(renderTemplate('{name} ({file})', undefined, OWN)).toBe('CTCF in K562 (ENCFF979PWH)')
    expect(renderTemplate('{target} · {file}', CTCF_K562, OWN)).toBe('CTCF · ENCFF979PWH')
  })

  it('keeps the text before the first field and after the last', () => {
    expect(renderTemplate('Hi-C {stage}', { stage: '30m' }, OWN)).toBe('Hi-C 30m')
    expect(renderTemplate('{stage} after release', { stage: '30m' }, OWN)).toBe('30m after release')
    expect(renderTemplate('Hi-C {stage} · {biosample}', CTCF_K562, OWN)).toBe('Hi-C K562')
  })

  it('writes each run of white space once, and trims the ends', () => {
    expect(renderTemplate('  {target}   {biosample}  ', CTCF_K562, OWN)).toBe('CTCF K562')
    expect(renderTemplate(' wild  type ', CTCF_K562, OWN)).toBe('wild type')
  })

  it('says nothing where the track holds none of its fields, so the track keeps its name', () => {
    expect(renderTemplate('{target} · {biosample}', undefined, OWN)).toBe('')
    expect(renderTemplate('Hi-C {stage}', {}, OWN)).toBe('')
  })

  // A bracket the template opens before a piece is closed after it: taken away
  // with the pieces it holds, kept whole around those that say something.
  it('takes brackets away with the missing pieces they hold, and keeps them whole around the others', () => {
    expect(renderTemplate('{target} ({biosample})', { target: 'CTCF' }, OWN)).toBe('CTCF')
    expect(renderTemplate('{target} ({biosample})', { biosample: 'K562' }, OWN)).toBe('(K562)')
    expect(renderTemplate('{target} ({biosample}, {stage})', { target: 'CTCF', stage: '5m' }, OWN)).toBe('CTCF (5m)')
    expect(renderTemplate('{target} ({biosample}, {stage})', CTCF_K562, OWN)).toBe('CTCF (K562)')
    expect(renderTemplate('{target} [{biosample} ({stage})]', { target: 'CTCF', stage: '5m' }, OWN)).toBe('CTCF [(5m)]')
    expect(renderTemplate('({target}) ({stage})', {}, OWN)).toBe('')
  })

  it('reads brackets around text alone, and brackets that do not pair, as text', () => {
    expect(renderTemplate('{target} (ChIP) {biosample}', { target: 'CTCF' }, OWN)).toBe('CTCF')
    expect(renderTemplate('{target} (ChIP) {biosample}', CTCF_K562, OWN)).toBe('CTCF (ChIP) K562')
    expect(renderTemplate('{target} ({biosample}', CTCF_K562, OWN)).toBe('CTCF (K562')
    expect(renderTemplate('{target}) {biosample}', CTCF_K562, OWN)).toBe('CTCF) K562')
    expect(renderTemplate('({target}]', CTCF_K562, OWN)).toBe('(CTCF]')
  })
})
