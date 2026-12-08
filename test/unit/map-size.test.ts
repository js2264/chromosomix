/**
 * How big a square map is drawn, as a fact that outlives the panel.
 *
 * `turn-box.test.ts`'s sibling, and the division of labour is the same: what the
 * reader asked for is one number for the whole session, and how much of it a
 * panel can honour is a fact about one window — so the ask is stored whole and
 * fitted on the way out. That is what lets a size chosen beside a wide map be
 * read as "and as much of that as fits" beside a narrow one, and what makes it
 * survive the navigation that rebuilds the panel.
 *
 * The one number is the difference from the band, and it is the point: a band is
 * *cut* to fill its box, so its width and its depth are two questions. A square
 * block has no shape to choose, so a box of any other shape is paper down two
 * sides of the picture — which is why all four handles set this and why there is
 * only one of it.
 *
 * The `localStorage` read and write are untested on purpose, on the same rule the
 * turn box's file gives: they are `try`/`catch` wrappers around a browser API this
 * suite runs without.
 */

import { describe, expect, it } from 'vitest'

import { bandGrowth, cornerGrowth } from '@/ui/MapBox'
import { MIN_MAP_SIZE, fitMapSize, getMapSize, setMapSize, subscribeMapSize } from '@/ui/mapSize'

const ROOM = { width: 900, height: 600 }

describe('the size a panel draws', () => {
  it('takes all the room there is when nobody has said otherwise', () => {
    // The smaller of the two, because the box is square: a window 900 wide and
    // 600 tall has room for a 600-pixel map and not for a 900-pixel one.
    expect(fitMapSize(null, ROOM)).toBe(600)
    expect(fitMapSize(null, { width: 400, height: 600 })).toBe(400)
  })

  it('honours a size that fits', () => {
    expect(fitMapSize(420, ROOM)).toBe(420)
  })

  it('clamps one that does not, rather than overflowing the column', () => {
    expect(fitMapSize(1200, ROOM)).toBe(600)
    // …and gives it back in full when the room comes back, because what is
    // stored is the ask rather than what was drawn. A window resized smaller and
    // back again therefore returns to the size the reader chose, not to whatever
    // survived the squeeze.
    expect(fitMapSize(1200, { width: 1400, height: 1300 })).toBe(1200)
  })

  it('keeps a picture in the picture, however small the room', () => {
    expect(fitMapSize(10, ROOM)).toBe(MIN_MAP_SIZE)
    // The floor beats the ceiling: a panel with no room for the minimum draws
    // the minimum rather than nothing.
    expect(fitMapSize(null, { width: 20, height: 10 })).toBe(MIN_MAP_SIZE)
  })
})

describe('what the reader asked for', () => {
  it('starts as no answer at all, which is what takes all the room', () => {
    expect(getMapSize()).toBeNull()
  })

  it('remembers a size, and takes null for "put the default back"', () => {
    setMapSize(520)
    expect(getMapSize()).toBe(520)
    setMapSize(null)
    expect(getMapSize()).toBeNull()
  })

  it('refuses a size that is not one', () => {
    setMapSize(Number.NaN)
    expect(getMapSize()).toBeNull()
    setMapSize(-30)
    expect(getMapSize()).toBeNull()
    setMapSize(300.4)
    expect(getMapSize()).toBe(300)
  })

  it('tells every panel, and says nothing when nothing moved', () => {
    const seen: Array<number | null> = []
    const off = subscribeMapSize((size) => seen.push(size))
    setMapSize(420)
    // The same number again is not a resize, and a repaint per pointer move that
    // changed nothing is a repaint per pointer move.
    setMapSize(420)
    setMapSize(300)
    off()
    setMapSize(200)
    expect(seen).toEqual([420, 300])
  })
})

describe('a drag of the lower-right corner', () => {
  // The map hangs from the top of its column and is centred across it, so a
  // side longer by s puts the corner s / 2 further right and s further down.
  const corner = (s: number): [number, number] => [s / 2, s]

  it('follows a hand that moves the way the corner does, exactly', () => {
    for (const s of [40, -60, 125]) {
      const [dx, dy] = corner(s)
      expect(cornerGrowth(dx, dy)).toBeCloseTo(s, 10)
    }
  })

  it('takes the size whose corner lands nearest the pointer, for any other hand', () => {
    // Checked against the definition rather than the formula: no size within a
    // pixel either side puts the corner closer to where the hand went.
    const miss = (s: number, dx: number, dy: number): number => {
      const [cx, cy] = corner(s)
      return (cx - dx) ** 2 + (cy - dy) ** 2
    }
    for (const [dx, dy] of [
      [0, 100],
      [100, 0],
      [-30, 70],
      [55, -20],
    ] as const) {
      const s = cornerGrowth(dx, dy)
      for (const nudge of [-1, -0.1, 0.1, 1]) expect(miss(s, dx, dy)).toBeLessThan(miss(s + nudge, dx, dy))
    }
  })

  it('grows for a hand going down or right, and does nothing across its line', () => {
    expect(cornerGrowth(0, 100)).toBe(80)
    expect(cornerGrowth(100, 0)).toBe(40)
    // Up and to the right, along the corner's own perpendicular, asks for no
    // size at all, and gets none.
    expect(cornerGrowth(20, -10)).toBe(0)
  })
})

describe('a drag of a band’s lower-right corner', () => {
  // A band's box is centred across its column and hangs from the top of it, as
  // a square map does, but it has two numbers rather than one: wider by w puts
  // its right end w / 2 further right, and taller by h puts its foot h lower.
  const corner = (box: { width: number; height: number }, from: { width: number; height: number }): [number, number] => [
    (box.width - from.width) / 2,
    box.height - from.height,
  ]
  const from = { width: 900, height: 225 }

  it('keeps the corner under the hand, wherever the hand goes', () => {
    for (const [dx, dy] of [
      [0, 60],
      [-120, 0],
      [-75, -40],
      [33, 17],
    ] as const) {
      expect(corner(bandGrowth(from, dx, dy), from)).toEqual([dx, dy])
    }
  })

  it('is twice as much wider as the hand moved across, and as much taller as it moved down', () => {
    expect(bandGrowth(from, -100, 50)).toEqual({ width: 700, height: 275 })
    expect(bandGrowth(from, 0, 0)).toEqual(from)
  })
})
