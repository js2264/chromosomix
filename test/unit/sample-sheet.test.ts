/**
 * The sample sheet (§8.24): IGV's sample information file, and the tab- and
 * comma-separated tables a spreadsheet saves, read into attributes and matched
 * to the tracks and maps that are open.
 *
 * The reader is held to IGV's format as IGV documents it and as IGV's own
 * reader takes it (`AttributeManager.loadSampleTable`): a file with no section
 * line is all table, its first line the header and its first column what each
 * row describes; `#sampleTable`, `#sampleMapping` and `#colors` open their
 * sections on a line of their own, in any case; any other line starting with
 * `#` is a comment; a mapping line is a track and a sample; a colour line is an
 * attribute, a value or `*`, and a colour as `r,g,b`. Every sheet read here is
 * written out by hand in that layout, none made by `sheetText`, so the reader is
 * not held to its own writer; the writer is held to the layout, then to the
 * reader.
 */

import { Buffer } from 'node:buffer'
import { deflateRawSync, gzipSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import type { Attributes } from '@/annotations/attributes'
import {
  matchSheet,
  parseSampleSheet,
  sheetText,
  type SampleSheet,
  type SheetColour,
  type SheetTarget,
} from '@/annotations/sampleSheet'

/** A sheet read from its lines, or the test fails with the refusal. */
function read(lines: readonly string[] | string, name = 'samples.txt'): SampleSheet {
  const sheet = parseSampleSheet(typeof lines === 'string' ? lines : lines.join('\n'), name)
  if ('refused' in sheet) throw new Error(`refused: ${sheet.refused}`)
  return sheet
}

/** Why a text is not a sheet, or the test fails because it was read as one. */
function refusal(text: string, name = 'samples.txt'): string {
  const sheet = parseSampleSheet(text, name)
  if (!('refused' in sheet)) throw new Error('read as a sheet where it should have been refused')
  return sheet.refused
}

/** A track or a map, by its file and the name it is shown under. */
function target(id: string, file: string, name = ''): SheetTarget {
  return { id, file, name }
}

/** Bytes as a browser hands a file's text over: decoded as UTF-8, whatever they are. */
function asText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

/** The first bytes of an `.xlsx`, which is a ZIP archive: a local file header and its entry's start. */
function xlsxBytes(): Uint8Array {
  const entry = Buffer.from('[Content_Types].xml')
  const head = Buffer.alloc(30)
  head.writeUInt32LE(0x04034b50, 0)
  head.writeUInt16LE(20, 4)
  head.writeUInt16LE(6, 6)
  head.writeUInt16LE(8, 8)
  head.writeUInt16LE(entry.length, 26)
  const body = deflateRawSync(Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Types/>'))
  return Buffer.concat([head, entry, body])
}

describe('a tab-separated sheet', () => {
  it('reads the header as the attributes and the first column as what each row describes', () => {
    const sheet = read([
      'file\tbiosample\ttarget\treplicate',
      'ENCFF979PWH.bigWig\tK562\tCTCF\t1',
      'ENCFF529HLC.bigWig\tHepG2\tH3K27me3\t2',
    ])
    // The header's first cell names the key column, which is no attribute.
    expect(sheet.columns).toEqual(['biosample', 'target', 'replicate'])
    expect(sheet.rows).toEqual([
      { key: 'ENCFF979PWH.bigWig', attributes: { biosample: 'K562', target: 'CTCF', replicate: '1' } },
      { key: 'ENCFF529HLC.bigWig', attributes: { biosample: 'HepG2', target: 'H3K27me3', replicate: '2' } },
    ])
    expect(sheet.mapping).toEqual([])
    expect(sheet.colours).toEqual([])
  })

  it('gives an empty cell no attribute and reads no cell past the header', () => {
    const sheet = read(['ID\tbiosample\ttarget', 'a.bw\t\tCTCF\tstray\tcells', 'b.bw\tK562', 'c.bw'])
    expect(sheet.rows).toEqual([
      { key: 'a.bw', attributes: { target: 'CTCF' } },
      { key: 'b.bw', attributes: { biosample: 'K562' } },
      { key: 'c.bw', attributes: {} },
    ])
  })

  it('skips a row with no key, a blank line and a comment', () => {
    const sheet = read([
      'ID\tbiosample',
      '',
      '# the replicates of the time course',
      '\tK562',
      '  \t  ',
      'a.bw\tK562',
    ])
    expect(sheet.rows).toEqual([{ key: 'a.bw', attributes: { biosample: 'K562' } }])
  })

  it('cleans the names, keeping the first spelling of each and dropping an empty one', () => {
    const sheet = read(['Track\t Biosample \t\tbiosample\tTARGET\ttarget', 'a.bw\tK562\tlost\tk562\tCTCF\tRAD21'])
    expect(sheet.columns).toEqual(['Biosample', 'TARGET'])
    // The cells under a dropped name are not read, rather than read over the kept one.
    expect(sheet.rows[0].attributes).toEqual({ Biosample: 'K562', TARGET: 'CTCF' })
  })

  it('trims keys and values, and cuts what is longer than an attribute holds', () => {
    const sheet = read([`ID\tstage\t${'n'.repeat(80)}`, `  a.bw  \t  30m  \t${'v'.repeat(250)}`])
    expect(sheet.columns).toEqual(['stage', 'n'.repeat(64)])
    expect(sheet.rows).toEqual([{ key: 'a.bw', attributes: { stage: '30m', ['n'.repeat(64)]: 'v'.repeat(200) } }])
  })

  it('keeps no more columns than a track holds attributes', () => {
    const names = Array.from({ length: 70 }, (_, at) => `a${at}`)
    const sheet = read([['ID', ...names].join('\t'), ['x.bw', ...names.map((_, at) => String(at))].join('\t')])
    expect(sheet.columns).toEqual(names.slice(0, 64))
    expect(Object.keys(sheet.rows[0].attributes)).toHaveLength(64)
    expect(sheet.rows[0].attributes['a64']).toBeUndefined()
  })

  it('reads the whole of a cell a spreadsheet or R put in quotes as what they hold', () => {
    // R's write.table quotes every string, with tabs as with commas; Excel
    // quotes a cell that holds a quote. A quote inside a cell is a character.
    const sheet = read(['"ID"\t"biosample"\t"note"', '"a.bw"\t"K562"\t"a ""good"" one"', 'b.bw\t5" screen\tx'])
    expect(sheet.columns).toEqual(['biosample', 'note'])
    expect(sheet.rows).toEqual([
      { key: 'a.bw', attributes: { biosample: 'K562', note: 'a "good" one' } },
      { key: 'b.bw', attributes: { biosample: '5" screen', note: 'x' } },
    ])
  })

  it('takes its separator from the header, so a comma in a value stays in it', () => {
    const sheet = read(['ID\tdescription', 'a.bw\tleukaemia, chronic'])
    expect(sheet.rows[0].attributes).toEqual({ description: 'leukaemia, chronic' })
  })
})

describe('a comma-separated sheet', () => {
  it('is read at commas when its header holds no tab, quoted cells and all', () => {
    const sheet = read([
      'file,biosample,description',
      'ENCFF979PWH.bigWig,K562,"chronic myelogenous leukaemia, CML"',
      '"K562, rep 2.bw",K562,"the ""second"" replicate"',
      'HepG2.bw, HepG2 ,',
    ])
    expect(sheet.columns).toEqual(['biosample', 'description'])
    expect(sheet.rows).toEqual([
      {
        key: 'ENCFF979PWH.bigWig',
        attributes: { biosample: 'K562', description: 'chronic myelogenous leukaemia, CML' },
      },
      { key: 'K562, rep 2.bw', attributes: { biosample: 'K562', description: 'the "second" replicate' } },
      { key: 'HepG2.bw', attributes: { biosample: 'HepG2' } },
    ])
  })

  it('skips the lines a spreadsheet pads to the width of the table', () => {
    const sheet = read(['ID,biosample,target', ',,', 'a.bw,K562,', ' , , '])
    expect(sheet.rows).toEqual([{ key: 'a.bw', attributes: { biosample: 'K562' } }])
  })
})

describe('a semicolon-separated sheet', () => {
  // What a spreadsheet in French or German saves as CSV: a decimal comma
  // there, so cells split at semicolons.
  it('is read at semicolons when its header holds more of them than commas', () => {
    const sheet = read(['ID;condition;dose, in µM', 'a.bw;"treated; 2h";0,5', 'b.bw;control;0'], 'samples.csv')
    expect(sheet.columns).toEqual(['condition', 'dose, in µM'])
    expect(sheet.rows).toEqual([
      { key: 'a.bw', attributes: { condition: 'treated; 2h', 'dose, in µM': '0,5' } },
      { key: 'b.bw', attributes: { condition: 'control', 'dose, in µM': '0' } },
    ])
  })

  it('is read at commas when its header holds more commas, a semicolon in a name and all', () => {
    const sheet = read(['ID,condition,dose; µM', 'a.bw,treated,0.5'], 'samples.csv')
    expect(sheet.columns).toEqual(['condition', 'dose; µM'])
    expect(sheet.rows[0].attributes).toEqual({ condition: 'treated', 'dose; µM': '0.5' })
  })

  it('reads its colours split at semicolons, r,g,b in one cell', () => {
    const sheet = read(['ID;condition', 'a.bw;treated', '#colors', 'condition;treated;230,159,0'], 'samples.csv')
    expect(sheet.colours).toEqual([{ attribute: 'condition', value: 'treated', colour: '#e69f00' }])
  })
})

describe("IGV's sample information file", () => {
  const IGV = [
    '#sampleTable',
    'ID\tbiosample\ttarget\tstage',
    'K562-CTCF\tK562\tCTCF\t0m',
    'HepG2-H3K27me3\tHepG2\tH3K27me3\t30m',
    '#sampleMapping',
    'ENCFF979PWH.bigWig\tK562-CTCF',
    'ENCFF529HLC.bigWig\tHepG2-H3K27me3',
    '#colors',
    'biosample\tK562\t255,0,0',
    'biosample\tHepG2\t0,0,255',
    'stage\t*\t128,128,128',
  ]

  it('reads its three sections', () => {
    const sheet = read(IGV)
    expect(sheet.columns).toEqual(['biosample', 'target', 'stage'])
    expect(sheet.rows).toEqual([
      { key: 'K562-CTCF', attributes: { biosample: 'K562', target: 'CTCF', stage: '0m' } },
      { key: 'HepG2-H3K27me3', attributes: { biosample: 'HepG2', target: 'H3K27me3', stage: '30m' } },
    ])
    expect(sheet.mapping).toEqual([
      ['ENCFF979PWH.bigWig', 'K562-CTCF'],
      ['ENCFF529HLC.bigWig', 'HepG2-H3K27me3'],
    ])
    expect(sheet.colours).toEqual([
      { attribute: 'biosample', value: 'K562', colour: '#ff0000' },
      { attribute: 'biosample', value: 'HepG2', colour: '#0000ff' },
      { attribute: 'stage', value: '*', colour: '#808080' },
    ])
  })

  it('reads the sections in any order and any case, with comments among them', () => {
    const sheet = read([
      '# Sample information for the ENCODE tracks',
      '#COLORS',
      'target\tCTCF\t0,128,0',
      '# a track, then the sample it is',
      '#SampleMapping',
      'ENCFF979PWH.bigWig\tK562-CTCF',
      '#sampletable',
      '# the header follows this comment',
      'ID\tbiosample\ttarget',
      'K562-CTCF\tK562\tCTCF',
    ])
    expect(sheet.columns).toEqual(['biosample', 'target'])
    expect(sheet.rows).toEqual([{ key: 'K562-CTCF', attributes: { biosample: 'K562', target: 'CTCF' } }])
    expect(sheet.mapping).toEqual([['ENCFF979PWH.bigWig', 'K562-CTCF']])
    expect(sheet.colours).toEqual([{ attribute: 'target', value: 'CTCF', colour: '#008000' }])
  })

  it('reads what comes before any section line as the table, and a second table under the first header', () => {
    const sheet = read([
      'ID\tbiosample',
      'a.bw\tK562',
      '#colors',
      'biosample\tK562\t255,0,0',
      '#sampleTable',
      'b.bw\tHepG2',
    ])
    expect(sheet.rows).toEqual([
      { key: 'a.bw', attributes: { biosample: 'K562' } },
      { key: 'b.bw', attributes: { biosample: 'HepG2' } },
    ])
    expect(sheet.colours).toHaveLength(1)
  })

  it('takes a line starting with # for a comment unless it is a section name alone', () => {
    const sheet = read(['ID\tbiosample', 'a.bw\tK562', '#colors of the cell lines', 'b.bw\tHepG2'])
    expect(sheet.rows.map((row) => row.key)).toEqual(['a.bw', 'b.bw'])
    expect(sheet.colours).toEqual([])
  })

  it('opens a section on a line a spreadsheet padded, and on #colours', () => {
    const sheet = read([
      '#sampleTable\t\t',
      'ID\tbiosample\t',
      'a.bw\tK562\t',
      '#colours,,',
      'biosample\tK562\t255,0,0\t',
    ])
    expect(sheet.rows).toEqual([{ key: 'a.bw', attributes: { biosample: 'K562' } }])
    expect(sheet.colours).toEqual([{ attribute: 'biosample', value: 'K562', colour: '#ff0000' }])
  })

  it('strips a byte-order mark and reads CRLF and CR line ends', () => {
    // Without the mark stripped, the first line would not start with `#` and
    // would be taken for a header of one column.
    const lines = ['#sampleTable', 'ID\tbiosample', 'a.bw\tK562', '#colors', 'biosample\tK562\t#E69F00']
    for (const end of ['\r\n', '\r']) {
      const sheet = read(`\uFEFF${lines.join(end)}${end}`)
      expect(sheet.rows).toEqual([{ key: 'a.bw', attributes: { biosample: 'K562' } }])
      expect(sheet.colours).toEqual([{ attribute: 'biosample', value: 'K562', colour: '#e69f00' }])
    }
  })

  it('keeps each mapping pair as written, either way round, and skips a line without two', () => {
    const sheet = read([
      'ID\tbiosample',
      'K562-CTCF\tK562',
      '#sampleMapping',
      'ENCFF979PWH.bigWig\tK562-CTCF',
      'HepG2-H3K27me3\tENCFF529HLC.bigWig',
      'lonely.bw',
      'ENCFF111AAA.bigWig\t ',
      'rep1.bw,K562-CTCF',
    ])
    expect(sheet.mapping).toEqual([
      ['ENCFF979PWH.bigWig', 'K562-CTCF'],
      ['HepG2-H3K27me3', 'ENCFF529HLC.bigWig'],
      ['rep1.bw', 'K562-CTCF'],
    ])
  })

  it('reads a colour as r,g,b, #rrggbb or #rgb, always as lower-case #rrggbb', () => {
    const sheet = read([
      'ID\tbiosample\tstage',
      'a.bw\tK562\t0m',
      '#colors',
      'biosample\tK562\t230,159,0',
      'biosample\tHepG2\t#56B4E9',
      'biosample\tGM12878\t#0aF',
      'stage\t*\t 0, 158 ,115 ',
      'stage\t30m\trgb(204,121,167)',
    ])
    expect(sheet.colours).toEqual([
      { attribute: 'biosample', value: 'K562', colour: '#e69f00' },
      { attribute: 'biosample', value: 'HepG2', colour: '#56b4e9' },
      { attribute: 'biosample', value: 'GM12878', colour: '#00aaff' },
      { attribute: 'stage', value: '*', colour: '#009e73' },
      { attribute: 'stage', value: '30m', colour: '#cc79a7' },
    ])
  })

  it('reads a colour line written with commas, and a colour Excel put in quotes', () => {
    const sheet = read([
      'ID,biosample',
      'a.bw,K562',
      '#colors',
      'biosample,K562,230,159,0',
      'biosample,HepG2,"86,180,233"',
      'biosample,GM12878,#009E73,,',
      // IGV strips these quotes for the same reason: Excel quotes a cell holding a comma.
      'biosample\tIMR-90\t"204,121,167"',
    ])
    expect(sheet.colours.map((each) => [each.value, each.colour])).toEqual([
      ['K562', '#e69f00'],
      ['HepG2', '#56b4e9'],
      ['GM12878', '#009e73'],
      ['IMR-90', '#cc79a7'],
    ])
  })

  it('skips a colour line it cannot read, and keeps the rest', () => {
    const sheet = read([
      'ID\tbiosample',
      'a.bw\tK562',
      '#colors',
      'biosample\tK562\t256,0,0',
      'biosample\tK562\t-1,0,0',
      'biosample\tK562\t1,2',
      'biosample\tK562\tred',
      'biosample\tK562\t#12345',
      'biosample\tK562\t#ggg',
      'biosample\tK562',
      '\tK562\t255,0,0',
      'biosample\t\t255,0,0',
      'biosample\tHepG2\t0,0,255',
    ])
    expect(sheet.colours).toEqual([{ attribute: 'biosample', value: 'HepG2', colour: '#0000ff' }])
  })
})

describe('what is refused, and how', () => {
  it('refuses a workbook: it is not text', () => {
    expect(refusal(asText(xlsxBytes()), 'samples.xlsx')).toBe(
      '`samples.xlsx` is not a sample sheet: it is not text. ' +
        'Save it as tab-separated or comma-separated text and load that.',
    )
  })

  it('refuses a compressed sheet the same way', () => {
    const gzipped = gzipSync(Buffer.from('ID\tbiosample\na.bw\tK562\n'))
    expect(refusal(asText(gzipped), 'samples.tsv.gz')).toContain(
      '`samples.tsv.gz` is not a sample sheet: it is not text.',
    )
  })

  it('refuses bytes that hold no NUL but many control characters', () => {
    expect(refusal('ID\u0001\u0002\tbio\u0003\u0004sample\n\u0005\u0006a.bw\u0007\tK562\u000e\u000f\n')).toContain(
      'it is not text',
    )
  })

  it('reads a text that holds a stray control character', () => {
    expect(read(['ID\tbiosample', 'a.bw\tK562\u000b', 'b.bw\tHepG2']).rows).toHaveLength(2)
  })

  it('refuses UTF-16 text, saying how to save it instead', () => {
    // What Excel saves as Unicode Text, handed over as a browser reads a file.
    const text = '\uFEFFID\tbiosample\r\na.bw\tK562\r\n'
    for (const bytes of [Buffer.from(text, 'utf16le'), Buffer.from(text, 'utf16le').swap16()]) {
      const refused = refusal(asText(bytes), 'samples.txt')
      expect(refused).toContain('`samples.txt` is not a sample sheet this can read: it is UTF-16 text')
      expect(refused).toContain('in UTF-8')
    }
  })

  it('refuses a sheet whose header has one column', () => {
    expect(refusal('ID\na.bw\nb.bw\n', 'samples.tsv')).toBe(
      '`samples.tsv` names no attributes: its header has one column. ' +
        'Its first column names a track and every other column an attribute, separated by tabs, commas or semicolons.',
    )
    // A sheet separated by pipes is one column to this, and is told which separators are read.
    expect(refusal('ID|biosample\na.bw|K562\n', 'samples.csv')).toContain('separated by tabs, commas or semicolons')
  })

  it('refuses a header whose columns after the first have no names', () => {
    expect(refusal('ID\t\t \na.bw\tK562\tCTCF\n', 'samples.tsv')).toContain('`samples.tsv` names no attributes')
  })

  it('refuses a header with no row under it', () => {
    expect(refusal('#sampleTable\nID\tbiosample\n# rows to come\n\tK562\n', 'samples.tsv')).toBe(
      '`samples.tsv` describes nothing: it has a header and no row under it. ' +
        'Add a line per track or map, with its file name in the first column.',
    )
  })

  it('refuses a file that holds no table', () => {
    for (const text of ['', '\n\n', '# nothing but a comment\n', '#colors\nbiosample\tK562\t255,0,0\n']) {
      expect(refusal(text, 'samples.txt')).toContain('`samples.txt` holds no sample table.')
    }
  })
})

describe('matching a sheet to what is open', () => {
  it('matches a row to a file by its name, with or without its suffixes', () => {
    const sheet = read([
      'ID\tbiosample',
      'ENCFF979PWH.bigWig\tK562',
      'ENCFF529HLC\tHepG2',
      'K562_CTCF.rep1\tK562',
      'GM12878_RAD21\tGM12878',
    ])
    const match = matchSheet(sheet, [
      // The file name whole, without its suffix, without its last, and without all of them.
      target('whole', 'https://www.encodeproject.org/files/ENCFF979PWH/@@download/ENCFF979PWH.bigWig'),
      target('suffix', '/data/encode/ENCFF529HLC.bigWig'),
      target('last', 'K562_CTCF.rep1.bw'),
      target('all', 'C:\\data\\GM12878_RAD21.rep2.bw'),
    ])
    expect(Object.fromEntries(match.assigned)).toEqual({
      whole: { biosample: 'K562' },
      suffix: { biosample: 'HepG2' },
      last: { biosample: 'K562' },
      all: { biosample: 'GM12878' },
    })
    expect(match.rowsMatched).toBe(4)
    expect(match.unmatched).toEqual([])
  })

  it('matches by the name shown where no form of the file does', () => {
    const sheet = read(['ID\tbiosample', 'CTCF in K562\tK562'])
    const match = matchSheet(sheet, [target('t1', 'https://example.org/x/ENCFF001AAA.bigWig', 'CTCF in K562')])
    expect(match.assigned.get('t1')).toEqual({ biosample: 'K562' })
  })

  it('compares without regard to case, trimmed', () => {
    const sheet: SampleSheet = {
      columns: ['biosample'],
      rows: [
        { key: 'encff979pwh.BIGWIG', attributes: { biosample: 'K562' } },
        { key: '  ctcf IN hepg2 ', attributes: { biosample: 'HepG2' } },
      ],
      mapping: [],
      colours: [],
    }
    const match = matchSheet(sheet, [
      target('t1', 'ENCFF979PWH.bigWig'),
      target('t2', 'ENCFF529HLC.bigWig', ' CTCF in HepG2  '),
    ])
    expect(match.assigned.get('t1')).toEqual({ biosample: 'K562' })
    expect(match.assigned.get('t2')).toEqual({ biosample: 'HepG2' })
  })

  it('reads an accented name the same composed or decomposed', () => {
    const sheet = read(['ID\tbiosample', 'cellule_\u00e9.bw\tK562'])
    const match = matchSheet(sheet, [target('t1', '/Users/lab/cellule_e\u0301.bw')])
    expect(match.assigned.get('t1')).toEqual({ biosample: 'K562' })
  })

  it('prefers a row naming the file to one naming the track, wherever each stands', () => {
    const sheet = read(['ID\tsource', 'CTCF in K562\tthe name', 'ENCFF979PWH\tthe file'])
    const match = matchSheet(sheet, [target('t1', 'ENCFF979PWH.bigWig', 'CTCF in K562')])
    expect(match.assigned.get('t1')).toEqual({ source: 'the file' })
    // The row naming the track still names something open, so it is not said to match nothing.
    expect(match.rowsMatched).toBe(2)
    expect(match.unmatched).toEqual([])
  })

  it('prefers the closest form of the file name, then the row higher in the sheet', () => {
    const sheet = read([
      'ID\tsource',
      'K562_CTCF\tevery replicate',
      'K562_CTCF.rep2\treplicate 2',
      'k562_ctcf.REP2\ta second row for it',
    ])
    const match = matchSheet(sheet, [target('rep1', 'K562_CTCF.rep1.bw'), target('rep2', 'K562_CTCF.rep2.bw')])
    expect(match.assigned.get('rep1')).toEqual({ source: 'every replicate' })
    expect(match.assigned.get('rep2')).toEqual({ source: 'replicate 2' })
    expect(match.rowsMatched).toBe(3)
  })

  it('reads a file name past a query, a fragment, an entry and its percent-encoding', () => {
    const sheet = read([
      'ID\tbiosample',
      'ENCFF979PWH\tK562',
      'rep1.mcool\tHepG2',
      'reads.bam\tGM12878',
      'K562 CTCF.bw\tIMR-90',
    ])
    const match = matchSheet(sheet, [
      target('signed', 'https://bucket.s3.amazonaws.com/run/ENCFF979PWH.bigWig?X-Amz-Signature=abc&next=/x/y.txt'),
      target('map', 'https://example.org/maps/rep1.mcool::/resolutions/1000'),
      target('indexed', 'https://example.org/reads.bam#index=https://example.org/reads.bam.bai'),
      target('encoded', 'https://example.org/K562%20CTCF.bw'),
    ])
    expect(Object.fromEntries(match.assigned)).toEqual({
      signed: { biosample: 'K562' },
      map: { biosample: 'HepG2' },
      indexed: { biosample: 'GM12878' },
      encoded: { biosample: 'IMR-90' },
    })
  })

  it('matches the whole path or address where a sheet gives one', () => {
    const sheet = read(['ID\tbiosample', 'https://example.org/data/ENCFF979PWH.bigWig\tK562'])
    const match = matchSheet(sheet, [target('t1', 'https://example.org/data/ENCFF979PWH.bigWig')])
    expect(match.assigned.get('t1')).toEqual({ biosample: 'K562' })
  })

  it('joins a track to a sample through #sampleMapping, whichever way round the pair is written', () => {
    const sheet = read([
      '#sampleTable',
      'ID\tbiosample\ttarget',
      'K562-CTCF\tK562\tCTCF',
      'HepG2-H3K27me3\tHepG2\tH3K27me3',
      '#sampleMapping',
      'ENCFF979PWH.bigWig\tK562-CTCF',
      'HepG2-H3K27me3\tENCFF529HLC',
    ])
    const match = matchSheet(sheet, [
      target('t1', 'https://example.org/ENCFF979PWH.bigWig'),
      target('t2', '/data/ENCFF529HLC.bigWig'),
      target('t3', '/data/ENCFF000ZZZ.bigWig'),
    ])
    expect(Object.fromEntries(match.assigned)).toEqual({
      t1: { biosample: 'K562', target: 'CTCF' },
      t2: { biosample: 'HepG2', target: 'H3K27me3' },
    })
    expect(match.rowsMatched).toBe(2)
    expect(match.unmatched).toEqual([])
  })

  it('takes a row naming a track itself over one the mapping joins it to', () => {
    const sheet = read([
      'ID\tsource',
      'K562-CTCF\tthe sample',
      'ENCFF979PWH\tthe file',
      '#sampleMapping',
      'ENCFF979PWH.bigWig\tK562-CTCF',
    ])
    const match = matchSheet(sheet, [target('t1', 'ENCFF979PWH.bigWig')])
    expect(match.assigned.get('t1')).toEqual({ source: 'the file' })
  })

  it('lists the rows that match nothing, in the order of the sheet', () => {
    const sheet = read(['ID\tbiosample', 'a.bw\tK562', 'ENCFF999XYZ\tHepG2', 'b.bw\tK562', 'tyop.bw\tK562'])
    const match = matchSheet(sheet, [target('a', 'a.bw'), target('b', 'b.bw'), target('c', 'c.bw')])
    expect([...match.assigned.keys()]).toEqual(['a', 'b'])
    expect(match.rowsMatched).toBe(2)
    expect(match.unmatched).toEqual(['ENCFF999XYZ', 'tyop.bw'])
  })

  it('gives one row to every track and map it names', () => {
    const sheet = read(['ID\tbiosample', 'K562\tK562'])
    const match = matchSheet(sheet, [
      target('signal', 'K562.bigWig'),
      target('peaks', 'K562.peaks.bed.gz'),
      target('map', 'K562.mcool::/resolutions/5000'),
      target('named', 'ENCFF001AAA.bigWig', 'K562'),
      target('other', 'HepG2.bigWig'),
    ])
    expect([...match.assigned.keys()]).toEqual(['signal', 'peaks', 'map', 'named'])
    for (const attributes of match.assigned.values()) expect(attributes).toEqual({ biosample: 'K562' })
    expect(match.rowsMatched).toBe(1)
  })

  it('matches nothing when nothing is open', () => {
    const match = matchSheet(read(['ID\tbiosample', 'a.bw\tK562']), [])
    expect(match).toEqual({ assigned: new Map(), rowsMatched: 0, unmatched: ['a.bw'] })
  })
})

describe('writing a sheet', () => {
  it("writes IGV's layout", () => {
    const text = sheetText({
      columns: ['biosample', 'target'],
      rows: [
        { key: 'ENCFF979PWH.bigWig', attributes: { biosample: 'K562', target: 'CTCF' } },
        { key: 'ENCFF529HLC.bigWig', attributes: { biosample: 'HepG2' } },
        { key: 'ENCFF111AAA.bigWig', attributes: undefined },
      ],
      colours: [
        { attribute: 'biosample', value: 'K562', colour: '#e69f00' },
        { attribute: 'target', value: '*', colour: '#56B4E9' },
      ],
    })
    expect(text).toBe(
      [
        '#sampleTable',
        'ID\tbiosample\ttarget',
        'ENCFF979PWH.bigWig\tK562\tCTCF',
        'ENCFF529HLC.bigWig\tHepG2\t',
        'ENCFF111AAA.bigWig\t\t',
        '#colors',
        'biosample\tK562\t230,159,0',
        'target\t*\t86,180,233',
        '',
      ].join('\n'),
    )
  })

  it('writes no #colors section without a colour to write', () => {
    expect(sheetText({ columns: ['biosample'], rows: [{ key: 'a.bw', attributes: { biosample: 'K562' } }] })).toBe(
      '#sampleTable\nID\tbiosample\na.bw\tK562\n',
    )
    const colours: SheetColour[] = [{ attribute: 'biosample', value: 'K562', colour: 'red' }]
    expect(sheetText({ columns: ['biosample'], rows: [], colours })).toBe('#sampleTable\nID\tbiosample\n')
  })

  it('writes each value under its column whatever its spelling, on one line', () => {
    const text = sheetText({
      columns: ['Biosample', 'note', 'biosample', ''],
      rows: [
        { key: 'a.bw', attributes: { biosample: 'K562', Note: 'two\tcells and\r\ntwo lines', extra: 'no column' } },
        { key: '  ', attributes: { biosample: 'HepG2' } },
      ],
    })
    expect(text).toBe('#sampleTable\nID\tBiosample\tnote\na.bw\tK562\ttwo cells and two lines\n')
  })

  it('comes back as it went out, and matches what it was written from', () => {
    const columns = ['biosample', 'target', 'note']
    const rows: Array<{ key: string; attributes: Attributes | undefined }> = [
      { key: 'ENCFF979PWH.bigWig', attributes: { biosample: 'K562', target: 'CTCF', note: 'leukaemia, chronic' } },
      { key: '#2 HepG2.bw', attributes: { biosample: 'HepG2', note: '"all of it in quotes"' } },
      { key: 'K562, rep 2.bw', attributes: { target: '5" screen' } },
      { key: 'empty.bw', attributes: undefined },
    ]
    const colours: SheetColour[] = [
      { attribute: 'biosample', value: 'K562', colour: '#e69f00' },
      { attribute: 'target', value: '*', colour: '#009e73' },
    ]
    const sheet = read(sheetText({ columns, rows, colours }))
    expect(sheet.columns).toEqual(columns)
    expect(sheet.rows).toEqual(rows.map((row) => ({ key: row.key, attributes: row.attributes ?? {} })))
    expect(sheet.mapping).toEqual([])
    expect(sheet.colours).toEqual(colours)
    const match = matchSheet(
      sheet,
      rows.map((row) => target(row.key, `https://example.org/data/${encodeURIComponent(row.key)}`)),
    )
    expect(match.unmatched).toEqual([])
    expect(match.assigned.get('ENCFF979PWH.bigWig')).toEqual(rows[0].attributes)
    expect(match.assigned.get('#2 HepG2.bw')).toEqual(rows[1].attributes)
  })
})
