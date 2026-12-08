// @vitest-environment jsdom
/**
 * A table a file lands on fits the window, its foot included (§5.1, §7.2).
 *
 * The Genomes, Contigs, Chromosomes and Cells tables are as tall as their rows,
 * up to the window's height less what the page spends round them, and that used
 * to be a constant: `15rem` and the tab strip. Right for a view with its heading
 * on one line and nothing over the content, wrong by the height of anything
 * else: the banner offering the last workspace back, or the heading of the
 * Genomes view and the box under it, ran the last rows and the table's border
 * under the window, and the page scrolled to show them. So the page measures it
 * (`ui/furniture.ts`): where the table begins, and what stands under it.
 *
 * jsdom has no layout, so the rectangles the page would measure are said
 * outright, as numbers a browser drew them at: a 900-pixel window, the content
 * area from 133 to 867 with its 16 pixels of padding, the table starting at 295.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { tableFurniture, watchTableFurniture } from '@/ui/furniture'
import { VirtualTable } from '@/ui/VirtualTable'
import { setUpDom, type DomTeardown } from '../support/dom'

let teardown: DomTeardown
let hadHeight: PropertyDescriptor | undefined
let hadObserver: unknown

/** Every observer built, with what it watches, so a test can say the layout changed. */
const observers: FakeObserver[] = []

/** A `ResizeObserver` that reports when the test says the layout changed. */
class FakeObserver {
  readonly watched = new Set<Element>()
  disconnected = false
  constructor(private readonly callback: () => void) {
    observers.push(this)
  }
  observe(node: Element): void {
    this.watched.add(node)
  }
  unobserve(node: Element): void {
    this.watched.delete(node)
  }
  disconnect(): void {
    this.disconnected = true
    this.watched.clear()
  }
  /** The browser has laid out again, and something this watches changed size. */
  fire(): void {
    if (!this.disconnected) this.callback()
  }
}

beforeEach(() => {
  teardown = setUpDom()
  hadHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
  Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => 900 })
  hadObserver = (globalThis as Record<string, unknown>).ResizeObserver
  ;(globalThis as Record<string, unknown>).ResizeObserver = FakeObserver
  observers.splice(0, observers.length)
})

afterEach(() => {
  ;(globalThis as Record<string, unknown>).ResizeObserver = hadObserver
  if (hadHeight === undefined) delete (window as unknown as Record<string, unknown>).innerHeight
  else Object.defineProperty(window, 'innerHeight', hadHeight)
  teardown()
})

/** A rectangle as `getBoundingClientRect` would give it, from its top and bottom. */
function rect(top: number, bottom: number): DOMRect {
  return { top, bottom, height: bottom - top, left: 0, right: 800, width: 800, x: 0, y: top, toJSON: () => ({}) } as DOMRect
}

/** Say where an element was drawn, as a browser's layout would. */
function at(node: Element, top: number, bottom: number): void {
  Object.assign(node, { getBoundingClientRect: () => rect(top, bottom) })
}

interface Page {
  content: HTMLElement
  view: HTMLElement
  /**
   * Lay the page out with `over` pixels over the content area — a banner — and
   * the table starting `top` pixels down the window before it, `under` pixels of
   * the view drawn below it.
   */
  lay(table: HTMLElement, over: number, top?: number, under?: number): void
}

/** The content area, the tab's wrapper that draws no box, and a table view in it. */
function page(): Page {
  const content = document.createElement('main')
  content.className = 'content'
  content.style.paddingBottom = '16px'
  const tab = document.createElement('div')
  tab.className = 'session-content'
  tab.style.display = 'contents'
  const view = document.createElement('section')
  view.className = 'view view-genomes'
  tab.append(view)
  content.append(tab)
  document.body.append(content)
  let height = 0
  Object.defineProperty(content, 'clientHeight', { configurable: true, get: () => height })
  const lay = (table: HTMLElement, over: number, top = 295, under = 0): void => {
    // The status bar's 33 pixels under the content area.
    const bottom = window.innerHeight - 33
    height = bottom - (133 + over)
    at(content, 133 + over, bottom)
    at(view, 149 + over, top + over + 500 + under)
    at(table, top + over, top + over + 500)
  }
  return { content, view, lay }
}

describe('what the page spends round a table', () => {
  it('is where the table begins, and what stands under it', () => {
    const { view, lay } = page()
    const table = document.createElement('div')
    table.className = 'table'
    view.append(table)
    lay(table, 0)
    // 295 above; under it the content's padding (16) and the status bar (33),
    // and a pixel to spare.
    expect(tableFurniture(table)).toBe(295 + 16 + 33 + 1)
  })

  it('counts a banner over the content, which the constant did not', () => {
    const { view, lay } = page()
    const table = document.createElement('div')
    view.append(table)
    lay(table, 0)
    const without = tableFurniture(table) ?? Number.NaN
    lay(table, 47)
    expect(tableFurniture(table)).toBe(without + 47)
  })

  it('counts what the view draws under the table', () => {
    const { view, lay } = page()
    const table = document.createElement('div')
    view.append(table)
    lay(table, 0, 295, 20)
    expect(tableFurniture(table)).toBe(295 + 20 + 16 + 33 + 1)
  })

  it('does not change as the content area is scrolled', () => {
    const { content, view, lay } = page()
    const table = document.createElement('div')
    view.append(table)
    lay(table, 0)
    const still = tableFurniture(table)
    content.scrollTop = 80
    at(view, 149 - 80, 295 - 80 + 500)
    at(table, 295 - 80, 295 - 80 + 500)
    expect(tableFurniture(table)).toBe(still)
  })

  it('is no answer for a table out of the content area, or not laid out', () => {
    const loose = document.createElement('div')
    document.body.append(loose)
    at(loose, 295, 795)
    expect(tableFurniture(loose)).toBeNull()
    const { view, lay } = page()
    const table = document.createElement('div')
    view.append(table)
    lay(table, 0)
    at(table, 0, 0)
    expect(tableFurniture(table)).toBeNull()
  })
})

describe('a table kept fitted to the window', () => {
  it('is measured once it is laid out, and then from the content area and its view too', () => {
    const table = document.createElement('div')
    let changes = 0
    const stop = watchTableFurniture(table, () => (changes += 1))
    const observer = observers[0]
    // Built before it is mounted: only its own box to watch, and nothing to measure.
    expect([...observer.watched]).toEqual([table])
    observer.fire()
    expect(table.style.getPropertyValue('--table-furniture')).toBe('')

    const { content, view, lay } = page()
    view.append(table)
    lay(table, 0)
    observer.fire()
    expect(table.style.getPropertyValue('--table-furniture')).toBe(`${295 + 16 + 33 + 1}px`)
    expect(observer.watched.has(content)).toBe(true)
    expect(observer.watched.has(view)).toBe(true)
    expect(changes).toBe(1)

    // The table resized by what was written: the same number, nothing written.
    observer.fire()
    expect(changes).toBe(1)

    // A banner over the content area, which changes its height.
    lay(table, 47)
    observer.fire()
    expect(table.style.getPropertyValue('--table-furniture')).toBe(`${295 + 47 + 16 + 33 + 1}px`)
    expect(changes).toBe(2)

    // Dismissed.
    lay(table, 0)
    observer.fire()
    expect(table.style.getPropertyValue('--table-furniture')).toBe(`${295 + 16 + 33 + 1}px`)

    stop()
    expect(observer.disconnected).toBe(true)
  })

  it('is what every virtual table does in the content area, until it is put away', () => {
    const table = new VirtualTable({
      columns: [{ key: 'name', label: 'name', kind: 'string', value: (row) => `genome ${row}` }],
      rows: [0, 1, 2],
      onOpen: () => {},
    })
    const { view, lay } = page()
    view.append(table.el)
    lay(table.el, 47)
    const observer = observers.find((one) => one.watched.has(table.el))
    expect(observer).toBeDefined()
    observer?.fire()
    expect(table.el.style.getPropertyValue('--table-furniture')).toBe(`${295 + 47 + 16 + 33 + 1}px`)
    table.destroy()
    expect(observer?.disconnected).toBe(true)
  })
})
