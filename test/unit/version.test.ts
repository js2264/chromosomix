/**
 * Release hygiene: the three places a version is written must agree.
 *
 * The version lives in `package.json` and is baked into the bundle from there,
 * so the app cannot disagree with the package. What *can* drift is everything
 * around it — a bump with no changelog entry, a changelog entry for a version
 * nobody released, a stamp that reads `0.0.0-dev` on a deployed page because
 * the `define` block was dropped. Each of those is invisible until someone asks
 * "which version am I running" and gets an answer that is not true.
 *
 * The `define` substitution itself is not exercised here: vitest does not apply
 * the app's vite config, so what these assertions see is the *fallback* path —
 * which is the one that has to survive a build with no git and a test run with
 * no defines, and is therefore worth pinning on its own.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { COMMIT, COMMIT_DATE, PRODUCER, VERSION, buildLine } from '@/version'
import { VERSION_FILES, readVersions, releaseVersion } from '../../scripts/version-files.mjs'

const root = new URL('../../', import.meta.url)
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as {
  version: string
  private?: boolean
  files?: string[]
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  bin?: Record<string, string>
  scripts?: Record<string, string>
  license?: string
  repository?: { url?: string }
  engines?: { node?: string }
}
const changelog = readFileSync(new URL('CHANGELOG.md', root), 'utf8')

describe('the package', () => {
  it('carries a semantic version', () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+(-[\w.]+)?$/)
  })

  it('is publishable, and ships two directories and no more', () => {
    // This was `private: true` until the viewer became embeddable (§21) and the
    // question "whose hosting does an embed depend on" needed a second answer
    // (§22). What replaced the flag is the allowlist, which is doing far more
    // work than the flag ever did: npm's default is *everything not ignored by
    // git*, and this repository carries 250 MB of demo data.
    expect(pkg.private).toBeUndefined()
    expect(pkg.files).toEqual(['dist', 'dist-cli'])
  })

  it('builds what it packs, rather than packing what is there', () => {
    // `dist/` is written by two builds and only one of them may be published.
    // Without this hook, a tarball takes whatever a developer last built — for
    // the site, that is absolute asset URLs that 404 on every mount but the
    // site root, and 20 MB of source maps.
    expect(pkg.scripts?.prepack).toBe('npm run build:package')
    expect(pkg.scripts?.['build:package']).toContain('vite.package.config.ts')
    expect(pkg.scripts?.['build:package']).toContain('check-package-build.mjs')
  })

  it('declares no command that the tarball does not carry', () => {
    // A `bin` outside `files` is a symlink to nothing on everybody's PATH, and
    // npm reports it as a successful install.
    for (const target of Object.values(pkg.bin ?? {})) {
      const top = target.replace(/^\.\//, '').split('/')[0] as string
      expect(pkg.files).toContain(top)
    }
  })

  it('installs what the command imports when it runs, and nothing a bundle compiled in', () => {
    // `dependencies` is what every `npm install -g chromosomix` downloads, so it
    // is the three the CLI's bundle leaves external (vite.cli.config.ts) and no
    // more. `echarts` and `three` were here, and were 90 MB of every install for
    // a command line that loads neither: `dist/` carries both, compiled.
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual(['@gmod/bbi', 'generic-filehandle2', 'h5wasm'])
    expect(pkg.devDependencies).toHaveProperty('echarts')
    expect(pkg.devDependencies).toHaveProperty('three')
  })

  it('carries the licence it claims', () => {
    // npm shows a package's licence, and a tarball that declares the GPL
    // without the text is asking to be taken on trust.
    expect(pkg.license).toBe('GPL-3.0-or-later')
    const text = readFileSync(new URL('LICENSE', root), 'utf8')
    expect(text).toContain('GNU GENERAL PUBLIC LICENSE')
    expect(text).toContain('Version 3, 29 June 2007')
  })

  it('says where it lives and what it needs', () => {
    expect(pkg.repository?.url).toContain('github.com/js2264/chromosomix')
    expect(pkg.engines?.node).toBeTruthy()
  })
})

describe('the Jupyter widget and the citation', () => {
  it('carry the version the package claims to be (§21.5)', () => {
    // Released from the same tag, so written by the same `npm version`
    // (scripts/version-files.mjs). The widget had a number of its own once,
    // and drifted four releases behind the app it frames.
    const version = pkg.version
    expect(readVersions(root)).toEqual({ pyproject: version, python: version, citation: version })
  })

  it('refuse a pre-release, which a wheel would spell otherwise than the tag', () => {
    expect(releaseVersion('0.22.0')).toBe('0.22.0')
    expect(releaseVersion('0.22.0-rc.1')).toBeNull()
  })
})

describe('the R package', () => {
  it('numbers itself as Bioconductor does, not as the app (§21.5)', () => {
    // A Bioconductor package is 0.99.z until Bioconductor takes it, then
    // takes the numbers Bioconductor gives it: `npm version` never writes it,
    // and its version is three numbers, the only form Bioconductor accepts.
    expect(VERSION_FILES).not.toContain('widgets/r/DESCRIPTION')
    const description = readFileSync(new URL('widgets/r/DESCRIPTION', root), 'utf8')
    expect(description).toMatch(/^Version: \d+\.\d+\.\d+$/m)
  })
})

describe('the changelog', () => {
  it('documents the version the package claims to be', () => {
    // The same check `npm version` runs before it will make a release commit;
    // here it also catches the reverse mistake, a bump that never happened.
    expect(changelog).toContain(`## [${pkg.version}]`)
  })

  it('has one section per version, newest first', () => {
    const versions = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1])
    expect(versions.length).toBeGreaterThan(0)
    expect(versions[0]).toBe(pkg.version)
    expect(new Set(versions).size).toBe(versions.length)
  })
})

describe('the build stamp', () => {
  it('falls back rather than throwing when nothing was substituted', () => {
    // `typeof` on an undeclared identifier is legal and does not throw; this is
    // the property that keeps a test run and a tarball build working.
    expect(VERSION).toBe('0.0.0-dev')
    expect(COMMIT).toBe('')
    expect(COMMIT_DATE).toBe('')
  })

  it('names the producer for anything that has to say what made it', () => {
    expect(PRODUCER).toBe('chromosomix 0.0.0-dev')
  })

  it('omits the parts it does not know instead of writing empty ones', () => {
    expect(buildLine()).toBe('0.0.0-dev')
    expect(buildLine()).not.toContain('·')
  })
})
