/**
 * A frame's share of the window (SPECS §21.3): every picture sized against the
 * window's height counts out the window's furniture — the header, the tab
 * strip, the breadcrumb row and the status bar — and an embed has one bar in
 * place of the four. With the window's budget, a map in an 850-pixel frame
 * stopped 120 pixels short of the frame's foot, over a band of empty page.
 *
 * A text test, as `embed-bar-css.test.ts` is, because jsdom has no layout: what
 * is pinned is that no budget forgets the frame, and that the frame's values
 * are the ones it measures.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../../src/ui/styles.css', import.meta.url)), 'utf8')
const app = readFileSync(fileURLToPath(new URL('../../src/app/App.ts', import.meta.url)), 'utf8')

/** Every declaration, comments removed and whitespace collapsed. */
const declarations = css
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split(/[;{}]/)
  .map((part) => part.replace(/\s+/g, ' ').trim())
  .filter((part) => part.includes(':'))

/** The body of the first rule whose selector is exactly `selector`, outside any `@media`. */
function rule(selector: string): string {
  const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{`))
  expect(at, `a rule for ${selector}`).toBeGreaterThanOrEqual(0)
  const body = css.slice(css.indexOf('{', at) + 1)
  return body.slice(0, body.indexOf('}'))
}

describe('a frame’s share of the window', () => {
  it('is given back by every budget that counts the window’s furniture', () => {
    const budgets = declarations.filter((part) => part.includes('100vh') && part.includes('var(--tabstrip-h)'))
    expect(budgets.length).toBeGreaterThanOrEqual(5)
    for (const budget of budgets) {
      // A budget that takes off what the page measured round its picture, the
      // frame's bar among it (§7.2, `ui/furniture.ts`), falls back on the
      // constant only until it has: the constant there is the furniture itself,
      // so the frame's room is taken *out* of it.
      const measured = /var\( ?--(map|table)-furniture, calc\([\d.]+rem \+ var\(--tabstrip-h\) - var\(--embed-room\)/
      if (/--(map|table)-furniture/.test(budget)) expect(budget, budget).toMatch(measured)
      else expect(budget, budget).toContain('+ var(--embed-room)')
    }
  })

  it('is measured round the map, the map drawn round and the tables, which the constants ran under a banner', () => {
    // The square's, the circle's and the two lines' (§7.6), and every table's,
    // in a wide window and a narrow one.
    const measured = declarations.filter((part) => part.includes('100vh') && /--(map|table)-furniture/.test(part))
    expect(measured.some((part) => part.startsWith('--map-room:'))).toBe(true)
    expect(measured.some((part) => part.startsWith('--circle-budget:'))).toBe(true)
    expect(measured.filter((part) => part.startsWith('max-height:') && part.includes('--table-furniture'))).toHaveLength(2)
  })

  it('is nothing in a window', () => {
    expect(rule(':root')).toMatch(/--embed-room: 0rem;/)
  })

  it('is the header, the breadcrumb row and the status bar, less the embed’s bar, in a frame with no tab strip', () => {
    const frame = rule('.is-embed')
    expect(frame).toMatch(/--tabstrip-h: 0rem;/)
    const room = /--embed-room: calc\(([\d.]+)rem - var\(--embed-bar-h, ([\d.]+)rem\)\);/.exec(frame)
    expect(room, 'the room is the furniture less the measured bar').not.toBeNull()
    // 53 + 36 + 34 pixels of furniture, measured: a little over seven and a half rem…
    expect(Number(room?.[1])).toBeGreaterThan(7.5)
    expect(Number(room?.[1])).toBeLessThan(7.8)
    // …and, until the bar is measured, the one line it is in a wide frame.
    expect(Number(room?.[2])).toBe(2.4)
  })

  it('is asked for by the embed’s own root, with its bar’s height as the bar draws it', () => {
    expect(app).toContain("root.classList.toggle('is-embed', this.embed)")
    expect(app).toMatch(/new ResizeObserver\([\s\S]{0,200}--embed-bar-h[\s\S]{0,200}\.observe\(bar\)/)
  })
})
