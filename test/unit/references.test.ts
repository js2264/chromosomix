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
 * The package each row's line names in brackets at its end, as Peak calling's
 * names yapc: what a reader compares the result with, read without the `?`.
 */
const NAMED: Readonly<Record<string, readonly string[]>> = {
  coverage: ['cooltools'],
  cistrans: ['cooltools'],
  expected: ['cooltools'],
  fourc: ['cooltools'],
  insulation: ['cooltools'],
  compartments: ['cooltools'],
  loops: ['HiCCUPS', 'cooltools dots'],
  di: ['domaincaller'],
  arrowhead: ['Arrowhead'],
  chromosight: ['Chromosight'],
  hicrep: ['HiCRep'],
  apa: ['coolpup.py'],
  pairsqc: ['pairtools'],
  reconstruct3d: ['ShRec3D', 'pastis-NB'],
  motif: ['seqkit'],
  restriction: ['bioframe'],
  peaks: ['yapc'],
  composition: ['bioframe', 'Biopython'],
  metaplot: ['deepTools'],
  trackcorr: ['deepTools'],
  frip: ['FRiP'],
  groupsignal: ['SciPy'],
  overlap: ['bedtools'],
}

/** A paper's method, with no package to name: the `?` cites it, and the line does not. */
const PAPERS = ['cellqc', 'mapreport', 'scalogram', 'hicscore']

describe('the row’s line', () => {
  it('names the package a task with a reference follows', () => {
    for (const task of TASKS) {
      if (referenceOf(task.id) === null || PAPERS.includes(task.id)) continue
      const names = NAMED[task.id]
      expect(names, task.id).toBeDefined()
      for (const name of names ?? []) expect(task.blurb, task.id).toContain(name)
    }
    expect(Object.keys(NAMED).length + PAPERS.length).toBe(Object.keys(TASK_REFERENCES).length)
  })

  it('names nothing for a paper’s method, nor for a task that follows none', () => {
    for (const task of TASKS) {
      if (referenceOf(task.id) !== null && !PAPERS.includes(task.id)) continue
      expect(task.blurb, task.id).not.toMatch(/\([^)]*\)\.$/)
    }
  })
})
