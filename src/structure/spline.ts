/**
 * The curve a tube follows (§25.3): a quadratic B-spline through a run of
 * beads.
 *
 * Each bead owns one **span**, a quadratic Bézier from the midpoint of its bond
 * with the bead before to the midpoint of its bond with the bead after, pulled
 * towards the bead itself as its control point. Spans meet at the bond
 * midpoints with one tangent, so the tube is smooth all along; and a run's two
 * end beads are their own neighbours, so a run starts and stops exactly at its
 * first and last bead, where a round cap closes it. The curve passes *near* the
 * beads rather than through them — at the middle of its span, a quarter of the
 * way from the bead towards the midpoint of its two neighbours — which is what
 * takes the kink out of a tube at every bead of a crumpled model, and what the
 * Catmull–Rom curve through every bead it replaced could not.
 *
 * Pure: the GPU's tube (`structure/three.ts`) is built from {@link tubeMesh}
 * and the page's (`structure/painter.ts`) from {@link spanOf}, so the two are
 * one curve — and an orthographic projection of a quadratic Bézier is the
 * Bézier of its projected control points, so the page draws each span exactly.
 */

/** A point in the scene. */
export type Point3 = [number, number, number]

/**
 * The three control points of bead `j`'s span in a run: where it starts, the
 * bead itself, and where it ends.
 */
export function spanOf(points: readonly (readonly number[])[], j: number): [Point3, Point3, Point3] {
  const b = points[j]
  const before = j > 0 ? points[j - 1] : b
  const after = j + 1 < points.length ? points[j + 1] : b
  return [
    [(before[0] + b[0]) / 2, (before[1] + b[1]) / 2, (before[2] + b[2]) / 2],
    [b[0], b[1], b[2]],
    [(b[0] + after[0]) / 2, (b[1] + after[1]) / 2, (b[2] + after[2]) / 2],
  ]
}

/** A point on the quadratic Bézier `a, b, c` at `u` in `[0, 1]`. */
export function quadraticAt(a: readonly number[], b: readonly number[], c: readonly number[], u: number): Point3 {
  const v = 1 - u
  return [
    v * v * a[0] + 2 * u * v * b[0] + u * u * c[0],
    v * v * a[1] + 2 * u * v * b[1] + u * u * c[1],
    v * v * a[2] + 2 * u * v * b[2] + u * u * c[2],
  ]
}

/**
 * The direction the curve runs in at `u`, unit — the derivative, or where it
 * vanishes (a run's end, where the span's start is its control point) the
 * chord from start to end, which is the direction the span leaves in.
 * `null` where even that has no length: two beads in one place.
 */
export function quadraticTangent(
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  u: number,
): Point3 | null {
  const v = 1 - u
  const candidates = [
    [2 * v * (b[0] - a[0]) + 2 * u * (c[0] - b[0]), 2 * v * (b[1] - a[1]) + 2 * u * (c[1] - b[1]), 2 * v * (b[2] - a[2]) + 2 * u * (c[2] - b[2])],
    [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
  ]
  for (const t of candidates) {
    const length = Math.hypot(t[0], t[1], t[2])
    if (length > 1e-9) return [t[0] / length, t[1] / length, t[2] / length]
  }
  return null
}

/** A tube round a run, as the buffers a mesh is made of. */
export interface TubeMesh {
  /** Three per vertex. */
  positions: Float32Array
  /** Three per vertex, unit, pointing out of the tube. */
  normals: Float32Array
  /** Three per triangle, wound counter-clockwise seen from outside. */
  indices: Uint32Array
  /** For each ring of vertices, the index in the run of the bead whose span it is on. */
  rings: Int32Array
  /** Vertices per ring. */
  radial: number
}

/**
 * The tube round a run of points: `steps` + 1 rings of `radial` vertices per
 * bead, its span from one end to the other.
 *
 * **A span's rings are its own**, the last of one and the first of the next at
 * the same place: so the colour changes at the bond's midpoint as sharply as
 * the page draws it, rather than blending over the segment either side. The
 * section is carried along by projecting the last ring's frame onto the plane
 * square to the new tangent — a rotation-minimising frame, near enough at four
 * steps a span — so the tube never twists where the curve turns.
 */
export function tubeMesh(points: readonly (readonly number[])[], radius: number, radial = 8, steps = 4): TubeMesh {
  const n = points.length
  const ringsPerSpan = steps + 1
  const ringCount = n * ringsPerSpan
  const positions = new Float32Array(ringCount * radial * 3)
  const normals = new Float32Array(ringCount * radial * 3)
  const indices = new Uint32Array(n * steps * radial * 6)
  const rings = new Int32Array(ringCount)
  const cos = Array.from({ length: radial }, (_, k) => Math.cos((2 * Math.PI * k) / radial))
  const sin = Array.from({ length: radial }, (_, k) => Math.sin((2 * Math.PI * k) / radial))
  let tangent: Point3 = [1, 0, 0]
  let x: Point3 | null = null
  let ring = 0
  let index = 0
  for (let j = 0; j < n; j++) {
    const [a, b, c] = spanOf(points, j)
    for (let k = 0; k <= steps; k++, ring++) {
      const u = k / steps
      tangent = quadraticTangent(a, b, c, u) ?? tangent
      // The frame: the last ring's across-vector, made square to this
      // tangent; a fresh one where there is none, or where it has collapsed.
      let fx = 0
      let fy = 0
      let fz = 0
      if (x !== null) {
        const along = x[0] * tangent[0] + x[1] * tangent[1] + x[2] * tangent[2]
        fx = x[0] - along * tangent[0]
        fy = x[1] - along * tangent[1]
        fz = x[2] - along * tangent[2]
      }
      let length = Math.hypot(fx, fy, fz)
      if (!(length > 1e-6)) {
        const seed = Math.abs(tangent[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]
        const along = seed[0] * tangent[0] + seed[1] * tangent[1] + seed[2] * tangent[2]
        fx = seed[0] - along * tangent[0]
        fy = seed[1] - along * tangent[1]
        fz = seed[2] - along * tangent[2]
        length = Math.hypot(fx, fy, fz)
      }
      x = [fx / length, fy / length, fz / length]
      // y = tangent × x, so (x, y, tangent) is right-handed and a ring runs
      // counter-clockwise about the tangent.
      const y: Point3 = [
        tangent[1] * x[2] - tangent[2] * x[1],
        tangent[2] * x[0] - tangent[0] * x[2],
        tangent[0] * x[1] - tangent[1] * x[0],
      ]
      const centre = quadraticAt(a, b, c, u)
      rings[ring] = j
      for (let s = 0; s < radial; s++) {
        const nx = cos[s] * x[0] + sin[s] * y[0]
        const ny = cos[s] * x[1] + sin[s] * y[1]
        const nz = cos[s] * x[2] + sin[s] * y[2]
        const at = (ring * radial + s) * 3
        normals[at] = nx
        normals[at + 1] = ny
        normals[at + 2] = nz
        positions[at] = centre[0] + radius * nx
        positions[at + 1] = centre[1] + radius * ny
        positions[at + 2] = centre[2] + radius * nz
      }
      if (k === steps) continue
      // The quads between this ring and the next, two triangles each.
      for (let s = 0; s < radial; s++) {
        const p = ring * radial + s
        const q = ring * radial + ((s + 1) % radial)
        const r = (ring + 1) * radial + s
        const t = (ring + 1) * radial + ((s + 1) % radial)
        indices[index++] = p
        indices[index++] = q
        indices[index++] = r
        indices[index++] = r
        indices[index++] = q
        indices[index++] = t
      }
    }
  }
  return { positions, normals, indices, rings, radial }
}
