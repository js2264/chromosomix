/** Types for `widget-versions.mjs`, which `version.test.ts` imports. */

export declare const WIDGET_FILES: string[]

export declare function widgetVersion(version: string): string | null

export declare function readWidgetVersions(root: URL): {
  pyproject: string | undefined
  python: string | undefined
  r: string | undefined
}

export declare function writeWidgetVersions(root: URL, version: string): void
