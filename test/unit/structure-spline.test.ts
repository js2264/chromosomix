/**
 * The curve a tube follows (`structure/spline.ts`): a quadratic B-spline,
 * which the GPU's tube is built round and the page draws span by span (§25.3,
 * §25.7). Held to the definition — spans that meet at the bond
 * midpoints with one tangent, and a run that starts and stops at its end
 * beads — and the mesh to the geometry a tube has to have.
 */

import { describe, expect, it } from 'vitest'

import { quadraticAt, quadraticTangent, spanOf, tubeMesh, type Point3 } from '@/structure/spline'

/** A crumpled run, as a real model's beads are. */
const RUN: Point3[] = [
  [0, 0, 0],
  [1, 0.2, 0],
  [1.6, 1, 0.3],
  [1.1, 1.8, 0.9],
  [0.2, 1.9, 1.2],
  [-0.4, 1.1, 1.8],
]

function close(a: readonly number[], b: readonly number[], digits = 12): void {
  for (let k = 0; k < a.length; k++) expect(a[k]).toBeCloseTo(b[k], digits)
}

describe('the spline', () => {
  it('gives each bead a span from the midpoint of its bond before to the midpoint of its bond after', () => {
    const [start, control, end] = spanOf(RUN, 2)
    close(start, [(1 + 1.6) / 2, (0.2 + 1) / 2, (0 + 0.3) / 2])
    close(control, RUN[2])
    close(end, [(1.6 + 1.1) / 2, (1 + 1.8) / 2, (0.3 + 0.9) / 2])
  })

  it('starts and stops a run at its end beads', () => {
    close(quadraticAt(...spanOf(RUN, 0), 0), RUN[0])
    close(quadraticAt(...spanOf(RUN, RUN.length - 1), 1), RUN[RUN.length - 1])
  })

  it('is smooth where two spans meet: one point and one tangent', () => {
    for (let j = 0; j + 1 < RUN.length; j++) {
      const one = spanOf(RUN, j)
      const next = spanOf(RUN, j + 1)
      close(quadraticAt(...one, 1), quadraticAt(...next, 0))
      close(quadraticTangent(...one, 1) as number[], quadraticTangent(...next, 0) as number[])
    }
  })

  it('passes a quarter of the way from each bead to the midpoint of its two neighbours, not through it', () => {
    for (let j = 1; j + 1 < RUN.length; j++) {
      const middle = quadraticAt(...spanOf(RUN, j), 0.5)
      const between = [0, 1, 2].map((k) => (RUN[j - 1][k] + RUN[j + 1][k]) / 2)
      close(middle, [0, 1, 2].map((k) => 0.75 * RUN[j][k] + 0.25 * between[k]))
    }
  })

  it('leaves a run’s end along its chord, where the bead is its own control point, and has no direction in one place', () => {
    const [a, b, c] = spanOf(RUN, 0)
    const chord = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const length = Math.hypot(chord[0], chord[1], chord[2])
    close(quadraticTangent(a, b, c, 0) as number[], chord.map((v) => v / length))
    expect(quadraticTangent([1, 1, 1], [1, 1, 1], [1, 1, 1], 0.5)).toBeNull()
  })
})

describe('the tube round it', () => {
  const radius = 0.15
  const steps = 4
  const radial = 8
  const mesh = tubeMesh(RUN, radius, radial, steps)
  const ring = (r: number, s: number): Point3 => {
    const at = (r * radial + s) * 3
    return [mesh.positions[at], mesh.positions[at + 1], mesh.positions[at + 2]]
  }
  const normal = (r: number, s: number): Point3 => {
    const at = (r * radial + s) * 3
    return [mesh.normals[at], mesh.normals[at + 1], mesh.normals[at + 2]]
  }

  it('has steps + 1 rings of `radial` vertices for every bead, each ring on its bead’s span', () => {
    expect(mesh.radial).toBe(radial)
    expect(mesh.rings).toHaveLength(RUN.length * (steps + 1))
    expect(mesh.positions).toHaveLength(RUN.length * (steps + 1) * radial * 3)
    expect([...mesh.rings]).toEqual(RUN.flatMap((_, j) => Array.from({ length: steps + 1 }, () => j)))
    expect(mesh.indices).toHaveLength(RUN.length * steps * radial * 6)
  })

  it('puts every vertex a radius from the curve, its normal square to the curve and pointing out', () => {
    for (let j = 0; j < RUN.length; j++) {
      const span = spanOf(RUN, j)
      for (let k = 0; k <= steps; k++) {
        const r = j * (steps + 1) + k
        const centre = quadraticAt(...span, k / steps)
        const tangent = quadraticTangent(...span, k / steps) as Point3
        for (let s = 0; s < radial; s++) {
          const p = ring(r, s)
          const n = normal(r, s)
          expect(Math.hypot(n[0], n[1], n[2])).toBeCloseTo(1, 6)
          expect(n[0] * tangent[0] + n[1] * tangent[1] + n[2] * tangent[2]).toBeCloseTo(0, 5)
          close(p, [centre[0] + radius * n[0], centre[1] + radius * n[1], centre[2] + radius * n[2]], 5)
        }
      }
    }
  })

  it('gives each span rings of its own, the last of one where the first of the next is, so a colour changes at the midpoint', () => {
    for (let j = 0; j + 1 < RUN.length; j++) {
      const last = j * (steps + 1) + steps
      const first = (j + 1) * (steps + 1)
      for (let s = 0; s < radial; s++) close(ring(last, s), ring(first, s), 5)
    }
  })

  it('winds every triangle counter-clockwise seen from outside, so it is the tube’s outside that is drawn', () => {
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const [i, j, k] = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]]
      const p = [...mesh.positions.subarray(i * 3, i * 3 + 3)]
      const q = [...mesh.positions.subarray(j * 3, j * 3 + 3)]
      const r = [...mesh.positions.subarray(k * 3, k * 3 + 3)]
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]
      const v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]]
      const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      const n = [...mesh.normals.subarray(i * 3, i * 3 + 3)]
      // A degenerate triangle at a run's straight first or last step has no
      // face to wind; every other one faces the way its vertices do.
      if (Math.hypot(face[0], face[1], face[2]) < 1e-9) continue
      expect(face[0] * n[0] + face[1] * n[1] + face[2] * n[2]).toBeGreaterThan(0)
    }
  })

  it('does not twist: the section turns with the curve, not about it', () => {
    // Neighbouring rings of one span keep their vertices in step: vertex s of
    // one ring is nearer vertex s of the next than any other.
    for (let r = 0; r + 1 < mesh.rings.length; r++) {
      if (mesh.rings[r] !== mesh.rings[r + 1]) continue
      for (let s = 0; s < radial; s++) {
        const here = normal(r, s)
        let best = -1
        let nearest = Infinity
        for (let o = 0; o < radial; o++) {
          const there = normal(r + 1, o)
          const gap = Math.hypot(here[0] - there[0], here[1] - there[1], here[2] - there[2])
          if (gap < nearest) {
            nearest = gap
            best = o
          }
        }
        expect(best).toBe(s)
      }
    }
  })
})
