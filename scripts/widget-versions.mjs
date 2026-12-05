/**
 * Give the notebook widgets the application's version (SPECS §21.5).
 *
 * Run by npm's `version` lifecycle hook after `changelog-check.mjs`, in the
 * same window: `package.json` has been bumped and nothing has been committed.
 * The Python widget (`widgets/python`) and the R widget (`widgets/r`) are
 * released with the app, from the same tag, so they carry its number rather
 * than one of their own — they used to, and drifted to 0.17.0.dev0 and
 * 0.16.0.9000 while the app reached 0.21.0. Three places are written:
 *
 * - `widgets/python/pyproject.toml`, the version PyPI publishes;
 * - `widgets/python/src/chromosomix/__init__.py`, the `__version__` it reports;
 * - `widgets/r/DESCRIPTION`, the version R-universe builds.
 *
 * `version.test.ts` holds all three to `package.json` on every run, so a hand
 * edit that drifts is found before a release rather than by one.
 *
 * A pre-release has no spelling R accepts — an R version is numbers alone —
 * so it is refused here rather than written as something that sorts after the
 * release it precedes. The recovery is the changelog hook's: the bump is in
 * `package.json`, uncommitted; `git checkout -- package.json CHANGELOG.md`.
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The three files, relative to the repository's root. */
export const WIDGET_FILES = [
  'widgets/python/pyproject.toml',
  'widgets/python/src/chromosomix/__init__.py',
  'widgets/r/DESCRIPTION',
]

/**
 * The application's version as each widget writes it: the same three numbers,
 * or `null` for a pre-release (`0.22.0-rc.1`), which R cannot spell.
 */
export function widgetVersion(version) {
  return /^\d+\.\d+\.\d+$/.test(version) ? version : null
}

/** The version each of the three files carries now, `undefined` where it is not found. */
export function readWidgetVersions(root) {
  const read = (path) => readFileSync(new URL(path, root), 'utf8')
  return {
    pyproject: /^\[project\]\nname = "chromosomix"\nversion = "([^"]+)"$/m.exec(read(WIDGET_FILES[0]))?.[1],
    python: /^__version__ = '([^']+)'$/m.exec(read(WIDGET_FILES[1]))?.[1],
    r: /^Version: (\S+)$/m.exec(read(WIDGET_FILES[2]))?.[1],
  }
}

/** Writes `version` into the three files. */
export function writeWidgetVersions(root, version) {
  const edit = (path, pattern, replacement) => {
    const url = new URL(path, root)
    const text = readFileSync(url, 'utf8')
    if (!pattern.test(text)) throw new Error(`${path}: no version where one was expected`)
    writeFileSync(url, text.replace(pattern, replacement))
  }
  edit(WIDGET_FILES[0], /^(\[project\]\nname = "chromosomix"\nversion = ")[^"]+"$/m, `$1${version}"`)
  edit(WIDGET_FILES[1], /^__version__ = '[^']+'$/m, `__version__ = '${version}'`)
  edit(WIDGET_FILES[2], /^Version: \S+$/m, `Version: ${version}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('..', import.meta.url)
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
  const widgets = widgetVersion(version)
  if (widgets === null) {
    console.error(
      `${version} is a pre-release, and the R widget's DESCRIPTION can only carry numbers.\n` +
        'Release the widgets with a version of three numbers.\n' +
        'The bump is already in package.json: `git checkout -- package.json CHANGELOG.md` first.',
    )
    process.exit(1)
  }
  writeWidgetVersions(root, widgets)
  execFileSync('git', ['add', ...WIDGET_FILES], { cwd: root, stdio: 'inherit' })
  console.log(`The widgets carry ${widgets}, staged with the version bump.`)
}
