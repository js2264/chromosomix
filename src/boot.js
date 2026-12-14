/**
 * The page's one script that is not the app: what puts a page right when the
 * app's own files cannot be loaded.
 *
 * A page whose module does not load is a white page and nothing else. The
 * `#app` it mounts into stays empty, the `<noscript>` is not shown, since
 * scripts are on, and no code of the app has run to say what went wrong. This
 * file is the part of the page that can still act then, because it is not one
 * of the build's hashed files: every deploy of the site writes one at this
 * address, so a page of any build finds one, and the worker keeps it with the
 * rest of the app.
 *
 * **A page is left without its files when the browser shows a copy it kept**
 * after the site has deployed again and taken that build's hashed files away.
 * Firefox does so when it reopens the tabs of its last session: it loads each
 * from its HTTP cache, as it loads a page reached with *back*, and asks the
 * server only for what that cache no longer holds. The worker would answer the
 * load with a whole build, but it may not be there to answer. When Firefox
 * quits with an update waiting, it starts handing the scope to the new worker
 * as the last tab closes and deletes the old worker's script, and it stops
 * before it records the change: the registration names a script that is gone,
 * no worker starts, and the load goes to the HTTP cache. A cache that has
 * dropped the page's entry script sends that request to the server, which
 * answers 404, and the reader sees a white tab where the app was. A reload asks
 * the server for the page, which is the current build, with all of its files.
 *
 * So, **when one of the build's own files does not load while the page is
 * loading** — a script or a stylesheet under the `assets/` beside this file —
 * the page reloads, at most once a minute in a tab. Doing it again when that
 * reload fails too, or in a tab with no storage to remember that it tried, would
 * be a loop, so the page then says, in a line above the app, that it did not
 * load completely, and offers the reload. Once the page has loaded, a file that
 * fails is the app's to report: a reload then would throw away whatever the
 * reader was doing.
 *
 * A classic script, which the parser runs where it meets it, ahead of the entry
 * module and its stylesheet, so that it is listening before either can fail.
 * Plain JavaScript that imports nothing, because every other script of the page
 * may be missing, and short, because the page waits for it. The site's build
 * writes it into the page and into the worker's list (`vite.config.ts`); no
 * other build has it, since no other build's files leave the host serving them.
 */

;(() => {
  /** When this tab last reloaded itself for a missing file. */
  const RESTARTED = 'chromosomix:restarted'
  const ONCE_IN = 60 * 1000
  const assets = new URL('assets/', document.currentScript?.src ?? document.baseURI).href
  let failed = false

  /** A script or a stylesheet of this build's own: one of its hashed files. */
  const ownFile = (element) => {
    const url =
      element instanceof HTMLScriptElement ? element.src : element instanceof HTMLLinkElement ? element.href : ''
    return url.startsWith(assets)
  }

  /** Reload, unless this tab already did in the last minute or cannot tell whether it did. */
  const reloadOnce = () => {
    try {
      if (Date.now() - Number(window.sessionStorage.getItem(RESTARTED)) < ONCE_IN) return false
      window.sessionStorage.setItem(RESTARTED, String(Date.now()))
    } catch {
      return false
    }
    window.location.reload()
    return true
  }

  /** The line that says so, where the white page was. */
  const say = () => {
    const note = document.createElement('div')
    note.className = 'noscript'
    note.setAttribute('role', 'alert')
    const title = document.createElement('h1')
    title.textContent = 'chromosomix did not load completely'
    const text = document.createElement('p')
    text.textContent =
      'One of its files could not be fetched: you may be offline, or this page is an earlier ' +
      'version of the site whose files are gone. Reload to get the current version.'
    const reload = document.createElement('button')
    reload.type = 'button'
    reload.className = 'btn'
    reload.textContent = 'reload'
    reload.addEventListener('click', () => window.location.reload())
    const actions = document.createElement('p')
    actions.append(reload)
    note.append(title, text, actions)
    document.body.prepend(note)
  }

  const onError = (event) => {
    if (failed || !ownFile(event.target)) return
    failed = true
    if (reloadOnce()) return
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', say, { once: true })
    else say()
  }

  // A file's `error` does not bubble; a listener capturing at the document
  // hears it on its way down to the element.
  document.addEventListener('error', onError, true)
  window.addEventListener('load', () => document.removeEventListener('error', onError, true), { once: true })
})()
