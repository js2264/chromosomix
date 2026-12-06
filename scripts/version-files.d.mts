/** Types for `version-files.mjs`, which `version.test.ts` imports. */

export declare const VERSION_FILES: string[]

export declare function releaseVersion(version: string): string | null

export declare function readVersions(root: URL): {
  pyproject: string | undefined
  python: string | undefined
  r: string | undefined
  citation: string | undefined
}

export declare function writeVersions(root: URL, version: string, date: string): void
