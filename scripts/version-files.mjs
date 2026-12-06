/**
 * Write the release's version where a file beside the app has to carry it.
 *
 * Run by npm's `version` lifecycle hook after `changelog-check.mjs`, in the
 * same window: `package.json` has been bumped and nothing has been committed.
 * Three places are written, and staged with the bump:
 *
 * - `widgets/python/pyproject.toml`, the version PyPI publishes (SPECS §21.5);
 * - `widgets/python/src/chromosomix/__init__.py`, the `__version__` it reports;
 * - `CITATION.cff`, its `version` and `date-released`, which GitHub's *Cite
 *   this repository* and Zenodo read.
 *
 * The Jupyter widget is released with the app, from the same tag, so it
 * carries the app's number rather than one of its own — it used to, and
 * drifted to 0.17.0.dev0 while the app reached 0.21.0. `version.test.ts` holds
 * all three to `package.json` on every run, so a hand edit that drifts is
 * found before a release rather than by one.
 *
 * The R package is not written here. It is a Bioconductor package, and
 * numbers itself as Bioconductor numbers one — 0.99.z until Bioconductor takes
 * it, Bioconductor's own numbers after — whatever the app's is (SPECS §21.5).
 *
 * A pre-release is refused: PyPI spells it otherwise than the tag does
 * (`0.22.0rc1` for `0.22.0-rc.1`), and the release refuses a wheel whose
 * version is not the tag's, so the release would stop half-published. The
 * recovery is the changelog hook's: the bump is in `package.json`,
 * uncommitted; `git checkout -- package.json CHANGELOG.md`.
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The three files, relative to the repository's root. */
export const VERSION_FILES = [
  'widgets/python/pyproject.toml',
  'widgets/python/src/chromosomix/__init__.py',
  'CITATION.cff',
]

/**
 * The application's version as the files write it: the same three numbers, or
 * `null` for a pre-release (`0.22.0-rc.1`), which a wheel would spell otherwise.
 */
export function releaseVersion(version) {
  return /^\d+\.\d+\.\d+$/.test(version) ? version : null
}

const PATTERNS = {
  pyproject: /^(\[project\]\nname = "chromosomix"\nversion = ")([^"]+)(")$/m,
  python: /^(__version__ = ')([^']+)(')$/m,
  citation: /^(version: ")([^"]+)(")$/m,
}

/** The version each file carries now, `undefined` where none is found. */
export function readVersions(root) {
  const read = (path) => readFileSync(new URL(path, root), 'utf8')
  const files = Object.keys(PATTERNS)
  return Object.fromEntries(files.map((key, k) => [key, PATTERNS[key].exec(read(VERSION_FILES[k]))?.[2]]))
}

/** Writes `version` into the three files, and `date` (`YYYY-MM-DD`) as the citation's release date. */
export function writeVersions(root, version, date) {
  const edit = (path, pattern, replacement) => {
    const url = new URL(path, root)
    const text = readFileSync(url, 'utf8')
    if (!pattern.test(text)) throw new Error(`${path}: no version where one was expected`)
    writeFileSync(url, text.replace(pattern, replacement))
  }
  Object.keys(PATTERNS).forEach((key, k) => edit(VERSION_FILES[k], PATTERNS[key], `$1${version}$3`))
  edit('CITATION.cff', /^date-released: "[^"]+"$/m, `date-released: "${date}"`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('..', import.meta.url)
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
  const release = releaseVersion(version)
  if (release === null) {
    console.error(
      `${version} is a pre-release, which the Jupyter widget's wheel would spell otherwise than the tag.\n` +
        'Release with a version of three numbers.\n' +
        'The bump is already in package.json: `git checkout -- package.json CHANGELOG.md` first.',
    )
    process.exit(1)
  }
  // The local calendar date, as the changelog's heading is dated.
  const now = new Date()
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
  writeVersions(root, release, date)
  execFileSync('git', ['add', ...VERSION_FILES], { cwd: root, stdio: 'inherit' })
  console.log(`The Jupyter widget and the citation carry ${release}, staged with the version bump.`)
}
