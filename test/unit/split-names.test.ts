/**
 * Splitting names into attributes (SPECS §8.24, *Split the names*): the
 * preview the dialog draws, the switches it starts with, and what *add*
 * writes.
 *
 * Names cut at every separator, a run of them included, so that a name of one
 * scheme with a piece left out still lines up with the others; the number of
 * pieces most names share, the rest listed as misfits rather than guessed at;
 * and the two flags that start a column unticked, an identifier and a column
 * that says nothing.
 */

import { describe, expect, it } from 'vitest'

import { ATTRIBUTE_VALUE_MAX, ATTRIBUTES_MAX } from '@/annotations/attributes'
import {
  SEPARATORS,
  separatorsIn,
  splitAttributes,
  splitNames,
  type SplitPreview,
} from '@/annotations/splitNames'

/** Each column's values, left to right: what the preview shows under each head. */
function table(preview: SplitPreview): Array<Array<string | undefined>> {
  return preview.columns.map((column) => column.values)
}

/** How each column starts: unticked as an identifier or as constant, or ticked. */
function starts(preview: SplitPreview): string[] {
  return preview.columns.map((column) =>
    column.identifier && column.constant
      ? 'identifier and constant'
      : column.identifier
        ? 'identifier'
        : column.constant
          ? 'constant'
          : 'ticked',
  )
}

describe('splitting names into a preview', () => {
  it('splits a cell-cycle series into its phase, its accession and what every track is', () => {
    const names = [
      'G1_4DNFI1ZLO9D7_compartments',
      'G1_4DNFIHXCPUAP_compartments',
      'G2_4DNFILLAMSTE_compartments',
      'G2_4DNFIMKZ12KW_compartments',
    ]
    const preview = splitNames(names, ['_'])
    expect(preview.width).toBe(3)
    expect(preview.misfits).toEqual([])
    expect(table(preview)).toEqual([
      ['G1', 'G1', 'G2', 'G2'],
      ['4DNFI1ZLO9D7', '4DNFIHXCPUAP', '4DNFILLAMSTE', '4DNFIMKZ12KW'],
      ['compartments', 'compartments', 'compartments', 'compartments'],
    ])
    expect(starts(preview)).toEqual(['ticked', 'identifier', 'constant'])
  })

  it('splits ENCODE-style names into biosample, target and replicate, every column ticked', () => {
    const names = ['K562_CTCF_rep1', 'K562_CTCF_rep2', 'HepG2_CTCF_rep1', 'HepG2_H3K27me3_rep1']
    const preview = splitNames(names, separatorsIn(names))
    expect(preview.width).toBe(3)
    expect(preview.misfits).toEqual([])
    expect(table(preview)).toEqual([
      ['K562', 'K562', 'HepG2', 'HepG2'],
      ['CTCF', 'CTCF', 'CTCF', 'H3K27me3'],
      ['rep1', 'rep2', 'rep1', 'rep1'],
    ])
    expect(starts(preview)).toEqual(['ticked', 'ticked', 'ticked'])
  })

  // A session holding two naming schemes is split one scheme at a time: the
  // names of the other are listed and left alone, and the flags are the
  // scheme's own, so a misfit's missing values do not unmake a constant.
  it('lists the names of a second scheme as misfits, with no value in any column', () => {
    const names = ['K562_CTCF_rep1', 'ENCFF979PWH', 'K562_RAD21_rep1', 'K562_SMC3_rep1', 'ENCFF529HLC']
    const preview = splitNames(names, ['_'])
    expect(preview.width).toBe(3)
    expect(preview.misfits).toEqual([1, 4])
    expect(table(preview)).toEqual([
      ['K562', undefined, 'K562', 'K562', undefined],
      ['CTCF', undefined, 'RAD21', 'SMC3', undefined],
      ['rep1', undefined, 'rep1', 'rep1', undefined],
    ])
    expect(starts(preview)).toEqual(['constant', 'identifier', 'constant'])

    const other = splitNames(['ENCFF979PWH', 'ENCFF529HLC'], ['_'])
    expect(other.width).toBe(1)
    expect(other.misfits).toEqual([])
    expect(table(other)).toEqual([['ENCFF979PWH', 'ENCFF529HLC']])
  })

  it('lists a name cut into more pieces than most as a misfit too', () => {
    const preview = splitNames(['K562_CTCF_rep1', 'HepG2_CTCF_rep2', 'GM12878-SMC3-rep1-2019'], ['_', '-'])
    expect(preview.width).toBe(3)
    expect(preview.misfits).toEqual([2])
    expect(preview.columns.every((column) => column.values[2] === undefined)).toBe(true)
  })

  it('previews the most common number of pieces, and the larger of two as common', () => {
    const most = splitNames(['K562_CTCF', 'HepG2_CTCF', 'GM12878_CTCF', 'K562_CTCF_rep1', 'HepG2_CTCF_rep2'], ['_'])
    expect(most.width).toBe(2)
    expect(most.misfits).toEqual([3, 4])

    const tie = splitNames(['K562_CTCF', 'HepG2_CTCF', 'K562_CTCF_rep1', 'HepG2_CTCF_rep2'], ['_'])
    expect(tie.width).toBe(3)
    expect(tie.misfits).toEqual([0, 1])

    const each = splitNames(['a', 'a_b', 'a_b_c'], ['_'])
    expect(each.width).toBe(3)
    expect(each.misfits).toEqual([0, 1])
  })

  it('keeps an empty piece as a position with no value, so a name with a piece left out still fits', () => {
    const preview = splitNames(['K562_CTCF_rep1', 'K562__rep2', 'HepG2_RAD21_rep1'], ['_'])
    expect(preview.width).toBe(3)
    expect(preview.misfits).toEqual([])
    expect(table(preview)).toEqual([
      ['K562', 'K562', 'HepG2'],
      ['CTCF', undefined, 'RAD21'],
      ['rep1', 'rep2', 'rep1'],
    ])

    expect(table(splitNames(['a__b'], ['_']))).toEqual([['a'], [undefined], ['b']])
    expect(table(splitNames(['_K562_CTCF', 'HepG2_CTCF_'], ['_']))).toEqual([
      [undefined, 'HepG2'],
      ['K562', 'CTCF'],
      ['CTCF', undefined],
    ])
    // Two different separators side by side are two cuts as well, whatever
    // order the switches are given in.
    expect(table(splitNames(['K562-_CTCF'], ['-', '_', '-']))).toEqual([['K562'], [undefined], ['CTCF']])
  })

  it('splits at spaces, trimming the name first and each piece after', () => {
    const preview = splitNames(['  K562 CTCF rep1 ', 'HepG2 CTCF rep2'], [' '])
    expect(preview.width).toBe(3)
    expect(preview.misfits).toEqual([])
    expect(table(preview)).toEqual([
      ['K562', 'HepG2'],
      ['CTCF', 'CTCF'],
      ['rep1', 'rep2'],
    ])
    expect(splitNames(['K562  CTCF'], [' ']).width).toBe(3)
    // A tab or a no-break space looks like a space, and is one.
    expect(table(splitNames(['K562\tCTCF', 'HepG2 CTCF'], [' ']))).toEqual([
      ['K562', 'HepG2'],
      ['CTCF', 'CTCF'],
    ])
    // With the space switched off it stays inside its piece, and around a cut it is trimmed.
    expect(table(splitNames(['K562 cells _ CTCF', 'HepG2 cells_CTCF'], ['_']))).toEqual([
      ['K562 cells', 'HepG2 cells'],
      ['CTCF', 'CTCF'],
    ])
  })

  it('cleans each piece as an attribute value is cleaned', () => {
    const long = 'x'.repeat(ATTRIBUTE_VALUE_MAX + 50)
    expect(table(splitNames([`K562\tcells_${long}`], ['_']))).toEqual([
      ['K562 cells'],
      ['x'.repeat(ATTRIBUTE_VALUE_MAX)],
    ])
  })

  it('makes every name one piece when no separator is switched on', () => {
    const preview = splitNames([' K562_CTCF_rep1 ', 'HepG2-CTCF.rep2'], [])
    expect(preview.width).toBe(1)
    expect(preview.misfits).toEqual([])
    expect(table(preview)).toEqual([['K562_CTCF_rep1', 'HepG2-CTCF.rep2']])
  })

  it('previews nothing for no names', () => {
    expect(splitNames([], ['_'])).toEqual({ width: 0, columns: [], misfits: [] })
    expect(splitNames([], [])).toEqual({ width: 0, columns: [], misfits: [] })
  })
})

describe('the flags a column starts with', () => {
  it('calls a column an identifier when every value differs, over as few as two names', () => {
    expect(starts(splitNames(['K562_CTCF', 'HepG2_CTCF'], ['_']))).toEqual(['identifier', 'constant'])
  })

  it('tells two values apart by case, as attributes do', () => {
    const preview = splitNames(['K562_CTCF', 'k562_CTCF', 'K562_RAD21'], ['_'])
    expect(starts(preview)).toEqual(['ticked', 'ticked'])
  })

  it('decides over the values held, leaving empty pieces and misfits aside', () => {
    const names = ['K562_CTCF_ENCFF001AAA', 'HepG2__ENCFF002BBB', 'GM12878_CTCF_', 'ENCFF003CCC']
    const preview = splitNames(names, ['_'])
    expect(preview.misfits).toEqual([3])
    expect(starts(preview)).toEqual(['identifier', 'constant', 'identifier'])
  })

  it('calls one value, or none, constant and never an identifier', () => {
    expect(starts(splitNames(['K562_CTCF_rep1'], ['_']))).toEqual(['constant', 'constant', 'constant'])
    expect(starts(splitNames(['K562_CTCF_extra', 'HepG2_CTCF_', 'GM12878_CTCF_'], ['_']))).toEqual([
      'identifier',
      'constant',
      'constant',
    ])
    const empty = splitNames(['K562__rep1', 'HepG2__rep2'], ['_'])
    expect(table(empty)[1]).toEqual([undefined, undefined])
    expect(starts(empty)).toEqual(['identifier', 'constant', 'identifier'])
  })
})

describe('the separators a preview starts with', () => {
  it('switches on those in at least half the names', () => {
    // `_` in all four, `-` in two (half), `.` in one (under half).
    expect(separatorsIn(['K562_CTCF-rep1', 'HepG2_CTCF-rep2', 'GM12878_CTCF.bw', 'HAP1_CTCF'])).toEqual(['_', '-'])
    // One cell line's hyphen in three names does not cut it into a misfit.
    expect(separatorsIn(['HAP-1_CTCF', 'K562_CTCF', 'HepG2_CTCF'])).toEqual(['_'])
  })

  it('lists them in the preview’s order, not the order met', () => {
    expect(separatorsIn(['rep1 K562.CTCF-x_y'])).toEqual([...SEPARATORS])
  })

  it('finds no space at either end of a name, and any white space inside one', () => {
    expect(separatorsIn([' K562_CTCF ', 'HepG2_CTCF '])).toEqual(['_'])
    expect(separatorsIn(['K562 CTCF'])).toEqual([' '])
  })

  it('starts file names with the dot, and names with no separator with none', () => {
    expect(separatorsIn(['ENCFF979PWH.bigWig', 'ENCFF529HLC.bigWig'])).toEqual(['.'])
    expect(separatorsIn(['ENCFF979PWH', 'ENCFF529HLC'])).toEqual([])
    expect(separatorsIn([])).toEqual([])
  })
})

describe('the attributes add writes', () => {
  const preview = splitNames(['K562_CTCF_rep1', 'HepG2__rep2', 'ENCFF979PWH'], ['_'])

  it('names each value by its column, and leaves out a column left out', () => {
    expect(splitAttributes(preview, ['biosample', null, 'replicate'])).toEqual([
      { biosample: 'K562', replicate: 'rep1' },
      { biosample: 'HepG2', replicate: 'rep2' },
      undefined,
    ])
    expect(splitAttributes(preview, ['biosample', 'target', null])).toEqual([
      { biosample: 'K562', target: 'CTCF' },
      { biosample: 'HepG2' },
      undefined,
    ])
  })

  it('cleans a column’s name, and leaves out a column named with nothing or not named at all', () => {
    expect(splitAttributes(preview, ['  cell   line ', '   '])).toEqual([
      { 'cell line': 'K562' },
      { 'cell line': 'HepG2' },
      undefined,
    ])
  })

  it('gives nothing to a name whose named columns hold no value there', () => {
    expect(splitAttributes(preview, [null, 'target', null])).toEqual([{ target: 'CTCF' }, undefined, undefined])
    expect(splitAttributes(preview, [null, null, null])).toEqual([undefined, undefined, undefined])
  })

  // One attribute whatever its spelling: the first column holding a value
  // there gives it, so neither column overwrites the other.
  it('writes a name given to two columns once, from the first that holds a value', () => {
    const two = splitNames(['K562_CTCF_x', 'HepG2__CTCF'], ['_'])
    expect(splitAttributes(two, [null, 'target', 'Target'])).toEqual([{ target: 'CTCF' }, { Target: 'CTCF' }])
  })

  it('writes no empty value, even from a preview made by hand', () => {
    const made: SplitPreview = {
      width: 1,
      columns: [{ values: ['', ' K562 ', undefined], identifier: false, constant: false }],
      misfits: [],
    }
    expect(splitAttributes(made, ['biosample'])).toEqual([undefined, { biosample: 'K562' }, undefined])
  })

  it('keeps no more attributes than a track holds', () => {
    const name = Array.from({ length: ATTRIBUTES_MAX + 6 }, (_, at) => `v${at}`).join('_')
    const long = splitNames([name], ['_'])
    const [attributes] = splitAttributes(
      long,
      long.columns.map((_, at) => `a${at}`),
    )
    expect(Object.keys(attributes ?? {})).toHaveLength(ATTRIBUTES_MAX)
    expect(attributes?.a0).toBe('v0')
  })

  it('writes nothing for no names', () => {
    expect(splitAttributes(splitNames([], ['_']), [])).toEqual([])
  })
})
