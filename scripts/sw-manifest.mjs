/**
 * Which built files the service worker precaches, and the one script the site's
 * page loads beside the app's own.
 *
 * Shared by `vite.config.ts`, which calls it at the end of a build, and by
 * `test/unit/precache.test.ts`, which is the only way to check the answer
 * without publishing a wrong one first — a precache that misses a chunk is an
 * app that half-loads on a train, and one that includes too much is a first
 * visit that downloads a hundred megabytes nobody asked for.
 *
 * Three rules, and each one is a mistake that has been made by somebody:
 *
 * 1. **Only what the app is made of.** Code, styles and the shell. Anything the
 *    app *reads* — a `.metacool`, a `.mcool`, the demo datasets and track
 *    resources — is data, and data is what the viewer opens, not what it is.
 *    The demo files alone are 250 MB; they are on a bucket now, which rule 3
 *    already excludes, but the ordering matters: this rule is what kept them
 *    out while they were in `public/`, and it is what would keep the next
 *    dataset out if one were put back there.
 * 2. **No source maps.** They are ~12 MB of this build, they are fetched only
 *    when devtools is open, and they are useless offline for the same reason.
 * 3. **Nothing from another origin.** A remote `.metacool` is read with range
 *    requests, and a cache is the wrong shape for those (a 206 is not a
 *    response you can serve from `caches`). Those requests must reach the
 *    network untouched, which they do because they are never in this list.
 */

/**
 * Files from `public/` that are part of the app rather than data it opens.
 *
 * Named one by one rather than swept up by pattern. `public/` holds only these
 * four today, and a glob over it would be correct — right up until the next
 * thing is put there, which is how 250 MB of demo datasets came to share the
 * directory with them in the first place. A rule clever enough to tell app from
 * data by pattern is a rule that will one day sweep in a file nobody meant.
 * Four names in a list cannot.
 *
 * The manifest earns its place: without it an installed window cannot read its
 * own name and icon offline, which is the one moment it matters. The icons are
 * here for the same reason and are cheap — the three together are ~40 KB against
 * a ~5 MB precache — and `apple-touch-icon.png` is the one iOS reads when the
 * user adds the page to the home screen, which is a moment that may well be the
 * first time the app is asked to work without a network.
 */
export const SHELL_PUBLIC_FILES = [
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
]

/**
 * The page's guard (`src/boot.js`), which the site build writes at the root
 * under this name and puts into the page ahead of the entry module.
 *
 * A name with no hash in it, on purpose: a page the browser kept from an
 * earlier build asks for it after a deploy has taken that build's hashed files
 * away, and finds the current one (§11).
 */
export const BOOT_GUARD = 'boot.js'

/** Extensions the app is *made of*, as opposed to ones it reads. */
const SHELL_EXTENSIONS = ['.js', '.css', '.html', '.woff2']

/** `true` when a built file belongs in the precache. */
export function isShellAsset(fileName) {
  if (fileName.endsWith('.map')) return false
  return SHELL_EXTENSIONS.some((extension) => fileName.endsWith(extension))
}

/**
 * The precache list, as URLs the browser will actually request.
 *
 * `base` is Vite's, so a site served from `/chromosomix/` precaches
 * `/chromosomix/assets/…` and not `/assets/…` — the second is what a
 * sub-path deployment 404s on, and a service worker that fails to install is
 * silent about it.
 *
 * The navigation URL (`base` itself) leads, because it is what a reload asks
 * for and `index.html` is only its alias.
 */
export function precacheUrls(fileNames, base = '/') {
  const prefix = base.endsWith('/') ? base : `${base}/`
  const assets = [...fileNames]
    .filter(isShellAsset)
    .sort()
    .map((name) => `${prefix}${name}`)
    .filter((url) => url !== `${prefix}index.html`)
  const shell = SHELL_PUBLIC_FILES.map((name) => `${prefix}${name}`)
  return [prefix, ...assets, ...shell]
}

/**
 * The built page, with the guard's `<script>` just ahead of the entry module.
 *
 * A classic script with neither `defer` nor `async`, so the parser runs it
 * where it stands, before the module and the stylesheet after it can fail.
 * Throws when the page has no module script, which is a page this build did
 * not write.
 */
export function withBootGuard(html, base = '/') {
  const prefix = base.endsWith('/') ? base : `${base}/`
  const entry = html.search(/<script\b[^>]*\stype=["']?module\b/i)
  if (entry < 0) throw new Error('the page has no module script to put the boot guard ahead of')
  const indent = /[ \t]*$/.exec(html.slice(0, entry))[0]
  return `${html.slice(0, entry)}<script src="${prefix}${BOOT_GUARD}"></script>\n${indent}${html.slice(entry)}`
}

/**
 * The same-origin scripts a built page loads, as the paths `src/sw.js` reads
 * from it when it installs.
 *
 * Every one of them must be in the precache list, or the worker refuses the
 * page and every install fails: no offline, and the worker in place forever.
 * The site build checks its page against its list with this.
 */
export function pageScripts(html) {
  return [...html.matchAll(/<script\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)]
    .map((match) => match[1])
    .filter((src) => src.startsWith('/') && !src.startsWith('//'))
}
