// @dev-feature predict
/**
 * The queue between a predicted lane and the model that fills it (§34.4).
 *
 * The bug this exists for: the session used to refuse a batch while another was
 * in flight, and the annotations worker, which records a window the moment it
 * posts it, would not post it again for several seconds. Scrolling raises a
 * want per frame, so the refusals were silent and permanent — a lane with
 * blank stretches between filled ones, which is what the reader saw.
 *
 * So the properties here are the ones that bug violated: nothing asked for is
 * lost while something else is being made, what is made is made in the order it
 * was asked for, and the only thing that is ever dropped is the oldest, once
 * there is more waiting than a reader could still be looking at.
 */

import { describe, expect, it } from 'vitest'

import { QUEUE_CAP, WindowQueue, drain } from '../../src/predict/queue'

/** Everything the queue gives back, in the order it gives it. */
function takeAll(queue: WindowQueue): Array<{ contig: string; windows: number[] }> {
  const out: Array<{ contig: string; windows: number[] }> = []
  for (;;) {
    const next = queue.take()
    if (next === null) return out
    out.push(next)
  }
}

describe('the window queue', () => {
  it('keeps everything asked for while something else is being made', () => {
    const queue = new WindowQueue()
    queue.add('I', [1, 2, 3])
    queue.add('I', [4, 5])
    queue.add('II', [7])
    expect(queue.size).toBe(6)
    expect(takeAll(queue)).toEqual([
      { contig: 'I', windows: [1, 2, 3, 4, 5] },
      { contig: 'II', windows: [7] },
    ])
    expect(queue.size).toBe(0)
  })

  it('asks for a window once, however many lanes wanted it', () => {
    const queue = new WindowQueue()
    // Three predicted rows over one view: three wants, the same windows.
    for (let row = 0; row < 3; row++) queue.add('I', [10, 11, 12])
    expect(queue.size).toBe(3)
    expect(takeAll(queue)).toEqual([{ contig: 'I', windows: [10, 11, 12] }])
  })

  it('makes them in the order they were asked for', () => {
    const queue = new WindowQueue()
    queue.add('II', [5])
    queue.add('I', [1])
    // The sequence asked about first is answered first, not the one sorted first.
    expect(takeAll(queue).map((piece) => piece.contig)).toEqual(['II', 'I'])
  })

  it('drops the oldest when more is waiting than a reader could be looking at', () => {
    const queue = new WindowQueue(4)
    queue.add('I', [1, 2, 3, 4])
    queue.add('I', [5, 6])
    expect(queue.size).toBe(4)
    // The two furthest behind a moving view went; the newest are kept.
    expect(takeAll(queue)).toEqual([{ contig: 'I', windows: [3, 4, 5, 6] }])
  })

  it('holds four views’ worth by default, so steady scrolling loses nothing', () => {
    expect(QUEUE_CAP).toBe(192)
    const queue = new WindowQueue()
    for (let at = 0; at < 48 * 4; at++) queue.add('I', [at])
    expect(queue.size).toBe(QUEUE_CAP)
    queue.add('I', [9999])
    expect(queue.size).toBe(QUEUE_CAP)
    expect(takeAll(queue)[0].windows).toContain(9999)
  })

  it('forgets everything when the model that would make it goes', () => {
    const queue = new WindowQueue()
    queue.add('I', [1, 2, 3])
    queue.clear()
    expect(queue.size).toBe(0)
    expect(queue.take()).toBeNull()
  })
})

describe('draining it', () => {
  it('makes what was added while a batch was being made', async () => {
    // The bug, as a sequence: a lane asks, the model starts, the reader
    // scrolls and the lane asks again — and the second ask used to be the one
    // that vanished, because the session was busy and returned.
    const queue = new WindowQueue()
    const made: number[][] = []
    queue.add('I', [1, 2])
    await drain(queue, async (next) => {
      made.push(next.windows)
      // Asked for mid-batch, exactly as a frame during a fill does.
      if (made.length === 1) queue.add('I', [3, 4])
      if (made.length === 2) queue.add('II', [9])
    })
    expect(made).toEqual([[1, 2], [3, 4], [9]])
    expect(queue.size).toBe(0)
  })

  it('redraws after each batch, not only at the end', async () => {
    const queue = new WindowQueue()
    queue.add('I', [1])
    queue.add('II', [2])
    let redrawn = 0
    await drain(queue, async () => {}, { after: () => void redrawn++ })
    // Two batches, two redraws: a lane fills in as the windows land rather
    // than all at once when the queue empties.
    expect(redrawn).toBe(2)
  })

  it('carries on past a window the model could not make', async () => {
    const queue = new WindowQueue()
    queue.add('I', [1])
    queue.add('II', [2])
    const made: string[] = []
    await drain(queue, async (next) => {
      if (next.contig === 'I') throw new Error('no runtime')
      made.push(next.contig)
    })
    // One refusal must not strand every window behind it.
    expect(made).toEqual(['II'])
    expect(queue.size).toBe(0)
  })

  it('stops between batches when the model closes', async () => {
    const queue = new WindowQueue()
    queue.add('I', [1])
    queue.add('II', [2])
    queue.add('III', [3])
    let open = true
    const made: string[] = []
    await drain(
      queue,
      async (next) => {
        made.push(next.contig)
        if (made.length === 2) open = false
      },
      { open: () => open },
    )
    expect(made).toEqual(['I', 'II'])
  })
})
