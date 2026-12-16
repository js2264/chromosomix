// @vitest-environment jsdom
/**
 * A correlation heatmap's diagonal, as the painter draws it (§18.13).
 *
 * The painter draws a matrix the chart does not — past its ceiling of cells —
 * and a correlation of a hundred and fifty tracks is one. Its diagonal is each
 * track against itself, which the chart draws grey and leaves out of a fitted
 * scale; the painter is the second renderer of the same output and must say the
 * same thing about it, or the picture would change its meaning at a size.
 */

import { describe, expect, it } from 'vitest'

import { drawMatrix, plotTheme } from '@/ui/analysisPlots'
import { colormapCss, SELF_CELL_COLOUR } from '@/render/colormaps'
import type { MatrixOutput } from '@/analysis/types'

/** A context that records each filled rectangle and the colour it was filled in. */
function recorder(): {
  ctx: CanvasRenderingContext2D
  rects: Array<{ x: number; y: number; w: number; h: number; fill: string }>
} {
  const rects: Array<{ x: number; y: number; w: number; h: number; fill: string }> = []
  const state = { fillStyle: '#000' }
  const noop = (): void => {}
  const ctx = {
    canvas: { width: 0, height: 0 },
    get fillStyle() {
      return state.fillStyle
    },
    set fillStyle(v: string) {
      state.fillStyle = v
    },
    strokeStyle: '#000',
    globalAlpha: 1,
    lineWidth: 1,
    lineJoin: 'miter',
    font: '11px sans-serif',
    textAlign: '',
    textBaseline: '',
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    rect: noop,
    fillRect: (x: number, y: number, w: number, h: number) => rects.push({ x, y, w, h, fill: String(state.fillStyle) }),
    strokeRect: noop,
    clearRect: noop,
    stroke: noop,
    fill: noop,
    fillText: noop,
    strokeText: noop,
    measureText: (text: string) => ({ width: text.length * 5, actualBoundingBoxAscent: 7 }),
    translate: noop,
    rotate: noop,
    setLineDash: noop,
    getLineDash: () => [],
    createLinearGradient: () => ({ addColorStop: noop }),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, rects }
}

const N = 4
const BOX = { width: 420, height: 420 }

/** Four tracks, 1 down the diagonal and between 0.2 and 0.6 elsewhere. */
function correlation(over: Partial<MatrixOutput> = {}): MatrixOutput {
  const values = new Float32Array(N * N)
  for (let row = 0; row < N; row++) {
    for (let col = 0; col < N; col++) values[row * N + col] = row === col ? 1 : 0.2 + 0.4 * (Math.abs(row - col) - 1) / 2
  }
  return {
    kind: 'matrix',
    id: 'trackcorr',
    label: 'Track correlation',
    nrows: N,
    ncols: N,
    values,
    xLabel: '',
    yLabel: '',
    xTicks: [],
    yTicks: [],
    colormap: 'viridis',
    selfDiagonal: true,
    ...over,
  }
}

/** The picture's cells, in reading order: the square fills smaller than the box. */
function cells(output: MatrixOutput): Array<{ x: number; y: number; fill: string }> {
  const made = recorder()
  drawMatrix(made.ctx, output, BOX, plotTheme(document.createElement('div')))
  return made.rects
    .filter((rect) => rect.w === rect.h && rect.w > 10 && rect.w < BOX.width)
    .sort((a, b) => a.y - b.y || a.x - b.x)
}

describe('the painter’s diagonal of a self-comparison', () => {
  it('is grey, and every other cell is on the ramp', () => {
    const drawn = cells(correlation())
    expect(drawn).toHaveLength(N * N)
    drawn.forEach((cell, at) => {
      const diagonal = Math.floor(at / N) === at % N
      if (diagonal) expect(cell.fill, `cell ${at}`).toBe(SELF_CELL_COLOUR)
      else expect(cell.fill, `cell ${at}`).not.toBe(SELF_CELL_COLOUR)
    })
  })

  it('is left out of the fitted scale, so the measured cells span the whole ramp', () => {
    // Fitted to 0.2 … 0.6 rather than 0.2 … 1: the strongest pair takes the
    // top colour, which is a pair, not a track against itself.
    const drawn = cells(correlation())
    const top = colormapCss('viridis', 1)
    const strongest = drawn[N - 1]
    expect(strongest.fill).toBe(top)
  })

  it('is on the ramp like any cell where the output says nothing about it', () => {
    const drawn = cells(correlation({ selfDiagonal: undefined }))
    expect(drawn[0].fill).toBe(colormapCss('viridis', 1))
    expect(drawn.some((cell) => cell.fill === SELF_CELL_COLOUR)).toBe(false)
  })
})
