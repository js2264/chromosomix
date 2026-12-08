/**
 * What each task re-implements (`src/analysis/references.ts`): the table the
 * Analysis column's `?` reads, held to the tasks that exist, to the validation
 * notebook that says how each came out, and to the tasks that re-implement
 * nothing.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { TASK_REFERENCES, isValidated, referenceOf } from '@/analysis/references'
import { TASKS } from '@/analysis/registry'

const VALIDATION = readFileSync(join(__dirname, '..', '..', 'notebooks', 'validation.qmd'), 'utf8')

/** The notebook's own table of sections: `| 1 | Diamond insulation | … |`. */
const SECTIONS = new Map(
  [...VALIDATION.matchAll(/^\| (\d+) \| ([^|]+) \|/gm)].map(([, number, analysis]) => [Number(number), analysis.trim()]),
)

describe('the references', () => {
  it('are each a task’s', () => {
    const ids = new Set(TASKS.map((task) => task.id))
    for (const id of Object.keys(TASK_REFERENCES)) expect(ids.has(id), id).toBe(true)
  })

  it('cite a DOI, bare, and a method in a sentence', () => {
    for (const [id, reference] of Object.entries(TASK_REFERENCES)) {
      expect(reference.doi, id).toMatch(/^10\.\d{4,9}\/\S+$/)
      expect(reference.method, id).toMatch(/^\S.{10,110}\.$/)
    }
  })

  it('name the section of the validation that found each identical or equivalent', () => {
    expect(SECTIONS.size).toBeGreaterThan(20)
    for (const [id, reference] of Object.entries(TASK_REFERENCES)) {
      if (isValidated(reference)) expect(SECTIONS.has(reference.section ?? -1), `${id} § ${reference.section}`).toBe(true)
      else expect(reference.section, id).toBeUndefined()
    }
    // Two tasks are not one section, so no section stands for two.
    const sections = Object.values(TASK_REFERENCES).flatMap((reference) => reference.section ?? [])
    expect(new Set(sections).size).toBe(sections.length)
  })

  it('are green where the validation says so and untested elsewhere', () => {
    expect(referenceOf('insulation')).toMatchObject({ agreement: 'identical', section: 1 })
    expect(SECTIONS.get(1)).toBe('Diamond insulation')
    expect(referenceOf('compartments')?.agreement).toBe('equivalent')
    expect(referenceOf('reconstruct3d')?.agreement).toBe('equivalent')
    for (const id of ['scalogram', 'hicscore', 'cellqc']) expect(referenceOf(id)?.agreement, id).toBe('untested')
    // The digest and what Pairs QC counts from it are two sections, one a task.
    expect(referenceOf('restriction')).toMatchObject({ agreement: 'identical', section: 26 })
    expect(SECTIONS.get(26)).toBe('Restriction sites')
    expect(referenceOf('pairsqc')).toMatchObject({ agreement: 'identical', section: 27 })
    expect(SECTIONS.get(27)).toBe('Pairs QC')
  })

  it('leave out the tasks that re-implement nothing', () => {
    // Biology read off the map, or an implementation of the app's own: no `?`.
    for (const id of ['interarm', 'oriter', 'structuremap', 'spatialtracks', 'dotplot', 'magqc', 'magnetwork', 'magpurity', 'magsplit']) {
      expect(TASKS.some((task) => task.id === id), id).toBe(true)
      expect(referenceOf(id), id).toBeNull()
    }
  })
})

/**
 * The tool each row's line names in brackets at its end, as Peak calling's
 * names yapc: what a reader knows the method by, read without the `?`.
 */
const NAMED: Readonly<Record<string, readonly string[]>> = {
  pairsqc: ['(pairtools)'],
  insulation: ['(cooltools)'],
  di: ['(domaincaller)'],
  arrowhead: ['(Arrowhead, Juicer Tools)'],
  loops: ['(HiCCUPS, cooltools dots)'],
  chromosight: ['(Chromosight)'],
  hicrep: ['(HiCRep)'],
  reconstruct3d: ['(ShRec3D or pastis-NB)'],
  motif: ['(seqkit)'],
  peaks: ['(yapc)'],
  metaplot: ['(deepTools)'],
  trackcorr: ['(deepTools)'],
  frip: ['(ENCODE’s FRiP)'],
  overlap: ['(bedtools)'],
}

/**
 * A task with a reference whose line names none, and leaves it to the `?`: a
 * paper's method, with no package to name, and the counts, sums and tests
 * that are the same whatever package one checks them with.
 */
const UNNAMED = [
  'cellqc',
  'mapreport',
  'scalogram',
  'hicscore',
  'coverage',
  'cistrans',
  'expected',
  'fourc',
  'compartments',
  'apa',
  'restriction',
  'composition',
  'groupsignal',
]

describe('the row’s line', () => {
  it('ends with the tool a named task follows, in brackets', () => {
    for (const [id, names] of Object.entries(NAMED)) {
      const task = TASKS.find((candidate) => candidate.id === id)
      expect(task, id).toBeDefined()
      expect(referenceOf(id), id).not.toBeNull()
      for (const name of names) expect(task?.blurb, id).toContain(name)
      expect(task?.blurb, id).toMatch(/\)\.$/)
    }
  })

  it('names nothing for every other task, with a reference or without', () => {
    for (const task of TASKS) {
      if (task.id in NAMED) continue
      expect(task.blurb, task.id).not.toMatch(/\([^)]*\)\.$/)
    }
  })

  it('sorts every task with a reference into one of the two', () => {
    const sorted = [...Object.keys(NAMED), ...UNNAMED]
    expect(new Set(sorted).size).toBe(sorted.length)
    expect(new Set(sorted)).toEqual(new Set(Object.keys(TASK_REFERENCES)))
  })
})
