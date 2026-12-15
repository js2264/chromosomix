// @vitest-environment jsdom
/**
 * The page's guard (`src/boot.js`): what a page does when one of its build's
 * own files cannot be loaded.
 *
 * The bug it is here for was a white tab. Firefox restores a tab from its HTTP
 * cache, outside any worker, when it quit with an update waiting; the page it
 * restores can be a build the site has since replaced, and the server answers
 * 404 for any of that build's files the cache no longer holds. A missing entry
 * module leaves `#app` empty, with no code of the app's to say why. So the
 * guard reloads, which asks the server for the current page — once a minute at
 * most, since a reload that fails again would be a loop — and otherwise says
 * on the page that it did not load completely.
 *
 * Run here as the build emits it, a classic script, against the document jsdom
 * gives the test, with `location.reload` counted rather than done.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// `process.cwd()` rather than `import.meta.url`, which jsdom gives an address
// that is not a file's.
const SOURCE = readFileSync(join(process.cwd(), 'src', 'boot.js'), 'utf8')
const SITE = 'http://localhost:3000/'

let reloads: number

beforeEach(() => {
  reloads = 0
  Object.defineProperty(window, 'location', {
    value: { ...window.location, reload: () => { reloads++ } },
    configurable: true,
  })
  window.sessionStorage.clear()
  document.head.replaceChildren()
  document.body.replaceChildren()
  const app = document.createElement('div')
  app.id = 'app'
  document.body.append(app)
})

afterEach(() => {
  // Every guard a test started stops listening once its page has loaded, so
  // none of them hears the next test's files.
  window.dispatchEvent(new Event('load'))
  vi.restoreAllMocks()
  Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true })
})

/** Run the guard as the parser would: a classic script at the site's root. */
function guard(): void {
  const script = document.createElement('script')
  script.setAttribute('src', `${SITE}boot.js`)
  Object.defineProperty(document, 'currentScript', { value: script, configurable: true })
  try {
    new Function(SOURCE)()
  } finally {
    Object.defineProperty(document, 'currentScript', { value: null, configurable: true })
  }
}

/** An element of the page whose file does not load: it fires `error`, which does not bubble. */
function fails(element: HTMLElement): void {
  document.head.append(element)
  element.dispatchEvent(new Event('error'))
}

function moduleScript(src: string): HTMLScriptElement {
  const script = document.createElement('script')
  script.type = 'module'
  script.setAttribute('src', src)
  return script
}

function link(rel: string, href: string): HTMLLinkElement {
  const element = document.createElement('link')
  element.rel = rel
  element.setAttribute('href', href)
  return element
}

const note = (): HTMLElement | null => document.querySelector('[role="alert"]')

describe('a file of the build that does not load while the page loads', () => {
  it('reloads the page when the entry module is gone, and remembers that it did', () => {
    guard()
    fails(moduleScript('/assets/index-OLD.js'))
    expect(reloads).toBe(1)
    expect(Number(window.sessionStorage.getItem('chromosomix:restarted'))).toBeGreaterThan(Date.now() - 1000)
    expect(note()).toBeNull()
  })

  it('reloads for the build’s stylesheet, and for a chunk the app preloads while it starts', () => {
    guard()
    fails(link('stylesheet', '/assets/index-OLD.css'))
    expect(reloads).toBe(1)

    window.dispatchEvent(new Event('load'))
    window.sessionStorage.clear()
    guard()
    fails(link('modulepreload', '/assets/workspace-OLD.js'))
    expect(reloads).toBe(2)
  })

  it('reloads once for a page, however many of its files fail', () => {
    guard()
    fails(moduleScript('/assets/index-OLD.js'))
    fails(link('stylesheet', '/assets/index-OLD.css'))
    expect(reloads).toBe(1)
  })

  it('says so, with the reload on a button, when it already reloaded in the last minute', () => {
    // The reload it made a moment ago failed too: offline, or a broken deploy.
    // Another one would be a loop.
    window.sessionStorage.setItem('chromosomix:restarted', String(Date.now() - 5_000))
    guard()
    fails(moduleScript('/assets/index-OLD.js'))
    expect(reloads).toBe(0)
    const shown = note()
    expect(shown?.textContent).toContain('chromosomix did not load completely')
    expect(shown?.textContent).toContain('Reload to get the current version.')
    // Above the app's root, which is a window tall even empty.
    expect(document.body.firstElementChild).toBe(shown)
    shown?.querySelector('button')?.click()
    expect(reloads).toBe(1)
  })

  it('reloads again once the minute is up', () => {
    window.sessionStorage.setItem('chromosomix:restarted', String(Date.now() - 61_000))
    guard()
    fails(moduleScript('/assets/index-OLD.js'))
    expect(reloads).toBe(1)
    expect(note()).toBeNull()
  })

  it('says so rather than reloading in a tab with no storage, which could not stop at one', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
    guard()
    fails(moduleScript('/assets/index-OLD.js'))
    expect(reloads).toBe(0)
    expect(note()).not.toBeNull()
  })

  it('puts its line on the page once the page has been read, when a stylesheet fails first', () => {
    window.sessionStorage.setItem('chromosomix:restarted', String(Date.now()))
    Object.defineProperty(document, 'readyState', { value: 'loading', configurable: true })
    guard()
    fails(link('stylesheet', '/assets/index-OLD.css'))
    expect(note()).toBeNull()
    Object.defineProperty(document, 'readyState', { value: 'interactive', configurable: true })
    document.dispatchEvent(new Event('DOMContentLoaded'))
    expect(note()).not.toBeNull()
  })
})

describe('what is not the guard’s business', () => {
  it('leaves alone a file that is not one of the build’s own', () => {
    guard()
    // Google's sign-in client, a font from elsewhere, the manifest at the root,
    // and an image under `assets/`: none of them is the app's code or style.
    const gis = document.createElement('script')
    gis.setAttribute('src', 'https://accounts.google.com/gsi/client')
    fails(gis)
    fails(link('stylesheet', 'https://accounts.google.com/gsi/style'))
    fails(link('manifest', '/manifest.webmanifest'))
    const image = document.createElement('img')
    image.setAttribute('src', '/assets/logo-X.png')
    fails(image)
    expect(reloads).toBe(0)
    expect(note()).toBeNull()
  })

  it('leaves a file that fails after the page has loaded to the app', () => {
    // A reload then would throw away whatever the reader was doing.
    guard()
    window.dispatchEvent(new Event('load'))
    fails(moduleScript('/assets/index-OLD.js'))
    fails(link('modulepreload', '/assets/workspace-OLD.js'))
    expect(reloads).toBe(0)
    expect(note()).toBeNull()
  })

  it('takes the build’s files from beside itself, wherever the site is served', () => {
    // A site under a sub-path has its guard and its assets there.
    const script = document.createElement('script')
    script.setAttribute('src', `${SITE}chromosomix/boot.js`)
    Object.defineProperty(document, 'currentScript', { value: script, configurable: true })
    new Function(SOURCE)()
    Object.defineProperty(document, 'currentScript', { value: null, configurable: true })
    fails(moduleScript('/assets/index-OLD.js'))
    expect(reloads).toBe(0)
    fails(moduleScript('/chromosomix/assets/index-OLD.js'))
    expect(reloads).toBe(1)
  })
})
