/**
 * A square map's height budget, as the stylesheet writes it and as a map grown
 * into its tracks works it forward (§7.2, `ui/MapBox.ts`).
 *
 * The map asks how much room a track given up would buy it, which is the
 * budget before it is clamped: `--map-room`, read back through
 * `getComputedStyle`. A custom property reads back as the tokens it was written
 * as — a `calc()` — unless it is registered with a syntax, so it is registered
 * as a length; and the clamp's two ends are numbers the map has a copy of.
 *
 * A text test, as `embed-room-css.test.ts` is: jsdom has no cascade, and what
 * is pinned is a fact about the bytes.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { MAP_BUDGET_REM } from '@/ui/MapBox'

const css = readFileSync(fileURLToPath(new URL('../../src/ui/styles.css', import.meta.url)), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)
const app = readFileSync(fileURLToPath(new URL('../../src/app/App.ts', import.meta.url)), 'utf8')

/** The body of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{`))
  expect(at, `a rule for ${selector}`).toBeGreaterThanOrEqual(0)
  const body = css.slice(css.indexOf('{', at) + 1)
  return body.slice(0, body.indexOf('}')).replace(/\s+/g, ' ')
}

describe('a square map’s height budget', () => {
  it('is worked out from a room registered as a length, so that it reads back as pixels', () => {
    const registered = rule('@property --map-room')
    expect(registered).toMatch(/syntax: '<length>';/)
    expect(registered).toMatch(/inherits: true;/)
    expect(registered).toMatch(/initial-value: 0px;/)
  })

  it('is the window less its furniture and the stacks above and under the map', () => {
    const grid = rule('.panel-grid')
    const room = /--map-room: (calc\(.*?\));/.exec(grid)?.[1] ?? ''
    expect(room).toContain('100vh')
    expect(room).toContain('var(--lane-top, 0px)')
    expect(room).toContain('var(--lane-bottom, 0px)')
    expect(room).toContain('var(--deck-edge, 0px)')
  })

  it('is measured again whenever the content area’s height moves, which no view’s own observer sees', () => {
    // A banner coming over the content, or going: the map is sized against the
    // window's height, and nothing about its own boxes changes until it is told.
    expect(app).toMatch(
      /new ResizeObserver\([\s\S]{0,300}this\.current\?\.relayout\(\)[\s\S]{0,40}\.observe\(this\.content\)/,
    )
  })

  it('takes the furniture the page measured, and the constant only until it has', () => {
    // A banner over the content, a deck's bar and its cells' headings, a heading
    // on two lines: none of them is in a constant, and each ran the `+` edge
    // under the map below the fold (§7.2, `ui/mapFurniture.ts`).
    const room = /--map-room: (calc\(.*?\));/.exec(rule('.panel-grid'))?.[1] ?? ''
    expect(room).toMatch(/^calc\( 100vh - var\( --map-furniture, calc\(14rem \+ var\(--tabstrip-h\)/)
  })

  it('clamps that room between the floor and the ceiling the map works it forward with', () => {
    expect(rule('.panel-grid')).toContain(
      `--map-budget: clamp(${MAP_BUDGET_REM.floor}rem, var(--map-room), ${MAP_BUDGET_REM.ceiling}rem);`,
    )
  })
})
