// @vitest-environment jsdom
/**
 * A group's name in the 1D browser is written in a band of its own (§8.8),
 * between the bar it names and the handles' room, and never over the track
 * names in the column after it.
 *
 * It used to be written past the handles' room, which with the names in a
 * column is where the longest of them begins: the rotated word crossed the
 * colour swatch and first letters of whichever name sat level with the middle
 * of the run. Held here at every text scale the app offers, since the word
 * grows with the text and the band has to grow with it.
 */

import { afterEach, describe, expect, it } from 'vitest'

import { drawGroupBars, GRIP_ROOM, GROUP_FONT } from '@/render/lane'
import { GRIP_MARGIN, GROUP_LABEL_AT, stripMargins } from '@/ui/BrowserView'
import { scaleFont, setTextScale, TEXT_SCALE_STEPS } from '@/ui/textScale'

afterEach(() => setTextScale(1))

/** The pixel size in a canvas font string. */
const sizeOf = (font: string): number => Number(/([\d.]+)px/.exec(font)?.[1] ?? NaN)

/** A context that writes down where a word was put and how big it was. */
function recording(): { ctx: CanvasRenderingContext2D; words: Array<{ text: string; x: number; font: string }> } {
  const words: Array<{ text: string; x: number; font: string }> = []
  let x = 0
  const stack: number[] = []
  const noop = (): void => {}
  const ctx = {
    font: '',
    fillStyle: '',
    globalAlpha: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: () => stack.push(x),
    restore: () => {
      x = stack.pop() ?? 0
    },
    translate: (dx: number) => {
      x += dx
    },
    rotate: noop,
    beginPath: noop,
    roundRect: noop,
    rect: noop,
    fill: noop,
    measureText: (text: string) => ({ width: text.length * 5 }),
    fillText(text: string) {
      words.push({ text, x, font: (this as { font: string }).font })
    },
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, words }
}

describe('the strip before the axis', () => {
  it('has no band for groups when nothing shown is in one, so the axis stays where it was', () => {
    expect(stripMargins({ grouped: false, nameColumn: 0 })).toEqual({ band: 0, names: GRIP_MARGIN, gutter: GRIP_MARGIN })
    expect(stripMargins({ grouped: false, nameColumn: 120 }).gutter).toBe(GRIP_MARGIN + 120)
  })

  it('puts the names’ column after the groups’ band and the handles’ room', () => {
    const margins = stripMargins({ grouped: true, nameColumn: 120 })
    expect(margins.band).toBeGreaterThan(0)
    expect(margins.names).toBe(GRIP_MARGIN + margins.band)
    expect(margins.gutter).toBe(margins.names + 120)
  })

  for (const scale of TEXT_SCALE_STEPS) {
    it(`writes a group’s name clear of the track names at a text scale of ${scale}`, () => {
      setTextScale(scale)
      const { ctx, words } = recording()
      drawGroupBars(ctx, [{ group: 'replicates', colour: '#0072b2', from: 20, to: 200 }], {
        horizontal: true,
        along: 0,
        labelAlong: GROUP_LABEL_AT,
        text: true,
        font: scaleFont(GROUP_FONT),
      })
      expect(words.map((word) => word.text)).toEqual(['replicates'])
      const [word] = words
      // Rotated a quarter turn with its top at `x`: the word's height is how
      // far it reaches across, and it has to stop before the handles' room,
      // which stops before the names begin.
      const reaches = word.x + sizeOf(word.font)
      const { names } = stripMargins({ grouped: true, nameColumn: 120 })
      expect(word.x).toBe(GROUP_LABEL_AT)
      expect(reaches).toBeLessThanOrEqual(names - GRIP_ROOM)
    })
  }
})
