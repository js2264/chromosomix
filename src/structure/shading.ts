/**
 * The light a model is drawn in, as arithmetic (§25.3, §25.7).
 *
 * Pure: no DOM and no three.js, so the vector painter (`structure/painter.ts`)
 * and the GPU's adapter (`structure/three.ts`) take their numbers from one
 * place, and a test can hold either to them. The GPU's half is GLSL written
 * from the same constants ({@link SHADE_GLSL}, {@link FADE_GLSL}); the page's
 * half is the same formulae in TypeScript ({@link lightAt}, {@link fadeAt}).
 *
 * ## The look
 *
 * A key light that rides with the eye, its Lambert term wrapped round the
 * terminator and squared, so a tube darkens towards its far edge with a low
 * floor rather than a high ambient; a tight white highlight along each tube; a
 * rim that lightens every silhouette, so two strands crossing read as two; a
 * cool back light on the side turned away; and a depth cue that sinks the far
 * side of the model into the backdrop. The backdrop is the theme's
 * (`--structure-backdrop-*`, §25.3), grey on the light theme and near-black on
 * the dark: a radial gradient, brightest a little left of the middle and above
 * it, darkening to the farthest corner.
 *
 * ## Colour spaces
 *
 * A colour the reader sees named — a key's swatch, a CSS colour — is **sRGB**:
 * its bytes are already encoded for the screen. Light adds up in **linear**
 * units, and three.js works in them: a colour handed to it as three numbers is
 * read as linear, and its renderer encodes every pixel to sRGB on the way out.
 * So a CSS colour goes to the GPU through {@link srgbToLinear}, and a colour the
 * page is written in comes back through {@link linearToSrgb} — the same two
 * curves three.js's own `ColorManagement` applies, which is what makes the
 * PNG, the PDF and the key one colour. Everything below that adds light works
 * in linear units, as the shader does.
 */

/** Red, green and blue, each `0..1`. */
export type Rgb = [number, number, number]

/** A direction in the camera's frame: x to the right, y up, z towards the reader. */
export type Vec3 = [number, number, number]

/**
 * One sRGB channel, `0..1`, as linear light — the IEC 61966-2-1 curve three.js
 * decodes a CSS colour with (`SRGBToLinear` in its `ColorManagement`).
 */
export function srgbToLinear(channel: number): number {
  return channel < 0.04045 ? channel * 0.0773993808 : Math.pow(channel * 0.9478672986 + 0.0521327014, 2.4)
}

/** One linear channel, `0..1`, encoded as sRGB — the inverse, the curve the renderer writes pixels with. */
export function linearToSrgb(channel: number): number {
  return channel < 0.0031308 ? channel * 12.92 : 1.055 * Math.pow(channel, 0.41666) - 0.055
}

/** A colour's three channels through {@link srgbToLinear}. */
export function linearOf(rgb: Readonly<Rgb>): Rgb {
  return [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])]
}

/** A colour's three channels through {@link linearToSrgb}. */
export function srgbOf(rgb: Readonly<Rgb>): Rgb {
  return [linearToSrgb(rgb[0]), linearToSrgb(rgb[1]), linearToSrgb(rgb[2])]
}

function unit(v: readonly number[]): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / length, v[1] / length, v[2] / length]
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

// ---------------------------------------------------------------------------
// The light
// ---------------------------------------------------------------------------

/** The key light, up and to the left in front of the reader, riding with the eye. */
export const KEY: Vec3 = unit([-0.46, 0.77, 0.55])

/** The back light, up and to the right behind the model: it tints the side turned away. */
export const BACK: Vec3 = unit([0.6, 0.7, -0.35])

/** Where the eye is, for every point of an orthographic picture (§25.3): straight out of the page. */
export const VIEW: Vec3 = [0, 0, 1]

/** Halfway between the key and the eye: where the highlight sits on a sphere seen from the front. */
export const HIGHLIGHT: Vec3 = unit([KEY[0] + VIEW[0], KEY[1] + VIEW[1], KEY[2] + VIEW[2]])

/** The key's Lambert term, wrapped: `WRAP + SLOPE · n·key`, so the terminator is a gradient and not an edge. */
const WRAP = 0.42
const SLOPE = 0.58
/** What the surface's own colour is multiplied by: a low floor, and the wrapped term squared over it. */
const FLOOR = 0.22
const DIFFUSE = 1.12
/** The highlight: its weight, its tightness and its colour, a white with a little blue in it. */
const SHEEN = 0.46
const SHININESS = 30
const SHEEN_COLOUR: Rgb = [0.95, 0.98, 1]
/** The rim: how much the silhouette is lit, and how close to the edge it stays. */
const RIM = 0.13
const RIM_POWER = 2.5
/** The back light: its colour, and how tightly it hugs the side turned to it. */
const BACK_COLOUR: Rgb = [0.22, 0.34, 0.55]
const BACK_POWER = 3

/**
 * The light on a surface facing `normal`: a colour of it is
 * `tint · diffuse + added`, so the light of one surface lights every colour
 * and a painter can work it out once per shape rather than once per bead.
 */
export interface Light {
  diffuse: number
  added: Rgb
}

/** The light a surface facing `normal` (unit, camera frame) receives, seen from `view`. */
export function lightAt(normal: Readonly<Vec3>, view: Readonly<Vec3> = VIEW): Light {
  const wrapped = Math.max(0, WRAP + SLOPE * dot(KEY, normal))
  const rim = Math.pow(1 - Math.max(0, dot(view, normal)), RIM_POWER)
  const half = view === VIEW ? HIGHLIGHT : unit([KEY[0] + view[0], KEY[1] + view[1], KEY[2] + view[2]])
  const sheen = Math.pow(Math.max(0, dot(normal, half)), SHININESS)
  const back = Math.pow(Math.max(0, dot(normal, BACK)), BACK_POWER)
  const white = SHEEN * sheen + RIM * rim
  return {
    diffuse: FLOOR + DIFFUSE * wrapped * wrapped,
    added: [
      SHEEN_COLOUR[0] * white + BACK_COLOUR[0] * back,
      SHEEN_COLOUR[1] * white + BACK_COLOUR[1] * back,
      SHEEN_COLOUR[2] * white + BACK_COLOUR[2] * back,
    ],
  }
}

/** A colour (linear) under a light. */
export function lit(tint: Readonly<Rgb>, light: Light): Rgb {
  return [
    tint[0] * light.diffuse + light.added[0],
    tint[1] * light.diffuse + light.added[1],
    tint[2] * light.diffuse + light.added[2],
  ]
}

/** The mean of several lights, each weighted. */
export function meanLight(lights: ReadonlyArray<{ light: Light; weight: number }>): Light {
  let total = 0
  let diffuse = 0
  const added: Rgb = [0, 0, 0]
  for (const { light, weight } of lights) {
    total += weight
    diffuse += light.diffuse * weight
    for (let c = 0; c < 3; c++) added[c] += light.added[c] * weight
  }
  if (!(total > 0)) return { diffuse: FLOOR, added: [0, 0, 0] }
  return { diffuse: diffuse / total, added: [added[0] / total, added[1] / total, added[2] / total] }
}

/** A number as GLSL wants a float written: always with a point. */
function glsl(value: number): string {
  const text = Number(value.toPrecision(9)).toString()
  return /[.e]/.test(text) ? text : `${text}.0`
}

function glslVec3(v: readonly number[]): string {
  return `vec3(${glsl(v[0])}, ${glsl(v[1])}, ${glsl(v[2])})`
}

/**
 * {@link lightAt} as GLSL: `structureShade(tint, n, v)`, every argument in
 * view space and the tint linear, returning linear light.
 */
export const SHADE_GLSL = /* glsl */ `
vec3 structureShade(vec3 tint, vec3 n, vec3 v) {
  vec3 key = ${glslVec3(KEY)};
  float wrapped = max(0.0, ${glsl(WRAP)} + ${glsl(SLOPE)} * dot(key, n));
  float rim = pow(1.0 - max(0.0, dot(v, n)), ${glsl(RIM_POWER)});
  float sheen = pow(max(0.0, dot(n, normalize(key + v))), ${glsl(SHININESS)});
  float back = pow(max(0.0, dot(n, ${glslVec3(BACK)})), ${glsl(BACK_POWER)});
  return tint * (${glsl(FLOOR)} + ${glsl(DIFFUSE)} * wrapped * wrapped)
    + ${glslVec3(SHEEN_COLOUR)} * (${glsl(SHEEN)} * sheen + ${glsl(RIM)} * rim)
    + ${glslVec3(BACK_COLOUR)} * back;
}
`

// ---------------------------------------------------------------------------
// The fade
// ---------------------------------------------------------------------------

/**
 * Where the fade begins and where it is whole, in half-slabs from the centre
 * of rotation along the line of sight: a little in front of it, and past the
 * slab's far face — −0.72 and 1.2 of the slab's half-depth.
 */
export const FADE_FROM = -0.72
export const FADE_TO = 1.2

/**
 * How far into the backdrop the far side sinks, per unit of the *fog*
 * slider: 72 % at the slider's default of 0.6, and the whole way at the slab's
 * far face at 1.
 */
export const FADE_PER_FOG = 1.2

/** How much of the fade a style asks for: nothing with the fog off. */
export function fadeAmount(fogOn: boolean, fog: number): number {
  return fogOn && fog > 0 ? FADE_PER_FOG * fog : 0
}

/**
 * How far into the backdrop a point at `depth` is drawn, from 0 to 1: a
 * smoothstep from {@link FADE_FROM} to {@link FADE_TO} half-slabs about the
 * centre of rotation (`centre`, its depth), times the amount, and never past
 * the backdrop itself.
 */
export function fadeAt(depth: number, centre: number, half: number, amount: number): number {
  if (!(amount > 0)) return 0
  const t = Math.max(0, Math.min(1, ((depth - centre) / Math.max(1e-9, half) - FADE_FROM) / (FADE_TO - FADE_FROM)))
  return Math.min(1, amount * t * t * (3 - 2 * t))
}

/**
 * {@link fadeAt} as GLSL: `structureFade(colour, depth)`, mixing a linear
 * colour towards the backdrop's fade colour by the uniforms the adapter sets
 * once a frame.
 */
export const FADE_GLSL = /* glsl */ `
uniform float fadeCentre;
uniform float fadeHalf;
uniform float fadeAmount;
uniform vec3 fadeColour;
vec3 structureFade(vec3 colour, float depth) {
  float along = (depth - fadeCentre) / max(fadeHalf, 1e-9);
  float f = min(1.0, fadeAmount * smoothstep(${glsl(FADE_FROM)}, ${glsl(FADE_TO)}, along));
  return mix(colour, fadeColour, f);
}
`

// ---------------------------------------------------------------------------
// The backdrop
// ---------------------------------------------------------------------------

/** What a model is drawn on: a radial gradient of three CSS colours, and the colour its far side fades into. */
export interface Backdrop {
  /** Inside out: at the brightest point, at {@link BACKDROP_OFFSETS}' middle, and at the farthest corner. */
  stops: readonly [string, string, string]
  fade: string
}

/** Where the backdrop is brightest, as shares of the box's width and height: 46 % across and 43 % down. */
export const BACKDROP_AT = [0.46, 0.43] as const

/** Where the three stops are, from the brightest point to the farthest corner: 0 %, 56 % and 100 %. */
export const BACKDROP_OFFSETS = [0, 0.56, 1] as const

/**
 * The light theme's backdrop, which every export of a model is drawn on and a
 * figure with no page to read the theme from too: a grey only dark enough to
 * hold the palette's yellow and sky blue, lighter at its middle than at its
 * corners. Its fade is a little darker than its corners, so the far side of a
 * model reads as further away rather than as a haze over it.
 */
export const LIGHT_BACKDROP: Backdrop = {
  stops: ['#eef0f2', '#dcdfe3', '#c5cad0'],
  fade: '#bec3ca',
}

/**
 * A ground of one colour, which the model fades into too: what it is drawn on
 * with its backdrop off (§25.3) — the page's own colour, white on the light
 * theme and so in every export, as the cell was before it had a backdrop.
 */
export function plainBackdrop(colour: string): Backdrop {
  return { stops: [colour, colour, colour], fade: colour }
}

/** The circle the backdrop's gradient sweeps, in a box: its centre and the radius to the farthest corner. */
export function backdropCircle(box: { width: number; height: number }): { x: number; y: number; radius: number } {
  const x = box.width * BACKDROP_AT[0]
  const y = box.height * BACKDROP_AT[1]
  return { x, y, radius: Math.max(1e-6, Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y))) }
}

/**
 * Paint the backdrop over a box: the gradient from its brightest point out to
 * the farthest corner, or its middle stop flat on a context without gradients.
 * One function for both pictures — the page's background is this, and the
 * GPU's is this drawn into the texture it clears to (`structure/three.ts`) — so
 * the PDF and the PNG are laid on the same ground. A plain ground is one flat
 * fill, so a PDF without its backdrop carries a rectangle rather than a
 * shading of one colour.
 */
export function paintBackdrop(
  ctx: CanvasRenderingContext2D,
  box: { width: number; height: number },
  backdrop: Backdrop,
): void {
  const [inner, middle, outer] = backdrop.stops
  if ((inner === middle && middle === outer) || typeof ctx.createRadialGradient !== 'function') {
    ctx.fillStyle = middle
  } else {
    const { x, y, radius } = backdropCircle(box)
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius)
    backdrop.stops.forEach((colour, k) => gradient.addColorStop(BACKDROP_OFFSETS[k], colour))
    ctx.fillStyle = gradient
  }
  ctx.fillRect(0, 0, box.width, box.height)
}

// ---------------------------------------------------------------------------
// Shapes, for a painter that has no pixels to light
// ---------------------------------------------------------------------------

/** How many stops a bead's shading carries, from its highlight (0) to its rim (the last). */
export const SPHERE_STOPS = 12

/**
 * A lit sphere as a radial gradient, as a page can carry one: the light at
 * each of {@link SPHERE_STOPS} + 1 stops.
 *
 * The gradient runs from a point at the highlight to the whole disc, centre
 * and radius growing together, and every point of the disc is on one of its
 * circles; so the colour a stop is given is the mean light of the points whose
 * circle is nearest that stop — the band of the disc it paints. Worked out once,
 * for the unit sphere, by sampling the disc.
 */
export const SPHERE_PROFILE: readonly Light[] = sphereProfile()

/** The mean light over the whole disc: a bead too small, or too faint, to shade. */
export const SPHERE_MEAN: Light = meanLight(SPHERE_PROFILE.map((light) => ({ light, weight: 1 })))

function sphereProfile(): Light[] {
  const fx = HIGHLIGHT[0]
  const fy = HIGHLIGHT[1]
  const ff = fx * fx + fy * fy
  const bins: Array<Array<{ light: Light; weight: number }>> = Array.from({ length: SPHERE_STOPS + 1 }, () => [])
  const steps = 160
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const x = ((i + 0.5) / steps) * 2 - 1
      const y = ((j + 0.5) / steps) * 2 - 1
      const rr = x * x + y * y
      if (rr > 1) continue
      // The circle through (x, y): centre (1 − t)·F, radius t, solved for t.
      const qx = x - fx
      const qy = y - fy
      const qf = qx * fx + qy * fy
      const t = (qf + Math.sqrt(Math.max(0, qf * qf + (1 - ff) * (qx * qx + qy * qy)))) / (1 - ff)
      const stop = Math.max(0, Math.min(SPHERE_STOPS, Math.round(t * SPHERE_STOPS)))
      bins[stop].push({ light: lightAt([x, y, Math.sqrt(1 - rr)]), weight: 1 })
    }
  }
  const profile = bins.map((bin) => (bin.length > 0 ? meanLight(bin) : null))
  // A stop no sample landed nearest takes its neighbour's light.
  return profile.map((light, k) => light ?? profile[k > 0 ? k - 1 : k + 1] ?? lightAt(VIEW))
}

/**
 * The light across a tube at `across` (−1 at one edge, 1 at the other, 0 on
 * its axis), for a tube whose axis runs along `tangent` (unit, camera frame):
 * `side` is the unit vector across it in the plane of the page, towards
 * `across = 1`. Seen from the front, the surface there faces
 * `across · side + √(1 − across²) · out`, `out` being the eye's direction made
 * square to the axis.
 */
export function tubeLight(tangent: Readonly<Vec3>, side: Readonly<Vec3>, across: number): Light {
  const along = tangent[2]
  let out: Vec3 = [-along * tangent[0], -along * tangent[1], 1 - along * tangent[2]]
  const length = Math.hypot(out[0], out[1], out[2])
  out = length > 1e-6 ? [out[0] / length, out[1] / length, out[2] / length] : [0, 0, 1]
  const u = Math.max(-1, Math.min(1, across))
  const w = Math.sqrt(Math.max(0, 1 - u * u))
  return lightAt(unit([u * side[0] + w * out[0], u * side[1] + w * out[1], u * side[2] + w * out[2]]))
}

/** The mean light over a stretch of a tube's width, from `from` to `to` across it. */
export function tubeLightOver(tangent: Readonly<Vec3>, side: Readonly<Vec3>, from: number, to: number): Light {
  const samples = 4
  const lights: Array<{ light: Light; weight: number }> = []
  for (let k = 0; k < samples; k++) {
    lights.push({ light: tubeLight(tangent, side, from + ((k + 0.5) / samples) * (to - from)), weight: 1 })
  }
  return meanLight(lights)
}
