// @vitest-environment jsdom
/**
 * When a new service worker takes over, and when it must not.
 *
 * `sw.js` calls `clients.claim()` as it activates, so the page that registered
 * it becomes controlled while it is still running — and `controllerchange`
 * fires whether that worker *replaced* one or was the first ever installed.
 * Only the first of those two is a reason to reload.
 *
 * The bug this is here to keep out was invisible in every ordinary test of it.
 * A share link opened the picker rather than the session, but **only on the
 * first visit in a fresh profile**: the first load registers the worker, the
 * worker claims the page, the page reloads — and by then `openSharedHash` had
 * already taken `#session=…` out of the address bar, so the reload landed on a
 * bare URL. Every reload after that, and every second tab, already had a
 * controller and behaved perfectly, which is what made it read as a broken
 * link instead of a worker that should have stayed quiet.
 *
 * A page with no controller is not always the worker's build, though. Firefox
 * restores a tab from its HTTP cache, outside any worker, when it quit with an
 * update waiting; the page can be a build or two old, and the worker that
 * takes it over serves the newest, whose files are not the ones the page asks
 * for. So a page with no controller is reloaded when the worker's copy of the
 * app loads another entry script than this one — and only then.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerServiceWorker } from '@/pwa'

/** A `navigator.serviceWorker` that only does the two things this file reads. */
function stubWorkerContainer(controller: object | null): {
  claim: () => void
  registered: string[]
} {
  const target = new EventTarget()
  const registered: string[] = []
  const container = {
    controller,
    register: (url: string) => {
      registered.push(url)
      // Never resolves: `watch` is not what this file is about, and a
      // registration that settles would pull the update machinery in with it.
      return new Promise(() => {})
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  }
  Object.defineProperty(window.navigator, 'serviceWorker', {
    value: container,
    configurable: true,
  })
  return {
    claim: () => target.dispatchEvent(new Event('controllerchange')),
    registered,
  }
}

let reloads: number

beforeEach(() => {
  reloads = 0
  // `registerServiceWorker` returns early off this; the app does not cache in dev.
  vi.stubEnv('PROD', true)
  Object.defineProperty(window, 'location', {
    value: { ...window.location, reload: () => { reloads++ } },
    configurable: true,
  })
  onScreen('index-NEW.js')
  workerServes('index-NEW.js')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.head.replaceChildren()
})

/** The page on screen, as the build writes it: its entry module, by name. */
function onScreen(entry: string): void {
  document.head.replaceChildren()
  const script = document.createElement('script')
  script.type = 'module'
  script.setAttribute('src', `/assets/${entry}`)
  document.head.append(script)
}

/** What the worker answers for the app's page: its copy, loading this entry; or nothing. */
function workerServes(entry: string | Error): string[] {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    if (entry instanceof Error) throw entry
    return new Response(
      `<!doctype html><html><head><script src="/boot.js"></script>` +
        `<script type="module" crossorigin src="/assets/${entry}"></script></head><body><div id="app"></div></body></html>`,
      { status: 200, headers: { 'Content-Type': 'text/html' } },
    )
  })
  return asked
}

/** How this page was loaded, as the navigation timing entry says. */
function loadedBy(type: 'navigate' | 'reload' | 'back_forward'): void {
  vi.spyOn(performance, 'getEntriesByType').mockImplementation((kind: string) =>
    kind === 'navigation' ? ([{ type }] as unknown as PerformanceEntryList) : [],
  )
}

/** Let the page's question to the worker, and its answer, run out. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** Register, and let the `load` listener the module hangs its registration on fire. */
function boot(): void {
  registerServiceWorker()
  window.dispatchEvent(new Event('load'))
}

describe('a worker taking control', () => {
  it('does not reload the first page it ever claims', async () => {
    const worker = stubWorkerContainer(null)
    boot()
    expect(worker.registered).toHaveLength(1)
    worker.claim()
    await settle()
    // Nothing to swap: this page came off the network, and the worker has just
    // stored the same build. A reload here is what ate the fragment.
    expect(reloads).toBe(0)
  })

  it('reloads a page it claims that is another build than the one it keeps', async () => {
    // A tab Firefox restored from its HTTP cache, outside the worker: build B
    // on screen, and the worker that takes it over keeps build C.
    onScreen('index-OLD.js')
    const asked = workerServes('index-NEW.js')
    const worker = stubWorkerContainer(null)
    boot()
    worker.claim()
    await settle()
    expect(asked).toEqual(['/'])
    expect(reloads).toBe(1)
  })

  it('reloads that page once, whatever a second change says', async () => {
    onScreen('index-OLD.js')
    workerServes('index-NEW.js')
    const worker = stubWorkerContainer(null)
    boot()
    worker.claim()
    worker.claim()
    await settle()
    expect(reloads).toBe(1)
  })

  it('leaves a page it claims alone when its copy of the app cannot be read', async () => {
    onScreen('index-OLD.js')
    workerServes(new TypeError('Failed to fetch'))
    const worker = stubWorkerContainer(null)
    boot()
    worker.claim()
    await settle()
    expect(reloads).toBe(0)
  })

  it('reloads a page a previous worker was serving', () => {
    const worker = stubWorkerContainer({ scriptURL: 'https://host/sw.js' })
    boot()
    worker.claim()
    // This page *was* built from what the old worker held, so it is the stale
    // one and the whole point of the handshake.
    expect(reloads).toBe(1)
  })

  it('reloads once, whatever a second change says', () => {
    const worker = stubWorkerContainer({ scriptURL: 'https://host/sw.js' })
    boot()
    worker.claim()
    worker.claim()
    worker.claim()
    expect(reloads).toBe(1)
  })
})

describe('a tab restored under a worker that is already in charge', () => {
  it('reloads when the worker took it over before the page ran, and keeps another build', async () => {
    // The worker installed and claimed the restored tab while its script was
    // still loading: there is a controller from the start, and no change to come.
    onScreen('index-OLD.js')
    const asked = workerServes('index-NEW.js')
    loadedBy('back_forward')
    stubWorkerContainer({ scriptURL: 'https://host/sw.js' })
    boot()
    await settle()
    expect(asked).toEqual(['/'])
    expect(reloads).toBe(1)
  })

  it('stays when the worker keeps the build on screen, which is every ordinary restore', async () => {
    loadedBy('back_forward')
    stubWorkerContainer({ scriptURL: 'https://host/sw.js' })
    boot()
    await settle()
    expect(reloads).toBe(0)
  })

  it('does not ask at all on an ordinary load, which the worker answered', async () => {
    const asked = workerServes('index-NEW.js')
    loadedBy('navigate')
    stubWorkerContainer({ scriptURL: 'https://host/sw.js' })
    boot()
    await settle()
    expect(asked).toEqual([])
    expect(reloads).toBe(0)
  })
})
